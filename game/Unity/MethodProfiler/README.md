# Unity method profiler

Use Standard to find expensive simulation methods. Use Deep for call paths, allocation samples and small helpers. Use Clean to measure profiler overhead. These are private staged Windows IL2CPP players. Keep the release project unchanged.

## Prepare a stage

From the guarded game folder, use PowerShell with Git, Python 3, Node, the .NET 8 SDK and the Unity editor version in `Unity/ProjectSettings/ProjectVersion.txt` with Windows IL2CPP support. Check STATUS, follow the project coordination rules and get clearance separately for builds and game time. During a timing hold, defer compilation, linking and player runs. Archive any local changes alongside the capture.

```powershell
$tool = 'Unity/MethodProfiler'
$scratch = Join-Path $env:TEMP $env:CODEX_THREAD_ID
$mode = 'standard'
$project = Join-Path $scratch "project-$mode"
python "$tool/stage.py" $project --mode $mode --configuration Master
if ($LASTEXITCODE) { throw 'Stage failed' }
```

Choose a new directory for each stage. Use `clean`, `standard` or `deep` and explicitly select `Release` for diagnosis or `Master` for final comparisons. Staging applies the Earth harness and generates content. Profile modes also inject workload counters, build the Weaver and rewrite simulation sources. `--preflight` copies C# and metadata only and still builds the Weaver in profile modes unless you pass `--weaver <existing-Weaver.dll>`. A preflight directory cannot be used to build the player.

Staging checks the copied standalone backend setting for IL2CPP. Each run records Git HEAD and `source_dirty` for changes under Assets, Packages, ProjectSettings, MethodProfiler or Parity/earth_trace.py. The `source_sha256` fingerprint covers the staged C# paths and file contents plus ProjectSettings.asset before instrumentation. Match that fingerprint between modes, and separately preserve the content inputs and profiler version.

## Check correctness on .NET 8

Run `python -B Unity/MethodProfiler/test_stage.py` for source-only staging tests. The following parity check compiles three harnesses and advances game time on Aurelith. Obtain clearance for both phases first. Use the native content and Weaver from an existing Standard or Deep stage above.

```powershell
$content = Join-Path $project 'Assets/StreamingAssets/Ledger'
$weaver = Join-Path $tool 'Weaver/bin/Release/net8.0/Weaver.dll'
$check = Join-Path $scratch 'aurelith-parity'
python -B "$tool/parity.py" $check $content --weaver $weaver --weeks 1
if ($LASTEXITCODE) { throw 'Parity check failed' }
```

The check runs one week per mode with seed 1 and the first playable nation. It compares SHA-256 hashes of the serialized weekly saves and reads the Standard and Deep method reports. Inspect `<mode>/Assets/StreamingAssets/MethodProfiler/states.csv` under the check directory for each result. Treat .NET output as correctness evidence only. Use matched Windows IL2CPP players for benchmarks.

## Build and verify

Set `$editor` to the full Unity.exe path. Run this step only in a cleared build window.

```powershell
$env:LEDGER_PREVIEW_SLOT = 'Windows'
$build = Start-Process -FilePath $editor -WindowStyle Hidden -Wait -PassThru -ArgumentList (
    '-batchmode -quit -buildTarget Win64 -projectPath "' + $project +
    '" -executeMethod Ledger.Editor.DesktopBuild.Windows -logFile "' + $project + '/build.log"')
if ($build.ExitCode) { throw 'Check build.log' }
$player = Join-Path $project 'Builds/Windows/Ledger.exe'
```

Confirm the requested `Trial IL2CPP configuration` in build.log and verify GameAssembly.dll and Ledger_Data/il2cpp_data/Metadata/global-metadata.dat beside the player. Preserve the build log and assembly hash. The stage metadata records the intended configuration and cannot prove what was built.

## Capture one approved run

Use a dedicated PowerShell session. Recheck clearance, available memory and the quiet window immediately before launch. The following uses the player settings from [earth-pair.ps1](../Parity/earth-pair.ps1). The paired launcher also starts a browser reference and writes incompatible run metadata, so keep its outputs separate.

