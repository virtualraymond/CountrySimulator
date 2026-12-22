"""Offline checks for continuous capture. No Unity player required."""
import csv
import json
import shutil
import tempfile
import unittest
from pathlib import Path

import player_report as reader


class PlayerReportTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        meta = dict(schema=1, scenario="manual", revision="example", configuration="Release",
                    backend="IL2CPP", mode="standard")
        self.write("player.json", json.dumps(meta))
        self.write("player.log", "")
        self.actions = ("frame,qp_ms,label,clock_ms\n0,-1,boot,0\n"
                        "1,-1,input-ClickEvent,5\n1,-1,mount-start-test,7\n"
                        "1,-1,mount-end-test,9\n3,-1,quit,78\n")
        self.write("actions.csv", self.actions)
        self.frame_data()

    def write(self, name, data):
        (self.folder/name).write_text(data, encoding="utf8")

    def frame_data(self, second=2):
        fields = ("frame update_ms gap_ms end_ms managed_bytes gc0 gc1 gc2 cpu_ms gpu_ms "
                  "main_ms render_ms wait_ms directory_ms painting_ms decode_ms open_ms "
                  "mount_ms atlas_ms refresh_ms paint_calls decode_calls").split()
        with (self.folder/"frames.csv").open("w",newline="",encoding="utf8") as f:
            writer = csv.DictWriter(f,fields,restval=0)
            writer.writeheader()
            writer.writerow(dict(frame=1,update_ms=1,end_ms=11,mount_ms=2))
            writer.writerow(dict(frame=second,update_ms=71,gap_ms=70,end_ms=75,cpu_ms=4,gc0=1))
            writer.writerow(dict(frame=3,update_ms=76,gap_ms=5))

    def test_manual_frame_alignment(self):
        result = reader.build(self.folder)
        self.assertEqual(result["frames"],2)
        self.assertEqual(result["slow"][0]["mount"],2)
        self.assertEqual(result["events"]["input-ClickEvent"]["mean"],6)
        self.assertEqual(result["events"]["mount test"]["mean"],2)
        self.assertEqual(result["collections"],[1,0,0])
        self.assertEqual(result["above_50"],1)
        self.assertEqual(result["counters"]["gpu"],{})
        self.assertEqual(result["counters"]["cpu"]["mean"],4)
        self.assertNotIn("play",reader.read_json(self.folder/"summary.json"))
        self.assertNotIn('href="report.html"',(self.folder/"player.html").read_text(encoding="utf8"))

    def test_closed_manual_intervals(self):
        self.write("weeks.csv","week,wall_ns,deep\n1,4000000,0\n")
        self.write("manifest.json",'[{"id":7,"key":"Example","included":true}]')
        header = "week,thread,id,calls,total_ns,self_ns,max_ns\n"
        self.write("methods.csv",header+"1,1,7,3,2000000,1000000,800000\n"
                   "1,2,7,4,1000000,500000,900000\n2,1,7,30,30000000,30000000,900000\n")
        profile = reader.build(self.folder)["manual_profile"]
        self.assertEqual(profile["closed_blocks"],1)
        self.assertEqual(profile["ignored_open_rows"],1)
        self.assertEqual(profile["methods"],[dict(method="Example",calls=7,self_ms=1.5,peak=.9)])
        self.assertIn("final open interval",(self.folder/"player.html").read_text(encoding="utf8"))
        self.write("methods.csv",header)
        prior = {path:path.read_bytes() for path in self.folder.iterdir()}
        with self.assertRaisesRegex(ValueError,"Missing method rows"):
            reader.build(self.folder)
        self.assertEqual(prior,{path:path.read_bytes() for path in self.folder.iterdir()})
        (self.folder/"methods.csv").unlink()
        with self.assertRaises(FileNotFoundError):
            reader.build(self.folder)

    def test_rejection_and_partial(self):
        self.write("rejected","load")
        with self.assertRaisesRegex(ValueError,"Rejected"):
            reader.build(self.folder)
        (self.folder/"rejected").unlink()
        self.write("actions.csv",self.actions.split("3,-1,quit")[0])
        with self.assertRaisesRegex(ValueError,"lifecycle"):
            reader.build(self.folder)
        self.frame_data(second=9)
        with self.assertRaisesRegex(ValueError,"sequence"):
            reader.build(self.folder)

    def test_early_mount_precedes_refresh(self):
        routes = [("early-start-market-panel", 101), ("mount-end-trade-summary", 103),
                  ("early-return-market-panel", 105), ("mount-end-market-panel", 107),
                  ("early-clear-market-panel", 108), ("mount-end-market-panel", 130)]
        clicks = [dict(start=100, destination="markets", day=63)]
        reader.match_tabs(clicks, routes, [110,135], 150)
        self.assertEqual(clicks[0]["mounted"],7)
        self.assertEqual(clicks[0]["frame_end"],10)
        reads = list(reader.early_reads(routes, clicks, list(range(10,140,10))))
        self.assertEqual(len(reads),1)
        self.assertEqual(reads[0][0],9)
        self.assertEqual(reads[0][1]["elapsed"],4)
        with self.assertRaisesRegex(ValueError,"before the next click"):
            reader.match_tabs([dict(start=100,destination="markets"),
                               dict(start=105,destination="trade")], routes, [110,135], 150)

    def light_capture(self):
        meta = dict(schema=1, scenario="empty", revision="example", configuration="Release",
                    backend="IL2CPP", mode="light", weeks=2, visits=0, source_sha256="source")
        self.write("player.json", json.dumps(meta))
        marks = [("running",0,10), ("start",0,20), ("accepted",7,30), ("start",7,40),
                 ("accepted",14,50), ("done-0",14,60)]
        log = "QP setup empty earth1836 usa 1 1 3840x2160\nQP run 2 0\n"
        log += "QP clock 10.000 2026-12-22T10:00:00.0000000Z\n"
        log += "".join(f"QP {t} {k} {day} desk\n" for k,day,t in marks) + "QP hash abc123\n"
        self.write("player.log", log)
        self.write("actions.csv", "frame,qp_ms,label,clock_ms\n0,-1,boot,0\n" +
                   "".join(f"1,{t},{k},{t}\n" for k,day,t in marks) + "3,-1,quit,78\n")
        self.write("stages.txt", "".join(
            f"opening 1 0 0\nday{i} 5 0 1\nheap {(i+1)*1000000}\n" for i in range(14)))
        self.write("weeks.csv", "week,wall_ns,gc0,gc1,gc2,deep,allocated_bytes,dropped_paths,dropped_slow\n"
                   "1,4000000,0,0,0,0,-1,0,0\n2,5000000,0,0,0,0,-1,0,0\n")
        self.write("metrics.csv", "week,thread,id,metric,count\n")
        self.write("metrics.json", json.dumps(dict(PopulationGroups=dict(cadence="monthly"))))

    def test_two_week_light_capture(self):
        self.light_capture()
        result = reader.build(self.folder)
        self.assertEqual(result["clock_anchor"], dict(qp_ms=10.0, utc="2026-12-22T10:00:00.0000000Z"))
        with (self.folder/"weekly.csv").open(encoding="utf8", newline="") as f:
            rows = list(csv.DictReader(f))
        self.assertEqual([r["week"] for r in rows], ["1","2"])
        self.assertEqual([r["month_end"] for r in rows], ["0","0"])
        self.assertEqual(float(rows[0]["stage_day_ms"]), 35)
        self.assertEqual(float(rows[0]["probe_ms"]), 4)
        self.assertEqual(rows[1]["gen0"], "7")
        self.assertEqual(float(rows[1]["heap_mb"]), 14)
        self.assertEqual(result["weekly_summary"]["elapsed_ms"], dict(ordinary=20, month_end=None))
        self.assertEqual(result["weekly_summary"]["playback_seconds"], .05)
        for column in ("alloc_lower_bound_mb", "post_gc_floor_mb"):
            self.assertIn(column, rows[0])
            self.assertEqual(set(result["weekly_summary"][column]), {"ordinary", "month_end"})
        self.assertIn("Game weeks", (self.folder/"player.html").read_text(encoding="utf8"))
        for name in ("report.html","hotspots.csv","bias.csv"):
            self.assertFalse((self.folder/name).exists())

    def test_baseline_pairing(self):
        self.light_capture()
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        base = Path(temp.name)/"base"
        shutil.copytree(self.folder, base)
        with self.assertRaisesRegex(ValueError,"first"):
            reader.build(self.folder, baselines=[base])
        reader.build(base)
        pair = reader.build(self.folder, baselines=[base])["clean_pair"]
        self.assertEqual([r["playback_s"] for r in pair["launches"]], [.05,.05])
        stages = {r["stage"]: r for r in pair["stages"]}
        self.assertEqual(stages["week"]["clean_ms"], 40)
        self.assertEqual(stages["day"]["profiled_ordinary_ms"], 70)
        self.assertEqual(stages["day"]["ratio"], 1)
        self.assertEqual(stages["day"]["clean_month_end_ms"], 0)
        self.assertIn("Repeat launches", (self.folder/"player.html").read_text(encoding="utf8"))
        with self.assertRaisesRegex(ValueError,"Duplicate"):
            reader.build(self.folder, baselines=[base,base])
        other = reader.read_json(base/"summary.json")
        other["play"]["world_hash"] = "different"
        (base/"summary.json").write_text(json.dumps(other), encoding="utf8")
        with self.assertRaisesRegex(ValueError,"world hash"):
            reader.build(self.folder, baselines=[base])

    def test_weekly_load(self):
        self.light_capture()
        samples = [dict(time="2026-12-22T11:00:00.0150000+01:00", phase="unity", cpu=40,
                        externalCores=.5, diskBusy=1, freeMB=9000),
                   dict(time="2026-12-22T11:00:00.0350000+01:00", phase="unity", cpu=90,
                        externalCores=2.5, diskBusy=1, freeMB=9000),
                   dict(time="2026-12-22T11:00:00.0360000+01:00", phase="waiting", cpu=99,
                        diskBusy=1, freeMB=9000)]
        self.write("load.jsonl", "".join(json.dumps(s)+"\n" for s in samples))
        result = reader.build(self.folder)
        first, second = result["weekly"]
        self.assertEqual((first["load_samples"], first["cpu_max"], first["disturbed"]), (1,40,0))
        self.assertEqual((second["load_samples"], second["external_cores_mean"], second["disturbed"]), (1,2.5,1))
        self.assertEqual(result["weekly_summary"]["disturbed_weeks"], [2])

    def test_load_baseline(self):
        self.light_capture()
        unity = [dict(time=f"2026-12-22T11:00:00.0{ms}0000+01:00", phase="unity", cpu=60, logicalCores=10,
                      externalCores=cores, diskBusy=1, freeMB=9000) for ms, cores in (("15", 7.5), ("35", 8))]
        waiting = [dict(time="2026-12-22T10:59:00+01:00", phase="waiting", cpu=cpu, diskBusy=1, freeMB=9000)
                   for cpu in (99, 50, 70, 60, 65, 55)]
        self.write("load.jsonl", "".join(json.dumps(s)+"\n" for s in waiting+unity))
        result = reader.build(self.folder)
        self.assertEqual(result["load_baseline"], dict(cores=6, source="waiting samples"))
        first, second = result["weekly"]
        self.assertEqual((first["disturbed"], first["external_above_baseline_max"]), (0, 1.5))
        self.assertEqual((second["disturbed"], second["external_above_baseline_mean"]), (1, 2))
        self.write("load_baseline.json", json.dumps(dict(baselineCores=7, samples=[7]*5, logicalCores=10)))
        result = reader.build(self.folder)
        self.assertEqual(result["load_baseline"], dict(cores=7, source="load_baseline.json"))
        self.assertEqual([r["disturbed"] for r in result["weekly"]], [0, 0])

    def test_week_allocation_and_collections(self):
        labels = [("running",0)]
        for i in range(12):
            labels.extend([("start",7*i),("accepted",7*i+7)])
        labels.append(("done-0",84))
        qp = [(k,n*10) for n,(k,day) in enumerate(labels)]
        log = "QP setup empty earth1836 usa 1 1 3840x2160\n"
        log += "".join(f"QP {i*10} {k} {day} desk\n" for i,(k,day) in enumerate(labels))
        log += "QP hash abc123\n"
        rows = [dict(frame=n, update_ms=t, end_ms=t+.5, gap_ms=0, managed_bytes=mb*1e6, gc0=gc)
                for n,(t,mb,gc) in enumerate([(5,1,0), (11,10,0), (12,15,0), (13,12,1), (14,20,1),
                                             (31,25,1), (32,26,1)])]
        first, second, third = reader.playback(log,"empty",qp,rows)["weeks"][:3]
        self.assertEqual((first["alloc_lower_bound_mb"], first["post_gc_floor_mb"]), (13, 12))
        self.assertEqual((second["alloc_lower_bound_mb"], second["post_gc_floor_mb"]), (1, None))
        self.assertIsNone(third["alloc_lower_bound_mb"])
        for row in rows:
            row.update({f"{k}_ms": 0 for k in ("cpu", "gpu", "main", "render", "wait", "mount", "directory",
                                               "painting", "decode", "open", "atlas", "refresh")},
                       gc1=0, gc2=0)
        for previous, row in zip(rows, rows[1:]):
            row["gap_ms"] = row["update_ms"]-previous["update_ms"]
        result = reader.frame_summary(rows)
        self.assertEqual(result["slow_with_collection"], 1)
        self.assertEqual([r["frame"] for r in result["slow"] if r["collection"]], [3])

    def test_month_end_warning(self):
        self.light_capture()
        self.write("metrics.csv", "week,thread,id,metric,count\n2,1,-1,PopulationGroups,5\n")
        result = reader.build(self.folder)
        warnings = result["weekly_summary"]["month_end_warnings"]
        self.assertEqual(len(warnings), 1)
        self.assertIn("week 2", warnings[0])
        self.assertIn("Month-end mismatch", (self.folder/"player.html").read_text(encoding="utf8"))

    def test_month_end_weeks(self):
        self.assertEqual([n for n in range(1,66) if reader.month_end(n)],
                         [4,8,13,17,21,26,30,34,39,43,47,52,56,60,65])

    def test_run_parameters(self):
        self.assertEqual(reader.settings({}), ("standard",12,4))
        self.assertEqual(reader.settings(dict(mode="deep"), 40, 16), ("deep",40,16))
        self.assertEqual(reader.settings(dict(weeks=2, visits=0), 40, 16), ("standard",2,0))

    def test_export_frame_after_done(self):
        rows = [dict(frame=12, update_ms=33, end_ms=90)]
        final = reader.export_frame(rows, 35)
        self.assertEqual(final["update_to_end"],57)
        self.assertEqual(final["after_done"],55)
        self.assertIsNone(reader.export_frame(rows,95))

    def test_daily_grouping(self):
        blocks = [f"opening 1 0 0\nday{i} 5 0 0\nheap {i}\n" for i in range(84)]
        rows = reader.group_days("".join(blocks))
        self.assertEqual(rows.count("opening"),12)
        self.assertEqual(rows.count("resume"),72)
        self.assertEqual(rows.count("heap"),12)
        for seq in (blocks[:-1],blocks[::-1],blocks+blocks,blocks[:1]+blocks):
            with self.assertRaises(ValueError):
                reader.group_days("".join(seq))

    def test_automated_week_bounds(self):
        labels = [("running",0)]
        for i in range(12):
            labels.extend([("start",7*i),("accepted",7*i+7)])
        labels.append(("done-0",84))
        qp = [(k,n*10) for n,(k,day) in enumerate(labels)]
        log = "QP setup empty earth1836 usa 1 1 3840x2160\n"
        log += "".join(f"QP {i*10} {k} {day} desk\n" for i,(k,day) in enumerate(labels))
        rows = reader.frames(self.folder)
        with self.assertRaises(ValueError):
            reader.playback(log,"empty",qp,rows)
        log += "QP hash abc123\n"
        result = reader.playback(log,"empty",qp,rows)
        self.assertEqual(result["weeks"][-1]["step"],10)
        self.assertEqual(result["weeks"][0]["elapsed"],20)
        with self.assertRaises(ValueError):
            reader.playback(log,"empty",qp[:-1],rows)


if __name__=="__main__":
    unittest.main()
