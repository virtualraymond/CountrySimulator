# Whole player profiling

Use a fresh campaign preview to follow a player from the first scene to normal exit. The probes live in the profiler. The normal game does not install the recorder. Select a case before you start.

| Mode | What the player does |
| --- | --- |
| tour | Visible USA Earth 1836, seed 1, standard level, network off, Max. Issue twelve orders while playing. Watch Construction, then open Buildings, Trade, Market and Construction on days 35, 49, 63 and 77. Exit on day 84. |
| manual | Play through the normal interface. Pick any available screen. Quit normally to flush frame and action data. |
| panel | Keep Construction open with the same twelve orders. |
| orders | Place the twelve orders together on the map. |
| empty | Stay on the map without orders. |

The panel spaces requests at least 350 ms apart. The map orders use a burst. Exclude initial order processing from any comparison of weekly refreshes. Verify equivalent orders and hashes before pairing results.

## Prepare and build

Start in a guarded game folder. Read STATUS, follow ledger-coordination and obtain separate permission for game time. Stage a new copy for each build. The installed Earth input must match the workload. Preserve its printed hash. Use Windows PowerShell 7, Python 3, Node, .NET 8 and the Windows IL2CPP editor indicated by the project. Record the exact revisions and preserve dirty source changes. Use a cleared compile window for the Weaver and Unity.

```powershell
$tool = 'Unity/MethodProfiler'
$scratch = Join-Path $env:TEMP $env:CODEX_THREAD_ID
$earth = "$env:LOCALAPPDATA/LedgerOfNations/Seeds/earth1836/earth1836"
$lines = node Unity/Tools/campaign-preview.mjs "--earth-input=$earth"
if ($LASTEXITCODE) { throw 'Preview failed' }
$lines
$project = $lines[-1]
Push-Location "$tool/Weaver"
try {
    dotnet build -c Release
    if ($LASTEXITCODE) { throw 'Weaver failed' }
} finally { Pop-Location }
python -B "$tool/player_stage.py" $project
if ($LASTEXITCODE) { throw 'Staging failed' }
$env:LEDGER_PREVIEW_SLOT = 'Stages'
$editor = 'C:/6000.7.1f1/Editor/Unity.exe'
$argsLine = '-batchmode -quit -nographics -buildTarget Win64 -projectPath "' + $project + '" -executeMethod Ledger.Editor.DesktopBuild.Windows -logFile "' + $project + '/build.log"'
$build = Start-Process $editor -WindowStyle Hidden -ArgumentList $argsLine -Wait -PassThru
if ($build.ExitCode) { throw 'Inspect build.log' }
```

Check the log for a successful Release build. Use a fresh short directory under your own session. Long paths can fail when Windows decodes painted artwork. Copy the complete build before taking the timing hold. The launcher checks the player, assembly, metadata and artwork path lengths.

```powershell
$short = Join-Path $scratch ('P' + [guid]::NewGuid().ToString('N').Substring(0,5))
if (Test-Path $short) { throw 'Choose a fresh output' }
Copy-Item -LiteralPath "$project/Builds/Stages" -Destination $short -Recurse
```

## Run once and read offline

Post a profiling hold in STATUS, wait for existing restricted work to drain and check the schedule immediately before launching. Choose a fresh permanent capture location. Set $capture to that absolute path. Change tour to manual for free play. The player opens visibly at 3840 × 2160. Use normal exit. The launcher samples system load and preserves rejected runs for diagnosis. Release the hold as soon as the player exits.

```powershell
& "$tool/player_launch.ps1" $project tour $capture -PlayerRoot $short
```

Run the reader after exit. Preserve the whole capture, assembly hash, stage metadata, raw CSV files and log. Keep saved campaigns private. Use a copy when rebuilding a published report.

```powershell
python -B "$tool/player_report.py" $capture
if ($LASTEXITCODE) { throw 'Check completeness and load before use' }
python -B -m unittest discover -s $tool -p "test_player_*.py"
```

Open player.html for the session and summary.json for its numbers. An automated tour also produces report.html and the normal method tables. Use days.txt for the raw daily trace after grouping. Keep incomplete sessions out of benchmark comparisons.

## Interpret the clocks

- The frame recorder starts before the first scene. It cannot see OS launch time or Unity initialization before that callback. The gap between consecutive Update calls includes work after the previous frame. A quit frame with no end timestamp has no measured completion.
- Input callbacks record event type and dispatch time. They omit text, coordinates and key values. Automated tour actions call game functions. Neither path measures hardware latency. The next end of frame is a response proxy. It does not prove what the display presented.
- FrameTimingManager returns delayed samples. A missing GPU or present counter is unknown. Use distributions, never sum delayed counters. Main thread UI scopes can nest. Artwork decode timers and `decode-<filename>` action timeline events omit background workers. Managed heap size and collection counts do not establish allocation totals or collection pause time.
- The automated method window opens before initial Construction navigation. Its first block includes startup orders. Each subsequent block begins at the next weekly step after the preceding refresh. The last block closes at day 84. Frame capture also covers the intervals that the simulation profiler omits. The Standard Weaver measures selected simulation methods. UI timing comes from separate scopes. Summed worker time can exceed elapsed time.
- Manual capture provides frames, actions and the top Standard methods from closed intervals when available. The open interval at exit is excluded. A manual game can begin or end midweek. Never label those intervals as complete automated weeks.
- Treat one instrumented run as evidence for investigation. Check performance changes separately in matched clean builds. Follow the [method profiler reference](README.md) for deeper call paths, exclusions and parity.
