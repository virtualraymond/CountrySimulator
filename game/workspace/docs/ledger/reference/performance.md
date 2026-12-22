# Measuring simulation performance

Raymond owns playtesting. Only Raymond initiates and batches comparison and performance tests, benchmarks, traces, profiling and runtime comparisons. All measurement instructions below apply only within his explicitly requested batch. Never delegate or launch them automatically for debugging, review, submission or close-out. Reuse existing evidence and default to static analysis and labeled estimates.

[Goods report reuse](../runs/Goods-reuse/README.md) covers 40 Real Earth USA Windows IL2CPP Master launches and 53-week session checks. Median return and reopen times fell. First-open and tail benefits remain unproven, and the UI has yet to consume the early Max handoff.

[Legacy disease saves](../runs/Disease-removal/README.md) covers retired orders, population columns and clean reloads.

[Play and Profile](../runs/Play-and-profile/README.md) records Raymond’s own Windows campaign, with frame and input timings and searchable methods after normal exit.

[Food shortages and famine retirement](../runs/Famine-removal/README.md) tracks household outcomes, political participation and campaign migration across matched Earth openings.

[Coffee and household demand 07C](../runs/Simulation07C/README.md) compares hiring, stock and shortages when households choose substitutes by price.

[Industrial pollution 09A](../runs/Simulation09A/README.md) compares factory laws on Real Earth and checks health relief at equal output.

The [Aurelith freight and stock study](../runs/Simulation03-native/README.md) includes 104 weeks of native C# observations, two private purchase omissions and an offline check. The 81 slow opening positions took a median 0.031 ms per week inside trader sell posting on the diagnostic host.

