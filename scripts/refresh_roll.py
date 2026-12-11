#!/usr/bin/env python3
"""Discover and validate TCAD's public supplemental roll. No writes without --publish."""
import argparse
from datetime import date, datetime
from hashlib import sha256
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re
import sys
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener
from zipfile import ZipFile
from zoneinfo import ZoneInfo

from import_appraisal_roll import (
    append_land, build_profiles, index_profiles, read_houses, read_properties, write_shards,
)
from import_parcel_evidence import land_records

INDEX = 'https://traviscad.org/publicinformation'
SOURCE = re.compile(r'https://traviscad\.org/wp-content/largefiles/(?:[A-Za-z0-9_().-]|%20)+\.[zZ][iI][pP]')
STORAGE = 'https://bomeydojvcczthvyoecd.supabase.co/storage/v1/object/'
PREFIX = 'county-evidence/releases/'
MIN_RECORDS = 200_000  # The verified 2026 roll has over 250,000 of each type.
SHARDS = tuple(f'{i:02x}.json' for i in range(256))
MAX_DOWNLOAD = 1024 ** 3


class RefreshError(ValueError):
    """Operational failure with a message safe for public workflow logs."""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


# Never follow a redirect with credentials, or download a ZIP from another host.
http = build_opener(NoRedirect)
http.addheaders = [('User-Agent', 'LoPro/1.0 (+https://github.com/forthewenyi/LoPro)')]


class RollLinks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links = set()
        self.href = None

    def handle_starttag(self, tag, attrs):
        if tag == 'a':
            self.href = dict(attrs).get('href')
            self.title = ''

    def handle_data(self, data):
        if self.href:
            self.title += data

    def handle_endtag(self, tag):
        if tag == 'a' and self.href:
            title = ' '.join(self.title.split())
            match = re.fullmatch(r'(20\d\d) Supplemental Appraisal Roll Export', title, re.I)
            if match:
                self.links.add((int(match[1]), self.href))
            self.href = None


def discover(page):
    links = RollLinks()
    links.feed(page)
    if not links.links:
        raise RefreshError('Missing supplemental roll')
    year, url = max(links.links)
    if sum(y == year for y, _ in links.links) != 1 or not SOURCE.fullmatch(url):
        raise RefreshError('Ambiguous or untrusted supplemental roll')
    return year, url


def validate_date(year, as_of):
    today = datetime.now(ZoneInfo('America/Chicago')).date()
    if not (2026 <= year <= as_of.year <= year + 1 and date(2026, 12, 1) <= as_of <= today):
        raise RefreshError('Unexpected roll year or publication date')


def build_release(archive, directory, year, url, digest):
    members = ('APPR_HDR.TXT', 'PROP.TXT', 'IMP_INFO.TXT', 'IMP_DET.TXT', 'LAND_DET.TXT')
    if (any(archive.namelist().count(name) != 1 for name in members)
            or archive.getinfo('APPR_HDR.TXT').file_size > 1024
            or sum(archive.getinfo(name).file_size for name in members) > 12 * 1024 ** 3):
        raise RefreshError('Unexpected archive contents')
    header = archive.read('APPR_HDR.TXT')
    if header[56:60] != str(year).encode() or header[174:184].strip() != b'8.0.0.33':
        raise RefreshError('New layout or mismatched year')
    as_of = datetime.strptime(header[:10].decode('ascii'), '%m/%d/%Y').date()
    validate_date(year, as_of)
    release = f'{as_of:%Y%m%d}-{digest}'

    properties, land = read_properties(archive, year)
    houses = read_houses(archive, properties, year)
    profiles = build_profiles(archive, properties, houses, year)
    append_land(archive, profiles, land, year)
    del properties, houses, land
    entries = {}
    for row, peers in land_records(archive, year, 'tcad_' + release, include_peers=True):
        pid = row['property_id']
        entry = {'l': row}
        if 1 <= row['peer_count'] <= 40:
            if len(peers) != row['peer_count']:
                raise RefreshError('Incomplete peer group')
            entry['p'] = peers
        entries[pid] = entry
    if min(len(profiles), len(entries)) < MIN_RECORDS:
        raise RefreshError('Unexpectedly few eligible records')
    counts = write_shards(profiles, index_profiles(profiles), directory, entries)
    if sum(counts.values()) != len(profiles):
        raise RefreshError('Incomplete release')
    print(f'Built {len(profiles):,} home profiles and {len(entries):,} land records.', flush=True)
    return dict(version=1, year=year, asOf=as_of.isoformat(), release=release, sourceUrl=url)


