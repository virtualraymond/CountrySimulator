# Trace a simulation slowdown

Raymond owns playtesting. Run simulations (including balancing), full UI captures, comparison tests, performance tests, profiling and traces only in batches Raymond directly requests. Never launch them automatically, including for debugging, review or close-out. Default to static analysis and saved evidence. Label estimates clearly.

## Whole player workflow

For Raymond’s free play use [Play and Profile](../runs/Play-and-profile/README.md). The desktop shortcut records both campaign maps in manual mode and opens a searchable local report after normal exit. Use its bundled reader to retain the method explorer on regeneration. At `4db9b584` use the linked staging adapter for the changed construction callback. The Release commands below describe the original scheduled capture workflow.

Start with the [annotated USA tour](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/player-experience-96ced879/USA-1836-full-profile.html#findings) or [capture notes](../runs/Method-profiling/README.md#whole-player-capture). In the private game folder, follow `Unity/MethodProfiler/PLAYER.md` for prerequisites, preview creation, build flags and the short player copy. Use PowerShell 7. The commands below name the entry points for each phase.

| Phase | Command or action |
| --- | --- |
| Read a saved session | Copy the full capture directory to a new location. Set `$capture` to the copy. Run `python -B Unity/MethodProfiler/player_report.py "$capture"`. This rewrites derived files without launching Unity. |
| Prepare a new capture | Obtain gameplay clearance and follow [coordination](../../../.agents/skills/ledger-coordination/GUIDE.md#simulation-notices). Set `$project` to a fresh campaign preview. Run `python -B Unity/MethodProfiler/player_stage.py "$project"` before the Release build. |
| Build | Set `$env:LEDGER_PREVIEW_SLOT = 'Stages'`. Follow the player guide to build and copy the whole player to a fresh short path `$short`. Verify IL2CPP Release and the artwork paths. |
| Launch | Set `$capture` to a new absolute output path. Check STATUS and wait for a clear profiling hold. Run `& Unity/MethodProfiler/player_launch.ps1 $project tour $capture -PlayerRoot $short`. |
| Finish | Let the tour finish or close manual play normally. Release the hold after exit. Preserve the raw files, load log, revisions and assembly hash. Reject partial or load-rejected runs. Read a copy as above. |

Choose `tour` for the 84-day unpaused USA run with twelve orders and four tab changes. Use `manual` to visit other screens. The control modes are `empty` for no orders, `orders` for a burst on the map and `panel` for spaced requests with Construction open. Separate order entry from weekly playback when comparing them.

### Find the responsible method

1. Open `player.html` and locate the delayed action. Use `actions.csv` to match the first destination mount and `frames.csv` for the same frame number. Compare read time with work before and after the read. A gap between updates is different from click latency.
2. For an automated capture, open `report.html`, choose Hotspots, select a week or the whole run and search for `ConstructionViews.Choice`. Check the signature to disambiguate overloads. Select its row for the weekly breakdown. Use `manifest.json` for the probe ID, file and line. Use `hotspots.csv` for calls, inclusive time and self time in nanoseconds. Week 0 is the aggregate. Never add it to individual weeks.
3. For UI work use the frame scopes. For example, frame 8303 records 400.898 ms in `EarthImages.Decode` during the Buildings mount. Distinguish measured spans from methods inferred by reading source. Manual reports list available closed method intervals in `player.html` and exclude the unfinished interval.
4. Keep the timing scope with each number. Player method blocks can include order entry and refreshes outside the advance loop. Nested calls and concurrent workers overlap. Input dispatch through frame end cannot establish device or monitor latency. Compare speed using matched clean runs.

Start with [ledger-profile](ledger-profile.md), the [saved Unity Deep report](../runs/Method-profiling/deep16.html) and the [worked analysis](../runs/Earth-104-20pct/README.md). Use the private game directory for commands. The shared tool and its full build, launch and parity instructions are in `Unity/MethodProfiler/README.md`.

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

## Capture new evidence only when Raymond requests it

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
