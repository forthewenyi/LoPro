#!/usr/bin/env python3
"""Import the TCAD December 2026 roll into one public CSV for parcel_evidence.

Run: python3 scripts/import_parcel_evidence.py OFFICIAL_ZIP NEW_OUTPUT.csv

The source ZIP and its 8.0.0.33 layout are linked by traviscad.org/publicinformation.
Only public real single-family parcels with unambiguous single lots and a reconciled
land value are eligible. A cohort uses exact recorded subdivision, neighborhood,
land pricing method, land class, and lot square footage. All summaries omit self.
"""
import argparse
from collections import Counter, defaultdict
import csv
import os
from pathlib import Path
import re
import tempfile
from zipfile import ZipFile

from import_appraisal_roll import YEAR, excluded_property, read_houses, text

SOURCE_ID = 'tcad_2026_supp_dec'
FIELDS = (
    'property_id', 'tax_year', 'subdivision_code', 'neighborhood_code', 'land_method',
    'land_class', 'lot_sqft', 'land_value', 'market_value', 'appraised_value', 'assessed_value',
    'homestead_applied', 'peer_count', 'lower_count', 'equal_count', 'higher_count',
    'median_land_value', 'lower_tier_value', 'lower_tier_count', 'source_id',
)


def property_records(archive, tax_year=YEAR):
    records = {}
    seen = set()
    blocked = set()
    with archive.open('PROP.TXT') as stream:
        for line in stream:
            if len(line) < 4860 or int(line[17:22]) != tax_year:
                raise ValueError('Unexpected fixed-width property format or tax year')
            pid = int(line[:12])
            if pid in seen:
                blocked.add(pid)
                continue
            seen.add(pid)
            if excluded_property(line) or int(line[679:691].strip() or b'0') != 0:
                continue
            if line[12:17].strip() != b'R' or line[2731:2741].strip() != b'A1' or line[2741:2751].strip() != b'A1':
                continue
            lot = line[1745:1795].strip()
            if not re.fullmatch(rb'(?:[A-Z]+|[0-9]+[A-Z]*|[0-9]+-[A-Z]+)', lot):
                continue
            sub, hood = text(line[1675:1685]), text(line[1685:1695])
            if not sub or not hood:
                continue
            market, appraised = int(line[4213:4227]), int(line[1915:1930])
            land = int(line[1795:1810]) + int(line[1810:1825])
            assessed = int(line[1945:1960])
            hs = {b'T': True, b'F': False}.get(line[2608:2609])
            if market <= 0 or appraised <= 0 or land <= 0 or assessed < 0:
                continue
            records[pid] = (sub, hood, market, appraised, assessed, hs, land)
    for pid in blocked:
        records.pop(pid, None)
    return records


def land_segments(archive, properties, houses, tax_year=YEAR):
    segments = {}
    seen = set()
    with archive.open('LAND_DET.TXT') as stream:
        for line in stream:
            if len(line) < 199 or int(line[12:16]) != tax_year:
                raise ValueError('Unexpected land detail format or year')
            pid = int(line[:12])
            if pid not in houses:
                continue
            if pid in seen:
                segments.pop(pid, None)
                continue
            seen.add(pid)
            if (line[28:38].strip() != b'LAND' or line[63:68].strip() != b'A1' or
                    line[154:155] != b'F' or not line[16:28].strip(b' 0')):
                continue
            sqft, acres_x10000, value = int(line[83:97]), int(line[69:83]), int(line[140:154])
            method, land_class = text(line[125:130]), text(line[130:140])
            if (not method or not land_class or sqft <= 0 or value != properties[pid][-1] or
                    (acres_x10000 and abs(sqft * 10000 - acres_x10000 * 43560) > 30000)):
                continue
            segments[pid] = (method, land_class, sqft)
    return segments


def cohort_summaries(frequencies):
    """Calculate each tier's distribution after removing exactly one subject."""
    values = sorted(frequencies.elements())
    n = len(values) - 1
    by_tier = {}
    lower = 0
    best_tier = None
    best_count = 0
    for value, freq in sorted(frequencies.items()):
        equal = freq - 1
        higher = n - lower - equal
        median = None
        if n:
            # 'lower' is the first occurrence of the subject's tier; skip that one value.
            middle1, middle2 = (n - 1) // 2, n // 2
            a = values[middle1 + (middle1 >= lower)]
            b = values[middle2 + (middle2 >= lower)]
            median = (a + b) // 2 if (a + b) % 2 == 0 else (a + b) / 2
        by_tier[value] = (n, lower, equal, higher, median, best_tier, best_count)
        # A frequency tie favors the higher, more conservative lower tier.
        if freq >= best_count:
            best_tier, best_count = value, freq
        lower += freq
    return by_tier


def land_records(archive, tax_year, source_id, include_peers=False):
    properties = property_records(archive, tax_year)
    houses = read_houses(archive, properties, tax_year)
    segments = land_segments(archive, properties, houses, tax_year)
    if not segments:
        raise ValueError('The archive contained no qualifying lots.')
    frequencies = defaultdict(Counter)
    for pid, segment in segments.items():
        prop = properties[pid]
        frequencies[prop[:2] + segment][prop[-1]] += 1
    stats = {key: cohort_summaries(freq) for key, freq in frequencies.items()}
    groups = defaultdict(list)
    if include_peers:
        for pid in sorted(segments):
            prop = properties[pid]
            key = prop[:2] + segments[pid]
            if 1 <= stats[key][prop[-1]][0] <= 40:
                groups[key].append((pid, prop[-1], prop[2]))
    for pid in sorted(segments):
        sub, hood, market, appraised, assessed, hs, land = properties[pid]
        method, land_class, sqft = segments[pid]
        key = (sub, hood, method, land_class, sqft)
        peers = [item for item in groups.get(key, ()) if item[0] != pid]
        row = (pid, tax_year, sub, hood, method, land_class, sqft, land, market,
               appraised, assessed, hs, *stats[key][land], source_id)
        yield dict(zip(FIELDS, row)), peers


def export(archive, destination):
    header = archive.read('APPR_HDR.TXT')
    if header[:10] != b'12/01/2026' or header[56:60] != b'2026' or header[174:184].strip() != b'8.0.0.33':
        raise ValueError('Expected the December 2026 TCAD supplemental roll, format 8.0.0.33.')
    writer = csv.DictWriter(destination, FIELDS, lineterminator='\n')
    writer.writeheader()
    total = grouped = 0
    for row, _ in land_records(archive, YEAR, SOURCE_ID):
        if row['homestead_applied'] is not None:
            row['homestead_applied'] = str(row['homestead_applied']).lower()
        writer.writerow(row)
        total += 1
        grouped += bool(row['peer_count'])
    return total, grouped


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    if args.output.exists():
        parser.error('Use a new output path.')
    args.output.parent.mkdir(parents=True, exist_ok=True)
    temp = None
    try:
        with tempfile.NamedTemporaryFile(dir=args.output.parent, mode='w', encoding='utf-8',
                                         newline='', delete=False) as out, ZipFile(args.archive) as archive:
            temp = out.name
            total, grouped = export(archive, out)
        os.replace(temp, args.output)
    finally:
        if temp:
            Path(temp).unlink(missing_ok=True)
    print(f'{total:,} eligible parcels; {grouped:,} with at least one other eligible exact-lot peer; '
          f'{args.output.stat().st_size:,} bytes.')


if __name__ == '__main__':
    main()
