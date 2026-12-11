"""Synthetic county archive and mocked Storage. These tests never contact a live project."""
from datetime import datetime
from io import BytesIO
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import refresh_roll as roll

BASE = 'https://traviscad.org/wp-content/largefiles/'
URL = BASE + 'sample%20supp.zip'
MANIFEST = dict(version=1, year=2027, asOf='2027-09-01',
                release='20270901-123456789abc', sourceUrl=URL)


def sample_archive(layout='8.0.0.33'):
    def record(width, fields):
        row = bytearray(b' ' * width)
        for start, value in fields.items():
            data = str(value).encode('ascii')
            row[start-1:start-1+len(data)] = data
        return bytes(row) + b'\r\n'

    header = record(244, {1:'09/01/2027', 57:2027, 175:layout})
    props, houses, floors, lots = [], [], [], []
    for pid in range(1, 8):
        # Two matching profiles, a land-only and a profile-only record, then
        # one withheld property for each pair of confidentiality flags.
        value = 1000 + pid
        privacy = {5:{991:'T'}, 6:{2569:'T'}, 7:{4860:'T'}}.get(pid, {})
        props.append(record(9922, {
            1:pid, 13:'R', 18:2027, 609:'PRIVATE', 679:'F', 1050:'EXAMPLE', 1676:'SUB',
            1686:'HOOD', 1746:pid, 1796:value, 1811:0, 1916:50000, 1946:47000, 2609:'T',
            2732:'A1', 2742:'A1', 4214:50000, 4460:pid, **privacy,
        }))
        houses.append(record(114, {1:pid, 13:2027, 17:pid, 29:'01', 64:'A1', 99:'N'}))
        if pid != 3:
            floors.append(record(108, {1:pid, 13:2027, 17:pid, 41:'1ST', 76:'A', 86:2027, 94:1100}))
        if pid != 4:
            lots.append(record(199, {1:pid, 13:2027, 17:pid, 29:'LAND', 64:'A1', 70:0, 84:5500,
                                     126:'LOT', 131:'A', 141:value, 155:'F'}))
    data = BytesIO()
    with ZipFile(data, 'w') as archive:
        archive.writestr('APPR_HDR.TXT', header)
        for name, lines in [('PROP', props), ('IMP_INFO', houses), ('IMP_DET', floors), ('LAND_DET', lots)]:
            archive.writestr(name + '.TXT', b''.join(lines))
    return ZipFile(data)


class RefreshTests(unittest.TestCase):
    def test_only_the_newest_unambiguous_official_supplement(self):
        def link(year, url):
            return f'<a href="{url}">{year} Supplemental Appraisal Roll Export</a>'

        page = link(2026, BASE + 'old.zip') + link(2027, URL)
        page += f'<a href="{BASE}special.zip">2027 Supplemental Special Export (JSON)</a>'
        self.assertEqual(roll.discover(page), (2027, URL))
        for item in (page + link(2027, BASE + 'other.zip'), link(2027, 'https://elsewhere.invalid/file.zip'),
                     link(2027, BASE + '../file.zip'), link(2027, BASE + '%2f..%2ffile.zip'), ''):
            with self.assertRaises(ValueError):
                roll.discover(item)

    @patch.object(roll, 'datetime', wraps=datetime)
    def test_combined_release_is_year_checked_and_excludes_private_records(self, clock):
        clock.now.return_value = datetime(2027, 9, 1)
        with TemporaryDirectory() as temp, sample_archive() as archive:
            path = Path(temp)
            with patch.object(roll, 'MIN_RECORDS', 3):
                self.assertEqual(roll.build_release(archive, path, 2027, URL, '123456789abc'), MANIFEST)
            self.assertEqual(sorted(p.name for p in path.iterdir()), list(roll.SHARDS))
            records = {}
            for file in path.iterdir():
                for pid, row in json.loads(file.read_text()).items():
                    self.assertEqual(file.name, f'{int(pid) % 256:02x}.json')
                    records[pid] = row
            self.assertEqual(set(records), set('1234'))
            self.assertNotIn('PRIVATE', json.dumps(records))
            self.assertEqual(records['1']['p'], [[2, 1002, 50000], [3, 1003, 50000]])
            self.assertEqual(records['1']['c'], [2, 4])
            self.assertEqual(records['1']['l']['source_id'], 'tcad_' + MANIFEST['release'])
            self.assertIs(records['1']['l']['homestead_applied'], True)
            self.assertEqual(set(records['3']), {'l', 'p'})
            self.assertEqual(set(records['4']), {'s', 'c'})
            with self.assertRaises(ValueError):
                roll.build_release(archive, path, 2027, URL, '123456789abc')  # Too small for production.
            with self.assertRaises(ValueError):
                roll.build_release(archive, path, 2026, URL, '123456789abc')
            with sample_archive('9.0') as changed, self.assertRaises(ValueError):
                roll.build_release(changed, path, 2027, URL, '123456789abc')
            with self.assertRaises(ValueError):
                roll.validate_date(2027, datetime(2027, 9, 2).date())

    def test_unchanged_source_skips_download(self):
        def response():
            body = BytesIO(b'data')
            body.status = 200
            body.headers = {'Content-Length': '4', 'ETag': '"same"'}
            return body

        with TemporaryDirectory() as temp, patch.object(roll.http, 'open', side_effect=[response(), response()]) as request:
            destination = Path(temp) / 'sample.zip'
            token = roll.download(2027, URL, None, destination)
            saved = {**MANIFEST, 'release':'20270901-' + token}
            self.assertIsNone(roll.download(2027, URL, saved, destination))
            self.assertEqual(request.call_args.args[0].get_method(), 'HEAD')

    @patch.object(roll.http, 'open')
    def test_only_a_missing_pointer_counts_as_first_publication(self, request):
        def error(code):
            return roll.HTTPError('', 400, '', {}, BytesIO(json.dumps({'code':code}).encode()))

        request.side_effect = [error('NoSuchKey'), error('AccessDenied'), error('NoSuchBucket')]
        self.assertIsNone(roll.current_release('test'))
        for _ in range(2):
            with self.assertRaises(roll.HTTPError):
                roll.current_release('test')

    @patch.object(roll, 'SHARDS', ('00.json', '01.json'))
    @patch.object(roll, 'current_release', return_value=None)
    @patch.object(roll.http, 'open')
    @patch.object(roll, 'upload')
    def test_pointer_is_last_and_survives_upload_or_readback_failure(self, upload, public, current):
        with TemporaryDirectory() as temp:
            path = Path(temp)
            for name in roll.SHARDS:
                (path / name).write_bytes(b'{}')
            with self.assertRaises(ValueError):
                roll.publish('test', MANIFEST, {**MANIFEST, 'year':2028}, path)
            upload.assert_not_called()
            upload.side_effect = [None, OSError()]
            with self.assertRaises(OSError):
                roll.publish('test', MANIFEST, None, path)
            public.assert_not_called()
            upload.side_effect = None
            public.side_effect = [BytesIO(b'bad'), BytesIO(b'{}')]
            with self.assertRaises(ValueError):
                roll.publish('test', MANIFEST, None, path)
            self.assertNotIn('latest.json', [c.args[1] for c in upload.call_args_list])
            upload.reset_mock()
            roll.publish('test', MANIFEST, None, path)
            paths = [c.args[1] for c in upload.call_args_list]
            self.assertEqual(paths, [MANIFEST['release'] + '/' + n for n in roll.SHARDS] + ['latest.json'])
            self.assertEqual(json.loads(upload.call_args.args[2]), MANIFEST)
            current.assert_called_once()


if __name__ == '__main__':
    unittest.main()
