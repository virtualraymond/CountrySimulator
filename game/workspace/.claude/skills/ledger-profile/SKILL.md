---
name: ledger-profile
description: "Profile the speed, memory and work of game code in any runtime or harness, including private copies and historical JavaScript reference ticks. Find which simulation stage or function costs time, diagnose lag and allocation growth, and verify speed and world hashes separately. Read saved evidence for slowness and UI freezes. Run only the batch Raymond requests."
---

Raymond owns playtesting. Only Raymond initiates and batches performance tests, profiling, traces and runtime comparisons. Never launch them automatically, even for debugging, review or close-out. Default to static analysis and saved evidence. Label unmeasured effects as estimates.

Start with the [performance reference](../../../docs/ledger/reference/performance.md) and [104-week Earth example](../../../docs/ledger/runs/Earth-104-20pct/README.md). Read saved evidence first.

Follow the [offline diagnosis and profiler selection guide](../../../docs/ledger/workflows/ledger-profile.md).

## When the player waits

For Raymond’s own sessions use [Play and Profile](../../../docs/ledger/runs/Play-and-profile/README.md). Its installed manual reader includes all observed methods from closed intervals. Keep free play separate from scheduled timing comparisons.

For slow weeks, delayed clicks or stuttering screens, open the [complete USA example](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/player-experience-96ced879/USA-1836-full-profile.html#findings) and [whole player capture guide](../../../docs/ledger/runs/Method-profiling/README.md#whole-player-capture). Compare the step, report wait, screen mount and frame gap separately.

For a recording Raymond requests, use [unity-tick-trace](../unity-tick-trace/SKILL.md). Choose `tour` for the unpaused 12-week workload or `manual` for other screens. For existing data run `python -B Unity/MethodProfiler/player_report.py "$capture"` from the private game folder on a copy. Open `player.html` first, then search `report.html` for an exact simulation method. Manual captures show closed intervals in `player.html` when present.
