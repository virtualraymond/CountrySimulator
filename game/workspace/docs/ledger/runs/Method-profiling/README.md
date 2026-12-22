# Method profiling verification

## Whole player capture

[Open the complete HTML example](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/player-experience-96ced879/USA-1836-full-profile.html#findings). Select a method name in Findings to open its exact profile. Overview compares weekly playback, Player timeline shows input and frame intervals, and Method explorer searches the simulation probes. The standalone example combines the two generated reports with written findings. The standard reader produces `player.html`, `summary.json` and, for automated runs, `report.html`. It does not generate the annotated example.

Follow the [whole player workflow](../../workflows/unity-tick-trace.md#whole-player-workflow) to collect or read another session. For an offline check, copy the [capture directory](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/player-experience-96ced879/) and run `python -B Unity/MethodProfiler/player_report.py "$capture"` from the isolated game folder with `$capture` pointing to that copy. In the automated report, search Hotspots for `ConstructionViews.Choice`. Probe 1046 recorded 31,270 calls across all weeks. The extra local function has a different probe ID. Rebuilding a fresh copy without HTML reproduced player.html, report.html and summary.json byte for byte.

Use the [trace workflow](../../workflows/unity-tick-trace.md) and the isolated `Unity/MethodProfiler/PLAYER.md` guide for gameplay. The camera, tabs, orders and interaction delays matter when the simulation advances quickly but the player still waits. The original simulation-only workflow below remains appropriate for settlement comparisons.

The [opportunity report](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/player-experience-96ced879/README.md), [timeline](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/player-experience-96ced879/player.html) and [method tables](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/player-experience-96ced879/report.html) cover one visible Windows IL2CPP Release run at 96ced879. The tool was under development when captured. The build used 4,169 Standard probes across 425 simulation files. Earth 1836, USA, seed 1, standard, Max, 3840 × 2160, network off. The tour issued 12 orders and reached day 84 without a pause. The final serialized hash 2944850cbe79a7f6 matches the earlier ordered tour. No economic rule changed.

The Standard method clock now includes order handling and UI reads between simulation steps in the automated player. Frame measurements begin before scene loading and include navigation and finalization. Use the application clock to measure a click through its first matching screen mount. For example, Market mounted at 58,698.554 ms after a request at 58,528.333 ms. An initial reader missed that early result and incorrectly used the next refresh. The corrected reader tests both paths. Exclude the final 6.243 seconds after the day 84 marker from gameplay.

## Reuse

[Codex profiling](../../../../.agents/skills/ledger-profile/SKILL.md) · [Claude profiling](../../../../.claude/skills/ledger-profile/SKILL.md) · [Codex timing](../../../../.agents/skills/unity-tick-trace/SKILL.md) · [Claude timing](../../../../.claude/skills/unity-tick-trace/SKILL.md)

- Change — Use the permanent campaign stage, launcher, capture and reader in Unity/MethodProfiler. Choose tour for repeatable gameplay or manual for other screens. Keep the legacy simulation-only method reports independent.
- Verification — Run python -B Unity/MethodProfiler/player_report.py on a copy of the [complete capture](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/player-experience-96ced879). The [actions](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/player-experience-96ced879/actions.csv) and [frames](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/player-experience-96ced879/frames.csv) give 170.221 ms for Market and 400.898 ms of main-thread decoding on frame 8303. All 17,713 frame records and 12 weekly blocks passed the reader. The test suite covers incomplete traces, rejected load and early navigation.
- Limits — One diagnostic run cannot establish a before/after result. The automated tour had no real input events. Manual mode has fixture coverage only. End-of-frame timing excludes physical display latency. Native engine internals and unvisited game paths require separate investigation.
- Maintenance — The [profiling workflow](../../workflows/ledger-profile.md) and [trace guidance](../../workflows/unity-tick-trace.md) distinguish method scope from frame scope. Both skill trees, command coverage and the profiler guide route readers to this example. The legacy weekly reader still consumes grouped blocks. Raw daily data stays in days.txt.

## Settlement field check

The optimization team used the profiler on its own candidate, based on `af649e801c0c75ae4484da2553206bafc54f9a94` with eleven changed simulation files. The [Unity Master report](deep16.html) and [companion .NET Release report](alloc16.html) cover Earth 1836, USA, standard difficulty, seed 1, network off and 16 weeks. Both use profiler `e6e3d4b2` and reader `7b9d81a8`. The reader was revised after this use to expose probe cost risks, missing allocation data and net heap changes.

The Unity capture recorded 348,486,093 method calls. All are accounted for in the call paths. NativeRoutes.Run had 50,693,966 direct child calls. Of its 31,624,692 calls to Cut, 31,622,113 fell in the first histogram bucket, up to 100 ns. Entry and exit overhead for frequent calls can inflate the caller’s recorded self time. The profiler does not subtract an assumed cost.

All recorded workload counts matched across the two captures. The .NET run has no final state hash and uses seven daily advances. It does not prove state parity with Unity. The reader suppresses its 112 daily stage blocks because they do not map one to one to the 16 weekly measurements. The Unity capture has 323 valid stage intervals. Unity did not provide per-method allocated bytes. Its stage heap readings are net changes, including collections. The .NET allocation samples include instrumentation and nested calls. Do not add them or transfer byte totals to Unity. Exclude both profiles from speed claims.

The optimization team maintains the [Unity inputs](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/Earth-104-20pct/v1/deep16), [.NET inputs](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/Earth-104-20pct/v1/alloc16) and [candidate patch](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/Earth-104-20pct/v1/overnight-v1.patch). Copy a capture to a new directory before running `python -B report.py COPY` to regenerate its report. Each HTML file also embeds its observations and settings.

## Verified four-week run

On `e6e3d4b20f336063e7b4aa2728fa013c5ffdb369` the [clean](verified/clean/states.csv), [Standard](verified/standard/states.csv) and [Deep](verified/deep/states.csv) weekly state hashes were identical. This .NET 8 Release check used Aurelith, first playable nation Yorsevholm, seed 1, standard difficulty and network off. Weeks 1–4 cover an ordinary week and the first month end. The check ran alongside builds. Exclude all four weeks from speed claims. No Unity overhead measurement is included.

- [Standard report](verified/standard/report.html) selected 3,942 methods, observed 1,927 and recorded 12,788,884 calls. See [JSON](verified/standard/report.json) and [CSV](verified/standard/hotspots.csv).
- [Deep report](verified/deep/report.html) selected 4,098 methods, observed 1,989 and recorded 13,520,039 calls across 13,851 distinct paths. Counts in raw methods, histogram buckets and paths matched. The [weekly table](verified/deep/weeks.csv) records zero lost path observations at the revised capacity of 65,536 paths per worker per week. Slow examples still retain only the 16 longest calls per worker per week. See [JSON](verified/deep/report.json) and [CSV](verified/deep/hotspots.csv).
- Both modes observed 57 of 60 metrics. The remaining three were absent on this input. Definitions and units are in [run.json](verified/deep/run.json). The [manifest](verified/deep/manifest.json) lists included and excluded methods.

## Initial run and exclusions

The first Aurelith correctness check used .NET 8 Release on base `0fd6a42338f827d830c67155c45a566ae9f90df2` with the profiler under development. The first playable nation was Yorsevholm. Seed 1, standard difficulty, no network and four weeks include the first month end. These captures test state and data collection only. Concurrent work and the .NET backend exclude every timing from gameplay benchmarks.

The four weekly hashes in [clean](initial/clean/states.csv), [Standard](initial/standard/states.csv) and [Deep](initial/deep/states.csv) matched. Both modes observed 57 of 60 workload metrics. No rows appeared for DueTimers, AppliedCards or AnnualPoliticalNations. Missing observations do not establish zero activity.

The first [Deep report](initial/deep/report.html) retained 13,520,039 calls in the method totals. The original 4,096-path limit dropped 3,066,052 path observations, including 1,873,354 during week four. Exclude this call tree from complete-path analysis. The [original runtime](initial/LedgerProfiling.cs.txt) preserves the capacity used here. The [Standard report](initial/standard/report.html) contains 12,788,900 calls. A method can count many times per tick.

Each capture stores its settings in run.json. The profile folders contain the manifest, raw tables, report.json and hotspots.csv. Durations in the raw tables use nanoseconds. Negative allocation and collection sentinels mean unavailable. Slow examples are capped per worker and week. The [reader](report.py) works with Python 3 and no game installation.

## Offline verification

Run from this directory. These commands regenerate the derived files from recorded data. Preserve raw inputs and avoid editing run.json.

```powershell
python -B report.py verified/standard
python -B report.py verified/deep
python -B report.py initial/standard
python -B report.py initial/deep
```

For a fresh simulation follow the isolated checkout's `Unity/MethodProfiler/README.md` parity instructions with four weeks and separate testing clearance. Compare state hashes before using results. The original working tree had local edits. Each run records a source fingerprint in addition to its base commit.

## Offline inputs

The following files are the frozen reader and source tables for both checks. Scripts do not launch a player.

- [initial/clean/manifest.json](initial/clean/manifest.json)
<!-- offline-input: initial/clean/manifest.json -->
- [initial/clean/run.json](initial/clean/run.json)
<!-- offline-input: initial/clean/run.json -->
- [initial/clean/states.csv](initial/clean/states.csv)
<!-- offline-input: initial/clean/states.csv -->
- [initial/deep/histogram.csv](initial/deep/histogram.csv)
<!-- offline-input: initial/deep/histogram.csv -->
- [initial/deep/manifest.json](initial/deep/manifest.json)
<!-- offline-input: initial/deep/manifest.json -->
- [initial/deep/methods.csv](initial/deep/methods.csv)
<!-- offline-input: initial/deep/methods.csv -->
- [initial/deep/metrics.csv](initial/deep/metrics.csv)
<!-- offline-input: initial/deep/metrics.csv -->
- [initial/deep/paths.csv](initial/deep/paths.csv)
<!-- offline-input: initial/deep/paths.csv -->
- [initial/deep/run.json](initial/deep/run.json)
<!-- offline-input: initial/deep/run.json -->
- [initial/deep/slow.csv](initial/deep/slow.csv)
<!-- offline-input: initial/deep/slow.csv -->
- [initial/deep/states.csv](initial/deep/states.csv)
<!-- offline-input: initial/deep/states.csv -->
- [initial/deep/weeks.csv](initial/deep/weeks.csv)
<!-- offline-input: initial/deep/weeks.csv -->
- [initial/LedgerProfiling.cs.txt](initial/LedgerProfiling.cs.txt)
<!-- offline-input: initial/LedgerProfiling.cs.txt -->
- [initial/standard/histogram.csv](initial/standard/histogram.csv)
<!-- offline-input: initial/standard/histogram.csv -->
- [initial/standard/manifest.json](initial/standard/manifest.json)
<!-- offline-input: initial/standard/manifest.json -->
- [initial/standard/methods.csv](initial/standard/methods.csv)
<!-- offline-input: initial/standard/methods.csv -->
- [initial/standard/metrics.csv](initial/standard/metrics.csv)
<!-- offline-input: initial/standard/metrics.csv -->
- [initial/standard/paths.csv](initial/standard/paths.csv)
<!-- offline-input: initial/standard/paths.csv -->
- [initial/standard/run.json](initial/standard/run.json)
<!-- offline-input: initial/standard/run.json -->
- [initial/standard/slow.csv](initial/standard/slow.csv)
<!-- offline-input: initial/standard/slow.csv -->
- [initial/standard/states.csv](initial/standard/states.csv)
<!-- offline-input: initial/standard/states.csv -->
- [initial/standard/weeks.csv](initial/standard/weeks.csv)
<!-- offline-input: initial/standard/weeks.csv -->
- [report.py](report.py)
<!-- offline-input: report.py -->
- [verified/clean/manifest.json](verified/clean/manifest.json)
<!-- offline-input: verified/clean/manifest.json -->
- [verified/clean/run.json](verified/clean/run.json)
<!-- offline-input: verified/clean/run.json -->
- [verified/clean/states.csv](verified/clean/states.csv)
<!-- offline-input: verified/clean/states.csv -->
- [verified/deep/histogram.csv](verified/deep/histogram.csv)
<!-- offline-input: verified/deep/histogram.csv -->
- [verified/deep/manifest.json](verified/deep/manifest.json)
<!-- offline-input: verified/deep/manifest.json -->
- [verified/deep/methods.csv](verified/deep/methods.csv)
<!-- offline-input: verified/deep/methods.csv -->
- [verified/deep/metrics.csv](verified/deep/metrics.csv)
<!-- offline-input: verified/deep/metrics.csv -->
- [verified/deep/paths.csv](verified/deep/paths.csv)
<!-- offline-input: verified/deep/paths.csv -->
- [verified/deep/run.json](verified/deep/run.json)
<!-- offline-input: verified/deep/run.json -->
- [verified/deep/slow.csv](verified/deep/slow.csv)
<!-- offline-input: verified/deep/slow.csv -->
- [verified/deep/states.csv](verified/deep/states.csv)
<!-- offline-input: verified/deep/states.csv -->
- [verified/deep/weeks.csv](verified/deep/weeks.csv)
<!-- offline-input: verified/deep/weeks.csv -->
- [verified/standard/histogram.csv](verified/standard/histogram.csv)
<!-- offline-input: verified/standard/histogram.csv -->
- [verified/standard/manifest.json](verified/standard/manifest.json)
<!-- offline-input: verified/standard/manifest.json -->
- [verified/standard/methods.csv](verified/standard/methods.csv)
<!-- offline-input: verified/standard/methods.csv -->
- [verified/standard/metrics.csv](verified/standard/metrics.csv)
<!-- offline-input: verified/standard/metrics.csv -->
- [verified/standard/paths.csv](verified/standard/paths.csv)
<!-- offline-input: verified/standard/paths.csv -->
- [verified/standard/run.json](verified/standard/run.json)
<!-- offline-input: verified/standard/run.json -->
- [verified/standard/slow.csv](verified/standard/slow.csv)
<!-- offline-input: verified/standard/slow.csv -->
- [verified/standard/states.csv](verified/standard/states.csv)
<!-- offline-input: verified/standard/states.csv -->
- [verified/standard/weeks.csv](verified/standard/weeks.csv)
<!-- offline-input: verified/standard/weeks.csv -->
