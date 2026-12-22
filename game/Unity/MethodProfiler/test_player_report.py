"""Offline checks for continuous capture. No Unity player required."""
import csv
import json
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
        log = "QP setup empty earth1836 usa 1 1 False 3840x2160\n"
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
