#!/usr/bin/env python3
"""Build the December 2026 Greenbelt comparison index with current GIS centroids.

Run: python3 scripts/build_greenbelt.py TCAD_DEC_2026_ZIP PARCEL_EVIDENCE_CSV NEW_OUTPUT_JSON

Use the official fixed-width TCAD December 2026 supplemental ZIP and the CSV
from import_parcel_evidence.py. The special export supplies the adjustment index.
Only public property IDs are sent to the Travis County GIS polygon service.
"""
import argparse
from collections import Counter
import csv
import json
from pathlib import Path
import time
from urllib.parse import urlencode
from urllib.request import urlopen
from zipfile import ZipFile

from import_appraisal_roll import build_profiles, read_houses
from import_land_adjustments import CSV_SHA256, digest
from import_parcel_evidence import SOURCE_ID

ROLL_SHA256 = '1361502b8ff3bcab9b6f7c8fa31579b8aee6006f9ef9c14ded82a74be19355a5'
ADJUSTMENTS = Path(__file__).resolve().parents[1] / 'data' / 'land-adjustments-2026.json'


def select_land(rows, adjustments):
    wanted = {int(pid): value for pid, (value, factor, label) in adjustments.items()
              if label == 'Greenbelt' and factor > 1}
    land = {}
    for row in rows:
        pid = int(row['property_id'])
        if pid not in wanted:
            continue
        if (pid in land or row['tax_year'] != '2026' or row['source_id'] != SOURCE_ID
                or int(row['land_value']) != wanted[pid]):
            raise ValueError('Ambiguous or mismatched Greenbelt property')
        land[pid] = row
    if not land or land.keys() != wanted.keys():
        raise ValueError('Missing eligible land records')
    return land


def read_roll(archive, evidence):
    # Pin both inputs. The vetted CSV excludes suppressed, confidential and
    # ambiguous properties, including houses with multiple land segments.
    if digest(archive) != ROLL_SHA256 or digest(evidence) != CSV_SHA256:
        raise ValueError('Expected the December 2026 ZIP and matching public CSV')
    with evidence.open(encoding='utf-8') as file:
        land = select_land(csv.DictReader(file), json.loads(ADJUSTMENTS.read_text()))
    # Reuse the profile eligibility checks without pulling in street addresses.
    properties = {pid: ('', int(row['market_value']), int(row['appraised_value']), row['neighborhood_code'])
                  for pid, row in land.items()}
    with ZipFile(archive) as source:
        houses = read_houses(source, properties)
        profiles = build_profiles(source, properties, houses)
    return land, profiles


GIS = 'https://gis.traviscountytx.gov/server1/rest/services/Boundaries_and_Jurisdictions/TCAD/MapServer/0/query'


def in_county_bounds(lat, lon):
    # Loose geographic bounds for Travis County, independent of response metadata.
    return 29.9 < lat < 30.8 and -98.4 < lon < -97.25


def centroid(rings):
    """Planar signed-area centroid of ArcGIS polygons in WGS84. Holes subtract."""
    if not rings or not rings[0]:
        raise ValueError('Missing parcel boundary')
    # Translate the origin near the parcel to reduce floating point cancellation.
    x0, y0 = rings[0][0]
    area = cx = cy = 0.0
    for ring in rings:
        if len(ring) < 4 or ring[0] != ring[-1]:
            raise ValueError('Unclosed parcel boundary')
        for (x, y), (u, v) in zip(ring, ring[1:]):
            if not in_county_bounds(y, x):
                raise ValueError('Coordinate outside Travis County bounds')
            x, y, u, v = x - x0, y - y0, u - x0, v - y0
            cross = x * v - u * y
            area += cross
            cx += (x + u) * cross
            cy += (y + v) * cross
    if not area:
        raise ValueError('Empty parcel area')
    lat, lon = y0 + cy / (3 * area), x0 + cx / (3 * area)
    if not in_county_bounds(lat, lon):
        raise ValueError('Centroid outside Travis County bounds')
    return [round(lat, 7), round(lon, 7)]


def parcel_centroids(ids):
    ids = sorted(ids)
    centers = {}
    for i in range(0, len(ids), 175):
        batch = ids[i:i + 175]
        params = urlencode(dict(where='PROP_ID IN (' + ','.join(map(str, batch)) + ')',
                                outFields='PROP_ID', returnGeometry='true', outSR=4326, f='json'))
        for attempt in range(3):
            try:
                with urlopen(GIS + '?' + params, timeout=30) as response:
                    data = json.load(response)
                break
            except OSError:
                if attempt == 2:
                    raise
                time.sleep(2 ** attempt)
        if (data.get('error') or data.get('exceededTransferLimit') or
                data['spatialReference']['wkid'] != 4326 or data['geometryType'] != 'esriGeometryPolygon'):
            raise ValueError('Unexpected or incomplete parcel response')
        features = data['features']
        if Counter(f['attributes']['PROP_ID'] for f in features) != Counter(batch):
            raise ValueError('Missing, duplicate or unexpected parcel ID')
        for feature in features:
            pid = feature['attributes']['PROP_ID']
            centers[pid] = centroid(feature['geometry']['rings'])
    return centers


def join(land, profiles, centers):
    if centers.keys() != land.keys() or not profiles.keys() <= land.keys():
        raise ValueError('Mismatched land, profile and GIS data')
    output = {}
    for pid, row in land.items():
        lat, lon = centers[pid]
        if not in_county_bounds(lat, lon):
            raise ValueError('Invalid parcel centroid')
        market = int(row['market_value'])
        area = year = grade = None
        if pid in profiles:
            profile_id, _, area, year, home_market, _, grade, hood = profiles[pid]
            if profile_id != pid or home_market != market or hood != row['neighborhood_code']:
                raise ValueError('Inconsistent property profile')
        output[pid] = [int(row['lot_sqft']), row['land_method'], row['land_class'],
                       row['neighborhood_code'], row['subdivision_code'], lat, lon,
                       area, year, grade, market]
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('evidence', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    if args.output.exists():
        parser.error('Use a fresh output path.')
    land, profiles = read_roll(args.archive, args.evidence)
    output = join(land, profiles, parcel_centroids(land))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open('x', encoding='utf-8') as file:
        json.dump(output, file, separators=(',', ':'), sort_keys=True, allow_nan=False)
        file.write('\n')
    print(f'{len(output):,} public lots, {len(profiles):,} with building details.')


if __name__ == '__main__':
    main()
