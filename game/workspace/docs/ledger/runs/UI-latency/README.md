# UI latency diagnostics · 21 December 2026

The original 21 December private Windows Unity IL2CPP traces isolate delays in report navigation. Each configuration ran once on USA, Earth 1836, at 3840 × 2160. The staged player contains GameAssembly.dll and IL2CPP metadata, lacks MonoBleedingEdge and has standalone backend 1. The build configuration for the diagnostic runs was not confirmed. Logging adds overhead. The two builds have different base revisions and the visits share a process within each run. These observations cannot establish release speed, a typical latency distribution or repeatable improvements across all screens.

[Main menu and construction button audit](#main-menu-and-construction-button-audit) covers the current routing and earlier Unity timings.

## Goods Market tariff feedback

At `bfc50898`, a separate paused Earth 1836 USA preview (seed 1, week 0, day 0, 3840 × 2160) passed four hit-tested Grain tariff clicks. Both settled levels were +1. Each synthetic pointer activation issued one matching USA Grain command, moved the gold border and updated the queued label before the callback returned. Button identities and bounds held through the next layout without a report reload. The import sequence included a reversal to the settled level. Reopening retained queued import 0 and export +2.

For an authorized rerun use the [preview setup below](#scoped-goods-picker) in a fresh disposable campaign with both `LEDGER_UI_ROUTE` and `LEDGER_UI_BATCH` set to `good-tariff-check`, capture `$d\good-tariff-check.png` and log `$d\tariffplayer.log`. The local evidence folder below contains both files. This check covers the Goods Market tab only. It measures neither physical input-to-display latency nor settlement outcomes and establishes no visual parity.

## Scoped Goods picker

One correctness run on `12f981b0` plus the private picker candidate passed the native queue harness. Repeated scoped A → B → A requests accepted only the final callback with the same payload as a direct read, unchanged order version and cleared opening feedback. The harness does not render Unity controls.

One paused Earth 1836 USA preview at seed 1, week 0, day 0 recorded `Verified Goods picker grain|usa to potatoes|usa and Back`. The check sets the mounted dropdown index, verifies the resulting selection and picker index, invokes Back and checks the original selection and index. The session and order version stayed unchanged. Additional tab captures document opening views only. This run predates later sort and fold checks. It establishes no pointer hit testing, live settlement behavior, stale Back retention, visual parity or speed change.

The extended candidate passed the paused 3840 × 2160 IL2CPP Release preview (Bee configuration and metadata checked). A long Buildings artwork path originally failed with `DirectoryNotFoundException`. The combined rerun used a short `$d\p` junction to the same preview `Builds\Windows` directory. Set `$player` to `$d\p\Ledger.exe`, batch to `good-picker-check,visit-choices` and log to `combined.log` for that run. Local Prices retained row identities through sorting, reversal and trade disclosure, opened the correct first state and restored descending sort and disclosure after forced panel eviction. See `good-picker-local.png` and `good-picker-rebuilt.png`. Both `back.log` and `combined.log` confirm paused stale Back and new visits for Buildings, Population states, Budget states, Trade foreign and Grain quotes. These controlled checks do not exercise live settlement, physical clicks or visual parity.

Typed rerun at `76d0add5` on Plan 01 master `e2c7ad3e` passed both checks. In `typedplayer.log`, paused USA repeated the picker, Local Prices and five stale Back cases above. Rapid World → Market reselection kept scoped controls, history and lesson event count intact. In `typedqueue.log`, repeated requests delivered one scoped Grain Local Prices result matching the direct read without fallback. The automatic step also preserved scope without fallback, allowing early delivery or safe retry without identifying which occurred. Player checks remain programmatic and paused, with no parity or latency conclusion.

Local evidence under `%TEMP%/01a29e9a-b038-7d71-b6c6-a6323c5910da` includes `queue.log`, `player.log`, `good-picker-switched.png` (Potatoes), `good-picker-check.png` (restored Grain), `good-local.png`, `good-world.png` and `good-applications.png`. For authorized reproduction from the game root, use the content directory in `$d`, the preview project in `$project`, the Unity editor in `$unity` and the built Ledger.exe in `$player`.

```powershell
node Unity/Tools/content.mjs "$d\content"
node Unity/NativeSessionChecks/queue.mjs "$d\content"
node Unity/Tools/campaign-preview.mjs
& $unity -batchmode -quit -nographics -projectPath $project -executeMethod Ledger.Editor.DesktopBuild.Windows -logFile "$project\pickerbuild.log"
$env:LEDGER_UI_DIRECT='1'
$env:LEDGER_UI_EARTH_REPORTS='1'
$env:LEDGER_UI_STATIC='1'
$env:LEDGER_UI_NATION='usa'
$env:LEDGER_UI_ROUTE='good-picker-check'
$env:LEDGER_UI_BATCH='good-picker-check,good-local,good-world,good-applications'
$env:LEDGER_UI_CAPTURE="$d\good-picker-check.png"
& $player -ledgerLayoutCheck -ledgerEarthCheck -force-d3d11 -screen-fullscreen 0 -screen-width 3840 -screen-height 2160 -logFile "$d\player.log"
```

## Selected Goods clicks · 22 December 2026

At `e18b86a55fe68035d78f056fb45b2602f4d9c165`, the Goods panel requests details for the selected good and retains all picker names and IDs. This skips 63 unselected reports on Earth. Goods can now read published data between settlement stages, avoiding a wait for settlement to finish except on final days or when waiting for orders. Styling is unchanged. A private adaptation of the HUD outliner check used temporary `testPins` in a fresh paused USA campaign on Earth 1836, seed 1, at 3840 × 2160. Bee input confirmed IL2CPP Release for this separate run.

Each hit-tested click opened the expected selection and dropdown. Repeated captures for each good had matching hashes. Every Back click restored the starting desk image exactly. Clock, orders and pins stayed unchanged. Timing ran from event dispatch through the settled end of frame, before capture. This single instrumented run included other machine activity and establishes neither a speedup nor visual parity. See the [UI tracker](../../reference/ui/verification.md#selected-goods-clicks) for local evidence.

```text
Goods click goods-iron-1 65.27 ms
Goods click goods-grain-1 28.48 ms
Goods click goods-iron-2 51.38 ms
Goods click goods-grain-2 23.49 ms
Paused HUD outliner review passed
```

Separately, `NativeSessionChecks panels` matched all 20 reports across 18 sources and the saves over the first four USA weeks. It visited `ui/good` once in week 3. `IndustryViewChecks` compared the selected details and all 64 picker entries for Earth nation 0 at opening and after settlement, covering a nonfirst good, a direct state suffix, absent selection and invalid ID.

### Visible report candidate · opening checks

This candidate starts from `12f981b0`. The observations above belong to earlier code. The checks below cover opening data only. They establish no latency change, settlement or live behavior, visual signoff or delivery.

Goods keeps the ordered ID and name picker and resolves an absent or stale good to the first visible entry. The request carries the good, optional state, destination tab and partner requirement. Each tab retains producer actions and actual weekly tally availability. Week zero without a tally remains pending. A missing section cannot stand in for a measured zero.

| Tab | Data requested |
|---|---|
| World | Production, converted quote rankings, totals, median, spread and overseas regions |
| Market | Capital quote, national totals, chart, policy controls, tally or estimated orders, host eligibility, production rank and share, and partners. An owned state adds one local row and positive quote extremes. Market still requests partners even with the fold closed so reopening it has data. |
| Local Prices | All sortable owned rows with levels, queue and hosting data |
| Applications | Recipes, active sites, locks, accounting amounts and household needs |

The session checks response identity, completeness and required sections. An invalid request or incomplete response falls back to the selected good with all tabs. For rollback, stop passing `GoodsRequest` at the navigation and capture entry points and retain `selectedGoodOnly`. The default full reader remains the comparison source.

Buildings directory accounts retain revenue, inputs, wages and profit, preserving absent and null values. Full site detail remains available. Population refresh keeps report rows and unemployment while Census retains households and purchase details. Budget overview keeps state books, forecasts, finance totals and tax controls with `returnsKnown=false` and null `types`. Investment still requires the full report. To reverse these changes restore full directory accounts and the previous Population and Budget routing guards together with their navigation check. Trade keeps its summary, policy and full readers. Filtering route cards at the source risks changing selector coverage, comparison totals, traded flags used in policy sorting and pending directions.

**Reproduction.** Use the existing Unity check projects with matching data directory and map key as their first two arguments. Use the decompressed opening envelope for the same map and a scratch output file. The checks below passed on the listed fixtures.

| Check | Remaining arguments and input | Fixture |
|---|---|---|
| IndustryViewChecks | `<opening.json> ui/good\|grain <output.json> --opening-only` with the panel passed as one quoted argument | Earth and Aurelith |
| BuildingViewChecks | No additional arguments. Supply `{}` on standard input for the opening directory. | Earth |
| PopulationViewChecks | `<opening.json> 0 <output.json> --opening-only` | Earth |
| BudgetViewChecks | `--opening-only` and a single JSON line on standard input containing the opening object under `save` and nation index `n` set to 0 | Earth |

The Goods check compares tab fields and omissions against the full report, including picker order, producer actions, rankings, partner lists and state context. It also exercises synthetic quote and ownership cases on a fork. The other checks compare directory accounts, Population before and after Census and Budget overview before and after Investment. These are reader comparisons. They do not exercise player navigation, pending commands or rendered frames.

#### Paused Goods navigation · 22 December 2026

The later candidate `3789f653` on base `d52ad394` ran in an isolated IL2CPP Campaign preview because the release seed fingerprint was stale. At 3840 × 2160 on Earth 1836, USA seed 1, the [player log](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/22/01a29e9a-a68b-7f00-8803-822f8997dd2d/goods-085904/player.log) records eight passed checks with day 0, zero orders and unchanged pins. The [first attempt](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/22/01a29e9a-a68b-7f00-8803-822f8997dd2d/goods-085506/player.log) stopped before dispatch because the collapsed outliner hid the control. The harness expanded it through the HUD and restored its prior state.

Captures in order were [Grain entry](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/22/01a29e9a-a68b-7f00-8803-822f8997dd2d/goods-085904/goods-pin-grain.png), [Applications](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/22/01a29e9a-a68b-7f00-8803-822f8997dd2d/goods-085904/industry-good-applications.png), [World overview](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/22/01a29e9a-a68b-7f00-8803-822f8997dd2d/goods-085904/industry-good-world-overview.png), [Local Prices](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/22/01a29e9a-a68b-7f00-8803-822f8997dd2d/goods-085904/industry-good-local-prices.png), [Market return](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/22/01a29e9a-a68b-7f00-8803-822f8997dd2d/goods-085904/industry-good-market.png), [Iron ore](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/22/01a29e9a-a68b-7f00-8803-822f8997dd2d/goods-085904/goods-pin-iron.png), [Back to Grain](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/22/01a29e9a-a68b-7f00-8803-822f8997dd2d/goods-085904/goods-back-good.png), [Back to desk](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/22/01a29e9a-a68b-7f00-8803-822f8997dd2d/goods-085904/goods-back-desk.png).

Grain entry, Market return and Back to Grain were byte-identical with SHA-256 `d85196df2c8c9ffe87b85a60de143de2353ac5610844d40b8425834fb67f9cf6`. This checks the paused route only. Live publication, settlement, pending orders, matched latency, other menus and visual approval remain outside this run.

## Reuse

Start with the [Codex runtime benchmark guide](../../../../.agents/skills/runtime-benchmark/SKILL.md) or [Claude runtime benchmark guide](../../../../.claude/skills/runtime-benchmark/SKILL.md). For an offline review, use the Python block under Offline check in this directory. Keep each series separate and match the player revision, backend, campaign state, visit order and completion condition before comparing new measurements.

- Change — The candidate prepared artwork during report reads, avoided copying the world to list saves and reduced unnecessary report work, including fields omitted from Budget overview.
- Verification — Compare first and repeat visits using the ordered pairs below. Check the report hashes, retained fields, interrupted navigation and live controls separately. The offline reader verifies the retained extracts. Recomputing player log or screenshot hashes requires the original files.
- Limits — Production acceptance covers the tested latency work only. Neither final-frame equality nor the control checks establish complete visual parity with reference screens, performance on every device or responsiveness in every campaign.
- Maintenance — The [performance reference](../../reference/performance.md#ui-responsiveness) indexes this report and separates diagnostic attribution from matched player timings. Keep that distinction when adding a revision or changing measurement boundaries.

## Construction Interaction selector

The overview previously priced all 58 building types in the first US state to obtain an ordered list and lock indicators. It now reads the eligible building definitions and the national construction unlock rules directly. No state receives a placement quote before selection. The list still displays existing levels, queued work, base prices and state statistics. Selecting one building compares only that type across the 53 US states in the Earth opening.

ConstructionViewChecks verified the absence of overview choices on Earth and Aurelith, the order of types, national locks and selected quotes against the full reference calculation. A private 3840 × 2160 Windows IL2CPP Release player opened the planner in a fresh paused USA campaign. Eight checks covered all six categories, Grain farm and the eligibility filter with restoration. A separate Ohio click issued one five-level order while paused. The staging copy isolated the existing planner controls check. No timing comparison was made for this follow-up.

Evidence is under `~/.codex/visualizations/2026/12/22/01a29c70-a5cd-7472-be87-e13cc6111eea/selector/` in `categories/`, `ohio/` and `cv.log`.

## Queue and menu fixes · 22 December 2026

Opening National Queue now reads existing projects and waiting orders. It still calculates displayed progress, completion estimates, capacity, costs and shortages. It does not run the investment ranking or test every possible building location. Government and private construction still progress through the simulation. The queue screen cannot complete work by itself.

Returns opens with **Fetch estimates**. The button requests the ranking. Tab changes reuse valid estimates within a visit. A stale visit or a new week requires another explicit fetch. The planner overview requests one set of building types and locks instead of 53 sets. Selecting a type requests its state comparisons. New selections can cancel obsolete forecasts. Named orders quote the chosen location and automatic orders retain the national comparison. A completed project opens the site and its ranking peers in a single request.

The Buildings directory projects list fields and prepares relevant art. State limits local goods and books to the selection. Politics shares the scan for affected production methods. Diplomacy groups construction and debt records and reads native trade rows directly.

### Paused click diagnostics

Each cell shows first and repeat milliseconds to the settled frame, rounded. USA, Earth 1836, seed 1, 3840 × 2160 Windows IL2CPP Release. One fresh private player per column, two passes, same click sequence with an additional explicit fetch in the changed player. The original includes estimates in queue opening. The first screenshot follows measurement. Other work was running on this PC. These are individual diagnostic observations, with visible variation including a slower repeat Politics visit. They do not establish a typical release speed. Both builds predate the separate change to private construction finance.

| Action | Before, f1af72a8 | After, 179b37a4 |
|---|---:|---:|
| Politics | 387 / 69 | 171 / 113 |
| State | 143 / 229 | 131 / 83 |
| Buildings | 249 / 46 | 131 / 30 |
| Diplomacy | 185 / 310 | 176 / 171 |
| Construction planner | 692 / 665 | 247 / 36 |
| National Queue from HUD | 543 / 307 | 20 / 14 |
| Returns | 39 / 7 | 1 / 1 |
| Fetch estimates | included earlier | 92 / 169 |
| Back to National Queue | 8 / 1 | 1 / 1 |

The paired native report check on the earlier 1dfdf4ee base found identical Laws and Diplomacy report hashes at opening and after a week. All 12 paired reads left serialized saves unchanged. The State payload deliberately changed. The four-week native comparison on the updated game matched all 19 served reports against paused reads, including the queue and directory. A separate Unity check showed two pending orders, one named and one automatic, and zero waiting after a week. It checked stale Back, estimates and refresh. A paused Ohio order added exactly five levels. This covers the tested workflows only.

Local evidence under `~/.codex/visualizations/2026/12/22/01a29c70-a5cd-7472-be87-e13cc6111eea/buttons/` includes `original/player.log`, `manual/player.log`, captures beside those logs, `fresh/player.log`, `order/player.log`, `site/player.log`, `early.log`, paired `base.log` and `candidate.log`, the diagnostic source and build logs. Bee inputs identified Release. Both Windows players included GameAssembly.dll and IL2CPP metadata without MonoBleedingEdge.


## Pool funding for new private construction

Raymond chose pool-only funding on 22 December 2026. The investment pool must cover a new private project, including a private railway or investment abroad. Eligible divisible work can shrink to fit. A whole project that is too expensive waits. Positive expected returns and the applicable local return test still matter. No new project selects a lender or reserves a construction credit line. Existing credit agreements and operating overdrafts keep their original rules.

The installed Victoria 3 file `game/common/laws/01_economic_system.txt`, lines 25–33, includes `state_capitalists_investment_pool_efficiency_mult = -0.5` and `country_private_construction_allocation_mult = 0.25` under Traditionalism. They distinguish contributions and private capacity. The funding and legacy debt decisions here are Raymond’s. No new allocation fraction or efficiency was imported.

### Matched five-week check

Two native Unity simulation runs started from the same Earth 1836 USA opening (compressed SHA-256 `34afc12416d5c385dde02792777186c8657cfbf603d524aa89dd16791bf65509`). Neither issued player orders. The first used 179b37a4. The second included the pool change. Both passed all five weekly ledger checks. All starts counted below occurred in week four.

| Private construction | Previous financing | Pool only |
|---|---:|---:|
| Worldwide starts | 137 | 126 |
| Starts with a new credit line | 13 | 0 |
| Fully paid by the pool | 124 | 126 |
| USA starts | 2 | 2 |

This is 11 fewer starts worldwide (8%). It measures starts, not completed levels or long-run growth. Credit lines in the original run remained undrawn at week five. The two USA projects cost 52,377.76 in domestic currency in each run. No currencies were added across countries. This comparison does not measure a performance gain from changing the funding rule.

The Earth opening had no outstanding loans. In separate disposable fixtures, a legacy site drew one unit for interest, another paid arrears, and a business opened a 25-unit operating overdraft. The quote test covered 800 cases, including 171 smaller projects. Unity verified named and automatic builds through a week and a separate five-level state order.

The final estimates reader fetches only ranking data. Leaving the tab cancels pending work. A private Unity check detached the planner while the forecast was loading and returned through Back. The state list and Build All recovered without issuing an order. The same run confirmed stale estimates stayed cleared through Back and settlement. See verified/player.log. The cash-only comparison adapts the historical ranking rate before assigning random weights. All 23 owner decisions matched.

### Reuse

The buttons evidence folder above contains `old/old.json`, `new/new.json`, five per-country weekly files for each run, `PoolObservation.cs`, `pool.mjs`, and the targeted fixture logs. The private driver copies NativeChecks into TEMP, observes site creation, banking postings and successful weekly ledger closure, then runs five settlements from the opening. These counters were excluded from production. Use the separate player logs for click times.


## Main menu and construction button audit

**Start with National Queue.** A player checking progress also pays for a nationwide building picker and investment rankings. The same work can recur while the player leaves the queue open. The closest match to the Goods bug is **Build in a specific state**. For ordinary buildings the game chooses a single row only after preparing a plan for the whole country.

This audit follows Unity source at `4c5589b29bdeb377767c904451cd411ba73c2293`. It covers title and campaign menus, the rail, rank shortcut, dock, construction shortcuts and the controls they open. Buttons sharing a handler are grouped. Measurements come from existing Unity captures. No new campaign, build, per-button timing or gameplay change was made for this audit. Priority reflects likely wasted work, frequency and player impact. No item was added to a backlog.

### Where the wait comes from

1. **Queue and planner share one expensive request.** The [five-week Earth USA comparison](../Construction-playback/README.md) at `28e4d371` recorded 53 states × 58 building types = **3,074 placement checks per refresh** even with only eight active projects. Five weeks took 9.094 seconds with the queue open and 4.989 seconds closed. The open run spent 3.905 seconds waiting for reports. Those are whole-run figures. They cannot tell us how long one click takes today. The loop and unconditional Returns calculation remain in `Simulation/Native/ConstructionViews.cs:162–176`.
2. **Opening a single project can request two broad reports.** `Player/BuildingScreen.cs:17–44` reads Buildings to decide whether a finished level exists. It then opens the operating site or reads full Construction and filters to the project. The first read clones domestic buildings and prepares offers and method data (`BuildingViewsDetails.cs:126–146`). This explains why two projects can take different paths. A focused lookup must still detect a level completed since the last visit.
3. **A named location is discarded until late in the calculation.** `Interface/ConstructionPicker.cs:267–303` calls the same ordinary building plan for a named state and automatic placement. `BuildingViewsPlan.cs:62–82` loops over owned states. The caller filters by state afterward. Comparing all states makes sense for “best state”. The named-state path needs local eligibility, costs, capacity, shared resource reservations and pending levels. Construction sectors already have a narrower path in `ConstructionViews.cs:116–135`.
4. **A fast screen can wait behind other work.** `Interface/CampaignFrame.cs:56–76,371–387` and `Player/CampaignDesk.cs:972–981,1139–1228` separate navigation, report reads and mounting. Eligible reports can read the published week between stages on the first day of an automatic batch. Orders, final days, later days and long stages can still delay them. Construction and plans use a temporary investment inspection. Moving them wholesale into that early-read list risks exposing temporary data and extending the step.
5. **Diplomacy deserves a separate investigation.** `DiplomacyViews.cs:100–120` builds answers, proposal eligibility and trade information across countries. The [earlier reader check](../../reference/performance.md#ui-responsiveness) reported roughly 2.6 seconds after a settled week. This is a report cost, not a current click measurement. Check which data the initial list actually displays before deferring country details.

### Main navigation inventory

Times below are milliseconds to the settled frame, rounded to the nearest millisecond, first visit then repeat. The [saved log](after.md) is a single instrumented paused USA Earth 1836 run at 3840 × 2160 on `e7a589fb` with private Saves and State edits. Setup was skipped. The early-read column describes current source, independent of the old timings. “Deferred” means the ordinary busy path can hold the click. A dash means no matching timing in this series.

| Rail button or shortcut | First / repeat ms | During playback | What the trace and code show |
|---|---:|---|---|
| Politics | 258 / 110 | Eligible | Laws overview. First read 133 ms and screen creation 118 ms. Check both before pruning tabs. |
| State | 122 / 72 | Deferred | Prepares local building quotes, state books and commodity rows across the owned states. Check which tabs need those rows on entry. |
| Buildings | 282 / 25 | Eligible for directory | Broad directory read plus first-use art. First worker 159 ms and screen creation 118 ms. Same-day directory reuse helps repeat visits. |
| Market | 58 / 31 | Eligible | Dedicated market panel already omits the full weekly report. Market orders use a different route. |
| Freight | 9 / 8 | Eligible | Small observed opening. Its Build links inherit the construction path they call. |
| Overseas | 35 / 10 | Eligible | No comparable delay in this pair. |
| Budget | 54 / 11 | Overview only | Restoring the investment tab can request the full report. Do not extrapolate overview timings to it. |
| Workforce | 59 / 40 | Eligible | Directory has a same-day and order-version cache. Profession links have different inputs. |
| Population | 69 / 34 | Eligible | Default entry skips household detail. A selected state or refresh can do more. |
| Radicals and Loyalists | 13 / 13 | Eligible | No comparable delay observed. |
| Technology | 84 / 29 | Eligible | First worker 14 ms versus 63 ms creating the screen. Investigate artwork and controls first. |
| Verdict | 18 / 10 | Eligible | Same report as the rank shortcut. |
| Log | 11 / 8 | Eligible | No comparable delay observed. |
| Gazette | 15 / 8 | Eligible | No comparable delay observed. |
| Saves | 16 / 7 | Deferred | Opens the list. Loading an actual save is separate. |
| New game | — | Deferred | Leaves the campaign for setup. No destructive action exercised. |
| Settings | 5 / 3 | Deferred | Campaign menu. A busy worker can still delay entry. |
| Rank medallion | 21 / 9 | Eligible | Second Verdict entry in the recorded sequence. |

**Dock.** Map opens map tools. National paths uses the Verdict report. Construction opens the full planner. Politics opens Laws overview. Diplomacy uses the broad country report. Trade opens the summary, with separate policy and detailed reports. No separate dock timings are inferred from rail clicks. See `CampaignFrame.cs:1037–1042` and `CampaignDesk.cs:1254–1290`.

**Title.** Continue loads a save. New game draws setup. Saves opens the list. Settings and the display toggle change local UI. Back to the game returns to the desk when a session exists. No construction report is requested by these buttons. Save loading and setup still have their own costs. See `Interface/FrontPage.cs:122–147`.

**Campaign menu and HUD.** Back, display mode, Settings, Pause, speeds 1/2/5/20/Max and World map are navigation or clock controls. Day +1 and Week +1 deliberately advance time. Markets, Buildings, Budget, Research, Laws, Construction, Diplomacy, Workforce, Trade, Population, Verdict, Saves and New game reuse the destinations above. National accounts and Debt and credit can use early reports. Events waits for its report. Alerts opens the alert view. Directory links cover States, Registry, Goods, Freight, Overseas, Interest groups, Radicals, Outliner, Log and Gazette. Registry and Outliner lack early reads. Interest groups redirects to Laws. Goods uses the selected-item fix. Top-bar debt, population, literacy, living standards, institutions, jobs and unrest links reuse the corresponding reports. See `CampaignDesk.cs:850–897`, `Interface/Navigation.cs:19–52` and `Interface/StatusBar.cs:1124–1197`.

### Construction controls

| Button family | Work triggered and consequence |
|---|---|
| Top-bar crane, government and private outliner rows, menu Construction, Open queue and queue links | All open the full construction report. A week change or stale order version can repeat it without a second click. |
| Dock Construction, Order construction, Buildings + Build, map construction and Choose a state | All enter `Plan` through a full report. Even the general picker pays for Returns. A preselected building then requests its type forecast. |
| Building tiles, cards and changing the selected type | Each choice calls `LoadForecast`. The request number prevents stale results from painting. The earlier worker can still finish its calculation. Rapid switching is a credible additional wait. |
| Build in a named state, Build another level, state-specific plus buttons | Ordinary types compute a nationwide plan before filtering. Construction-sector plus uses the state-specific shortcut. Fixed types can redirect to the planner. |
| Build in best state, sector priority build | Comparing states is necessary. The sector button uses the smaller eligibility reader. Preserve ranking and tie order for other types. |
| Queue one state, queue all eligible, quantity and priority modifiers | The picker issues local orders then reloads the selected forecast, even after zero accepted orders at the end of the loop. Ctrl/Shift/Alt change amount or priority. Direct-build shortcut semantics differ. |
| Project name, Returns building link, sector method and progress links | A project checks Buildings first, then site or Construction. Sector method links go to site detail through Buildings. These are data reads even when entered from an existing report. |
| National Queue / Returns | Switching on an existing panel shows or hides controls. Returns UI is created on demand, but its data was already calculated. Opening Returns can also build queue controls. |
| Spending, category and type chips, filtered views, sort arrows, pages, detail folds, levels, Max and state filters | Primarily local redraws over existing data. Large lists can still cost display time. No independent full quote request identified for these view changes alone. |
| Up, Down, first, last, cancel order, cancel project, cancel all levels, clear queue or filtered orders | Local edits update order versions and redraw. Clear loops through matching orders. Large queues merit a redraw check before blaming the report reader. |
| Pause/resume government works, auto-pause, auto-build, subsidy and debug private-construction toggle | Policy orders can invalidate the open report. Auto-pause has a local acknowledgement path. Outliner pause also changes pending policy. These controls should not be assumed to have identical refresh behavior. |
| State names, material goods, Technology, Laws, construction budget and queue links | Navigate to the destination report. The material link now uses selected Goods. Returning to a stale construction visit can trigger a full read again. |

Source locations under `Unity/Assets` include `Interface/CampaignOutline.cs:470–557`, `Interface/BuildingDirectory.cs:528–532,1139–1252`, `Interface/ConstructionPicker.cs:163–167,543–582,1016–1116,1467–1477,1627`, `Player/ConstructionScreen.cs:444–522,978–1056,1095–1110,1219–1234,1394–1412,1471–1504,1896–1931` and `Player/CampaignDesk.cs:839–849,1296–1297`.

### Recommended order and acceptance checks

1. **Split the queue, picker and Returns reads.** Keep the capacity and pending-order information used by `RememberBuildRoom`. Verify the queue no longer generates every placement or the ranking while idle. Compare active and waiting rows, funding, shortages, limits and Back after a week change.
2. **Narrow named-state builds and project lookup.** Compare accepted and rejected orders, shared land, queued levels, completion between clicks and priority modifiers. Keep the full ranking for automatic placement.
3. **Avoid obsolete forecasts.** Coalesce superseded selections and skip unchanged rereads only when freshness is proven. Switching A → B → A must never show B or drop an order.
4. **Measure Diplomacy, Buildings, Politics and State next.** Separate time queued, worker time, screen creation and the first complete frame. Compare fresh and repeat visits while paused and running on the same save. Use timing evidence before changing screens that already open quickly.

The strongest evidence concerns the shared construction reader. The available traces do not establish a current seconds-long delay for every listed control or a predicted speedup from these recommendations.


## Delivery checks

The final Budget series included five pairs and ten 3840 × 2160 final PNGs. All ten files had SHA-256 4A1FF8EF1B8D1B0997E5C2CB64327273A4F36D41D1EF984F429F597EA0F84E01. Every player log contained one D3D12 slow-path upload scratch warning before its first navigation record. This establishes the order of the messages. It does not identify a cause for any measured frame delay.

The combined revision ad8c3f9b was integrated in 51fc8d06. Separate native Unity checks using Mono completed 15 navigation events and nine Budget freshness comparisons. An initial navigation attempt stopped after two events with a directory error. The deepest Buildings asset paths exceeded 260 characters. A shorter staging path allowed the check to finish. This packaging workaround and the Mono checks provide no additional IL2CPP timing evidence.

The combined suite recorded 1,551 passes, six known failures and three skips. Five failures matched the historical reference and the sixth had the same flood fixture error on the base. Clock, Earth and Storage checks passed separately. Clock covered 23,660 days and nine save round trips. Earth covered 769 states, 130 nations and four viewports. Storage covered nine tutorials, metadata, transfers, sealed games, rotation and concurrent saves.

## Paused controls

The [earlier trace](before.md) used `3ff0f855`. The [later trace](after.md) used `e7a589fb` with private Saves and State edits. Both run names end in candidate because the launcher used the same role label. Each used the direct static Earth reports layout check with the navigation-response route. The probe clicked visible controls in rail order, skipped setup and tried the Verdict shortcut separately. Each pass contains 17 opens including both Verdict entries and 17 returns. The second pass used the same campaign. The probe checked paused status, unchanged order version and the expected backdrop on each event.

| Time to the settled frame in ms | Earlier first | Later first | Earlier repeat | Later repeat |
|---|---:|---:|---:|---:|
| Saves | 631.872 | 15.725 | 822.664 | 6.933 |
| State | 567.530 | 121.829 | 462.295 | 72.111 |
| Laws | 279.304 | 258.194 | 123.835 | 109.972 |

Opening Saves used to capture the campaign before listing slots. The two snapshot workers took 608.252 and 811.544 ms. The later build read metadata and deferred capture to writes. The State reader spent 318.325 and 366.951 ms in the earlier fork interval. The replacement ownership check rounded to 0.000 ms both times. Choice preparation rose from 8.409 to 33.254 ms on first visit. Buildings also took longer on first visit, from 204.771 to 281.518 ms. These samples do not establish a cause for that increase.

The navigation clock starts immediately before dispatch. Fields ending in Ms are milliseconds. `dispatchMs` covers the handler. `firstFrameMs` ends at the first Unity end-of-frame callback. `visibleMs` accepts the destination or visible progress feedback. `settledFrameMs` requires the expected visit, no busy flag or queued destination and, for Saves, a ready list. Report content must be attached with positive height. Menus use the visit marker. Returns require the desk and atlas control. `maxGapMs` includes the initial interval and subsequent gaps between samples. The limit was 30 seconds or 10,000 frames. These indicators cannot establish physical display time or that every deferred control was usable.

WidePhase Report splits worker queue, work, continuation delay, delay before rendering and synchronous show cost. Missing intervals use -1. Frame indices belong to each player. Nested Refresh and Subphase intervals overlap their enclosing work. Subphase emits readers above 2 ms and instrumented industry choices. Its rest field is elapsed time outside the fork and choices intervals. The extracts retain all navigation, phase and subphase records and completion markers. They omit engine startup, unrelated checks and stack traces.

## Live and storage checks

The [live check](live.md) used `3ff0f855` with the isolated Earth HUD check. During playback the Budget command took 263.676 ms to end of frame and Market took 95.248 ms. Budget used a direct open call and Market used a control submit. HUD mount marks the matching panel after rendering. Step wait includes scheduling and worker work. Clock and Press measure handlers only. The drag test logged 124 samples with a 7.9 ms p99 and 16.2 ms maximum. No matching later live trace is included.

The [separate restore check](restore.md) used the private Saves candidate, a fresh isolated slot directory, the desk route and Earth button checks. It confirmed a full manual save and a return to the paused USA map with matching date and treasury and autosave off. It does not verify every import, sealed-game or file-dialog case.

## Report equality

The standalone .NET checks used seed 1, standard difficulty and a fresh Earth USA or Aurelith Yorsevholm world. Each map contributed a setup record followed by one Laws, capital State, other owned State and foreign State read. The [instrumented reader](LawProbe.md) and [comparison reader](ChangedReports.md) agree on all fields except elapsed time. Each response records compact UTF-8 JSON length and SHA-256. World hashes cover the serialized world capture before and after each read. The rail flag records presence of the rail ownership field. All eight reads per file preserved these checks. This covers those fixtures only.

A separate [optimized Politics and State check](LawCandidate.md) used the same eight report inputs. Its report lengths and hashes, world hashes and rail flags also matched the comparison reader. The standalone timings serve only as diagnostic context.

The [law timers](law-timers.md) record inclusive helper times in milliseconds, call counts and remaining build time by nation index. Earth ran MethodChanges 55 times in 74.6685 ms. Aurelith left 113.3061 ms outside the named helpers. No Unity rendering time is included in the standalone reads.

## Follow-up diagnostic checks

These additional private checks are separate from clean Master timings. Each Unity check used one instrumented Earth USA 4K player. The exact build configuration and full source hashes of those private variants were not recorded in the extracts.

### Artwork and image equality

The [cold artwork trace](artwork.md) measured main-thread image work inside each report mount. The first Buildings visit spent 351.447 ms decoding 102 cache misses during a 387.935 ms mount. Politics (laws) spent 132.829 ms decoding 12 misses during a 164.827 ms mount. Research spent 78.224 ms decoding 33 misses during a 105.912 ms mount. All three repeat visits logged zero misses. These first visits occurred within a single route sequence, so previously shared assets could already be cached.

The decode field includes reading the file. Transform covers image centering and tint, flip covers reversing scanlines, and upload covers CPU texture creation through Apply. Painting bytes count RGBA upload buffers before mipmaps. The slowest key identifies the most expensive single miss.

A [separate pixel check](pixels.md) used `LEDGER_CHECK_PIXELS=1`. Each consumed background decode was compared byte for byte to a fresh decode before transformation. All 110 prepared buffers matched, including 61 in Buildings, 26 in Research, 17 in Market, 5 in Politics and 1 in Budget. The verifiedPixels field counts images. Fallback decodes follow the ordinary path. This intentionally repeats work and cannot measure the speedup or prove final rendered parity.

### Additional interactions and storage

The [live action trace](live-actions.md) completed nine actions after the HUD test. Back returned to the desk in 4.856 ms while the last day was running, then the week advanced from 2 to 3. Selecting a state after pausing took 202.362 ms to confirm. New game confirmed the enabled Start in 1836 control and removal of the old session in 22.597 ms. It did not start a new campaign. Confirmed frame is the first observed frame satisfying the action's state check. The panel field alone can retain the preceding label.

The [partial panel check](panel-partial.md) logged 15 completed events covering a tooltip, Budget tabs, Market and its dropdown, Buildings sorting and search entry. The erase attempt timed out with the focused search field still showing `zzz`. Search deletion and subsequent actions remain unverified by this run. The timeout alone cannot distinguish a synthetic input failure from a player-facing defect.

The [later panel check](panel-complete.md) completed all 18 actions. The wheel moved the Buildings list down and back, with search visible again and final scroll offset zero. After entering `zzz`, the probe dispatched three Backspace key-down and key-up pairs to the focused text editor. End-of-frame values were `zz`, `z` and empty at 1.412, 8.024 and 22.793 ms from the start of deletion. The grouped action confirmed the restored ordered list of 20 rows and no empty-results message at 23.104 ms. The input-event counter stayed at zero, so the check relied on field values, cursor positions and the restored rows. This verifies the synthetic Backspace path. Select All plus Delete and physical keyboard input remain untested by this pass.

The [sealed-game checks](sealed.md) recorded 44 load and import checks plus export naming, snapshot isolation and default policy. They cover opening setup commands, settled difficulty and ordinary campaigns. These storage checks do not exercise native file dialogs. The test operator separately reported that the StorageChecks suite passed. Its console output was not included in these extracts.

## Master functional comparison

[Before](master-before.md) used base 8ed878e61f3cf195ae980ae98420809291bf9d30. [After](master-after.md) used the private changes subsequently committed as 47a4b9f444197b9103f6c4f6ca0a69b12ca96739. Both build logs confirm Windows IL2CPP Master. The nine differing asset sources among 521 C# files matched their respective revisions by SHA-256 after CRLF normalization. Both used the same diagnostic navigation driver. Each extract includes the build configuration, computed PNG hash and navigation log lines.

Both players completed the same 68 ordered actions including repeat visits and returns on paused Earth USA at 3840 × 2160. Both final PNG files had SHA-256 4a1ff8ef1b8d1b0997e5c2cb64327273a4f36d41d1ef984f429f597ea0f84e01. This covers only the final frame. Intermediate states and reference parity remain unproven. Competing workloads prevent speed comparisons.

The [suite comparison](suite.md) recorded 1,551 passes, six failures and three skips under Node v24.22.3 on the edited working tree based on 8ed878e6. Compared with reference 03461e5e, five failures reproduced, one changed and one prior failure cleared. The changed flood scenario also failed on the unmodified base with the same missing supported map or unit fixture message. The suite remains non-green. The extract preserves the summary, seven comparison rows and the separate base error. The original PNGs and full suite output are outside this extract.

## U8 live HUD response and captures

Budget was slower than Market in both measured live HUD samples. The [first run](live.md) took 263.676 ms for Budget and 95.248 ms for Market through end of frame. The [second run](live-actions.md) took 221.921 ms and 169.402 ms respectively. Only these two HUD destinations were sampled this way. These observations cannot establish the slowest action across the game.

The second run included a 159.116 ms step spanning frames 1550–1588 and a 58.985 ms Budget overview read and mount spanning 1588–1598. The step includes the handoff that starts the report. The scopes can overlap and do not sum exactly to the input-to-frame interval. Settlement delay remains open.

The [capture inventory](capture-hashes.md) lists SHA-256 hashes for 68 rail actions (08:17:43.537), 18 panel actions (08:18:30.800), 13 live and extra actions (08:18:52.581) and three Capital captures (08:15:40.523). All were 3840 × 2160. The Capital PNGs matched exactly. Of 34 first and repeat rail pairs, 33 matched byte for byte. Only the Laws opening differed. RGB comparison found two pixels within x=[3794,3797), y=[31,32), with a maximum red-channel difference of one and no green or blue difference. Coordinates start at the top left. Rechecking RGB differences requires the original images. These checks do not establish reference parity.

## Preliminary Master navigation measurements

Four complete pairs of private Windows IL2CPP Master players ran on 21 December 2026 in alternating AB, BA, AB, BA order. A used 8ed878e6 and B used the changes recorded in 47a4b9f4. Each fresh launch used paused Earth 1836 USA at 3840 × 2160, seed 1, difficulty 1, no network, week and day zero. The [action records and log hashes](four-pair-actions.md) retain all 544 included actions in launch order. Each Run header gives pair, role, local start with offset and original player log SHA-256. The player logs themselves are outside this extract. The second Verdict entry in each pass is the rank shortcut.

The intended five-pair trial was interrupted. Pair 5A began about 08:25:00 Pacific. The operator observed another Ledger player starting at 08:25:07 during that launch. The process check canceled 5B. The incomplete pair is excluded in full. The estimates here are preliminary and cannot establish final performance or isolated attribution.

A separate 08:15:40 capture recorded a first Buildings settled frame of 4834.754 ms. The 08:17:43 wide capture recorded 203.666 ms. Those capture paths differ, and neither observation belongs to the four-pair sample. The cause of the long delay remains unresolved. The [two capture records](buildings-outlier.md) preserve the measured fields.

Each cell shows the median before and after in ms, then the median paired difference (after minus before) and faster/tied/slower pair counts. ↑ flags any positive median paired difference for investigation, including very small differences. The difference of the two displayed medians can differ from the paired median. Each Close or Back group first takes the median across matching actions within one launch, so a launch contributes one observation. The largest frame gap covers the interval from dispatch through the settled frame. First and repeat visits share the same player. Four pairs cannot establish tail latency or statistical certainty. This comparison excludes live settlement, image equality checks and the earlier functional runs.

| Visit | Destination or return | Settled frame, ms | Largest gap, ms |
|---|---|---:|---:|
| first | laws | 249.975 → 118.395 (-138.703, 4/0/0) | 120.979 → 66.310 (-61.672, 4/0/0) |
| first | state | 529.401 → 136.916 (-382.486, 4/0/0) | 37.776 → 35.549 (-3.216, 3/0/1) |
| first | buildings | 188.706 → 177.238 (-50.981, 3/0/1) | 105.165 → 49.206 (-56.567, 4/0/0) |
| first | markets | 47.358 → 35.154 (-13.756, 4/0/0) | 38.967 → 24.743 (-14.671, 4/0/0) |
| first | freight | 7.572 → 7.532 (-0.191, 3/0/1) | 7.100 → 7.095 (-0.173, 3/0/1) |
| first | overseas | 28.049 → 27.487 (-1.860, 3/0/1) | 27.607 → 27.075 (-1.840, 3/0/1) |
| first | budget | 52.684 → 45.575 (-7.247, 3/0/1) | 19.303 → 13.213 (-6.295, 4/0/0) |
| first | workforce | 53.375 → 58.493 (+3.990, 1/0/3) ↑ | 17.891 → 17.726 (-0.394, 4/0/0) |
| first | population | 105.739 → 65.596 (-41.748, 4/0/0) | 58.548 → 38.561 (-21.738, 4/0/0) |
| first | radicals | 35.811 → 12.191 (-23.620, 3/0/1) | 10.848 → 7.995 (-2.477, 3/0/1) |
| first | research | 158.005 → 46.400 (-119.791, 4/0/0) | 101.720 → 27.102 (-76.084, 4/0/0) |
| first | verdict | 12.409 → 9.993 (-2.181, 4/0/0) | 11.750 → 9.591 (-1.716, 4/0/0) |
| first | log | 11.174 → 8.825 (-2.381, 3/0/1) | 10.555 → 8.446 (-2.169, 3/0/1) |
| first | gazette | 12.540 → 9.816 (-2.708, 4/0/0) | 11.954 → 9.441 (-2.430, 4/0/0) |
| first | saves | 564.677 → 14.184 (-549.906, 4/0/0) | 61.421 → 13.386 (-47.551, 4/0/0) |
| first | menu | 2.285 → 2.209 (-0.134, 3/0/1) | 2.285 → 2.209 (-0.134, 3/0/1) |
| first | rank | 8.294 → 8.022 (-0.498, 3/0/1) | 7.809 → 7.598 (-0.407, 3/0/1) |
| first | all Close | 3.340 → 2.889 (-0.524, 4/0/0) | 3.340 → 2.889 (-0.524, 4/0/0) |
| first | all Back | 3.093 → 2.691 (-0.439, 4/0/0) | 3.093 → 2.691 (-0.439, 4/0/0) |
| repeat | laws | 118.835 → 38.245 (-80.590, 4/0/0) | 10.135 → 9.043 (-0.999, 4/0/0) |
| repeat | state | 670.587 → 77.844 (-564.675, 4/0/0) | 14.899 → 9.028 (-6.050, 3/0/1) |
| repeat | buildings | 21.788 → 22.276 (+0.698, 1/0/3) ↑ | 21.310 → 21.836 (+0.744, 1/0/3) ↑ |
| repeat | markets | 30.015 → 30.885 (-0.659, 2/0/2) | 21.587 → 22.445 (+0.069, 2/0/2) ↑ |
| repeat | freight | 7.114 → 7.718 (+0.597, 0/0/4) ↑ | 6.653 → 6.971 (+0.318, 1/0/3) ↑ |
| repeat | overseas | 8.780 → 9.495 (+0.727, 0/0/4) ↑ | 8.334 → 8.864 (+0.537, 0/0/4) ↑ |
| repeat | budget | 9.962 → 10.910 (+0.888, 1/0/3) ↑ | 9.511 → 10.224 (+0.680, 1/0/3) ↑ |
| repeat | workforce | 39.284 → 49.476 (+8.011, 0/0/4) ↑ | 9.858 → 11.588 (+1.474, 0/0/4) ↑ |
| repeat | population | 34.489 → 35.539 (+1.066, 2/0/2) ↑ | 9.428 → 8.359 (-1.092, 3/0/1) |
| repeat | radicals | 12.139 → 12.208 (+0.070, 1/0/3) ↑ | 7.943 → 8.000 (+0.057, 1/0/3) ↑ |
| repeat | research | 28.999 → 28.686 (-0.337, 3/0/1) | 16.474 → 16.062 (-0.324, 3/0/1) |
| repeat | verdict | 9.854 → 9.479 (-0.414, 3/0/1) | 9.377 → 8.918 (-0.459, 3/0/1) |
| repeat | log | 7.285 → 7.469 (+0.183, 1/0/3) ↑ | 6.661 → 6.961 (+0.211, 2/0/2) ↑ |
| repeat | gazette | 7.927 → 7.943 (+0.221, 2/0/2) ↑ | 7.411 → 7.352 (+0.181, 2/0/2) ↑ |
| repeat | saves | 502.416 → 9.457 (-487.370, 4/0/0) | 27.808 → 6.341 (-21.467, 4/0/0) |
| repeat | menu | 2.510 → 2.226 (-0.232, 3/0/1) | 2.510 → 2.226 (-0.232, 3/0/1) |
| repeat | rank | 8.593 → 8.386 (-0.020, 2/0/2) | 8.218 → 7.963 (-0.031, 2/0/2) |
| repeat | all Close | 2.912 → 2.969 (+0.057, 1/0/3) ↑ | 2.912 → 2.969 (+0.057, 1/0/3) ↑ |
| repeat | all Back | 3.242 → 2.868 (-0.136, 2/0/2) | 3.242 → 2.868 (-0.136, 2/0/2) |

## Workforce follow-up

Revision bae4efda followed the four preliminary pairs. Repeat Workforce visits took longer to settle in all four candidate runs, with a median paired increase of 8.011 ms. This prompted a review of repeated work. The reader rebuilt the same unfiltered report even when the campaign, displayed day and orders were unchanged. The follow-up reuses a read-only report for that case. Selected states and automatic refreshes still take the fresh read path. Each session receives its own cache.

The isolated check used an extracted CampaignDesk reader with simulated campaign data and rendering. The source file had SHA-256 24575290f35437ea4ec2fd5d9df0818bb2b56f9c4bfa2024c2ec48714e63f8f5. The recorded result was “PASS workforce reuse, selection, day, orders, session replacement, stale retries and cancellation”. This tests reader behavior only. The four pairs predate the follow-up and cannot show its effect on player latency. Unity rendering, visual checks and matched follow-up measurements require separate evidence.

A separate Workforce functional run at 08:47:52.225 Pacific on 21 December 2026 completed all 68 navigation actions in order, including both Workforce visits, and reached the static interface completion marker. The original player log SHA-256 was 0a1759a81c6dd8f40d4d20926caa1184ddf8f5adec88421c88dcfae59fe214ef. The 3840 × 2160 final PNG matched the earlier Master baseline SHA-256 4a1ff8ef1b8d1b0997e5c2cb64327273a4f36d41d1ef984f429f597ea0f84e01. This confirms the final frame only. No speed claim follows from this single launch.

## Workforce follow-up paired measurements

Five pairs of private Windows IL2CPP Master players ran on 21 December 2026 in alternating AB, BA, AB, BA, AB order. A used 8ed878e6 and B used bae4efda including the Workforce change. This comparison includes all candidate changes and cannot isolate the effect of Workforce reuse alone. These five pairs are independent of the preliminary four-pair sample above and are not pooled with it. Each fresh launch used paused Earth 1836 USA at 3840 × 2160, seed 1, difficulty 1, no network, week and day zero. The [action records and log hashes](workforce-actions.md) retain all 680 actions in launch order. Each Run header gives pair, role, local start with offset and original player log SHA-256. The player logs themselves are outside this extract. The second Verdict entry in each pass is the rank shortcut.

Each cell shows the median before and after in ms, then the median paired difference (after minus before) and faster/tied/slower pair counts. ↑ flags any positive median paired difference for investigation, including very small differences. The difference of the two displayed medians can differ from the paired median. Each Close or Back group first takes the median across matching actions within one launch, so a launch contributes one observation. The largest frame gap covers the interval from dispatch through the settled frame. First and repeat visits share the same player. Five pairs cannot establish tail latency or statistical certainty. This comparison excludes live settlement, image equality checks and the earlier functional runs.

| Visit | Destination or return | Settled frame, ms | Largest gap, ms |
|---|---|---:|---:|
| first | laws | 236.426 → 117.498 (-117.180, 5/0/0) | 115.861 → 57.775 (-57.390, 5/0/0) |
| first | state | 484.869 → 118.744 (-375.234, 5/0/0) | 33.708 → 34.698 (+0.049, 2/0/3) ↑ |
| first | buildings | 165.505 → 193.267 (+28.908, 1/0/4) ↑ | 93.543 → 49.284 (-44.613, 5/0/0) |
| first | markets | 45.241 → 33.621 (-8.704, 5/0/0) | 36.869 → 25.295 (-12.810, 5/0/0) |
| first | freight | 7.616 → 7.649 (+0.097, 2/0/3) ↑ | 7.198 → 7.192 (+0.101, 2/0/3) ↑ |
| first | overseas | 26.153 → 25.807 (+1.334, 1/0/4) ↑ | 25.744 → 25.427 (+1.233, 1/0/4) ↑ |
| first | budget | 48.151 → 46.759 (-1.306, 3/0/2) | 18.866 → 13.286 (-5.452, 5/0/0) |
| first | workforce | 50.778 → 51.369 (-0.031, 3/0/2) | 17.434 → 17.249 (-0.185, 4/0/1) |
| first | population | 65.162 → 62.168 (-4.700, 4/0/1) | 40.070 → 37.142 (-4.671, 4/0/1) |
| first | radicals | 34.338 → 12.585 (-0.055, 3/0/2) | 9.289 → 8.301 (-0.092, 3/0/2) |
| first | research | 101.822 → 91.220 (-10.602, 4/0/1) | 58.979 → 48.541 (-11.925, 5/0/0) |
| first | verdict | 10.104 → 9.320 (-0.372, 4/0/1) | 9.633 → 8.919 (-0.279, 4/0/1) |
| first | log | 9.427 → 8.903 (-0.805, 4/0/1) | 8.997 → 8.504 (-0.764, 4/0/1) |
| first | gazette | 10.463 → 9.782 (-0.371, 4/0/1) | 10.065 → 9.388 (-0.354, 4/0/1) |
| first | saves | 565.194 → 14.584 (-550.494, 5/0/0) | 57.587 → 13.408 (-44.179, 5/0/0) |
| first | menu | 2.227 → 2.406 (+0.067, 2/0/3) ↑ | 2.227 → 2.406 (+0.067, 2/0/3) ↑ |
| first | rank | 8.256 → 8.258 (+0.459, 1/0/4) ↑ | 7.815 → 7.813 (+0.461, 1/0/4) ↑ |
| first | all Close | 3.010 → 2.986 (+0.040, 2/0/3) ↑ | 3.010 → 2.986 (+0.040, 2/0/3) ↑ |
| first | all Back | 2.814 → 3.102 (+0.273, 1/0/4) ↑ | 2.814 → 3.102 (+0.273, 1/0/4) ↑ |
| repeat | laws | 113.320 → 42.632 (-70.911, 5/0/0) | 9.486 → 9.239 (-0.035, 3/0/2) |
| repeat | state | 590.922 → 71.269 (-519.653, 5/0/0) | 16.894 → 8.766 (-7.821, 5/0/0) |
| repeat | buildings | 20.917 → 22.175 (+1.334, 0/0/5) ↑ | 20.461 → 21.741 (+1.349, 0/0/5) ↑ |
| repeat | markets | 29.695 → 29.616 (-0.344, 3/0/2) | 21.355 → 21.168 (-0.353, 3/0/2) |
| repeat | freight | 6.818 → 7.360 (+0.575, 1/0/4) ↑ | 6.400 → 6.899 (+0.526, 1/0/4) ↑ |
| repeat | overseas | 8.608 → 8.636 (+0.112, 1/0/4) ↑ | 8.186 → 8.223 (+0.079, 1/0/4) ↑ |
| repeat | budget | 9.574 → 9.577 (-0.135, 3/0/2) | 9.204 → 9.045 (-0.367, 3/0/2) |
| repeat | workforce | 39.053 → 9.347 (-29.803, 5/0/0) | 10.067 → 8.956 (-0.933, 4/0/1) |
| repeat | population | 28.938 → 33.743 (+0.709, 1/0/4) ↑ | 7.924 → 8.170 (+0.166, 1/0/4) ↑ |
| repeat | radicals | 12.086 → 12.532 (+0.662, 2/0/3) ↑ | 7.839 → 7.933 (+0.094, 2/0/3) ↑ |
| repeat | research | 28.499 → 28.497 (-0.002, 3/0/2) | 15.909 → 15.757 (-0.468, 3/0/2) |
| repeat | verdict | 9.065 → 9.634 (+0.565, 1/0/4) ↑ | 8.633 → 9.185 (+0.535, 1/0/4) ↑ |
| repeat | log | 7.482 → 7.658 (+0.323, 1/0/4) ↑ | 7.156 → 7.236 (+0.172, 2/0/3) ↑ |
| repeat | gazette | 7.566 → 7.707 (+0.194, 2/0/3) ↑ | 7.065 → 7.276 (+0.183, 2/0/3) ↑ |
| repeat | saves | 790.382 → 6.778 (-783.632, 5/0/0) | 31.092 → 5.975 (-25.263, 5/0/0) |
| repeat | menu | 2.514 → 2.171 (-0.368, 3/0/2) | 2.514 → 2.171 (-0.368, 3/0/2) |
| repeat | rank | 8.017 → 8.327 (-0.052, 3/0/2) | 7.590 → 7.847 (-0.005, 3/0/2) |
| repeat | all Close | 2.688 → 2.865 (+0.177, 2/0/3) ↑ | 2.688 → 2.865 (+0.177, 2/0/3) ↑ |
| repeat | all Back | 2.875 → 2.730 (-0.204, 3/0/2) | 2.875 → 2.730 (-0.204, 3/0/2) |

## Buildings and Population reader experiments

Two standalone .NET 8 probes used standard new games with seed 1, Earth USA and Aurelith Yorsevholm. The probes recorded opening reports with no settlement. A concurrent compile makes the elapsed times unsuitable for speed comparisons. These checks cover generated diagnostic readers only. The logs do not establish exact production revisions, Unity behavior or savings during gameplay.

The [Buildings records](buildings-probe.md) cover four rounds per map, alternating mode order 0/1/2 and 2/1/0. Mode 0 used the original directory, mode 1 added counters, and mode 2 reused requirement lookups within a directory by method, group and row ID. Each result received a separate cloned requirements array. All 24 compact UTF-8 JSON reports matched their map's first result byte for byte. Each read preserved the captured world hash. Earth reused 1,688 of 1,835 lookups per instrumented cache round and Aurelith reused 324 of 571. These counts do not prove the key sufficient for every campaign. Calls and Hits count requirement lookups and reuse. Count measures distinct array references. PlateCalls counts enclosing method-plate calls. The platesMs and reachMs timers overlap. Mode 0 has no internal counters. The alloc field counts current-thread allocated bytes during the read and bytes measures serialized output length.

The [Population records](population-probe.md) cover one warm-up and six measured pairs per map, alternating full and compact order. The compact reader omitted the households array. The probe checked food and unemployment data and required the array only in full responses. After removing households from the full response, the remaining compact JSON matched exactly in every pair. This is conditional equality. A consumer needing households would receive different data. The world capture hashes matched before and after each map's series. Here bytes measures current-thread allocations during the read. The offline check excludes warm-up from allocation medians. In both probes ms is elapsed reader time in milliseconds and sha256 identifies the compared JSON.

The [implemented Population reader check](population-actual.md) called the default report and the omitHouseholds option directly on the same two opening fixtures. It repeated the same warm-up and six alternating pairs per map. After household removal, all 28 read hashes matched the corresponding generated-probe records, with unchanged captured worlds for both maps. This establishes equivalence of retained fields on those fixtures only.

A separate simulated dispatch test returned “PASS Population omission, refresh, filters, census, deferred dispatch and order retries”. This checks routing with stand-ins for session and rendering. It does not establish Unity frame latency, physical input behavior or visual equivalence.

## Population follow-up paired measurements

Five pairs of private Windows IL2CPP Master players ran on 21 December 2026 in alternating AB, BA, AB, BA, AB order. A used 8ed878e6 and B used b636f174. These pairs compare all candidate changes against the original base. The earlier four-pair and Workforce series used separate launches. Their baselines and runtime conditions can differ, so comparing candidate medians across those series cannot isolate the separate effects of report scheduling and Population changes. There was no separate priority-only timing series. No samples were pooled. Each fresh launch used paused Earth 1836 USA at 3840 × 2160, seed 1, difficulty 1, no network, week and day zero. The [action records and log hashes](population-actions.md) retain all 680 actions in launch order. Each Run header gives pair, role, local start with offset and original player log SHA-256. The player logs themselves are outside this extract. The second Verdict entry in each pass is the rank shortcut.

Each cell shows the median before and after in ms, then the median paired difference (after minus before) and faster/tied/slower pair counts. ↑ flags any positive median paired difference for investigation, including very small differences. The difference of the two displayed medians can differ from the paired median. Each Close or Back group first takes the median across matching actions within one launch, so a launch contributes one observation. The largest frame gap covers the interval from dispatch through the settled frame. First and repeat visits share the same player. Five pairs cannot establish tail latency or statistical certainty. This comparison excludes live settlement, image equality checks and the earlier functional runs.

| Visit | Destination or return | Settled frame, ms | Largest gap, ms |
|---|---|---:|---:|
| first | laws | 234.063 → 106.254 (-127.809, 5/0/0) | 118.603 → 58.211 (-59.715, 5/0/0) |
| first | state | 499.240 → 146.976 (-352.240, 5/0/0) | 33.847 → 34.432 (+0.012, 2/0/3) ↑ |
| first | buildings | 171.288 → 130.761 (-46.053, 5/0/0) | 96.177 → 51.548 (-47.845, 5/0/0) |
| first | markets | 45.227 → 33.256 (-11.971, 4/0/1) | 36.878 → 24.781 (-12.097, 5/0/0) |
| first | freight | 7.186 → 7.058 (+0.018, 2/0/3) ↑ | 6.787 → 6.649 (-0.032, 3/0/2) |
| first | overseas | 26.183 → 26.078 (-0.316, 3/0/2) | 25.758 → 25.660 (-0.305, 3/0/2) |
| first | budget | 48.121 → 130.828 (+77.873, 1/0/4) ↑ | 18.903 → 12.855 (-5.176, 4/0/1) |
| first | workforce | 50.112 → 54.267 (+3.452, 1/0/4) ↑ | 16.737 → 16.956 (+0.264, 2/0/3) ↑ |
| first | population | 76.656 → 57.643 (-9.850, 5/0/0) | 51.639 → 36.821 (-5.636, 4/0/1) |
| first | radicals | 14.717 → 12.004 (-1.913, 4/0/1) | 9.722 → 7.806 (-1.916, 4/0/1) |
| first | research | 145.451 → 38.327 (-107.124, 5/0/0) | 89.549 → 25.768 (-61.622, 5/0/0) |
| first | verdict | 15.309 → 9.572 (-6.517, 4/0/1) | 11.117 → 9.191 (-2.678, 4/0/1) |
| first | log | 10.851 → 8.495 (-2.316, 5/0/0) | 10.256 → 8.120 (-2.042, 5/0/0) |
| first | gazette | 11.144 → 9.536 (-2.348, 5/0/0) | 10.614 → 9.168 (-2.162, 5/0/0) |
| first | saves | 514.699 → 13.585 (-501.090, 5/0/0) | 63.260 → 12.881 (-50.684, 5/0/0) |
| first | menu | 2.360 → 2.233 (-0.181, 4/0/1) | 2.360 → 2.233 (-0.181, 4/0/1) |
| first | rank | 8.267 → 7.948 (-0.599, 5/0/0) | 7.818 → 7.535 (-0.552, 5/0/0) |
| first | all Close | 2.810 → 2.846 (+0.036, 2/0/3) ↑ | 2.810 → 2.846 (+0.036, 2/0/3) ↑ |
| first | all Back | 2.844 → 2.534 (-0.342, 5/0/0) | 2.844 → 2.534 (-0.342, 5/0/0) |
| repeat | laws | 105.355 → 38.132 (-67.223, 5/0/0) | 9.495 → 8.936 (-0.301, 5/0/0) |
| repeat | state | 439.927 → 75.373 (-375.289, 5/0/0) | 16.417 → 8.769 (-7.648, 5/0/0) |
| repeat | buildings | 20.153 → 21.221 (+1.068, 1/0/4) ↑ | 19.792 → 20.784 (+0.992, 1/0/4) ↑ |
| repeat | markets | 29.989 → 28.703 (-2.918, 4/0/1) | 21.659 → 20.311 (-2.932, 4/0/1) |
| repeat | freight | 7.121 → 6.692 (-0.629, 4/0/1) | 6.707 → 6.274 (-0.538, 5/0/0) |
| repeat | overseas | 8.729 → 8.467 (-0.202, 4/0/1) | 8.354 → 8.064 (-0.113, 4/0/1) |
| repeat | budget | 10.451 → 12.503 (+2.052, 1/0/4) ↑ | 10.020 → 12.173 (+1.110, 1/0/4) ↑ |
| repeat | workforce | 39.158 → 11.557 (-27.723, 5/0/0) | 9.940 → 10.701 (+0.618, 2/0/3) ↑ |
| repeat | population | 28.758 → 25.009 (-3.600, 3/0/2) | 7.829 → 7.962 (+0.193, 2/0/3) ↑ |
| repeat | radicals | 11.767 → 11.795 (-0.085, 3/0/2) | 7.571 → 7.598 (-0.047, 3/0/2) |
| repeat | research | 27.865 → 28.290 (+1.099, 1/0/4) ↑ | 15.387 → 15.241 (-0.146, 3/0/2) |
| repeat | verdict | 8.867 → 9.073 (+0.092, 2/0/3) ↑ | 8.471 → 8.317 (-0.289, 3/0/2) |
| repeat | log | 7.067 → 7.148 (+0.081, 2/0/3) ↑ | 6.675 → 6.610 (-0.045, 3/0/2) |
| repeat | gazette | 7.257 → 7.308 (+0.131, 2/0/3) ↑ | 6.871 → 6.923 (+0.111, 2/0/3) ↑ |
| repeat | saves | 446.352 → 6.415 (-439.830, 5/0/0) | 51.912 → 5.755 (-46.244, 5/0/0) |
| repeat | menu | 2.314 → 2.072 (-0.242, 4/0/1) | 2.314 → 2.072 (-0.242, 4/0/1) |
| repeat | rank | 7.971 → 7.767 (-0.204, 3/0/2) | 7.541 → 7.446 (-0.095, 3/0/2) |
| repeat | all Close | 2.724 → 2.637 (-0.087, 3/0/2) | 2.724 → 2.637 (-0.087, 3/0/2) |
| repeat | all Back | 2.784 → 2.521 (-0.444, 5/0/0) | 2.784 → 2.521 (-0.444, 5/0/0) |

## First Budget opening before the Budget revision

Three [instrumented first visits](budget-attribution.md) used b636f174 on paused Earth USA before the Budget changes. A concurrent compile makes them unsuitable for estimating release performance. All three missed the report cache. The Budget reader occupied 59.7914, 28.2180 and 30.2700 ms of the respective 59.9667, 28.3439 and 30.4058 ms inspection intervals. The separate clone took 5.1526, 1.8748 and 1.8995 ms. This localized most inspection work to the Budget reader.

Each launch retains the worker and navigation lines. The report timer includes nested reader intervals, so adding them would double count work. The .NET generation-zero collection counter stayed at 65, 66 and 64 respectively across each launch's sampled boundaries. These counters do not measure allocated bytes or exclude all garbage collection effects. Separate standalone allocation checks follow.

## Budget report and allocation checks

The [standalone .NET 8 records](budget-verified.md) cover 28 reads on fresh standard Earth USA and Aurelith Yorsevholm campaigns, seed 1, without advancing the clock. Each map had one full report comparison and six overview pairs. Overview order alternated, original first in even pairs. The table excludes pair zero as warm-up. Each allocation figure is a median of five current-thread measurements in bytes. Read and deep-clone costs were measured separately. JSON length is the serialized UTF-8 size before normalization. Recorded ms and cloneMs are diagnostic elapsed times only.

| Map | Read, original | Read, candidate | Clone, original | Clone, candidate | JSON, original | JSON, candidate |
|---|---:|---:|---:|---:|---:|---:|
| earth1836 | 6,535,312 | 718,088 | 2,078,240 | 375,504 | 97,756 | 20,873 |
| aurelith | 861,232 | 341,592 | 356,160 | 179,848 | 16,049 | 8,037 |

Both full reports matched their respective originals byte for byte. For overview reads, both versions omitted returns. The candidate additionally omitted books.coming, books.sites and, where present, the finance fields banks, exchange, neighbours, pins and cards. The probe checked their absence in the candidate and removed them from the original before comparing the remaining JSON. The sha256 field identifies that comparison payload. The compact flag selects the candidate reader. All copies passed deep equality and the serialized world hash stayed unchanged. These checks cover the opening fixtures. They cannot establish rendering correctness or player latency.

## Budget candidate functional checks

The [three functional runs and suite comparison](budget-functional.md) cover 020055c9 on 21 December 2026. Each player exited with code zero. The first two checks used paused Earth USA. These runs do not establish a speedup.

- Nine Budget comparisons matched fresh reads across order versions 0, 1 and 2. Capital used the full report. Overview compared retained fields after checking expected omissions. The checks included interrupted navigation, Pause All, Resume All and Buildings directory reuse after opening a site, going Back and reopening.
- Fifteen navigation events covered first and repeat visits, rapid Budget–Market–Buildings switching, Back during Budget and Close during Buildings. Capital showed Investors and Overview showed National Revenue.
- The live player logged 113 drag frames, 121 samples, a 7.4 ms p99 and a 15.4 ms maximum. It confirmed Pause and Run, two treasury changes in one live step, Market, weekly refresh, Food and paused Goods. This single sequence does not characterize all input latency.
- All three logs reported a nonfatal D3D12 info queue query failure and a 128 MiB upload scratch threshold warning. The driver reported possible mid-frame flushes. Their contribution to latency remains unknown.

The Node suite at 020055c9 and the earlier working-tree run based on 8ed878e6 had identical targets, all 1,560 result records and failure classifications. Both recorded 1,551 passes, six failures and three skips. The [earlier comparison](suite.md) details the five known failures and matched base flood fixture. Only the revision and edited file list differed in the suite documents. The extract includes SHA-256 of each ordered rows array encoded as compact UTF-8 JSON with sorted object keys, plus the original player log hashes. The original full logs and suite documents are outside the extract.

## Budget follow-up paired measurements

Five pairs of private Windows IL2CPP Master players ran on 21 December 2026 in alternating AB, BA, AB, BA, AB order. A used 8ed878e6 and B used 020055c9. These pairs compare all candidate changes against the original base. The earlier four-pair, Workforce and Population series used separate launches. Their baselines and runtime conditions can differ, so comparing candidate medians across those series cannot isolate the incremental effect of the Budget change. No samples were pooled. Each fresh launch used paused Earth 1836 USA at 3840 × 2160, seed 1, difficulty 1, no network, week and day zero. The [action records and log hashes](budget-actions.md) retain all 680 actions in launch order. Each Run header gives pair, role, local start with offset and original player log SHA-256. The player logs themselves are outside this extract. The second Verdict entry in each pass is the rank shortcut.

Each cell shows the median before and after in ms, then the median paired difference (after minus before) and faster/tied/slower pair counts. ↑ flags any positive median paired difference for investigation, including very small differences. The difference of the two displayed medians can differ from the paired median. Each Close or Back group first takes the median across matching actions within one launch, so a launch contributes one observation. The largest frame gap covers the interval from dispatch through the settled frame. First and repeat visits share the same player. Five pairs cannot establish tail latency or statistical certainty. This comparison excludes live settlement, image equality checks and the earlier functional runs.

| Visit | Destination or return | Settled frame, ms | Largest gap, ms |
|---|---|---:|---:|
| first | laws | 198.975 → 115.572 (-91.314, 5/0/0) | 118.330 → 57.893 (-60.437, 5/0/0) |
| first | state | 517.516 → 129.054 (-388.462, 5/0/0) | 33.857 → 33.597 (-0.781, 3/0/2) |
| first | buildings | 164.448 → 133.045 (-35.026, 3/0/2) | 92.660 → 46.699 (-45.867, 5/0/0) |
| first | markets | 42.423 → 33.033 (-8.996, 4/0/1) | 34.185 → 24.344 (-9.841, 5/0/0) |
| first | freight | 7.106 → 7.211 (+0.155, 2/0/3) ↑ | 6.704 → 6.826 (+0.157, 2/0/3) ↑ |
| first | overseas | 25.501 → 26.063 (-0.535, 3/0/2) | 25.174 → 25.694 (-0.555, 3/0/2) |
| first | budget | 47.915 → 29.841 (-18.535, 4/0/1) | 18.250 → 13.113 (-5.815, 4/0/1) |
| first | workforce | 50.663 → 57.666 (+5.102, 2/0/3) ↑ | 17.189 → 17.241 (+0.749, 2/0/3) ↑ |
| first | population | 113.490 → 56.475 (-34.512, 4/0/1) | 36.846 → 36.457 (-0.458, 5/0/0) |
| first | radicals | 12.760 → 11.888 (-0.422, 5/0/0) | 8.483 → 7.702 (-0.392, 5/0/0) |
| first | research | 72.049 → 41.561 (-33.242, 4/0/1) | 59.097 → 27.666 (-32.867, 5/0/0) |
| first | verdict | 9.324 → 9.167 (-0.113, 4/0/1) | 8.843 → 8.809 (-0.056, 3/0/2) |
| first | log | 8.532 → 9.038 (+0.176, 2/0/3) ↑ | 8.126 → 8.677 (+0.471, 2/0/3) ↑ |
| first | gazette | 10.325 → 10.437 (+0.112, 2/0/3) ↑ | 9.565 → 9.958 (+0.393, 2/0/3) ↑ |
| first | saves | 544.415 → 13.945 (-531.109, 5/0/0) | 39.707 → 13.041 (-26.930, 4/0/1) |
| first | menu | 2.194 → 2.056 (-0.138, 3/0/2) | 2.194 → 2.056 (-0.138, 3/0/2) |
| first | rank | 7.926 → 7.988 (+0.299, 1/0/4) ↑ | 7.524 → 7.637 (+0.225, 1/0/4) ↑ |
| first | all Close | 2.871 → 2.718 (-0.014, 3/0/2) | 2.871 → 2.718 (-0.014, 3/0/2) |
| first | all Back | 2.713 → 2.607 (-0.129, 3/0/2) | 2.713 → 2.607 (-0.129, 3/0/2) |
| repeat | laws | 101.494 → 38.187 (-63.307, 5/0/0) | 9.074 → 8.966 (-0.300, 3/0/2) |
| repeat | state | 621.380 → 62.896 (-558.625, 5/0/0) | 11.738 → 8.540 (-2.717, 5/0/0) |
| repeat | buildings | 20.617 → 20.904 (+1.267, 1/0/4) ↑ | 20.001 → 20.567 (+1.233, 1/0/4) ↑ |
| repeat | markets | 29.038 → 28.553 (-0.455, 3/0/2) | 20.640 → 20.170 (-0.431, 3/0/2) |
| repeat | freight | 6.795 → 6.851 (-0.049, 3/0/2) | 6.401 → 6.454 (-0.032, 3/0/2) |
| repeat | overseas | 8.234 → 8.261 (+0.027, 2/0/3) ↑ | 7.892 → 7.906 (+0.014, 2/0/3) ↑ |
| repeat | budget | 9.399 → 9.111 (-0.288, 3/0/2) | 9.027 → 8.781 (-0.246, 3/0/2) |
| repeat | workforce | 34.624 → 9.512 (-25.420, 5/0/0) | 9.579 → 9.071 (-0.755, 4/0/1) |
| repeat | population | 28.794 → 24.678 (-4.116, 4/0/1) | 7.884 → 7.956 (+0.199, 1/0/4) ↑ |
| repeat | radicals | 11.960 → 11.693 (+0.379, 1/0/4) ↑ | 7.784 → 7.416 (+0.076, 1/0/4) ↑ |
| repeat | research | 28.240 → 27.184 (-1.758, 3/0/2) | 15.714 → 14.692 (-0.766, 4/0/1) |
| repeat | verdict | 9.013 → 9.113 (+0.297, 1/0/4) ↑ | 8.602 → 8.442 (+0.108, 2/0/3) ↑ |
| repeat | log | 7.273 → 6.917 (+0.094, 2/0/3) ↑ | 6.866 → 6.419 (-0.161, 3/0/2) |
| repeat | gazette | 7.742 → 7.326 (-0.166, 3/0/2) | 7.295 → 6.718 (-0.526, 3/0/2) |
| repeat | saves | 454.052 → 6.520 (-447.532, 5/0/0) | 67.591 → 5.810 (-62.297, 5/0/0) |
| repeat | menu | 2.105 → 1.906 (-0.069, 3/0/2) | 2.105 → 1.906 (-0.069, 3/0/2) |
| repeat | rank | 7.819 → 7.914 (-0.045, 3/0/2) | 7.428 → 7.357 (-0.075, 4/0/1) |
| repeat | all Close | 2.711 → 2.560 (-0.173, 3/0/2) | 2.711 → 2.560 (-0.173, 3/0/2) |
| repeat | all Back | 2.569 → 2.437 (-0.077, 3/0/2) | 2.569 → 2.437 (-0.077, 3/0/2) |

## Live report diagnostics and Treasury evidence

Three exploratory Windows Mono launches used the diagnostic build from 52d03a0b. The [phase records and separate Treasury proof](live-treasury.md) retain the original player log hashes and stopwatch counters. These were functional diagnostic runs outside the paired timing protocol. They cannot establish release speed.

Budget opened by command and Market by a synthetic button submit. The clock started immediately before the command or submit. All six requests began while a simulation worker was active. The first end-of-frame observation found the opening label visible with the previous panel still present. The next columns distinguish the start of synchronous report rendering, its duration and the end of the frame containing the mounted report. These are Unity callbacks, not physical mouse-to-monitor measurements.

| Run and route | First feedback frame, ms | Worker remaining, ms | Command to mount start, ms | Mount duration, ms | Command to mounted frame, ms |
|---|---:|---:|---:|---:|---:|
| 1 Budget | 9.214 | 219.209 | 281.169 | 69.150 | 362.061 |
| 1 Market | 3.878 | 61.801 | 95.695 | 62.758 | 169.277 |
| 2 Budget | 8.181 | 179.407 | 233.263 | 62.811 | 305.738 |
| 2 Market | 4.000 | 0.978 | 33.320 | 46.236 | 89.774 |
| 3 Budget | 6.441 | 174.205 | 227.265 | 62.433 | 300.102 |
| 3 Market | 5.200 | 7.066 | 38.669 | 47.060 | 95.334 |

Each launch used a monotonic stopwatch at 10,000,000 ticks per second. Subtract the input tick from the matching step's done tick and divide by 10,000 for the remaining worker interval in milliseconds. That interval lies inside the command-to-mount window. The step started before input. Adding the full step duration to elapsed report time would double count overlapping work. The interval after worker completion includes continuation, acceptance and report preparation. These runs do not isolate each cause of delay.

A fourth launch separately recorded three 3840 × 2160 captures with the campaign paused on day 15. The Treasury button changed from Hand it over to Take control and back to Hand it over as the order version advanced from 2 to 3 to 4. The log in the retained evidence matched the launch log byte for byte. This checks a reversible pending choice without another day passing. It does not prove settlement, whole-frame identity or visual parity. The capture hashes are in the extract. Image review requires the original PNGs.

## Settled-frame distribution for the Budget series

For the five Budget pairs alone, the nearest-rank 95th percentile of settled frame time was **442.849 ms for A** and **99.226 ms for B**. This is observation 323 in each sorted set of 340 actions, including first and repeat opens and returns. Each role had five launches of the same 68-action sequence. The statistic describes this action mix only. It is neither a per-route percentile nor an estimate from 340 independent launches. The diagnostic and proof runs above are excluded.

## Offline check

Use Python 3.10 or later from this report directory. This reads only the extracts. It checks sample counts, completion and report equality. Expect two sets of 68 actions, eight matching report reads, 110 matching images, nine live actions, 15 panel events before timeout, 18 on the successful retry and 44 storage checks. A missing or malformed sample should stop the check.

```python
from pathlib import Path
import json
def rows(name):
    return Path(name + ".md").read_text(encoding="utf-8").splitlines()[3:-1]
for name in ("before", "after"):
    data = rows(name)
    actions = [s for s in data if s.startswith("Navigation ") and "firstFrameMs=" in s]
    assert len(actions) == 68 and "Navigation wide completed events=68" in data
    assert "Desktop static interface checked" in data
    for line in actions:
        fields = dict(x.split("=") for x in line.split()[2:])
        assert float(fields["settledFrameMs"]) >= float(fields["firstFrameMs"]) >= 0
    print(name, len(actions))
def reports(name):
    data = [json.loads(s) for s in rows(name)]
    assert len(data) == 10
    assert sum("panel" in r for r in data) == 8
    for r in data:
        if "panel" in r:
            assert r.pop("elapsedMs") >= 0 and not r["changed"]
            assert r["worldBefore"] == r["worldAfter"] and r["railBefore"] == r["railAfter"]
    return data
assert reports("LawProbe") == reports("ChangedReports")
assert reports("LawCandidate") == reports("ChangedReports")
print("8 matching report reads")
for name in ("artwork", "pixels"):
    data = rows(name)
    assert "Navigation wide completed events=68" in data
    assert "Desktop static interface checked" in data
    reports_seen = [dict(x.split("=", 1) for x in line.split()[2:])
                    for line in data if line.startswith("WidePhase Report ")]
    if name == "artwork":
        for panel, ms in (("laws",132.829), ("buildings",351.447), ("research",78.224)):
            visits = [r for r in reports_seen if r["source"] == panel]
            assert [float(v["decodeMs"]) for v in visits] == [ms, 0]
    else:
        for r in reports_seen:
            assert int(r["preparedHits"]) == int(r["verifiedPixels"])
            assert int(r["paintingMisses"]) == int(r["preparedHits"]) + int(r["fallbackDecodes"])
        assert sum(int(r["verifiedPixels"]) for r in reports_seen) == 110
assert "LiveExtras completed events=9" in rows("live-actions")
assert sum("confirmedFrameMs=" in r for r in rows("live-actions")) == 9
assert sum(r.startswith("Navigation panel-") for r in rows("panel-partial")) == 15
assert rows("panel-partial")[-1].endswith("search=zzz")
panel = rows("panel-complete")
assert sum(r.startswith("Navigation panel-") for r in panel) == 18
for action in ("wheel", "wheel-return", "backspace"):
    assert any(r.startswith("Navigation panel-" + action + " ") for r in panel)
edits = [r for r in panel if r.startswith("PanelEdit Backspace attempt=")]
assert len(edits) == 3
for i, (line, ms) in enumerate(zip(edits, ("1.412", "8.024", "22.793")), 1):
    value = "z" * (3-i)
    assert f"attempt={i} elapsedMs={ms} " in line
    assert f"focused=True value=[{value}] text=[{value}] cursor={3-i} selection={3-i}" in line
assert "PanelEdit Backspace passed, SelectAll+Delete not needed" in panel
assert "Navigation panel completed events=18 state=Maryland and the District rows=20 scroll=0" in panel
assert "Desktop static interface checked" in panel
assert rows("sealed")[-1].startswith("PASS 44 load and import checks")
print("110 images matched, 9 live actions, 15 panel events before timeout, 18 on retry, 44 storage checks")
sequence = []
for name in ("master-before", "master-after"):
    data = rows(name)
    assert data[0] == "Wide build backend=IL2CPP compiler=Master"
    assert data[1] == "PNG 3840x2160 sha256=4a1ff8ef1b8d1b0997e5c2cb64327273a4f36d41d1ef984f429f597ea0f84e01"
    assert data[-2:] == ["Navigation wide completed events=68", "Desktop static interface checked"]
    actions = [line.split()[1] for line in data if "firstFrameMs=" in line]
    assert len(actions) == 68
    sequence.append(actions)
assert sequence[0] == sequence[1]
suite = rows("suite")
assert json.loads(suite[0])["counts"] == {"passed":1551,"failed":6,"skipped":3}
diff = [json.loads(r) for r in suite[1:-1]]
assert sum(r["state"]=="reproduced" for r in diff) == 5
assert sum(r["state"]=="fixed" for r in diff) == 1 and len(diff) == 7
flood = next(r for r in diff if r["state"]=="changed failure")
assert "p2_overseas_flood" in flood["name"] and suite[-1].split("Error: ")[1] in flood["error"]
print("Master functional comparison matched, suite counts and flood error verified")
captures = [r.split("  ", 1) for r in rows("capture-hashes")]
assert len(captures) == 102 and all(len(h)==64 and int(h,16)>=0 for h,name in captures)
rail = [h for h,name in captures if name.startswith("rail-")]
assert len(rail)==68 and [i for i in range(34) if rail[i]!=rail[i+34]] == [0]
capital = [h for h,name in captures if name.startswith("Capital")]
assert len(capital)==3 and len(set(capital))==1
assert sum(name.startswith("panel-") for h,name in captures)==18
assert sum(name.startswith(("hud-", "live-")) for h,name in captures)==13
for name, budget, market in (("live",263.676,95.248),("live-actions",221.921,169.402)):
    assert [float(r.split("endOfFrameMs=")[1]) for r in rows(name) if r.startswith("WidePhase HUD ")] == [budget,market]
assert any("totalMs=159.116" in r for r in rows("live-actions"))
assert any("totalMs=58.985" in r for r in rows("live-actions"))
print("102 capture hashes and two live HUD checks verified")
import hashlib, statistics as stats, re
def require(ok):
    if not ok: raise ValueError("Invalid paired navigation data")
paired = Path("four-pair-actions.md").read_bytes().replace(b"\r\n", b"\n")
require(hashlib.sha256(paired).hexdigest() == "c343767d8d15d4e5499c4a9940ef2cb66421ebc4b1e92fd4494be12bcc3a6226")
lines = paired.decode("utf-8").splitlines()[3:-1]
require(len(lines)==552)
routes = "laws state buildings markets freight overseas budget workforce population radicals research verdict log gazette saves menu rank".split()
events = [(v,r,a) for v in ("first","repeat") for r in routes for a in ("open","back" if r in ("menu","saves") else "close")]
metrics = "firstFrameMs visibleMs settledFrameMs dispatchMs maxGapMs".split()
data, hashes = {}, set()
for i,role in enumerate("ABBAABBA"):
    pair = 1+i//2
    header = lines[i*69].split()
    require(header[:3]==["Run",str(pair),role] and len(header)==5 and re.fullmatch("[0-9a-f]{64}",header[4]))
    hashes.add(header[4])
    for j,key in enumerate(events):
        v,r,a = key
        parts = lines[i*69+j+1].split()
        require(parts[:2]==["Navigation",v+"-"+("verdict" if r=="rank" else r)+"-"+a])
        fields = dict(s.split("=") for s in parts[2:])
        require(len(parts)==8 and set(fields)==set(metrics+["frames"]) and int(fields["frames"])>=1)
        values = [float(fields[m].replace(",",".")) for m in metrics]
        first,visible,ready,dispatch,gap = values
        require(0<=dispatch<=first<=visible<=ready<=30000 and first<=gap<=ready)
        data[pair,role,key] = values
require(len(hashes)==8)
def values(keys,metric):
    j = metrics.index(metric)
    return [[stats.median(data[p,k,e][j] for e in keys) for p in range(1,5)] for k in "AB"]
def summarize(a,b):
    d = [round(y-x,3) for x,y in zip(a,b)]
    wins = lambda z: sum(x<0 for x in z)
    return [stats.median(a),stats.median(b),stats.median(d),wins(d),d.count(0),sum(x>0 for x in d),wins(d[::2]),wins(d[1::2]),*d]
def cell(keys,metric):
    a,b,delta,w,t,l,*rest = summarize(*values(keys,metric))
    return f"{a:.3f} → {b:.3f} ({delta:+.3f}, {w}/{t}/{l})" + (" ↑" if delta>0 else "")
def table():
    for visit in ("first","repeat"):
        for name in routes+["all Close","all Back"]:
            keys = [e for e in events if e[0]==visit and ((e[1]==name and e[2]=="open") or name=="all "+e[2].title())]
            yield "| "+visit+" | "+name+" | "+cell(keys,"settledFrameMs")+" | "+cell(keys,"maxGapMs")+" |"
print("Verified 8 launches, 544 navigation actions")
print("\n".join(table()))
separate = rows("buildings-outlier")
assert len(separate)==2 and "settledFrameMs=4834.754" in separate[0] and "settledFrameMs=203.666" in separate[1]
import hashlib, statistics as stats, re
def require(ok):
    if not ok: raise ValueError("Invalid paired navigation data")
paired = Path("workforce-actions.md").read_bytes().replace(b"\r\n", b"\n")
require(hashlib.sha256(paired).hexdigest() == "2fb273607243ef1da0829e8a1d3250676b29670b9c69c60ad2c01ec4bd8f66cb")
lines = paired.decode("utf-8").splitlines()[3:-1]
require(len(lines)==690)
routes = "laws state buildings markets freight overseas budget workforce population radicals research verdict log gazette saves menu rank".split()
events = [(v,r,a) for v in ("first","repeat") for r in routes for a in ("open","back" if r in ("menu","saves") else "close")]
metrics = "firstFrameMs visibleMs settledFrameMs dispatchMs maxGapMs".split()
data, hashes = {}, set()
for i,role in enumerate("ABBAABBAAB"):
    pair = 1+i//2
    header = lines[i*69].split()
    require(header[:3]==["Run",str(pair),role] and len(header)==5 and re.fullmatch("[0-9a-f]{64}",header[4]))
    hashes.add(header[4])
    for j,key in enumerate(events):
        v,r,a = key
        parts = lines[i*69+j+1].split()
        require(parts[:2]==["Navigation",v+"-"+("verdict" if r=="rank" else r)+"-"+a])
        fields = dict(s.split("=") for s in parts[2:])
        require(len(parts)==8 and set(fields)==set(metrics+["frames"]) and int(fields["frames"])>=1)
        values = [float(fields[m].replace(",",".")) for m in metrics]
        first,visible,ready,dispatch,gap = values
        require(0<=dispatch<=first<=visible<=ready<=30000 and first<=gap<=ready)
        data[pair,role,key] = values
require(len(hashes)==10)
def values(keys,metric):
    j = metrics.index(metric)
    return [[stats.median(data[p,k,e][j] for e in keys) for p in range(1,6)] for k in "AB"]
def summarize(a,b):
    d = [round(y-x,3) for x,y in zip(a,b)]
    wins = lambda z: sum(x<0 for x in z)
    return [stats.median(a),stats.median(b),stats.median(d),wins(d),d.count(0),sum(x>0 for x in d),wins(d[::2]),wins(d[1::2]),*d]
def cell(keys,metric):
    a,b,delta,w,t,l,*rest = summarize(*values(keys,metric))
    return f"{a:.3f} → {b:.3f} ({delta:+.3f}, {w}/{t}/{l})" + (" ↑" if delta>0 else "")
def table():
    for visit in ("first","repeat"):
        for name in routes+["all Close","all Back"]:
            keys = [e for e in events if e[0]==visit and ((e[1]==name and e[2]=="open") or name=="all "+e[2].title())]
            yield "| "+visit+" | "+name+" | "+cell(keys,"settledFrameMs")+" | "+cell(keys,"maxGapMs")+" |"
print("Verified 10 launches, 680 navigation actions")
print("\n".join(table()))
import statistics
actual = [json.loads(r) for r in rows("population-actual")]
assert len(actual)==30
build = [json.loads(r) for r in rows("buildings-probe")]
pop = [json.loads(r) for r in rows("population-probe")]
assert len(build)==24 and len(pop)==30
for world,player,count,hits in [("earth1836","usa",1835,1688),("aurelith","yorsevholm",571,324)]:
    b = [r for r in build if r["map"]==world and r["player"]==player]
    assert [(r["round"],r["mode"]) for r in b]==[(i,m) for i in range(4) for m in ([0,1,2] if i%2==0 else [2,1,0])]
    assert len({(r["sha256"],r["bytes"],r["before"]) for r in b})==1
    for r in b:
        assert r["exact"] and r["before"]==r["after"] and r["Count"]==count
        assert r["Calls"]==(count if r["mode"] else 0)
        assert r["Hits"]==(hits if r["mode"]==2 else 0)
        assert r["ms"]>=0 and r["alloc"]>0 and r["bytes"]>0
    p = [r for r in pop if r["map"]==world and r["player"]==player]
    assert len(p)==15 and p[-1]["unchanged"] and p[-1]["before"]==p[-1]["after"]
    p = p[:-1]
    assert [(r["pair"],r["compact"]) for r in p]==[(i,c) for i in range(7) for c in ([False,True] if i%2==0 else [True,False])]
    assert len({r["sha256"] for r in p})==1
    assert all(r["warmup"]==(r["pair"]==0) and r["ms"]>=0 and r["bytes"]>0 for r in p)
    follow = [r for r in actual if r["map"]==world and r["player"]==player]
    assert len(follow)==15 and follow[-1]["unchanged"] and follow[-1]["before"]==follow[-1]["after"]
    for x,y in zip(p,follow[:-1]):
        assert all(x[k]==y[k] for k in ("pair","warmup","compact","sha256"))
        assert y["ms"]>=0 and y["bytes"]>0
    alloc = [statistics.median(r["bytes"] for r in p if not r["warmup"] and r["compact"]==c) for c in [False,True]]
    print(world,"Buildings repeated lookups",hits,"of",count,"Population median allocated bytes",alloc)
import hashlib, statistics as stats, re
def require(ok):
    if not ok: raise ValueError("Invalid paired navigation data")
paired = Path("population-actions.md").read_bytes().replace(b"\r\n", b"\n")
require(hashlib.sha256(paired).hexdigest() == "c9f07792b4b6f67ef1b494646bcbf038b5f0debd44c4024b8f1779da69b6276c")
lines = paired.decode("utf-8").splitlines()[3:-1]
require(len(lines)==690)
routes = "laws state buildings markets freight overseas budget workforce population radicals research verdict log gazette saves menu rank".split()
events = [(v,r,a) for v in ("first","repeat") for r in routes for a in ("open","back" if r in ("menu","saves") else "close")]
metrics = "firstFrameMs visibleMs settledFrameMs dispatchMs maxGapMs".split()
data, hashes = {}, set()
for i,role in enumerate("ABBAABBAAB"):
    pair = 1+i//2
    header = lines[i*69].split()
    require(header[:3]==["Run",str(pair),role] and len(header)==5 and re.fullmatch("[0-9a-f]{64}",header[4]))
    hashes.add(header[4])
    for j,key in enumerate(events):
        v,r,a = key
        parts = lines[i*69+j+1].split()
        require(parts[:2]==["Navigation",v+"-"+("verdict" if r=="rank" else r)+"-"+a])
        fields = dict(s.split("=") for s in parts[2:])
        require(len(parts)==8 and set(fields)==set(metrics+["frames"]) and int(fields["frames"])>=1)
        values = [float(fields[m].replace(",",".")) for m in metrics]
        first,visible,ready,dispatch,gap = values
        require(0<=dispatch<=first<=visible<=ready<=30000 and first<=gap<=ready)
        data[pair,role,key] = values
require(len(hashes)==10)
def values(keys,metric):
    j = metrics.index(metric)
    return [[stats.median(data[p,k,e][j] for e in keys) for p in range(1,6)] for k in "AB"]
def summarize(a,b):
    d = [round(y-x,3) for x,y in zip(a,b)]
    wins = lambda z: sum(x<0 for x in z)
    return [stats.median(a),stats.median(b),stats.median(d),wins(d),d.count(0),sum(x>0 for x in d),wins(d[::2]),wins(d[1::2]),*d]
def cell(keys,metric):
    a,b,delta,w,t,l,*rest = summarize(*values(keys,metric))
    return f"{a:.3f} → {b:.3f} ({delta:+.3f}, {w}/{t}/{l})" + (" ↑" if delta>0 else "")
def table():
    for visit in ("first","repeat"):
        for name in routes+["all Close","all Back"]:
            keys = [e for e in events if e[0]==visit and ((e[1]==name and e[2]=="open") or name=="all "+e[2].title())]
            yield "| "+visit+" | "+name+" | "+cell(keys,"settledFrameMs")+" | "+cell(keys,"maxGapMs")+" |"
print("Verified 10 launches, 680 navigation actions")
print("\n".join(table()))
import statistics as bs
budgets = [json.loads(line) for line in rows("budget-verified")]
assert len(budgets)==28
for world,player in [("earth1836","usa"),("aurelith","yorsevholm")]:
    group = [r for r in budgets if r["map"]==world and r["player"]==player]
    assert len(group)==14
    assert len({r["before"] for r in group})==1
    assert all(r["before"]==r["after"] and r["warmup"]==(r["pair"]==0) for r in group)
    assert all(r["bytes"]>0 and r["cloneBytes"]>0 and r["rawBytes"]>0 and r["ms"]>=0 and r["cloneMs"]>=0 for r in group)
    for overview in [False,True]:
        data = [r for r in group if r["overview"]==overview]
        assert [(r["pair"],r["compact"]) for r in data]==[(p,c) for p in range(6 if overview else 1) for c in ([True,False] if p%2 else [False,True])]
        assert len({r["sha256"] for r in data})==1
        if not overview:
            assert data[0]["rawBytes"]==data[1]["rawBytes"]
            continue
        measures = [bs.median(r[field] for r in data if not r["warmup"] and r["compact"]==candidate) for field in ("bytes","cloneBytes","rawBytes") for candidate in (False,True)]
        print(world, "Budget overview original and candidate read, clone, JSON bytes", measures)
attribution = rows("budget-attribution")
assert len(attribution)==9
for i,(counter,reader,inspect,clone,settled) in enumerate([(65,59.7914,59.9667,5.1526,88.358),(66,28.2180,28.3439,1.8748,42.269),(64,30.2700,30.4058,1.8995,42.493)]):
    launch,phase,nav = attribution[3*i:3*i+3]
    assert launch.startswith("Launch navigation-") and nav.startswith("Navigation first-budget-open ")
    fields = dict(x.split("=",1) for x in phase.split()[2:])
    assert fields["source"]=="budget-overview" and fields["hit"]=="False"
    assert [float(fields[k]) for k in ("budgetMs","inspectMs","cloneMs")]==[reader,inspect,clone]
    assert all(int(fields["gc"+k])==counter for k in ("Before","Worker","Inspected","Done","Resume","Mount","Mounted","After"))
    assert f"settledFrameMs={settled}" in nav
print("3 first Budget reads verified")
functional = rows("budget-functional")
assert functional.count("Exit 0")==3
assert sum(x.startswith("Budget freshness matched full read") for x in functional)==9
assert sum(x.startswith("Navigation ") and "firstFrameMs=" in x for x in functional)==15
assert sum(x.startswith("d3d12: failed to query info queue") for x in functional)==3
assert sum("134217728 bytes" in x for x in functional)==3
assert "Treasury toggled twice during one live step" in functional
assert "Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed" in functional
prior, latest = map(json.loads, functional[-2:])
assert prior.pop("revision").startswith("8ed878e6") and latest.pop("revision").startswith("020055c9")
assert prior==latest and latest["rowCount"]==1560 and latest["counts"]=={"passed":1551,"failed":6,"skipped":3}
print("Budget functional checks and suite digests verified")
import hashlib, statistics as stats, re
def require(ok):
    if not ok: raise ValueError("Invalid paired navigation data")
paired = Path("budget-actions.md").read_bytes().replace(b"\r\n", b"\n")
require(hashlib.sha256(paired).hexdigest() == "56bb2c82c7740a5b4c2fd5856b6fba1ec3ea34aa03b8db9b6a72dea03fc7d22f")
lines = paired.decode("utf-8").splitlines()[3:-1]
require(len(lines)==690)
routes = "laws state buildings markets freight overseas budget workforce population radicals research verdict log gazette saves menu rank".split()
events = [(v,r,a) for v in ("first","repeat") for r in routes for a in ("open","back" if r in ("menu","saves") else "close")]
metrics = "firstFrameMs visibleMs settledFrameMs dispatchMs maxGapMs".split()
data, hashes = {}, set()
for i,role in enumerate("ABBAABBAAB"):
    pair = 1+i//2
    header = lines[i*69].split()
    require(header[:3]==["Run",str(pair),role] and len(header)==5 and re.fullmatch("[0-9a-f]{64}",header[4]))
    hashes.add(header[4])
    for j,key in enumerate(events):
        v,r,a = key
        parts = lines[i*69+j+1].split()
        require(parts[:2]==["Navigation",v+"-"+("verdict" if r=="rank" else r)+"-"+a])
        fields = dict(s.split("=") for s in parts[2:])
        require(len(parts)==8 and set(fields)==set(metrics+["frames"]) and int(fields["frames"])>=1)
        values = [float(fields[m].replace(",",".")) for m in metrics]
        first,visible,ready,dispatch,gap = values
        require(0<=dispatch<=first<=visible<=ready<=30000 and first<=gap<=ready)
        data[pair,role,key] = values
require(len(hashes)==10)
def values(keys,metric):
    j = metrics.index(metric)
    return [[stats.median(data[p,k,e][j] for e in keys) for p in range(1,6)] for k in "AB"]
def summarize(a,b):
    d = [round(y-x,3) for x,y in zip(a,b)]
    wins = lambda z: sum(x<0 for x in z)
    return [stats.median(a),stats.median(b),stats.median(d),wins(d),d.count(0),sum(x>0 for x in d),wins(d[::2]),wins(d[1::2]),*d]
def cell(keys,metric):
    a,b,delta,w,t,l,*rest = summarize(*values(keys,metric))
    return f"{a:.3f} → {b:.3f} ({delta:+.3f}, {w}/{t}/{l})" + (" ↑" if delta>0 else "")
def table():
    for visit in ("first","repeat"):
        for name in routes+["all Close","all Back"]:
            keys = [e for e in events if e[0]==visit and ((e[1]==name and e[2]=="open") or name=="all "+e[2].title())]
            yield "| "+visit+" | "+name+" | "+cell(keys,"settledFrameMs")+" | "+cell(keys,"maxGapMs")+" |"
print("Verified 10 launches, 680 navigation actions")
print("\n".join(table()))
import re
from math import ceil
sample = {"A": [], "B": []}
for line in rows("budget-actions"):
    if line.startswith("Run "):
        role = line.split()[2]
    else:
        sample[role].append(float(re.search(r"settledFrameMs=(\S+)",line)[1]))
for role,expected in (("A",442.849),("B",99.226)):
    assert len(sample[role])==340 and sorted(sample[role])[ceil(0.95*340)-1]==expected
proof = rows("live-treasury")
starts = [i for i,line in enumerate(proof) if line.startswith(("Diagnostic ","Proof "))]
assert len(starts)==4 and proof[starts[-1]].startswith("Proof ")
remaining = []
for begin,end in zip(starts,starts[1:]+[len(proof)]):
    batch = proof[begin:end]
    assert "LivePhase frequency=10000000" in batch
    def fields(x):
        return dict(re.findall(r"(\w+)=(\S+)",x))
    steps = {fields(x)["id"]:fields(x) for x in batch if x.startswith("LivePhase Step ")}
    observations = [fields(x) for x in batch if x.startswith("LivePhase Report ")]
    assert [m["route"] for m in observations]==["budget","markets"]
    for m in observations:
        step = steps[m["step"]]
        assert m["active"]=="True" and int(step["locked"])<=int(m["input"])<=int(step["done"])<=int(m["mount"])
        for key,a,b in [("assignmentMs","input","assigned"),("firstFrameMs","input","first"),("toMountMs","input","mount"),("mountMs","mount","mounted"),("contentMs","input","mounted"),("endFrameMs","input","painted")]:
            assert abs((int(m[b])-int(m[a]))/10000-float(m[key]))<0.00051
        if begin!=starts[-1]:
            remaining.append(int(step["done"])-int(m["input"]))
assert remaining==[2192093,618009,1794074,9775,1742047,70661]
assert [line for line in proof if line.startswith("LivePhase Treasury ")]==[
    "LivePhase Treasury phase=before day=15 orders=2 label=Hand it over",
    "LivePhase Treasury phase=changed day=15 orders=3 label=Take control",
    "LivePhase Treasury phase=restored day=15 orders=4 label=Hand it over"]
assert sum(line.startswith("Capture treasury-") for line in proof)==3
print("Budget p95 and live phase clock deltas verified")
```

<!-- offline-input: before.md -->
<!-- offline-input: after.md -->
<!-- offline-input: live.md -->
<!-- offline-input: restore.md -->
<!-- offline-input: LawProbe.md -->
<!-- offline-input: ChangedReports.md -->
<!-- offline-input: LawCandidate.md -->
<!-- offline-input: law-timers.md -->
<!-- offline-input: artwork.md -->
<!-- offline-input: pixels.md -->
<!-- offline-input: live-actions.md -->
<!-- offline-input: panel-partial.md -->
<!-- offline-input: sealed.md -->
<!-- offline-input: panel-complete.md -->
<!-- offline-input: master-before.md -->
<!-- offline-input: master-after.md -->
<!-- offline-input: suite.md -->
<!-- offline-input: capture-hashes.md -->
<!-- offline-input: four-pair-actions.md -->
<!-- offline-input: buildings-outlier.md -->
<!-- offline-input: workforce-actions.md -->
<!-- offline-input: buildings-probe.md -->
<!-- offline-input: population-probe.md -->
<!-- offline-input: population-actual.md -->
<!-- offline-input: population-actions.md -->
<!-- offline-input: budget-verified.md -->
<!-- offline-input: budget-attribution.md -->
<!-- offline-input: budget-functional.md -->
<!-- offline-input: budget-actions.md -->
<!-- offline-input: live-treasury.md -->

## Trade overview opening times

On the populated USA copy, median time to usable Trade content fell from **1,175.38 to 46.82 ms** on first open and **516.95 to 45.80 ms** on repeat visits. The new landing page presents a summary. Opening the full desk separately still requests its detailed report. This comparison covers the default destination only.

### Matched diagnostic runs

A single diagnostic Windows IL2CPP Master ReleasePlus binary based on `fc5c7d09` contained the same Trade production files for both paths. A diagnostic selector opened the legacy default desk for A and the new overview for B. The hidden player requested 3840 × 2160. USA remained paused on fresh day 0 or a copied populated day 364. No game time elapsed. The timer started at the Trade button’s `NavigationSubmit` and ended at the end of the frame with laid-out controls. The feedback marker records the first feedback frame. Neither marker measures OS input delivery or physical display latency.

Each path and state had three launches. First opens use run 0 from each launch (n = 3). Repeats pool runs 1 through 5 from those same launches (n = 15). Repeats within a launch share caches and scheduling conditions. Other Unity work ran concurrently. These wall-clock spans include scheduling delays, particularly during the report read. Treat the medians as observations of this diagnostic workload.

### Median spans and counts

Times are milliseconds. Worker start and feedback are elapsed from submission. Report covers the worker read, resume covers return to the UI thread, panel covers content creation, frame build covers the surrounding UI and paint extends to the end-of-frame marker. Artwork time overlaps UI construction. Art calls and elements are counts. The columns have independent medians and cannot be summed.

| USA | Path | Visit | Feedback paint | Worker start | Report | Resume | Panel | Frame build | Art ms | Paint | Usable | Art calls | Elements |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Fresh | A | First | 1.57 | 0.28 | 102.70 | 1.38 | 37.95 | 2.60 | 25.19 | 4.56 | 149.46 | 153 | 837 |
| Fresh | A | Repeat | 0.20 | 0.05 | 103.25 | 2.80 | 5.55 | 2.34 | 0.13 | 4.03 | 121.28 | 153 | 837 |
| Fresh | B | First | 0.78 | 0.26 | 2.76 | 0.80 | 12.27 | 1.97 | 8.74 | 3.50 | 21.40 | 75 | 42 |
| Fresh | B | Repeat | 0.24 | 0.05 | 2.55 | 1.53 | 0.44 | 1.71 | 0.06 | 1.17 | 7.56 | 75 | 42 |
| Populated | A | First | 1.51 | 0.30 | 1115.87 | 2.81 | 48.52 | 2.77 | 32.24 | 4.32 | 1175.38 | 155 | 853 |
| Populated | A | Repeat | 0.23 | 0.06 | 502.21 | 2.64 | 5.91 | 2.49 | 0.14 | 4.38 | 516.95 | 155 | 853 |
| Populated | B | First | 1.56 | 0.32 | 23.78 | 0.06 | 18.08 | 2.46 | 12.30 | 2.17 | 46.82 | 84 | 150 |
| Populated | B | Repeat | 0.29 | 0.06 | 35.15 | 1.02 | 2.27 | 3.36 | 0.09 | 1.96 | 45.80 | 84 | 150 |

On fresh USA, first opens fell from 149.46 to 21.40 ms and repeats from 121.28 to 7.56 ms. The largest change in both states was the report read. On the populated overview that read still took a median 35.15 ms on repeats, while the panel took 2.27 ms. Cold artwork remained material at 12.30 ms on the first populated open. Feedback was already quick and changed little on populated USA. Populated B repeats varied from 12.33 to 108.58 ms, so the median cannot guarantee a frame budget. The sample does not isolate the cost of individual report operations, establish visual parity or measure settlement behavior.

### Raw usable times

Each row gives six consecutive `TRADE_PROBE` usable times in milliseconds from one launch. To recompute a column, group matching path and state files by run 0 versus runs 1–5 and take the median of the named field.

| File | First | Repeat 1 | Repeat 2 | Repeat 3 | Repeat 4 | Repeat 5 |
|---|---:|---:|---:|---:|---:|---:|
| `AfreshF1.log` | 149.46 | 161.82 | 107.79 | 187.41 | 108.20 | 205.80 |
| `AfreshF2.log` | 153.30 | 182.50 | 103.72 | 121.28 | 151.28 | 111.67 |
| `AfreshF3.log` | 136.98 | 94.22 | 171.06 | 112.32 | 194.91 | 115.49 |
| `BfreshF1.log` | 30.76 | 8.16 | 7.56 | 7.64 | 7.83 | 7.25 |
| `BfreshF2.log` | 20.36 | 6.72 | 7.20 | 7.28 | 6.89 | 6.62 |
| `BfreshF3.log` | 21.40 | 8.58 | 7.60 | 7.73 | 7.68 | 7.37 |
| `ApopF1.log` | 1174.64 | 500.81 | 475.89 | 453.44 | 521.85 | 1308.26 |
| `ApopF2.log` | 1667.69 | 487.85 | 871.00 | 523.14 | 516.95 | 1080.99 |
| `ApopF3.log` | 1175.38 | 505.05 | 444.93 | 467.05 | 554.87 | 1401.90 |
| `BpopF1.log` | 26.98 | 12.33 | 12.77 | 12.51 | 12.68 | 15.87 |
| `BpopF2.log` | 65.14 | 46.53 | 44.37 | 51.06 | 55.78 | 46.18 |
| `BpopF3.log` | 46.82 | 45.80 | 69.87 | 71.52 | 108.58 | 17.94 |

## Budget reads at a production boundary

This private Mono experiment ran Earth USA at 3840 × 2160 under concurrent desktop load. The first scheduling entry exceeded the length limit. No profiling hold was active. The intervals below describe diagnostic runs only. They do not measure release performance or authorize a change to player behavior.

In StageRead step 3, a Budget request arrived during day index 7. At the first subsequent boundary, production, the simulation worker read Budget overview from the published world and cloned it for comparison. After the day finished, the ordinary read returned an equal JSON object with zero differing top-level keys. That single observation covers this request and world state only. It does not establish that every early read is safe to display.

The production marker came 31.716 ms after the request. The extra read consumed 44.6822 ms and the ordinary read 7.0309 ms. The interval from the production marker to labour includes the extra read and copy. Marker intervals are not exclusive simulation costs. The diagnostic still waited for ordinary content before rendering.

```text
StageRead frequency=10000000
StageRead Report route=budget step=3 active=True input=149272051 assigned=149301266 first=149357403 mount=151735504 mounted=152372801 painted=152473136 frames=2451/2451/2505/2505 firstPanel=desk finalPanel=budget assignmentMs=2.922 firstFrameMs=8.535 toMountMs=246.345 mountMs=63.730 contentMs=310.075 endFrameMs=320.109 firstFeedback=Opening Budget…
StageRead tick=149237427 step=3 day=7 phase=StartStep durationTicks=0
StageRead tick=149237730 step=3 day=7 phase=WorkDay-start durationTicks=0
StageRead tick=149589207 step=3 day=7 phase=production durationTicks=0
StageRead tick=150036079 step=3 day=7 phase=early-budget durationTicks=446822
StageRead tick=150041739 step=3 day=7 phase=early-copy durationTicks=0
StageRead tick=150130146 step=3 day=7 phase=labour durationTicks=0
StageRead tick=150941355 step=3 day=7 phase=freight durationTicks=0
StageRead tick=151579607 step=3 day=7 phase=WorkDay-end durationTicks=0
StageRead tick=151698912 step=3 day=7 phase=Inspect-budget-overview durationTicks=70309
StageRead comparison=complete equal=True keyCount=0 keys= paths=
```

FastRead used a separate detached copy of the production-boundary overview in an isolated proof of concept. In step 3 the opening label was visible at the first observed frame, 7.326 ms after the command. Mounting began at 78.625 ms. The first end-of-frame callback after mounting came at 173.293 ms, 30.3278 ms before the simulation worker finished. This ordering shows that mounting could overlap simulation work in this case. The second read after the step matched the early report, but the order version changed from 0 to 2 following two Treasury actions. Matching fields after those actions cannot establish equivalence for identical inputs, a single intervening order or other days.

The two runs used separate private players based on 2660fb5b. Neither establishes a timing gain. No production change was made.

```text
FastRead frequency=10000000
FastRead Step id=3 queued=290073508 entered=290073740 locked=290073742 done=292137752 resume=292170177 accepted=292171457 queueMs=0.023 lockMs=0.000 workMs=206.401 resumeMs=3.243 acceptMs=0.128
FastRead Report route=budget step=3 active=True input=290101546 assigned=290129285 first=290174810 mount=290887796 mounted=291613827 painted=291834474 frames=4251/4251/4269/4269 firstPanel=desk finalPanel=budget assignmentMs=2.774 firstFrameMs=7.326 toMountMs=78.625 mountMs=72.603 contentMs=151.228 endFrameMs=173.293 firstFeedback=Opening Budget…
FastRead outcome=mounted-while-stepping
FastRead tick=290073501 step=3 day=7 phase=StartStep durationTicks=0
FastRead tick=290073760 step=3 day=7 phase=WorkDay-start durationTicks=0
FastRead tick=290376879 step=3 day=7 phase=production durationTicks=0
FastRead tick=290857739 step=3 day=7 phase=early-budget durationTicks=480829
FastRead tick=290863456 step=3 day=7 phase=early-copy durationTicks=0
FastRead tick=290868532 step=3 day=7 phase=published-copy durationTicks=0
FastRead tick=290954158 step=3 day=7 phase=labour durationTicks=0
FastRead tick=291564632 step=3 day=7 phase=freight durationTicks=0
FastRead tick=292134517 step=3 day=7 phase=WorkDay-end durationTicks=0
FastRead tick=292237892 step=3 day=7 phase=Inspect-budget-overview durationTicks=63429
FastRead tick=292249128 step=3 day=7 phase=compare-orders-0-to-2-after-2-same-False durationTicks=76062
FastRead tick=292526365 step=3 day=7 phase=Inspect-market-panel durationTicks=263598
FastRead comparison=complete equal=True keyCount=0 keys= paths=
```

Run this independent Python 3 check from the report directory. It checks recorded comparisons and counter order without recreating the source reports.

```python
from pathlib import Path
import re
text = Path("README.md").read_text(encoding="utf-8")
part = text.split("## Budget reads at a production boundary\n", 1)[1].split("\n## ", 1)[0]
def fields(line):
    return dict(re.findall(r"(\w+)=(\S+)", line))
def check(block):
    lines = block.splitlines()
    freq = int(fields(lines[0])["frequency"])
    request = fields(next(line for line in lines if "Report route=budget step=3 " in line))
    points = [fields(line) for line in lines if " tick=" in line and " step=3 " in line]
    assert freq==10000000 and all(x["day"]=="7" for x in points)
    times = {x["phase"]:int(x["tick"]) for x in points}
    assert len(times)==len(points)
    assert list(times.values())==sorted(times.values())
    assert int(request["input"]) < times["production"] < times["early-budget"] < times["WorkDay-end"]
    assert any("comparison=complete equal=True keyCount=0 " in line for line in lines)
    durations = {x["phase"]:int(x["durationTicks"]) for x in points}
    return request, times, durations
blocks = re.findall(r"^`{3}text\n(.*?)^`{3}$", part, flags=re.M|re.S)
request, marks, durations = check(blocks[0])
assert marks["production"]-int(request["input"])==317156
assert durations["early-budget"]==446822 and durations["Inspect-budget-overview"]==70309
assert marks["WorkDay-end"] < marks["Inspect-budget-overview"] < int(request["mount"])
print("StageRead step 3 boundaries and logged equality verified")
assert len(blocks)==2
fast, marks, durations = check(blocks[1])
worker = fields(next(line for line in blocks[1].splitlines() if "Step id=3 " in line))
assert "FastRead outcome=mounted-while-stepping" in blocks[1]
assert marks["published-copy"] < int(fast["mount"]) < int(fast["mounted"]) < int(fast["painted"])
assert int(fast["painted"]) < marks["WorkDay-end"] < int(worker["done"]) < marks["Inspect-budget-overview"]
assert int(worker["done"])-int(fast["painted"])==303278
assert "compare-orders-0-to-2-after-2-same-False" in marks
assert durations["early-budget"]==480829 and durations["Inspect-budget-overview"]==63429
print("FastRead overlap and changed order version verified")
```

## Inline Trade goods diagnostics

On populated USA the median first open rose from **63.89 ms** with the picker to **112.47 ms** with inline goods before prefetch. The prefetch experiment measured **32.33 ms**. Repeat medians were **13.31**, **38.90** and **21.78 ms** respectively. These are separate diagnostic builds. The earlier legacy desk comparison used a different baseline.

The 12 logs in the timings folder, including [Warmpop1.log](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/Trade-inline-6236db3f/timings/Warmpop1.log), cover three optimized Windows players. All logged `baseline=False`. File prefixes identify each build.

- **Old** used the reviewed picker (hash prefix `64F73C`, before `2660fb5b`).
- **New** used inline rows on `196ee909` without prefetch (prefix `5A4607`).
- **Warm** used the same base as New and prepared artwork alongside the report (SHA-256 `708F6939759436F87023D8F409D7C4AFDABC88BAAE72DDF510DD97F44F9615F6`). It predates the final centering, submenu icon, category header and inline scrolling refinements. The table does not time the final frames of `dce383c6`.

Each build ran twice per paused USA state, day 0 or copied day 364. First opens use run 0 from each launch (n = 2). Repeats pool runs 1–5 (n = 10) and share caches within a launch. The diagnostic spans start at Trade submission and end at the feedback frame or the frame with laid-out content. The panel interval includes artwork work. Each column has its own median in milliseconds, rounded to two decimals. The last column gives the observed usable range.

| USA | Build | Visit | Feedback | Report | Panel | Artwork | Usable | Range |
|---|---|---|---:|---:|---:|---:|---:|---:|
| Fresh | Old | First | 0.74 | 2.99 | 13.32 | 10.03 | 22.99 | 19.08–26.89 |
| Fresh | New | First | 1.41 | 2.92 | 12.74 | 9.01 | 21.18 | 20.81–21.55 |
| Fresh | Warm | First | 0.84 | 3.01 | 17.00 | 12.50 | 27.82 | 24.45–31.18 |
| Fresh | Old | Repeat | 0.21 | 2.48 | 0.35 | 0.05 | 7.20 | 6.71–8.52 |
| Fresh | New | Repeat | 0.17 | 2.54 | 0.47 | 0.04 | 7.18 | 6.74–7.65 |
| Fresh | Warm | Repeat | 0.24 | 2.76 | 0.67 | 0.07 | 7.81 | 7.43–8.69 |
| Populated | Old | First | 1.91 | 35.55 | 22.23 | 15.66 | 63.89 | 59.61–68.16 |
| Populated | New | First | 1.25 | 28.76 | 73.87 | 55.85 | 112.47 | 95.92–129.02 |
| Populated | Warm | First | 2.35 | 10.03 | 11.69 | 3.27 | 32.33 | 29.93–34.72 |
| Populated | Old | Repeat | 0.22 | 8.13 | 1.28 | 0.07 | 13.31 | 12.70–116.91 |
| Populated | New | Repeat | 0.28 | 20.69 | 4.12 | 0.16 | 38.90 | 17.58–145.75 |
| Populated | Warm | Repeat | 0.31 | 8.16 | 3.96 | 0.16 | 21.78 | 17.39–26.96 |

The populated view grew from 150 elements and 84 artwork calls to 589 and 222. First-open artwork rose from 15.66 to 55.85 ms. Trade now queues the port banner and goods icons for bounded background decoding while the worker reads the summary. Week zero skips preparation and leaves the first populated visit eligible. The Warm artwork median was 3.27 ms on populated first opens. Report reads also fell from 28.76 to 10.03 ms. With two launches, different revisions and variable worker timing, the full change cannot be attributed to prefetch. Repeat artwork took under 0.2 ms in all three builds.

### Inline control checks

The combined revision `fccfa146` passed both paused checks (`VfreshInline5.log` on day 0 and `VpopInline5.log` on day 364). The changes reached master in `6236db3f`.

The owner checked `dce383c6` separately from the timings. Goods now expand in place under their category. Each tab keeps its own selection and table position. Back reads the latest tab and good when an order invalidates the cached report. Re-entering an open submenu preserves its scroll position.

The [fresh run](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/Trade-inline-6236db3f/controls/VfreshInline3.log) kept the first-week guidance on day zero. The [populated run](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/Trade-inline-6236db3f/controls/VpopInline3.log) counted 64 Foreign and 58 Domestic goods. Furniture matched 34 partners across six pages and 51 domestic rows across nine. Grain matched zero rows in both. The original five-entry Other list ended with Beer and spirits at £0.03.

The populated run recorded 33 destination-and-Back checks on campaign data, including goods, orders, tariffs, charts, partner diplomacy, local prices, freight, railways and construction. Sugar import level +2 raised the in-memory order count from zero to one. Back restored expanded Sugar and reopening retained one pending order on day 364. Neither campaign advanced through settlement.

Three further checks used UI-only fixture rows. A 61-entry Other list exercised scrolling to Aeroplanes. A Grain partner opened the Old Realms overseas region, and a Timber supplier opened Pennsylvania. The latter two account for the remaining two of 35 logged Back checks. These fixtures demonstrate control behavior only and establish no actual trade or state supply.

Initial screenshots showed a popup because the pointer rested on an interactive row. Returning to the same table also produced duplicate evidence for distinct actions. Static captures need the pointer clear of hover targets and separate action results for each return. The control logs establish navigation and state changes. Screenshot comparison is a separate check.

## Live sidebar timing and the Treasury tradeoff

**Raymond approved `e5e55caa` for submission after final review, with the rapid Treasury-to-Market regression tracked as an open issue.** Budget opened sooner and the median time from Budget input through Market completion fell from 223 to 184 ms. After two Treasury changes, however, Market took about 115 ms and was slower in all five pairs. That failed the 10 ms regression limit. This decision covers performance only. Submission, deployment and visual parity are unconfirmed.

| Sidebar action | Off, median ms | On, median ms | Change in median | Slower pairs |
|---|---:|---:|---:|---:|
| Open Budget during playback | 156.601 | 73.698 | −52.94% | 1 of 5 |
| Open Market after toggling Treasury twice | 55.844 | 114.829 | +105.62% | 5 of 5 |
| Replace Budget immediately with Market before it mounts | 188.969 | 92.590 | −51.00% | 0 of 5 |

These are Unity submit-to-end-frame observations from two separate five-pair comparisons on USA Earth at 3840 × 2160. The first two rows share one sequence. The third row tests an interruption without orders. In the Treasury sequence, earlier Budget completion moved Market input from active step 4 in every control to active step 3 in every enabled run. The full sequence median fell 17.42%, but one pair took 100.058 ms longer. The interruption held both inputs on step 3. It shows a benefit in that case alone. Neither series measures physical clicks, screen scanout or other routes.

The three uninstrumented input fingerprints under Stage 3 match the candidate files. The trials used a private IL2CPP Master build with version-specific diagnostic copies and an off/on switch. The off role disables early reading in that build. Stage 1 used a different probe and bypassed the Budget button. Stage 2 diagnosed routing. Only Stage 3 and the immediate interruption section support the table. The separate native fixture matched a no-request control at all seven checkpoints for serialized state, Market and Overview. Its Yorsevholm campaign cannot establish equality for every campaign.

### Functional checks and exclusions

The guard test that timed out passed in isolation. The full repeat on `e5e55caa` recorded 1,551 passes, six known failures and three skips. All 1,560 test names, files and outcomes matched the saved `020055c9` run. The six existing failures remain open.

Other jobs changed the quiet conditions. The initial off/on attempts at 13:24:51 and 13:25:07 on 2026-12-21 were excluded before restarting the full series. Their log SHA-256 prefixes were `484f196eec49` and `d6931b5c0b13`. No enabled fallback was removed from either completed series.

The following earlier 4K checks were separate from the timing samples. Times identify the original 2026-12-21 logs.

| Start | Check | Observed result | Player log SHA-256 prefix |
|---|---|---|---|
| 13:18:46 | Back | Returned to the desk without mounting Budget | `f48be9895c08` |
| 13:19:04 | Market | Reached Markets without mounting Budget and consumed the production-boundary Market read | `32c200aa15f7` |
| 13:19:18 | Budget freshness | Nine full-read matches across interruptions, Capital, Pause All and Resume All | `70596622dff1` |
| 13:19:42 | Navigation | Fifteen actions including first visits, repeats, Back, Close and rapid switching | `35065e114c70` |

**Visual discrepancies remain.** The 13:19:42 captures show labels over the first report. The recorded map camera changed from `(-77.03, -38.9, 5)` at first Budget to `(-86, -40, 38)` by Capital. Capital content differs from the guide, whose 2560 × 1440 examples do not provide a matched 4K reference. The checks establish navigation outcomes only. No visual parity is claimed.

For an offline audit, run each of the three Python blocks in this section independently with Python 3.10 or newer. Stage 1 checks the direct opening, Stage 3 checks the Treasury sequence, and the last block checks the interruption. Each contains its own selected log lines.

### Stage 1. Direct Budget opening during automatic play

**Historical diagnostic only.** This harness called `Open("budget")` directly. It submitted the actual Market button. The Budget call bypassed a navigation delay shared by the real buttons, so these numbers cannot establish how quickly a Budget button click responds. Keep this comparison separate from the later button experiment.

This private pilot used base `e8924d3f90f3f434489b16519e75c2ca7c2ba540`. The first day of a batch can service an ordinary Budget Overview request at a worker stage boundary while that day is still displayed. The worker reads the published data and detaches the result. The display day, active step, session, order version and navigation must still agree. Week close, later days in a batch, queued actions, details, refreshes and Back are outside the fast path. A missed window can defer the read to ordinary navigation. A superseding click must discard the old destination.

SHA-256 source fingerprints follow. The first two identify candidate inputs and the instrumented copies identify the diagnostic player.

- `CampaignSession.cs` — `8b0742e5d0934ba5ac9416163217a7e611336163ca8aa271bbc8579844bdb03d`
- `CampaignDesk.cs` — `612e2d8d9b079f14e252eacab5384d5ba9a6599362389b3708adcdf33ff34dc0`
- `CampaignSession.earlycheck.cs` — `5b07fc9593e948d25937c3c0c9330a7196b05463d84c27d6b8e45dd64c00202d`
- `CampaignDesk.earlycheck.cs` — `764bae304a73fedfc6f17c4926a35a8dfa38439b143090392aa5eeedbf3faf86`

The native Yorsevholm fixture compared all six records exactly with a separate **no-request** control. Only the prequeued day-zero request produced an early report. The fixture verified that the displayed view stayed unchanged until acceptance and that the deferred automatic Budget order reached the inbox. The early report matched the opening read, and editing the detached result left the saved state unchanged. The first twelve SHA-256 digits below identify the serialized snapshot and compact Overview JSON. Each ordinary inspection also preserved the snapshot. The rollover changed the report.

| Checkpoint | Display day | Order version | Pending orders | Snapshot | Overview |
|---|---:|---:|---:|---|---|
| opening | 0 | 0 | 0 | `EE723D15164C` | `6B989718DDE6` |
| prequeued | 1 | 0 | 0 | `5B9E168B31A6` | `6B989718DDE6` |
| stale | 2 | 1 | 1 | `DBB297F2DC8D` | `6B989718DDE6` |
| later-day-in-batch | 5 | 1 | 1 | `89BF724AE50B` | `6B989718DDE6` |
| stale-before-close | 6 | 1 | 1 | `EBF40BE94A97` | `6B989718DDE6` |
| rollover | 7 | 1 | 1 | `A36ABFEDB6BF` | `3053E134B5C0` |

Earlier Clock checks covered 23,660 days, 3,380 weeks, 780 monthly decisions, 769 states and nine Unity save round trips. Earth checks covered 769 states, 130 nations and four viewports with worst reversal drift of 0.00001 pixels. The initial transaction command could not find its target. The retry passed Aurelith from 0 and 3 through close, reloads and rollback. These checks do not establish equivalence across other campaigns or every possible stage.

At 3840 × 2160 on 2026-12-21, Back at 12:14:36 reached the desk and Market at 12:14:51 reached Markets. Both superseded the request before preparation and mounted no Budget. Neither tests interruption after a completed read.

```text
EarlyCheck Outcome mode=Back enabled=True requested=True prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0 budgetMounts=0
EarlyCheck Interrupt mode=Back destination=desk budgetMounts=0
EarlyCheck Outcome mode=Market enabled=True requested=True prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0 budgetMounts=0
EarlyCheck Interrupt mode=Market destination=markets budgetMounts=0
```

The paused 12:15:12 run failed on the long Buildings artwork path in WIC and remained on Budget. A short directory junction to the same files allowed the 12:16:04 retry to match nine full Budget reads across interruptions, Capital, Pause All and Resume All. At 12:16:26 the 15 navigation actions completed, including first and repeat Market, Budget, Buildings, Back and Close, rapid switching and interrupted returns. Both successful runs reached the desktop check. These are functional checks only.

Preparing the report can lengthen the worker step or leave less time for the next click. Market can begin before Budget's end-of-frame observer runs. Check the complete sequence as well as individual reports and first feedback. First feedback is a Unity observation, not physical display latency. These fixtures do not establish release speed, visual equivalence or approval to ship.

#### Stage 1 audit

The target for Budget was met, but Market regressed in all five pairs. Every Budget request began during step 3. Every enabled run consumed the prepared report and opened Market during step 3, while all controls began Market during step 4. The median sequence shortened by 12.798 ms, but two sequences took 132.165 and 88.079 ms longer. The criterion below detects a Budget improvement only. The Market regression and different step positions preclude a general responsiveness claim.

The ten Live logs are embedded as selected lines in off/on, on/off, off/on, on/off, off/on order. All enabled samples count, including fallback. Compare medians of five per role using unrounded stopwatch ticks. Require at least 15% lower Budget median, at most 10% longer Budget-to-Market sequence, consistent observed states and evidence of consumption. Flag Market or first feedback median increases above 10 ms separately. A positive delta means slower. End frame records a Unity callback, not display latency. Market may start before the Budget end frame, so sequence time uses endpoints. Market step IDs describe scheduling. The controls assert restoration of the Treasury button and preservation of Food through refresh before paused Goods. This checks logged states only. Confirm launch settings, player exits and scenario identity separately.

The Live harness selects USA on Earth in a 3840 × 2160 window, enables the HUD test with persistent map buttons, and isolates save output. It issues Budget on the active step, toggles Treasury twice, submits Market, selects Food, checks the weekly refresh, pauses and selects Goods. Only the early-read switch changes between roles. A change in Market step indicates a different position in settlement. It can move delay from one action to another.

Each record gives the original SHA-256 followed by exact lines including only steps referenced by the two reports. The verifier hashes the extracts independently. Save the Python block as `early.py` in an empty directory and run `python -B early.py` with Python 3.9 or newer. No game, original logs or project files are required.

```python
import sys,re,hashlib
from pathlib import Path
from statistics import median

def check(ok,why):
    if not ok: raise ValueError(why)

def read(raw,on):
    lines=raw.decode('utf-8-sig').splitlines()
    def rows(label):
        return [dict(re.findall(r'(\w+)=([^ ]*)',x.partition(' firstFeedback=')[0]))
                for x in lines if x.startswith('EarlyCheck '+label)]
    def ints(d,fields):
        return [int(d[k]) for k in fields.split()]
    def ordered(t):
        check(0<t[0] and t==sorted(t),str(t))
    def boolean(d,k):
        return {'True':True,'False':False}[d[k]]
    check(not any(re.match(r'^\w*Exception:',s) for s in lines),'exception')
    for text in ('Display check Windowed 3840x2160 monitor 3840x2160',
                 'Treasury toggled twice during one live step',
                 'Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed'):
        check(lines.count(text)==1,text)
    drag,=[s for s in lines if s.startswith('Earth live drag ')]
    check(' week=1 ' in drag,'initial week')
    f,=rows('frequency=')
    hz=int(f['frequency'])
    check(hz>0,'frequency')
    def ms(a,b): return 1000*(b-a)/hz
    def verify(d,k,a,b):
        check(abs(float(d[k+'Ms'])-ms(a,b))<0.00051,k)
    steps={}
    for d in rows('Step '):
        i=int(d['id'])
        t=ints(d,'queued entered locked done resume accepted')
        ordered(t)
        check(i not in steps,'step')
        steps[i]=t
        for k,a,b in zip('queue lock work resume accept'.split(),t,t[1:]): verify(d,k,a,b)
    def report(d,name):
        check(d['route']==d['finalPanel']==name,name)
        a,s,h,u,v,z=ints(d,'input assigned first mount mounted painted')
        ordered([a,s,u,v,z])
        ordered([a,h])
        j,l,m,n=map(int,d['frames'].split('/'))
        ordered([j,l,n])
        ordered([j,m,n])
        for k,p,q in [('assignment',a,s),('firstFrame',a,h),('toMount',a,u),
                      ('mount',u,v),('content',a,v),('endFrame',a,z)]: verify(d,k,p,q)
        i=int(d['step'])
        active=boolean(d,'active')
        if i: check(steps[i][0]<=a<=steps[i][-1],name+' step')
        if active: check(i and a<=steps[i][3],name+' active')
        if name=='budget': check(active,'inactive Budget')
        return a,h,u,v,z,i,active
    b,m=rows('Report ')
    a,h,u,v,z,i,_=report(b,'budget')
    x,y,_,_,w,j,active=report(m,'markets')
    tr,=rows('Treasury ')
    before,after=ints(tr,'orderBefore orderAfter')
    check(after==before+2,'versions')
    p,q,r,s=ints(tr,'changeStart changeEnd revertStart revertEnd')
    ordered([v,p,q,r,s,x,w])
    verify(tr,'change',p,q)
    verify(tr,'revert',r,s)
    o,=rows('Outcome ')
    check(o['mode']=='Live' and boolean(o,'enabled')==on and o['budgetMounts']=='1','outcome')
    req,prep,used,fail=[boolean(o,k) for k in 'requested prepared consumed failed'.split()]
    start,end=ints(o,'readStart readEnd')
    check(not req or on,'disabled request')
    check(not (prep or used or fail or start or end) or req,'missing request')
    check(not used or prep,'missing result')
    check(not prep or (start and end and not fail),'bad result')
    check(not end or start,'missing start')
    if start:
        ordered([a,start,end or start,steps[i][3]])
        if used: ordered([end,u])
    labels=[k.partition(' firstFeedback=')[2] for k in lines if k.startswith('EarlyCheck Report ')]
    state=(i,before,after,b['firstPanel'],m['firstPanel'],*labels)
    print('Budget',i,'Market',j,'active',active,'req/prep/used/failed',req,prep,used,fail,
          o['phase'],'versions',before,after,'feedback',labels)
    return state,used,[ms(a,z),ms(x,w),ms(a,w),ms(a,h),ms(x,y)]

def main(paths):
    check(len(paths)==10,'pass ten Player.log paths in off/on on/off off/on on/off off/on order')
    states=set()
    counts=[0,0]
    seen=set()
    pairs=[{} for _ in range(5)]
    names=['Budget','Market','sequence','Budget-first','Market-first']
    print('ms',*names)
    for n,(path,mode) in enumerate(zip(paths,'0110011001')):
        raw=path.encode()
        sha=hashlib.sha256(raw).hexdigest()
        check(sha not in seen,'duplicate log')
        seen.add(sha)
        on=mode=='1'
        print(n//2+1,'on' if on else 'off',sha,end=' ')
        state,used,data=read(raw,on)
        states.add(state)
        counts[on]+=int(used)
        pairs[n//2][on]=data
        print(*(round(v,3) for v in data))
    print('consumed off/on',*counts,'distinct observed states',len(states))
    changes=[]
    for k,name in enumerate(names):
        off,on=([pair[mode][k] for pair in pairs] for mode in (False,True))
        a,b=median(off),median(on)
        change=(b-a)/a
        changes.append(change)
        delta=[y-x for x,y in zip(off,on)]
        print(f'{name} off={a:.3f} on={b:.3f} delta={b-a:+.3f} ({change:+.2%})',
              f'paired median={median(delta):+.3f} slower={sum(d>0 for d in delta)}/5',
              'FLAG >10ms' if k in (1,3,4) and b-a>10 else '',
              'pair deltas',*(round(d,3) for d in delta))
    ok=changes[0]<=-0.15 and changes[2]<=0.10 and len(states)==1 and counts[1]>0
    print('Meaningful observed gain' if ok else 'No meaningful gain established')


records=[
    ('9a9c8692975b9d0488e10b08e63dd2179f7f723a0a648f8b44d10acc35962967', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=129 week=1 samples=137 p99=11.2ms max=11.5ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyCheck frequency=10000000
EarlyCheck Step id=3 queued=902427490480 entered=902427490751 locked=902427490754 done=902428511879 resume=902428536400 accepted=902428536406 queueMs=0.027 lockMs=0.000 workMs=102.113 resumeMs=2.452 acceptMs=0.001
EarlyCheck Step id=4 queued=902428899891 entered=902428900115 locked=902428900118 done=902429093255 resume=902429111928 accepted=902429112190 queueMs=0.022 lockMs=0.000 workMs=19.314 resumeMs=1.867 acceptMs=0.026
EarlyCheck Report route=budget step=3 active=True input=902427496878 assigned=902427497557 first=902427507030 mount=902428703648 mounted=902428854711 painted=902428898572 frames=1725/1725/1754/1754 firstPanel=desk finalPanel=budget assignmentMs=0.068 firstFrameMs=1.015 toMountMs=120.677 mountMs=15.106 contentMs=135.783 endFrameMs=140.169 firstFeedback=Opening Budget…
EarlyCheck Report route=markets step=4 active=True input=902429084696 assigned=902429085070 first=902429110010 mount=902429278203 mounted=902429531787 painted=902429570062 frames=1755/1755/1760/1760 firstPanel=budget finalPanel=markets assignmentMs=0.037 firstFrameMs=2.531 toMountMs=19.351 mountMs=25.358 contentMs=44.709 endFrameMs=48.537 firstFeedback=Opening Market…
EarlyCheck Outcome mode=Live enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0 budgetMounts=1
EarlyCheck Treasury orderBefore=0 orderAfter=2 changeStart=902428902870 changeEnd=902428970660 revertStart=902428971497 revertEnd=902429079317 changeMs=6.779 revertMs=10.782
'''),
    ('9c335ffa36593369def5d4b28035a87b0c053273c0902d3fc0f1c1df923f3444', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=125 week=1 samples=133 p99=6.9ms max=16.0ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyCheck frequency=10000000
EarlyCheck Step id=3 queued=902561482191 entered=902561482378 locked=902561482381 done=902563023812 resume=902563034902 accepted=902563035520 queueMs=0.019 lockMs=0.000 workMs=154.143 resumeMs=1.109 acceptMs=0.062
EarlyCheck Report route=budget step=3 active=True input=902561488004 assigned=902561488805 first=902561505780 mount=902561898604 mounted=902562065444 painted=902562171489 frames=1742/1742/1752/1752 firstPanel=desk finalPanel=budget assignmentMs=0.080 firstFrameMs=1.778 toMountMs=41.060 mountMs=16.684 contentMs=57.744 endFrameMs=68.349 firstFeedback=Opening Budget…
EarlyCheck Report route=markets step=3 active=True input=902562131592 assigned=902562131735 first=902562171512 mount=902564450821 mounted=902564838514 painted=902564882835 frames=1752/1752/1807/1807 firstPanel=budget finalPanel=markets assignmentMs=0.014 firstFrameMs=3.992 toMountMs=231.923 mountMs=38.769 contentMs=270.692 endFrameMs=275.124 firstFeedback=Opening Market…
EarlyCheck Outcome mode=Live enabled=True requested=True prepared=True consumed=True failed=False phase=production readStart=902561706474 readEnd=902561853006 budgetMounts=1
EarlyCheck Treasury orderBefore=0 orderAfter=2 changeStart=902562068129 changeEnd=902562100546 revertStart=902562101228 revertEnd=902562129069 changeMs=3.242 revertMs=2.784
'''),
    ('f820afff63f7f07c19025a521267107beac571e9d3677bf0df4b623002be8b76', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=125 week=1 samples=133 p99=12.8ms max=18.5ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyCheck frequency=10000000
EarlyCheck Step id=3 queued=902699567991 entered=902699568217 locked=902699568219 done=902700966210 resume=902700982231 accepted=902700982553 queueMs=0.023 lockMs=0.000 workMs=139.799 resumeMs=1.602 acceptMs=0.032
EarlyCheck Report route=budget step=3 active=True input=902699575597 assigned=902699576481 first=902699595865 mount=902699984456 mounted=902700149149 painted=902700272524 frames=1747/1747/1757/1757 firstPanel=desk finalPanel=budget assignmentMs=0.088 firstFrameMs=2.027 toMountMs=40.886 mountMs=16.469 contentMs=57.355 endFrameMs=69.693 firstFeedback=Opening Budget…
EarlyCheck Report route=markets step=3 active=True input=902700217273 assigned=902700217453 first=902700272557 mount=902701150370 mounted=902701414004 painted=902701451834 frames=1757/1757/1779/1779 firstPanel=budget finalPanel=markets assignmentMs=0.018 firstFrameMs=5.528 toMountMs=93.310 mountMs=26.363 contentMs=119.673 endFrameMs=123.456 firstFeedback=Opening Market…
EarlyCheck Outcome mode=Live enabled=True requested=True prepared=True consumed=True failed=False phase=production readStart=902699813173 readEnd=902699963200 budgetMounts=1
EarlyCheck Treasury orderBefore=0 orderAfter=2 changeStart=902700152070 changeEnd=902700185480 revertStart=902700186310 revertEnd=902700214641 changeMs=3.341 revertMs=2.833
'''),
    ('96cf998565bce17316295ceff94c3ea9689f4fa79ea07331b5b08044ec5cf740', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=119 week=1 samples=127 p99=15.3ms max=17.2ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyCheck frequency=10000000
EarlyCheck Step id=3 queued=902835558341 entered=902835558539 locked=902835558541 done=902836654819 resume=902836685181 accepted=902836685188 queueMs=0.020 lockMs=0.000 workMs=109.628 resumeMs=3.036 acceptMs=0.001
EarlyCheck Step id=4 queued=902837085782 entered=902837086009 locked=902837086012 done=902837269887 resume=902837284860 accepted=902837285087 queueMs=0.023 lockMs=0.000 workMs=18.388 resumeMs=1.497 acceptMs=0.023
EarlyCheck Report route=budget step=3 active=True input=902835565216 assigned=902835566000 first=902835574286 mount=902836893661 mounted=902837046865 painted=902837084231 frames=1709/1709/1741/1741 firstPanel=desk finalPanel=budget assignmentMs=0.078 firstFrameMs=0.907 toMountMs=132.845 mountMs=15.320 contentMs=148.165 endFrameMs=151.902 firstFeedback=Opening Budget…
EarlyCheck Report route=markets step=4 active=True input=902837259716 assigned=902837259997 first=902837283105 mount=902837450990 mounted=902837716200 painted=902837755719 frames=1742/1742/1747/1747 firstPanel=budget finalPanel=markets assignmentMs=0.028 firstFrameMs=2.339 toMountMs=19.127 mountMs=26.521 contentMs=45.648 endFrameMs=49.600 firstFeedback=Opening Market…
EarlyCheck Outcome mode=Live enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0 budgetMounts=1
EarlyCheck Treasury orderBefore=0 orderAfter=2 changeStart=902837089919 changeEnd=902837152952 revertStart=902837153805 revertEnd=902837256591 changeMs=6.303 revertMs=10.279
'''),
    ('3c019fda6dc3be091ff253ef5256191e5560f5c5abbae48802963a76f4dc7616', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=125 week=1 samples=133 p99=15.3ms max=16.7ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyCheck frequency=10000000
EarlyCheck Step id=3 queued=902969379644 entered=902969379859 locked=902969379861 done=902970571710 resume=902970588181 accepted=902970588188 queueMs=0.022 lockMs=0.000 workMs=119.185 resumeMs=1.647 acceptMs=0.001
EarlyCheck Step id=4 queued=902970950350 entered=902970950556 locked=902970950560 done=902971149878 resume=902971164494 accepted=902971164830 queueMs=0.021 lockMs=0.000 workMs=19.932 resumeMs=1.462 acceptMs=0.034
EarlyCheck Report route=budget step=3 active=True input=902969387241 assigned=902969388129 first=902969397932 mount=902970754632 mounted=902970905461 painted=902970949047 frames=1727/1727/1760/1760 firstPanel=desk finalPanel=budget assignmentMs=0.089 firstFrameMs=1.069 toMountMs=136.739 mountMs=15.083 contentMs=151.822 endFrameMs=156.181 firstFeedback=Opening Budget…
EarlyCheck Report route=markets step=4 active=True input=902971072265 assigned=902971073141 first=902971121392 mount=902971331069 mounted=902971597495 painted=902971636052 frames=1761/1761/1767/1767 firstPanel=budget finalPanel=markets assignmentMs=0.088 firstFrameMs=4.913 toMountMs=25.880 mountMs=26.643 contentMs=52.523 endFrameMs=56.379 firstFeedback=Opening Market…
EarlyCheck Outcome mode=Live enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0 budgetMounts=1
EarlyCheck Treasury orderBefore=0 orderAfter=2 changeStart=902970953366 changeEnd=902971025621 revertStart=902971026622 revertEnd=902971064530 changeMs=7.226 revertMs=3.791
'''),
    ('dc9c0c3a93bfe3a14f558c9603d22a1a03c279d63ead1b68c467afd6053170fd', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=122 week=1 samples=130 p99=11.8ms max=14.7ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyCheck frequency=10000000
EarlyCheck Step id=3 queued=903103187302 entered=903103187497 locked=903103187500 done=903104322171 resume=903104337144 accepted=903104337404 queueMs=0.020 lockMs=0.000 workMs=113.467 resumeMs=1.497 acceptMs=0.026
EarlyCheck Report route=budget step=3 active=True input=903103194123 assigned=903103194906 first=903103209757 mount=903103603400 mounted=903103767743 painted=903103877636 frames=1736/1736/1746/1746 firstPanel=desk finalPanel=budget assignmentMs=0.078 firstFrameMs=1.563 toMountMs=40.928 mountMs=16.434 contentMs=57.362 endFrameMs=68.351 firstFeedback=Opening Budget…
EarlyCheck Report route=markets step=3 active=True input=903103834826 assigned=903103834945 first=903103877656 mount=903104503903 mounted=903104756413 painted=903104793205 frames=1746/1746/1762/1762 firstPanel=budget finalPanel=markets assignmentMs=0.012 firstFrameMs=4.283 toMountMs=66.908 mountMs=25.251 contentMs=92.159 endFrameMs=95.838 firstFeedback=Opening Market…
EarlyCheck Outcome mode=Live enabled=True requested=True prepared=True consumed=True failed=False phase=production readStart=903103435593 readEnd=903103579712 budgetMounts=1
EarlyCheck Treasury orderBefore=0 orderAfter=2 changeStart=903103770546 changeEnd=903103803900 revertStart=903103804531 revertEnd=903103832365 changeMs=3.335 revertMs=2.783
'''),
    ('5a29319e9dbc23f4f08f9d72e4ed869fba4ecf29ab32a6c73ffc557100589c17', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=142 week=1 samples=150 p99=12.3ms max=15.0ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyCheck frequency=10000000
EarlyCheck Step id=3 queued=903236104840 entered=903236105057 locked=903236105061 done=903237632741 resume=903237661748 accepted=903237662067 queueMs=0.022 lockMs=0.000 workMs=152.768 resumeMs=2.901 acceptMs=0.032
EarlyCheck Report route=budget step=3 active=True input=903236111336 assigned=903236111997 first=903236129376 mount=903236564953 mounted=903236741850 painted=903236866548 frames=1718/1718/1729/1729 firstPanel=desk finalPanel=budget assignmentMs=0.066 firstFrameMs=1.804 toMountMs=45.362 mountMs=17.690 contentMs=63.051 endFrameMs=75.521 firstFeedback=Opening Budget…
EarlyCheck Report route=markets step=3 active=True input=903236820833 assigned=903236821077 first=903236866572 mount=903237828540 mounted=903238135351 painted=903238173863 frames=1729/1729/1753/1753 firstPanel=budget finalPanel=markets assignmentMs=0.024 firstFrameMs=4.574 toMountMs=100.771 mountMs=30.681 contentMs=131.452 endFrameMs=135.303 firstFeedback=Opening Market…
EarlyCheck Outcome mode=Live enabled=True requested=True prepared=True consumed=True failed=False phase=production readStart=903236404424 readEnd=903236559646 budgetMounts=1
EarlyCheck Treasury orderBefore=0 orderAfter=2 changeStart=903236745264 changeEnd=903236781975 revertStart=903236782883 revertEnd=903236817927 changeMs=3.671 revertMs=3.504
'''),
    ('385379ca66fdec16e099f0bb7c9d4fc30ac6d422b067c3ae66a45191c553d6b9', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=124 week=1 samples=132 p99=11.2ms max=11.3ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyCheck frequency=10000000
EarlyCheck Step id=3 queued=903367051328 entered=903367051504 locked=903367051506 done=903368206202 resume=903368223446 accepted=903368223455 queueMs=0.018 lockMs=0.000 workMs=115.470 resumeMs=1.724 acceptMs=0.001
EarlyCheck Step id=4 queued=903368587505 entered=903368587764 locked=903368587767 done=903368778978 resume=903368784024 accepted=903368784270 queueMs=0.026 lockMs=0.000 workMs=19.121 resumeMs=0.505 acceptMs=0.025
EarlyCheck Report route=budget step=3 active=True input=903367056941 assigned=903367057683 first=903367067308 mount=903368390718 mounted=903368549190 painted=903368585875 frames=1695/1695/1727/1727 firstPanel=desk finalPanel=budget assignmentMs=0.074 firstFrameMs=1.037 toMountMs=133.378 mountMs=15.847 contentMs=149.225 endFrameMs=152.893 firstFeedback=Opening Budget…
EarlyCheck Report route=markets step=4 active=True input=903368757576 assigned=903368757920 first=903368782097 mount=903368950086 mounted=903369198861 painted=903369234171 frames=1728/1728/1733/1733 firstPanel=budget finalPanel=markets assignmentMs=0.034 firstFrameMs=2.452 toMountMs=19.251 mountMs=24.878 contentMs=44.129 endFrameMs=47.660 firstFeedback=Opening Market…
EarlyCheck Outcome mode=Live enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0 budgetMounts=1
EarlyCheck Treasury orderBefore=0 orderAfter=2 changeStart=903368591350 changeEnd=903368660560 revertStart=903368661375 revertEnd=903368753541 changeMs=6.921 revertMs=9.217
'''),
    ('c841e68215ecf90bac6e5b1bba9411218319e375bb0dded300ebfff79873a085', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=139 week=1 samples=147 p99=11.3ms max=16.8ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyCheck frequency=10000000
EarlyCheck Step id=3 queued=903505251165 entered=903505251374 locked=903505251378 done=903506449618 resume=903506463137 accepted=903506463143 queueMs=0.021 lockMs=0.000 workMs=119.824 resumeMs=1.352 acceptMs=0.001
EarlyCheck Step id=4 queued=903506908471 entered=903506908731 locked=903506908737 done=903507109967 resume=903507135734 accepted=903507136044 queueMs=0.026 lockMs=0.001 workMs=20.123 resumeMs=2.577 acceptMs=0.031
EarlyCheck Report route=budget step=3 active=True input=903505256709 assigned=903505257402 first=903505267191 mount=903506671393 mounted=903506856205 painted=903506907145 frames=1788/1788/1822/1822 firstPanel=desk finalPanel=budget assignmentMs=0.069 firstFrameMs=1.048 toMountMs=141.468 mountMs=18.481 contentMs=159.950 endFrameMs=165.044 firstFeedback=Opening Budget…
EarlyCheck Report route=markets step=4 active=True input=903507044846 assigned=903507046060 first=903507092386 mount=903507302349 mounted=903507564878 painted=903507609742 frames=1823/1823/1829/1829 firstPanel=budget finalPanel=markets assignmentMs=0.121 firstFrameMs=4.754 toMountMs=25.750 mountMs=26.253 contentMs=52.003 endFrameMs=56.490 firstFeedback=Opening Market…
EarlyCheck Outcome mode=Live enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0 budgetMounts=1
EarlyCheck Treasury orderBefore=0 orderAfter=2 changeStart=903506911887 changeEnd=903506993655 revertStart=903506994622 revertEnd=903507041363 changeMs=8.177 revertMs=4.674
'''),
    ('c47bfb87506864fc0efa10d352365cf6779f87a63879b1053bc1977169b34fe8', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=119 week=1 samples=127 p99=7.3ms max=14.9ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyCheck frequency=10000000
EarlyCheck Step id=3 queued=903639168002 entered=903639168172 locked=903639168175 done=903640705784 resume=903640726076 accepted=903640726644 queueMs=0.017 lockMs=0.000 workMs=153.761 resumeMs=2.029 acceptMs=0.057
EarlyCheck Report route=budget step=3 active=True input=903639173944 assigned=903639174596 first=903639190252 mount=903639584381 mounted=903639746219 painted=903639850744 frames=1701/1701/1711/1711 firstPanel=desk finalPanel=budget assignmentMs=0.065 firstFrameMs=1.631 toMountMs=41.044 mountMs=16.184 contentMs=57.228 endFrameMs=67.680 firstFeedback=Opening Budget…
EarlyCheck Report route=markets step=3 active=True input=903639811059 assigned=903639811269 first=903639850777 mount=903641976877 mounted=903642366692 painted=903642407765 frames=1711/1711/1762/1762 firstPanel=budget finalPanel=markets assignmentMs=0.021 firstFrameMs=3.972 toMountMs=216.582 mountMs=38.982 contentMs=255.563 endFrameMs=259.671 firstFeedback=Opening Market…
EarlyCheck Outcome mode=Live enabled=True requested=True prepared=True consumed=True failed=False phase=production readStart=903639406264 readEnd=903639549713 budgetMounts=1
EarlyCheck Treasury orderBefore=0 orderAfter=2 changeStart=903639748978 changeEnd=903639780687 revertStart=903639781196 revertEnd=903639808571 changeMs=3.171 revertMs=2.738
'''),
]
main([text for original_hash,text in records])
```

```text
consumed off/on 0 5 distinct observed states 1
Budget off=152.893 on=68.351 delta=-84.542 (-55.29%) paired median=-82.209 slower=0/5  pair deltas -71.821 -82.209 -87.829 -77.372 -97.364
Market off=49.600 on=135.303 delta=+85.703 (+172.79%) paired median=+87.643 slower=5/5 FLAG >10ms pair deltas 226.588 73.856 39.459 87.643 203.181
sequence off=219.050 on=206.253 delta=-12.798 (-5.84%) paired median=-11.470 slower=2/5  pair deltas 132.165 -31.427 -64.973 -11.47 88.079
Budget-first off=1.037 on=1.778 delta=+0.741 (+71.47%) paired median=+0.762 slower=5/5  pair deltas 0.762 1.12 0.494 0.767 0.583
Market-first off=2.531 on=4.283 delta=+1.752 (+69.19%) paired median=+1.461 slower=3/5  pair deltas 1.461 3.19 -0.63 2.122 -0.782
Meaningful observed gain
```

### Stage 2. Why Market never used the prepared read

The EarlyBoth series stopped after off/on/on because the quiet window changed. Exclude these three runs from performance comparisons. Market was requested from the rail during an active step in all three cases. Neither enabled run requested an early Market read, although both used a prepared Budget read. The original `Go` handler deferred navigation before `ReadReport` could register interest. Opening Budget directly bypassed that handler. These are observations of the old routing path, not evidence that Market data could never be read at a boundary.

| Role | Market step | Active | Budget consumed | Market early request / prepared / consumed | Log SHA-256 |
|---|---:|---|---|---|---|
| off | 4 | True | False | False / False / False | `c541119da77ad5514bd29700b8bbf0c6a1ac60ee50a6dfa639997eee4a9996c3` |
| on | 3 | True | True | False / False / False | `4637d730ac8dfdde76344554995ba5089640ce4d69ff1dc2f9379dab1100cea8` |
| on | 3 | True | True | False / False / False | `a3b6aecde7b54a05d82c58939f4b485ca8770585cc8a65d646a5302a37ed3a39` |

The initial native fixture expected a Market result on day index 1 and failed with `early-market-with-order unexpected result presence`. The day had no boundary callback. The revised fixture deliberately checks ordinary Market fallback on that day and exercises the early Market read with a queued order on day index 3. The detached Market data matched the ordinary read. The seven Yorsevholm records below matched the no-request control exactly before shortening the three SHA-256 values to twelve digits. The display day is the checkpoint after acceptance.

| Checkpoint | Day | Version | Pending | Snapshot | Market | Overview |
|---|---:|---:|---:|---|---|---|
| opening | 0 | 0 | 0 | `EE723D15164C` | `18C4C10DC635` | `6B989718DDE6` |
| early-budget | 1 | 0 | 0 | `5B9E168B31A6` | `18C4C10DC635` | `6B989718DDE6` |
| market-no-boundary-fallback | 2 | 0 | 0 | `50A933853747` | `18C4C10DC635` | `6B989718DDE6` |
| stale-before-clearing | 3 | 0 | 0 | `63737CA7306F` | `18C4C10DC635` | `6B989718DDE6` |
| early-market-with-order | 4 | 1 | 1 | `E65EE9EEFEAA` | `18C4C10DC635` | `6B989718DDE6` |
| later-day-in-batch | 6 | 1 | 1 | `EBF40BE94A97` | `18C4C10DC635` | `6B989718DDE6` |
| rollover | 7 | 1 | 1 | `A36ABFEDB6BF` | `5EABB1C7C71F` | `3053E134B5C0` |

### Stage 3. Submit both rail buttons

EarlyRail uses Unity navigation submit events on the enabled Budget and Market buttons. Both traverse `Go`. When enabled, eligible Budget and Market navigation during automatic playback can reach the report reader while the worker is active. This leaves eligibility, cancellation, publication and fallback decisions at the reader. The Capital tab remains outside this shortcut. The input timestamp precedes button dispatch. The first frame observes feedback and the mounted end frame observes panel completion. Neither includes hardware input latency or measures monitor scanout.

The runner selects USA on Earth at 3840 × 2160 windowed with isolated save output. It enables the direct static HUD test with persistent buttons and the navigation-response route. It exercises pause/run, Budget, two Treasury toggles, Market, Food through weekly refresh, pause and Goods. Compare only the Live mode within the same build, flipping `LEDGER_EARLY_ENABLED` in five pairs ordered off/on, on/off, off/on, on/off, off/on. Keep every fallback. The controls disable the early branch in the instrumented candidate.

The Budget criterion requires at least 15% lower median input-to-end-frame time and at most 10% regression in the median sequence from Budget input through Market end frame, consistent logged states and at least one consumed Budget read. Separately reject a Market median increase over 10 ms, and flag either first-feedback median increase over 10 ms. Use raw ticks before rounding. A positive delta means slower. Check Market step IDs because earlier Budget completion can change when Market gets submitted.

Candidate and probe SHA-256 fingerprints follow.

- `CampaignSession.cs` — `3ced139ed251ae7186f69575112f6fcbe182255ce3847d2f44f34b9352398552`
- `CampaignDesk.cs` — `37782e9a39d2412b65e54484c92350082e842d8e5c7da87c5b396fff93dd88b3`
- `CampaignFrame.cs` — `cceea0440d1d9ee9d8fc391430db63aca6ecf840884dc10a1d631de8de93f1c1`
- `CampaignSession.earlyrail.cs` — `55ae08ab644f8056cd3d93768d2103ac35123d0eb11631f54f33920124b5bf8d`
- `CampaignDesk.earlyrail.cs` — `6744b5e5e94ed592b47b2f2ea551bcdbdeaf0f021ae9268c4a17a1dc9ce975b8`
- `CampaignFrame.earlyrail.cs` — `12ce0cfb2f505854636d8056d27e82720f5cef4f6e6de63b6b8925a4af27e494`

#### Open issue for rapid Treasury changes

All five enabled Market reads started at the boundary named `freight`. The callback runs after labour and immediately **before** freight begins. The name identifies when the report became available to read. These observations cannot attribute the delay to freight processing.

| Market interval after the two Treasury actions | Off median, ms | On median, ms |
|---|---:|---:|
| Input to prepared read start | No early read | 42.28 |
| Prepared read start to end | No early read | 14.35 |
| Input to start of panel mount | 27.91 | 67.10 |
| Mount start to mounted panel | 24.50 | 31.38 |
| Mounted panel to observed end frame | 4.12 | 15.54 |

The enabled mount and post-mount medians were 31.3846 and 15.5352 ms from raw ticks. Using pre-rounded log fields would change the final decimal. The first two intervals fall inside the enabled input-to-mount interval. Each row uses its own median, so adding the rows cannot reconstruct the overall median. All five enabled Market clicks occurred on step 3 and all controls on step 4. This comparison cannot isolate a single cause. Keep this two-toggle sequence in the next review, separate from immediate interruption without orders.

#### Button comparison and offline audit

The final guard line applies separately to the Budget criterion. Each tuple holds the SHA-256 of a full original log followed by selected lines, retaining both reports, their referenced worker steps, outcomes and control checks. The embedded verifier hashes those selected lines independently. Save only the following Python block as `rail.py` in an empty directory and run `python -B rail.py` with Python 3.9 or later. This reproduces the checks and summary without the game or source logs. The same evidence cannot establish other campaigns, routes, artwork or release performance.

```text
Market consumed off/on 0 5
consumed off/on 0 5 distinct observed states 1
Budget off=156.601 on=73.698 delta=-82.904 (-52.94%) paired median=-82.904 slower=1/5  pair deltas -139.169 -82.904 20.526 -61.348 -133.209
Market off=55.844 on=114.829 delta=+58.985 (+105.62%) paired median=+54.516 slower=5/5 FLAG >10ms pair deltas 32.72 60.172 92.924 54.516 47.461
sequence off=222.998 on=184.148 delta=-38.850 (-17.42%) paired median=-37.448 slower=1/5  pair deltas -128.435 -37.448 100.058 -22.557 -108.902
Budget-first off=1.081 on=1.741 delta=+0.660 (+61.02%) paired median=+0.578 slower=3/5  pair deltas -0.123 0.614 0.918 0.578 -0.216
Market-first off=2.495 on=4.329 delta=+1.834 (+73.53%) paired median=+1.662 slower=5/5  pair deltas 1.605 1.583 1.662 2.692 1.943
Meaningful observed gain
Market guard FAIL
```

```python
import sys,re,hashlib
from pathlib import Path
from statistics import median

def check(ok,why):
    if not ok: raise ValueError(why)

def read(raw,on):
    lines=raw.decode('utf-8-sig').splitlines()
    def rows(label):
        return [dict(re.findall(r'(\w+)=([^ ]*)',x.partition(' firstFeedback=')[0]))
                for x in lines if x.startswith('EarlyRail '+label)]
    def ints(d,fields):
        return [int(d[k]) for k in fields.split()]
    def ordered(t):
        check(0<t[0] and t==sorted(t),str(t))
    def boolean(d,k):
        return {'True':True,'False':False}[d[k]]
    check(not any(re.match(r'^\w*Exception:',s) for s in lines),'exception')
    for text in ('Display check Windowed 3840x2160 monitor 3840x2160',
                 'Treasury toggled twice during one live step',
                 'Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed'):
        check(lines.count(text)==1,text)
    drag,=[s for s in lines if s.startswith('Earth live drag ')]
    check(' week=1 ' in drag,'initial week')
    f,=rows('frequency=')
    hz=int(f['frequency'])
    check(hz>0,'frequency')
    def ms(a,b): return 1000*(b-a)/hz
    def verify(d,k,a,b):
        check(abs(float(d[k+'Ms'])-ms(a,b))<0.00051,k)
    steps={}
    for d in rows('Step '):
        i=int(d['id'])
        t=ints(d,'queued entered locked done resume accepted')
        ordered(t)
        check(i not in steps,'step')
        steps[i]=t
        for k,a,b in zip('queue lock work resume accept'.split(),t,t[1:]): verify(d,k,a,b)
    def report(d,name):
        check(d['route']==d['finalPanel']==name,name)
        a,s,h,u,v,z=ints(d,'input assigned first mount mounted painted')
        dispatch=int(d['dispatched'])
        ordered([a,s,dispatch,h])
        verify(d,'dispatch',a,dispatch)
        ordered([a,s,u,v,z])
        ordered([a,h])
        j,l,m,n=map(int,d['frames'].split('/'))
        ordered([j,l,n])
        ordered([j,m,n])
        for k,p,q in [('assignment',a,s),('firstFrame',a,h),('toMount',a,u),
                      ('mount',u,v),('content',a,v),('endFrame',a,z)]: verify(d,k,p,q)
        i=int(d['step'])
        active=boolean(d,'active')
        if i: check(steps[i][0]<=a<=steps[i][-1],name+' step')
        if active: check(i and a<=steps[i][3],name+' active')
        if name=='budget': check(active,'inactive Budget')
        return a,h,u,v,z,i,active
    b,m=rows('Report ')
    a,h,u,v,z,i,_=report(b,'budget')
    x,y,marketMount,_,w,j,active=report(m,'markets')
    tr,=rows('Treasury ')
    before,after=ints(tr,'orderBefore orderAfter')
    check(after==before+2,'versions')
    p,q,r,s=ints(tr,'changeStart changeEnd revertStart revertEnd')
    ordered([v,p,q,r,s,x,w])
    verify(tr,'change',p,q)
    verify(tr,'revert',r,s)
    o,=rows('Outcome ')
    check(o['mode']=='Live' and boolean(o,'enabled')==on and o['budgetMounts']=='1','outcome')
    req,prep,used,fail=[boolean(o,k) for k in 'requested prepared consumed failed'.split()]
    start,end=ints(o,'readStart readEnd')
    check(not req or on,'disabled request')
    check(not (prep or used or fail or start or end) or req,'missing request')
    check(not used or prep,'missing result')
    check(not prep or (start and end and not fail),'bad result')
    check(not end or start,'missing start')
    if start:
        ordered([a,start,end or start,steps[i][3]])
        if used: ordered([end,u])
    market,=rows('MarketOutcome ')
    check(market['mode']=='Live' and boolean(market,'enabled')==on,'market mode')
    mr,mp,mu,mf=[boolean(market,k) for k in 'requested prepared consumed failed'.split()]
    ms0,ms1=ints(market,'readStart readEnd')
    check(not mr or (on and j>0),'invalid Market request')
    check(not (mp or mu or mf or ms0 or ms1) or mr,'missing Market request')
    check(not mu or mp,'missing Market result')
    check(not mp or (ms0 and ms1 and not mf),'bad Market result')
    check(not ms1 or ms0,'missing Market read start')
    if ms0:
        ordered([x,ms0,ms1 or ms0,steps[j][3]])
        if mu: ordered([ms1,marketMount])
    print('Market req/prep/used/failed',mr,mp,mu,mf,market['phase'],'readMs',round(ms(ms0,ms1),3) if ms1 else None)
    labels=[k.partition(' firstFeedback=')[2] for k in lines if k.startswith('EarlyRail Report ')]
    state=(i,before,after,b['firstPanel'],m['firstPanel'],*labels)
    print('Budget',i,'Market',j,'active',active,'req/prep/used/failed',req,prep,used,fail,
          o['phase'],'versions',before,after,'feedback',labels)
    return state,used,[ms(a,z),ms(x,w),ms(a,w),ms(a,h),ms(x,y)]

def main(paths):
    check(len(paths)==10,'pass ten Player.log paths in off/on on/off off/on on/off off/on order')
    states=set()
    counts=[0,0]
    marketCounts=[0,0]
    seen=set()
    pairs=[{} for _ in range(5)]
    names=['Budget','Market','sequence','Budget-first','Market-first']
    print('ms',*names)
    for n,(path,mode) in enumerate(zip(paths,'0110011001')):
        raw=path.encode("utf-8")
        sha=hashlib.sha256(raw).hexdigest()
        check(sha not in seen,'duplicate log')
        seen.add(sha)
        on=mode=='1'
        print(n//2+1,'on' if on else 'off',sha,end=' ')
        state,used,data=read(raw,on)
        states.add(state)
        counts[on]+=int(used)
        marketCounts[on]+=int(any(line.startswith(b'EarlyRail MarketOutcome ') and b' consumed=True ' in line for line in raw.splitlines()))
        pairs[n//2][on]=data
        print(*(round(v,3) for v in data))
    print('Market consumed off/on',*marketCounts)
    print('consumed off/on',*counts,'distinct observed states',len(states))
    changes=[]
    for k,name in enumerate(names):
        off,on=([pair[mode][k] for pair in pairs] for mode in (False,True))
        a,b=median(off),median(on)
        change=(b-a)/a
        changes.append(change)
        delta=[y-x for x,y in zip(off,on)]
        print(f'{name} off={a:.3f} on={b:.3f} delta={b-a:+.3f} ({change:+.2%})',
              f'paired median={median(delta):+.3f} slower={sum(d>0 for d in delta)}/5',
              'FLAG >10ms' if k in (1,3,4) and b-a>10 else '',
              'pair deltas',*(round(d,3) for d in delta))
    ok=changes[0]<=-0.15 and changes[2]<=0.10 and len(states)==1 and counts[1]>0
    print('Meaningful observed gain' if ok else 'No meaningful gain established')


records=[
    ('6333fe147e12878169450d4336c38da789eddc92fd11f3d37e77a309d2e58449', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=140 week=1 samples=148 p99=8.0ms max=14.4ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyRail frequency=10000000
EarlyRail Step id=3 queued=940432716699 entered=940432717006 locked=940432717009 done=940434398256 resume=940434416461 accepted=940434416466 queueMs=0.031 lockMs=0.000 workMs=168.125 resumeMs=1.821 acceptMs=0.001
EarlyRail Step id=4 queued=940434823428 entered=940434823758 locked=940434823762 done=940435011931 resume=940435028341 accepted=940435028635 queueMs=0.033 lockMs=0.000 workMs=18.817 resumeMs=1.641 acceptMs=0.029
EarlyRail Report route=budget step=3 active=True input=940432761987 dispatched=940432766013 dispatchMs=0.403 assigned=940432765922 first=940432780679 mount=940434624703 mounted=940434781294 painted=940434822481 frames=1756/1756/1798/1798 firstPanel=desk finalPanel=budget assignmentMs=0.394 firstFrameMs=1.869 toMountMs=186.272 mountMs=15.659 contentMs=201.931 endFrameMs=206.049 firstFeedback=Opening Budget…
EarlyRail Report route=markets step=4 active=True input=940435001370 dispatched=940435001617 dispatchMs=0.025 assigned=940435001590 first=940435026318 mount=940435194464 mounted=940435519333 painted=940435559812 frames=1799/1799/1804/1804 firstPanel=budget finalPanel=markets assignmentMs=0.022 firstFrameMs=2.495 toMountMs=19.309 mountMs=32.487 contentMs=51.796 endFrameMs=55.844 firstFeedback=Opening Market…
EarlyRail Outcome mode=Live enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0 budgetMounts=1
EarlyRail MarketOutcome mode=Live enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0
EarlyRail Treasury orderBefore=0 orderAfter=2 changeStart=940434824633 changeEnd=940434885888 revertStart=940434886742 revertEnd=940434998246 changeMs=6.126 revertMs=11.150
'''),
    ('9c582d3d2c7f6ddc8d6eb0a3e1bd13aee523be374b283ee67f3ad87fe38a7cf5', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=131 week=1 samples=139 p99=9.5ms max=11.4ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyRail frequency=10000000
EarlyRail Step id=3 queued=940591475664 entered=940591475843 locked=940591475845 done=940592875703 resume=940592999606 accepted=940592999866 queueMs=0.018 lockMs=0.000 workMs=139.986 resumeMs=12.390 acceptMs=0.026
EarlyRail Report route=budget step=3 active=True input=940591484771 dispatched=940591492962 dispatchMs=0.819 assigned=940591485881 first=940591502237 mount=940591893072 mounted=940592052090 painted=940592153571 frames=1718/1718/1728/1728 firstPanel=desk finalPanel=budget assignmentMs=0.111 firstFrameMs=1.747 toMountMs=40.830 mountMs=15.902 contentMs=56.732 endFrameMs=66.880 firstFeedback=Opening Budget…
EarlyRail Report route=markets step=3 active=True input=940592112597 dispatched=940592114425 dispatchMs=0.183 assigned=940592112727 first=940592153591 mount=940592529488 mounted=940592843334 painted=940592998242 frames=1728/1728/1738/1738 firstPanel=budget finalPanel=markets assignmentMs=0.013 firstFrameMs=4.099 toMountMs=41.689 mountMs=31.385 contentMs=73.074 endFrameMs=88.565 firstFeedback=Opening Market…
EarlyRail Outcome mode=Live enabled=True requested=True prepared=True consumed=True failed=False phase=production readStart=940591723058 readEnd=940591865711 budgetMounts=1
EarlyRail MarketOutcome mode=Live enabled=True requested=True prepared=True consumed=True failed=False phase=freight readStart=940592307514 readEnd=940592444249
EarlyRail Treasury orderBefore=0 orderAfter=2 changeStart=940592052702 changeEnd=940592083586 revertStart=940592084056 revertEnd=940592110372 changeMs=3.088 revertMs=2.632
'''),
    ('b9ea04dee78e50d709b60130ed0042decb30455276ad5f9747e867d9c311e87d', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=124 week=1 samples=132 p99=15.9ms max=16.6ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyRail frequency=10000000
EarlyRail Step id=3 queued=940763622552 entered=940763622771 locked=940763622774 done=940765369600 resume=940765489925 accepted=940765490164 queueMs=0.022 lockMs=0.000 workMs=174.683 resumeMs=12.033 acceptMs=0.024
EarlyRail Report route=budget step=3 active=True input=940763633446 dispatched=940763641896 dispatchMs=0.845 assigned=940763634576 first=940763650395 mount=940764081122 mounted=940764255272 painted=940764370423 frames=1738/1738/1749/1749 firstPanel=desk finalPanel=budget assignmentMs=0.113 firstFrameMs=1.695 toMountMs=44.768 mountMs=17.415 contentMs=62.183 endFrameMs=73.698 firstFeedback=Opening Budget…
EarlyRail Report route=markets step=3 active=True input=940764326176 dispatched=940764328211 dispatchMs=0.204 assigned=940764326337 first=940764370454 mount=940764997152 mounted=940765333592 painted=940765488944 frames=1749/1749/1765/1765 firstPanel=budget finalPanel=markets assignmentMs=0.016 firstFrameMs=4.428 toMountMs=67.098 mountMs=33.644 contentMs=100.742 endFrameMs=116.277 firstFeedback=Opening Market…
EarlyRail Outcome mode=Live enabled=True requested=True prepared=True consumed=True failed=False phase=production readStart=940763908058 readEnd=940764069136 budgetMounts=1
EarlyRail MarketOutcome mode=Live enabled=True requested=True prepared=True consumed=True failed=False phase=freight readStart=940764748970 readEnd=940764899610
EarlyRail Treasury orderBefore=0 orderAfter=2 changeStart=940764256229 changeEnd=940764291781 revertStart=940764292574 revertEnd=940764323568 changeMs=3.555 revertMs=3.099
'''),
    ('78df7b2a883ba3477d3ed51b463492496cf0711967a51ff77a482d8c5b3b0951', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=127 week=1 samples=135 p99=12.3ms max=12.4ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyRail frequency=10000000
EarlyRail Step id=3 queued=940924091189 entered=940924091396 locked=940924091399 done=940925251189 resume=940925257829 accepted=940925257835 queueMs=0.021 lockMs=0.000 workMs=115.979 resumeMs=0.664 acceptMs=0.001
EarlyRail Step id=4 queued=940925672122 entered=940925672357 locked=940925672360 done=940925863554 resume=940925886810 accepted=940925887140 queueMs=0.024 lockMs=0.000 workMs=19.119 resumeMs=2.326 acceptMs=0.033
EarlyRail Report route=budget step=3 active=True input=940924104745 dispatched=940924106218 dispatchMs=0.147 assigned=940924106142 first=940924115555 mount=940925465618 mounted=940925629195 painted=940925670757 frames=1720/1720/1753/1753 firstPanel=desk finalPanel=budget assignmentMs=0.140 firstFrameMs=1.081 toMountMs=136.087 mountMs=16.358 contentMs=152.445 endFrameMs=156.601 firstFeedback=Opening Budget…
EarlyRail Report route=markets step=4 active=True input=940925773682 dispatched=940925774011 dispatchMs=0.033 assigned=940925773976 first=940925802126 mount=940926053487 mounted=940926298473 painted=940926334727 frames=1754/1754/1761/1761 firstPanel=budget finalPanel=markets assignmentMs=0.029 firstFrameMs=2.844 toMountMs=27.981 mountMs=24.499 contentMs=52.479 endFrameMs=56.105 firstFeedback=Opening Market…
EarlyRail Outcome mode=Live enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0 budgetMounts=1
EarlyRail MarketOutcome mode=Live enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0
EarlyRail Treasury orderBefore=0 orderAfter=2 changeStart=940925672816 changeEnd=940925738670 revertStart=940925739660 revertEnd=940925769568 changeMs=6.585 revertMs=2.991
'''),
    ('a53a89b07d437a478c1c5db9a77fbbe14aa64a6376cf53a093eab1f1486a9670', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=130 week=1 samples=138 p99=9.0ms max=9.7ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyRail frequency=10000000
EarlyRail Step id=3 queued=941075574223 entered=941075574412 locked=941075574414 done=941076717419 resume=941076742211 accepted=941076742218 queueMs=0.019 lockMs=0.000 workMs=114.301 resumeMs=2.479 acceptMs=0.001
EarlyRail Step id=4 queued=941077142894 entered=941077143113 locked=941077143115 done=941077319106 resume=941077343196 accepted=941077343465 queueMs=0.022 lockMs=0.000 workMs=17.599 resumeMs=2.409 acceptMs=0.027
EarlyRail Report route=budget step=3 active=True input=941075583680 dispatched=941075584875 dispatchMs=0.120 assigned=941075584791 first=941075594065 mount=941076950382 mounted=941077102588 painted=941077141196 frames=1754/1754/1787/1787 firstPanel=desk finalPanel=budget assignmentMs=0.111 firstFrameMs=1.039 toMountMs=136.670 mountMs=15.221 contentMs=151.891 endFrameMs=155.752 firstFeedback=Opening Budget…
EarlyRail Report route=markets step=4 active=True input=941077232231 dispatched=941077232400 dispatchMs=0.017 assigned=941077232377 first=941077258521 mount=941077511343 mounted=941077749091 painted=941077790251 frames=1788/1788/1795/1795 firstPanel=budget finalPanel=markets assignmentMs=0.015 firstFrameMs=2.629 toMountMs=27.911 mountMs=23.775 contentMs=51.686 endFrameMs=55.802 firstFeedback=Opening Market…
EarlyRail Outcome mode=Live enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0 budgetMounts=1
EarlyRail MarketOutcome mode=Live enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0
EarlyRail Treasury orderBefore=0 orderAfter=2 changeStart=941077143470 changeEnd=941077199241 revertStart=941077200056 revertEnd=941077229334 changeMs=5.577 revertMs=2.928
'''),
    ('bad8cdf34c741eb372f0fa39f3f4fc05edf1a860855ff34b4326d1afe3b718bd', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=140 week=1 samples=148 p99=16.1ms max=17.9ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyRail frequency=10000000
EarlyRail Step id=3 queued=941248795641 entered=941248795890 locked=941248795896 done=941251833271 resume=941252016998 accepted=941252017263 queueMs=0.025 lockMs=0.001 workMs=303.738 resumeMs=18.373 acceptMs=0.027
EarlyRail Report route=budget step=3 active=True input=941248808633 dispatched=941248818847 dispatchMs=1.021 assigned=941248810256 first=941248828196 mount=941250161695 mounted=941250452012 painted=941250571407 frames=1965/1965/1996/1996 firstPanel=desk finalPanel=budget assignmentMs=0.162 firstFrameMs=1.956 toMountMs=135.306 mountMs=29.032 contentMs=164.338 endFrameMs=176.277 firstFeedback=Opening Budget…
EarlyRail Report route=markets step=3 active=True input=941250528521 dispatched=941250530359 dispatchMs=0.184 assigned=941250528646 first=941250571428 mount=941251364565 mounted=941251782280 painted=941252015783 frames=1996/1996/2016/2016 firstPanel=budget finalPanel=markets assignmentMs=0.013 firstFrameMs=4.291 toMountMs=83.604 mountMs=41.772 contentMs=125.376 endFrameMs=148.726 firstFeedback=Opening Market…
EarlyRail Outcome mode=Live enabled=True requested=True prepared=True consumed=True failed=False phase=production readStart=941249236414 readEnd=941250127891 budgetMounts=1
EarlyRail MarketOutcome mode=Live enabled=True requested=True prepared=True consumed=True failed=False phase=freight readStart=941250974456 readEnd=941251203480
EarlyRail Treasury orderBefore=0 orderAfter=2 changeStart=941250452952 changeEnd=941250498053 revertStart=941250498434 revertEnd=941250526359 changeMs=4.510 revertMs=2.793
'''),
    ('60237efaf4a889d0227e3fb0aef33c2174c1a476aff06d21dc0af5975139414f', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=129 week=1 samples=137 p99=9.9ms max=11.3ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyRail frequency=10000000
EarlyRail Step id=3 queued=941404281771 entered=941404281938 locked=941404281941 done=941405996952 resume=941406136428 accepted=941406136747 queueMs=0.017 lockMs=0.000 workMs=171.501 resumeMs=13.948 acceptMs=0.032
EarlyRail Report route=budget step=3 active=True input=941404293713 dispatched=941404300820 dispatchMs=0.711 assigned=941404294897 first=941404309278 mount=941404740342 mounted=941404916210 painted=941405036906 frames=1742/1742/1753/1753 firstPanel=desk finalPanel=budget assignmentMs=0.118 firstFrameMs=1.557 toMountMs=44.663 mountMs=17.587 contentMs=62.250 endFrameMs=74.319 firstFeedback=Opening Budget…
EarlyRail Report route=markets step=3 active=True input=941404986904 dispatched=941404988779 dispatchMs=0.188 assigned=941404987083 first=941405036933 mount=941405664587 mounted=941405975801 painted=941406135197 frames=1753/1753/1769/1769 firstPanel=budget finalPanel=markets assignmentMs=0.018 firstFrameMs=5.003 toMountMs=67.768 mountMs=31.121 contentMs=98.890 endFrameMs=114.829 firstFeedback=Opening Market…
EarlyRail Outcome mode=Live enabled=True requested=True prepared=True consumed=True failed=False phase=production readStart=941404551492 readEnd=941404710159 budgetMounts=1
EarlyRail MarketOutcome mode=Live enabled=True requested=True prepared=True consumed=True failed=False phase=freight readStart=941405409913 readEnd=941405553449
EarlyRail Treasury orderBefore=0 orderAfter=2 changeStart=941404917076 changeEnd=941404953351 revertStart=941404954202 revertEnd=941404984239 changeMs=3.628 revertMs=3.004
'''),
    ('fcbbc8ef1e7d91b606acc803ad49819af2386202a4a4eb85332631dd0f76344f', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=122 week=1 samples=130 p99=12.6ms max=30.6ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyRail frequency=10000000
EarlyRail Step id=3 queued=941577703852 entered=941577704148 locked=941577704156 done=941578696387 resume=941578704035 accepted=941578704042 queueMs=0.030 lockMs=0.001 workMs=99.223 resumeMs=0.765 acceptMs=0.001
EarlyRail Step id=4 queued=941579072175 entered=941579072379 locked=941579072382 done=941579289256 resume=941579327605 accepted=941579327829 queueMs=0.020 lockMs=0.000 workMs=21.687 resumeMs=3.835 acceptMs=0.022
EarlyRail Report route=budget step=3 active=True input=941577714342 dispatched=941577715762 dispatchMs=0.142 assigned=941577715662 first=941577724131 mount=941578870667 mounted=941579027704 painted=941579071012 frames=1970/1970/1998/1998 firstPanel=desk finalPanel=budget assignmentMs=0.132 firstFrameMs=0.979 toMountMs=115.633 mountMs=15.704 contentMs=131.336 endFrameMs=135.667 firstFeedback=Opening Budget…
EarlyRail Report route=markets step=4 active=True input=941579178254 dispatched=941579178374 dispatchMs=0.012 assigned=941579178356 first=941579201362 mount=941579494106 mounted=941579737848 painted=941579781392 frames=1999/1999/2007/2007 firstPanel=budget finalPanel=markets assignmentMs=0.010 firstFrameMs=2.311 toMountMs=31.585 mountMs=24.374 contentMs=55.959 endFrameMs=60.314 firstFeedback=Opening Market…
EarlyRail Outcome mode=Live enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0 budgetMounts=1
EarlyRail MarketOutcome mode=Live enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0
EarlyRail Treasury orderBefore=0 orderAfter=2 changeStart=941579073099 changeEnd=941579146902 revertStart=941579147468 revertEnd=941579176054 changeMs=7.380 revertMs=2.859
'''),
    ('92c18c27d8fc59af1bac05b89706d9dd5f6fe1acc46158e2c5c014e3b2eadfc3', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=144 week=1 samples=152 p99=7.8ms max=11.4ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyRail frequency=10000000
EarlyRail Step id=3 queued=941735809507 entered=941735809743 locked=941735809746 done=941737405188 resume=941737414770 accepted=941737414775 queueMs=0.024 lockMs=0.000 workMs=159.544 resumeMs=0.958 acceptMs=0.001
EarlyRail Step id=4 queued=941737823482 entered=941737823686 locked=941737823688 done=941738021290 resume=941738036151 accepted=941738036391 queueMs=0.020 lockMs=0.000 workMs=19.760 resumeMs=1.486 acceptMs=0.024
EarlyRail Report route=budget step=3 active=True input=941735851830 dispatched=941735856988 dispatchMs=0.516 assigned=941735856826 first=941735871399 mount=941737623013 mounted=941737781405 painted=941737822127 frames=1747/1747/1787/1787 firstPanel=desk finalPanel=budget assignmentMs=0.500 firstFrameMs=1.957 toMountMs=177.118 mountMs=15.839 contentMs=192.958 endFrameMs=197.030 firstFeedback=Opening Budget…
EarlyRail Report route=markets step=4 active=True input=941738010401 dispatched=941738010631 dispatchMs=0.023 assigned=941738010606 first=941738034261 mount=941738202239 mounted=941738467643 painted=941738510863 frames=1788/1788/1793/1793 firstPanel=budget finalPanel=markets assignmentMs=0.021 firstFrameMs=2.386 toMountMs=19.184 mountMs=26.540 contentMs=45.724 endFrameMs=50.046 firstFeedback=Opening Market…
EarlyRail Outcome mode=Live enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0 budgetMounts=1
EarlyRail MarketOutcome mode=Live enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0
EarlyRail Treasury orderBefore=0 orderAfter=2 changeStart=941737824116 changeEnd=941737900355 revertStart=941737901202 revertEnd=941738007376 changeMs=7.624 revertMs=10.617
'''),
    ('239e1b92bc161f27a27d0f17f9098312dd7bbb39ed3e00d0a856ac2916b30c41', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=134 week=1 samples=142 p99=17.7ms max=19.7ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyRail frequency=10000000
EarlyRail Step id=3 queued=941899977286 entered=941899977526 locked=941899977529 done=941901433384 resume=941901558372 accepted=941901558617 queueMs=0.024 lockMs=0.000 workMs=145.586 resumeMs=12.499 acceptMs=0.025
EarlyRail Report route=budget step=3 active=True input=941899987166 dispatched=941899995749 dispatchMs=0.858 assigned=941899988508 first=941900004572 mount=941900355711 mounted=941900518353 painted=941900625376 frames=1793/1793/1802/1802 firstPanel=desk finalPanel=budget assignmentMs=0.134 firstFrameMs=1.741 toMountMs=36.855 mountMs=16.264 contentMs=53.119 endFrameMs=63.821 firstFeedback=Opening Budget…
EarlyRail Report route=markets step=3 active=True input=941900582107 dispatched=941900583860 dispatchMs=0.175 assigned=941900582254 first=941900625399 mount=941901126422 mounted=941901412560 painted=941901557175 frames=1802/1802/1815/1815 firstPanel=budget finalPanel=markets assignmentMs=0.015 firstFrameMs=4.329 toMountMs=54.432 mountMs=28.614 contentMs=83.045 endFrameMs=97.507 firstFeedback=Opening Market…
EarlyRail Outcome mode=Live enabled=True requested=True prepared=True consumed=True failed=False phase=production readStart=941900200101 readEnd=941900345084 budgetMounts=1
EarlyRail MarketOutcome mode=Live enabled=True requested=True prepared=True consumed=True failed=False phase=freight readStart=941900879915 readEnd=941901015409
EarlyRail Treasury orderBefore=0 orderAfter=2 changeStart=941900519122 changeEnd=941900551553 revertStart=941900552411 revertEnd=941900579524 changeMs=3.243 revertMs=2.711
'''),
]

logs=[text for sha,text in records]
main(logs)
def market_ms(log):
    hz,=re.findall(r'^EarlyRail frequency=(\d+)',log,re.M)
    row,=[s for s in log.splitlines() if s.startswith('EarlyRail Report route=markets ')]
    d=dict(re.findall(r'(\w+)=([^ ]+)',row))
    return 1000*(int(d['painted'])-int(d['input']))/int(hz)
off,on=[median(market_ms(s) for s,mode in zip(logs,'0110011001') if mode==role) for role in '01']
print('Market guard', 'FAIL' if on-off>10 else 'PASS')

# Market after the two Treasury actions, using the same ten raw logs.
def treasury_spans(log):
    hz,=re.findall(r'^EarlyRail frequency=(\d+)',log,re.M)
    def row(prefix):
        text,=[line for line in log.splitlines() if line.startswith('EarlyRail '+prefix)]
        return dict(re.findall(r'(\w+)=([^ ]+)',text))
    m=row('Report route=markets ')
    outcome=row('MarketOutcome ')
    enabled=outcome['enabled']=='True'
    assert m['step']==('3' if enabled else '4')
    a,b,c,d=[int(m[k]) for k in ('input','mount','mounted','painted')]
    x,y=[int(outcome[k]) for k in ('readStart','readEnd')]
    if enabled:
        assert outcome['phase']=='freight' and outcome['consumed']=='True'
        assert a<=x<=y<=b
    else:
        assert x==y==0 and outcome['requested']=='False'
    return enabled,[(q-p)*1000/int(hz) for p,q in [(a,b),(b,c),(c,d)]+([(a,x),(x,y)] if enabled else [])]
points=[treasury_spans(log) for log in logs]
for role,expected in [(False,[27.91,24.50,4.12]),(True,[67.10,31.38,15.54,42.28,14.35])]:
    spans=[v for enabled,v in points if enabled==role]
    assert len(spans)==5
    medians=[round(median(column),2) for column in zip(*spans)]
    print('Treasury to Market phase medians',role,medians)
    assert medians==expected
    if role: assert [round(median(x),4) for x in list(zip(*spans))[1:3]]==[31.3846,15.5352]

```

### Immediate Market interruption on the same active step

The previous post-Treasury Market guard **failed**. This separate diagnostic tests whether the Market button responds faster when it immediately supersedes Budget on the same day. It cannot overturn that failure or establish a benefit for Market after Treasury. The interrupted sequence skips the Budget mount and both orders. This changes the timing of the Market input.

The USA Earth HUD harness used the private EarlyRail IL2CPP Master player at 3840 × 2160 with the same launcher and isolated output as the Live series. Market mode submits both enabled rail buttons in one frame on active step 3 in week 1 and immediately pauses. No Treasury action runs. The completion marker requires unchanged order version, no surviving request, no Budget mount, attached Market content, the original Earth surface, paused speed and an idle worker after the extra frames. This does not assert that no simulated day elapsed. The player verified the order version internally without logging its numeric value.

The ten Live and ten interruption logs agreed on the application location, engine, renderer and driver. The staged source manifest matched the EarlyRail probe. The following files predated the Live trials and were fingerprinted at audit time. No per-launch binary hash was logged.

- `Ledger.exe` — `cfc9da83b714ae6fb72fab47956a406e3a82d2fdce7a2515d3d35350a6cbc053`
- `UnityPlayer.dll` — `b4c33f8867e4ccfd2e18e972411227583c4e21bb1fb2ef9f0a42c42ccdf92fc9`
- `GameAssembly.dll` — `f0fb82c32baa1c0a0a221a4239657b4a801fa703253fa408770f389d3fc81e7b`
- `Ledger_Data/il2cpp_data/Metadata/global-metadata.dat` — `c6e2a09d62874672bb13c78784ca24a811be77f0f9fa7d2ba6c887cb745fc845`

The prespecified same-day test requires at least 15% lower median Market input-to-mounted-end-frame time with matching logged states. Order was off/on, on/off, off/on, on/off, off/on. Retain all fallbacks. Check Market feedback and destination within these ten runs and report elapsed time from both queuing and worker entry to each button input. A negative worker offset would mean input preceded worker entry. Summary values in milliseconds give medians, ranges and on-minus-off paired changes. Sequence runs from Budget input to Market end frame.

```text
Market consumed off/on 0 5 distinct states 1
Market off=188.969 [156.399,204.970] on=92.590 [84.575,105.928] delta=-96.379 (-51.00%) paired median=-91.726 slower=0/5 pair deltas -83.041 -91.726 -103.215 -64.409 -110.649
Market-first off=0.440 [0.293,0.494] on=1.730 [1.325,2.573] delta=+1.291 (+293.65%) paired median=+1.291 slower=5/5 pair deltas 2.08 0.891 1.291 1.196 1.73
queue-Budget off=1.057 [1.028,5.719] on=1.167 [0.870,2.123] delta=+0.110 (+10.41%) paired median=-0.077 slower=2/5 pair deltas -1.528 -0.077 -4.85 0.147 0.139
queue-Market off=2.003 [1.823,6.808] on=2.701 [2.242,8.369] delta=+0.698 (+34.84%) paired median=+0.698 slower=4/5 pair deltas 1.561 0.698 -4.462 0.596 0.957
worker-Budget off=1.039 [0.999,5.699] on=1.146 [0.852,2.103] delta=+0.107 (+10.32%) paired median=-0.078 slower=2/5 pair deltas -1.526 -0.078 -4.847 0.147 0.147
worker-Market off=1.985 [1.803,6.786] on=2.681 [2.224,8.349] delta=+0.696 (+35.07%) paired median=+0.696 slower=4/5 pair deltas 1.563 0.696 -4.46 0.596 0.966
sequence off=192.125 [157.166,205.955] on=94.225 [86.296,112.174] delta=-97.900 (-50.96%) paired median=-90.952 slower=0/5 pair deltas -79.952 -90.952 -102.827 -63.96 -109.831
Same-step 15% response criterion PASS
The prior post-Treasury Market guard remains failed.
```

Save the following code alone as `market.py` and run `python -B market.py` with Python 3.9 or newer from an empty directory. Each tuple pairs the original log SHA-256 with selected raw lines. The code hashes the extracts independently. It verifies the logged evidence and recomputes all timings without requiring the game. Application path and file checks required the original workspace.

```python
import hashlib,re,sys
from pathlib import Path
from statistics import median

def check(ok,label):
    if not ok: raise ValueError(label)

def parse(raw,on):
    lines=raw.decode('utf-8-sig').splitlines()
    def rows(prefix):
        return [dict(re.findall(r'(\w+)=([^ ]*)',line.partition(' firstFeedback=')[0]))
                for line in lines if line.startswith('EarlyRail '+prefix)]
    def values(row,names): return [int(row[k]) for k in names.split()]
    def flag(row,k): return {'True':True,'False':False}[row[k]]
    def ordered(*a): check(a[0]>0 and list(a)==sorted(a),a)
    check(not any(re.search(r'^\w*Exception:',s) for s in lines),'exception')
    for exact in ['Display check Windowed 3840x2160 monitor 3840x2160',
                  'EarlyRail Interrupt mode=Market destination=markets budgetMounts=0']:
        check(lines.count(exact)==1,exact)
    check(not rows('Treasury ') and not any(s.startswith('Treasury toggled') for s in lines),'orders')
    drag,=[s for s in lines if s.startswith('Earth live drag ')]
    check(' week=1 ' in drag,'week')
    engine,=[s for s in lines if s.startswith('Initialize engine version:')]
    f,=rows('frequency=')
    hz=int(f['frequency'])
    check(hz>0,'frequency')
    def ms(a,b): return 1000*(b-a)/hz
    def verify(row,k,a,b):
        check(abs(float(row[k+'Ms'])-ms(a,b))<0.00051,k)
    b,m=rows('Report ')
    check(b['route']=='budget' and m['route']==m['finalPanel']=='markets','destinations')
    check(b['step']==m['step']=='3' and flag(b,'active') and flag(m,'active'),'same active step')
    check(b['firstPanel']==m['firstPanel']=='desk' and not b['finalPanel'],'panel')
    step,=[d for d in rows('Step ') if d['id']==b['step']]
    times=values(step,'queued entered locked done resume accepted')
    ordered(*times)
    for k,a,z in zip('queue lock work resume accept'.split(),times,times[1:]):verify(step,k,a,z)
    queue,entered,locked,done,resume,accepted=times
    def submit(d):
        a,s,t,h=values(d,'input assigned dispatched first')
        ordered(queue,a,s,t,h)
        ordered(a,done)
        for k,p in [('assignment',s),('dispatch',t),('firstFrame',h)]:verify(d,k,a,p)
        return a,t,h
    a,t,h=submit(b)
    x,d,y=submit(m)
    ordered(t,x,d,h)
    ordered(d,y)
    b0,b1,b2,b3=map(int,b['frames'].split('/'))
    m0,m1,m2,m3=map(int,m['frames'].split('/'))
    check(b0==m0 and b1==m1 and b2==b3==0,'same-frame interruption')
    ordered(m0,m1,m3)
    ordered(m0,m2,m3)
    check(values(b,'mount mounted painted')==[0,0,0],'Budget mounted')
    check(all(float(b[k+'Ms'])==-1 for k in ('toMount','mount','content','endFrame')),'Budget timings')
    u,v,w=values(m,'mount mounted painted')
    ordered(x,u,v,w)
    for k,p,q in [('toMount',x,u),('mount',u,v),('content',x,v),('endFrame',x,w)]: verify(m,k,p,q)
    outcome,=rows('Outcome ')
    market,=rows('MarketOutcome ')
    check(outcome['budgetMounts']=='0' and not flag(outcome,'consumed'),'Budget consumed')
    for r,begin in [(outcome,a),(market,x)]:
        check(r['mode']=='Market' and flag(r,'enabled')==on,'mode')
        req,prep,used,failed=[flag(r,k) for k in ('requested','prepared','consumed','failed')]
        start,end=values(r,'readStart readEnd')
        check(not req or on,'disabled request')
        check(not (prep or used or failed or start or end) or req,'missing request')
        check(not used or prep,'unprepared consumption')
        check(not prep or (start and end and not failed),'invalid result')
        check(not end or start,'missing read start')
        if start: ordered(begin,start,end or start,done)
        if used: ordered(end,u)
    feedback,=[s.split(' firstFeedback=')[1] for s in lines if s.startswith('EarlyRail Report route=markets ')]
    return (engine,hz,feedback),used,[ms(x,w),ms(x,y),ms(queue,a),ms(queue,x),ms(entered,a),ms(entered,x),ms(a,w)]

def audit(logs):
    check(len(logs)==10 and len(set(logs))==10,'need ten distinct ordered logs')
    pairs=[{} for i in range(5)]
    states=set()
    counts=[0,0]
    names=['Market','Market-first','queue-Budget','queue-Market','worker-Budget','worker-Market','sequence']
    print('ms',*names)
    for i,(raw,role) in enumerate(zip(logs,'0110011001')):
        on=role=='1'
        key,used,data=parse(raw,on)
        counts[on]+=used
        states.add(key)
        pairs[i//2][on]=data
        print(i//2+1,'on' if on else 'off',hashlib.sha256(raw).hexdigest(),'used',used,*(round(x,3) for x in data))
    print('Market consumed off/on',*counts,'distinct states',len(states))
    for i,name in enumerate(names):
        off,on=[[p[j][i] for p in pairs] for j in (False,True)]
        a,b=median(off),median(on)
        delta=[y-x for x,y in zip(off,on)]
        if i==0: faster=b<=a*0.85
        print(f'{name} off={a:.3f} [{min(off):.3f},{max(off):.3f}] on={b:.3f} [{min(on):.3f},{max(on):.3f}] delta={b-a:+.3f} ({(b-a)/a:+.2%})' if a>0 else f'{name} off={a:.3f} on={b:.3f}',
              f'paired median={median(delta):+.3f} slower={sum(d>0 for d in delta)}/5',
              'pair deltas',*(round(v,3) for v in delta))
    print('Same-step 15% response criterion','PASS' if faster and len(states)==1 else 'FAIL')
    print('The prior post-Treasury Market guard remains failed.')


records=[
    ('57fe8142b7be89668499f97b1a0e0a9793a1d607d973cc7ad65e5fcaa001485a', '''Initialize engine version: 6000.7.1f1 (d6f3d73be958)
Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=138 week=1 samples=146 p99=7.6ms max=14.1ms
EarlyRail frequency=10000000
EarlyRail Step id=3 queued=944273257471 entered=944273257696 locked=944273257699 done=944274602251 resume=944274627532 accepted=944274627540 queueMs=0.023 lockMs=0.000 workMs=134.455 resumeMs=2.528 acceptMs=0.001
EarlyRail Report route=budget step=3 active=True input=944273293982 dispatched=944273296385 dispatchMs=0.240 assigned=944273296289 first=944273330450 mount=0 mounted=0 painted=0 frames=1798/1798/0/0 firstPanel=desk finalPanel= assignmentMs=0.231 firstFrameMs=3.647 toMountMs=-1.000 mountMs=-1.000 contentMs=-1.000 endFrameMs=-1.000 firstFeedback=(absent)
EarlyRail Report route=markets step=3 active=True input=944273325552 dispatched=944273326692 dispatchMs=0.114 assigned=944273326658 first=944273330488 mount=944274794376 mounted=944275166303 painted=944275215237 frames=1798/1798/1832/1832 firstPanel=desk finalPanel=markets assignmentMs=0.111 firstFrameMs=0.494 toMountMs=146.882 mountMs=37.193 contentMs=184.075 endFrameMs=188.969 firstFeedback=Opening Market…
EarlyRail Outcome mode=Market enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0 budgetMounts=0
EarlyRail MarketOutcome mode=Market enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0
EarlyRail Interrupt mode=Market destination=markets budgetMounts=0
'''),
    ('0a2a19a209b8a0ddb13f9683c9aeeb45351ec404af73faba1eeccfee7d4669d9', '''Initialize engine version: 6000.7.1f1 (d6f3d73be958)
Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=133 week=1 samples=141 p99=6.7ms max=11.4ms
EarlyRail frequency=10000000
EarlyRail Step id=3 queued=944424233255 entered=944424233458 locked=944424233460 done=944425862245 resume=944425877402 accepted=944425877407 queueMs=0.020 lockMs=0.000 workMs=162.879 resumeMs=1.516 acceptMs=0.001
EarlyRail Report route=budget step=3 active=True input=944424254489 dispatched=944424268918 dispatchMs=1.443 assigned=944424257964 first=944424342635 mount=0 mounted=0 painted=0 frames=1796/1796/0/0 firstPanel=desk finalPanel= assignmentMs=0.348 firstFrameMs=8.815 toMountMs=-1.000 mountMs=-1.000 contentMs=-1.000 endFrameMs=-1.000 firstFeedback=(absent)
EarlyRail Report route=markets step=3 active=True input=944424316948 dispatched=944424338609 dispatchMs=2.166 assigned=944424317757 first=944424342681 mount=944425015579 mounted=944425332591 painted=944425376224 frames=1796/1796/1811/1811 firstPanel=desk finalPanel=markets assignmentMs=0.081 firstFrameMs=2.573 toMountMs=69.863 mountMs=31.701 contentMs=101.564 endFrameMs=105.928 firstFeedback=Opening Market…
EarlyRail Outcome mode=Market enabled=True requested=True prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0 budgetMounts=0
EarlyRail MarketOutcome mode=Market enabled=True requested=True prepared=True consumed=True failed=False phase=production readStart=944424779748 readEnd=944424929592
EarlyRail Interrupt mode=Market destination=markets budgetMounts=0
'''),
    ('a9210f9c5053e4c58f76b815bde86b7ec2eaf07e84a59644f5fa3f62a9ee8438', '''Initialize engine version: 6000.7.1f1 (d6f3d73be958)
Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=127 week=1 samples=135 p99=14.4ms max=21.0ms
EarlyRail frequency=10000000
EarlyRail Step id=3 queued=944580460573 entered=944580460774 locked=944580460777 done=944581901860 resume=944581918225 accepted=944581918231 queueMs=0.020 lockMs=0.000 workMs=144.108 resumeMs=1.637 acceptMs=0.001
EarlyRail Report route=budget step=3 active=True input=944580470377 dispatched=944580480189 dispatchMs=0.981 assigned=944580471638 first=944580500765 mount=0 mounted=0 painted=0 frames=1719/1719/0/0 firstPanel=desk finalPanel= assignmentMs=0.126 firstFrameMs=3.039 toMountMs=-1.000 mountMs=-1.000 contentMs=-1.000 endFrameMs=-1.000 firstFeedback=(absent)
EarlyRail Report route=markets step=3 active=True input=944580487584 dispatched=944580496937 dispatchMs=0.935 assigned=944580488405 first=944580500833 mount=944580960540 mounted=944581292896 painted=944581333338 frames=1719/1719/1731/1731 firstPanel=desk finalPanel=markets assignmentMs=0.082 firstFrameMs=1.325 toMountMs=47.296 mountMs=33.236 contentMs=80.531 endFrameMs=84.575 firstFeedback=Opening Market…
EarlyRail Outcome mode=Market enabled=True requested=True prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0 budgetMounts=0
EarlyRail MarketOutcome mode=Market enabled=True requested=True prepared=True consumed=True failed=False phase=production readStart=944580714408 readEnd=944580852990
EarlyRail Interrupt mode=Market destination=markets budgetMounts=0
'''),
    ('573abe0affa9ac4917aea713c80fc9cc348e55309c4a8f1d5b74098628e4e6d8', '''Initialize engine version: 6000.7.1f1 (d6f3d73be958)
Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=136 week=1 samples=144 p99=11.3ms max=12.8ms
EarlyRail frequency=10000000
EarlyRail Step id=3 queued=944729825827 entered=944729826010 locked=944729826013 done=944731017633 resume=944731034496 accepted=944731034500 queueMs=0.018 lockMs=0.000 workMs=119.162 resumeMs=1.686 acceptMs=0.000
EarlyRail Report route=budget step=3 active=True input=944729836397 dispatched=944729838871 dispatchMs=0.247 assigned=944729838734 first=944729850147 mount=0 mounted=0 painted=0 frames=1743/1743/0/0 firstPanel=desk finalPanel= assignmentMs=0.234 firstFrameMs=1.375 toMountMs=-1.000 mountMs=-1.000 contentMs=-1.000 endFrameMs=-1.000 firstFeedback=(absent)
EarlyRail Report route=markets step=3 active=True input=944729845859 dispatched=944729846234 dispatchMs=0.038 assigned=944729846204 first=944729850201 mount=944731242929 mounted=944731567616 painted=944731608874 frames=1743/1743/1777/1777 firstPanel=desk finalPanel=markets assignmentMs=0.035 firstFrameMs=0.434 toMountMs=139.707 mountMs=32.469 contentMs=172.176 endFrameMs=176.302 firstFeedback=Opening Market…
EarlyRail Outcome mode=Market enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0 budgetMounts=0
EarlyRail MarketOutcome mode=Market enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0
EarlyRail Interrupt mode=Market destination=markets budgetMounts=0
'''),
    ('c5fd9b97eb7f04b009f33b8ebc7b43fa25f9519bad58dc206c531edd429c46ed', '''Initialize engine version: 6000.7.1f1 (d6f3d73be958)
Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=139 week=1 samples=147 p99=7.7ms max=10.6ms
EarlyRail frequency=10000000
EarlyRail Step id=3 queued=944882360211 entered=944882360419 locked=944882360423 done=944883904937 resume=944883911107 accepted=944883911112 queueMs=0.021 lockMs=0.000 workMs=154.451 resumeMs=0.617 acceptMs=0.001
EarlyRail Report route=budget step=3 active=True input=944882417404 dispatched=944882418849 dispatchMs=0.145 assigned=944882418785 first=944882431606 mount=0 mounted=0 painted=0 frames=1781/1781/0/0 firstPanel=desk finalPanel= assignmentMs=0.138 firstFrameMs=1.420 toMountMs=-1.000 mountMs=-1.000 contentMs=-1.000 endFrameMs=-1.000 firstFeedback=(absent)
EarlyRail Report route=markets step=3 active=True input=944882427251 dispatched=944882427652 dispatchMs=0.040 assigned=944882427627 first=944882431647 mount=944884119607 mounted=944884434238 painted=944884476955 frames=1781/1781/1819/1819 firstPanel=desk finalPanel=markets assignmentMs=0.038 firstFrameMs=0.440 toMountMs=169.236 mountMs=31.463 contentMs=200.699 endFrameMs=204.970 firstFeedback=Opening Market…
EarlyRail Outcome mode=Market enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0 budgetMounts=0
EarlyRail MarketOutcome mode=Market enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0
EarlyRail Interrupt mode=Market destination=markets budgetMounts=0
'''),
    ('7c09677deeff85d1cae548aabe54e20efa9a4d9daa9db15d61f0adffc95f640f', '''Initialize engine version: 6000.7.1f1 (d6f3d73be958)
Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=116 week=1 samples=124 p99=10.4ms max=11.6ms
EarlyRail frequency=10000000
EarlyRail Step id=3 queued=945031354864 entered=945031355043 locked=945031355045 done=945033787178 resume=945033809101 accepted=945033809105 queueMs=0.018 lockMs=0.000 workMs=243.213 resumeMs=2.192 acceptMs=0.000
EarlyRail Report route=budget step=3 active=True input=945031363560 dispatched=945031371580 dispatchMs=0.802 assigned=945031364751 first=945031394547 mount=0 mounted=0 painted=0 frames=1760/1760/0/0 firstPanel=desk finalPanel= assignmentMs=0.119 firstFrameMs=3.099 toMountMs=-1.000 mountMs=-1.000 contentMs=-1.000 endFrameMs=-1.000 firstFeedback=(absent)
EarlyRail Report route=markets step=3 active=True input=945031377280 dispatched=945031390713 dispatchMs=1.343 assigned=945031378621 first=945031394585 mount=945031854702 mounted=945032354955 painted=945032394838 frames=1760/1760/1772/1772 firstPanel=desk finalPanel=markets assignmentMs=0.134 firstFrameMs=1.731 toMountMs=47.742 mountMs=50.025 contentMs=97.768 endFrameMs=101.756 firstFeedback=Opening Market…
EarlyRail Outcome mode=Market enabled=True requested=True prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0 budgetMounts=0
EarlyRail MarketOutcome mode=Market enabled=True requested=True prepared=True consumed=True failed=False phase=production readStart=945031618095 readEnd=945031754192
EarlyRail Interrupt mode=Market destination=markets budgetMounts=0
'''),
    ('8bd572bc812a04bde3142f01fa293e6a4032e073c40a2fc46730d5caa50fa45e', '''Initialize engine version: 6000.7.1f1 (d6f3d73be958)
Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=135 week=1 samples=143 p99=11.8ms max=14.5ms
EarlyRail frequency=10000000
EarlyRail Step id=3 queued=945190219896 entered=945190220099 locked=945190220104 done=945191648385 resume=945191666492 accepted=945191666496 queueMs=0.020 lockMs=0.001 workMs=142.828 resumeMs=1.811 acceptMs=0.000
EarlyRail Report route=budget step=3 active=True input=945190231929 dispatched=945190239710 dispatchMs=0.778 assigned=945190233273 first=945190260397 mount=0 mounted=0 painted=0 frames=1765/1765/0/0 firstPanel=desk finalPanel= assignmentMs=0.134 firstFrameMs=2.847 toMountMs=-1.000 mountMs=-1.000 contentMs=-1.000 endFrameMs=-1.000 firstFeedback=(absent)
EarlyRail Report route=markets step=3 active=True input=945190244089 dispatched=945190255772 dispatchMs=1.168 assigned=945190244463 first=945190260458 mount=945190761532 mounted=945191118121 painted=945191163983 frames=1765/1765/1778/1778 firstPanel=desk finalPanel=markets assignmentMs=0.037 firstFrameMs=1.637 toMountMs=51.744 mountMs=35.659 contentMs=87.403 endFrameMs=91.989 firstFeedback=Opening Market…
EarlyRail Outcome mode=Market enabled=True requested=True prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0 budgetMounts=0
EarlyRail MarketOutcome mode=Market enabled=True requested=True prepared=True consumed=True failed=False phase=production readStart=945190498042 readEnd=945190647106
EarlyRail Interrupt mode=Market destination=markets budgetMounts=0
'''),
    ('55536e0000098e02cde6bf0b3d58a08cd271437430d79fa8fa5c8ac3d2f33b56', '''Initialize engine version: 6000.7.1f1 (d6f3d73be958)
Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=130 week=1 samples=138 p99=10.7ms max=11.8ms
EarlyRail frequency=10000000
EarlyRail Step id=3 queued=945337285694 entered=945337285900 locked=945337285904 done=945338331355 resume=945338368653 accepted=945338368657 queueMs=0.021 lockMs=0.000 workMs=104.545 resumeMs=3.730 acceptMs=0.000
EarlyRail Report route=budget step=3 active=True input=945337296256 dispatched=945337297804 dispatchMs=0.155 assigned=945337297707 first=945337308301 mount=0 mounted=0 painted=0 frames=1751/1751/0/0 firstPanel=desk finalPanel= assignmentMs=0.145 firstFrameMs=1.205 toMountMs=-1.000 mountMs=-1.000 contentMs=-1.000 endFrameMs=-1.000 firstFeedback=(absent)
EarlyRail Report route=markets step=3 active=True input=945337303929 dispatched=945337304183 dispatchMs=0.025 assigned=945337304163 first=945337308342 mount=945338535346 mounted=945338822629 painted=945338867915 frames=1751/1751/1781/1781 firstPanel=desk finalPanel=markets assignmentMs=0.023 firstFrameMs=0.441 toMountMs=123.142 mountMs=28.728 contentMs=151.870 endFrameMs=156.399 firstFeedback=Opening Market…
EarlyRail Outcome mode=Market enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0 budgetMounts=0
EarlyRail MarketOutcome mode=Market enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0
EarlyRail Interrupt mode=Market destination=markets budgetMounts=0
'''),
    ('5b74909ab15594af1e40bcb0482efc1a478d217fe4bdce3878f9de036f761ea8', '''Initialize engine version: 6000.7.1f1 (d6f3d73be958)
Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=146 week=1 samples=154 p99=21.0ms max=25.6ms
EarlyRail frequency=10000000
EarlyRail Step id=3 queued=945489293358 entered=945489293652 locked=945489293657 done=945490590646 resume=945490628147 accepted=945490628152 queueMs=0.029 lockMs=0.001 workMs=129.699 resumeMs=3.750 acceptMs=0.001
EarlyRail Report route=budget step=3 active=True input=945489303643 dispatched=945489305926 dispatchMs=0.228 assigned=945489305808 first=945489314697 mount=0 mounted=0 painted=0 frames=1765/1765/0/0 firstPanel=desk finalPanel= assignmentMs=0.217 firstFrameMs=1.105 toMountMs=-1.000 mountMs=-1.000 contentMs=-1.000 endFrameMs=-1.000 firstFeedback=(absent)
EarlyRail Report route=markets step=3 active=True input=945489311809 dispatched=945489312051 dispatchMs=0.024 assigned=945489312034 first=945489314736 mount=945490878185 mounted=945491285757 painted=945491344198 frames=1765/1765/1803/1803 firstPanel=desk finalPanel=markets assignmentMs=0.023 firstFrameMs=0.293 toMountMs=156.638 mountMs=40.757 contentMs=197.395 endFrameMs=203.239 firstFeedback=Opening Market…
EarlyRail Outcome mode=Market enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0 budgetMounts=0
EarlyRail MarketOutcome mode=Market enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0
EarlyRail Interrupt mode=Market destination=markets budgetMounts=0
'''),
    ('e58a141e4c4435ecabdcd6812e0e5904747934285d47c7b468518d61a264846e', '''Initialize engine version: 6000.7.1f1 (d6f3d73be958)
Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=142 week=1 samples=150 p99=11.9ms max=14.5ms
EarlyRail frequency=10000000
EarlyRail Step id=3 queued=945645007577 entered=945645007788 locked=945645007790 done=945646424316 resume=945646463030 accepted=945646463050 queueMs=0.021 lockMs=0.000 workMs=141.653 resumeMs=3.871 acceptMs=0.002
EarlyRail Report route=budget step=3 active=True input=945645019247 dispatched=945645028561 dispatchMs=0.931 assigned=945645020573 first=945645055745 mount=0 mounted=0 painted=0 frames=1749/1749/0/0 firstPanel=desk finalPanel= assignmentMs=0.133 firstFrameMs=3.650 toMountMs=-1.000 mountMs=-1.000 contentMs=-1.000 endFrameMs=-1.000 firstFeedback=(absent)
EarlyRail Report route=markets step=3 active=True input=945645035600 dispatched=945645049389 dispatchMs=1.379 assigned=945645036178 first=945645055828 mount=945645557233 mounted=945645916582 painted=945645961497 frames=1749/1749/1762/1762 firstPanel=desk finalPanel=markets assignmentMs=0.058 firstFrameMs=2.023 toMountMs=52.163 mountMs=35.935 contentMs=88.098 endFrameMs=92.590 firstFeedback=Opening Market…
EarlyRail Outcome mode=Market enabled=True requested=True prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0 budgetMounts=0
EarlyRail MarketOutcome mode=Market enabled=True requested=True prepared=True consumed=True failed=False phase=production readStart=945645289215 readEnd=945645445114
EarlyRail Interrupt mode=Market destination=markets budgetMounts=0
'''),
]
audit([text.encode('utf-8') for sha,text in records])
```

## Follow-up on the rapid Treasury-to-Market regression

**The additional labour callbacks failed the Market criterion and remain experimental.** After two Treasury toggles, Market was slower in four of five pairs. Its median rose from 50.958 to 64.032 ms, a 13.074 ms increase against the 10 ms limit. The shorter Budget and whole-sequence medians do not clear that failure. No production code changed as a result of this experiment.

### Delivery record for the earlier stage-boundary change

The earlier candidate reached master through `7dcb5002`, integrated in `a77b41b5`. Its full suite recorded 1,553 passes, six known failures and three skips. The first release-player check at 14:07:25 on 2026-12-21 encountered a long-path error at Buildings. Through a shorter directory junction, the 4K checks completed 15 navigation actions at 14:08:20, nine Budget freshness comparisons at 14:08:41 and live playback at 14:09:05, including two Treasury toggles, Food through weekly refresh and paused Goods. These were functional checks. They do not establish visual parity or measure the subsequent experiment.

### What the private experiment measured

EarlyLab used an isolated IL2CPP Master player based on `9b74e95a` with USA Earth at 3840 × 2160. The enabled switch combined stage-boundary delivery with extra callbacks in the labour pass after `BeginOpenings`, `Separate`, `Match`, `Plots`, `Groups` and `Pay`. The disabled switch turned off both. There was no randomized arm with stage-boundary delivery alone. The experiment cannot isolate the incremental effect of the labour callbacks or show a gain over the integrated version.

Two enabled interruptions at 14:20:32 and 14:20:48 returned to the desk and reached Market, respectively, with zero Budget mounts. Compiler activity disqualified the pilot pair at 14:23:42 and 14:23:56. Only the five alternating pairs from 14:26:15 through 14:28:14 enter the summary.

- `EarlyLab Interrupt mode=Back destination=desk budgetMounts=0` (log SHA-256 prefix `7dc6db4f9185`)
- `EarlyLab Interrupt mode=Market destination=markets budgetMounts=0` (log SHA-256 prefix `f91480672385`)

Enabled Market reads began a median 2.917 ms after submission. Time from mount completion to the observed end frame was 13.974 ms enabled and 3.821 ms disabled. In all five enabled cases the associated step 3 worker finished 5.89–29.31 ms **after** the Market end frame. In all five controls the step 4 worker finished 45.21–64.76 ms **before** it. These timestamps show overlap. They do not distinguish resource contention from where the work fell within the frame or otherwise explain the remaining interval.

The source manifest below identifies the private inputs and instrumented copies by SHA-256. The replay checks the recorded observations only. It cannot rebuild the private player or reproduce host scheduling. The verifier's gain message addresses Budget and sequence criteria only. The Market regression remains open.

| Source | Input SHA-256 | Instrumented SHA-256 |
|---|---|---|
| `CampaignSession.cs` | `3ced139ed251ae7186f69575112f6fcbe182255ce3847d2f44f34b9352398552` | `763ae5b064106b0b6c1b413e5a28f137c7152111e95959cf971f74415b52a117` |
| `CampaignDesk.cs` | `37782e9a39d2412b65e54484c92350082e842d8e5c7da87c5b396fff93dd88b3` | `073c30307063f4e2c1e1d403e8e0410ea974f295e309a42c82010baebd41c1cd` |
| `CampaignFrame.cs` | `cceea0440d1d9ee9d8fc391430db63aca6ecf840884dc10a1d631de8de93f1c1` | `12ce0cfb2f505854636d8056d27e82720f5cef4f6e6de63b6b8925a4af27e494` |
| `NativeWorld.cs` | `b255f62265bc3923ac2979479013bb197f2bd91e1718bd472c75b71270e289af` | `8c1d3e8358af17bbc4444272015a0516887f8130763302e46b94cf0b70f10f56` |
| `NativeLabourDecisions.cs` | `08377189ec1d32a85339902cbf988b301da1dbe623cc6a3f1e2be54616f4bc11` | `df4579c7d831855b51309d5904a4ca1a1468daf8477a0b0cb763acda0d23ca85` |

### EarlyLab diagnostic with additional labour read opportunities

Five Live pairs compare early delivery disabled and enabled in one instrumented player. Roles alternate off/on, on/off, off/on, on/off, off/on. This was not a randomized comparison with EarlyRail. No production speed or deployment claim follows. The action sequence includes Budget, two Treasury toggles, Market, Food through weekly refresh, pause and Goods. Positive deltas mean slower. Review Market separately from the Budget criterion.

Each interval uses original stopwatch ticks. First input is the submit event. No separate timestamp exists for registering the read request. Inputs to early read start are therefore measured from button submission. Only existing read intervals enter those two rows. All fallback runs enter the response and whole-sequence medians. The boundary identifies when a read began, not which stage caused delay. Intervals overlap and medians are not additive. Unity end frame does not measure physical display latency.

| Median milliseconds (observations) | Disabled | Enabled |
|---|---:|---:|
| Budget input to early read start | absent | 21.863 (5/5) |
| Budget early read duration | absent | 14.637 (5/5) |
| Budget input to first feedback frame | 1.003 (5/5) | 1.775 (5/5) |
| Budget input to mount start | 132.308 (5/5) | 40.596 (5/5) |
| Budget mount duration | 15.179 (5/5) | 15.857 (5/5) |
| Budget mount completion to end frame | 3.831 (5/5) | 10.527 (5/5) |
| Budget input to end frame | 151.429 (5/5) | 67.052 (5/5) |
| Budget worker step | 3 × 5 | 3 × 5 |
| Budget boundary | none × 5 | production × 5 |
| Budget consumed | False × 5 | True × 5 |
| Market input to early read start | absent | 2.917 (5/5) |
| Market early read duration | absent | 13.646 (5/5) |
| Market input to first feedback frame | 2.834 (5/5) | 4.327 (5/5) |
| Market input to mount start | 24.661 (5/5) | 25.283 (5/5) |
| Market mount duration | 24.366 (5/5) | 24.586 (5/5) |
| Market mount completion to end frame | 3.821 (5/5) | 13.974 (5/5) |
| Market input to end frame | 50.958 (5/5) | 64.032 (5/5) |
| Market worker step | 4 × 5 | 3 × 5 |
| Market boundary | none × 5 | labour-after-BeginOpenings × 2, labour-after-Match × 2, labour-after-Separate × 1 |
| Market consumed | False × 5 | True × 5 |
| Budget input through Market end frame | 215.577 (5/5) | 131.524 (5/5) |

```text
Market consumed off/on 0 5
consumed off/on 0 5 distinct observed states 1
Budget off=151.429 on=67.052 delta=-84.377 (-55.72%) paired median=-80.772 slower=0/5  pair deltas -67.7 -80.772 -58.135 -124.196 -136.598
Market off=50.958 on=64.032 delta=+13.074 (+25.66%) paired median=+11.590 slower=4/5 FLAG >10ms pair deltas 16.417 8.873 22.261 11.59 -29.017
sequence off=215.577 on=131.524 delta=-84.053 (-38.99%) paired median=-87.331 slower=0/5  pair deltas -72.177 -87.331 -56.091 -127.983 -230.291
Budget-first off=1.003 on=1.775 delta=+0.772 (+76.94%) paired median=+0.775 slower=5/5  pair deltas 6.805 0.27 0.775 0.772 1.025
Market-first off=2.834 on=4.327 delta=+1.493 (+52.67%) paired median=+1.106 slower=4/5  pair deltas 1.985 -0.664 2.543 0.559 1.106
Meaningful observed gain
```

Save the block below as `lab.py` and run `python -B lab.py` with Python 3.10 or newer. It includes the diagnostic verifier with embedded input instead of file reads. Each tuple contains the SHA-256 of the original log and selected exact lines. The verifier prints independent extract hashes. The original verifier SHA-256 was `f1e54fed9253aed477a9f738e528be70b4ed7ffbf4278d4126ce1fddadd03f75`.

```python
import sys,re,hashlib
from pathlib import Path
from statistics import median

def check(ok,why):
    if not ok: raise ValueError(why)

def read(raw,on):
    lines=raw.decode('utf-8-sig').splitlines()
    def rows(label):
        return [dict(re.findall(r'(\w+)=([^ ]*)',x.partition(' firstFeedback=')[0]))
                for x in lines if x.startswith('EarlyLab '+label)]
    def ints(d,fields):
        return [int(d[k]) for k in fields.split()]
    def ordered(t):
        check(0<t[0] and t==sorted(t),str(t))
    def boolean(d,k):
        return {'True':True,'False':False}[d[k]]
    check(not any(re.match(r'^\w*Exception:',s) for s in lines),'exception')
    for text in ('Display check Windowed 3840x2160 monitor 3840x2160',
                 'Treasury toggled twice during one live step',
                 'Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed'):
        check(lines.count(text)==1,text)
    drag,=[s for s in lines if s.startswith('Earth live drag ')]
    check(' week=1 ' in drag,'initial week')
    f,=rows('frequency=')
    hz=int(f['frequency'])
    check(hz>0,'frequency')
    def ms(a,b): return 1000*(b-a)/hz
    def verify(d,k,a,b):
        check(abs(float(d[k+'Ms'])-ms(a,b))<0.00051,k)
    steps={}
    for d in rows('Step '):
        i=int(d['id'])
        t=ints(d,'queued entered locked done resume accepted')
        ordered(t)
        check(i not in steps,'step')
        steps[i]=t
        for k,a,b in zip('queue lock work resume accept'.split(),t,t[1:]): verify(d,k,a,b)
    def report(d,name):
        check(d['route']==d['finalPanel']==name,name)
        a,s,h,u,v,z=ints(d,'input assigned first mount mounted painted')
        dispatch=int(d['dispatched'])
        ordered([a,s,dispatch,h])
        verify(d,'dispatch',a,dispatch)
        ordered([a,s,u,v,z])
        ordered([a,h])
        j,l,m,n=map(int,d['frames'].split('/'))
        ordered([j,l,n])
        ordered([j,m,n])
        for k,p,q in [('assignment',a,s),('firstFrame',a,h),('toMount',a,u),
                      ('mount',u,v),('content',a,v),('endFrame',a,z)]: verify(d,k,p,q)
        i=int(d['step'])
        active=boolean(d,'active')
        if i: check(steps[i][0]<=a<=steps[i][-1],name+' step')
        if active: check(i and a<=steps[i][3],name+' active')
        if name=='budget': check(active,'inactive Budget')
        return a,h,u,v,z,i,active
    b,m=rows('Report ')
    a,h,u,v,z,i,_=report(b,'budget')
    x,y,marketMount,_,w,j,active=report(m,'markets')
    tr,=rows('Treasury ')
    before,after=ints(tr,'orderBefore orderAfter')
    check(after==before+2,'versions')
    p,q,r,s=ints(tr,'changeStart changeEnd revertStart revertEnd')
    ordered([v,p,q,r,s,x,w])
    verify(tr,'change',p,q)
    verify(tr,'revert',r,s)
    o,=rows('Outcome ')
    check(o['mode']=='Live' and boolean(o,'enabled')==on and o['budgetMounts']=='1','outcome')
    req,prep,used,fail=[boolean(o,k) for k in 'requested prepared consumed failed'.split()]
    start,end=ints(o,'readStart readEnd')
    check(not req or on,'disabled request')
    check(not (prep or used or fail or start or end) or req,'missing request')
    check(not used or prep,'missing result')
    check(not prep or (start and end and not fail),'bad result')
    check(not end or start,'missing start')
    if start:
        ordered([a,start,end or start,steps[i][3]])
        if used: ordered([end,u])
    market,=rows('MarketOutcome ')
    check(market['mode']=='Live' and boolean(market,'enabled')==on,'market mode')
    mr,mp,mu,mf=[boolean(market,k) for k in 'requested prepared consumed failed'.split()]
    ms0,ms1=ints(market,'readStart readEnd')
    check(not mr or (on and j>0),'invalid Market request')
    check(not (mp or mu or mf or ms0 or ms1) or mr,'missing Market request')
    check(not mu or mp,'missing Market result')
    check(not mp or (ms0 and ms1 and not mf),'bad Market result')
    check(not ms1 or ms0,'missing Market read start')
    if ms0:
        ordered([x,ms0,ms1 or ms0,steps[j][3]])
        if mu: ordered([ms1,marketMount])
    print('Market req/prep/used/failed',mr,mp,mu,mf,market['phase'],'readMs',round(ms(ms0,ms1),3) if ms1 else None)
    labels=[k.partition(' firstFeedback=')[2] for k in lines if k.startswith('EarlyLab Report ')]
    state=(i,before,after,b['firstPanel'],m['firstPanel'],*labels)
    print('Budget',i,'Market',j,'active',active,'req/prep/used/failed',req,prep,used,fail,
          o['phase'],'versions',before,after,'feedback',labels)
    return state,used,[ms(a,z),ms(x,w),ms(a,w),ms(a,h),ms(x,y)]

def main(paths):
    check(len(paths)==10,'pass ten Player.log paths in off/on on/off off/on on/off off/on order')
    states=set()
    counts=[0,0]
    marketCounts=[0,0]
    seen=set()
    pairs=[{} for _ in range(5)]
    names=['Budget','Market','sequence','Budget-first','Market-first']
    print('ms',*names)
    for n,(path,mode) in enumerate(zip(paths,'0110011001')):
        raw=path.encode("utf-8")
        sha=hashlib.sha256(raw).hexdigest()
        check(sha not in seen,'duplicate log')
        seen.add(sha)
        on=mode=='1'
        print(n//2+1,'on' if on else 'off',sha,end=' ')
        state,used,data=read(raw,on)
        states.add(state)
        counts[on]+=int(used)
        marketCounts[on]+=int(any(line.startswith(b'EarlyLab MarketOutcome ') and b' consumed=True ' in line for line in raw.splitlines()))
        pairs[n//2][on]=data
        print(*(round(v,3) for v in data))
    print('Market consumed off/on',*marketCounts)
    print('consumed off/on',*counts,'distinct observed states',len(states))
    changes=[]
    for k,name in enumerate(names):
        off,on=([pair[mode][k] for pair in pairs] for mode in (False,True))
        a,b=median(off),median(on)
        change=(b-a)/a
        changes.append(change)
        delta=[y-x for x,y in zip(off,on)]
        print(f'{name} off={a:.3f} on={b:.3f} delta={b-a:+.3f} ({change:+.2%})',
              f'paired median={median(delta):+.3f} slower={sum(d>0 for d in delta)}/5',
              'FLAG >10ms' if k in (1,3,4) and b-a>10 else '',
              'pair deltas',*(round(d,3) for d in delta))
    ok=changes[0]<=-0.15 and changes[2]<=0.10 and len(states)==1 and counts[1]>0
    print('Meaningful observed gain' if ok else 'No meaningful gain established')


def phase_summary(logs):
    from collections import Counter
    data=[]
    for i,raw in enumerate(logs):
        lines=raw.decode('utf-8-sig').splitlines()
        def row(prefix):
            s,=[x for x in lines if x.startswith('EarlyLab '+prefix)]
            return dict(re.findall(r'(\w+)=([^ ]+)',s))
        hz=int(row('frequency=')['frequency'])
        def ms(x,y):return (y-x)*1000/hz
        run={}
        for name,label in [('budget','Outcome '),('markets','MarketOutcome ')]:
            r=row('Report route='+name+' ')
            o=row(label)
            a,t,u,v,w=[int(r[k]) for k in ['input','first','mount','mounted','painted']]
            x,y=[int(o[k]) for k in ('readStart','readEnd')]
            if name=='budget':start=a
            run[name]=(r['step'],o['phase'],o['consumed'],
                       [ms(a,x) if x else None,ms(x,y) if y else None,ms(a,t),ms(a,u),ms(u,v),ms(v,w),ms(a,w)])
        run['sequence']=ms(start,w)
        data.append(run)
    roles=[[d for d,k in zip(data,'0110011001') if k==role] for role in '01']
    def fmt(vals):
        good=[v for v in vals if v is not None]
        return f'{median(good):.3f} ({len(good)}/5)' if good else 'absent'
    print('| Median milliseconds (observations) | Disabled | Enabled |')
    print('|---|---:|---:|')
    for key,label in [('budget','Budget'),('markets','Market')]:
        for i,name in enumerate(['input to early read start','early read duration','input to first feedback frame','input to mount start','mount duration','mount completion to end frame','input to end frame']):
            print('| '+label+' '+name+' | '+' | '.join(fmt([d[key][3][i] for d in group]) for group in roles)+' |')
        for i,name in enumerate(['worker step','boundary','consumed']):
            print('| '+label+' '+name+' | '+' | '.join(', '.join(f'{k} × {v}' for k,v in sorted(Counter(d[key][i] for d in group).items())) for group in roles)+' |')
    print('| Budget input through Market end frame | '+' | '.join(fmt([d['sequence'] for d in group]) for group in roles)+' |')

records=[
    ('7c3e4675f6660d95752d935639db7dbf0ce182ba8091000700315b62328fcc61', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=128 week=1 samples=136 p99=11.5ms max=15.5ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyLab frequency=10000000
EarlyLab Step id=1 queued=975152659803 entered=975152660066 locked=975152660070 done=975154847513 resume=975154882413 accepted=975154882418 queueMs=0.026 lockMs=0.000 workMs=218.744 resumeMs=3.490 acceptMs=0.001
EarlyLab Step id=2 queued=975154912315 entered=975154912594 locked=975154912598 done=975158252041 resume=975158285592 accepted=975158285660 queueMs=0.028 lockMs=0.000 workMs=333.944 resumeMs=3.355 acceptMs=0.007
EarlyLab Step id=3 queued=975158317345 entered=975158317515 locked=975158317518 done=975159463368 resume=975159484811 accepted=975159484816 queueMs=0.017 lockMs=0.000 workMs=114.585 resumeMs=2.144 acceptMs=0.001
EarlyLab Step id=4 queued=975159844320 entered=975159844588 locked=975159844591 done=975160025308 resume=975160033536 accepted=975160033755 queueMs=0.027 lockMs=0.000 workMs=18.072 resumeMs=0.823 acceptMs=0.022
EarlyLab Step id=5 queued=975160485349 entered=975160485558 locked=975160485561 done=975162443107 resume=975162469464 accepted=975162469576 queueMs=0.021 lockMs=0.000 workMs=195.755 resumeMs=2.636 acceptMs=0.011
EarlyLab Step id=6 queued=975162863850 entered=975162864062 locked=975162864066 done=975163917515 resume=975163948222 accepted=975163948228 queueMs=0.021 lockMs=0.000 workMs=105.345 resumeMs=3.071 acceptMs=0.001
EarlyLab Report route=budget step=3 active=True input=975158328351 dispatched=975158330147 dispatchMs=0.180 assigned=975158330005 first=975158340868 mount=975159651429 mounted=975159804329 painted=975159842641 frames=1696/1696/1728/1728 firstPanel=desk finalPanel=budget assignmentMs=0.165 firstFrameMs=1.252 toMountMs=132.308 mountMs=15.290 contentMs=147.598 endFrameMs=151.429 firstFeedback=Opening Budget…
EarlyLab Report route=markets step=4 active=True input=975160007970 dispatched=975160008221 dispatchMs=0.025 assigned=975160008200 first=975160031754 mount=975160199429 mounted=975160443089 painted=975160484121 frames=1729/1729/1734/1734 firstPanel=budget finalPanel=markets assignmentMs=0.023 firstFrameMs=2.378 toMountMs=19.146 mountMs=24.366 contentMs=43.512 endFrameMs=47.615 firstFeedback=Opening Market…
EarlyLab Outcome mode=Live enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0 budgetMounts=1
EarlyLab MarketOutcome mode=Live enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0
EarlyLab Treasury orderBefore=0 orderAfter=2 changeStart=975159845239 changeEnd=975159904759 revertStart=975159905562 revertEnd=975160003583 changeMs=5.952 revertMs=9.802
'''),
    ('6bbf9fdcc2da7af0bf8a78ebd0134cfae18e8403a7d19285e93d601a037dab4f', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=115 week=1 samples=123 p99=7.2ms max=12.5ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyLab frequency=10000000
EarlyLab Step id=1 queued=975287032179 entered=975287032459 locked=975287032464 done=975289085320 resume=975289104569 accepted=975289104576 queueMs=0.028 lockMs=0.001 workMs=205.286 resumeMs=1.925 acceptMs=0.001
EarlyLab Step id=2 queued=975289130263 entered=975289130458 locked=975289130461 done=975291940858 resume=975291982233 accepted=975291982292 queueMs=0.020 lockMs=0.000 workMs=281.040 resumeMs=4.138 acceptMs=0.006
EarlyLab Step id=3 queued=975292031195 entered=975292031384 locked=975292031387 done=975293765326 resume=975293792612 accepted=975293792902 queueMs=0.019 lockMs=0.000 workMs=173.394 resumeMs=2.729 acceptMs=0.029
EarlyLab Step id=4 queued=975293834174 entered=975293834385 locked=975293834388 done=975296169176 resume=975296210365 accepted=975296210552 queueMs=0.021 lockMs=0.000 workMs=233.479 resumeMs=4.119 acceptMs=0.019
EarlyLab Step id=5 queued=975296684094 entered=975296684312 locked=975296684316 done=975297978805 resume=975298017528 accepted=975298017535 queueMs=0.022 lockMs=0.000 workMs=129.449 resumeMs=3.872 acceptMs=0.001
EarlyLab Report route=budget step=3 active=True input=975292065586 dispatched=975292078094 dispatchMs=1.251 assigned=975292067178 first=975292146154 mount=975292609314 mounted=975292793534 painted=975292902881 frames=1714/1714/1724/1724 firstPanel=desk finalPanel=budget assignmentMs=0.159 firstFrameMs=8.057 toMountMs=54.373 mountMs=18.422 contentMs=72.795 endFrameMs=83.730 firstFeedback=Opening Budget…
EarlyLab Report route=markets step=3 active=True input=975292859272 dispatched=975292861122 dispatchMs=0.185 assigned=975292859434 first=975292902905 mount=975293112102 mounted=975293359847 painted=975293499591 frames=1724/1724/1730/1730 firstPanel=budget finalPanel=markets assignmentMs=0.016 firstFrameMs=4.363 toMountMs=25.283 mountMs=24.775 contentMs=50.058 endFrameMs=64.032 firstFeedback=Opening Market…
EarlyLab Outcome mode=Live enabled=True requested=True prepared=True consumed=True failed=False phase=production readStart=975292434592 readEnd=975292580963 budgetMounts=1
EarlyLab MarketOutcome mode=Live enabled=True requested=True prepared=True consumed=True failed=False phase=labour-after-Separate readStart=975292885412 readEnd=975293028587
EarlyLab Treasury orderBefore=0 orderAfter=2 changeStart=975292794208 changeEnd=975292828649 revertStart=975292829462 revertEnd=975292856598 changeMs=3.444 revertMs=2.714
'''),
    ('7399fbcb9fd990cdf588e7e5fd8a81687dc18f3aa026ff00485e88214e1b89bc', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=123 week=1 samples=131 p99=11.4ms max=14.1ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyLab frequency=10000000
EarlyLab Step id=1 queued=975418475157 entered=975418475471 locked=975418475474 done=975420782470 resume=975420820975 accepted=975420820980 queueMs=0.031 lockMs=0.000 workMs=230.700 resumeMs=3.851 acceptMs=0.001
EarlyLab Step id=2 queued=975420851848 entered=975420852147 locked=975420852150 done=975423920050 resume=975423929057 accepted=975423929112 queueMs=0.030 lockMs=0.000 workMs=306.790 resumeMs=0.901 acceptMs=0.006
EarlyLab Step id=3 queued=975423959847 entered=975423960018 locked=975423960020 done=975425485580 resume=975425526693 accepted=975425526980 queueMs=0.017 lockMs=0.000 workMs=152.556 resumeMs=4.111 acceptMs=0.029
EarlyLab Step id=4 queued=975425568229 entered=975425568406 locked=975425568408 done=975427651116 resume=975427651826 accepted=975427651939 queueMs=0.018 lockMs=0.000 workMs=208.271 resumeMs=0.071 acceptMs=0.011
EarlyLab Step id=5 queued=975428117973 entered=975428118390 locked=975428118393 done=975429429847 resume=975429440391 accepted=975429440397 queueMs=0.042 lockMs=0.000 workMs=131.145 resumeMs=1.054 acceptMs=0.001
EarlyLab Report route=budget step=3 active=True input=975423970373 dispatched=975423979452 dispatchMs=0.908 assigned=975423971773 first=975423987766 mount=975424376333 mounted=975424535620 painted=975424640894 frames=1709/1709/1719/1719 firstPanel=desk finalPanel=budget assignmentMs=0.140 firstFrameMs=1.739 toMountMs=40.596 mountMs=15.929 contentMs=56.525 endFrameMs=67.052 firstFeedback=Opening Budget…
EarlyLab Report route=markets step=3 active=True input=975424597649 dispatched=975424599470 dispatchMs=0.182 assigned=975424597813 first=975424640916 mount=975424850208 mounted=975425096069 painted=975425233755 frames=1719/1719/1725/1725 firstPanel=budget finalPanel=markets assignmentMs=0.016 firstFrameMs=4.327 toMountMs=25.256 mountMs=24.586 contentMs=49.842 endFrameMs=63.611 firstFeedback=Opening Market…
EarlyLab Outcome mode=Live enabled=True requested=True prepared=True consumed=True failed=False phase=production readStart=975424209106 readEnd=975424361761 budgetMounts=1
EarlyLab MarketOutcome mode=Live enabled=True requested=True prepared=True consumed=True failed=False phase=labour-after-BeginOpenings readStart=975424626824 readEnd=975424763284
EarlyLab Treasury orderBefore=0 orderAfter=2 changeStart=975424536426 changeEnd=975424567645 revertStart=975424568098 revertEnd=975424595092 changeMs=3.122 revertMs=2.699
'''),
    ('16af65b9ca51cfbcced8d13ebe7c69f674b5a5a729943edc535fa07cd1f4a8fb', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=133 week=1 samples=141 p99=10.9ms max=11.4ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyLab frequency=10000000
EarlyLab Step id=1 queued=975549564516 entered=975549564805 locked=975549564809 done=975552109305 resume=975552138800 accepted=975552138805 queueMs=0.029 lockMs=0.000 workMs=254.450 resumeMs=2.950 acceptMs=0.001
EarlyLab Step id=2 queued=975552168306 entered=975552168502 locked=975552168504 done=975555456909 resume=975555461280 accepted=975555461463 queueMs=0.020 lockMs=0.000 workMs=328.841 resumeMs=0.437 acceptMs=0.018
EarlyLab Step id=3 queued=975555491255 entered=975555491440 locked=975555491442 done=975556582835 resume=975556616304 accepted=975556616310 queueMs=0.019 lockMs=0.000 workMs=109.139 resumeMs=3.347 acceptMs=0.001
EarlyLab Step id=4 queued=975556981106 entered=975556981353 locked=975556981355 done=975557165999 resume=975557183670 accepted=975557183943 queueMs=0.025 lockMs=0.000 workMs=18.464 resumeMs=1.767 acceptMs=0.027
EarlyLab Step id=5 queued=975557639570 entered=975557639780 locked=975557639782 done=975559724750 resume=975559731312 accepted=975559731431 queueMs=0.021 lockMs=0.000 workMs=208.497 resumeMs=0.656 acceptMs=0.012
EarlyLab Step id=6 queued=975560113510 entered=975560113734 locked=975560113737 done=975561304226 resume=975561321976 accepted=975561321984 queueMs=0.022 lockMs=0.000 workMs=119.049 resumeMs=1.775 acceptMs=0.001
EarlyLab Report route=budget step=3 active=True input=975555501636 dispatched=975555506193 dispatchMs=0.456 assigned=975555506002 first=975555516329 mount=975556782957 mounted=975556934745 painted=975556979873 frames=1706/1706/1737/1737 firstPanel=desk finalPanel=budget assignmentMs=0.437 firstFrameMs=1.469 toMountMs=128.132 mountMs=15.179 contentMs=143.311 endFrameMs=147.824 firstFeedback=Opening Budget…
EarlyLab Report route=markets step=4 active=True input=975557090947 dispatched=975557091292 dispatchMs=0.035 assigned=975557091254 first=975557140857 mount=975557351215 mounted=975557600915 painted=975557638327 frames=1738/1738/1744/1744 firstPanel=budget finalPanel=markets assignmentMs=0.031 firstFrameMs=4.991 toMountMs=26.027 mountMs=24.970 contentMs=50.997 endFrameMs=54.738 firstFeedback=Opening Market…
EarlyLab Outcome mode=Live enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0 budgetMounts=1
EarlyLab MarketOutcome mode=Live enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0
EarlyLab Treasury orderBefore=0 orderAfter=2 changeStart=975556981668 changeEnd=975557039062 revertStart=975557039844 revertEnd=975557085392 changeMs=5.739 revertMs=4.555
'''),
    ('93e06ca16e102b50b4f81a60cb726f3922b7267e4927237e6d94c8ca22c4cb30', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=147 week=1 samples=155 p99=12.2ms max=21.2ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyLab frequency=10000000
EarlyLab Step id=1 queued=975680411854 entered=975680412097 locked=975680412101 done=975683604689 resume=975683623364 accepted=975683623368 queueMs=0.024 lockMs=0.000 workMs=319.259 resumeMs=1.868 acceptMs=0.000
EarlyLab Step id=2 queued=975683653636 entered=975683653880 locked=975683653882 done=975686916587 resume=975686919257 accepted=975686919307 queueMs=0.024 lockMs=0.000 workMs=326.271 resumeMs=0.267 acceptMs=0.005
EarlyLab Step id=3 queued=975686950203 entered=975686950383 locked=975686950385 done=975687825917 resume=975687867251 accepted=975687867255 queueMs=0.018 lockMs=0.000 workMs=87.553 resumeMs=4.133 acceptMs=0.000
EarlyLab Step id=4 queued=975688215594 entered=975688215817 locked=975688215819 done=975688383457 resume=975688392562 accepted=975688392737 queueMs=0.022 lockMs=0.000 workMs=16.764 resumeMs=0.911 acceptMs=0.018
EarlyLab Step id=5 queued=975688837057 entered=975688837338 locked=975688837342 done=975691643273 resume=975691644829 accepted=975691644954 queueMs=0.028 lockMs=0.000 workMs=280.593 resumeMs=0.156 acceptMs=0.013
EarlyLab Step id=6 queued=975692027182 entered=975692027391 locked=975692027394 done=975693007489 resume=975693026782 accepted=975693026786 queueMs=0.021 lockMs=0.000 workMs=98.010 resumeMs=1.929 acceptMs=0.000
EarlyLab Report route=budget step=3 active=True input=975686959375 dispatched=975686960744 dispatchMs=0.137 assigned=975686960656 first=975686969340 mount=975688033848 mounted=975688179276 painted=975688214181 frames=1726/1726/1752/1752 firstPanel=desk finalPanel=budget assignmentMs=0.128 firstFrameMs=0.997 toMountMs=107.447 mountMs=14.543 contentMs=121.990 endFrameMs=125.481 firstFeedback=Opening Budget…
EarlyLab Report route=markets step=4 active=True input=975688367764 dispatched=975688367957 dispatchMs=0.019 assigned=975688367936 first=975688390939 mount=975688560697 mounted=975688797313 painted=975688835527 frames=1753/1753/1758/1758 firstPanel=budget finalPanel=markets assignmentMs=0.017 firstFrameMs=2.318 toMountMs=19.293 mountMs=23.662 contentMs=42.955 endFrameMs=46.776 firstFeedback=Opening Market…
EarlyLab Outcome mode=Live enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0 budgetMounts=1
EarlyLab MarketOutcome mode=Live enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0
EarlyLab Treasury orderBefore=0 orderAfter=2 changeStart=975688216414 changeEnd=975688271211 revertStart=975688272038 revertEnd=975688364091 changeMs=5.480 revertMs=9.205
'''),
    ('01cd2855b4547797c8cf703198c6e3547a6f003b8955a83c2a7c37427fdf2309', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=127 week=1 samples=135 p99=11.6ms max=12.5ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyLab frequency=10000000
EarlyLab Step id=1 queued=975812414970 entered=975812415244 locked=975812415248 done=975814805763 resume=975814842211 accepted=975814842216 queueMs=0.027 lockMs=0.000 workMs=239.052 resumeMs=3.645 acceptMs=0.001
EarlyLab Step id=2 queued=975814872015 entered=975814872208 locked=975814872211 done=975817999574 resume=975818027164 accepted=975818027225 queueMs=0.019 lockMs=0.000 workMs=312.736 resumeMs=2.759 acceptMs=0.006
EarlyLab Step id=3 queued=975818057874 entered=975818058058 locked=975818058060 done=975819441429 resume=975819466771 accepted=975819467012 queueMs=0.018 lockMs=0.000 workMs=138.337 resumeMs=2.534 acceptMs=0.024
EarlyLab Step id=4 queued=975819508428 entered=975819508603 locked=975819508605 done=975821683354 resume=975821864803 accepted=975821865022 queueMs=0.018 lockMs=0.000 workMs=217.475 resumeMs=18.145 acceptMs=0.022
EarlyLab Step id=5 queued=975822223344 entered=975822223531 locked=975822223534 done=975823616406 resume=975823626750 accepted=975823626755 queueMs=0.019 lockMs=0.000 workMs=139.287 resumeMs=1.034 acceptMs=0.001
EarlyLab Report route=budget step=3 active=True input=975818067299 dispatched=975818075900 dispatchMs=0.860 assigned=975818068523 first=975818085017 mount=975818474370 mounted=975818632936 painted=975818740758 frames=1691/1691/1701/1701 firstPanel=desk finalPanel=budget assignmentMs=0.122 firstFrameMs=1.772 toMountMs=40.707 mountMs=15.857 contentMs=56.564 endFrameMs=67.346 firstFeedback=Opening Budget…
EarlyLab Report route=markets step=3 active=True input=975818692171 dispatched=975818693866 dispatchMs=0.170 assigned=975818692348 first=975818740780 mount=975818991996 mounted=975819229031 painted=975819382539 frames=1701/1701/1708/1708 firstPanel=budget finalPanel=markets assignmentMs=0.018 firstFrameMs=4.861 toMountMs=29.983 mountMs=23.704 contentMs=53.686 endFrameMs=69.037 firstFeedback=Opening Market…
EarlyLab Outcome mode=Live enabled=True requested=True prepared=True consumed=True failed=False phase=production readStart=975818285929 readEnd=975818427819 budgetMounts=1
EarlyLab MarketOutcome mode=Live enabled=True requested=True prepared=True consumed=True failed=False phase=labour-after-Match readStart=975818763628 readEnd=975818896211
EarlyLab Treasury orderBefore=0 orderAfter=2 changeStart=975818633603 changeEnd=975818663130 revertStart=975818663732 revertEnd=975818689755 changeMs=2.953 revertMs=2.602
'''),
    ('ae68ed2c43afba109476971fedbfa916cd7a0c30ce7cd94d9b8e0e30769b2110', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=127 week=1 samples=135 p99=10.4ms max=12.7ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyLab frequency=10000000
EarlyLab Step id=1 queued=975945493473 entered=975945493728 locked=975945493731 done=975947955425 resume=975947983091 accepted=975947983096 queueMs=0.026 lockMs=0.000 workMs=246.169 resumeMs=2.767 acceptMs=0.001
EarlyLab Step id=2 queued=975948012198 entered=975948012446 locked=975948012449 done=975951061132 resume=975951078645 accepted=975951078713 queueMs=0.025 lockMs=0.000 workMs=304.868 resumeMs=1.751 acceptMs=0.007
EarlyLab Step id=3 queued=975951110734 entered=975951110911 locked=975951110913 done=975952494643 resume=975952535220 accepted=975952535501 queueMs=0.018 lockMs=0.000 workMs=138.373 resumeMs=4.058 acceptMs=0.028
EarlyLab Step id=4 queued=975952576910 entered=975952577156 locked=975952577159 done=975954699054 resume=975954709060 accepted=975954709198 queueMs=0.025 lockMs=0.000 workMs=212.190 resumeMs=1.001 acceptMs=0.014
EarlyLab Step id=5 queued=975955100386 entered=975955100642 locked=975955100646 done=975956278831 resume=975956310590 accepted=975956310597 queueMs=0.026 lockMs=0.000 workMs=117.819 resumeMs=3.176 acceptMs=0.001
EarlyLab Report route=budget step=3 active=True input=975951119329 dispatched=975951128484 dispatchMs=0.916 assigned=975951120665 first=975951137083 mount=975951485763 mounted=975951641682 painted=975951743321 frames=1701/1701/1710/1710 firstPanel=desk finalPanel=budget assignmentMs=0.134 firstFrameMs=1.775 toMountMs=36.643 mountMs=15.592 contentMs=52.235 endFrameMs=62.399 firstFeedback=Opening Budget…
EarlyLab Report route=markets step=3 active=True input=975951700445 dispatched=975951702118 dispatchMs=0.167 assigned=975951700563 first=975951743348 mount=975951952651 mounted=975952189563 painted=975952325931 frames=1710/1710/1716/1716 firstPanel=budget finalPanel=markets assignmentMs=0.012 firstFrameMs=4.290 toMountMs=25.221 mountMs=23.691 contentMs=48.912 endFrameMs=62.549 firstFeedback=Opening Market…
EarlyLab Outcome mode=Live enabled=True requested=True prepared=True consumed=True failed=False phase=production readStart=975951337649 readEnd=975951480826 budgetMounts=1
EarlyLab MarketOutcome mode=Live enabled=True requested=True prepared=True consumed=True failed=False phase=labour-after-BeginOpenings readStart=975951706490 readEnd=975951844832
EarlyLab Treasury orderBefore=0 orderAfter=2 changeStart=975951642299 changeEnd=975951672598 revertStart=975951672915 revertEnd=975951698390 changeMs=3.030 revertMs=2.548
'''),
    ('06972502734a1018be09a52e743fda0ab40ebae0a8236c77545a83a7263c1537', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=116 week=1 samples=124 p99=11.9ms max=14.0ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyLab frequency=10000000
EarlyLab Step id=1 queued=976076350028 entered=976076350286 locked=976076350290 done=976078779077 resume=976078792623 accepted=976078792628 queueMs=0.026 lockMs=0.000 workMs=242.879 resumeMs=1.355 acceptMs=0.001
EarlyLab Step id=2 queued=976078821893 entered=976078822147 locked=976078822151 done=976081467049 resume=976081499812 accepted=976081499870 queueMs=0.025 lockMs=0.000 workMs=264.490 resumeMs=3.276 acceptMs=0.006
EarlyLab Step id=3 queued=976081530761 entered=976081530957 locked=976081530960 done=976083049568 resume=976083055995 accepted=976083056001 queueMs=0.020 lockMs=0.000 workMs=151.861 resumeMs=0.643 acceptMs=0.001
EarlyLab Step id=4 queued=976083407238 entered=976083407508 locked=976083407512 done=976083568734 resume=976083596794 accepted=976083597007 queueMs=0.027 lockMs=0.000 workMs=16.122 resumeMs=2.806 acceptMs=0.021
EarlyLab Step id=5 queued=976084027841 entered=976084028102 locked=976084028106 done=976086172313 resume=976086183516 accepted=976086183640 queueMs=0.026 lockMs=0.000 workMs=214.421 resumeMs=1.120 acceptMs=0.012
EarlyLab Step id=6 queued=976086556815 entered=976086557024 locked=976086557027 done=976087809331 resume=976087850499 accepted=976087850506 queueMs=0.021 lockMs=0.000 workMs=125.230 resumeMs=4.117 acceptMs=0.001
EarlyLab Report route=budget step=3 active=True input=976081539926 dispatched=976081541444 dispatchMs=0.152 assigned=976081541327 first=976081549960 mount=976083222912 mounted=976083368244 painted=976083405881 frames=1695/1695/1734/1734 firstPanel=desk finalPanel=budget assignmentMs=0.140 firstFrameMs=1.003 toMountMs=168.299 mountMs=14.533 contentMs=182.832 endFrameMs=186.596 firstFeedback=Opening Budget…
EarlyLab Report route=markets step=4 active=True input=976083516776 dispatched=976083517963 dispatchMs=0.119 assigned=976083517926 first=976083554089 mount=976083763387 mounted=976083990892 painted=976084026359 frames=1735/1735/1741/1741 firstPanel=budget finalPanel=markets assignmentMs=0.115 firstFrameMs=3.731 toMountMs=24.661 mountMs=22.751 contentMs=47.412 endFrameMs=50.958 firstFeedback=Opening Market…
EarlyLab Outcome mode=Live enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0 budgetMounts=1
EarlyLab MarketOutcome mode=Live enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0
EarlyLab Treasury orderBefore=0 orderAfter=2 changeStart=976083408071 changeEnd=976083466850 revertStart=976083467594 revertEnd=976083507805 changeMs=5.878 revertMs=4.021
'''),
    ('b9c508602e529a40cdd5ef39f69087c75658605a5c4434a14eacddeb329a1342', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=123 week=1 samples=131 p99=10.3ms max=21.8ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyLab frequency=10000000
EarlyLab Step id=1 queued=976206057938 entered=976206058213 locked=976206058216 done=976208523742 resume=976208553363 accepted=976208553368 queueMs=0.028 lockMs=0.000 workMs=246.553 resumeMs=2.962 acceptMs=0.001
EarlyLab Step id=2 queued=976208583138 entered=976208583382 locked=976208583384 done=976211414110 resume=976211431971 accepted=976211432026 queueMs=0.024 lockMs=0.000 workMs=283.073 resumeMs=1.786 acceptMs=0.006
EarlyLab Step id=3 queued=976211462462 entered=976211462604 locked=976211462607 done=976212394947 resume=976212424159 accepted=976212424165 queueMs=0.014 lockMs=0.000 workMs=93.234 resumeMs=2.921 acceptMs=0.001
EarlyLab Step id=4 queued=976213506911 entered=976213507124 locked=976213507126 done=976214971159 resume=976214978708 accepted=976214979329 queueMs=0.021 lockMs=0.000 workMs=146.403 resumeMs=0.755 acceptMs=0.062
EarlyLab Step id=5 queued=976215620258 entered=976215620472 locked=976215620475 done=976217341885 resume=976217355657 accepted=976217355749 queueMs=0.021 lockMs=0.000 workMs=172.141 resumeMs=1.377 acceptMs=0.009
EarlyLab Step id=6 queued=976217742831 entered=976217743038 locked=976217743041 done=976218874908 resume=976218909888 accepted=976218909893 queueMs=0.021 lockMs=0.000 workMs=113.187 resumeMs=3.498 acceptMs=0.001
EarlyLab Report route=budget step=3 active=True input=976211473024 dispatched=976211474724 dispatchMs=0.170 assigned=976211474618 first=976211482842 mount=976213179748 mounted=976213453033 painted=976213495245 frames=1700/1700/1740/1740 firstPanel=desk finalPanel=budget assignmentMs=0.159 firstFrameMs=0.982 toMountMs=170.672 mountMs=27.329 contentMs=198.001 endFrameMs=202.222 firstFeedback=Opening Budget…
EarlyLab Report route=markets step=4 active=True input=976214102624 dispatched=976214102868 dispatchMs=0.024 assigned=976214102848 first=976214130964 mount=976215323558 mounted=976215574810 painted=976215618752 frames=1741/1741/1769/1769 firstPanel=budget finalPanel=markets assignmentMs=0.022 firstFrameMs=2.834 toMountMs=122.093 mountMs=25.125 contentMs=147.219 endFrameMs=151.613 firstFeedback=Opening Market…
EarlyLab Outcome mode=Live enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0 budgetMounts=1
EarlyLab MarketOutcome mode=Live enabled=False requested=False prepared=False consumed=False failed=False phase=none readStart=0 readEnd=0
EarlyLab Treasury orderBefore=0 orderAfter=2 changeStart=976213507475 changeEnd=976214027041 revertStart=976214028052 revertEnd=976214099500 changeMs=51.957 revertMs=7.145
'''),
    ('9a5b6004800f8e4259eeac4498545a8fb9cb0523fa485cfa24ec8becf1a7e64d', '''Display check Windowed 3840x2160 monitor 3840x2160
Earth live drag frames=114 week=1 samples=122 p99=7.1ms max=15.2ms
Treasury toggled twice during one live step
Earth drag, live pause/run, Market, weekly refresh, Food and paused Goods passed
EarlyLab frequency=10000000
EarlyLab Step id=1 queued=976340038947 entered=976340039222 locked=976340039225 done=976342204457 resume=976342232991 accepted=976342232995 queueMs=0.028 lockMs=0.000 workMs=216.523 resumeMs=2.853 acceptMs=0.000
EarlyLab Step id=2 queued=976342263795 entered=976342264038 locked=976342264040 done=976344964321 resume=976344983985 accepted=976344984036 queueMs=0.024 lockMs=0.000 workMs=270.028 resumeMs=1.966 acceptMs=0.005
EarlyLab Step id=3 queued=976345015579 entered=976345015750 locked=976345015752 done=976347162618 resume=976347172741 accepted=976347173131 queueMs=0.017 lockMs=0.000 workMs=214.687 resumeMs=1.012 acceptMs=0.039
EarlyLab Step id=4 queued=976347214363 entered=976347214538 locked=976347214540 done=976350559130 resume=976350588357 accepted=976350588489 queueMs=0.018 lockMs=0.000 workMs=334.459 resumeMs=2.923 acceptMs=0.013
EarlyLab Step id=5 queued=976350958980 entered=976350959174 locked=976350959176 done=976351940988 resume=976351960565 accepted=976351960569 queueMs=0.019 lockMs=0.000 workMs=98.181 resumeMs=1.958 acceptMs=0.000
EarlyLab Report route=budget step=3 active=True input=976345026736 dispatched=976345035720 dispatchMs=0.898 assigned=976345027838 first=976345046807 mount=976345431991 mounted=976345586392 painted=976345682977 frames=1697/1697/1707/1707 firstPanel=desk finalPanel=budget assignmentMs=0.110 firstFrameMs=2.007 toMountMs=40.526 mountMs=15.440 contentMs=55.966 endFrameMs=65.624 firstFeedback=Opening Budget…
EarlyLab Report route=markets step=3 active=True input=976345643595 dispatched=976345645244 dispatchMs=0.165 assigned=976345643723 first=976345682997 mount=976346183768 mounted=976346541998 painted=976346869549 frames=1707/1707/1720/1720 firstPanel=budget finalPanel=markets assignmentMs=0.013 firstFrameMs=3.940 toMountMs=54.017 mountMs=35.823 contentMs=89.840 endFrameMs=122.595 firstFeedback=Opening Market…
EarlyLab Outcome mode=Live enabled=True requested=True prepared=True consumed=True failed=False phase=production readStart=976345240450 readEnd=976345387747 budgetMounts=1
EarlyLab MarketOutcome mode=Live enabled=True requested=True prepared=True consumed=True failed=False phase=labour-after-Match readStart=976345712488 readEnd=976345848668
EarlyLab Treasury orderBefore=0 orderAfter=2 changeStart=976345586985 changeEnd=976345616108 revertStart=976345616685 revertEnd=976345641559 changeMs=2.912 revertMs=2.487
'''),
]
logs=[s for h,s in records]
main(logs)
phase_summary([s.encode('utf-8') for s in logs])

# Signed worker completion relative to the Market end frame.
def worker_offset(log):
    hz,=re.findall(r'^EarlyLab frequency=(\d+)',log,re.M)
    step,painted=re.findall(r'^EarlyLab Report route=markets step=(\d+) .*?painted=(\d+)',log,re.M)[0]
    done,=re.findall(r'^EarlyLab Step id='+step+r' .*?done=(\d+)',log,re.M)
    return int(step),1000*(int(done)-int(painted))/int(hz)
for role,step,limits in [('0',4,(-64.76,-45.21)),('1',3,(5.89,29.31))]:
    points=[worker_offset(log) for log,r in zip(logs,'0110011001') if r==role]
    assert len(points)==5 and all(j==step for j,_ in points)
    offsets=[v for _,v in points]
    assert (round(min(offsets),2),round(max(offsets),2))==limits
    print('Market step',step,'worker done minus end frame, ms',offsets)
```

## Treasury control visibility

Restoring Treasury control could leave the button below the Budget viewport. The first fix kept its center reachable but still clipped the button. Candidate `76c4f68e` followed the row through refresh until the player scrolled. Only `BudgetScreen.cs` changed across the two fixes. These were private 3840 × 2160 Windows Mono checks on USA Earth. Approval, deployment and visual parity remain unconfirmed.

| Revision | Visible button height after restoration, UI units | Center reachable |
|---|---:|---|
| `4a954005` baseline | 0.00 of 35.10 | No |
| `a86d1052` first fix | 20.80 of 35.10 | Yes |
| `76c4f68e` final candidate | 35.10 of 35.10 | Yes |

The final run checked the button before and after the initial, changed and restored captures. All six observations showed the full 35.10 height and a center hit on the enabled button or a child. Order versions advanced from 0 to 1 to 2. Visual review confirmed **On · Pending** and **Off · Pending**. These labels show pending orders. They do not establish settlement. In a separate wheel check the player moved the viewport from 2236 to 2020 in week 2. It stayed at 2020 in week 3 even as the bottom moved to 2214.77.

The 40-state inventory for `76c4f68e` had no missing logs or captures. Settings opened and closed twice. Both Capital repaints matched the initial capture byte for byte. The first Extras run at 15:09:58 timed out waiting for the final day. A fresh run of the same player at 15:12:14 completed all nine actions. These results do not cover subsequent independent HUD changes on master.

Selected original log lines follow in revision order, then the deliberate wheel check.

```text
Focus40 Treasury restored after label=[Hand it over] worldBound=(x:377.00, y:923.43, width:81.03, height:35.10) viewport=(x:48.97, y:132.17, width:415.13, height:790.83) overlap=81.03x0.00 intersects=False reachable=False version=2 stepping=True
Focus40 Treasury restored after label=[Hand it over] worldBound=(x:377.00, y:902.20, width:81.03, height:35.10) viewport=(x:48.97, y:132.17, width:415.13, height:790.83) overlap=81.03x20.80 intersects=True reachable=True version=2 stepping=True
Focus40 Treasury restored after label=[Hand it over] worldBound=(x:377.00, y:882.27, width:81.03, height:35.10) viewport=(x:48.97, y:132.17, width:415.13, height:790.83) overlap=81.03x35.10 intersects=True reachable=True version=2 stepping=True
Focus40 Wheel input week=2 from=2236.00 user=2020.00 bottom=2236.00 point=(256.53, 527.58)
Focus40 Wheel refreshed week=3 user=2020.00 actual=2020.00 bottom=2214.77
Focus40 Wheel passed
```

Evidence paths below are relative to `~/.codex/visualizations/2026/12/21/01a29771-d394-7b60-b630-b2035fe0b27e/verified-captures/`. See `focus-end/inventory.md` for the final grid and image hashes. The Treasury captures are under `proof/hud-02-treasury-{initial,changed,restored}.png` beside the final Treasury log.

| Original log | SHA-256 |
|---|---|
| `focus-base/focus40-treasury-20261221-145210-683-live/Player.log` | `c7c07f8f4ca71b45c847cd9abcfe843da942fbe32cdd7105dad62e57d7b26017` |
| `focus-fix/focus40-treasury-20261221-145657-018-live/Player.log` | `96bb926ee92117fd81350e0c85dc7b0fb5c4d065a444493b6879b8fe67de0ed3` |
| `focus-end/focus40-treasuryfull-20261221-150405-999-live/Player.log` | `56bf34c7f4c4a62caaf4636c782d43b43363b8818988481ffc99c6eca294400d` |
| `focus-end/focus40-wheel-20261221-150435-724-live/Player.log` | `2c930406d8422fb4512fcce5fbfcb7299f70845e2f8bb185656a9bce1949de30` |

The earlier `response-3cd9a1f9/inventory.md` indexes the historical 40 states. In that directory `NavArtRecovered.json` records 22 matching source, archive and master SHA-256 triples. The originals under `assets/masters/_original/nav-uiicons/` were verified against those hashes. `NavArtAudit.json` records 22 matching runtime exports. Artwork was unchanged. The asset checks do not establish reference parity.
