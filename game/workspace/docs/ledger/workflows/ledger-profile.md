# Diagnose a slowdown

Raymond owns playtesting. Run simulations (including balancing), full UI captures, comparison tests, performance tests, profiling and traces only in batches Raymond directly requests. Never launch them automatically, including for debugging, review or close-out. Default to static analysis and saved evidence. Label estimates clearly.

## Choose the clock that matches the complaint

- **A tab opens late or a frame freezes.** Use the [whole player workflow](unity-tick-trace.md#whole-player-workflow). Check the first matching mount, including early responses during simulation. Compare time waiting to start the read, the read itself, rendering work and the next frame end.
- **A week advances slowly.** Compare playback and step time in `player.html`. Use the automated `report.html` Hotspots search for the same week. A slow report can delay the next step even when the simulation is idle.
- **A simulation method is expensive.** Use the simulation-only workflow below to investigate call paths and workloads. Keep its week boundaries separate from campaign method blocks.

The [complete USA example](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/player-experience-96ced879/USA-1836-full-profile.html#findings) connects measured methods to eight findings. The [capture notes](../runs/Method-profiling/README.md#whole-player-capture) explain the difference between this annotated example and generated reports.

Use the private game checkout for commands. Read STATUS and follow ledger-coordination before compiling, linking or running the game. Only active profiling opens a timing window. During that window only other profiling and compilation wait. All other work, including play and standalone linking, can continue.

## Start offline

1. Open the [16-week Unity Deep report](../runs/Method-profiling/deep16.html). Check scenario, backend, week coverage and warnings. Compare ordinary weeks with month ends. Pick a stage that accounts for a large share of wall time or grows substantially over the campaign.
2. Sort methods by self time. Open a hotspot, inspect child calls and check Probe risk. Separate waiting on workers from CPU work. For each candidate, ask whether there are more calls, more items visited per call or more time per item. Compare the [allocation companion](../runs/Method-profiling/alloc16.html) only for leads. Its .NET byte counts include probes and nested calls.
3. Read the caller and consumer. Predict a measurable change before editing, such as fewer full loan scans with the same lookup requests. Check the prediction with counters or a lighter capture only when Raymond includes them in the batch. Preserve float reduction order, ties, mutable ownership and cache invalidation across stages.

## Select the tool

- **Simulation cost or growth** — follow [unity-tick-trace](../../../.agents/skills/unity-tick-trace/SKILL.md) and `Unity/MethodProfiler/README.md`. Start with Standard. Use Deep for paths, helper calls and allocation evidence. Use Clean to estimate overhead. Keep IL2CPP Release diagnosis separate from Master results.
- **Click or rendering latency** — measure input to visible response, simulation waits and frame presentation separately. Match camera, controls and resolution. Use the Unity Profiler for frame detail. A weekly step total cannot explain an individual click.
- **Build latency** — inspect Bee task durations for compilation, IL2CPP generation and GameAssembly linking before changing settings.
- **Speed claim** — use [runtime-benchmark](../../../.agents/skills/runtime-benchmark/SKILL.md) with fresh clean launches. Separately check matched outputs for any equivalence claim. State which checks were omitted.
- **Historical JavaScript reference** — use `tools/profile-tick.mjs` only to revisit that runtime. Record its revision and boundary. Browser snapshot and worker timings cannot substitute for a Unity player run.

## Handoff

Preserve hashes and warnings with the raw samples. Follow the [evidence checklist](../map/REFERENCES.md#evidence-handoff). Report the measured build separately from any later integrated revision.

- Change — identify the code path, workload and expected effect.
- Verification — give measured units, comparable samples, outputs checked and a reproducible reader invocation.
- Limits — name missing counters, unverified parity, configuration differences and competing explanations.
