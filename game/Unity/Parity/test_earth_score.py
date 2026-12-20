"""Offline checks. No simulation or installed player needed."""
import csv
import json
import tempfile
import unittest
from pathlib import Path

from earth_score import month_end, read_pair, score


class Comparisons(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name)
        js = dict(hash='05fb044297f1738b', seen=[
            dict(week=1, roundtrip=4, pairs={'A':[1,2,1], 'B':[2,1,2]})])
        (self.path/'chrome.json').write_text(json.dumps(js))
        (self.path/'player.log').write_text('CHECK week=1 elapsed=3\nCHECK done\n')
        (self.path/'stages.txt').write_text('pair A 2 1 2\nheap 99\n')

    def test_calendar(self):
        self.assertEqual([w for w in range(1,27) if month_end(w)], [4,8,13,17,21,26])
        self.assertEqual(sum(map(month_end, range(1,105))),24)

    def test_missing_and_different_counts(self):
        score([self.path],self.path)
        with (self.path/'ranking.csv').open() as file:
            rows = list(csv.DictReader(file))
        self.assertEqual(rows[0]['coverage'],'different counts')
        self.assertEqual(float(rows[0]['per_call_ratio']),4)
        self.assertEqual(rows[1]['coverage'],'unmatched')
        self.assertFalse(rows[1]['per_call_ratio'])

    def test_load_rejection(self):
        (self.path/'rejected').touch()
        with self.assertRaises(ValueError):
            read_pair(self.path)

    def test_missing_week(self):
        (self.path/'player.log').write_text('CHECK week=2 elapsed=3\nCHECK done')
        with self.assertRaises(ValueError):
            read_pair(self.path)

    def test_mixed_builds(self):
        other = self.path/'other'
        other.mkdir()
        (other/'run.json').write_text('{"revision":"other"}')
        with self.assertRaises(ValueError):
            score([self.path,other],self.path)


if __name__ == '__main__':
    unittest.main()