For live stalls, open the [complete interactive report](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/player-experience-96ced879/USA-1836-full-profile.html#findings) or follow the [capture and method search instructions](../workflows/unity-tick-trace.md#whole-player-workflow) for the [whole player profiler](../runs/Method-profiling/README.md#whole-player-capture). Its [USA timeline and opportunities](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/player-experience-96ced879/README.md) separate simulation, navigation, frame, image decode and memory costs.

Use the [profiling skill](../../../.agents/skills/ledger-profile/SKILL.md) for first triage, [Unity traces](../../../.agents/skills/unity-tick-trace/SKILL.md) for attribution and [runtime comparisons](../../../.agents/skills/runtime-benchmark/SKILL.md) for measured results. Both assistants have the same readers. The scripts work offline on saved captures.

[Perf](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/README.md) owns optimization proposals, investigations and raw captures. The [104-week series](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/earth-usa-104) and [worker comparison](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/earth-usa-6-vs-16) also have six matching CSVs under [runs](../runs) for local evidence links. Exclude the 48-week capture from complete comparisons. Preserve cited snapshots when adding new runs. For a correction, verify provenance, update both copies together and compare SHA-256 before reusing the results.

For backend selection follow [Unity backends](../SETUP.md#unity-backends). Keep historical Mono results separate from IL2CPP comparisons.

The [private Earth 104-week trial](../runs/Earth-104-20pct/README.md) measured 30.85% less elapsed time for v6 against 7b649559 across six pairs (95% CI 29.39–32.28% less). Median times were 61.171 s and 89.1325 s respectively. These timings apply to candidate `12524770`. Git delivery was verified on master/v2 at `0a2c3ed5`. The integrated revision remains unbenchmarked and output parity remains unverified.

## UI responsiveness

[Startup and first-visit loading](../runs/Startup-loading/README.md) explains the long frames at map ready, session ready and first page visits. Map data loads on workers during the loading screen. Interface pictures now come from a [GPU-ready pack](../runs/Startup-loading/README.md#picture-pack) baked in the player build and all loaded before a campaign opens, so opening a page neither decodes nor reads them. In the 21 December trace decoding took 351 ms of the first Buildings mount. The gain from the pack is an estimate and has not been measured.

[Construction playback](../runs/Construction-playback/README.md) explains why eight projects triggered 3,074 placement checks per weekly refresh in the USA opening. It traces report waits, capacity checks and navigation, with separate evidence for calendar progress and input responsiveness.

The [queued USA frame check](../runs/Construction-playback/README.md#queued-usa-frame-check) compares Update gaps with six government orders and includes a separate manual session.

The [Census purchases study](../runs/Census-purchases/README.md) measured 165,824 additional allocated bytes per full Population query on .NET 8. The eight paired batches could not establish a timing effect. Unity rendering and weekly simulation were outside the measurement.

The [UI latency diagnostics](../runs/UI-latency/README.md) separate click feedback, report preparation and rendering. Use these instrumented traces for diagnosis. For final timings, compare matched runs of clean players with the same confirmed backend, build configuration, resolution and campaign state. Measure paused and live play separately.

[Weeks 9 and 10](../runs/Construction-playback/README.md#why-weeks-9-and-10-stalled) stalled during famine alert preparation even on the main map with no orders. The full weekly profile separates those stalls from Construction refreshes and a Buildings frame hitch.

**Reports no longer copy the world.** Construction, building plans and the budget copied the whole campaign on every read to hold a planning index and to protect worlds without rail columns. `NativeInvestment.Inspection` now reads a ready world in place while the session worker lock is held. On exit it removes its index and restores the market paths it found. Worlds without rail columns still get a private copy. A new report that writes to the world must take its own copy.

Console .NET checks used Real Earth, USA and seed 1 for two weeks, with eight reports opened each week. World copies fell from 4 to 0. Allocation for those reports fell from 1,093 to 339 MB in the first week and from 1,182 to 368 MB in the second. World hashes matched with and without reports. Player speed, pauses and memory growth over longer play are unmeasured.

**Menus open on the last finished figures.** `Player/ReportStore.cs` keeps the last completed report for each exact request, at most 4 per screen type and 16 in total. A click during a step or another read shows that copy without waiting for the worker. If its day or order version has passed, the feedback line shows its date, playback yields at the next day boundary and the normal visible-report refresh replaces it. `CampaignSession.Issue` refuses orders from such a report. `IssueChecked` is only for orders that recheck the world or do not come from the visible report. While the game is paused, `PrepareReport` reads Market, Buildings, Population, Budget and Trade once per day so first visits have figures. It never reads while time runs, in tutorials or in scripted checks. Add a screen to `CampaignDesk.StoredReports` only if mounting it reads nothing live. The planner, building projects and events stay out because they are quotes or decisions.

A click still waits when the exact request has no stored copy, such as a good not opened yet or one dropped by the limits, and always for the planner, projects and events. An older copy is drawn twice, once at once and once on refresh. The saving is an estimate, up to the earlier 917 ms wait for Buildings. Player speed, the memory held and the cost of the second draw are unmeasured. Console checks on Real Earth, USA cover current and older copies, no copy, rapid clicks, same-day orders, week end, session replacement and an identical save with and without these reads. Back uses the same path but the harness does not exercise it.

**Reading a report during a running step.** With no stored copy, most reports waited for the whole step, and an obsolete report kept running while an order waited. Reports in `CampaignDesk.EarlyReports` are now read on the session worker between settlement stages on the first day of a playback batch. A superseded or outdated read stops between readers, so queued orders run sooner. An early read lengthens the running step. Diplomacy stays off the list because it took about 2.6 seconds after a settled week. Keep Construction, building plans and the full budget off it too, since `NativeInvestment.Inspection` edits the published world in place. Final days, later batch days and long stages can still make a tab without a stored copy wait.

Console .NET checks used Real Earth, USA. Early reports and saves matched normal ones over four weeks. Tab switching, session replacement, order cancellation, a week boundary and a burst of 12 orders passed. Run `node Unity/NativeSessionChecks/panels.mjs CONTENT early earth1836 usa 4` before adding a report, append `costs` with one week to see its cost, and run `node Unity/NativeSessionChecks/queue.mjs CONTENT` after changing the desk queue. The speed gain in the player is unmeasured.

## Method profiling

The method profiler reached master at `6f2cef84` and the settlement report fixes at `ce87e3e4`. It uses separate Standard and Deep IL2CPP builds. Follow `Unity/MethodProfiler/README.md` in the private checkout for build isolation, workload definitions, CSV and JSON exports and the interactive offline report. Compare matched hashes, report overhead without a threshold and use clean builds for speed claims. See the [method profiler checks and saved inputs](../runs/Method-profiling/README.md), [Standard report](../runs/Method-profiling/verified/standard/report.html) and [Deep report](../runs/Method-profiling/verified/deep/report.html).

Start with the [worked 104-week analysis](../runs/Earth-104-20pct/README.md#reuse). For an offline example copy the entire [four-week Deep folder](../runs/Method-profiling/verified/deep/run.json) to a writable directory. Set `$run` to the copy. From the private game folder use Python 3.12+.

    python -B Unity/MethodProfiler/report.py "$run"

Open report.html. Check the run metadata and coverage before sorting by self time. The four-week sample verifies .NET collection only. For new Unity evidence, follow the [staging and trace workflow](../../../.agents/skills/unity-tick-trace/SKILL.md). Standard identifies costly methods. Deep adds paths, allocation samples where supported and short helpers. Use a matched Clean player for overhead. Use [paired clean trials](../../../.agents/skills/runtime-benchmark/SKILL.md) to measure gameplay speed.

The profiler update at `0a2c3ed5` counts GovernmentResults from both successful direct refreshes and packet rows. The [archived counters](../runs/Earth-104-20pct/README.md#where-the-work-changed) predate this change. Compare metric definitions before interpreting differences. Inspect probe risk for frequent small calls and avoid adding overlapping worker time or nested allocation samples. Stage heap deltas include reclamation.

The settlement team used the [Unity Deep report](../runs/Method-profiling/deep16.html) and [.NET allocation report](../runs/Method-profiling/alloc16.html) for diagnosis. These captures do not establish clean player speed.

## Freight and trade

Use the [temporary trade and freight toggle](../runs/Trade-toggle/README.md) to compare free play with and without trade and freight calculations. Method probes are absent. Once imports stop, later economic workloads diverge.

[Why settlement slowed as trade grew](../runs/Settlement-columns/README.md) traces the week 8 peak to taxed shipments. Dispatch and merchant sales now reuse account columns with identical weekly saves. The gain in game speed is unmeasured.

The trade rules of 21 December, since replaced by [flat-fee freight](trade.md#results-on-real-earth), took 63.3 and 62.9 seconds for two years on Real Earth in clean IL2CPP Master players, against 93.6 to 96.0 seconds in three launches of the rules before and 111.8 in a fourth. The gain comes mostly from fewer trade routes and nothing stuck. The timed build predates the final accounting fixes. [Race logs and weekly rows](../runs/trade-model/README.md)

A profile of the first weeks showed a gain for a version that later proved 18% slower over two years. Early weeks alone cannot establish late-game gains.

**Method probes exaggerate freight planning about twentyfold.** In the [same Release player with the same orders](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/construction-28e4d371/attribution/README.md), `p.Book` took a median 41 ms a week with stage timers and 1,113 ms with method probes. One launch each. Route search read 4.6 times higher and book settlement 4.3 times. Check stage timers or an unprobed replay before ranking methods that are called millions of times.

The [import auction](../runs/trade-model/README.md#auction-speed) now asks a market again only when a supplier that matters to it changes price. Planning results are identical. Planning all goods fell from 4.8–6.7 ms to 3.1–3.3 ms in week 26 and from 4.1 to 3.3 ms in week 13 on .NET. No player timing was taken, so no whole-game gain is claimed.

The [weekly route search study](../runs/Route-search/README.md) replays one route step on frozen worlds and matched every result across a speed change delivered at `dcde25c6`. In six pairs of 20-week USA players, weeks 1 to 5 took 10 to 13% less time, but weeks 17 to 20 showed no clear gain (+2.1%, 95% −6.0 to +11.0).

[Settlement measurements of 20 December 2026](performance-history.md#freight-and-trade) apply to earlier rules.

## Six versus sixteen workers on Real Earth, 20 December 2026

Keep sixteen workers for freight and investment forecasts. Median elapsed time fell 2.68% over three pairs with overlapping ranges. Separate correctness checks ended at week 13. [Conditions and limits](performance-history.md#six-versus-sixteen-workers-on-real-earth-20-december-2026)

[three alternating pairs](../runs/Earth-USA-6-vs-16-runs.csv) / [Weekly milliseconds](../runs/Earth-USA-6-vs-16-weeks.csv) / [Correctness checkpoints](../runs/Earth-USA-6-vs-16-checkpoints.csv)

## Simulation 01 on Real Earth, 20 December 2026

The median fell 5.94% across three launches per build. The runs were grouped by build. [Setup and limitations](performance-history.md#simulation-01-on-real-earth-20-december-2026)

[six-run comparison](../runs/USA-104-comparison.csv) / [without Simulation 01, private 898cf45d](../runs/USA-Real-Earth-104-weeks-898cf45d.csv) / [with Simulation 01, master 7b649559](../runs/USA-Real-Earth-104-weeks-7b649559.csv) / [48-week sample](../runs/USA-Real-Earth-48-weeks-7b649559.csv)

## Two-year Earth comparison, 20 December 2026

The Unity and Chrome timers ended at different points. Single browser observations cannot establish a stable margin. [Historical timings and exclusions](performance-history.md#two-year-earth-comparison-20-december-2026)

## What the Earth campaign showed

The faster timed revision failed opening save comparison. Keep timing and correctness evidence separate. [Eight-week results and follow-up](performance-history.md#what-the-earth-campaign-showed)

## How to identify expensive work

| Observation | Possible check in a requested batch | Useful response if confirmed |
|---|---|---|
| Time grows with entity count | Count visited rows, distinct keys, touched cells and bytes copied at two world sizes. Check inner loops for repeated scans. | Index the smaller active set. Preserve tie order and measure index construction and maintenance. |
| The same formulas have different costs | Compare calls, time per call, temporary allocations and conversions at equivalent boundaries. | Resolve stable identifiers once. Bind typed columns and reuse buffers where lifetime and aliasing allow. Keep serialization at input and output boundaries. |
| A method gets cheaper while its caller stays flat | Time preparation, the call, downstream writes and the whole stage. | Look for moved work, overlapping timers or skipped calls before claiming a gain. |
| One outlier dominates a method | Compare collection counts, retained heap and allocation rate across launches. | Investigate the allocator separately from the code interrupted by collection. A bounded GC-paused diagnostic can help explain a pause. Exclude it from release timings. |
| A weekly checkpoint becomes expensive | Split simulation, cloning, snapshot construction, encoding and disk I/O. Track retained rows and orphaned columns. | Reuse retired storage only after readers release it. Preserve rollback, end-of-day saves, late commands and immutable published state. |
| Independent work appears parallelizable | Measure wall time including scheduling, contention, synchronization and deterministic merge. | Partition independent regions or goods. Keep ordered reductions and ledger writes stable. Never let a worker mutate the UI's live snapshot. |

### Three examples from the same four January weeks

[Route search, book settlement and sales recording](performance-history.md#three-examples-from-the-same-four-january-weeks) illustrate why fewer calls alone cannot establish a speedup.

## Applying the lesson elsewhere

Estimate total cost from invocation frequency × visits per invocation × cost per visit, then include setup, waiting and cleanup. A monthly scan can dominate a single frame while a smaller weekly pass dominates the year. Prioritize the measure that matches the complaint. Verify scope and units before multiplying.

For a reusable cache identify the owner, key, mutable inputs, invalidation event and memory limit. Test cold and warm states, mutation mid-tick, restored saves and the next period. A cache of a mutable result needs explicit ownership. A fast lookup cannot rescue a loop that asks the wrong question millions of times.

For requested measurements keep one uninstrumented control and one diagnostic copy. Report the build, window, call counts, missing counterparts, dispersion, and any deferred correctness checks. Never infer whole-game speed from an isolated lookup benchmark or add overlapping method savings.

## Migration travel parallelism on Earth

Keep six travel blocks. The [experiment](../runs/Migration-parallelism/README.md) reused the matrix on 23 of 24 checks. One instrumented launch per side cannot establish a speedup. Exclude the partial sixteen-block reload. [Measurements and exclusions](performance-history.md#migration-travel-parallelism-on-earth)

## Domestic migration scoring on Earth

Keep scoring serial. The entire loop accounted for 0.081% of one accepted diagnostic. Revisit sixteen workers or GPU dispatch if workload grows or repeated controls can resolve differences below 84 ms. [Build, exclusions and counter definitions](performance-history.md#domestic-migration-scoring-on-earth)

[104 weekly samples](../runs/Migration-fef1e825.csv) / [summary](../runs/Migration-fef1e825.json) / [earlier sixteen-worker controls](../runs/Earth-USA-6-vs-16-runs.csv)

## Documentation checks

Use the [UI counterpart review](../runs/UI-counterpart-review/README.md) for evidence categories, coordinator approval and offline hook checks.

Use the [Documentation audit](../runs/Documentation-audit/README.md) to check reachability from both instruction trees.

[Codex Unity integration handoff and discovery check](../runs/Unity-integrator/README.md)

[Day-one Earth balance](../runs/Seed-balance/README.md) records opening market coverage, limits, timings and a portable check.

[Git delivery and rollback verification](../runs/Git-delivery/README.md) covers worktree isolation and merge reversal.
