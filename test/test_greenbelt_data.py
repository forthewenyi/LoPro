"""Greenbelt comparison index, eligibility and parcel geometry checks."""
from io import BytesIO
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import build_greenbelt as green

LAND = dict(property_id='1', tax_year='2026', source_id='tcad_2026_supp_dec', land_value='100000',
            lot_sqft='6500', land_method='LOT', land_class='C1', neighborhood_code='N1',
            subdivision_code='S1', market_value='350000')
RING = [[-98, 30], [-98, 30.4], [-97.6, 30.4], [-97.6, 30], [-98, 30]]


class GreenbeltTests(unittest.TestCase):
    def test_selects_only_positive_greenbelt_records_and_requires_corroboration(self):
        adjustments = {'1': [100000, 1.1, 'Greenbelt'], '2': [100000, 1.2, 'Creek'],
                       '3': [100000, 0.8, 'Greenbelt']}
        rows = [dict(LAND, property_id=pid) for pid in adjustments]
        self.assertEqual(green.select_land(rows, adjustments), {1: LAND})
        for wrong in ([], [LAND, LAND], [dict(LAND, tax_year='2025')], [dict(LAND, land_value='99000')],
                      [dict(LAND, source_id='unverified')]):
            with self.assertRaises(ValueError):
                green.select_land(wrong, adjustments)

    def test_profile_is_optional_and_omits_addresses(self):
        profiles = {1: [1, 'PRIVATE', 2100, 2010, 350000, 350000, 'R4', 'N1']}
        centers = {1: [30.2, -97.8]}
        expected = [6500, 'LOT', 'C1', 'N1', 'S1', 30.2, -97.8, 2100, 2010, 'R4', 350000]
        self.assertEqual(green.join({1: LAND}, profiles, centers)[1], expected)
        expected[7:10] = [None] * 3
        self.assertEqual(green.join({1: LAND}, {}, centers)[1], expected)
        for wrong in ({}, {2: centers[1]}, {1: [-97.8, 30.2]}):
            with self.assertRaises(ValueError):
                green.join({1: LAND}, profiles, wrong)
        with self.assertRaises(ValueError):
            green.join({1: dict(LAND, market_value='340000')}, profiles, centers)

    def test_area_centroid_accounts_for_holes_and_rejects_bad_geometry(self):
        self.assertEqual(green.centroid([RING]), [30.2, -97.8])
        hole = [[-97.95, 30.1], [-97.85, 30.1], [-97.85, 30.3], [-97.95, 30.3], [-97.95, 30.1]]
        self.assertEqual(green.centroid([RING, hole]), [30.2, -97.7857143])
        for invalid in ([], [RING[:-1]], [[[0, 0]] * 4], [[[-98, 30]] * 4]):
            with self.assertRaises(ValueError):
                green.centroid(invalid)

    @patch.object(green, 'urlopen')
    def test_gis_requires_complete_unique_parcel_ids(self, request):
        def serve(ids):
            data = {'geometryType': 'esriGeometryPolygon', 'spatialReference': {'wkid': 4326},
                    'features': [{'attributes': {'PROP_ID': pid}, 'geometry': {'rings': [RING]}} for pid in ids]}
            request.return_value = BytesIO(json.dumps(data).encode())
        serve([1])
        self.assertEqual(green.parcel_centroids([1]), {1: [30.2, -97.8]})
        for bad in ([1, 1], [], [2]):
            serve(bad)
            with self.assertRaises(ValueError):
                green.parcel_centroids([1])

    def test_complete_public_index(self):
        adjustments = json.loads(green.ADJUSTMENTS.read_text())
        index = json.loads(green.ADJUSTMENTS.with_name('greenbelt-2026.json').read_text())
        expected = {pid for pid, (_, factor, label) in adjustments.items() if label == 'Greenbelt' and factor > 1}
        self.assertEqual(set(index), expected)
        for lot, method, grade, hood, sub, lat, lon, area, year, home_class, market in index.values():
            self.assertTrue(lot > 0 and market > 0 and method and grade and hood and sub)
            self.assertTrue(green.in_county_bounds(lat, lon))
            if area is None:
                self.assertIsNone(year)
                self.assertIsNone(home_class)
            else:
                self.assertTrue(area > 0 and 1600 <= year <= 2026 and home_class)


if __name__ == '__main__':
    unittest.main()
