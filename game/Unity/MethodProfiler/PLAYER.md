# Whole player profiling

Use a fresh campaign preview to follow a player from the first scene to normal exit. The probes live in the profiler. The normal game does not install the recorder. Select a case and a capture mode before you start.

| Mode | What the player does |
| --- | --- |
| tour | Visible USA Earth 1836, seed 1, standard level, network off, Max. Issue twelve orders while playing. Watch Construction, then open Buildings, Trade, Market and Construction in turn every 14 days from day 35, for the requested number of visits (default 4, days 35 to 77). Exit after the requested weeks (default 12, day 84). |
| manual | Play through the normal interface. Pick any available screen. Quit normally to flush frame and action data. |
| panel | Keep Construction open with the same twelve orders. |
| orders | Place the twelve orders together on the map. |
| empty | Stay on the map without orders. |

The panel spaces requests at least 350 ms apart. The map orders use a burst. Exclude initial order processing from any comparison of weekly refreshes. Verify equivalent orders and hashes before pairing results.

The capture mode is chosen at staging and applies to every case.

| Capture mode | Simulation probes | Use |
| --- | --- | --- |
| light | None. Stage timers, weekly probe windows and frames only. | Long runs and growth by week. |
| standard (default) | Standard Weaver methods and workload counters. | Find expensive methods. |
| deep | Deep Weaver methods with call paths and allocation samples. | Narrow follow-up. |

## Light capture

A light capture records frames, actions, playback timing, daily stage timers, one probe window per game week and `weekly.csv`. It has no method report: no `report.html`, `report.json`, `hotspots.csv` or `bias.csv`, and `manifest.json` is empty. Workload counters are still recorded, under method id -1, and fill the `n_` columns. The stage timers and counter calls still cost a little. That cost is unmeasured.

## Read a saved session first

