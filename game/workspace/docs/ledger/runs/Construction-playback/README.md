# Construction playback on Earth 1836

## Why a short National Queue can slow the calendar

**The number of projects on screen is a poor predictor of the work the game requests.** In the measured USA campaign the queue began with two projects and six waiting orders. After the first week it showed eight projects and zero waiting orders. All five weekly refreshes still evaluated **3,074 possible projects apiece**. A player could leave the mouse alone, never open the building picker, never look at investment returns and still pay for both sets of data.

The investigation separates three symptoms. They can look similar from the player's seat.

| What the player experiences | What the evidence establishes | What remains uncertain |
| --- | --- | --- |
| The date sits still with National Queue open | The next automatic step waits for the visible report. Over five weeks the open run took 9.094 s and the closed run 4.989 s. The open run spent 3.905 s waiting for the report reader. | The exact penalty in another country, save, build or week. |
| A click leaves the old screen visible | Some navigation waits for the current operation. The game can display “Opening Construction…” while the previous panel remains on screen. | How long a particular physical click waited before the player saw its result. |
| The whole interface stops for about ten seconds, including scrolling and buttons | Raymond reported this symptom. The visible USA tests recorded shorter interruptions. | No capture here establishes a continuous ten-second loss of input or presentation. The weekly slowdown alone cannot explain every part of that report. |

**Decision supported by the evidence.** Give National Queue a smaller report first. Keep the capacity information its controls actually consume. Load placement quotes and investment rankings when the player requests them. Measure this change before considering simultaneous simulation and report reads. No production change or speedup is claimed here.

### 1. What “six buildings” means to the game

The game tracks several different collections. Treating them all as “the queue” hides the source of the cost.

| Collection | Example in the measured opening | Why it exists |
| --- | --- | --- |
| Pending player commands | Six government orders before settlement | Show immediate feedback and let the player edit an order before the simulation has published it. |
| Waiting orders | Six represented in the opening queue, zero after the first settlement | Preserve position and explain why a project has yet to start. The same order can appear in the pending overlay and the displayed count. Do not add those counts together. |
| Active sites | Two existing sites, then eight sites | Display public and private progress, remaining work, spending, interruptions and expected completion. |
| Potential placements | 53 USA states × 58 candidate types = 3,074 combinations per refresh | Answer which building a player could order in which state, with cost, limits and reasons for rejection. These are queries, not construction orders. |
| Investment candidates | A separate ranking with selected and excluded candidates | Explain expected returns, investment decisions and whether a candidate still fits. |

The direct opening-table check used the installed Earth runtime tables. Of 769 state rows, 53 have the opening nation `usa`. There are 60 building rows. The report omits `trade_centre` and `school` and requires positive construction labour. Fifty-eight rows qualify. At runtime the loop checks the **current host** of each state. The opening count is specific to this campaign. The five weekly method records independently show 3,074 calls every time.

A type can fail eligibility and still cost time. The picker needs to tell the player *why* a choice is unavailable. It has to evaluate the choice before it can supply that explanation. The resulting matrix contains rejected as well as valid possibilities. The player has not commissioned 3,074 buildings.

Consider three changes to this opening, holding the tables and state ownership fixed unless specified.

- Cancel five orders. The status rows, remaining capacity and order validation change. The outer loop still requests 3,074 choices on the next full refresh.
- Add one hosted state with the same catalog. The loop requests 58 additional choices, even if the player adds no projects.
- Add one qualifying building type. The loop requests 53 additional choices. Its cost depends on the rules for that type.

Those are consequences of the loop structure. Elapsed time need not change proportionally. Each choice can perform different work, and the report also prepares a working copy of the world.

### 2. Follow one week from the clock to the next playable step

The relevant source paths below are relative to `Unity/Assets/`. Timings refer to `28e4d371`. The source review also checked `3b4c55b0`, which includes later queue-estimate and navigation changes. The measurements predate those changes. The report producer and scheduling path were unchanged between those revisions.

