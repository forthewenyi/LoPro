"""Public index contract, provenance checks and privacy filters using synthetic data."""
from copy import deepcopy
from io import BytesIO
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import import_land_adjustments as sites


def example(pid=100):
    land = {
        'landType': 'LAND', 'stateCd': 'A1', 'sizeSqft': 5999.87, 'mktMethod': 'LOT',
        'mktLandModifier': 1.15, 'pLandID': 123, 'notes': ['PRIVATE'],
        'adjustments': [{'pLandID': 123, 'adjustPct': 115, 'adjustAmount': 0, 'segmentType': 'land',
                         'adjustDescription': 'Greenbelt', 'adjustType': 'user defined percent'}],
    }
    return {
        'pID': pid, 'pYear': 2026, 'propType': 'R', 'isUDI': 0, 'inactive': 0,
        'owners': [{'name': 'PRIVATE'}], 'valuations': [
            {'details': {'cost-local': {'land': [land]}}}, {'landValue': 115000},
        ],
    }


class SiteAdjustmentTests(unittest.TestCase):
    def test_bundled_index_only_exposes_approved_fields(self):
        path = Path(__file__).resolve().parents[1] / 'data' / 'land-adjustments-2026.json'
        records = json.loads(path.read_text())
        self.assertTrue(records)
        for pid, (land, modifier, label) in records.items():
            self.assertRegex(pid, r'^[1-9][0-9]*$')
            self.assertIs(type(land), int)
            self.assertGreater(land, 0)
            self.assertTrue(0 < modifier < 10 and modifier != 1)
            self.assertIn(label, sites.SITES)

    def test_filter_by_eligible_pid_and_require_exact_source_hashes(self):
        records = json.dumps([example(), example(101)], indent=1)
        with TemporaryDirectory() as folder:
            csv = Path(folder) / 'public.csv'
            csv.write_text('property_id,land_value,lot_sqft,land_method\n100,115000,6000,LOT\n')
            source = Path(folder) / 'special.zip'
            with ZipFile(source, 'w') as archive:
                archive.writestr(sites.MEMBER, records)
            with self.assertRaises(ValueError):
                sites.build(source, csv)
            with patch.multiple(sites, ZIP_SHA256=sites.digest(source), CSV_SHA256=sites.digest(csv)):
                self.assertEqual(sites.build(source, csv), {100: [115000, 1.15, 'Greenbelt']})
                csv.write_text(csv.read_text() + '101,115000,6000,LOT\n')
                with self.assertRaises(ValueError):
                    sites.build(source, csv)

    def test_reject_ambiguous_private_and_mismatched_fields(self):
        def filtered(item):
            self.assertIsNone(sites.site_adjustment(item, (115000, 6000, 'LOT')))

        for changes in ({'isUDI': 1}, {'inactive': 1}, {'owners': [{}, {}]}, {'pYear': 2025}):
            filtered({**example(), **changes})
        for changes in ({'adjustAmount': 300}, {'pLandID': 999}, {'adjustDescription': 'PRIVATE'},
                        {'adjustPct': 105}, {'segmentType': 'improvement'}):
            item = example()
            item['valuations'][0]['details']['cost-local']['land'][0]['adjustments'][0].update(changes)
            filtered(item)
        for changes in ({'mktLandModifier': 1}, {'mktMethod': 'AC'}, {'sizeSqft': 6001}, {'stateCd': 'F1'}):
            item = example()
            item['valuations'][0]['details']['cost-local']['land'][0].update(changes)
            filtered(item)
        item = example()
        item['valuations'][1]['landValue'] = 117000
        filtered(item)
        item = example()
        land = item['valuations'][0]['details']['cost-local']['land']
        land.append(deepcopy(land[0]))
        filtered(item)
        land.pop()
        land[0]['adjustments'] *= 2
        filtered(item)

    def test_record_boundaries_and_duplicate_ids(self):
        data = json.dumps([example(2), example()], indent=1).encode()
        self.assertEqual(len(list(sites.raw_records(BytesIO(data), size=7))), 2)
        with self.assertRaises(ValueError):
            list(sites.raw_records(BytesIO(data[:-2])))
        with self.assertRaises(ValueError):
            duplicates = json.dumps([example(), example()], indent=1).encode()
            list(sites.properties(BytesIO(duplicates), {100}))


if __name__ == '__main__':
    unittest.main()
