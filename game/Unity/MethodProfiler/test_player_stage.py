"""Offline tests of the live campaign driver and staging guards."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest import mock

import player_capture
import player_stage as tool


class PlayerStageTests(unittest.TestCase):
    def setUp(self):
        self.source = (tool.UNITY / "Assets/Player/CampaignDesk.cs").read_text(encoding="utf-8-sig")
        self.instrumented = tool.driver(self.source)

    def test_live_boundaries(self):
        source = self.instrumented
        self.assertLess(source.index("Probe.BeginWeek"), source.index('if(mode=="tour"'))
        self.assertLess(source.index("Probe.EndWeek"), source.index('Mark("done-'))
        self.assertIn("DisplayDay.Index>=runWeeks*7", source)
        self.assertIn('GetEnvironmentVariable("QUEUE_WEEKS")??"12"', source)
        self.assertIn('GetEnvironmentVariable("QUEUE_VISITS")??"4"', source)
        self.assertIn("visit<runVisits", source)
        self.assertIn("tour[visit++%4]", source)
        self.assertIn("DisplayDay.Index>=35+visit*14", source)
        self.assertLess(source.index('Mark("running")'), source.index("QP clock {"))
        self.assertIn('GetEnvironmentVariable("CHECK_PLAY"),false)', source)
        self.assertIn('GetEnvironmentVariable("CHECK_PLAY"),true)', tool.driver(self.source, True))
        self.assertEqual(source.count("Probe.EndWeek()"), 2)
        step = source[source.index("async void Step("):]
        self.assertLess(step.index("if (busy)"), step.index("Probe.EndWeek()"))
        self.assertLess(step.index("Probe.EndWeek()"), step.index("Probe.BeginWeek"))
        self.assertLess(step.index("Probe.BeginWeek"), step.index("active.StartStep("))

    def test_manual_has_no_orders_or_forced_stop(self):
        self.assertIn('if(experiment=="manual")return;', self.instrumented)
        self.assertIn('if(experiment!="manual" && session.DisplayDay.Index>=runWeeks*7)', self.instrumented)
        self.assertEqual(self.instrumented.count("global::ExperienceCapture.Event("), 1)

    def test_drift_and_double_injection(self):
        for text in (self.source.replace("void Update()", "void Other()"),
                     self.source + self.source, self.instrumented):
            with self.assertRaises(ValueError):
                tool.driver(text)

    def staged(self, mode, configuration, exclude=None):
        """Run prepare on a tiny project with every external step replaced."""
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        project = Path(temp.name).resolve() / "test/preview"
        desk = project / "Assets/Player/CampaignDesk.cs"
        desk.parent.mkdir(parents=True)
        desk.write_text(self.source, encoding="utf8")
        probe = project / "Assets/Simulation/Sample.cs"
        probe.parent.mkdir()
        probe.write_text("// LedgerProfiling\n", encoding="utf8")
        guarded = probe.with_name("Guarded.cs")
        guarded.write_text("#if LEDGER_PROFILE\n#endif\n", encoding="utf8")
        updates = {"TEMP": temp.name, "CODEX_THREAD_ID": "test"}
        previous = {key: os.environ.get(key) for key in updates}
        try:
            os.environ.update(updates)
            with mock.patch.object(tool.subprocess, "run") as run, \
                    mock.patch.object(tool.stage, "checkout_info", return_value=("rev", False)), \
                    mock.patch.object(tool.stage, "source_fingerprint", return_value="hash"), \
                    mock.patch.object(tool.workloads, "check", return_value={}), \
                    mock.patch.object(tool, "patch"), mock.patch.object(player_capture, "apply"):
                tool.prepare(project, mode, configuration, exclude)
        finally:
            for key, value in previous.items():
                if value is None:
                    os.environ.pop(key, None)
                else:
                    os.environ[key] = value
        for item in (probe, guarded):
            self.assertTrue(item.read_text(encoding="utf8").startswith("#define LEDGER_PROFILE\n"))
        meta = json.loads((project / "player.json").read_text(encoding="utf8"))
        self.assertEqual((meta["mode"], meta["configuration"]), (mode, configuration))
        commands = [[str(a) for a in call.args[0]] for call in run.call_args_list]
        self.assertEqual([c[-2:] for c in commands if any("earth_trace.py" in a for a in c)],
                         [["trace", configuration]])
        return project, commands

    def test_light_has_empty_manifest_and_no_weaver(self):
        project, commands = self.staged("light", "Release")
        self.assertEqual((project / "manifest.json").read_text(encoding="utf8"), "[]")
        self.assertFalse([c for c in commands if c[0] == "dotnet"])

    def test_deep_passes_mode_to_weaver_and_probe(self):
        project, commands = self.staged("deep", "Master")
        self.assertEqual([c[-1] for c in commands if any(a.endswith("Weaver.dll") for a in c)], ["deep"])
        desk = (project / "Assets/Player/CampaignDesk.cs").read_text(encoding="utf8")
        self.assertIn('GetEnvironmentVariable("CHECK_PLAY"),true)', desk)

    def test_exclude_passes_to_weaver_and_metadata(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        budget = Path(temp.name).resolve() / "exclude.json"
        budget.write_text("{}")
        project, commands = self.staged("deep", "Release", budget)
        self.assertEqual([c[-2:] for c in commands if any(a.endswith("Weaver.dll") for a in c)],
                         [["deep", f"--exclude={budget}"]])
        meta = json.loads((project / "player.json").read_text(encoding="utf8"))
        self.assertEqual(meta["exclude"]["path"], str(budget))
        with self.assertRaisesRegex(ValueError, "--exclude"):
            self.staged("light", "Release", budget)

    def test_stage_refuses_live_project_and_open_preview(self):
        # Restoring all of os.environ drops unrelated empty Git settings on Windows.
        with tempfile.TemporaryDirectory() as temp:
            updates = {"TEMP": temp, "CODEX_THREAD_ID": "test"}
            previous = {key: os.environ.get(key) for key in updates}
            try:
                os.environ.update(updates)
                with self.assertRaises(ValueError):
                    tool.prepare(tool.UNITY)
                folder = Path(temp) / "test/preview"
                (folder / "Temp").mkdir(parents=True)
                (folder / "Temp/UnityLockfile").touch()
                with self.assertRaises(ValueError):
                    tool.prepare(folder)
            finally:
                for key, value in previous.items():
                    if value is None:
                        os.environ.pop(key, None)
                    else:
                        os.environ[key] = value


@unittest.skipUnless(shutil.which("pwsh"), "PowerShell 7 required for launcher")
class PlayerLauncherTests(unittest.TestCase):
    """Evaluate isolated production fragments. No player executable or process launch."""
    def test_modes_and_holds(self):
        source = (tool.HERE / "player_launch.ps1").read_text(encoding="utf8")
        params = source[:source.index("$ErrorActionPreference")]
        settings = source[source.index("$settings=@"):source.index("$cpu=")]
        guard = source[source.index("function Test-Window"):source.index("# Unrelated builds")]
        self.assertNotIn("Start-Process", params + settings + guard)
        script = r"""