| Stage | Code to inspect | What happens and why the player notices |
| --- | --- | --- |
| Run | `Player/CampaignDesk.cs`, `Update` and `Step` | Playback accumulates time credit. An automatic batch can advance only as far as the end of the current week. Max speed supplies credit but cannot skip a busy operation. |
| Work in the background | `Player/CampaignSession.cs`, `StartStep` and `AcceptStep` | The background task takes the worker lock, collects the opening commands and advances the world. The display retains its previous publication until the result is accepted. |
| Update the common display | `CampaignDesk.Step`, `Refresh` | On settlement the game receives alerts, updates the status bar and outliner and releases the current operation through `Ready`. A new date can appear while the panel still shows the prior week. |
| Decide whether to reread | `Interface/CampaignFrame.cs`, `NeedsReport` and `ReloadReport` | An attached report becomes stale when the displayed week or order version changes. The game protects active drags, pointer captures, open dropdowns, text editing and certain popups. Once eligible, it reopens the current visit. |
| Reserve the next operation | `CampaignDesk.Update` and `ReadReport` | The stale-report check runs **before** the next automatic step. `ReadReport` sets `busy` and `readingReport`, then starts its task. The later playback check sees `busy` and returns. While the task runs, the busy check can prevent advancement for hundreds of Unity updates. |
| Construct the data | `CampaignSession.Inspect`, `ReadPublished`, `Describe` and `Simulation/Native/ConstructionViews.cs` | The reader uses the same worker lock as the step. It produces the full construction object described below. The main thread can keep receiving updates throughout the read. |
| Accept or discard | `CampaignDesk.ReadReport` | Navigation version, session identity, queued actions, order version and display day protect against stale results. A superseded result can be discarded after work has already been done. |
| Rebuild the panel | `Player/ConstructionScreen.cs`, `Show` | After releasing the reader, Unity mounts controls synchronously, applies pending edits and restores relevant choices. The next eligible update can start another step. |

The distinction between **background execution** and **overlap** is central. The worker keeps this report calculation off the UI thread. The scheduler still serializes report preparation and the next week. Removing a lock or clearing the busy flag early would put the ownership of the published world, pending orders and late results at risk.

The trigger is also important. A stationary, up-to-date panel does not continuously rerun the full calculation every rendered frame. Opening it, crossing a weekly publication boundary or invalidating it with an order can cause a read. Multiple changes can be combined or superseded. It is inaccurate to assume one full calculation per mouse click.

### 3. A real 1.701-second week, accounted for

The second open week is especially revealing. The following times come from the [open event log](queued-usa/five-open.txt). Each timestamp is measured from the start of this interval at 11,268.901 ms on that run's clock.

| Event | Elapsed since start | Time since prior event |
| --- | ---: | ---: |
| Start at day 7 | 0.000 ms | — |
| Accept day 14 | 604.538 ms | 604.538 ms |
| Common display refreshed | 606.635 ms | 2.097 ms |
| Start report read marker | 608.876 ms | 2.241 ms |
| Report returned | 1,688.587 ms | **1,079.711 ms** |
| Panel mounted | 1,697.708 ms | 9.121 ms |
| Next automatic step starts | 1,700.808 ms | 3.100 ms |

During that interval the report wait alone exceeded the time to advance and accept the week. The report's data was already available by the time the roughly nine-millisecond mounting interval began. That interval ends at the mount marker, before proof of the final pixels reaching the display. Optimizing the appearance of the eight rows alone would leave most of this particular wait intact.

The [closed event log](queued-usa/five-closed.txt) gives 634.262 ms for the corresponding week. Across **all five** intervals the difference was 9,093.663 − 4,988.978 = **4,104.685 ms**. The measured 3,905.205 ms of open report waits amount to about **95.1% of the difference**. Subtracting them leaves 5,188.458 ms in the open run, 199.480 ms more than the closed run. These are accounting comparisons from one pair. A rewritten queue would still require some work. The calculation does not promise that every millisecond of the wait can be removed.

### 4. What the report builds before the queue can draw

`ConstructionViews.Read` handles the shared `"construction"` request. The desktop queue, the planner and the Returns tab look different but the reader receives no instruction to omit the other sections. Its order of operations matters.

