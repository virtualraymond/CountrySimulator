# Weekly route search on frozen worlds

The supplier search in `Native/NativeRoutes.cs` spent most of its step on bookkeeping around the search. This study replays only that step on one frozen world, so two builds can be compared without advancing the calendar.

## What cost time

- The capture that prompted this reported 166 to 416 ms a week. Most of that was probe cost on short, frequent calls. Light timers on .NET 8 gave roughly 26 to 61 ms.
- An ordinary week screens about 8 million supplier candidates and prices 15,000 to 24,000 offers. The search itself took about 7 to 12 ms. Supplier lists, publication, notices, dropping old routes and a scan of all buildings for ports took most of the rest.
- The first search covers all four quarters of the map. The profiled campaign priced 399,471 offers and opened 79,115 routes that week. It also allocates the path tables.

## Ideas rejected

- **A price cache.** About 95% of a week's quotes have a distinct origin, destination and freight weight. It would save almost nothing and need clearing after every price, tariff, exchange rate, railway or port change.
- **Suppliers sorted by freight cost.** This removed only about 17% of the candidates visited.

## Run the replay

`Program.cs` rebuilds inventory, searches routes and prepares freight for each round. `move` changes prices, service prices, exchange rates, tariffs, railways, port methods and flows between rounds. `first` also clears every route and table, forcing the campaign's first search. `still` changes nothing. Each line ends with a hash of every route field, path, planner value and notice. Add `nohash` when timing.

The opening world has equal prices everywhere before its first market, so its first `move` round finds no routes. Use `first` to test week one.

    dotnet build Replay.csproj -c Release -p:SimRoot=GAME/Unity/Assets/Simulation -p:OutBase=OUTPUT
    dotnet OUTPUT/bin/net8.0/Replay.dll CONTENT new 13 move
    dotnet OUTPUT/bin/net8.0/Replay.dll CONTENT SAVE.lonsave 9 move nohash

`CONTENT` is a prepared simulation content folder with `catalog.json` and Real Earth. Set `DOTNET_TieredCompilation=0`. Set `DOTNET_PROCESSOR_COUNT` to vary the workers. Building and running need clearance in STATUS.

A replay must attach a `ReportEvent.Buffer` to the notices, as the weekly step does. Without one notices are written as JSON and appear to be the main cost.

## What changed

Delivered to master at `dcde25c6` (candidate `aa8050a1`). Search workers create and update their own routes. Supplier lists fill in parallel. Names for keys and notices are read once per game, and ports come from the transport index. No trade rule, price formula or tie order changed.

## Same results

Hashes matched the previous code (`6f78bf64`) in every replay: 13 ordinary rounds from the opening, nine each from saves at weeks 65 and 91, and three forced full searches from the opening and from week 91. The week 91 rounds also matched with 2 and 6 processors, and both full searches with 2. A full search opened about 63,000 routes from the opening and left about 93,000 at week 91. `NativeRouteChecks`, `NativePathChecks`, `RouteCostChecks`, `RouteUnitChecks` and `NativeRelayChecks` passed. `NativeFreightChecks` failed with the same assertion before and after.

A later test advanced Real Earth as USA, seed 1, by 20 weeks with `f2cdb949` and `dcde25c6`, which differ only by this change. All 20 weekly world hashes matched, as did all 9,830 saved values at week 20, including money, freight and routes. They also matched with the new code limited to 4 and 2 processors. [Weekly hashes](weekly-hashes.csv) come from the `state` mode of `Unity/TradeModelChecks`, with the nation set to USA and a hash printed each week in a private copy. Both versions used the content packaged at `dcde25c6`.

## Player timings

Raymond chose to keep the change on 22 December 2026, knowing the later weeks are unclear.

**The early gain faded, and weeks 17 to 20 are unclear.** Six fresh pairs of clean Windows IL2CPP Master players ran 20 weeks of Real Earth as USA, seed 1, fullscreen 3840 × 2160, with network, autosave and orders off, on 22 December 2026. The order was CB BC BC CB CB BC, with C the version after the change. The builds of `f2cdb949` and `dcde25c6` differ only in the three route files and share one content set. All 12 runs ended with world hash `9714475874521890`. No attempt was rejected and no pair was added after seeing results.

