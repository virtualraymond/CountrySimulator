"""Offline tests of the live campaign driver and staging guards."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

import player_stage as tool


class PlayerStageTests(unittest.TestCase):
    def setUp(self):
        self.source = (tool.UNITY / "Assets/Player/CampaignDesk.cs").read_text(encoding="utf-8-sig")
        self.instrumented = tool.driver(self.source)

    def test_live_boundaries(self):
        source = self.instrumented
        self.assertLess(source.index("Probe.BeginWeek"), source.index('if(mode=="tour"'))
        self.assertLess(source.index("Probe.EndWeek"), source.index('Mark("done-'))
        self.assertIn("DisplayDay.Index>=84", source)
        self.assertIn("DisplayDay.Index>=35+visit*14", source)
        self.assertEqual(source.count("Probe.EndWeek()"), 2)
        step = source[source.index("async void Step("):]
        self.assertLess(step.index("if (busy)"), step.index("Probe.EndWeek()"))
        self.assertLess(step.index("Probe.EndWeek()"), step.index("Probe.BeginWeek"))
        self.assertLess(step.index("Probe.BeginWeek"), step.index("active.StartStep("))

    def test_manual_has_no_orders_or_forced_stop(self):
        self.assertIn('if(experiment=="manual")return;', self.instrumented)
        self.assertIn('if(experiment!="manual" && session.DisplayDay.Index>=84)', self.instrumented)
        self.assertEqual(self.instrumented.count("global::ExperienceCapture.Event("), 1)

    def test_drift_and_double_injection(self):
        for text in (self.source.replace("void Update()", "void Other()"),
                     self.source + self.source, self.instrumented):
            with self.assertRaises(ValueError):
                tool.driver(text)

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
