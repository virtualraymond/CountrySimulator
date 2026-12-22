# Construction playback on Earth 1836

Private diagnostic at 28e4d3718408d5927aa8fb683640f0496d842c55. Windows IL2CPP Release, D3D11, 3840 × 2160, USA standard seed 1, network off, Max. Historical table hash d14ca052725b7b70 matched the installed manifest. Release staging rejected the old simulation fingerprint, so these runs used campaign-preview with unchanged historical input. They do not certify opening balance or release performance.

## Six orders before playback

The normal build action chose Alabama for two construction sectors, timber, tools and grain and Maryland and the District for iron. All six orders entered the queue and became sites on the first settlement. The open report showed eight projects including the original two. The diagnostic player timed each automatic step start to the next eligible start, including report refresh. No Deep probes were present in the paired runs.

| Week | Construction open (s) | Desk (s) | Construction report wait (s) |
| --- | ---: | ---: | ---: |
| 1 | 2.207 | 1.368 | 0.558 |
| 2 | 1.701 | 0.634 | 1.080 |
| 3 | 1.223 | 0.940 | 0.648 |
| 4 | 2.019 | 1.265 | 0.870 |
| 5 | 1.944 | 0.782 | 0.750 |
| Total | 9.094 | 4.989 | 3.905 |

One hidden launch per condition. The open run spent 3.905 s waiting on report reads. That accounts for most of the observed 4.105 s difference. The asynchronous report holds the busy flag in CampaignDesk.ReadReport. Update checks for stale reports before starting another step. A clock delay can occur while frames continue.

## Deep attribution

[Interactive method profile](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/construction-28e4d371/deep/report.html) covers the five weekly report reads only. The player used the MethodProfiler Weaver in Deep mode on simulation sources with BeginWeek and EndWeek around each report task. UI mounting and settlement are outside these scopes. The five reads consumed 7.85 s with instrumentation. ConstructionViews.Choice used 5.12 s inclusive across 15,370 calls. NativeConstruction.PrivateLevels filtered sites 20,645 times across report paths (2.90 s inclusive). NativeInvestment.ReportFork used 2.12 s across five calls. Inclusive times overlap. Slow-call samples overflowed, paths had zero drops, and allocation counts were unavailable. Use aggregate method totals. Both controls and Deep ended at day 35 with serialized state hash b881a98f63917dc4.

## Visible unpaused run

The live player opened National Queue and set Max. It submitted two rounds of the same six orders, at least 350 ms apart, through DirectBuild. No pause was requested. The clock remained on day zero for 4.738 s before the first step while orders and reports shared the busy gate. The report showed 12 pending orders, then four waiting after week one and two after week five. The first seven days plus report took 7.011 s from Run. Subsequent Construction intervals before switching panels were 1.446, 1.255, 2.197 and 1.507 s.

Each navigation request went through Open immediately after an automatic step began. Buildings mounted after 362 ms, Trade after 477 ms and Construction on return after 705 ms. Market used the early path in TryShowEarlyReport. The first recorded event on Market was already on that panel after 227 ms, an upper bound on the panel switch. These intervals include any worker wait and exclude final screen presentation.

Day 56 to 63 took 6.105 s on Trade, including 6.057 s from Step request to AcceptStep returning. Day 63 to 70 took 6.555 s including navigation to Market. The day 64 to 70 step alone took 6.258 s. The two weekly report reads took 12 and 21 ms respectively. Neither tab can be blamed for the simulation delays without same-week controls. No 10 s week in 15 weeks. The longest Update gap was 76.6 ms, with gaps logged at 50 ms or more. A short hitch is possible. No multi-second frame stall appeared. This measures Update cadence, not GPU presentation. The exact slow settlement methods were outside the Deep report scope.

Only live/player.log represents the measured visible tour. Exclude demo/ from timings because the demonstration launched under disk load. The measured run waited for five quiet samples, then recorded 45 load samples without another player, compiler or external Node CPU activity. All four measured launches exited successfully. Run python check.py in the capture directory to recompute periods, navigation markers and frame gaps. A fresh build requires the historical local inputs described in the [capture instructions](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/construction-28e4d371/README.md).

## Why weeks 9 and 10 stalled

**The same two stalls occurred on the main map without any player orders.** A weekly famine alert synchronously built a national set of relief options before the player could advance. Construction refreshes added a separate recurring wait. Opening Buildings produced a third, shorter hitch on this tour.

The [raw traces and reproduction steps](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/construction-28e4d371/attribution/README.md) cover 12 weeks per visible launch at 0993de76, with the same Unity sources as 28e4d371, seed, historical input, resolution, backend and Max speed as above. Four lighter runs used daily stage tracing. Times are seconds. Elapsed starts at Run, including initial order processing. Weeks start at the first step for that week. Report wait sums read to return, including attempted refreshes superseded by new orders. Do not add overlapping measurements.

