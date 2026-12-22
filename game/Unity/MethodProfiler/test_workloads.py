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
        files = {workloads.source_path(row[1]) for row in workloads.METRICS}
        for path in files | {Path("LedgerMetrics.cs")}:
            (self.root / path).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source / path, self.root / path)

    def snapshot(self):
        return {p: p.read_bytes() for p in self.root.rglob("*.cs")}

    def test_real_sources(self):
        original = self.snapshot()
        metrics = workloads.check(self.root)
        self.assertEqual(list(metrics), [row[2] for row in workloads.METRICS])
        self.assertEqual(set(m["cadence"] for m in metrics.values()), {"weekly", "monthly", "annual"})
        self.assertEqual(original, self.snapshot())

    def test_enum_drift(self):
        path = self.root / "LedgerMetrics.cs"
        source = path.read_text(encoding="utf-8")
        first, second = workloads.METRICS[0][2], workloads.METRICS[1][2]
        for changed in (source.replace(first + ",", ""),
                        source.replace(first, "Swap").replace(second, first).replace("Swap", second)):
            path.write_text(changed, encoding="utf-8")
            with self.assertRaises(ValueError):
                workloads.check(self.root)

    def test_missing_counter(self):
        _, file, name, *_ = workloads.METRICS[-1]
        path = self.root / workloads.source_path(file)
        source = path.read_bytes()
        path.write_bytes(source.replace(f"Metric.{name},".encode(), b"Metric.Other,"))
        with self.assertRaises(ValueError):
            workloads.check(self.root)


if __name__ == "__main__":
    unittest.main()
