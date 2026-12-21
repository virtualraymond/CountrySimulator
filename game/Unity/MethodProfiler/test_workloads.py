import shutil
import tempfile
import unittest
from pathlib import Path

import workloads


class Workloads(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        source = Path(__file__).resolve().parents[1] / "Assets" / "Simulation"
        for file in {row[1] for row in workloads.PROBES} | {row[0] for row in workloads.LOCAL}:
            path = workloads.source_path(file)
            (self.root / path).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source / path, self.root / path)

    def snapshot(self):
        return {p: p.read_bytes() for p in self.root.rglob("*.cs")}

    def test_real_sources(self):
        original = self.snapshot()
        metrics = workloads.inject(self.root)
        enum = (self.root / "LedgerMetrics.cs").read_text()
        self.assertEqual(set(m["cadence"] for m in metrics.values()), {"weekly", "monthly", "annual"})
        for name, metadata in metrics.items():
            self.assertIn(name, enum)
            code = (self.root / metadata["source"]).read_text(encoding="utf-8")
            self.assertEqual(code.count(f"Metric.{name},"), 1)
        for path, data in original.items():
            self.assertEqual(data, b"".join(line for line in path.read_bytes().splitlines(True)
                                            if b"// LedgerProbe" not in line))
        with self.assertRaises(ValueError):
            workloads.inject(self.root)

    def test_stale_or_ambiguous_anchor_does_not_partially_patch(self):
        _, file, statement, *_ = workloads.PROBES[-1]
        path = self.root / workloads.source_path(file)
        source = path.read_bytes()
        for copies in (0, 2):
            path.write_bytes(source.replace(statement.encode(), (statement + "\n").encode() * copies))
            before = self.snapshot()
            with self.assertRaises(ValueError):
                workloads.inject(self.root)
            self.assertEqual(before, self.snapshot())
