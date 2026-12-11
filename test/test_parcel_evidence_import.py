"""Run with python3 -m unittest discover -s test -p 'test_*.py'."""
import csv
from io import BytesIO, StringIO
from pathlib import Path
import sys
import unittest
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from import_parcel_evidence import cohort_summaries, export


def record(width, values):
    raw = bytearray(b' ' * width)
    for start, stop, value in values:
        encoded = str(value).encode('ascii')
        raw[start - 1:stop] = encoded.ljust(stop - start + 1)
    return bytes(raw) + b'\r\n'


class ImportTests(unittest.TestCase):
    def test_medians_and_ties(self):
        from collections import Counter
        self.assertEqual(cohort_summaries(Counter([10]))[10], (0, 0, 0, 0, None, None, 0))
        values = [100, 100, 200, 200, 300, 401]
        result = cohort_summaries(Counter(values))
        self.assertEqual(result[300], (5, 4, 0, 1, 200, 200, 2))
        self.assertEqual(result[100], (5, 0, 1, 4, 200, None, 0))
        self.assertEqual(cohort_summaries(Counter([3, 4, 7]))[3][4], 5.5)

    def test_county_formats_and_population_filters(self):
        prop_rows, land_rows, houses = [], [], []
        def add(pid, land, *, size=6000, privacy='FF', cls='T1', sub='SUB', duplicate=False):
            p = record(9922, [(1,12,pid),(13,17,'R'),(18,22,2026),(679,679,'F'),
                              (990,991,privacy),(1676,1685,sub),(1686,1695,'HOOD'),
                              (1746,1795,'13'),(1796,1810,land),(1811,1825,0),(1916,1930,300000),
                              (1946,1960,290000),(2609,2609,'T'),(2732,2741,'A1'),(2742,2751,'A1'),
                              (4214,4227,300000)])
            prop_rows.append(p)
            houses.append(record(114, [(1,12,pid),(13,16,2026),(17,28,pid),(29,38,'01'),(64,68,'A1'),(99,99,'N')]))
            l = record(199, [(1,12,pid),(13,16,2026),(17,28,pid),(29,38,'LAND'),(64,68,'A1'),
                             (70,83,0),(84,97,size),(126,130,'LOT'),(131,140,cls),(141,154,land),(155,155,'F')])
            land_rows.append(l)
            if duplicate:
                land_rows.append(l)
        add(1,100); add(2,80); add(3,100); add(4,120)
        add(5,80,privacy='TF'); add(6,80,duplicate=True)
        add(7,90,size=6001); add(8,88,cls='T2'); add(9,100,sub='OTHER')
        buffer = BytesIO()
        with ZipFile(buffer,'w') as archive:
            archive.writestr('APPR_HDR.TXT', record(244, [(1,10,'12/01/2026'),(57,60,'2026'),(175,184,'8.0.0.33')]))
            archive.writestr('PROP.TXT',b''.join(prop_rows))
            archive.writestr('IMP_INFO.TXT',b''.join(houses))
            archive.writestr('LAND_DET.TXT',b''.join(land_rows))
        output = StringIO()
        with ZipFile(buffer) as archive:
            self.assertEqual(export(archive,output),(7,4))
        rows = {r['property_id']:r for r in csv.DictReader(StringIO(output.getvalue()))}
        self.assertEqual(set(rows),set('1234789'))
        home = rows['1']
        self.assertEqual([home[k] for k in ('peer_count','lower_count','equal_count','higher_count',
                         'median_land_value','lower_tier_value','lower_tier_count')],['3','1','1','1','100','80','1'])
        self.assertEqual(rows['7']['median_land_value'],'')
        self.assertEqual(home['homestead_applied'],'true')
        self.assertEqual(len(home),20)


if __name__ == '__main__':
    unittest.main()
