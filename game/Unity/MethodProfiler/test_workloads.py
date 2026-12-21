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
            expected = 2 if name == "GovernmentResults" and "RefreshLiveNation" in code else 1
            self.assertEqual(code.count(f"Metric.{name},"), expected)
            if expected == 2:
                self.assertIn("Metric.GovernmentResults, 1);", code)
                self.assertIn('Metric.GovernmentResults, ((JArray)result["rows"]).Count);', code)
        for path, data in original.items():
            self.assertEqual(data, b"".join(line for line in path.read_bytes().splitlines(True)
                                            if b"// LedgerProbe" not in line))
        with self.assertRaises(ValueError):
            workloads.inject(self.root)

    def test_alternate_anchors_and_mixed_versions(self):
        for (file, old), (new, _) in workloads.LOCAL_ALTERNATES.items():
            path = self.root / workloads.source_path(file)
            path.write_bytes(path.read_bytes().replace(new.encode(), old.encode()))
        path = self.root / workloads.source_path("FinanceWeekly")
        data = path.read_bytes().replace(b"for (int i=0;i<loans.Count;i++)", b"for (int i=0;i<Loans.Count;i++)")
        path.write_bytes(data + b"\nfor (int i=0;i<loans.Count;i++)\n")
        before = self.snapshot()
        with self.assertRaises(ValueError):
            workloads.inject(self.root)
        self.assertEqual(before, self.snapshot())
        path.write_bytes(data)
        workloads.inject(self.root)
        self.assertIn(b"Metric.FinanceLoans, Loans.Count);", path.read_bytes())
        clearing = self.root / workloads.source_path("Clearing")
        self.assertIn(b"if(book.BuyCount!=0)profileSettlements++;", clearing.read_bytes())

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
