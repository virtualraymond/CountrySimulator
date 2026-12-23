"""Synthetic fixtures only. No player or game time required."""
import csv
import json
import tempfile
import unittest
from pathlib import Path

import report


class ReportTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.main = self.fixture("main")

    def fixture(self, name, **changes):
        path = self.root / name
        path.mkdir()
        run = dict(schema=1, revision="main", mode="deep", backend="IL2CPP", configuration="Release",
                   scenario="Earth", seed=1, weeks=1, complete=True, world_hash="abc", elapsed_ms=120)
        run.update(changes)
        (path / "run.json").write_text(json.dumps(run), encoding="utf8")
        if run["mode"] == "clean":
            return path
        manifest = [dict(id=1, key="貨物.Tick</script>", included=True, file="a.cs", line=1, reason="forced"),
                    dict(id=-1, key="A.Tiny", included=False, file="a.cs", line=2, reason="small")]
        (path / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf8")
        for table, data in {
            "weeks": "week,wall_ns,gc0,gc1,gc2,deep,allocated_bytes,dropped_paths,dropped_slow\n1,300,0,0,0,1,0,0,0",
            "methods": "week,thread,id,calls,total_ns,self_ns,max_ns,allocated_bytes,suspensions\n"
                       "1,0,1,1,200,150,200,-1,1\n1,1,1,1,70,50,70,0,0",
            "metrics": "week,thread,id,metric,count\n1,0,1,Rows,4\n1,1,1,Skipped,0",
            "histogram": "week,thread,id,upper_ns,count\n1,0,1,256,1\n1,1,1,128,1",
            "paths": "week,thread,path,calls,total_ns\n1,0,1>1,1,200",
            "slow": "week,thread,id,total_ns,path\n1,0,1,200,1>1",
        }.items():
            (path / (table + ".csv")).write_text(data, encoding="utf-8-sig")
        return path

    def saved(self):
        return json.loads((self.main / "report.json").read_text(encoding="utf8"))

    def test_totals(self):
        report.export(self.main)
        summary = self.saved()
        hot = summary["hotspots"][0]
        self.assertEqual((hot["self_ns"], hot["total_ns"], hot["peak_to_mean"]), (200, 270, 1.5))
        self.assertEqual((hot["p50_upper_ns"], hot["p95_upper_ns"]), (128, 256))
        self.assertIsNone(hot["allocated_bytes"])
        self.assertIsNone(summary["overhead_pct"])
        self.assertEqual(summary["work"][0]["self_ns_per_unit"], 50)
        self.assertIsNone(summary["work"][-1]["self_ns_per_unit"])
        self.assertEqual(summary["paths"][0]["path"], "1>1")
        html = (self.main / "report.html").read_text(encoding="utf8")
        self.assertNotIn("Tick</script>", html)
        with (self.main / "hotspots.csv").open(encoding="utf-8-sig") as stream:
            self.assertEqual(next(csv.DictReader(stream))["method"], "貨物.Tick</script>")

    def test_budget_exclusions(self):
        report.export(self.main)
        self.assertNotIn("budget_exclusions", self.saved())
        path = self.main / "manifest.json"
        manifest = json.loads(path.read_text(encoding="utf8"))
        cost = dict(calls_per_week=30000, mean_ns=50, source="earlier")
        manifest.append(dict(id=-1, key="A.Hot", included=False, file="a.cs", line=3, reason="budget",
                             budget=cost))
        path.write_text(json.dumps(manifest), encoding="utf8")
        report.export(self.main)
        self.assertEqual(self.saved()["budget_exclusions"], [dict(key="A.Hot", **cost)])

    def test_matched(self):
        clean = self.fixture("clean", mode="clean", elapsed_ms=100)
        repeat = self.fixture("repeat", elapsed_ms=130)
        ref = self.fixture("reference", revision="earlier")
        report.export(self.main, ref, [clean], [repeat])
        self.assertEqual(self.saved()["overhead_pct"], 25)
        self.assertEqual(self.saved()["timing_ms"]["profile"]["maximum"], 130)
        self.assertEqual(self.saved()["comparison"][0]["delta_self_ns"], 0)

    def test_unmatched(self):
        for field, value in (("revision", "other"), ("source_sha256", "different"), ("world_hash", "xyz"), ("complete", False)):
            baseline = self.fixture(field, mode="clean", **{field: value})
            report.export(self.main, baselines=[baseline])
            self.assertIsNone(self.saved()["overhead_pct"])
            self.assertTrue(self.saved()["warnings"])
        with self.assertRaises(ValueError):
            report.export(self.main, self.fixture("mismatch", world_hash="different"))

    def test_growth_and_unsupported_gc(self):
        run = self.fixture("longer", weeks=2)
        with (run / "weeks.csv").open("a", encoding="utf8") as stream:
            stream.write("\n2,500,0,-1,-1,1,-1,0,0")
        with (run / "methods.csv").open("a", encoding="utf8") as stream:
            stream.write("\n2,0,1,1,400,300,400,0,0")
        summary = report.summarize(run)
        self.assertEqual(summary["growth"][0]["change_ns"], 100)
        paired = next(r for r in summary["work"] if not r["week"] and r["metric"] == "Rows")
        self.assertEqual(paired["self_ns_per_unit"], 50)
        self.assertEqual(paired["units_per_call"], 2)
        self.assertEqual(paired["weeks_seen"], 1)
        self.assertIsNone(summary["weeks"][1]["gc1"])
        self.assertIsNone(summary["weeks"][1]["allocated_bytes"])
        self.assertEqual(summary["weeks"][1]["gc0"], 0)

    def test_kinds_and_thread_percentages(self):
        self.assertEqual([report.week_kind(w) for w in (1, 4, 8, 13, 17, 26, 52, 104)],
                         ["ordinary"] + ["month-end"] * 5 + ["year-end"] * 2)
        run = self.fixture("mixed", weeks=52, complete=False)
        for table, data in {
            "weeks": "4,500,0,0,0,1,0,0,0\n52,700,0,0,0,1,0,0,0",
            "methods": "4,0,1,1,300,300,300,0,0\n52,0,1,1,600,600,600,0,0",
            "histogram": "4,0,1,512,1\n52,0,1,1024,1"
        }.items():
            with (run / (table + ".csv")).open("a", encoding="utf8") as stream:
                stream.write("\n" + data)
        summary = report.summarize(run)
        self.assertEqual(len(summary["growth"]), 3)
        self.assertTrue(all(r["change_ns"] is None for r in summary["growth"]))
        percentages = {(r["week"], r["thread"]): r["self_wall_pct"] for r in summary["workers"]}
        self.assertEqual(percentages[1, 0], 50)
        self.assertEqual(percentages[0, 0], 70)
        self.assertEqual(percentages[4, 0], 60)

    def test_partial_repeat(self):
        clean = self.fixture("clean", mode="clean", elapsed_ms=100)
        partial = self.fixture("partial", weeks=1, complete=True)
        (partial / "methods.csv").write_text("week,thread,id,calls,total_ns,self_ns,max_ns,allocated_bytes,suspensions")
        for current, repeats in ((partial, []), (self.main, [partial])):
            report.export(current, baselines=[clean], repeats=repeats)
            summary = json.loads((current / "report.json").read_text(encoding="utf8"))
            self.assertIsNone(summary["overhead_pct"])
            self.assertTrue(summary["warnings"])

    def test_chunked_paths_and_bounded_loss(self):
        week = self.main / "weeks.csv"
        week.write_text(week.read_text(encoding="utf-8-sig").replace("1,300,0,0,0,1,0,0,0",
                                                                  "1,300,0,0,0,1,0,1800000,987"),
                        encoding="utf8")
        with (self.main / "paths.csv").open("a", encoding="utf8") as stream:
            stream.write("\n1,2,1>1,3,500")
            for i in range(2, 2052):
                stream.write(f"\n1,2,{i}>1,1,500")
        report.export(self.main)
        summary = self.saved()
        self.assertFalse(summary["warnings"])
        self.assertEqual(summary["weeks"][0]["dropped_paths"], 1800000)
        self.assertEqual(summary["weeks"][0]["dropped_slow"], 987)
        self.assertEqual(summary["hotspots"][0]["calls"], 2)
        html = (self.main / "report.html").read_text(encoding="utf8")
        blocks = [json.loads(text.split("</script>", 1)[0]) for text in html.split(" data-block>")[1:]]
        names = [name for key, rows in blocks if key == "routeNames" for name in rows]
        self.assertEqual(len(names), 2051)
        values = [v for key, rows in blocks if key == "paths" for v in rows]
        self.assertEqual(len(values), 4 * len(summary["paths"]))
        for i, row in enumerate(summary["paths"]):
            w, index, calls, total = values[i*4:i*4+4]
            self.assertEqual([w, *names[index], calls, total],
                             [row[k] for k in ("week", "path", "id", "calls", "total_ns")])
        self.assertEqual(summary["paths"][0]["calls"], 4)

    def test_correctness_only(self):
        run = self.fixture("correctness", purpose="correctness only", elapsed_ms=None)
        report.export(run)
        summary = json.loads((run / "report.json").read_text(encoding="utf8"))
        self.assertFalse(summary["warnings"])
        self.assertIsNone(summary["overhead_pct"])
        self.assertNotIn("timing_ms", summary)

    def test_probe_bias(self):
        # Ancestors, recursion and repeated edges across paths.
        paths = {1: {
            "1": dict(id=1, calls=1, total_ns=900),
            "1>2": dict(id=2, calls=3, total_ns=240),
            "1>2>2": dict(id=2, calls=2, total_ns=51),
            "1>2>3": dict(id=3, calls=20, total_ns=450),
            "4>2>3": dict(id=3, calls=5, total_ns=50),
        }}
        rows = report.probe_bias(paths, {(1, 3): (100, 27)}, [dict(week=1, dropped_paths=11)])
        self.assertEqual([r["id"] for r in rows], [2, 1])
        self.assertEqual(rows[0]["direct_child_calls"], 27)
        self.assertEqual(rows[0]["busiest_child_id"], 3)
        self.assertEqual(rows[0]["edge_calls"], 25)
        self.assertEqual(rows[0]["edge_mean_ns"], 20)
        self.assertEqual(rows[0]["child_first_count"], 27)
        self.assertEqual(rows[0]["period_dropped_paths"], 11)
        self.assertIsNone(rows[1]["child_first_upper_ns"])
        report.export(self.main)
        with (self.main / "bias.csv").open(encoding="utf-8-sig") as stream:
            bias = list(csv.DictReader(stream))
        self.assertEqual([r["week"] for r in bias], ["0", "1"])
        self.assertEqual(bias[0]["child_first_upper_ns"], "128")
        self.assertEqual(bias[0]["busiest_child"], "貨物.Tick</script>")

    def test_optional_stages(self):
        path = self.main / "stages.txt"
        self.assertIsNone(report.summarize(self.main)["stages_complete"])
        block = "opening 0.007 0.000 0\nclone 65.283 -6.992 1\npair Other 5.82450 1 5.82450\nheap 1180684288\n"
        path.write_text(block)
        summary = report.summarize(self.main)
        self.assertTrue(summary["stages_complete"])
        self.assertEqual(len(summary["stages"]), 2)
        self.assertEqual(summary["stages"][1], dict(stage="clone", week=1, kind="ordinary",
                                                    elapsed_ms=65.283, net_heap_mb=-6.992, gc0=1))
        for fragment in ("opening 1 2 0", "truncated", "opening 1 NaN 1\nheap 4"):
            path.write_text(block + fragment)
            partial = report.summarize(self.main)
            self.assertFalse(partial["stages_complete"])
            self.assertEqual(partial["stages"], [])
            self.assertFalse(partial["warnings"])

    def test_renamed_stage(self):
        (self.main / "stages.txt").write_text("opening 1 0 0\nroutes 2 0 0\nheap 4\n")
        stages = report.summarize(self.main)["stages"]
        self.assertEqual([s["stage"] for s in stages], ["opening", "pool"])

    def test_reject_daily_or_ambiguous_stage_blocks(self):
        block = "opening 0.007 0.000 0\nclone 2.4 1.2 0\nheap 1180684288\n"
        path = self.main / "stages.txt"
        for text in (block * 7, block + "pair Other 1 1 1", "clone 2.4 1.2 0\nheap 4\n"):
            path.write_text(text)
            summary = report.summarize(self.main)
            self.assertFalse(summary["stages_complete"])
            self.assertEqual(summary["stages"], [])
            self.assertEqual(summary["hotspots"][0]["calls"], 2)
        path.write_text(block)
        self.assertEqual(report.stage_intervals(self.main, {1, 2}, {1, 2}), ([], False))
        self.assertEqual(report.stage_intervals(self.main, {1, 2}, {1}), ([], False))

    def test_unhashed_profile_without_baseline(self):
        run = self.fixture("unhashed", world_hash=None)
        report.export(run)
        summary = json.loads((run / "report.json").read_text(encoding="utf8"))
        self.assertFalse(summary["warnings"])
        self.assertIsNone(summary["overhead_pct"])
        for option in ("baselines", "repeats"):
            report.export(run, **{option: [self.main]})
            summary = json.loads((run / "report.json").read_text(encoding="utf8"))
            self.assertTrue(summary["warnings"])
            self.assertIsNone(summary["overhead_pct"])

    def test_overhead_exclude_list(self):
        listed = dict(sha256="list")
        run = self.fixture("budgeted", exclude=listed)
        clean = self.fixture("clean", mode="clean", elapsed_ms=80)
        same = self.fixture("same", exclude=listed)
        report.export(run, baselines=[clean], repeats=[same])
        self.assertEqual(json.loads((run / "report.json").read_text(encoding="utf8"))["overhead_pct"], 50)
        other = self.fixture("other", exclude=dict(sha256="different"))
        absent = self.fixture("absent")
        for repeat in (other, absent):
            report.export(run, baselines=[clean], repeats=[repeat])
            summary = json.loads((run / "report.json").read_text(encoding="utf8"))
            self.assertIsNone(summary["overhead_pct"])
            self.assertTrue(summary["warnings"])

    def test_unattributed_share(self):
        self.assertIsNone(report.summarize(self.main)["unattributed"]["method"])
        run = self.fixture("rooted", weeks=4)
        path = run / "manifest.json"
        manifest = json.loads(path.read_text(encoding="utf8"))
        root = "L.WeeklySchedule.Run(NativeWorld)"
        for i, key in ((2, root), (3, root + ".Invoke(string)")):
            manifest.append(dict(id=i, key=key, included=True, file="a.cs", line=i, reason="automatic"))
        path.write_text(json.dumps(manifest), encoding="utf8")
        for table, data in {
            "weeks": "2,500,0,0,0,1,0,0,0\n3,500,0,0,0,1,0,0,0\n4,500,0,0,0,1,0,0,0",
            "methods": "1,0,2,1,100,10,100,0,0\n2,0,2,1,100,30,100,0,0\n3,0,2,1,100,20,100,0,0\n"
                       "4,0,2,1,200,100,200,0,0\n4,0,3,1,90,90,90,0,0",
        }.items():
            with (run / (table + ".csv")).open("a", encoding="utf8") as stream:
                stream.write("\n" + data)
        summary = report.summarize(run)
        result = summary["unattributed"]
        self.assertEqual(result["method"], root)
        self.assertEqual(result["all"], dict(self_ns=160, total_ns=500, share=.32))
        self.assertEqual(result["ordinary"], dict(self_ns=60, total_ns=300, share=.2))
        self.assertEqual(result["month_end"], dict(self_ns=100, total_ns=200, share=.5))
        top = {r["id"]: r for r in summary["method_split"]}
        self.assertEqual((top[2]["ordinary_self_ns"], top[2]["month_end_self_ns"]), (20, 100))

    def test_interrupted(self):
        failed = self.fixture("failed", complete=False, weeks=2)
        summary = report.summarize(failed)
        self.assertEqual(summary["missing_weeks"], [2])
        self.assertTrue(summary["warnings"])
        with self.assertRaises(ValueError):
            report.export(self.main, failed)


if __name__ == "__main__":
    unittest.main()
