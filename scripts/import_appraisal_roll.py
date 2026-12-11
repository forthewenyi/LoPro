#!/usr/bin/env python3
"""Create 256 public parcel comparison shards from TCAD's December 2026 supplemental roll.

Usage: python3 scripts/import_appraisal_roll.py OFFICIAL_EXPORT.zip NEW_OUTPUT_DIRECTORY

Use the TCAD public information page's 2026 Supplemental Appraisal Roll Export.
The source is a ZIP of fixed-width data described in Legacy8.0.33-AppraisalExportLayout.
A shard contains one copy of each property. Candidate IDs reference rows in their own
shards. The importer reads four members in place and never extracts owner records.
"""

import argparse
from bisect import bisect_left
from collections import Counter, defaultdict
from heapq import nsmallest
import json
import re
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile


YEAR = 2026
SOURCE = 'https://traviscad.org/wp-content/largefiles/travis_SUPP%20337_2026_WEBSITE%20EXPORT_Renamed.zip'
SOURCE_LABEL = 'TCAD 2026 Supplemental Appraisal Roll Export, December 2026'
FLOORS = {b'1ST', b'2ND', b'3RD', b'4TH', b'5TH', b'1/2', b'ADDL'}
# Exclude homes where reconstructing the main above-ground living area needs an interpretation.
AMBIGUOUS_COMPONENTS = {b'RSBLW', b'FBSMT', b'483', b'283', b'343'}


def text(field):
    return ' '.join(field.decode('cp1252', errors='replace').split())


def excluded_property(line):
    # Test every owner's current, January 1, and appraisal privacy flags.
    flags = line[989:991] + line[2568:2570] + line[4858:4860]
    return bool(flags.strip(b' F') or line[34:36].strip() == b'D' or line[678:679] == b'T')


def read_properties(archive, tax_year=YEAR):
    """Layout sheet Property. Keep only the physical situs and publicly displayable records."""
    records = {}
    blocked = set()
    expected_land = {}
    with archive.open('PROP.TXT') as source:
        for line in source:
            if len(line) < 4860 or int(line[17:22]) != tax_year:
                raise ValueError('Unexpected property record format or year')
            pid = int(line[0:12])
            # Every owner row must be safe to publish. Never read owner names or mailing addresses.
            if excluded_property(line):
                blocked.add(pid)
                continue
            if line[12:17].strip() != b'R' or line[2731:2741].strip() != b'A1':
                continue
            hood = text(line[1685:1695])
            number, street = text(line[4459:4474]), text(line[1049:1099])
            if not (hood and number and street):
                continue
            unit = text(line[4474:4479])
            address = ' '.join(filter(None, [number, text(line[1039:1049]), street,
                                            text(line[1099:1109]), '#' + unit if unit else '']))
            market, appraised = int(line[4213:4227]), int(line[1915:1930])
            if market <= 0 or appraised <= 0:
                continue
            profile = (address, market, appraised, hood)
            if pid in records:
                if records[pid] != profile:
                    blocked.add(pid)
                expected_land.pop(pid, None)
            else:
                # Only publish land figures for one whole property record and a simple, single lot.
                # Numeric ranges, undivided ownership, and unspecified lots need manual review.
                lot = line[1745:1795].strip()
                if (re.fullmatch(rb'(?:[A-Z]+|[0-9]+[A-Z]*|[0-9]+-[A-Z]+)', lot)
                        and int(line[679:691].strip() or b'0') == 0):
                    expected_land[pid] = int(line[1795:1810]) + int(line[1810:1825])
            records[pid] = profile
    for pid in blocked:
        records.pop(pid, None)
    return records, expected_land


def read_houses(archive, properties, tax_year=YEAR):
    """Layout sheet Improvement. Compare just a single, non-omitted one-family dwelling."""
    houses = {}
    excluded = set()
    with archive.open('IMP_INFO.TXT') as source:
        for line in source:
            if int(line[12:16]) != tax_year:
                raise ValueError('Unexpected improvement record year')
            pid = int(line[:12])
            if pid not in properties or line[98:99] != b'N':
                continue
            code = line[28:38].strip()
            if code == b'01' and line[63:68].strip() == b'A1':
                improvement = int(line[16:28])
                if pid in houses and houses[pid] != improvement:
                    excluded.add(pid)
                houses[pid] = improvement
            elif code != b'00':
                # An additional dwelling, ADU or other separately valued building changes total value.
                excluded.add(pid)
    for pid in excluded:
        houses.pop(pid, None)
    return houses


def build_profiles(archive, properties, houses, tax_year=YEAR):
    """Use the floor-component area in IMP_DET; garage, HVAC and total gross area are excluded."""
    floors = {}
    excluded = set()
    with archive.open('IMP_DET.TXT') as source:
        for line in source:
            component = line[40:50].strip()
            if component not in FLOORS and component not in AMBIGUOUS_COMPONENTS:
                continue
            pid = int(line[:12])
            if houses.get(pid) != int(line[16:28]):
                continue
            if int(line[12:16]) != tax_year:
                raise ValueError('Unexpected improvement detail year')
            if component in AMBIGUOUS_COMPONENTS:
                excluded.add(pid)
                continue
            cls = text(line[75:85])
            year = int(line[85:89].strip() or b'0')
            area = float(line[93:108].strip() or b'0')
            if not (cls and 1600 <= year <= tax_year and 0 < area < 100000 and area.is_integer()):
                excluded.add(pid)
                continue
            total, first_floor, main_year, main_cls = floors.get(pid, (0, False, year, cls))
            if year != main_year or cls != main_cls:
                # Remodels, additions of a different vintage and mixed-grade floor segments need review.
                excluded.add(pid)
            floors[pid] = (total + int(area), first_floor or component == b'1ST', main_year, main_cls)
    profiles = {}
    for pid, (area, first_floor, year, cls) in floors.items():
        if not first_floor or pid in excluded:
            continue
        address, market, appraised, hood = properties[pid]
        profiles[pid] = [pid, address, area, year, market, appraised, cls, hood]
    return profiles