| Weeks | Before, ms a week | After | Paired change (95% interval) | Faster in |
|---|---|---|---|---|
| 1 | 807 | 698 | −12.5% (−22.1 to −1.8) | 5 of 6 |
| 2 to 5 | 659 | 586 | −10.1% (−18.3 to −1.1) | 6 of 6 |
| 6 to 16 | 568 | 537 | −6.6% (−18.3 to +6.9) | 4 of 6 |
| 17 to 20 | 612 | 639 | +2.1% (−6.0 to +11.0) | 2 of 6 |
| All 20 | 606 | 563 | −6.0% (−15.1 to +4.2) | 4 of 6 |

[Weekly samples](player-weeks.csv) hold the whole week, of which the route step is a small part. The four groups were chosen in advance and are not adjusted for multiple comparisons. A difference this large in week 1 exceeds what the frozen replays measured for the route step, so garbage collection timing or noise may contribute. The players started from the packaged opening `05fb044297f1738b`, made without the separately verified release seed.

### Repeat the player comparison

1. Export both revisions and stage the older one with `Unity/MethodProfiler/stage.py --mode clean --configuration Master`. Its driver records weekly times and the final world hash in `run.json`. A plain export has no Git history, so supply the revision to `checkout_info`.
2. Content generated directly under `Assets/StreamingAssets` stops with `Stale Earth simulation` unless a verified seed is supplied. These builds generated the packaged opening in another folder with `--native-only` and moved it into the stage.
3. Build the older player, copy its whole project, replace only the changed files and build again. This keeps content identical and reuses the import cache. Each build took about eight minutes.
4. Follow the load checks and order in the [paired protocol](../../workflows/runtime-benchmark.md#plan-a-fresh-comparison) with `CHECK_WEEKS=20`. Each launch took about 40 seconds. The Perf trial runner pins 104 weeks and an older baseline, so a private adaptation was used and not kept.

## Frozen-world timings

Medians for the route step on .NET 8, in milliseconds, from [times.csv](times.csv). The machine was running other test suites. Six pairs were planned. Collection stopped early when Raymond asked to close out, leaving three complete pairs for the forced first search and two for each other world.

| Rounds | Before | After | Pairs with less time |
|---|---|---|---|
| Forced first search, cold start | 147.7 | 155.8 | 0 of 3 |
| Ordinary rounds from the opening | 24.5 | 32.1 | 1 of 2 |
| Ordinary rounds from week 65 | 32.8 | 22.2 | 2 of 2 |
| Ordinary rounds from week 91 | 56.6 | 20.0 | 2 of 2 |

Late weeks took less time in every pair, but two pairs under changing load cannot establish the size of the gain. The first and early weeks are inconclusive. Allocation fell in every pair, by about 13% in a full search and 2 to 5% in ordinary rounds. Stage timers at week 91 showed publication falling from about 8 to 0.1 ms and the port scan from 2.5 to 0.9 ms, while the search rose from about 8 to 12 ms because workers now create the routes.

## Reuse

[Codex benchmark](../../../../.agents/skills/runtime-benchmark/SKILL.md) and [Claude benchmark](../../../../.claude/skills/runtime-benchmark/SKILL.md) link the performance reference that indexes this report.

- Change — Use [Program.cs](Program.cs) and [Replay.csproj](Replay.csproj) to compare two versions of the route search on one world without game time. [collect.py](collect.py) turns logs named `t-WORLD-NN-BUILD.txt` into a table, and [summary.py](summary.py) reports medians per pair.
- Verification — Run `python -B summary.py times.csv` from this folder. It prints the frozen-world medians and rejects a file with an incomplete pair. Run [player_summary.py](player_summary.py) with `python -B player_summary.py player-weeks.csv` for the player table. It rejects missing weeks.
- Limits — No player timing or hash comparison beyond 20 weeks. Random price changes stand in for real weeks. Saves came from the older trade rules. The delivered merge itself was not replayed, though its three route files are identical to the replayed code.
- Maintenance — Added this report to the [performance reference](../../reference/performance.md#freight-and-trade). The [trade design](../../reference/trade.md) needed no change because no rule or file role changed.

<!-- offline-input: summary.py -->
<!-- offline-input: times.csv -->
<!-- offline-input: weekly-hashes.csv -->
<!-- offline-input: player_summary.py -->
<!-- offline-input: player-weeks.csv -->