| Visible run | Elapsed | Step to acceptance, summed | Report wait | Week 9 | Week 10 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Map, no orders | 20.71 | 20.56 | 0 | 5.86 | 5.82 |
| Map, 12 orders | 25.10 | 21.97 | 0 | 6.02 | 6.66 |
| Construction, 12 orders | 35.33 | 21.91 | 9.53 | 7.19 | 6.33 |
| Tab tour, 12 orders | 34.60 | 22.03 | 7.51 | 6.54 | 5.71 |

The desk submitted the orders together and the two panel runs spaced requests by at least 350 ms. All were issued on day zero without pausing. Desk order handling took 2.95 s. The 1.41 s difference in summed step time between the two desk launches cannot establish a general order cost from one pair. All three ordered runs and the separate Standard profiler run issued the same building and state sequence and finished with serialized hash 2944850cbe79a7f6. The no-order hash was 8bfe0acc83526bb0.

### Where the time went

In the light desk run with orders, publication took 5.294 and 5.942 s versus 0.042–0.125 s in the other ten weeks. Without orders, publication still took 5.184 and 5.137 s. In the tour, the managed heap increased by 1,525 and 1,958 decimal MB during these two publication intervals. This is net heap change across collections, not allocated bytes or proof of a leak.

The [Standard method report](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/construction-28e4d371/attribution/orders-standard/report.html) covers all 84 days at the desk with orders. Probes increased elapsed time. Use the method data to explain the path and the lighter runs for gameplay timing. Inclusive measurements nest.

| Standard profiler evidence | Week 9 | Week 10 |
| --- | ---: | ---: |
| Publication | 6.343 s | 6.379 s |
| PopulationTriage.Read inside AlertViews.Present | 6.245 s | 6.276 s |
| TradeRows.Export inside triage | 2.720 s | 2.891 s |
| Full route objects created | 74,689 | 77,991 |
| PopulationTriage.State across 53 states | 3.521 s | 3.381 s |
| Calls to BuildingViews.Room across the week | 1,007 | 954 |

1. CampaignSession.Publish calls AlertViews.Present after settlement even with no panel. In AlertViews.Present.cs an owned state with famState set triggers PopulationTriage.Read once. The profiler recorded that call only in weeks 9 and 10. The alert is triggered by the simulation state independently of any menu.
2. PopulationTriage.cs requests NativeWorld.RouteView without filters. NativeRoutesBook.cs exports every route to JSON objects with paths, modes, trade details and other fields. The outgoing and incoming searches then filter for just the staple good and state. They repeatedly traverse the materialized array.
3. Triage also evaluates relief options. It caches a plan by building type but rechecks placement for each affected state. Build ran 18 and 17 times. BuildingViews.Room took 1.522 and 1.495 s inclusive across the weeks respectively. NativeConstruction.LimitRoom can scan buildings and sites when placement and planning indexes are absent. A targeted optimization would filter the staple routes before conversion, group by endpoint once and reuse eligible placement results within the same read. Preserve route order, state preference, ranking, capacity and all relief actions. No optimization or rule change was tested here.

### A separate frame hitch

On the lighter tab tour, Buildings was requested at 21,558.509 ms, returned its data at 21,873.197 ms and finished mounting at 22,790.135 ms. The 916.938 ms mounting interval coincided with a 930.8 ms gap between Update calls. That gap was absent in the earlier 15-week tour. During the multi-second publication waits the map kept updating. Neither measure establishes physical screen presentation. No lighter run recorded a ten-second week.

Exclude the separate tour-standard attempt. It stopped on day 36 in EarthImages.Decode during Buildings navigation. The complete orders-standard recovery stayed on the desk. Duplicate order log markers in the Standard build were checked as pairs against the 12 accepted orders and matching final hash. The new offline reader rejects partial logs. The [profiling workflow](../../workflows/ledger-profile.md) and paired skills remain applicable. The capture guide documents the required workload injection order, daily trace grouping and launch isolation.

## Reuse

See [Codex profiling](../../../../.agents/skills/ledger-profile/SKILL.md) and [Claude profiling](../../../../.claude/skills/ledger-profile/SKILL.md).

- Change — The [capture folder](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/construction-28e4d371) preserves the player probes, launch scripts, logs, load samples, assembly hashes and Deep output.
- Verification — Subtract adjacent QP start values in open/player.log and closed/player.log. The first and last timestamps give 9093.663 and 4988.978 ms. Check deep/methods.csv against manifest.json and the week-zero totals in hotspots.csv.
- Limits — These are individual diagnostic runs. The players invoke the same handlers as the controls programmatically. They do not test pointer input, saved campaigns or other countries. Exclude rejected attempts and keep traced and untraced timings separate.
- Maintenance — The [performance index](../../reference/performance.md#ui-responsiveness) distinguishes live report waits from settlement. The existing paired profiling skills link to it. The stock Earth driver does not exercise report refresh, so the local capture adapts its measurement boundaries without changing game or shared profiler sources.