def append_land(archive, profiles, expected_land, tax_year=YEAR):
    """Read a single residential land segment; check its market value against the property total."""
    single = {}
    with archive.open('LAND_DET.TXT') as source:
        for line in source:
            if len(line) < 199 or int(line[12:16]) != tax_year:
                raise ValueError('Unexpected land detail format or year')
            pid = int(line[:12])
            if pid not in profiles or not expected_land.get(pid):
                continue
            if pid in single:
                single[pid] = None
                continue
            single[pid] = None
            if (line[28:38].strip() != b'LAND' or line[63:68].strip() != b'A1' or
                    line[154:155] != b'F' or not line[16:28].strip(b' 0')):
                continue
            sqft = int(line[83:97])
            acres_x10000 = int(line[69:83])
            value = int(line[140:154])
            # Four-decimal acres and integer square feet may differ by a few square feet from rounding.
            if acres_x10000 and abs(sqft * 10000 - acres_x10000 * 43560) > 30000:
                continue
            if sqft > 0 and value > 0 and value == expected_land[pid]:
                single[pid] = (sqft, value)
    for pid, row in profiles.items():
        row.extend(single.get(pid) or (None, None))


def index_profiles(profiles):
    groups = defaultdict(lambda: defaultdict(lambda: defaultdict(list)))
    for pid, row in profiles.items():
        groups[row[7], row[6]][row[3]][row[2]].append(pid)
    index = {}
    for group, years in groups.items():
        index[group] = {}
        for year, by_area in years.items():
            # Keep four per tied size: self plus three other candidates at most.
            index[group][year] = (sorted(by_area), {a: sorted(ids)[:4] for a, ids in by_area.items()})
    return index


def candidate_ids(row, index):
    pid, _, area, year, _, _, cls, hood = row[:8]
    scores = []
    for other_year, (areas, ids) in index[hood, cls].items():
        years_apart = abs(year - other_year)
        if years_apart > 10:
            continue
        pos = bisect_left(areas, area)
        # The nearest three IDs on each side suffice for the global top three.
        for i, step in ((pos - 1, -1), (pos, 1)):
            found = 0
            while 0 <= i < len(areas) and found < 3:
                other_area = areas[i]
                delta = abs(area - other_area)
                if 20 * delta > 3 * area:
                    break
                score = 200 * delta + 3 * area * years_apart  # equal normalized size and age weights
                for other_id in ids[other_area]:
                    if other_id != pid:
                        scores.append((score, other_id))
                        found += 1
                i += step
    return [other_id for _, other_id in nsmallest(3, scores)]


def write_shards(profiles, index, directory, land_entries=None):
    land_entries = land_entries or {}
    counts = Counter()
    ids_by_shard = [[] for _ in range(256)]
    for pid in sorted(profiles.keys() | land_entries.keys()):
        ids_by_shard[pid % 256].append(pid)
    for bucket, ids in enumerate(ids_by_shard):
        shard = {}
        for pid in ids:
            entry = dict(land_entries.get(pid, {}))
            if pid in profiles:
                row = profiles[pid]
                comps = candidate_ids(row, index)
                counts[len(comps)] += 1
                entry.update(s=row, c=comps)
            shard[pid] = entry
        with (directory / f'{bucket:02x}.json').open('w', encoding='utf-8') as out:
            json.dump(shard, out, ensure_ascii=False, separators=(',', ':'))
            out.write('\n')
    return counts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('output', type=Path, help='new directory populated only after a complete import')
    args = parser.parse_args()
    if args.output.exists():
        parser.error('Choose a fresh output directory to keep prior output intact.')
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(args.archive) as archive:
        header = archive.read('APPR_HDR.TXT')
        if header[:10] != b'12/01/2026' or header[56:60] != b'2026' or header[174:184].strip() != b'8.0.0.33':
            raise ValueError('Input does not match the verified December 2026 roll and layout')
        props, expected_land = read_properties(archive)
        houses = read_houses(archive, props)
        profiles = build_profiles(archive, props, houses)
        append_land(archive, profiles, expected_land)
    if not profiles:
        raise ValueError('No eligible single-family homes; check the input format')
    print(f'{len(props):,} public A1 records; {len(houses):,} single dwellings; {len(profiles):,} profiles', flush=True)
    index = index_profiles(profiles)
    with TemporaryDirectory(dir=args.output.parent) as temp:
        staging = Path(temp) / 'shards'
        staging.mkdir()
        counts = write_shards(profiles, index, staging)
        if sum(counts.values()) != len(profiles):
            raise RuntimeError('Incomplete shard output')
        staging.rename(args.output)
    print(json.dumps({'source': SOURCE_LABEL, 'url': SOURCE, 'profiles': len(profiles),
                      'with_land': sum(row[8] is not None for row in profiles.values()),
                      'comparable_counts': counts, 'shard_bytes': sum(f.stat().st_size for f in args.output.glob('*.json'))}))


if __name__ == '__main__':
    main()