1. **Prepare an isolated working world.** `NativeInvestmentCosts.cs` calls `NativeWorld.Fork()` and attaches a building index to the preview. The parameterless fork uses an envelope snapshot and constructs a working world with shared data and separate state. The source specifically warns that railway eligibility may initialize missing columns in older worlds. A read of a menu must never change the live campaign. It would be unsafe to point every existing calculation directly at the published world. **Changed since this capture.** Ready worlds are now read in place through `NativeInvestment.Inspection`, so only worlds without rail columns are copied. See [UI responsiveness](../../reference/performance.md#ui-responsiveness). The timings here predate that change.
2. **Read current construction.** `ConstructionViewsQueue.cs` selects hosted sites, orders them by front and priority, evaluates sector efficiency and separates public and private work. It computes costs, progress, work ahead, input shortages, pause state and waiting orders. These operations explain what the player already owns or has requested. They have real costs even with zero new orders.
3. **Enumerate potential projects.** `ConstructionViews.cs` selects candidate building rows and visits every hosted state. For each pair, `Choice` builds proposed one-level arguments and calls the ordinary construction validity check. The check delegates to the order decision logic. This is a preview. It does not enqueue or pay for a project.
4. **Produce a detailed quote.** The same choice can select a railway connection, evaluate location multipliers, estimate cost and crew time, calculate room, enumerate materials and look up shortages. Railway rows can use linked endpoints and size. Other types can have unlimited room. A missing quote, zero capacity and an uncapped location carry different meanings.
5. **Enrich the state list.** `ConstructionViews.Details` in `ConstructionViewsEfficiency.cs` gathers existing capacity, output, population and technology information used to compare locations and building types. It walks data outside the displayed queue.
6. **Prepare investment returns.** `Returns` first tries a recorded plan or summary. If unavailable it can construct an investment preview. It clones the result, checks which ranked and excluded rows still fit, retains selected full candidates with a flag and attaches the forecast date. The evidence does not show a full new investment search on every read.
7. **Append fiscal context and publish the combined object.** The report carries spending limits, available budget and forced-policy state alongside sites, waiting orders, choices and returns. The caller receives them together.

The UI already delays constructing the Returns controls until that tab is selected. The data behind those controls has already been prepared by step 6. This is why hiding a tab or drawing fewer rows alone does not address the main cause.

### 5. Where the profiler found the work

The [method extract](queued-usa/deep-methods.csv) preserves the original header and 14 aggregate rows from the separate Deep capture. Here, week 0 and kind `all` denote totals across the five instrumented reads. The profiler observed report work only. It did not profile the economic step or the construction of Unity controls in these scopes.

| Operation | Calls across five reads | Inclusive ms | Self ms | What it tells us |
| --- | ---: | ---: | ---: | --- |
| ConstructionViews.Read | 5 | 7,836.8 | 8.2 | Parent operation. Nearly all recorded time is in its callees. |
| Choice | 15,370 | 5,124.4 | 202.8 | The largest branch builds the possible placements. |
| ReportFork | 5 | 2,115.3 | 1.9 | Preparing an isolated world and index is expensive even before drawing a row. |
| Returns | 5 | 429.0 | 198.8 | Processing the investment view costs time even on National Queue. |
| Details | 5 | 100.5 | 55.1 | Additional state and building context. |
| QueueView | 5 | 54.3 | 3.7 | Current project and order data, including efficiency. This excludes preparing the working world and mounting controls. |

In the traced reads, `Choice` accounted for about **65%** of the parent time, `ReportFork` about **27%**, and `QueueView` about **0.7%**. Those shares explain why the size of the visible list is misleading. They do **not** imply that an optimized screen would take only 0.7% as long. Some shared preparation will remain, and instrumentation changes the costs.

| Weekly Deep sample | Choice calls | Choice ms | Fork ms | QueueView ms | Entire Read ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 3,074 | 1,061.4 | 522.5 | 10.9 | 1,704.3 |
| 2 | 3,074 | 967.2 | 292.7 | 16.1 | 1,381.3 |
| 3 | 3,074 | 1,047.0 | 454.5 | 12.7 | 1,624.3 |
| 4 | 3,074 | 1,089.5 | 301.9 | 7.9 | 1,514.7 |
| 5 | 3,074 | 959.3 | 543.7 | 6.6 | 1,612.2 |

The count stays fixed while the time varies considerably. For example, preparing the working world took about 293 ms in week two and 544 ms in week five. The sample does not isolate the cause of that variation. The table omits several smaller branches, so the displayed children do not sum to the parent.

**Reading the numbers correctly.** Inclusive time includes nested calls. Self time excludes measured child calls. Never add a parent to its children. The Deep read markers span 7,863.825 ms. The corresponding five uninstrumented report waits span 3,905.205 ms. Use the uninstrumented run for the observed player delay and Deep for attribution. Slow-call samples overflowed, path drops were zero and allocations were unavailable. The traces cannot establish a garbage-collection cause or a memory budget.

#### Why a single choice can be expensive

A call to `Choice` asks a series of smaller questions. In the traced report the ordinary command check ran 15,370 times. Its 1,741.5 ms inclusive time includes the decisions it invokes. The order-room calculation ran 15,105 times and accounted for 2,463.7 ms inclusive. The 265-call difference agrees with one railway type across 53 states and five reads. The quote code handles railway links separately.

The effective formula in `Simulation/Native/NativeConstruction.cs` is

`OrderRoom = LimitRoom + PrivateLevels − QueuedLevels`

- **LimitRoom** can immediately return unlimited capacity. Other paths use a site limit and subtract qualifying operating buildings and live construction. Conditions include closed or inactive buildings, retooling, site type and location. A precomputed placement object can supply used capacity on paths that provide it.
- **PrivateLevels** sums qualifying live, non-government sites for the state and normalized building type. Its contribution to the formula matters. Replacing the formula with “maximum minus all projects” would change outcomes.
- **QueuedLevels** sums quantities in the fiscal queue for the matching state and normalized type, excluding linked projects. Queue entries can represent more than one level.
- **Pending player edits** are reconciled separately in the interface. A submitted order, a move and a cancellation have different effects. Subtracting the same order from both the published quote and the pending overlay would disable valid actions.

Across the Deep scopes, `PrivateLevels` ran 20,645 times and took 2,900.1 ms inclusive. `LocalSites` can use a current index or fall back to the sites collection. The 20,645 figure counts method calls across report paths. It does not prove 20,645 full-world scans or 20,645 distinct construction sites. Similarly, the 2,941,777 calls to the shared `Live` predicate count checks, not unique projects. The two `LimitRoom` overloads appear in the CSV with the same call count because one forwards to the other.

### 6. Why deleting the planner fields would break the queue

The screen has genuine dependencies that are easy to miss. The report's current shape lets the UI use ready-made answers without requesting data when the player changes tabs. It also makes the next week wait for those answers every time.

| Consumer | Current dependency | What a narrower report must preserve |
| --- | --- | --- |
| National Queue | `ConstructionScreen.Show` reads sites, orders, points, efficiency, spending, reserve, shortages and policy flags. It overlays pending commands and counts levels by type and state. | Correct public and private ordering, work ahead, cancellation, controls, warnings and immediate feedback. |
| Capacity and quick-build buttons | `Show` reads `q["states"]` unconditionally and calls `RememberBuildRoom`. The picker stores finite room by type and state. National actions can use another eligible state. | A current, compact capacity answer for relevant controls. Preserve unknown versus full versus unlimited. Releasing room after cancellation must work before the next settlement. |
| Construction Sector expansion | `QueueSector` shows production methods, levels, output and shortages. Its plus buttons can issue direct orders. | Sector facts and targeted order validation. The existing `DirectBuild` path already requests `SectorChoices` for sectors and a selected-type plan for other buildings. |
| Order Construction | `CampaignFrame.Plan` requests the same construction report. `ConstructionPicker` reads choices by consistent column position across states, including costs, room, material needs and placement reasons. | Keep a consistent type-to-state mapping, sorting, location restrictions and rail endpoints. A filtered list must never shift the meaning of a column. |
| Returns | `ConstructionScreen.Switch` creates controls on demand. `Returns` expects its ranking to be present in the existing object. | A dedicated request on selection, selected and excluded candidates, ranking order, capacity filters, forecast date and quick-build actions. |
| Project without a finished building | `BuildingScreen.OpenBuildingProject` checks for an operating building, then requests construction for a project sheet if none exists. | Pending projects must open before completion and resolve to the operating site afterwards. |
| Outliner and alternate display | `StatusViews` already asks `WorksQueue` for a forecast variant. The non-desktop branch of `ConstructionScreen.Show` also embeds a picker. | Check forecast semantics before reuse. A small desktop queue response cannot silently replace the embedded picker's complete data. |

**Concrete failure example.** Suppose there is one remaining slot in Pennsylvania. The player queues a level, cancels it before settlement and immediately tries again. The button must disable when the slot is used and re-enable when it is released. A cached capacity value without an order version can get this wrong. At the national level, one full state must not disable a valid order in another state. This is why a safe split must explicitly account for the button and pending-order logic.

### 7. Why the reported freeze remains a separate question

A player sees one screen, but the investigation observes several different clocks.

| Clock | Evidence available | Blind spot |
| --- | --- | --- |
| Simulation | Step request, acceptance and day index | A long step can include work or scheduling delays outside the visible menu. |
| Report | Request, return and panel mount | A completed mount does not establish when a physical frame reached the monitor. |
| Unity update | Elapsed time between successive calls to `Update` | Updates can continue while a particular click waits, a control is disabled or presentation stalls elsewhere. |
| Input and presentation | Visible interaction observed in the manual run | No event-by-event pointer timestamp paired with the first presented frame showing its effect. |

The [manual run](queued-usa/manual.txt) used an actual visible USA window. The operator pressed Run, expanded Construction Sector, scrolled the panel, opened Order Construction and paused in March. The old queue was still visible while “Opening Construction…” appeared. Only two logged gaps exceeded 100 ms after initialization. The longer one was 477.66 ms. Other builds were active, so this observation cannot isolate the cost of a specific control.

The separate [two-week comparison](#queued-usa-frame-check) used six government offices. The calendar took longer with the queue open, yet the single largest update gap was **larger with the queue closed**. Both statements can be true. Hundreds of short frames can pass while the game waits for one worker task. The maximum gap in a small sample is also sensitive to a single interruption.

The [15-week visible tour](#visible-unpaused-run) recorded long simulation steps outside Construction and no update gap over 76.6 ms. The 4.738-second opening wait in that tour is part of the 7.011 seconds from Run through the first week and report. Adding them would incorrectly manufacture an eleven-second freeze. Similarly, the five-week total of 9.094 seconds spans five separate updates of the economy. It is not a nine-second continuous screen stall.

Possible explanations for an unresponsive control include deferred navigation, a queued action or a result discarded after another click. They do not establish why a scrollbar would simultaneously stop moving. A full diagnosis requires a capture of the actual incident. The current evidence cannot distinguish a stalled Unity thread, delayed screen presentation, operating-system contention or another unmeasured cause for that episode.

### 8. Proposed correction and how to prove it

The following is an engineering proposal. It makes no change to economic rules, player permissions or the project backlog.

**First isolate the work that belongs to the visible screen.** Keep the queue's current facts and sector controls together. Make the planner responsible for detailed locations and quotes. Request investor rankings when Returns is visible. Preserve fiscal and order validation in the simulation. Avoid running the same validation thousands of times merely to display a short list.

**Then measure the remaining work.** A queue-only request that still forks the world could retain an appreciable cost. Audit every write reachable from queue and efficiency calculations before reducing the snapshot. The rail initialization comment explains why inspection was isolated in the first place. Reuse a published summary only when its facts and forecast mode match. If repeated capacity scans remain important, compute them once per relevant publication with the same grouping, normalization, exclusions and ordering as the original.

**Protect navigation and data freshness.** A newly requested tab should acknowledge the click immediately. Keep the current view usable while preparing its replacement. Match results to the campaign, nation, publication, order version, selection and active visit. Discard stale results when the player switches tabs, loads a save or edits an order. Preserve scroll position and never replace a control in the middle of a drag. If a report is still being prepared when another week arrives, avoid building an unbounded queue of obsolete requests.

**Treat overlapping reads and simulation as a later decision.** First measure the narrower request with the current ownership rules. If meaningful waiting remains, evaluate immutable snapshots with explicit reader lifetimes and bounded outstanding work. Allowing the simulation to overwrite a world still being read could produce mismatched dates, invalid quotes or damaged state. The present traces do not establish that this additional complexity is necessary.

| Verification case | Evidence required before claiming improvement |
| --- | --- |
| National Queue left open across ordinary and month-end weeks | Count full choice-matrix builds and hidden investment preparations. A queue-only refresh should require neither. Report separately any targeted capacity calls. |
| Same opening, seed, orders, speed and camera with panel closed and open | Repeat clean launches in both orders. Compare week intervals, report waits and frame-gap distributions. Keep profiler builds separate. Compare world hashes at the same day with the same command sequence. |
| Empty queue, six orders and a longer queue | Confirm that adding visible projects changes queue work without triggering a full catalog evaluation. Check that project order, progress, spending and estimates agree at the same publication. |
| Add, cancel, move, pause and resume before settlement | Confirm immediate button states, no duplicate levels, correct capacity release and agreement after settlement. Include a full state, an uncapped type, multiple levels and linked transport. |
| Queue → Returns → planner → Back during play | Check first-open delay, selection, ranking, placement reasons and scroll restoration. Switch again before the prior result returns to expose stale responses. |
| User reports another full freeze | Record a shared timeline from pointer or wheel event through handler entry, deferred execution, worker activity, main-thread updates, panel layout and presented frames. Include the current day, panel, speed, queue, save state and competing workload. |

A convincing result would show faster calendar progression **and** continued direct interaction without changing the world outcome. A rendering improvement by itself would leave the measured report wait unexplained. A faster weekly benchmark by itself would leave the input complaint unresolved.

### 9. Evidence, units and independent checks

- The [five-week open](queued-usa/five-open.txt) and [closed](queued-usa/five-closed.txt) files preserve the original `QP` lines. Timestamps are milliseconds. Subtract consecutive `start` markers. Pair each `read` with its `returned` marker. Verify the same six orders and final day-35 hash. The first start marker follows opening and order setup.
- The [Deep extract](queued-usa/deep-methods.csv) uses nanoseconds. Divide by 1,000,000 for milliseconds. Cross-check [weekly method records](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/construction-28e4d371/deep/methods.csv) using method IDs 1091, 1089, 2086 and 1100 for Read, Choice, ReportFork and QueueView in this capture. IDs are specific to the compiled capture. The existing offline reader reproduced the paired totals and verified the day-35 hash for all three runs.
- The [two-week open](queued-usa/open.txt) and [closed](queued-usa/closed.txt) files have a different endpoint. Sum rounded `gapMs` entries through the first update showing `week=2`. This measures arrival at the new week. It excludes the subsequent final report refresh and shutdown. It is not directly comparable with the five-week start-to-start measure.
- The [manual extract](queued-usa/manual.txt) contains only gaps above the threshold plus operation markers. It cannot yield an average frame rate. Direct input observations and scripted tab visits are identified separately.
- The [source of the two-week and manual probes](queued-usa/probe.txt) is preserved as a diagnostic patch. Neither that patch nor the Deep instrumentation is part of the production player. The historical Earth starting data and single-run limitations below apply throughout.

## Original capture notes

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

## Follow-up with continuous frame timing

The [maintained player profiler](../Method-profiling/README.md#whole-player-capture) now covers the gaps between weekly steps. In its [single visible tour](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/player-experience-96ced879/README.md), Buildings waited 917 ms for the active step, then spent 112 ms reading and 447 ms mounting. Frame 8303 recorded 87 image decodes for 401 ms on the main thread. The next two mounts took about 20 ms with no main-thread decode. This explains the new hitch. The earlier 917 ms mount lacked method evidence, so its exact breakdown remains unknown.

The script issued nationwide orders. A one-state quote alone cannot fix that measured workload. Ten Construction reads took 11.69 s, including initial and superseded requests. This profile includes probe overhead. Compare the [recorded actions](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/player-experience-96ced879/actions.csv) with the [timeline](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/player-experience-96ced879/player.html). The Market result arrived early during a simulation step. The first mount took 170 ms, well before its next refresh.

## Reuse

See [Codex profiling](../../../../.agents/skills/ledger-profile/SKILL.md) and [Claude profiling](../../../../.claude/skills/ledger-profile/SKILL.md).

- Change — The [capture folder](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/construction-28e4d371) preserves the player probes, launch scripts, logs, load samples, assembly hashes and Deep output.
- Verification — Subtract adjacent QP start values in open/player.log and closed/player.log. The first and last timestamps give 9093.663 and 4988.978 ms. Check deep/methods.csv against manifest.json and the week-zero totals in hotspots.csv.
- Limits — The original paired runs and scripted visible tour invoke handlers programmatically. Only the separate manual session exercised pointer input. None of the captures directly measure presentation latency, saved campaigns or other countries. Exclude rejected attempts and keep traced and untraced timings separate.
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
