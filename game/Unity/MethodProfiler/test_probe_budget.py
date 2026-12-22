"""Synthetic capture only. No player or game time required."""
import json
import tempfile
import unittest
from pathlib import Path

import probe_budget


class ProbeBudgetTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        manifest = [dict(id=i, key=key, included=True) for i, key in enumerate(("Hot", "Hotter", "Slow", "Rare"))]
        manifest.append(dict(id=-1, key="Skipped", included=False))
        self.write("manifest.json", json.dumps(manifest))
        self.write("run.json", json.dumps(dict(revision="abc")))
        self.write("weeks.csv", "week,wall_ns\n1,1\n2,1")

    def write(self, name, text):
        (self.root / name).write_text(text, encoding="utf8")

    def check(self):
        result, share = probe_budget.budget(self.root, 10, 100)
        self.assertEqual(result["source"], str(self.root.resolve()))
        self.assertEqual(result["source_revision"], "abc")
        self.assertEqual(result["rule"], dict(min_calls_per_week=10, max_mean_ns=100, recorded_weeks=2))
        # Divided by recorded weeks, so a method seen once is not inflated.
        self.assertEqual(result["methods"], [dict(key="Hotter", calls_per_week=30, mean_ns=50),
                                             dict(key="Hot", calls_per_week=10, mean_ns=99)])
        self.assertEqual(share, 80 / 118)

    def test_methods(self):
        self.write("methods.csv", "week,thread,id,calls,total_ns\n1,0,0,10,990\n2,1,0,10,990\n"
                   "1,0,1,60,3000\n1,0,2,20,2000\n1,0,3,18,18\n3,0,3,999,1")
        self.check()

    def test_hotspots_preferred(self):
        self.write("methods.csv", "unused")
        self.write("hotspots.csv", "method,week,id,calls,total_ns,weeks_seen\nHot,0,0,20,1980,2\n"
                   "Hotter,0,1,60,3000,1\nSlow,0,2,20,2000,1\nRare,0,3,18,18,1\nHot,1,0,500,1,1")
        self.check()


if __name__ == "__main__":
    unittest.main()
