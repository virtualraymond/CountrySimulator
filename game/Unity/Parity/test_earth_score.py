"""Offline checks. No simulation or installed player needed."""
import csv
import json
import tempfile
import unittest
from pathlib import Path

from earth_score import browser_stage, growth, month_end, read_pair, score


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

    def test_investment_boundaries(self):
        parts = dict(investment=2, plan=7, afterPlan=1, prepareInvestment=12)
        self.assertEqual(browser_stage(dict(week=13, parts=parts), 'investment'), 10)
        del parts['plan']
        self.assertIsNone(browser_stage(dict(week=13, parts=parts), 'investment'))
        self.assertEqual(browser_stage(dict(week=12, parts=parts), 'investment'), 2)

    def test_capture_settings(self):
        (self.path/'run.json').write_text(json.dumps(dict(compiler='Master', autosave=False)))
        path = self.path/'chrome.json'
        js = json.loads(path.read_text())
        js['autosave'] = False
        path.write_text(json.dumps(js))
        with self.assertRaisesRegex(ValueError,'Unverified'):
            read_pair(self.path)
        with (self.path/'player.log').open('a') as log:
            print('CHECK autosave=off compiler=Master',file=log)
        read_pair(self.path)
        js['autosave'] = True
        path.write_text(json.dumps(js))
        with self.assertRaisesRegex(ValueError,'Unverified'):
            read_pair(self.path)

    def test_duplicate_capture(self):
        with self.assertRaisesRegex(ValueError,'Duplicate'):
            score([self.path,self.path],self.path)

    def test_growth(self):
        methods = [(1,'book',None,(10,2,5)),(53,'book',None,(15,3,5)),
                   (4,'book',None,(4,1,4)),(56,'book',None,(5,1,5)),
                   (56,'new',None,(7,1,7))]
        stages = [(1,'books',None,12),(53,'books',None,22)]
        growth([([(2,3)]*104,methods,stages)], self.path)
        with (self.path/'growth.csv').open() as file:
            rows = {r['name']:r for r in csv.DictReader(file)}
        self.assertEqual(float(rows['books']['extra_ms']),10)
        self.assertEqual(float(rows['book']['ordinary_extra_ms']),5)
        self.assertEqual(float(rows['book']['month_end_extra_ms']),1)
        self.assertEqual(float(rows['book']['ms_per_call_y2']),5)
        self.assertEqual(rows['new']['extra_ms'],'')
        self.assertEqual(rows['unity']['weeks_seen_y1'],'52')

    def test_mixed_builds(self):
        other = self.path/'other'
        other.mkdir()
        (other/'run.json').write_text('{"revision":"other"}')
        with self.assertRaises(ValueError):
            score([self.path,other],self.path)


if __name__ == '__main__':
    unittest.main()
