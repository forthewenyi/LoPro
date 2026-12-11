#!/usr/bin/env python3
"""Build data/travis-context.json from 2025 U.S. Census Bureau TIGER/Line files.

Install the build-only packages in a virtual environment:
    python -m pip install pyshp==2.3.1 shapely==2.1.2 pyproj==3.7.2
    python scripts/build_map_context.py

The browser uses the checked-in geometry and never requests a basemap service.
Boundary and water are closed rings (even-odd fill), roads are polylines and
labels are [longitude, latitude, text]. This simplified map is for orientation.
"""
import hashlib
import json
import re
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import urlopen

import shapefile
from pyproj import Transformer
from shapely import get_parts, line_merge, set_precision, unary_union
from shapely.geometry import Point, shape
from shapely.ops import nearest_points, transform

BASE = 'https://www2.census.gov/geo/tiger/TIGER2025/'
SOURCES = {
    'COUNTY': ('us_county', '9c6e9d9076abce2670d1de255de3710c35ecca00a7005d88e012dec52d95f763'),
    'AREAWATER': ('48453_areawater', 'd9b5dfb1387fd9c33299e28f2c4ecc136c0e988c24019e3b3eaadaf20eb21547'),
    'ROADS': ('48453_roads', 'bdf25640c53babb2916e1c1a20c083145aa57fbcdf5630de410f2319aea1e599'),
}
OUTPUT = Path(__file__).resolve().parents[1] / 'data' / 'travis-context.json'

# Work in NAD83 / UTM zone 14N so simplification tolerances are in meters.
project = Transformer.from_crs(4269, 26914, always_xy=True).transform
to_wgs84 = Transformer.from_crs(26914, 4326, always_xy=True).transform

# Approximate label positions, snapped to the named road below.
LABELS = [
    ('I- 35', 'I-35', -97.678, 30.386), ('I- 35', 'I-35', -97.774, 30.180),
    ('US Hwy 183', '183', -97.751, 30.404), ('US Hwy 183', '183', -97.665, 30.288),
    ('US Hwy 290', '290', -97.64, 30.33), ('US Hwy 290', '290', -97.934, 30.230),
    ('State Hwy 71', '71', -98.005, 30.319), ('State Hwy 71', '71', -97.632, 30.199),
    ('State Loop 1', 'Loop 1', -97.756, 30.320), ('State Loop 360', '360', -97.819, 30.287),
    ('State Hwy 130', '130', -97.585, 30.395), ('State Hwy 130', '130', -97.65, 30.158),
    ('State Hwy 45', '45', -97.740, 30.088), ('Ranch Rd 620 N', '620', -97.922, 30.395),
    ('Ranch Rd 2222', '2222', -97.81, 30.378), ('FM 969', '969', -97.56, 30.25),
]


def download(folder, layer):
    name, digest = SOURCES[layer]
    path = folder / (layer + '.zip')
    sha = hashlib.sha256()
    url = f'{BASE}{layer}/tl_2025_{name}.zip'
    with urlopen(url, timeout=120) as response, path.open('wb') as archive:
        for chunk in iter(lambda: response.read(1 << 20), b''):
            archive.write(chunk)
            sha.update(chunk)
    if sha.hexdigest() != digest:
        raise ValueError(f'Unexpected Census archive for {layer}')
    return shapefile.Reader(str(path))


def geometry(feature):
    return transform(project, shape(feature.__geo_interface__))


def coordinates(line):
    return [[round(x, 5), round(y, 5)] for x, y in line.coords]


def wgs84(geom, meters):
    return set_precision(transform(to_wgs84, geom.simplify(meters)), 0.00001)


def rings(geom, tolerance):
    return [coordinates(ring) for poly in get_parts(wgs84(geom, tolerance))
            for ring in (poly.exterior, *poly.interiors)]


def build(folder):
    with download(folder, 'COUNTY') as counties:
        index = next(row.oid for row in counties.iterRecords(fields=['GEOID']) if row.GEOID == '48453')
        county = geometry(counties.shape(index))
    with download(folder, 'AREAWATER') as water:
        lakes = unary_union([geometry(row.shape) for row in water.iterShapeRecords()
                            if row.record.AWATER >= 20000]).intersection(county)
    routes = {}
    with download(folder, 'ROADS') as roads:
        for row in roads.iterShapeRecords():
            name = row.record.FULLNAME
            # Primary and secondary roads, plus numbered rural routes and
            # selected connecting arterials classified locally in TIGER.
            if row.record.MTFCC not in ('S1100', 'S1200'):
                if row.record.MTFCC != 'S1400' or not (
                    re.search(r'\b(FM|RM|Ranch Rd) \d+', name) or
                    name.endswith(('Parmer Ln', 'Lamar Blvd', 'Airport Blvd', 'Congress Ave',
                                   'Martin Luther King Jr Blvd', 'Koenig Ln', 'Bee Caves Rd',
                                   'Manchaca Rd', 'Hamilton Pool Rd', 'Lohman Ford Rd'))
                ):
                    continue
            routes.setdefault(name, []).append(geometry(row.shape))
    # Merge exact overlaps where one stretch of road has several route names.
    network = unary_union([g for group in routes.values() for g in group]).intersection(county)
    lines = line_merge(network)
    roads = [coordinates(line) for line in get_parts(wgs84(lines, 12)) if line.geom_type == 'LineString']
    labels = []
    for route, text, x, y in LABELS:
        point, _ = nearest_points(unary_union(routes[route]), Point(project(x, y)))
        if not county.covers(point):
            raise ValueError(f'Label {text} falls outside Travis County')
        lon, lat = to_wgs84(point.x, point.y)
        labels.append([round(lon, 5), round(lat, 5), text])
    return {'boundary': rings(county, 15), 'water': rings(lakes, 12), 'roads': roads, 'labels': labels}


if __name__ == '__main__':
    with TemporaryDirectory() as temp:
        context = build(Path(temp))
    OUTPUT.parent.mkdir(exist_ok=True)
    OUTPUT.write_text(json.dumps(context, separators=(',', ':')) + '\n', encoding='utf-8')
    print(f'Wrote {OUTPUT.name} ({OUTPUT.stat().st_size:,} bytes)')
