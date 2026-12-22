"""Source-only campaign instrumentation checks. No build or player."""
import os
from pathlib import Path
import shutil
import tempfile
import unittest

import player_capture


class PlayerCaptureTests(unittest.TestCase):
    def setUp(self):
        root = Path(os.environ["TEMP"]) / os.environ["CODEX_THREAD_ID"]
        root.mkdir(parents=True, exist_ok=True)
        scratch = tempfile.TemporaryDirectory(dir=root)
        self.addCleanup(scratch.cleanup)
        self.project = Path(scratch.name)
        for name in ["ProjectSettings/ProjectSettings.asset", "Assets/Player/CampaignScreen.cs",
                     "Assets/Player/CampaignDesk.cs", "Assets/Player/CampaignAtlas.cs",
                     "Assets/Interface/BuildingDirectory.cs", "Assets/Interface/Presentation.cs",
                     "Assets/RealEarth/EarthImages.cs"]:
            dest = self.project / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(player_capture.HERE.parent / name, dest)
        self.desk = self.project / "Assets/Player/CampaignDesk.cs"
        self.probe = self.desk.with_name("ExperienceCapture.cs")

    def test_manual(self):
        player_capture.apply(self.project)
        probe = self.probe.read_text(encoding="utf8")
        self.assertIn("enableFrameTimingStats: 1", (self.project / "ProjectSettings/ProjectSettings.asset").read_text(encoding="utf8"))
        self.assertEqual(probe.count("RegisterCallback<PointerDownEvent>"), 1)
        self.assertIn('Event("input-"+ev.GetType().Name)', probe)
        earth = (self.project / "Assets/RealEarth/EarthImages.cs").read_text(encoding="utf8")
        self.assertEqual(earth.count("global::ExperienceCapture.DecodeEvent(path);"), 1)
        self.assertIn("global::ExperienceCapture.Measure(2);\n"
                      "            global::ExperienceCapture.DecodeEvent(path);", earth)
        self.assertIn("static bool MainThread=>Thread.CurrentThread.ManagedThreadId==owner;", probe)
        self.assertIn("Measure(int i)=>MainThread?new SpanTimer(i):default;", probe)
        self.assertIn('if(MainThread)Event("decode-"+Path.GetFileName(path));', probe)
        self.assertIn("double qp=-1", probe)
        self.assertIn("frame,qp_ms,label,clock_ms", probe)
        self.assertIn("frame,update_ms,gap_ms,end_ms", probe)
        self.assertIn("WaitForEndOfFrame", probe)
        self.assertIn("FileMode.CreateNew", probe)
        desk = self.desk.read_text(encoding="utf8")
        self.assertEqual(desk.count("ExperienceCapture.Measure(4)"), 3)
        for call in ["Mount(show,view,null);", "Mount(show,stored,Current()?(long?)null:kept.day);",
                     "Mount(pending.show,report,null);"]:
            self.assertIn("using(global::ExperienceCapture.Measure(4)) { " + call + " }", desk)
        with self.assertRaises(ValueError):
            player_capture.apply(self.project)

    def test_driver(self):
        self.desk.write_text(self.desk.read_text(encoding="utf8").replace("Mount(show,view,null);", 'Mount(show,view,null);\n                    if(probeOn)Mark("mounted");'), encoding="utf8")
        player_capture.apply(self.project)
        desk = self.desk.read_text(encoding="utf8")
        self.assertLess(desk.index('Route("mount-end-",source)', desk.index("Mount(show,view,null);")), desk.index('Mark("mounted")'))
        self.assertIn('Route("early-return-",pending.request.source)', desk)

    def test_missing_anchor(self):
        self.desk.write_text(self.desk.read_text(encoding="utf8").replace("Mount(show,view,null);", "Mount (show,view,null);"), encoding="utf8")
        snapshot = {f: f.read_bytes() for f in self.project.rglob("*") if f.is_file()}
        with self.assertRaisesRegex(ValueError, "Expected one"):
            player_capture.apply(self.project)
        self.assertFalse(self.probe.exists())
        self.assertTrue(all(f.read_bytes() == data for f, data in snapshot.items()))

    def test_locked_and_source(self):
        (self.project / "Temp").mkdir()
        (self.project / "Temp/UnityLockfile").touch()
        for path in [self.project, player_capture.HERE.parent]:
            with self.assertRaisesRegex(ValueError, "idle staged"):
                player_capture.apply(path)


if __name__ == "__main__":
    unittest.main()
