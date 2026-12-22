"""Source-only checks. No Unity, SDK build or game time."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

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

    def test_alternate_checkout(self):
        candidate = self.base / "candidate/Unity"
        (candidate / "Packages").mkdir(parents=True)
        (candidate / "Packages/manifest.json").write_text("{}")
        files = [stage.UNITY / "ProjectSettings/ProjectSettings.asset"]
        files.extend((stage.UNITY / "Assets").rglob("*.cs"))
        for item in files:
            if item.name == "LedgerProfiling.cs":
                continue
            target = candidate / item.relative_to(stage.UNITY)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(item.read_bytes())
        (candidate / "Assets/Candidate.cs").write_text("class Candidate {}")
        (candidate / "Assets/Guarded.cs").write_text("#if LEDGER_PROFILE\n#endif\n")
        original = stage.source_fingerprint(candidate)
        with self.assertRaises(ValueError):
            stage.destination(candidate / "child", candidate)
        run = subprocess.run

        def external(command, **kwargs):
            if command[0] == "dotnet":
                self.assertEqual(command[3].name, "manifest.json")
                command[3].write_text("[]")
            elif command[0] == "node":
                self.assertEqual(command[1], candidate.resolve() / "Tools/content.mjs")
            else:
                return run(command, stdout=subprocess.PIPE, **kwargs)

        def info(root, paths):
            return ("candidate", True) if root == candidate.resolve() else ("profiler", False)

        with patch.object(stage, "checkout_info", info), patch.object(subprocess, "run", external):
            for mode in ("clean", "standard"):
                output = self.base / mode
                stage.stage(output, mode, "Release", source_unity=candidate, weaver=self.base / "Weaver.dll")
                self.assertTrue((output / "Packages/manifest.json").exists())
                runtime = output / "Assets/Simulation/LedgerProfiling.cs"
                self.assertEqual(runtime.exists(), mode == "standard")
                self.assertEqual(runtime.with_suffix(".cs.meta").exists(), mode == "standard")
                guarded = (output / "Assets/Guarded.cs").read_text()
                self.assertEqual(guarded.startswith("#define LEDGER_PROFILE\n"), mode == "standard")
                record = json.loads((output / "Assets/StreamingAssets/MethodProfiler/run.json").read_text())
                self.assertEqual(record["source_sha256"], original)
                self.assertEqual(record["revision"], "candidate")
                self.assertTrue(record["source_dirty"])
                self.assertEqual(record["profiler_revision"], "profiler")
        self.assertEqual(original, stage.source_fingerprint(candidate))
        self.assertFalse((candidate / "Assets/StreamingAssets").exists())

    def test_exclude(self):
        budget = self.base / "exclude.json"
        budget.write_text("{}")
        for mode in ("clean", "light"):
            with self.assertRaisesRegex(ValueError, "--exclude"):
                stage.stage(self.base / mode, mode, "Release", preflight=True, exclude=budget)
            self.assertFalse((self.base / mode).exists())
        run, woven = subprocess.run, []

        def external(command, **kwargs):
            if command[0] != "dotnet":
                return run(command, stdout=subprocess.PIPE, **kwargs)
            woven.append(command)
            command[3].write_text("[]")

        output = self.base / "budget"
        with patch.object(stage, "checkout_info", return_value=("rev", False)), \
                patch.object(subprocess, "run", external):
            stage.stage(output, "standard", "Release", preflight=True,
                        weaver=self.base / "Weaver.dll", exclude=budget)
        self.assertEqual(woven[0][-2:], ["standard", f"--exclude={budget.resolve()}"])
        record = json.loads((output / "Assets/StreamingAssets/MethodProfiler/run.json").read_text())
        self.assertEqual(record["exclude"], dict(path=str(budget.resolve()),
                                                 sha256=hashlib.sha256(b"{}").hexdigest()))

    def test_trace(self):
        target = self.base / "trace"
        for file in (stage.UNITY / "Assets").rglob("*.cs"):
            copy = target / file.relative_to(stage.UNITY)
            copy.parent.mkdir(parents=True, exist_ok=True)
            copy.write_bytes(file.read_bytes())
        simulation = target / "Assets/Simulation"
        workloads.check(simulation)
        subprocess.run([sys.executable, stage.UNITY / "Parity/earth_trace.py", target,
                        "trace", "Master"], check=True, stdout=subprocess.PIPE)
        clearing = (simulation / "Native/NativeClearing.cs").read_text(encoding="utf8")
        self.assertIn("profileSettlements++;", clearing)
        self.assertIn('Timer.book_ClearUniform', clearing)
        self.assertTrue(clearing.startswith("#define LEDGER_PROFILE\n"))
        session = (target / "Assets/Player/CampaignSession.cs").read_text(encoding="utf8")
        self.assertTrue(session.startswith("#define LEDGER_PROFILE\n"))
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
