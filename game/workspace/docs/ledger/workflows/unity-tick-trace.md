# Trace a simulation slowdown

For continuous gameplay see [whole player capture](../runs/Method-profiling/README.md#whole-player-capture) and the guarded `Unity/MethodProfiler/PLAYER.md` guide. The tour starts method timing before the first queue report and closes the week after UI refresh. Manual mode follows other screens through normal exit. A UI dispatch timestamp and end of frame give a response proxy. They cannot establish physical input latency or monitor presentation. Keep simulation-only and player measurements separate.

Start with [ledger-profile](ledger-profile.md), the [saved Unity Deep report](../runs/Method-profiling/deep16.html) and the [worked analysis](../runs/Earth-104-20pct/README.md). Use the guarded game directory for commands. The shared tool and its full build, launch and parity instructions are in `Unity/MethodProfiler/README.md`.

## Read an existing capture

Use Python 3.12+ and a writable **copy** of a Standard or Deep run directory. Set `$run` to its absolute path. For a small offline example copy [verified/deep](../runs/Method-profiling/verified/deep/run.json) with all sibling files. That sample is .NET correctness evidence only.

```powershell
$tool = 'Unity/MethodProfiler'
python -B "$tool/report.py" "$run"
if ($LASTEXITCODE) { throw 'Report failed' }
```

Open report.html locally. Use report.json, hotspots.csv and bias.csv for analysis. Week 0 aggregates the recorded weeks. Join methods.csv to that build’s manifest.json by id and compare signatures across builds. Check run.json, weeks.csv, warnings and metric definitions first. Preserve original inputs, including stages.txt when present.

- Rank stages by elapsed ms and by growth. Separate ordinary weeks from month ends. A stage trace needs one closed block per requested week. Daily blocks can leave weekly stage coverage unavailable even with complete methods.
- Follow expensive callers into their children. Method durations are nanoseconds. Self excludes measured children on the same thread. Parallel totals overlap, and blocking can count as self time. Avoid summing parent and child totals or using CPU totals as elapsed time.
- In Deep, inspect paths.csv, histogram.csv and slow.csv. Percentiles give bucket bounds. Each thread retains up to 16 slow examples per week. Check dropped_slow and dropped_paths separately. Probe risk counts observed direct child calls. Frequent tiny calls can inflate caller self time. The repeated missing-path count applies to the whole period. Never sum it across callers.
- Check allocation availability before ranking bytes. Negative sentinels mean unavailable. Stage heap deltas are signed net decimal MB, including collection effects. Allocated bytes include instrumentation and can nest. A collection may reclaim work from another stage.
- Compare calls, visits per call and setup costs against metrics.csv. Count every path that emits a result. At `0a2c3ed5`, GovernmentResults includes successful live single-nation refreshes and packet rows. Earlier captures can omit the live path. Check the revision before reconciling counts.

## Capture new evidence only when needed

Read STATUS and follow ledger-coordination. Obtain clearance separately for builds and game time. Use PowerShell, Git, Python, Node, .NET 8 SDK and the Unity editor in `Unity/ProjectSettings/ProjectVersion.txt` with Windows IL2CPP support. Use Release for diagnosis or Master for target attribution. Keep each configuration and mode separate.

1. Choose `standard` for broad method coverage, `deep` for short helpers, allocations where available and paths, or `clean` for overhead. Stage each in a fresh directory under TEMP/CODEX_THREAD_ID. Profile staging normally compiles the Weaver, including preflight unless an existing DLL is supplied. Preflight cannot build a player.

```powershell
$tool = 'Unity/MethodProfiler'
$mode = 'standard'
$scratch = Join-Path $env:TEMP $env:CODEX_THREAD_ID
$project = Join-Path $scratch ("project-$mode-" + [guid]::NewGuid())
python -B "$tool/stage.py" $project --mode $mode --configuration Master
if ($LASTEXITCODE) { throw 'Stage failed' }
```

2. For another revision pass `--source-unity` with its absolute Unity directory. Keep the profiler revision fixed. Record both revisions, dirty patches, content hashes and source_sha256. Stop on an anchor mismatch. Verify the copied standalone backend before building.
3. Set `$editor` to Unity.exe. Follow **Build and verify** in the tool README using the variables above. Check build.log for the requested configuration, GameAssembly.dll and the IL2CPP metadata file against [backend rules](../SETUP.md#unity-backends).
4. Recheck STATUS, clearance, available memory and competing work. Follow **Capture one approved run** in a fresh shell with the same variables, the approved CHECK_WEEKS and fresh CHECK_PLAY and save folders. The direct launcher needs separate load monitoring. Confirm the actual scenario, settings, consecutive weeks, successful exit, CHECK done and complete run.json. Preserve rejected and partial runs separately.
5. Generate the report above. For matching profiles add `--compare EARLIER_PROFILE` to write comparison.csv. The reader requires complete captures with matching mode, backend, configuration, scenario, seed, weeks and nonempty equal world hashes. For overhead use `--repeat SECOND_PROFILE --baseline FIRST_CLEAN --baseline SECOND_CLEAN` with matched revisions, fingerprints and hashes. Alternate launches. The overhead estimate includes legacy tracing. Use [runtime-benchmark](runtime-benchmark.md) for speed claims.
