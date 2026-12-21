"""Source-only checks. No Unity, SDK build or game time."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import stage
import workloads


class StageTests(unittest.TestCase):
    def setUp(self):
        root = Path(os.environ["TEMP"]) / os.environ["CODEX_THREAD_ID"]
        root.mkdir(parents=True, exist_ok=True)
        scratch = tempfile.TemporaryDirectory(dir=root)
        self.addCleanup(scratch.cleanup)
        self.base = Path(scratch.name)

    def test_reject_reuse_and_escape(self):
        for path in (self.base, self.base.parent.parent / "elsewhere", stage.UNITY):
            with self.assertRaises(ValueError):
                stage.destination(path)
        self.assertEqual(stage.destination(self.base / "new"), (self.base / "new").resolve())

    def test_source_fingerprint(self):
        settings = self.base / "ProjectSettings/ProjectSettings.asset"
        settings.parent.mkdir()
        for value in ("  scriptingBackend: {}", "  scriptingBackend:\n    Standalone: 0",
                      "  scriptingBackend:\n    Android: 1\n  other:\n    Standalone: 1"):
            settings.write_text(value)
            with self.assertRaisesRegex(ValueError, "IL2CPP"):
                stage.source_fingerprint(self.base)
        settings.write_text("  scriptingBackend:\n    Standalone: 1\n")
        source = self.base / "Assets/Test.cs"
        source.parent.mkdir()
        source.write_text("class A {}")
        before = stage.source_fingerprint(self.base)
        source.write_text("class B {}")
        self.assertNotEqual(before, stage.source_fingerprint(self.base))

    def test_clean(self):
        target = self.base / "clean"
        stage.stage(target, "clean", "Release", preflight=True)
        assets = target / "Assets"
        source = (assets / "Player/CampaignDesk.cs").read_text(encoding="utf8")
        self.assertNotIn("LedgerProfiling.Probe", source)
        self.assertIn("compiler=Release", source)
        self.assertFalse((assets / "Simulation/Native/SpeedTrace.cs").exists())
        record = json.loads((assets / "StreamingAssets/MethodProfiler/run.json").read_text())
        self.assertEqual(record["mode"], "clean")
        self.assertFalse(record["complete"])
        self.assertIsInstance(record["source_dirty"], bool)
        self.assertRegex(record["source_sha256"], r"^[0-9a-f]{64}$")

    def test_trace(self):
        target = self.base / "trace"
        for file in (stage.UNITY / "Assets").rglob("*.cs"):
            copy = target / file.relative_to(stage.UNITY)
            copy.parent.mkdir(parents=True, exist_ok=True)
            copy.write_bytes(file.read_bytes())
        simulation = target / "Assets/Simulation"
        workloads.inject(simulation)
        subprocess.run([sys.executable, stage.UNITY / "Parity/earth_trace.py", target,
                        "trace", "Master"], check=True, stdout=subprocess.PIPE)
        clearing = (simulation / "Native/NativeClearing.cs").read_text(encoding="utf8")
        self.assertIn("profileSettlements++;", clearing)
        self.assertIn(',"book.ClearUniform",_tick)', clearing)
        desk = target / "Assets/Player/CampaignDesk.cs"
        original = desk.read_bytes()
        for mode, deep in (("standard", "false"), ("deep", "true")):
            desk.write_bytes(original)
            stage.driver(desk, mode)
            source = desk.read_text(encoding="utf8")
            self.assertIn("compiler=Master", source)
            pos = 0
            for token in (f"Probe.Start(folder, {deep})", "Probe.BeginWeek(w+1)",
                          "Stopwatch.StartNew()", "Step(true)", "while(busy)", "watch.Stop()",
                          "Probe.EndWeek()", "session.Snapshot().Serialize()", 'record["complete"] = true'):
                pos = source.index(token, pos) + len(token)
            with self.assertRaises(ValueError):
                stage.driver(desk, mode)


if __name__ == "__main__":
    unittest.main()