def current_release(key):
    request = Request(STORAGE + 'authenticated/' + PREFIX + 'latest.json',
                      headers={'apikey': key, 'Authorization': 'Bearer ' + key})
    try:
        with http.open(request, timeout=30) as response:
            current = json.load(response)
    except HTTPError as error:
        # Supabase can return HTTP 400 for a missing object. Fail on all other errors.
        if error.code in (400, 404) and json.load(error).get('code') == 'NoSuchKey':
            return None
        raise
    as_of = date.fromisoformat(current['asOf'])
    validate_date(current['year'], as_of)
    if (current['version'] != 1 or current['asOf'] != as_of.isoformat() or not SOURCE.fullmatch(current['sourceUrl'])
            or not re.fullmatch(as_of.strftime('%Y%m%d-') + r'[0-9a-f]{12}', current['release'])):
        raise RefreshError('Unexpected current manifest')
    return current


def representation(url, headers):
    # Only strong HTTP validators identify an exact representation.
    etag = headers.get('ETag', '')
    if re.fullmatch(r'"[^"]+"', etag):
        return sha256(f"v1 {url} {headers['Content-Length']} {etag}".encode()).hexdigest()[:12]
    return None


def download(year, url, previous, destination):
    same_source = previous and previous['year'] == year and previous['sourceUrl'] == url
    if same_source:
        with http.open(Request(url, method='HEAD'), timeout=30) as metadata:
            token = representation(url, metadata.headers)
            if token and previous['release'].endswith('-' + token):
                return None
    with http.open(url, timeout=120) as source:
        size = int(source.headers['Content-Length'])
        if source.status != 200 or not 0 < size <= MAX_DOWNLOAD:
            raise RefreshError('Unexpected archive size or status')
        token = representation(url, source.headers)
        digest = sha256()
        with destination.open('xb') as output:
            while chunk := source.read(1024 * 1024):
                if output.tell() + len(chunk) > size:
                    raise RefreshError('Excess data')
                output.write(chunk)
                if not token:
                    digest.update(chunk)
            if output.tell() != size:
                raise RefreshError('Truncated archive')
    token = token or digest.hexdigest()[:12]
    return None if same_source and previous['release'].endswith('-' + token) else token


def upload(key, path, content):
    request = Request(STORAGE + PREFIX + path, data=content, headers={
        'apikey': key, 'Authorization': 'Bearer ' + key, 'x-upsert': 'true',
        'Content-Type': 'application/json', 'Cache-Control': 'max-age=0' if path == 'latest.json' else 'max-age=3600',
    })
    with http.open(request, timeout=60) as response:
        if json.load(response).get('Key') != PREFIX + path:
            raise RefreshError('Unexpected upload acknowledgment')


def publish(key, manifest, previous, directory):
    if previous and (manifest['year'] < previous['year'] or manifest['asOf'] < previous['asOf']):
        raise RefreshError('Refusing to replace newer data')
    prefix = manifest['release'] + '/'
    for name in SHARDS:
        upload(key, prefix + name, (directory / name).read_bytes())
    # Verify a full anonymous read and check for competing updates before switching.
    with http.open(STORAGE + 'public/' + PREFIX + prefix + SHARDS[0], timeout=30) as response:
        if response.read() != (directory / SHARDS[0]).read_bytes():
            raise RefreshError('Failed public verification')
    if current_release(key) != previous:
        raise RefreshError('Manifest changed concurrently')
    upload(key, 'latest.json', json.dumps(manifest).encode())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--publish', action='store_true', help='upload to LoPro Supabase Storage')
    args = parser.parse_args()
    key = os.environ.get('SUPABASE_SERVICE_ROLE_KEY') if args.publish else None
    if args.publish and not key:
        parser.error('SUPABASE_SERVICE_ROLE_KEY is required for --publish')
    print('Checking the official TCAD supplemental export.', flush=True)
    with http.open(INDEX, timeout=30) as response:
        year, url = discover(response.read(2_000_000).decode())
    previous = current_release(key) if key else None
    with TemporaryDirectory() as temp:
        directory = Path(temp)
        archive = directory / 'source.zip'
        token = download(year, url, previous, archive)
        if not token:
            print('Published release is current.')
            return
        print('Checking layout, eligibility and peer groups.', flush=True)
        with ZipFile(archive) as source:
            manifest = build_release(source, directory, year, url, token)
        size = sum((directory / name).stat().st_size for name in SHARDS)
        print(f"Validated {manifest['release']} ({size:,} bytes).", flush=True)
        if key:
            print('Uploading public shards, then verifying public access.', flush=True)
            publish(key, manifest, previous, directory)
            print('Updated latest.json.')
        else:
            print('Dry run complete. Nothing uploaded.')


if __name__ == '__main__':
    try:
        main()
    except RefreshError as error:
        sys.exit(f'Refresh stopped. {error}.')
    except Exception as error:
        # Field conversion errors can contain raw source records. Keep them out of CI.
        status = f' HTTP {error.code}' if isinstance(error, HTTPError) else ''
        sys.exit(f'Refresh stopped ({type(error).__name__}{status}). Check the last step above.')
