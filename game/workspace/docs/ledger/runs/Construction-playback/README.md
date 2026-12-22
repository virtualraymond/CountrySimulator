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

## Reuse

See [Codex profiling](../../../../.agents/skills/ledger-profile/SKILL.md) and [Claude profiling](../../../../.claude/skills/ledger-profile/SKILL.md).

- Change — The [capture folder](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/construction-28e4d371) preserves the player probes, launch scripts, logs, load samples, assembly hashes and Deep output.
- Verification — Subtract adjacent QP start values in open/player.log and closed/player.log. The first and last timestamps give 9093.663 and 4988.978 ms. Check deep/methods.csv against manifest.json and the week-zero totals in hotspots.csv.
- Limits — These are individual diagnostic runs. The players invoke the same handlers as the controls programmatically. They do not test pointer input, saved campaigns or other countries. Exclude rejected attempts and keep traced and untraced timings separate.
- Maintenance — The [performance index](../../reference/performance.md#ui-responsiveness) distinguishes live report waits from settlement. The existing paired profiling skills link to it. The stock Earth driver does not exercise report refresh, so the local capture adapts its measurement boundaries without changing game or shared profiler sources.

## Queued USA frame check

This independent check used a clean IL2CPP Release stage from `28e4d371` with [temporary frame logging](queued-usa/probe.txt). The verified seed matched the simulation fingerprint of `b4b44465`. After staging rejected that fingerprint on the test revision, we copied the installed `c74e745a` StreamingAssets into the private diagnostic stage. These runs do not certify opening balance. Each fresh Real Earth USA campaign queued one level of `government_offices` in each state from `usa` through `usa_5`. Both automated runs settled all six orders by week 2, with six matching projects, two existing sites and no pending orders.

To reproduce with the instrumented player, set `LEDGER_EARTH_BUTTONS=1`, `LEDGER_UI_NATION=usa` and `LEDGER_QUEUE_PROBE` to `closed`, `open` or `manual`. Launch each run with `-ledgerLayoutCheck -ledgerEarthCheck -screen-fullscreen 0 -force-d3d11 -screen-width 1440 -screen-height 900 -logFile <unique-path>`.

Each condition ran once at Max, requesting windowed D3D11 at 1440 × 900. Elapsed estimates sum rounded Update gaps through the first Update reporting week 2.

| Report | Approximate elapsed | Largest Update gap |
| --- | ---: | ---: |
| [Closed](queued-usa/closed.txt) | 1.751 s | 529.69 ms |
| [National Queue](queued-usa/open.txt) | 2.994 s | 189.68 ms |

The two open report render calls took 8.75 and 8.19 ms. In a [separate visible manual run](queued-usa/manual.txt), the game displayed five weeks per second. The operator played into March, expanded a sector, scrolled, opened Order construction and paused. With concurrent compiles, the gaps above 100 ms after initialization were 477.66 and 142.12 ms.

No measured Update gap reached ten seconds. These individual runs cannot establish a speed difference or measure GPU presentation or input latency.