$ErrorActionPreference='Stop'
function Get-LaunchSettings {
PARAMETERS
$dir='offline'
SETTINGS
return @{flags=$flags; settings=$settings}
}
foreach($mode in 'tour','panel','empty','orders','manual'){
 $result=Get-LaunchSettings staged $mode capture
 if($result.settings.QUEUE_RUN -ne $mode){throw 'lost mode'}
 if($result.settings.QUEUE_WEEKS -ne '12' -or $result.settings.QUEUE_VISITS -ne '4'){throw 'wrong run defaults'}
 if($mode -eq 'manual'){
  if($result.flags -or $result.settings.LEDGER_UI_ROUTE){throw 'automated manual'}
 } elseif($result.flags -notmatch 'ledgerEarthCheck' -or $result.settings.LEDGER_UI_NATION -ne 'usa'){
  throw 'incorrect campaign'
 }
}
try {Get-LaunchSettings staged unsupported capture; throw 'accepted unknown mode'}
catch [System.Management.Automation.ParameterBindingException] {}
GUARD
$env:CODEX_THREAD_ID='owned'
$status='offline'
function Get-Content {param($LiteralPath) $rows}
$rows=@('- sid:other / profiling | hold')
try {Test-Window; throw 'accepted missing session'}
catch {if($_.Exception.Message -notlike 'Post your profiling hold*'){throw}}
$rows=@('- sid:owned / compile | build')
if(Test-Window){throw 'accepted compile only'}
$rows=@('- sid:owned / profiling | timing hold')
if(!(Test-Window)){throw 'refused own hold'}
$rows+='- sid:other / profiling | timing hold'
if(Test-Window){throw 'accepted competing hold'}
"""
        script = script.replace("PARAMETERS", params).replace("SETTINGS", settings).replace("GUARD", guard)
        subprocess.run(["pwsh", "-NoProfile", "-NonInteractive", "-Command", script], check=True)


if __name__ == "__main__":
    unittest.main()
