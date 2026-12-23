"""Tests for sample_report.py on synthetic data.

UNVERIFIED RECORDER: it has never been run on this machine, and its overhead and
symbol resolution are unmeasured. The fixtures below are hand written, not real
xperf output, so passing tests do not show the recorder works.
"""
import pathlib
import tempfile
import unittest
from unittest import mock

import sample_report

CSV = """Process,PID,Module,Function,Weight
Ledger.exe,10,GameAssembly.dll,NativeMarket_Clear_m12AB,6
Ledger.exe,10,GameAssembly.dll,NativeMarket_Clear_m12AB,2
Ledger.exe,10,UnityPlayer.dll,(unresolved),1
Ledger.exe,10,ntdll.dll,RtlAllocateHeap,1
Ledger.exe,99,GameAssembly.dll,Other_Run_m1,50
other.exe,10,GameAssembly.dll,Other_Run_m1,100
"""

DUMP = """BeginHeader
SampledProfile, TimeStamp, Process Name ( PID), ThreadID, PrgrmCtr, CPU, ThreadStartImage!Function, Image!Function, Count, SampledProfile type
EndHeader
SampledProfile, 1, Ledger.exe (10), 2, 0x1, 0, a.dll!start, GameAssembly.dll!A_B_m1, 3, Unbatched
SampledProfile, 2, Ledger.exe (10), 2, 0x1, 0, a.dll!start, x.dll!f<a,b>, 1, Unbatched
SampledProfile, 3, Ledger.exe (10), 2, 0x1, 0, a.dll!start, x.dll!0x123, 1, Unbatched
SampledProfile, 4, other.exe (11), 2, 0x1, 0, a.dll!start, x.dll!g, 9, Unbatched
"""


class SampleReportTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = pathlib.Path(folder.name)

    def write(self, text):
        path = self.folder / sample_report.CSV_NAME
        path.write_text(text, encoding="utf-8")
        return path

    def test_totals_and_process_filter(self):
        summary = sample_report.summarise(self.write(CSV), {10})
        self.assertEqual(summary["samples"], 10)
        self.assertEqual(summary["unresolved"]["samples"], 1)
        self.assertEqual(
            {c["name"]: c["samples"] for c in summary["categories"]},
            {"GameAssembly": 8, "Unity": 1, "OS and other": 1},
        )
        top = summary["functions"][0]
        self.assertEqual((top["readable"], top["samples"], top["share"]), ("NativeMarket.Clear", 8, 0.8))

    def test_report_uses_recorded_pid(self):
        self.write(CSV)
        (self.folder / "load.jsonl").write_text('{"phase":"waiting"}\n{"playerPid":10}\n', encoding="utf-8")
        sample_report.report(self.folder)
        self.assertIn("NativeMarket.Clear", (self.folder / "sample.html").read_text(encoding="utf-8"))
        self.assertTrue((self.folder / "sample_summary.json").exists())

    def test_demangle(self):
        self.assertEqual(sample_report.demangle("NativeMarket_Clear_m12AB"), "NativeMarket.Clear")
        self.assertEqual(sample_report.demangle("List_Add_All_mFF_gshared"), "List.Add_All")
        self.assertEqual(sample_report.demangle("memcpy"), "memcpy")
        self.assertEqual(sample_report.demangle("il2cpp_alloc"), "il2cpp_alloc")

    def test_missing_column(self):
        with self.assertRaisesRegex(ValueError, "Weight"):
            sample_report.summarise(self.write("Process,PID,Module,Function\n"))

    def test_parse_dump(self):
        totals = sample_report.parse_dump(DUMP.splitlines())
        self.assertEqual(dict(totals), {
            ("Ledger.exe", 10, "GameAssembly.dll", "A_B_m1"): 3,
            ("Ledger.exe", 10, "x.dll", "f<a,b>"): 1,
            ("Ledger.exe", 10, "x.dll", sample_report.UNRESOLVED): 1,
        })

    def test_dump_missing_column(self):
        with self.assertRaisesRegex(ValueError, "Count"):
            sample_report.parse_dump(DUMP.replace("Count, ", "").splitlines())

    def test_no_header_reports_xperf_stderr(self):
        def fake(command, stderr, **options):
            stderr.write("xperf: error: EventSink returned HRESULT 0x80070032\n")
            process = mock.MagicMock(stdout=iter(()), returncode=112)
            process.__enter__.return_value = process
            return process

        with mock.patch.object(sample_report.subprocess, "Popen", fake):
            with self.assertRaisesRegex(ValueError, "(?s)No SampledProfile header.*112.*0x80070032"):
                sample_report.export(self.folder, "xperf.exe")


if __name__ == "__main__":
    unittest.main()