```powershell
$run = (New-Item -ItemType Directory -Path (Join-Path $scratch "$mode-1") -ErrorAction Stop).FullName
$env:CHECK_PLAY = $run
$env:CHECK_WEEKS = '104'
$env:LEDGER_EARTH_BUTTONS = '1'
$env:LEDGER_UI_NATION = 'usa'
$env:LEDGER_SAVE_CAPTURE = (New-Item -ItemType Directory -Path "$run/slots").FullName
$process = Start-Process -FilePath $player -WindowStyle Hidden -Wait -PassThru -ArgumentList (
    '-ledgerEarthCheck -ledgerLayoutCheck -screen-fullscreen 1 -screen-width 3840 -screen-height 2160 -logFile "' +
    $run + '/player.log"')
if ($process.ExitCode) { throw 'Check player.log' }
```

Set weeks to the approved length. Use a fresh isolated output for every launch. Verify fresh Earth 1836, USA, standard difficulty, seed 1, network and autosave off, the expected week count and successful completion in player.log and run.json. Monitor load separately with the [Earth procedure](../Parity/EarthPerformance.md). This direct command does no automatic load rejection. Exclude partial, interrupted or contended runs from timing claims. Preserve raw directories, logs, revision and inputs outside TEMP before cleanup.

## Read and compare captures

```powershell
python "$tool/report.py" "$scratch/standard-1"
python "$tool/report.py" "$scratch/standard-1" --repeat "$scratch/standard-2" --baseline "$scratch/clean-1" --baseline "$scratch/clean-2"
python "$tool/report.py" "$scratch/standard-1" --compare "$scratch/earlier-standard"
```

Open report.html offline or use report.json and hotspots.csv. Comparison adds comparison.csv. Week 0 aggregates recorded weeks. Compare complete profiles by signature across revisions with identical mode, backend, configuration, scenario, seed, weeks and final world hash. Use alternating clean and profiled runs of the same revision for overhead. Repeat each option once per additional run. Overhead uses the ratio of median measured elapsed times and includes legacy Earth tracing in profiled players. A profile alone cannot prove a speedup.

- run.json stores capture settings, metric definitions and completion. manifest.json maps included IDs to signatures and staged source locations and records selection reasons. IDs are local to each build.
- weeks.csv records wall time, GC deltas, allocation availability and dropped samples. methods.csv records per-thread calls, inclusive time, self time, maximum, bytes and suspensions. Times use nanoseconds. Self excludes measured children on the same thread. Parallel totals overlap and can exceed wall time. Iterator suspension excludes time between yields.
- metrics.csv counts selected batch inputs such as transit lots and AI jobs offered. These counts can include deferred work. Missing counters do not establish zero work.
- Deep adds histogram.csv, paths.csv and slow.csv data. Percentiles use bucket bounds. Each worker stores up to 65,536 distinct call paths per week, growing the table on demand. Once full, known paths continue accumulating. dropped_paths counts calls missing from that table, including repeated visits to omitted paths. Separately, each worker retains its 16 longest calls per week. dropped_slow counts all other calls. A retained slow call with an omitted path shows only its method ID. Neither limit reduces method or histogram counts. Allocation readings depend on runtime support and include instrumentation costs. Negative availability sentinels mean unavailable. Keep partial reports for diagnosis only.

## Coverage and checks

Standard skips straight-line helpers with at most two statements and fewer than 25 tokens unless they contain calls, construction or other handled control flow. Deep includes these helpers. Both skip trivial accessors, bodyless and async declarations, nonparallel anonymous functions and the profiler and SpeedTrace files. Local functions and direct Parallel lambdas are candidates. With `using LedgerProfiling;`, mark a method or constructor with `[Profile]`, `[Profile(DeepOnly=true)]` (also `[Profile(true)]`) or `[NoProfile]`. Conflicting overrides fail staging.

The driver adds `LEDGER_PROFILE` to relevant staged simulation files, including conditional call sites. Keep `LEDGER_PROBE_TEST` confined to runtime fixtures. The low-level CLI is `dotnet Weaver.dll <staged-simulation> <fresh-manifest.json> standard|deep`. It edits a disposable copy in TEMP. The default parse uses `UNITY_5_3_OR_NEWER`. Only set `LEDGER_WEAVER_DOTNET=1` for the separate `LEDGER_PARITY` parse.

```powershell
python -m unittest discover -s Unity/MethodProfiler -p "test_*.py"
# The following compile small synthetic fixtures. Neither advances game time.
python Unity/MethodProfiler/Weaver/check.py
dotnet run --project Unity/MethodProfiler/RuntimeTests
dotnet run --project Unity/MethodProfiler/RuntimeTests -p:CleanCheck=true
```