For the recorded USA investigation, open the [standalone full profile](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/player-experience-96ced879/USA-1836-full-profile.html#findings). Choose **Findings**, then select an underlined method such as `ConstructionViews.Choice` to open its weekly profile. **Player timeline** shows the original player report. **Method explorer** searches the underlying Standard capture.

This single file combines two generated reports with a separately prepared analysis of that run. Rebuilding the reports does not create or update the standalone HTML or its curated links. Keep the original capture intact.

### Rebuild offline in PowerShell 7

From the private game folder run this example with Python 3. It copies the recorded data to a fresh folder, omits private save directories and existing HTML, and needs no Unity installation or game launch. For another capture, set `$source` to its folder. Use a writable copy because the reader publishes files into its input directory.

```powershell
$tool = 'Unity/MethodProfiler'
$source = Join-Path $HOME 'OneDrive/Documents/ChatGPT/Perf/captures/player-experience-96ced879'
$copy = Join-Path $env:TEMP ('player-review-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $copy -ErrorAction Stop | Out-Null
Get-ChildItem -LiteralPath $source -File -ErrorAction Stop |
    Where-Object Extension -ne '.html' |
    Copy-Item -Destination $copy -ErrorAction Stop
python -B "$tool/player_report.py" $copy
if ($LASTEXITCODE) { throw 'Review the capture error before using results' }
$session = Get-Content "$copy/summary.json" -Raw | ConvertFrom-Json
$session.frames
$session.play.clicks | Format-Table destination, mounted, frame_end
Get-ChildItem -LiteralPath $copy -Filter '*.html' | Select-Object FullName
```

The saved USA tour has 17,713 completed frames and twelve method blocks. Market first mounted about 170 ms after the automated action. The early response arrived during a simulation step. Using the following ordinary refresh would assign roughly ten seconds to the wrong interaction.

### Find method names and interpret the evidence

| Question | Where to look |
| --- | --- |
| Which frames stalled or tabs waited? | Open `player.html`. Compare frame gaps, order waits, read durations and the first matching mount. Use `summary.json` for the underlying values in milliseconds. |
| Which simulation method ran? | For an automated capture open `report.html`, choose **Hotspots**, clear filters and search for a method such as `PopulationTriage.Read`. Select a row for weekly detail. Use `manifest.json` for the recorded file and line, and the full signature to distinguish overloads. |
| Which method accounts for a total? | In `hotspots.csv`, week zero aggregates the recorded weeks. Do not add it to individual weeks. `total_ns` includes children. `self_ns` excludes measured child scopes. Parallel method time can exceed wall time. |
| Why is a UI method missing from Hotspots? | The recorder times selected UI boundaries separately. For example, inspect `decode_ms` and `decode_calls` in `frames.csv` for main-thread `EarthImages.Decode` work. Packed pictures no longer decode, so a player built with the picture pack records only map images there. Check `player_capture.py` for scope definitions. A source-only method explains control flow and has no measured duration of its own. |
| How do I check the raw sequence? | Match `actions.csv` clock_ms to `frames.csv` update_ms and end_ms. Check `player.log`, `load.jsonl`, `player.json` and `assembly.txt` for errors, load and build identity. Use `days.txt` for original daily stages once the reader groups `stages.txt` by week. |

Manual sessions produce `player.html` and `summary.json` with top methods from closed intervals when available. The automated cases also produce `weekly.csv` (the same rows appear in `summary.json` under `weekly`, with medians under `weekly_summary`). Standard and Deep automated cases also produce `report.html`, `report.json`, `hotspots.csv` and `bias.csv`. Standard lacks detailed call paths. Use the [Deep workflow](README.md) for a separate investigation of a narrow simulation path.

If the reader rejects missing frames, a player exception, a `rejected` marker or an incomplete tour, keep that run separate. Preserve the refusal reason. Only missing automated `manifest.json` and `metrics.json` can be recovered by passing the matching staged project as a second argument to `player_report.py`. The source fingerprint must agree.

## Prepare and build

Start in a private game folder. Read STATUS, follow ledger-coordination and obtain separate permission for game time. Stage a new copy for each build. The installed Earth input must match the workload. Preserve its printed hash. Use PowerShell 7 on Windows, Python 3, Node, .NET 8 and the Windows IL2CPP editor indicated by the project. Record the exact revisions and preserve dirty source changes. Use a cleared compile window for the Weaver and Unity.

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
python -B "$tool/player_stage.py" $project --mode standard --configuration Release
if ($LASTEXITCODE) { throw 'Staging failed' }
$env:LEDGER_PREVIEW_SLOT = 'Stages'
$editor = 'C:/6000.7.1f1/Editor/Unity.exe'
$argsLine = '-batchmode -quit -nographics -buildTarget Win64 -projectPath "' + $project + '" -executeMethod Ledger.Editor.DesktopBuild.Windows -logFile "' + $project + '/build.log"'
$build = Start-Process $editor -WindowStyle Hidden -ArgumentList $argsLine -Wait -PassThru
if ($build.ExitCode) { throw 'Inspect build.log' }
```

`--mode` takes `light`, `standard` or `deep`. `--configuration` takes `Release` or `Master`. The defaults are `standard` and `Release`. Light needs no Weaver build.

Check the log for a successful build of the chosen configuration. Use a fresh short directory under your own session. Long paths can fail when Windows decodes painted artwork. Copy the complete build before taking the timing hold. The launcher checks the player, assembly, metadata and artwork path lengths.

```powershell
$short = Join-Path $scratch ('P' + [guid]::NewGuid().ToString('N').Substring(0,5))
if (Test-Path $short) { throw 'Choose a fresh output' }
Copy-Item -LiteralPath "$project/Builds/Stages" -Destination $short -Recurse
```

## Run once and read offline

Post a profiling hold in STATUS, wait for existing restricted work to drain and check the schedule immediately before launching. The launcher checks the active CODEX_THREAD_ID for a profiling hold in the project STATUS file and waits for five quiet samples. Choose an existing permanent parent folder. The launcher creates the new capture directory. Set `$mode` to `manual` for free play. The player opens visibly at 3840 × 2160. Use normal exit. The launcher samples system load and preserves rejected runs for diagnosis. Release the hold as soon as the player exits.

```powershell
$mode = 'tour'
$parent = Join-Path $HOME 'OneDrive/Documents/ChatGPT/Perf/captures'
$capture = Join-Path $parent ("player-$mode-" + [guid]::NewGuid().ToString('N'))
& "$tool/player_launch.ps1" $project $mode $capture -PlayerRoot $short -Weeks 12 -Visits 4
```

`-Weeks` (1 to 520, default 12) sets the run length and `-Visits` (0 to 64, default 4) sets the tab visits of the tour. The last visit falls on day 35 + 14 × (visits − 1) and must come before the run ends. `-TimeoutMinutes` defaults to 0, which means 20 minutes up to 12 weeks, then three minutes per week for Standard and Deep or half a minute per week for Light, never below 20.

Run the reader after exit. Preserve the whole capture, assembly hash, stage metadata, raw CSV files and log. Keep saved campaigns private. Use a copy when rebuilding a published report.

```powershell
python -B "$tool/player_report.py" $capture
if ($LASTEXITCODE) { throw 'Check completeness and load before use' }
python -B -m unittest discover -s $tool -p "test_player_*.py"
```

The reader takes mode, weeks and visits from `player.json`. For an older capture without weeks or visits, pass `--weeks` and `--visits`.

Use the [report guide](#find-method-names-and-interpret-the-evidence) to trace a delay. Keep incomplete sessions out of benchmark comparisons.

### Launch series and clean baselines

Use at least two launches per build, alternating when comparing builds. `player_series.ps1` runs them under the same hold and leaves STATUS to you. It launches A B A B into fresh `<label>-<n>-<id>` folders, continues after a rejected or failed launch and writes `series.json` in the parent folder with each launch's order, times, exit status and rejection. It refuses a parent that already holds `series.json`. `-Runs` takes an array of hashtables or a JSON file, each entry with `Project`, `PlayerRoot` and a unique `Label`. `-Count` is launches per build (default 2, minimum 2). `-Mode`, `-Weeks`, `-Visits` and `-TimeoutMinutes` pass to the launcher. `-Label` on a single launch is stored as `label` in `player.json`.

```powershell
$runs = @{Project=$projectA; PlayerRoot=$shortA; Label='A'}, @{Project=$projectB; PlayerRoot=$shortB; Label='B'}
& "$tool/player_series.ps1" -Runs $runs -Parent $parent -Mode tour -Weeks 12
```

To compare profiled time with clean time, read each light capture of the same build and scenario first, then read the profiled capture with one `--baseline` per light folder.

```powershell
python -B "$tool/player_report.py" $capture --baseline $light1 --baseline $light2
```

A baseline must match revision, source fingerprint, backend, configuration, scenario, weeks, visits and final world hash. `clean_pair` in `summary.json` and the first section of `player.html` give stage totals, the clean median and range, and profiled over clean for all, ordinary and month-end weeks. For a light capture the section reads Repeat launches and compares launch 1 with the median of the others.

### Load samples

Waiting samples add `busyCores`, system CPU in cores. The median of the five quiet samples that open the window is the baseline, saved in `load_baseline.json` and copied to each play sample as `baselineCores`. Samples during play add `logicalCores`, `playerCores` and `externalCores`, which is system CPU in cores less the player's own. A run is rejected after two consecutive samples with `externalCores` at least 2 above the baseline, so steady load from other sessions that was already present before launch no longer rejects a run. Disk busy above 85, commit above 90 or free memory below 2500 MB. A lost STATUS window, another player, a compiler or external Node at 0.8 cores rejects it at once. The per week table adds `load_samples`, `cpu_mean`, `cpu_max`, `external_cores_mean`, `external_cores_max`, `external_above_baseline_mean`, `external_above_baseline_max` and `disturbed` (same rule as the launcher), and `summary.json` records `load_baseline` with its source: the file, the last five waiting samples of older captures, or none (old rule, baseline 0). The table also adds `alloc_lower_bound_mb`, the sum of managed heap rises between frames in the week (collections hide allocation, so the true figure can be higher), and `post_gc_floor_mb`, the smallest heap on a frame in which a collection happened. `player.html` opens with weekly stage and counter medians for ordinary and month-end weeks, marks the slowest gaps that coincide with a collection and labels method tables as including probe cost. `weekly_summary.disturbed_weeks` lists the flagged weeks. A sample covers the preceding second and counts toward the week holding its timestamp, so a short week can have none. A disagreement between the month-end date rule and monthly counters is listed under the table as a warning.

## Interpret the clocks

- The frame recorder starts before the first scene. It cannot see OS launch time or Unity initialization before that callback. The gap between consecutive Update calls includes work after the previous frame. A quit frame with no end timestamp has no measured completion.
- Input callbacks record event type and dispatch time. They omit text, coordinates and key values. Automated tour actions call game functions. Neither path measures hardware latency. The next end of frame is a response proxy. It does not prove what the display presented.
- FrameTimingManager returns delayed samples. A missing GPU or present counter is unknown. Use distributions, never sum delayed counters. Main thread UI scopes can nest. Artwork decode timers and `decode-<filename>` action timeline events omit background workers. Managed heap size and collection counts do not establish allocation totals or collection pause time.
- The automated method window opens before initial Construction navigation. Its first block includes startup orders. Each subsequent block begins at the next weekly step after the preceding refresh. The last block closes on the final day of the run. Frame capture also covers the intervals that the simulation profiler omits. The Standard Weaver measures selected simulation methods. UI timing comes from separate scopes. Summed worker time can exceed elapsed time.
- Manual capture provides frames, actions and the top Standard methods from closed intervals when available. The open interval at exit is excluded. A manual game can begin or end midweek. Never label those intervals as complete automated weeks.
- Treat one instrumented run as evidence for investigation. Check performance changes separately in matched clean builds. Follow the [method profiler reference](README.md) for deeper call paths, exclusions and parity.
