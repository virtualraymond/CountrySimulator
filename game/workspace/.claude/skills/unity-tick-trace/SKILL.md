---
name: unity-tick-trace
description: Trace whole Unity player sessions, UI input, frame gaps and simulation stalls. Read saved evidence or run only the batch Raymond requests, including Standard and Deep method profiles, allocation samples, workload counters and weekly stage traces.
---

Raymond owns playtesting. Only Raymond initiates and batches performance tests, profiling, traces and runtime comparisons. Never launch them automatically, even for debugging, review or close-out. Default to static analysis and saved evidence. Label unmeasured effects as estimates.

Start with [profiling](../ledger-profile/SKILL.md), the [performance reference](../../../docs/ledger/reference/performance.md) and [worked Earth trial](../../../docs/ledger/runs/Earth-104-20pct/README.md).

Follow the [capture, allocation and trace interpretation workflow](../../../docs/ledger/workflows/unity-tick-trace.md). See [legacy stage traces](GUIDE.md) for the local reader.

## Whole player capture

For Raymond’s own sessions use [Play and Profile](../../../docs/ledger/runs/Play-and-profile/README.md). Its installed manual reader includes all observed methods from closed intervals. Keep free play separate from scheduled timing comparisons.

Read the [campaign instructions](../../../docs/ledger/workflows/unity-tick-trace.md#whole-player-workflow) and `Unity/MethodProfiler/PLAYER.md` in the private game folder. Use the [saved capture](../../../docs/ledger/runs/Method-profiling/README.md#whole-player-capture) before considering another launch.

For the scoped [Goods player diagnostic](../../../docs/ledger/runs/Goods-reuse/player/README.md), use `stage_goods.py` only on an authorized fresh Master preview. Run `summarize_goods.py` offline on a copied pilot or the full comparison. The driver checks UI geometry and timestamps, without measuring physical input or pixels.

1. After clearance, stage a fresh campaign preview with `python -B Unity/MethodProfiler/player_stage.py "$project"`. Build the Release player in the Stages slot using the guide.
2. Under a scheduled profiling hold, run `& Unity/MethodProfiler/player_launch.ps1 $project tour $capture -PlayerRoot $short`. Choose `manual` instead of `tour` for free play. Quit normally to flush the recording.
3. After exit release the hold. On a copy, run `python -B Unity/MethodProfiler/player_report.py "$capture"`. Inspect the player timeline and method totals separately. Include exact names, source locations and the timing scope in findings. Mark source-only explanations explicitly.
