# Earth performance comparisons

Work in the private game checkout. Use the coordination skill to post a simulation window and notify other active sessions before advancing time. Clear your own notice on exit, including failure. Hold timing during other simulations, heavy builds, or high CPU, disk or memory pressure.

## Find repeated work

Run `python Unity/Parity/earth_audit.py "$t/review.csv"` with a thread-specific TEMP folder in `$t`. Each row identifies a review site by file, line and column. The native column describes files named Native*.cs under Simulation/Native. The other columns include shared kernels, legacy packets, UI and save adapters. Counts include false positives such as dictionary accesses and cache lookups. Follow callers and profile before removing code. A clone may protect the published world.

## Measure

Use a fresh disposable staged Unity project under the thread folder, populated with the current checkout's game sources and Earth content. Keep the release player project separate. From the game folder, run the following once per staged copy before building DesktopBuild.Windows.

```powershell
python Unity/Parity/earth_trace.py $stage trace
node Unity/Parity/earth-worker.mjs 8 trace check
```

The trace stage defaults to Release. For a Master trace pass a third argument `Master` to earth_trace.py and `-Compiler Master` to earth-pair.ps1. Clean uses Master. Rebuild old harnesses to emit the settings marker. The marker records the requested configuration, so verify the actual build log too.

Both sides run with autosave off. Unity checks the session before starting and the browser requests autosave=false on init. The harness keeps checks enabled. Do not treat an older capture without this evidence as a matched control. Use the same build configuration within a comparison. Both test players include an opt-in driver. Never distribute them. Verify the build log's IL2CPP configuration and record the source revision when building. Use the matching browser checkout. Launch from PowerShell 7 on Windows with Chrome installed in Program Files.

```powershell
pwsh -NoProfile -File Unity/Parity/earth-pair.ps1 -Player $player -OutputFolder "$t/pair1" -Revision $sha -Weeks 8 -Mode trace
```

Use a new folder per pair. Alternate order with `-UnityFirst`. The runner requires this thread's posted notice, waits for five consecutive quiet seconds and records load while running. It stops before launching the next process if load spoils a sample. Preserve failures, resolve the interference and retry. Repeat clean pairs at least five times and run a separate 104-week pair for the longer windows. Never combine traced and clean measurements.

## Read

```powershell
python Unity/Parity/earth_score.py "$t/comparison" "$t/pair1" "$t/pair2"
python -B Unity/Parity/test_earth_score.py
```

Weeks measure worker request through snapshot delivery in Chrome and Step through ready on the 4K Unity map. Node serves local files. Month ends follow 4, 4, 5. Aggregates are median window totals. At 104 weeks read growth.csv by pair and kind. It compares weeks 1–52 with 53–104 and separates ordinary weeks from month ends. Sort by extra_ms within a kind. Method counts measure calls, stage counts measure intervals. Check weeks_seen before interpreting a difference. Partial coverage describes only observed work. The last two columns in load.jsonl for Unity memory are bytes for peak working set and private memory. Check playerPid and otherPlayer to distinguish concurrent games from one growing player.

Stage rows show heap changes and collections. chrome_stage_ms includes plan and afterPlan within month-end investment, keeping prepareInvestment separate. A missing component leaves a blank. Heap changes are not allocation totals. Same-label stages may have different boundaries. Compare the actual callers. Method rankings use mean inclusive totals scaled by elapsed weeks to 52 weeks. Never add overlapping times. Inspect call counts and missing probes. Instrumentation perturbs short calls, particularly browser clocks. Confirm wins with uninstrumented game logic, normal collection and matching save and replay evidence.
