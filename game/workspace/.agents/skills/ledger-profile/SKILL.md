---
name: ledger-profile
description: "Profile the speed, memory and work of game code in any runtime or harness, including private copies and historical JavaScript reference ticks. Find which simulation stage or function costs time, diagnose lag and allocation growth, and verify speed and world hashes separately. Use for slowness, UI freezes, whole player profiling, tick speed or performance tasks."
---

Start with the [performance reference](../../../docs/ledger/reference/performance.md) and [104-week Earth example](../../../docs/ledger/runs/Earth-104-20pct/README.md). Read saved evidence first.

Follow the [offline diagnosis and profiler selection guide](../../../docs/ledger/workflows/ledger-profile.md).

## When the player waits

For slow weeks, delayed clicks or stuttering screens, open the [complete USA example](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/player-experience-96ced879/USA-1836-full-profile.html#findings) and [whole player capture guide](../../../docs/ledger/runs/Method-profiling/README.md#whole-player-capture). Compare the step, report wait, screen mount and frame gap separately.

Use [unity-tick-trace](../unity-tick-trace/SKILL.md) for a new recording. Choose `tour` for the unpaused 12-week workload or `manual` for other screens. For existing data run `python -B Unity/MethodProfiler/player_report.py "$capture"` from the guarded game folder on a copy. Open `player.html` first, then search `report.html` for an exact simulation method. Manual captures show closed intervals in `player.html` when present.
