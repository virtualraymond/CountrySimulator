# Unity UI progress and remaining items

Raymond authorizes autonomous UI implementation and validation throughout the current Victoria 3 parity effort. The assignment owner schedules and runs authorized in-game UI checks and reviews the evidence. Gameplay and simulation permissions remain unchanged. Outside this effort Raymond handles UI testing unless he explicitly delegates specific checks. Follow `ledger-ui-check` from registration through verification.

For authorized checks, stay within the approved scope. Start with the remaining fixes, then choose an uncovered action. Move an item to verified only when the observed result supports it. Keep partial results and the untested part together. Reuse unrelated evidence only when the action, its readers and the shared refresh path are unchanged. Retest affected actions after a change or a new failure report. For affected screens compare current 3840 × 2160 Unity captures with matching reference states and verify player actions and visible results separately. Fix and recheck each UI discrepancy. Track missing mechanics separately.

## Registry panoramas

**22 December 2026.** Larger grouped rows place a panorama in the building name column and keep the numbers in separate columns. Each of the 60 building table IDs and `plots` has its own painting. These 61 panoramas replace the five earlier runtime scene sets.

The desktop artwork folder `assets/masters/_original/building-registry/` holds the lossless 840 × 210 PNG crops in `vignettes/pan-{id}.png`. The sibling folder `panoramas-2026-12-22/` preserves the eight original sheets, their index and `previous-exports.zip`.

From the game root, run `python tools/art/make_web.py --registry-panoramas` to regenerate the Registry manifest and one 384 × 96 WebP per ID.

### Earlier Registry checks

These results cover the previous layout and artwork only.

**22 December 2026 · Registry.** Raymond requested a high-level Registry overview with dropdowns. We chose a five-column layout that intentionally differs from the Victoria 3 reference. The private 3840 × 2160 USA preview on day 0 of 1836 showed 258 sites across 20 types, including 48 Grain farm sites. A temporary `NavigationSubmitEvent` diagnostic on the earlier Goods base `e2c7ad3e` with the same Registry edits expanded Grain farm, confirmed the owner shown for Maryland and the District and the presence of selection, open and pin controls, collapsed the group, switched to the table and restored the view. No orders were activated and the economy was unchanged. Pixel parity remains unverified.

**22 December 2026 · Registry end artwork.** The five dedicated scenes were still in place at this stage. Catalog review confirmed packaged paintings for all 60 building IDs. Of these, 59 have a 236 px version and the research laboratory uses a larger painting. In paused USA on day 0 at 3840 × 2160, stage `4af2394d` showed artwork for all 20 available types across two pages. We activated Next via `NavigationSubmitEvent` and checked expanded and individual views. These checks preceded the concurrent artwork rebase.

## Flat-fee freight screens · 22 December 2026

Raymond accepted the Freight states table, Trade routes and quotes, railway and port site lists, and the state panel's infrastructure block as they are. No Victoria 3 comparison was made for these nine registered states and no parity is claimed. The construction and state panel screens still need one before any signoff.

At `54f7301e` with private capture probes, a France campaign on Real Earth after 13 weeks was captured at 3840 × 2160. Presses on Build railway from the Freight table (Loiret) and the state panel (Aveyron) each sent one railway level. The queue showed Loiret as queued. The Queued label in the Freight table came later in `f67c40c4`. It compiles and has not been captured in a running player.

## Queue and menu clicks

The [Construction Interaction selector](../../runs/UI-latency/README.md#construction-interaction-selector) passed all six category checks, the Grain farm state list, filter and restore, and a separate five-level Ohio order in paused USA. This verifies behavior only.

At 179b37a4, [paused USA clicks and one week of construction](../../runs/UI-latency/README.md#queue-and-menu-fixes--22-december-2026) verified the queue, explicit Fetch estimates, stale Back, named and automatic orders, state placement and the affected menu destinations. Functional evidence only. Visual parity remains open.

## Goods Market tariff feedback

At `bfc50898`, [four hit-tested Grain tariff clicks](../../runs/UI-latency/README.md#goods-market-tariff-feedback) moved the gold highlight and updated the queued level within the input callback. The buttons stayed in place without a report reload. Both settled levels remained +1. Reopening showed queued import 0 and export +2. This paused USA check covers the Goods Market tab only. Settlement, physical presentation latency and visual parity remain unverified.

## Scoped Goods picker

On `12f981b0` plus the private picker candidate, [paused USA and queue checks](../../runs/UI-latency/README.md#scoped-goods-picker) passed for state retention and repeated requests. The picker changed Grain to Potatoes within `usa` and Back restored scoped Grain. The combined paused preview also verified Local Prices row reuse, state navigation and restored sort and trade disclosure after panel eviction. Buildings, Population, Budget and Trade passed stale Back and new visit checks. At `76d0add5` on Plan 01 base `e2c7ad3e`, the typed rerun repeated these checks and verified rapid World → Market reselection and scoped Local Prices through an automatic step in the queue harness. Pointer interaction, live settlement in the player, visual parity and presentation timing remain open.

## Selected Goods clicks

At `e18b86a55fe68035d78f056fb45b2602f4d9c165`, two hit-tested visits each to pinned Iron ore and Grain opened the correct dropdown selection. Each Back restored the exact desk image. The paused USA clock, orders and temporary pins stayed unchanged. Styling is unchanged. This [functional check](../../runs/UI-latency/README.md#selected-goods-clicks--22-december-2026) supports no visual parity or speedup claim.

Machine-local evidence includes the [player log](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/22/01a29c70-a5cd-7472-be87-e13cc6111eea/goods/click/player.log), [Iron ore capture](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/22/01a29c70-a5cd-7472-be87-e13cc6111eea/goods/click/hud-outliner-goods-iron-1.png) and [Grain capture](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/22/01a29c70-a5cd-7472-be87-e13cc6111eea/goods/click/hud-outliner-goods-grain-1.png).

### Visible report candidate · 22 December 2026

At `3789f653` on base `d52ad394`, an isolated IL2CPP Campaign preview passed [eight paused Goods checks](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/22/01a29e9a-a68b-7f00-8803-822f8997dd2d/goods-085904/player.log) at 3840 × 2160 on Earth 1836, USA seed 1. Day stayed at 0 with zero orders and unchanged pins. [Grain entry](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/22/01a29e9a-a68b-7f00-8803-822f8997dd2d/goods-085904/goods-pin-grain.png), [return through Market](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/22/01a29e9a-a68b-7f00-8803-822f8997dd2d/goods-085904/industry-good-market.png) and [Back from Iron ore](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/22/01a29e9a-a68b-7f00-8803-822f8997dd2d/goods-085904/goods-back-good.png) were byte-identical. See the [full capture sequence and hash](../../runs/UI-latency/README.md#paused-goods-navigation--22-december-2026).

The release seed fingerprint was stale. The first preview attempt stopped before dispatch because the outliner was collapsed. The harness expanded it through the HUD and restored it. This paused check leaves live behavior, settlement, pending orders, performance and visual parity unverified.

## Manual bond repayment · 21 December 2026

At `991eb1b3`, pointer clicks in a private Windows IL2CPP Release player at 3840 × 2160 used the paused Earth USA opening with an isolated £600 owner bond and £700 treasury. [Debt and credit](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29c6f-5784-73a3-ac7f-636dc26bbcd3/final/debt.png) paid £321 at face value. [Budget Assets](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29c6f-5784-73a3-ac7f-636dc26bbcd3/final/budget.png) requested £400 and [paid only £279](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29c6f-5784-73a3-ac7f-636dc26bbcd3/final/paid.png), leaving £100 cash and £0 principal. The amount, term and monthly pace survived refresh. Returning to Debt showed the new principal. [The log](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29c6f-5784-73a3-ac7f-636dc26bbcd3/final/player.log) confirms day zero. The payment added no order.

[Zero amount](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29c6f-5784-73a3-ac7f-636dc26bbcd3/final/invalid.png), [no debt](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29c6f-5784-73a3-ac7f-636dc26bbcd3/empty/paid.png) and [no cash](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29c6f-5784-73a3-ac7f-636dc26bbcd3/broke/paid.png) gave feedback without payment. The [native session check](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29c6f-5784-73a3-ac7f-636dc26bbcd3/repayment.log) covers fractional payments, cash limits, bank and owner balances, service, save reload, rollback and a staged week with a late order. Run `dotnet run --project Unity/NativeSessionChecks -c Release -- TEMP CONTENT repayment` with isolated paths and interface-check content. The historical month-end button result below predates this change. Ledger-specific visual approval remains open. The [Victoria 3 Loans reference](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/25-budget-assets-loans.jpg) shows principal and credit without these manual repayment controls.

## Button feedback · validations 83 and 93 · open

The coordinator supplied and the button owner reviewed 56 Unity frames at 3840 × 2160 from `a6ff1499`. The captures and event checks document Unity behavior only. Matched Victoria 3 held-button references are missing, so visual signoff remains open. Settings covers dismissal and focus changes. The button changes reached `master` in `77f35857`.

For validation 83, run each route separately with `-ledgerLayoutCheck -ledgerEarthCheck`. Set `LEDGER_UI_ROUTE` to the route below, `LEDGER_ATLAS_CAPTURE` to a fresh image directory and `LEDGER_SAVE_CAPTURE` to an isolated temporary directory. Set `LEDGER_EARTH_BUTTONS=1` and `LEDGER_UI_NATION=usa` for both campaign routes. Leave `LEDGER_CHECK_PRESS` unset. Set `LEDGER_PRESS_DRY=1` for checks without image writes and unset it for coordinator captures.

| Route | Frames | Reviewed states |
| --- | ---: | --- |
| [`press-title`](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation83/press-title/images/) · [log](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation83/press-title/check.log) | 7 | New game and setup Back at rest, hover and press, then return to title |
| [`press-dialog`](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation83/press-dialog/images/) · [log](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation83/press-dialog/check.log) | 12 | Settings Close and Back, Space held on Close, focus transfer and map selector release outside |
| [`press-earth`](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation83/press-earth/images/) · [log](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation83/press-earth/check.log) | 16 | Budget sidebar hover, press, hold, drag out and back, cancellation, focus, Enter, release and post-tap navigation. Selected Overview tab, cancelled press and disabled Budget control |
| [`press-controls`](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation83/press-controls/images/) · [log](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation83/press-controls/check.log) | 21 | Help icon, dialog close, Map tools, state dropdown, Treasury action and numeric stepper at rest, held and cancelled. Map release outside, keyboard press and focus loss |

The validation 83 campaign checks assert a paused clock, unchanged date and unchanged order version. The post-tap frame records navigation and cannot establish the duration of a brief press.

**Validation 93 · Registry subsidy preview.** The button owner reviewed [10 Unity frames at 3840 × 2160](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation93/press-controls/images/) and the [check log](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation93/press-controls/check.log). A private probe based on `ed55b131` replaced `press-controls` for this run. In the inline Registry preview, cancelling a press on Start subsidy and then holding and releasing Back left the farm selected with no new order. Reopening and confirming queued exactly one in-memory `nudge` to start a subsidy for `ore:farm`. The receipt read “Queued · Start subsidy × 1”. Reopening the pending review showed Start subsidy disabled. The clock stayed paused and no save was made. This evidence covers the inline preview only. A standalone confirmation modal and matched Victoria 3 held states remain unverified.

## Sortable columns · 21 Dec · open

Unity 6000.7.1f1 Editor checks for `29e24186` (sorting combined with master `b7337064`) used synthetic reports with Earth 1836 preview data. No play or simulation ran. The final [merged.log](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29c71-d293-77f0-84c6-9f31c7bc406f/merged.log) recorded these results.

- Project cards sorted by Progress, Status, Queue #, Paid, Weekly, Left, Funding and Levels. Checks covered missing costs, stable ties, redraw and the same controls on each card. No project was cancelled.
- Foreign partner Exports and domestic shortage Demand sorted across both pages, survived redraw and returned to page one on reversal. Reset restored the original order.
- Issued and held bonds sorted independently by Issuer and Face without changing source data. Keyboard submit reversed held Face. Workforce Consumption cycled through both directions and reset for Good, Local price with a missing quote, Paid and Share.
- All 11 Market headers retained their order on refresh, reversed and reset. Rank and Census weekly purchases each sorted in both directions and restored the original order.

- Grouped foreign and domestic trade retained expanded groups through numeric and name sorts and reset to activity order. Sorting checks also passed for selected good and state prices, largest markets, diplomacy ties, law positions and state building trade. Method comparisons retained the pinned row and sorted groups separately.
- Extracted code with stub inputs covered Budget building site Priority, Size and Waiting for, including the first positive requirement. The extracted construction picker sorted earnings under Balance and kept Build All order unchanged.

Full Budget and construction picker screens remain open, along with in-game actions and returns, live 3840 × 2160 captures and matching Victoria 3 comparisons across all affected screens.

## Technology trading removal · 21 December 2026

The paused USA [opening](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a2997b-961c-7641-98cb-5ccb6833a8e5/opening-3b0fd80cc99a4173a7d5d18307721015/research-available.png) and [week 13](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a2997b-961c-7641-98cb-5ccb6833a8e5/week13-bf0d04f291074d0090f13000d71f974d/research-available.png) show the domestic queue and unlocks. Ten assisted captures per save at 3840 × 2160 left the date, inbox and pending orders unchanged. Neither save contained a pending purchase or active contract. Native fixtures cover those cases separately. Earlier purchase and refusal results below are historical. No player-action or visual parity signoff.

## Review standard and validations 31–35

Keep all 128 original pairs. Follow the [evidence categories](../../workflows/ledger-ui-check.md#evidence-categories) for exact counterparts and documented **Ledger-specific** designs. Unobserved counterparts remain exact obligations. The following checks provide partial evidence only.

**Local HUD reference** · [Paused Russia, 31 July 1866](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/Paradox%20Interactive/Victoria%203/screenshots/2025_10_27_1.png) · 3840 × 2160. The original shows the top bar, Location Finder with `h` entered, Market and interest groups. In the outliner (x 3210–3830, y 930–1150), Right of Assembly is in Implementation with 34% success, 10% stall and four setback slots. The dedicated Politics panel, hover and cancellation states are absent. This image does not establish an 1836 USA match or confirm that mods were disabled.

`ui-verify` requires a native 3840 × 2160 PNG for the Unity capture only. The reference may be a PNG or JPEG at another resolution. A matching screen and state remain required wherever a counterpart exists.

The [illustrated guide](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/VICTORIA-3-UI.md) adds 56 October originals and previews under prefix 25. Exclude mod UI. Review the [cleared Rural search](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/25-rural-grain-cleared.jpg), [Census return](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/25-census-pa-return.jpg) and [Oklahoma starvation view](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/25-food-oklahoma.jpg) for the corresponding states. The last view shows no relief button.

These private reviews produced 185 native 3840 × 2160 images across five passes. Stable revisions below identify delivered changes only. No parity signoff.

**31 · Aurelith · 19 images.** The [replay log](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation31/check.log) reached week 1560, beyond the earlier bank failure. One loan cannot prove multi-row sorting. The diplomatic proposal recorded Accept, discovery opened Technology and the [chosen path](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation31/images/paths-chosen.png) appeared in week 782. No final Verdict was captured.

Validation 32 at `5e87f2b0` produced 68 native 3840 × 2160 PNGs. Stable delivery and action observations are separate from parity signoff.

- National · `0c8df61c` · [Traditionalism active in week one](file:///C:/Users/VIRTU~1.RAY/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation32/national-licence-review/images/live-law-active.png). The [week four patent refusal](file:///C:/Users/VIRTU~1.RAY/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation32/national-licence-review/images/licence-declined-alert.png) followed an assisted command. This refusal predates the removal of technology trading. Crisis controls remain unobserved.
- Population · `671e695d` · The [expanded state chart](file:///C:/Users/VIRTU~1.RAY/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation32/population-detail-review/population-chart-states-b3916823230c45c4b1f4e30eeb3890b0.png) shows individual groups. The Maryland label still truncates and needs correction and another visual check.
- Registry · `24734c4f` and `df0fb372` · Clearing the [Rural query](file:///C:/Users/VIRTU~1.RAY/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation32/registry-review/images/registry-rural-search.png) restored [117 sites from 40](file:///C:/Users/VIRTU~1.RAY/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation32/registry-review/images/registry-rural-search-cleared.png). The [expanded tooltip](file:///C:/Users/VIRTU~1.RAY/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation32/registry-review/images/registry-expanded-tooltip.png) leaves the first site visible. No orders were issued.

**33–34 · 35 and 61 images.** In disposable Denmark, [pass 33](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation33/food-relief-review/check.log) recorded the Pituffik Grain guarantee and reached week 52 without a lock. The [available guarantee](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation34/food-relief-review/images/relief-available.png) and [pending receipt](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation34/food-relief-review/images/relief-queued.png) were reproduced in pass 34. Week three showed a [freight restriction notice](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation34/food-relief-review/images/relief-lock.png) explaining why the report cannot start construction. This establishes an explanation only. No disabled relief button was clicked. Registry passed without orders in both runs, including [folded selection](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation34/registry-review/images/registry-folded-selected.png) in pass 34. The State review also passed without orders.

**35 · 2 images.** Pass 34 stopped the rejection check at its empty-inbox precondition. Pass 35 issued one real farm order directly through the command layer in a disposable USA campaign, requesting 4,052 levels with room for 4,051. Day seven returned [Construction order declined](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation35/construction-panel-rejection/main.png) with `state_build no_room` and advice to order fewer levels. The [settlement log](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation35/construction-panel-rejection/check.log) confirms no save. This does not establish that the picker can submit that quantity or that a player retried successfully. The [wage view](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation35/population-wage-review/main.png) was a separate static check.

## Validation 36 · Real Earth Verdict blocked

Private `01e75a5f` · The isolated USA campaign saved [construction snapshots](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation36/earth-final-review/images) for weeks 0, 1 and 2. The [replay log](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation36/earth-final-review/check.log) last reported week 195 of 3,380 before election processing failed. The exact failing week is unknown. No Verdict was observed.

Reported to the simulation coordinator. At `NativePoliticsElections.cs:49`, `Affiliation` indexed the `igSupport` column marker as an array, causing a JSON object key error. `NativeMovementsMonthly.cs:195,228` stores the values in the referenced column. The same code was present on master at `6d5c6f42`. Stable `057d654d` integrated `6d47502e`, which reads support from the native column. All six controlled affiliation cases failed before the fix and passed afterward. Following a retry for an unrelated Git recovery issue, the suite reported 1,560 checks with six known failures. The campaign was not rerun. The Verdict remains unobserved.

## Validations 37–39 · Private paused checks

Pass 37 (`117d26a1`, 6/7) incorrectly assumed that the opening market lacked data. Pass 38 (`17212dde`, 1/2) incorrectly assumed uniform opening prices. Both failures were in the opening price check. Pass 39 (`4f1b6df4`) passed all nine checks across the opening and a week 13 save. All 32 PNGs measured 3840 × 2160. Clock, inbox, orders and slots stayed unchanged.

- Price hints used actual demand. National demand priced in Maryland and the District was [1.25× its base value at opening](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation39/price-hints-review/check.log) and [1.52× at week 13](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation39/price-hints-settled-review/check.log). World quotes differed across states.
- The [Census directory](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation39/census-directory-review) passed filtering, sorting, local wage navigation and return. State totals remain dim and the Maryland label wraps.
- Construction display fixtures covered 0%, 1%, 99% and 100% progress, stalled work and waiting rows in the [private](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation39/queue-edge-layout-private/main.png) and [public](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation39/queue-edge-layout-public/main.png) queues. A long name still truncates in the middle. Other scales and the exact reference comparison remain unverified. These fixtures establish layout only.

## Validations 40–41 · Private queue rendering

Pass 40 (`aa17b75b`, 25 native 4K images) completed 14 of 16 attempted checks. Two-line text crossed the upper or lower gold rim at 80%, [100%](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation40/queue-edge-layout-public/main.png) and 160%. The progress and waiting hover checks also assumed the first label contained the entire name. Private assertion `e294be98` derives the expected name independently from the fixture building and state and checks the full hover heading. The week 13 State Population check was deferred for timing.

Pass 41 (`8ae578c3`, six native 4K images) passed all six paused checks, including [week 13 State Population](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation41/13-state-population/main.png), pagination and both hovers. Clock, inbox, orders and slots stayed unchanged. At [80%](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation41/scale80/main.png), [100%](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation41/queue-edge-page/main.png) and [160%](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation41/scale160/main.png), the coordinator saw the full Maryland and the District name. Both lines fit inside the gold frame without overlapping the numbers.

Pass 41 favored stacked captions over smaller text. Pass 42 (`99a07152`, 9/10) still clipped “District” on one line. Its Census Laborers dismissal check failed because the test targeted a point outside the actions. Pass 43 corrected the pointer scan region separately from the Census map bounds.

Pass 43 (`4b9126ca`) passed all ten paused checks with 26 native 3840 × 2160 captures. The full stacked name fit between the gold rails at [80%](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/queue-review/43-scale80.png), [100%](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/queue-review/43-queue-edge-page.png) and [160%](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/queue-review/43-scale160.png) without overlap. The coordinator recommends the progress owner’s `25ffe853` on `6cd7a3bc`. It extends the artwork while retaining the original 23-unit pointer target.

Real pointer checks passed for the site labels (`3d770daf`, full-staffing hover, comparison, pin, unpin and close) and Census tooltip (`cc020053`, placement and dismissal). Clock, inbox, orders and slots stayed unchanged. Production submission remains with the respective owners. Private checks establish neither stable delivery nor exact native 4K parity. All 312 atlas JPEGs measured 2560 × 1440.

## Validation 44 · Trade and Freight

The queue rendering from `25ffe853` was subsequently delivered on master at `c911b650`. The following private checks produced 40 native 3840 × 2160 images. They do not establish visual parity.

- Trade · The [fresh preview](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation44/trade-fresh/check.log) passed on day 0 with 11 captures and no orders. The [populated preview](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation44/trade-populated/check.log) passed on day 364 with 22 captures. One level 2 Furniture tariff remained pending in memory after reopening and refreshing. Neither preview advanced time or tested tariff settlement. The isolated `usa.lonsave` matched the original week 52 `auto-4.lonsave` by SHA-256 after review.
- Freight · A [separate disposable run](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation44/freight-rules-review/check.log) at `ff46d375` enabled free freight and events in week one and restored both switches to off in week two. Neither checkpoint had pending orders or saves. No rejection was observed. The [Maryland Grain chart](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation44/freight-rules-review/images/freight-rules-grain-week-two.png) showed £0.68 in week two.

The [independent scope audit](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a299df-069c-7520-b1d5-038d39a3f82d/inventory.md) found controls without explicit mappings in generic registrations. Retain the original 128 obligations and the [74 additional pairs](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/verified-scope-addendum.json) for 202 total. The additions cover Building Registry (25), Construction (25), planner (13), Site (9) and Local buildings (2). Coverage remains open. Registration alone authorizes no orders, rule changes or simulation. The disposable checks grant no permission to change live campaigns.

## Validation 45 · Private Registry and State review

At `bec8a559ba6d1b29443f3486ef953e7fa482b8f3`, the [Registry checks](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation45/registry-panels-review/check.log) recorded 12 named 3840 × 2160 images. Alabama showed 9 sites. Everywhere restored 258. Government showed 6 and Running showed 87. Sale review found 186 eligible and 72 excluded. Back preserved all 30 Stock run IDs. All 53 Trade centres lacked an alternative method. No orders were submitted. Clock, inbox and slots were unchanged.

The [12 named captures](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation45/registry-panels-review/images) contain ten distinct frames. Everywhere restored matches No selection, also saved as the final `main.png`. Method return matches Review this type. Keep both returns as navigation evidence without counting duplicate pixels as additional visual coverage.

The [opening](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation45/state-overview/main.png) and [week 13](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation45/13-state-overview/main.png) State Overview show the temperate woodland banner from `b426aa49` (private `c65f5ba8`). The original SHA-256 is `23A5D46A1A7520CA32E2B0C10C13D06375D146AB8B7E1753637D39C718DE1CF0`. The [Maryland reference](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/23-maryland-overview.jpg) places the flag over the artwork while Ledger uses a location row. Framing also differs. Full parity remains open.

Keep the [new Trade menu registration](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/trade-menu-scope.json) separate from existing Markets and Trade evidence. Neither registration satisfies the other.

## Validations 46–49 · Private paused reviews

The [202-entry evidence index](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/verification46/coordinator-202.csv) covers reviews through pass 46. These checks advanced no time and submitted no orders. They establish neither production delivery nor full parity.

- **46** · `1d3954fb` · Four of the [14 queue display captures](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation46/queue-edge-display-review/images) were byte-identical. All projects, Budget return, priority reset and clearing the type filter showed the same result. Wrapped waiting captions touched the frame.
- **47** · `50d549d4` · Five checks passed. The planner covered reversed GDP sorting, population and state navigation, Ohio hover and exit, the plus hint and filter restoration. Farms were eligible in 53 of 53 states and coal in one. Grain had no price history at opening. The Queued tag still needed space.
- **48** · `50ddf639` · Four checks passed. Padding kept the waiting caption clear of the frame and preserved priority. The [Registry check](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation48/registry-links-review/check.log) pinned and unpinned an in-memory watchlist entry, returned from child state and site views, and opened the planner from fixed group and fixed site Build links. Direct Build was never clicked.
- **49** · `accb1867` · State hover and card checks passed with 15 named 4K captures. The [portrait tooltip](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation49/state-review/images/state-review-portrait-hover.png) named Peasants, Laborers and Machinists but covered part of the plot row. Build and Expand hints appeared to the side. The GDP sampling notice was visible.

## Validations 50–53 · Waiting orders, State and Trade

- **50** · Private `9e768edf` showed and dismissed both [pointer hints](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation50/queue-edge-waiting-hints/check.log), “Construction sector × 1 · Colorado · Waiting to start” and “Cancel order”. State and site pin, unpin and return checks used an in-memory watchlist. No orders were issued. The waiting labels reached master at `7c802ff0` after 1,560 checks with the same six known failures.
- **51** · The first revised Trade preview passed the action checks but truncated the selected location.
- **52** · Private `d9064045` moved the [State portrait hint](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation52/state-review/images/state-review-portrait-hover.png) to the side. The 1% plot gauge remained visible. No orders were issued.
- **53** · Private `5155ef96` showed Maryland and the District in full for both Timber and Fabric when selection switched. The [day 0 preview](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation53/trade-fresh/check.log) produced 12 native 4K images and the [day 364 preview](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation53/trade-populated/check.log) produced 25. One level 2 Furniture tariff remained pending in memory. Neither clock advanced. The original week 52 save and both Trade input copies retained the same SHA-256 as pass 44.

Review the split Foreign and Domestic Trade summaries separately as a **Ledger-specific** design. Retain the existing Markets and Trade obligations. These observations grant no approval or evidence waiver. Document the closest references, compare every layer and verify the player actions independently.

## Validations 54–56 · Scoped Trade approval and private checks

- **54** · The [supplemental populated Trade preview](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation54/trade-populated/check.log) produced 25 native 4K images with 24 distinct hashes. One level 2 Sugar tariff remained pending on day 364. The source save and input copy retained identical SHA-256 hashes.
- **Trade approval** · Coordinator `ui-approve` passed at master `7b6b2357` for the 26 registered Trade states only. The coordinator checked submenu destinations and Back in `VpopDest.log` (Sugar to Dutch East Indies diplomacy, Fabric to Freight Bottlenecks) and corrected the refreshed report evidence to day 364, order version 1. The Trade owner must use the [unchanged reviewed JSON for ui-verify](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/trade-reviewed-53-54.json). This approval excludes Markets and the overall coordinator scope. The [202-entry coordinator index through pass 53](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/review-53/coordinator-202-v53.csv) remains separate.
- **55** · Private `ebe15fc7` checked 311 USA sites at [opening](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation55/site-ownership-review/check.log) and [week 13](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation55/13-site-ownership-review/check.log). Both showed 252 guarantee actions, 186 offers with zero currently state-owned levels, 199 compensated nationalisation actions and 45 level pickers. Selection changed from 12 levels to one without ordering. Neither snapshot supplied bank-held sites, stop-guarantee, withdrawal or uncompensated nationalisation cases.
- **56** · Private `deb1fbb2` verified [State quotes](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation56/state-review/check.log) above the dock. No orders were issued.

## Validations 57–59 · Trade, level picker and Grain history

- **57** · After the shared State hint changes, Trade approval was renewed at `2660fb5b` for 26 submitted states only. All 12 fresh and 25 populated captures matched their counterparts from passes 53 and 54 respectively, byte for byte. The 37 files contained 30 distinct images.
- **58** · Private `325255b9` showed the ownership level picker arrow and a change from 12 levels to one at opening and week 13. Automated checks at 80% and 160% also passed. No orders were issued.
- **59** · Private `29d46153` reached day 14 under normal rules with no orders. The [one-time Grain check](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation59/grain-two-week-review/check.log) failed because it expected two readings. The log recorded three weekly prices. Hover showed “2 weeks ago · £0.6983431” and “Latest · £0.6765177”, matching the published endpoints. Moving off the plot cleared the readout. The captured “3 weeks” could imply three elapsed weeks. The Grain change reached master at `ae15be3f`. The revised “3 weekly prices” wording was not observed in this run. No repeat is authorized and this failed check has no UI approval.

## Validation 60 · Local Victoria 3 references

[Paused USA](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/paused-references/60-usa-begin.jpg) · January 1 in a new disposable sandbox. The [local folder](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/paused-references) contains 58 pass 60 JPEGs at 2560 × 1440. Victoria 3 exited while paused without an exit autosave. Exclude mod-specific controls. These are reference views only, without native 4K or Unity parity claims.

- Cotton · [Before](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/paused-references/60-cotton-before.jpg), [other method](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/paused-references/60-cotton-other.jpg), [reopened](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/paused-references/60-cotton-reopen.jpg) and [Standard confirmed](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/paused-references/60-standard-confirmed.jpg). The [locked hover](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/paused-references/60-cotton-changed.jpg) does not show a completed change.
- Laws · [Active enactment](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/paused-references/60-enact-active.jpg) and [progress](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/paused-references/60-enact-progress.jpg). The [Agrarian cancellation warning](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/paused-references/60-agrarian-enact.jpg) does not establish cancellation.
- Budget and construction · [Assets](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/paused-references/60-assets.jpg), [bankruptcy control](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/paused-references/60-assets-bankruptcy.jpg) and [empty National Queue](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/paused-references/60-queue-national.jpg).
- Top bar · [Treasury](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/paused-references/60-treasury.jpg), [GDP](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/paused-references/60-gdp.jpg) and [standard of living](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/paused-references/60-living.jpg).
- Market · [Sorted rows](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/paused-references/60-market-sorted.jpg), [no results for zzz](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/paused-references/60-market-zzz.jpg) and [search cleared](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/paused-references/60-market-clear.jpg).

- Grain · [Bakeries input method rows](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/paused-references/60-grain-bakeries.jpg).
- Queue filenames · [60-queue-empty](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/paused-references/60-queue-empty.jpg) shows a Buildings hover. Use [60-queue-national](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/paused-references/60-queue-national.jpg) for the empty queue. Ignore the mod-only control in `60-queue-cancel-disabled.jpg`.

## Validations 61–63 · Private paused checks

- **61** · At `fb420304`, both pending-order checks failed when the test called `ScrollTo` on a detached view after the report refreshed.
- **62** · At `27a2d8fd`, the [Registry review](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation62/registry-review/check.log) verified clearance for Not full and Partial reserve hints and dismissal after folding. No orders were issued.
- **63** · At `2a3b1970`, the test located current controls after each command. Both checks passed with [seven Registry orders](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation63/registry-pending-review/check.log) and [five Construction orders](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation63/construction-pending-review/check.log) pending in separate in-memory sessions. Both stayed on day zero without saves or settlement. Sale withdrawal and whether policy and offer feedback can go stale remain unverified.

Population review is paused. No new Population reference or permission for further simulation was supplied. Retain all outstanding Population states.

## Validations 64–70b · Private checks

- **64, 65 and 70b** · Market categories start grouped by Raymond’s choice. The price hint lingered in 64 (`3461dc31`) and dismissed in 65 (`56e38a06`). The intermittent triangle issue remains open. Both the [cold](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation70b/price-hints-settled-review/check.log) and [prewarmed](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation70b/prewarm/check.log) checks looked normal in 70b (`f2808fe4`).
- **66–68** · Registry filter clearing passed without orders in 66 (`1af81e96`). The [USA enactment check](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation67/check.log) in 67 (`14899740`) issued one law order and advanced exactly one week. Abandon was inspected without activation. No save was made. Pass 68 (`1d0e97ee`) covered Registry only. Construction was deferred.
- **69** · The expanded Trade review produced 46 captures across opening and populated reports. Toolbar alignment and repeated icons remain open with the Trade owner.
- **70** · Three fresh paused day-zero checks at `f2808fe4` left [eight Registry](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation70/registry-pending-review/check.log), [four mixed Building directory subsidy](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation70/registry-mixed-subsidy-review/check.log) and [five Construction](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation70/construction-pending-review/check.log) orders pending. Receipts were visible. After refresh, Pause works, Auto-pause and Auto-build showed Queued and disabled repeat submission. No saves or settlement occurred.

Retain all 13 state gaps and the two absent states. The Port plural remains unresolved. No full signoff.

## Validations 71–82 · Private checks

- **71–72** · Quarantine on, off and on again left three orders pending on USA day zero. Duplicate attempts were ignored. The separate Pituffik Grain guarantee remained pending after reopening on day seven. Neither session saved. Registry filter and reserve hints cleared without orders.
- **73–73b** · The first three checks failed the fresh paused USA precondition. The corrected setup passed the HUD check and showed 28 Turmoil values at 3840 × 2160 and 23 at 1024 × 768.
- **74 and 79** · Trade passed at day zero and day 364 with a single level 2 Sugar tariff pending in the populated session. The coordinator reported 36 unique Trade examples for pass 79. The [full capture folder](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation79) contains 46 PNGs with 40 distinct pixel images across both sessions.
- **76–77** · Title, setup and Earth button feedback were captured. In pass 77 (`a4cc9a39`), one USA law order advanced one week. Before scrolling, the [forfeiture warning and Abandon button](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation77/national-abandon-placement-review/images/live-law-active-detail.png) appeared above negotiations without overlap. Abandon was not clicked. No save was made.
- **80** · The [Earth log](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation80/earth/check.log) records the atlas, Indianapolis town and street close-ups and return to the desk. Saved images cover the desk and State only.
- **75 and 82** · Pass 75 incorrectly assumed an empty USA queue. Pass 82 preserved two private Furniture projects and used an unfunded farm fixture at site 121 in memory. One actual cancellation click queued one `state_site_cancel` and the refreshed report showed [Cancellation pending](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation82/construction-pending-review/images/pending-cancel-receipt.png). The check ended on day zero with no save or settlement.

No full parity signoff. Matching higher-resolution references remain incomplete. The smaller map check supplies layout evidence only.

## Validations 97–115 · Coordinator checks

These private reviews do not establish parity or approval. The per-unit change reached master in `caa5c4a0`.

- **97, 106 and 112** · Market rows, Goods, Trade and Freight passed at opening and on a week 13 copy without changes to orders, time or source bytes. The lower subpenny alternative still displayed incorrectly in 106. Pass 112 corrected it. [Opening review](file:///C:/Users/VIRTU~1.RAY/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation112/market-scope-review/check.log) · [Week 13](file:///C:/Users/VIRTU~1.RAY/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation112/market-scope-settled-review/check.log).
- **98 and 104** · Population chart keyboard and pointer returns passed. Pass 104 checked all six sampled center pixels per restored chart and the small Servants legend entry through Workforce and Back. **110** failed on the assumption that opening political strength was unavailable. The separate [day 28 review](file:///C:/Users/VIRTU~1.RAY/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation110/population-strength-published-review/check.log) passed with 14 rows, six compact entries and a return from Workforce.
- **99 and 109** · The week 13 State portrait hint cleared the panel and dismissed. Day-zero GDP tests injected one and zero readings and restored the opening report. The [actual week one report](file:///C:/Users/VIRTU~1.RAY/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation109/state-gdp-review/check.log) showed £58.59 then £204.52, up 249.1%, with no orders.
- **100** · The [site comparison](file:///C:/Users/VIRTU~1.RAY/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation100/site-label-review/check.log) verified Grain 20.0 per unit, 5k jobs, scale fallbacks, full staffing, pin, unpin and close without orders. Whole-building results remain separate.
- **101 and 108** · Map details and 23 Turmoil figures at 1024 × 768 passed. **102 and 105** completed the Hamilton routes, but the shared glyph rendered incorrectly in one of three cold starts and one of four prewarmed starts. Prewarming did not resolve the intermittent fault.
- **103** · The [year review](file:///C:/Users/VIRTU~1.RAY/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation103/hud-year-review/check.log) reached a real alert in week 5 and prestige 36, rank 9 in week 52. Pass 108 stopped at the five-week cap with the situation popup reached. **111 and 115** passed paused HUD checks including rail, map and panel returns. Pass 111 also checked speed controls and hint dismissal with unchanged orders. Its alert list was empty.
- **107 and 113** · The first negotiation action crossed the viewport edge in 107. The [inset retest](file:///C:/Users/VIRTU~1.RAY/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation113/check.log) measured 12.13 units below it. One Traditionalism enactment order advanced one USA week. Negotiations opened and closed, with no concession, cancellation or save.
- **114** · The separate Trade review recorded 46 PNGs across [day zero](file:///C:/Users/VIRTU~1.RAY/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation114/trade-fresh/check.log) and [day 364](file:///C:/Users/VIRTU~1.RAY/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation114/trade-populated/check.log). Back during loading and reopening passed. One level 2 Sugar tariff remained pending after refresh. No settlement or renewed approval inferred.

## Validations 83–96 · Private checks

**Method comparison decision.** Raymond chose estimated weekly profit per unit of capacity across methods. Show actual weekly profit for the whole building separately. Keep the estimate’s denominator visible.

- **83–85** · The feedback review captured 56 native 4K images across Title, setup, Settings, map selection and Earth controls. The outliner passed, but no actionable opening alert was available in pass 84. Pass 85 recorded the [Earth world view](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation85/earth/desk.png) at zoom 1.
- **86 and 91** · Both initial Market checks stopped on a missing match. Pass 91 (`4256f8df`) completed the opening and [week 13 Market, Freight and Overseas checks](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation91/market-scope-settled-review/check.log) and week 13 State Overview, Population and Local Prices. Time, inbox, orders, slots and imported source bytes were unchanged.
- **87–89** · The [named law stage review](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation87/check.log) (`5574bea2`) used one USA order and one week for Traditionalism, with no abandonment or save. Pass 88 (`65b6d3c1`) checked full-staffing hints, comparison, pin, unpin and close without orders. Pass 89 (`9e8f90ae`) left one [Maryland Grain guarantee](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation89/13-population-states-week13-review/check.log) pending on day 91. A duplicate was ignored, Pennsylvania remained available and reopening preserved the pending order. No save or settlement occurred.
- **90 and 94** · Opening and populated Trade checks passed twice. The custom 36-state Trade approvals became stale after shared changes. Retain the earlier scope separately and require current evidence before signoff.
- **92 and 95** · HUD clock checks passed without changing orders. Pass 95 also passed the outliner check. Argentina, Afghanistan and Denmark had empty alert lists, so alert navigation remains untested.
- **93** · A [Registry subsidy fixture](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation93/press-controls/check.log) produced one pending order for `ore:farm` and a visible receipt. Settlement remains unverified.
- **96** · The [week 13 Emigration links](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation96/13-freight-hamilton-review/check.log) (`3fd1227b`) opened distinct Population views for Hamilton inland (`usa_15`) and coastal (`usa_19`). Both returned to Emigration without changing the clock, inbox, orders, slots or source bytes.

These observations do not establish full visual or functional parity.

## Validation 73b · Campaign HUD and map

21 Dec 2026 · Unity revision `d56c967a` includes `312787ce`. Fresh paused Earth 1836, seed 1, week 0, day 0. All three runs explicitly set `LEDGER_UI_NATION=usa`. Day and order version stayed unchanged. No settlement was tested.

Evidence lives under `%TEMP%/01a295d8-527e-72c2-bcce-ed2e36451147/validation73b/`. Each folder contains `check.log` and the corresponding PNGs.

| Screen and control | Verified behavior | Evidence |
|---|---|---|
| Prestige unavailable at 3840 × 2160 | A synthetic click at the picked Prestige target opened Verdict. Clicking Back returned to the desk. | `hud-review/hud-verdict.png` and `hud-verdict-return.png` |
| Literacy at 3840 × 2160 | A synthetic click at the picked Literacy target opened Population. Clicking Back returned to the desk. | `hud-review/hud-population.png` and `hud-population-return.png` |
| Navigation rail at 3840 × 2160 | Synthetic pointer enter and leave events expanded and folded the captions. Physical pointer travel remains unverified. | `hud-review/hud-rail-expanded.png` and `hud-rail-folded.png` |
| Map tools and Turmoil at 1024 × 768 | Picked button presses showed and hid tools, opened the dock menu and selected Turmoil. Tools cleared the outliner and the menu cleared the dock. The check counted 23 visible figures. Back returned through the menu to the desk and cleared the overlay. | `hud-map-small/hud-map-review-1024x768-*.png` |
| Map tools and Turmoil at 3840 × 2160 | The same button and Back sequence passed both clearance checks and returned to the desk with the overlay cleared. The check counted 28 visible figures. | `hud-map-review/hud-map-review-3840x2160-*.png` |

**Partial evidence only.** Scored Prestige, live clock controls, tooltips and alerts remain untested in these runs. Matching reference states are still missing. No visual parity or assignment signoff.

## Validation 84 · Outliner and national figures

Revision `7935c2d5` · Paused Earth 1836 USA, seed 1, day 0 · 3840 × 2160. Logs and PNGs under `%TEMP%/01a295d8-527e-72c2-bcce-ed2e36451147/validation84/`.

| Screen and control | Verified behavior and open issues | Evidence |
|---|---|---|
| Markets and outliner links | Picked clicks folded and expanded Markets. Markets, Events and Construction each opened and Back returned to the desk. Day, orders and watches stayed unchanged. The synthetic pointer opened the market hint over the goods figures. Recheck placement left of the outliner. | `hud-outliner-review/check.log` and `hud-outliner-*.png` |
| National figures and alerts | Treasury, GDP, Prestige and Literacy rich hints opened and dismissed. Treasury obscured lower figures. Recheck clearance below both rows. The run stopped because no actionable opening alert was found. Alert and clock checks remain open. | `hud-controls-review/check.log`, `hud-*-hint.png` and `hud-*-dismissed.png` |

No settlement, visual parity or clock signoff.

## Validation 92 · Clock and national hints

Revision `6128c1ed` · Two independent Earth 1836 USA openings, seed 1, day 0 · 3840 × 2160. Logs and PNGs under `%TEMP%/01a295d8-527e-72c2-bcce-ed2e36451147/validation92/`.

| Screen and control | Verified behavior and open issues | Evidence |
|---|---|---|
| Clock in both runs | Picked clicks selected speed II then I while paused, resumed play and paused again. Orders stayed unchanged. The running label used the wrong singular form. A later fix still needs a fresh capture. | `hud-clock-review/` and `hud-controls-review/` each contain `check.log`, `hud-gear-2-paused.png`, `hud-gear-1-paused.png` and `hud-running.png` |
| National figures and alerts | Treasury, GDP, Prestige and Literacy hints opened and dismissed. Treasury cleared the lower figures. No opening alert was available, so alert navigation remains untested. | `hud-controls-review/hud-*-hint.png`, `hud-*-dismissed.png` and `hud-no-alerts.png` |

## Validation 95 · Outliner clearance and running clock

Revision `6ae82098` · Earth 1836, seed 1, day 0. Evidence under `%TEMP%/01a295d8-527e-72c2-bcce-ed2e36451147/validation95/`.

| Screen and control | Verified behavior and open issues | Evidence |
|---|---|---|
| USA market hint and clock at 3840 × 2160 | The synthetic pointer opened the market hint left of the outliner, clear of the goods figures. The running clock displayed “1 week per second” after resuming at speed I. Orders stayed unchanged. | `hud-outliner-review/hud-outliner-market-hint.png`, `hud-clock-review/hud-running.png` and both logs |
| Opening alerts | Argentina, Afghanistan and Denmark had no actionable alert on day zero. Alert navigation remains untested. | `arg-alert/check.log`, `afg-alert/check.log` and `dnk-alert/check.log` |

## Validation 101 · Map figures and state selection

Revision `24bcf467` · Paused Earth 1836 USA, seed 1, day 0. Evidence under `%TEMP%/01a295d8-527e-72c2-bcce-ed2e36451147/validation101/`.

| Screen and control | Verified behavior and open issues | Evidence |
|---|---|---|
| Assisted map details at 3840 × 2160 | After camera setup, synthetic input selected Pennsylvania and returned, opened the active Map dock and Turmoil, showed and dismissed the lens card, switched modes and zoomed out via World. The price choice changed programmatically. Orders and day stayed unchanged. Turmoil figures obscured Pennsylvania, Connecticut and other printed names. Recheck clearance after repositioning. | `hud-map-details/check.log` and `hud-map-details/hud-map-details-hover.png` |
| Map at 1024 × 768 | The picked tools, menu, Turmoil and Back sequence passed with 23 visible figures. This count does not prove clearance from printed names. Repeat at this size after the placement change. | `hud-map-small/check.log` and `hud-map-small/hud-map-review-1024x768-turmoil.png` |

## Validation 103 · Opening year alerts and Prestige

Revision `3ee8f197` · Earth 1836 USA, seed 1 · 3840 × 2160. Evidence under `%TEMP%/01a295d8-527e-72c2-bcce-ed2e36451147/validation103/hud-year-review/` with week and score checks in `check.log`.

| Screen and control | Verified behavior and open issues | Evidence |
|---|---|---|
| Week 5 shortage forecast | Synthetic hover showed the shortage forecast hint. The alert opened Current Situation with three coming shortages. Back returned to the desk. The popup covered lower-row figures. Move it below both rows and recheck clearance. | `hud-alert-hint.png`, `hud-alert-situation.png`, `hud-alert-return.png` |
| Week 52 scored Prestige | Four alerts fit in the strip. The Prestige hint showed 36 and world rank 9. The picked Prestige target opened Verdict and Back returned to the desk. | `hud-year-scored.png`, `hud-year-prestige-hint.png`, `hud-year-verdict.png`, `hud-year-return.png` |

## Validation 108 · Alert and map clearance

Revision `37520137` · Earth 1836 USA, seed 1. Logs and PNGs under `%TEMP%/01a295d8-527e-72c2-bcce-ed2e36451147/validation108/`.

| Screen and control | Verified behavior and limits | Evidence |
|---|---|---|
| Week 5 shortage alert at 3840 × 2160 | With temporary save slots and `LEDGER_HUD_FIRST_ALERT_ONLY=1`, the picked alert opened Current Situation below both rows. Back returned to the desk. | `hud-year-review/hud-alert-situation.png` and `hud-alert-return.png` |
| Turmoil figures | Assisted hover at 3840 × 2160 showed 0.6% above Pennsylvania, clear of its name. The 1024 × 768 tools, menu and Back sequence passed with 23 visible figures. The count alone does not establish clearance for every name. | `hud-map-details/hud-map-details-hover.png` and `hud-map-small/check.log` |

## Validation 111 · National figures and controls

Revision `da54e825` · Earth 1836 USA, seed 1 · 3840 × 2160. Both reviews passed under `%TEMP%/01a295d8-527e-72c2-bcce-ed2e36451147/validation111/`.

| Screen and control | Verified behavior and limits | Evidence |
|---|---|---|
| Authority, Bureaucracy and Living | Picked targets opened the matching reports. Authority +600 matched 600 free. Bureaucracy −1.1k matched 168.5 produced less 1,289.8 used (−1,121.3). Living 17.3 matched Population. Back returned to the desk from each. | `hud-review/hud-authority.png`, `hud-bureaucracy.png`, `hud-living.png` and corresponding return captures |
| Hints and clock | Hint display and dismissal, speed changes, resume and pause passed with unchanged orders. No opening alert was available. The credit inset still looks cramped. | `hud-controls-review/check.log` and `hud-review/main.png` |

**Remaining national capacity gaps**

- Influence has no published national capacity. Authority measures a different resource.
- Supply Ships have no published national capacity or army and fleet allocations. Earlier captures use the label Convoys and the `convoys` capture ID remains unchanged. Local shipping figures cannot supply this value.

No visual parity signoff.

## Validation 115 · Bank rate inset

Revision `8d1213cb` · The paused USA HUD review passed at 3840 × 2160. The 5.0% bank rate now clears the rim, resolving the inset concern from validation 111. See `%TEMP%/01a295d8-527e-72c2-bcce-ed2e36451147/validation115/hud-review/` for `main.png` and `check.log`. No visual parity signoff.

## Validation 120 · Hover coverage

Revision `f96073d6` · Paused USA at 3840 × 2160, `hud-controls-review` with `LEDGER_UI_HUD_HOVERS=1`. All 70 synthetic hover points passed, but the Authority hint obscured the second row and the day hint covered playback controls.

## Validation 124 · Hover clearance

Revision `2e16a67a` · The same 70 points passed with new placement assertions. The Authority hint now clears both rows and the day hint clears playback. Compare `hud-hover-authority.png` and `hud-hover-date.png` alongside `check.log` in `%TEMP%/01a295d8-527e-72c2-bcce-ed2e36451147/validation120/hud-controls-review/` and the corresponding `validation124/hud-controls-review/` folder.

Each run saved 15 hover captures. All five speed sectors were probed, with one speed capture. Radicals and Loyalists share a hint. The month and playback status labels have no hints. The alert tray was empty, and Influence and Convoys have no controls. No visual parity signoff.

## Validations 130 and 133 · Lower-left map trim

The original `NavigatorCorner` in `Unity/Assets/Interface/CampaignFrame.cs` draws the compass and rail extension procedurally. Integrated at `03be7308`, with no standalone artwork. Compare `main.png` and `check.log` under `%TEMP%/01a295d8-527e-72c2-bcce-ed2e36451147/` in the folders below.

| Validation | Result | Evidence folders |
|---|---|---|
| 130 · `5cf176cf` | Rejected the bronze wedge extending from the compass up the rail. | `validation130/hud-map-review/`, `validation130/hud-map-small/` |
| 133 · `8abf3739` | The wedge was gone and Map tools cleared the compass at both sizes. The paused USA tools, menu, Turmoil and Back checks passed with 28 visible figures at 3840 × 2160 and 23 at 1024 × 768. | `validation133/hud-map-review/`, `validation133/hud-map-small/` |

The reference `Victoria-3/24-usa-paused.jpg` shows North Carolina hovered, with different map treatment and outliner contents. No visual parity signoff. The national Influence and convoy capacity gaps remain separate from trim verification.

## Validation 142 · Bottom lens hints

Revision `70d71b50` · Paused USA with `LEDGER_UI_LENS_HOVERS=1`. At each resolution, 12 synthetic hits tested the center and inset rim of all six lenses. Hint titles, dock clearance and dismissal passed. Day and orders stayed unchanged. Each run saved six lens captures. Visual review confirmed National paths cleared the dock at both sizes. Only Map was clicked. The tools, menu, Turmoil and Back sequence passed with 28 figures at 3840 × 2160 and 23 at 1024 × 768.

See `%TEMP%/01a295d8-527e-72c2-bcce-ed2e36451147/validation142/` under `hud-map-review/` and `hud-map-small/` for `check.log` and `hud-map-review-*-lens-national-paths.png`. Other lens destinations and visual parity remain open.

## Validation 152 · Unavailable capacities and lens destinations

Private revision `ef4a7fc1` · Paused USA. Evidence under `%TEMP%/01a295d8-527e-72c2-bcce-ed2e36451147/validation152/` with `check.log` in each route folder.

| Screen and control | Verified behavior and limits | Evidence |
|---|---|---|
| Influence and Convoys | Supersedes the missing controls in validation 124. With `LEDGER_UI_HUD_HOVERS=1`, 76 synthetic hover points passed at each size. The disabled dove and ship showed explanatory hints without figures. Picked synthetic clicks left navigation, focus, orders and time unchanged. | `hud-controls-review/` at 3840 × 2160 and `hud-controls-small/` at 1024 × 768, both with `hud-hover-influence.png` and `hud-hover-convoys.png` |
| Bottom lenses | Extends validation 142. With `LEDGER_UI_LENS_LINKS=1`, picked clicks opened Map, National paths, Construction, Politics, Diplomacy and Trade at 3840 × 2160. Picked Back returned from each without changing day or orders. Wide Laws and planner layouts may omit the dock. | `hud-map-review/hud-map-review-3840x2160-link-*.png` |

The packaged icons matched `art/uiicons/ui-rail-diplomacy-96.webp` and `art/uiic/ui-ic-ship-64.webp` byte for byte. No artwork changed. National diplomatic Influence and a national convoy pool remain separate missing mechanics. No visual parity signoff.

## Validations 158–160 · Desk hover and national rows

USA evidence under `%TEMP%/01a295d8-527e-72c2-bcce-ed2e36451147/`. Each route folder includes `check.log`.

| Validation | Verified behavior and limits | Evidence |
|---|---|---|
| 158 | With `LEDGER_UI_DESK_HOVER=1`, the North Carolina strip showed the flag, state and country at 3840 × 2160 and 1024 × 768. Hit testing reached the map through the strip, which disappeared on pointer leave. Map controls passed with 28 and 23 Turmoil figures respectively. The 4K overlay regression passed. Only the hover subject overlaps `Victoria-3/24-usa-paused.jpg`. The camera and map differ, and Ledger omits unsupported incorporation status. | `validation158/hud-map-review/` and `validation158/hud-map-small/` contain `hud-map-review-*-desk-NC.png`. See also `validation158/hud-map-details/hud-map-details-hover.png`. |
| 159 · `03906428` | At 4K, every live publication from week 0 through the week 5 cap recorded maximum movement 0.000 across 86 fixed boxes including 25 labels and 20 icons. No annual rerun. Both sizes also recorded 0.000 at opening, with cloned wide amounts, growth, rank, strain and debt, with positive weekly balance, and after restoration. The cloned cases test layout only. | `validation159/hud-year-review/check.log` for live weeks. `validation159/hud-controls-review/` and `validation159/hud-controls-small/` contain `hud-geometry-opening.png` and `hud-geometry-fixture.png`. |
| 160 | All 77 synthetic HUD hover points passed at 4K. The alert tray was empty. This run does not establish small-screen coverage or parity. | `validation160/hud-controls-review/check.log` and `hud-hover-*.png` |

## Validations 116–133 and 136–137 · Coordinator checks

Evidence folders below are relative to `%TEMP%/01a295d8-527e-72c2-bcce-ed2e36451147/`. Each pass has a `check.log` in the named folder or its individual route folders. PNG headers confirmed 3840 × 2160 except for the small map runs at 1024 × 768. Desktop reference capture remains paused. Matching references and visual parity remain unresolved. These observations do not confer signoff.

The existing hover entries for 120 and 124 document the 70-point recheck. The lower-left map trim entry preserves the rejected bronze wedge from 130 and its correction in 133 at both resolutions.

### Population and Census

- **116 · `3d22885d`** · In `validation116/population-strength-review/`, the opening USA report supplied Political Strength. The keyboard legend opened Workforce for Cottagers and Back restored the expanded chart. Ten swatches retained their colors and eleven small positive shares showed `<0.1%`. In `validation116/13-population-strength-week13-review/`, the imported report lacked strength and displayed the unavailable message. Five swatches and three small positive shares passed. Both checks included the States chart and ended with zero orders.
- **128 · `28ea72a3`** · `validation128/census-columns-review/` and `validation128/13-census-columns-review/` each compared 742 state–profession rows with the report and checked both sort directions for Radicals, Loyalists, living standards and Political Strength. The first three had 742 readings in both runs. Strength had 742 readings at opening and none after import. Missing cells showed a dash, distinct from measured zero. The opening Pennsylvania Laborers filter survived trips to Workforce and State and back. Both runs preserved time, inbox, orders and slots.
- **137 · `cbdc00c7`** · Both `validation137/census-summary-review/` and `validation137/13-census-summary-review/` restored 742 rows after filtering. Pennsylvania narrowed each view to 14 rows. At opening the strength summary changed from 86.1k to 7.7k for Pennsylvania and 6.2k for one matching row. The imported day-91 strength summary stayed unavailable. Both runs preserved time, inbox, orders and slots.

### Markets, Trade and Emigration

- **118** · `validation118/trade-fresh/` passed on day zero with order version zero. In `validation118/trade-populated/`, the day-364 Sugar tariff check recorded exactly one pending order through Back and report refresh. It did not establish a settlement result.
- **119 and 121** · Four cold checks in `validation119/cold1/` through `cold4/` stopped at the hidden National market selector. The follow-up expanded Goods filters before selecting the scope. Change `0b6d464b` drew Emigration counts and Market price direction independently of missing font triangles. Both cold runs in `validation121/cold1/` and `cold2/` completed the inland and coastal Hamilton links and returns, then National, Pennsylvania and reset price views with the source bytes and campaign unchanged. The arrow correction covers these views. Earlier prewarming alone had failed intermittently in 102 and 105.
- **123** · Market rows, Goods, Trade and Freight passed in `validation123/market-scope-review/` and `validation123/market-scope-settled-review/`. Clock, inbox, orders and slots stayed unchanged on days zero and 91.

### Registry, Site and State

- **117 and 126** · The initial staffing hover, comparison, pin, unpin and close passed in `validation117/site-label-review/`. The consolidated `a60074c6` replay in `validation126/` completed nine opening routes and four imported day-91 routes, with 66 captures and no change to time, inbox, orders or slots. Registry covered 258 sites and 400 levels across 20 building types, folded filters, individual rows, expansion and return. Site checks repeated the staffing actions and verified nine ordered Construction method lines with Construction points, Fabric and Timber icons and hint dismissal. State checks included blocked construction, forecast navigation, Local Prices, Overview, Population and three occupation portraits. The portrait check saw one GDP reading. It did not establish a GDP time series.
- **129 and 132** · `validation129/state-worker-review/` and `validation132/state-worker-review/` each checked 15 reported cards and two explicitly synthetic thresholds with no change to orders or version. In 132 the signed figures `+(<£0.0001)` and `−(<£0.0001)` retained the corresponding £0.00001 magnitude and sign in the hints. On the reported cards, Furniture showed +£0.0222 with +£0.022174 in the hint and Construction showed −£0.0011 with −£0.001057. Both hints began at 488.8, clear of the panel edge at 464.1. The live captures are separate from `synthetic-state-worker-thresholds.png`.
- **136 · `24a47ef8`** · In three separate fresh USA sessions, the Site controls displayed a submission acknowledgement and left exactly one order pending on day zero. `validation136/guarantee/` requested a 5% return guarantee on the Grain farm `usa:farm`. `validation136/offer/` offered the same site for privatisation with zero state-owned levels, a standing instruction only. `validation136/paid/` requested paid nationalisation of one level at `usa_8:farm`. No settlement or save followed. No bank holding, active guarantee, voluntary listing or unpaid option appeared among 311 sites. Bank purchase and its outcome, stopping a guarantee, withdrawal from sale and uncompensated nationalisation remain unverified. The acknowledgement appears after submission. There is no separate confirmation dialog for these three commands.

### Law negotiation

- **122, 125 and 127** · The first attempt stopped with a null reference after the week-one offer. Pass 125 remounted the offers and completed the negotiation. In `validation127/check.log` the real USA Traditionalism run issued one enactment and one concession over two weeks without saving. The receipt remained attached to the active panel before and after capture, including reopening at order and visit version 2. The week-two settled view is separate from the pending receipt.
- **131** · `validation131/check.log` found no eligible cabinet with two opposing groups and issued no orders. The single-opponent run cannot verify that a pending concession disables alternatives across multiple opponents. That check remains open.

## Verified controls

20 Dec 2026 · Unity Windows IL2CPP · Earth 1836, USA · 3840 × 2160 · integrated at `b558b94b`, retested at `72fc6a8a`. The two revisions have identical Unity code.

| Screen and control | Verified behavior | Evidence |
|---|---|---|
| Construction · Cancel project | One click removed the active row without confirmation or report reload. Settlement accepted the cancellation and the selected site was gone. | Paused player and four-week campaign |
| Construction · Cancel order | Canceling the middle of three waiting orders and then the first left the correct three-level order after settlement. Neither click requested a report. | Four-week campaign |
| Construction · Reopen National Queue | Two consecutive removals from twelve waiting rows left ten on reopening. The estimate showed Pending settlement. | Paused player, synthetic report rows |
| Construction · Clear queue | One click submitted the ten remaining orders from last to first. The list and count went to zero. | Paused player, dispatch only |
| Construction · Page size | Only ten project rows mounted with one active and twelve waiting. Page navigation was not exercised. | Paused player |
| Construction · Move active government projects | Up and Down crossed the page boundary both ways. Ctrl moved the project first and last with progress intact. The outward arrow was disabled at each end. | `23365ff3` + queue patch, `construction-active`, paused 4K player, 12 synthetic sites. Paused Earth 1836 USA opening at `a2b51bd8` reconfirmed active moves and Ctrl shortcuts across two pages. Weekly settlement and matching Victoria 3 queue comparison unverified. |
| Saves · Save here and Replace save | A new slot appeared and replacement completed on one click. | Isolated slots |
| Saves · Load | One click read the save and returned its campaign and map to the load callback. Full campaign restoration was outside this check. | Isolated slots |
| Saves · Delete | One click removed the save. The isolated store was empty afterward. | Isolated slots |

The repeatable layout checks are `construction-cancel` and `saves-actions` in `Unity/Assets/Interface/Navigation.cs`. The four-week campaign used a temporary diagnostic build. The paused checks alone do not prove settlement.

### Paused order checks

20 Dec 2026 · Windows IL2CPP candidate based on `7b649559` · Earth 1836 USA · 3840 × 2160 · week zero, day zero. Each action issued one order and kept the active panel mounted. All six passed navigation submit. Five also passed pointer input. The outliner is hidden on Research, so only navigation submit exercised that combination.

| Screen and control | Verified behavior | Capture |
|---|---|---|
| Construction · Auto-pause | Disabled after the order and on reopening. A second submit issued nothing. | `refresh-construction` |
| Diplomacy · Improve relations with Mexico | Stayed disabled through a second submit and reopening with a receipt. | `refresh-diplomacy` |
| Research · Auto research | Opening Research queue exposed the control. Its label changed and the outliner stayed mounted. | `refresh-research` |
| Buildings · Nationwide grain farm subsidy | The action changed to its inverse. The outliner stayed mounted. | `refresh-buildings` |
| Outliner · Pause government construction | The outliner updated without reloading Research. | `refresh-outline` |
| Construction planner · + | Submitted a farm order and refreshed the construction outliner. | `refresh-planner` |

### Order settlement, warnings and recovery

20 Dec 2026 · Windows IL2CPP candidate built on `9c8a1f86`, Earth 1836 USA, 3840 × 2160. Use isolated slots for all save checks.

| Scenario | Observed outcome | Remaining check |
|---|---|---|
| All six paused actions followed by `order-settlement` with explicit settlement enabled | All six accepted after one week. An invalid licence was declined. The pending list emptied and Auto-pause unlocked. | See the Debug mode checks below. |
| `urgent-warning` with detached samples | Routine and foreign news stayed quiet. A later routine message did not hide an urgent warning. Hover held it past eight seconds, leaving resumed expiry, right-click dismissed it and left-click opened credit without an order. | Natural alerts, matching reference state and research discovery. |
| Aurelith Yorsevholm · opening day | 191 pointer and navigation checks passed on `9c8a1f86` and again with Debug mode off. | Repeat affected cases after shared changes. |

### Title and campaign recovery

Windows IL2CPP candidate `ee9a95ae` · Earth 1836 USA · paused at 3840 × 2160 · isolated saves. Raymond disabled the title tutorial.

- Title · Saves opened with Export current available. Reversing the slot sort put autosaves first. Escape returned to the title.
- Manual save · All 20 manual destinations appeared in order. Save here wrote Slot 1 and Replace save rewrote it. Back preserved the map and paused clock.
- Transfers · Storage rejected malformed JSON and export from an empty slot. Slot 1 remained intact. Its export matched the campaign and imported successfully. Native file pickers and failed destination writes remain untested.
- Capacity · Saving the imported campaign into slots 2–20 filled all 20 slots. Storage rejected slot 21 and replaced slot 20 without changing other timestamps. Cleanup left only Slot 1.
- Load · Slot 1 restored the paused USA map, date and treasury. Autosave started off, stayed on after opting in and reopening Saves, then reset to off on load.

### Settings and construction priority

20 Dec 2026 · Windows IL2CPP on `7406b63a` with the Debug mode changes, Earth 1836 USA at 3840 × 2160. The subsequent worker count update did not change the interface.

- Settings · Debug mode started off. After the six orders settled, pointer clicks switched technical results on and off. No raw receipt was visible in the normal map capture or the Construction report. The rejected licence had a plain-language explanation in Alerts. Layout checks deliberately skip saving preferences. Verify persistence across ordinary launches separately.
- Construction · `construction-move` used twelve synthetic waiting orders. Pointer clicks moved orders down and up across pages and then first and last. Page navigation stopped at the last page. Queue order, cancellation, reopening and clearing checks passed without advancing time. At `a2b51bd8` the paused Earth 1836 USA opening log confirmed four moves across two pages without panel reload and immediate active, waiting and bulk cancellations with reopening. Settlement of the rearranged queue remains open.

**State Buildings, 20 Dec 2026** (`7a58b664`, Windows IL2CPP, 3840 × 2160). All three paused checks passed in Kandahar, Afghanistan on Earth. `state-buildings` showed 60 types on 60 cards by sector. In `state-blocked`, hovering over the gray disabled Build button showed “Food industry has no construction unlock.” In `state-order`, the planner selected Tenements in Kandahar and submitted the correct five-level order without layout errors after the forecast fix. Settlement and a matching Victoria 3 capture of the same state were not verified.

### Paused orders and navigation

20 Dec 2026 · Windows IL2CPP · Earth 1836 USA · 3840 × 2160 · base `23365ff3` with the dock fix. While paused, clicking Construction on the bottom dock opened the building picker and tray. Sidebar Buildings opened the directory, where + Build returned to the picker. Captures `dock-construction`, `open-buildings` and `directory-build`. The picker still includes a left panel alongside the tray, unlike the reference dock view.

Windows IL2CPP candidate `06d11106` · Earth 1836 USA · 3840 × 2160. Buttons used pointer clicks except in `industry-orders`, which used submit events. Checks set field values directly. These checks cover navigation, queued orders and feedback while paused. They do not establish settlement.

| Check | Observed outcome |
|---|---|
| `title-actions` | The tutorial section was absent. Back to the game restored the same paused map. Settings opened and closed. New game reached Start in 1836. |
| `economic-orders` · Budget and credit | Pause All and Resume All changed pending controls. A tax preset showed the pending rate. Issuing £1,234 of 20-year bonds and requesting £321 repayment at month end preserved the inputs. |
| `economic-orders` · Trade | The grain import tariff appeared in Trade after submission from Market Orders. Revising it updated the selected rate. The grain embargo persisted while placing a route order. An invalid duration was refused and a two-week route closure queued. |
| `industry-orders` · Returns and research | Returns filters and sorting worked. Research queue add, promotion and removal reopened a slot. Automatic methods and the queue survived a fresh report. No licence seller was available. |
| `industry-orders` · Sites | The US farm queued privatisation, paid nationalisation and a method switch after comparison. The government offices check covered a downsize order and disabled eligibility. |
| `check-government` · Verdict and National path | Path choices were locked with Set A as the default. Standings, Risks and Scores displayed their opening reports. |
| `check-government` · Domestic policy | Enact queued the selected law step. Coalition changes enabled reform, Reset cleared the draft and resubmission queued the selected coalition. Investment buttons respected limits and one institution change queued the selected level. |
| `check-government` · Mexico | Available actions and disabled explanations matched the report. The Mexico embargo stayed queued and disabled after reopening diplomacy. |
| `map-modes` | All 27 modes passed legend, label, count and cleanup checks. Relations opened foreign diplomacy and the home overview and returned to the map. Prices supported changing goods and comparison, opening a state and going Back. Switching modes and returning to the desk cleared the overlay. |

#### Paused report navigation and freshness

21 Dec 2026 · Windows IL2CPP Release `5ec05fd7` · Earth 1836 USA · 3840 × 2160 · paused on day zero.

- `navigation-response` used Unity pointer events. Market, Budget and Buildings named the requested destination while opening. The latest request won when clicks overlapped. Back and Close kept the map and camera position.
- `budget-freshness` used navigation submit events. Nine comparisons matched fresh Budget reports. Overview omitted only investment returns and Capital included the full forecast. Pause All and Resume All updated pending orders correctly. After opening a site, going Back and reopening Buildings, the shared directory remained unchanged and matched a fresh report.

**Destination frame timings in milliseconds.** Five fresh launches per build in paired order AB, BA, AB, BA, AB. A used the earlier test baseline `0fd6a423` with only the `Navigation.cs` measurement probe from `4009e78c` (parent of `ef5a3f59`) and the same staged diagnostic read timers as B. The stock baseline lacks this test route. B was `5ec05fd7`. Both Windows IL2CPP Release players logged diagnostic reads and frames at 3840 × 2160, paused Earth 1836 USA day zero, seed 1, default network off. Each interval runs from synthetic pointer start to the end of the Unity frame showing the destination. Use `firstFrameMs` when `firstPanel` equals `panel`, otherwise `settledFrameMs`.

Run `Ledger.exe -ledgerLayoutCheck -screen-fullscreen 0 -screen-width 3840 -screen-height 2160 -popupwindow -logFile Player.log` with `LEDGER_UI_` settings `DIRECT=1`, `EARTH_REPORTS=1`, `STATIC=1`, `NATION=usa`, `ROUTE=navigation-response`, `CAPTURE=navigation-response.png` and `RESPONSE_BASELINE=1` only for A.

| Action | A samples | A median | B samples | B median |
|---|---|---:|---|---:|
| first-Budget | 704.271, 641.241, 620.862, 654.623, 591.894 | 641.241 | 67.309, 58.493, 58.881, 57.854, 58.168 | 58.493 |
| repeat-Budget | 671.242, 732.890, 746.908, 773.332, 489.548 | 732.890 | 10.997, 11.366, 11.000, 12.155, 10.866 | 11.000 |
| first-Market | 172.826, 58.700, 57.593, 62.343, 78.081 | 62.343 | 98.486, 56.653, 68.059, 57.181, 70.117 | 68.059 |
| repeat-Market | 30.638, 30.745, 30.413, 30.860, 30.024 | 30.638 | 30.733, 70.811, 32.885, 110.730, 31.181 | 32.885 |
| first-Buildings | 655.202, 179.384, 194.906, 182.855, 239.448 | 194.906 | 584.605, 253.546, 188.622, 199.904, 200.577 | 200.577 |
| repeat-Buildings | 253.381, 96.970, 102.842, 105.389, 97.226 | 102.842 | 22.953, 23.191, 22.403, 22.752, 23.887 | 22.953 |
| Back during Budget | 524.935, 530.241, 751.849, 574.846, 529.140 | 530.241 | 5.989, 6.554, 15.689, 7.263, 11.178 | 7.263 |
| Close during Buildings | 82.146, 86.744, 86.810, 86.618, 78.151 | 86.618 | 3.331, 3.419, 5.060, 3.355, 4.808 | 3.419 |
| Budget-Market-Buildings | 596.620, 777.997, 706.445, 686.753, 937.882 | 706.445 | 25.181, 25.984, 54.986, 27.511, 54.154 | 27.511 |

- First Buildings still took 201 ms at the candidate median and up to 585 ms. Neither first Buildings nor first or repeat Market showed a clear gain. Repeat Market reached 111 ms in one candidate launch.
- These checks cover paused play only. Weekly settlement, physical input devices and end-to-end Windows input latency remain unverified.

### UI response checks · 21 December 2026

[Functional evidence](../../runs/UI-latency/README.md#master-functional-comparison) · Windows IL2CPP Master, paused Earth USA, 3840 × 2160. Base 8ed878e6 and candidate 47a4b9f4 completed the same 68 navigation actions, including repeated visits and returns. Their final PNGs matched byte for byte. Intermediate reference comparisons remain open. Competing workloads rule out speed claims for this functional run. The [four preliminary timing pairs](../../runs/UI-latency/README.md#preliminary-master-navigation-measurements) came from separate launches and excluded the interrupted fifth pair. The later [Workforce reader check](../../runs/UI-latency/README.md#workforce-follow-up) passed with simulated data and rendering. It did not measure player latency. The linked report records separate image, storage and interaction checks and six suite failures.

[U8 live response and image checks](../../runs/UI-latency/README.md#u8-live-hud-response-and-captures) · Budget was slower than Market in both live HUD samples. Settlement delay remains open. The three Capital images matched exactly. Of 34 first and repeat rail pairs, 33 matched exactly. The Laws pair differed by one red level at two pixels. Physical keyboard checks and matched reference review remain open.

[Budget functional checks](../../runs/UI-latency/README.md#budget-candidate-functional-checks) · 020055c9 passed nine freshness comparisons, 15 navigation actions and the live drag, clock, treasury and Market checks. The same six suite failures remained. D3D12 reported an info queue warning and possible mid-frame upload flushes. Their latency impact remains open.

[Treasury control visibility](../../runs/UI-latency/README.md#treasury-control-visibility) · In the private 4K Mono check, the restored button went from fully clipped to partially visible and then fully visible on `76c4f68e`. All six viewport and center checks passed. The changed and restored pending states were visible. Deliberate scrolling to 2020 persisted from week 2 to 3. All 40 states had log and capture evidence after an Extras retry. This check excludes later HUD changes on master. Artwork was unchanged. Approval and matched visual review remain open.

### Population and news

`people-actions` passed on `41d6e254` · Earth 1836 USA · paused at 3840 × 2160. Lower Strata used keyboard submission. The remaining controls used pointer clicks.

- Population · Opening a profession led to Workforce. Next state and Previous state changed the wage location. Peasant pool and Professions opened. Selecting a state opened its details and Workforce returned to the report.
- Events · Back returned from the empty list to the desk. Decisions with active events remain untested.
- Log and Gazette · Notes, Yours only and Everything changed the Log filters. Gazette switched to Causes and back to News.

### Combined paused checks

Private `a2b51bd8` · Windows Mono · Earth 1836 USA · opening paused at 3840 × 2160. Pointer checks and direct field changes establish immediate responses only. No weekly settlement was checked.

- Buildings · The Search placeholder is legible again. Filter folding, search and clearing worked. Domestic selected the expected sites in Registry. Returning to Everywhere preserved the planner location. The corrected Building Type selector reached the button and reversed order. Pin and unpin, location selection, blocked sale explanation, eligible sale acknowledgement and nationwide subsidy on/off checks passed before the original Build check stopped. State Buildings showed 60 cards for 60 types and explained the unavailable Food industry unlock on hover.
- Registry · Grain search, no matches, land sector, reserve filters, folded reset, grouped and individual views and Grain detail expansion restored the initial 258 sites and 400 levels across 20 types without orders.
- Markets and Trade · Three staples filtered and all categories returned. Price sorting cycled across 20 goods, all with the same ratio. Five tariff headings fit, sort cycles reset and Good reversed across 64 rows.
- Population and Workforce · Census and Charts reopened. Food selectors changed and returned. A profession legend opened Workforce. The wage state survived a tab change. Next and Previous restored the original choice. The selector covered 53 locations and restored Maryland and the District.
- Construction · With three synthetic active projects and one waiting order, the priority limits matched row positions. The middle project’s cost and payer details opened and closed without an order. Queue movement and cancellation results are recorded above.

### Paused follow-up

Private Windows Mono build `979f4804` · Earth 1836 USA · opening paused. The later ancestry merges `cdc3e043` and `fbae0d97` have the identical Git tree. The following results apply to that tested content only.

- Buildings · At `a2b51bd8` the check expected a one-level receipt even after the planner had already queued a level. In `validation3/buildings` the planner submitted a build first. The directory then submitted one additional level and showed the correct cumulative nationwide total without advancing the clock.
- Politics · The earlier sidebar visibility check stopped before the first click. In `validation3/politics`, Politics opened from the sidebar. Interest Groups, movements, Government, Laws and Institutions opened. Five institutions were locked and Review law opened Policing, then All laws restored the grid. All four Budget tabs opened, 15 tax presets and Resume All were disabled, and Research switched density and returned to its original height without changing orders.
- Construction · In `validation3/queue` the synthetic three-project queue and one waiting order passed priority boundary checks. The middle bill opened, closed and reopened with £55 remaining and government payment visible beside the tooltip. The empty headline used live totals while the rows were synthetic. This does not verify a populated live queue.
- Registry · In `validation5/registry` Empty, Partial and Full reserves returned 53, 74 and 131 sites. The folded summary showed one active filter, 74 sites and 90 levels. Reset restored 258 sites and 400 levels. Grain expansion and collapse, individual sites and grouped views passed without orders.

### Combined review after Buildings integration

Stable `0fd6a423` integrated Buildings and shared artwork. All 875 catalogue IDs have local masters and each source file matches its recorded SHA-256. Private `60c391a8` used the same artwork and Buildings directory, with further screen changes and review controls. Its results below apply to the tested revision. All seven `validation6` groups completed. The 53 opening captures and ten week 13 captures measured 3840 × 2160.

- Buildings and Registry · Paused USA filters covered 258 sites across 53 states. Directory actions passed. Registry restored the original grouped list after search, reserve filtering, folded reset, individual sites and Grain expansion with no orders.
- Census · Search, reset and retention passed. The Pennsylvania occupation link opened bookkeepers. Workforce restored Maryland and the District after checking 53 locations. The following review covers the search and portrait corrections.
- Politics · Overview and Government showed results for all five legitimacy bands. The government breakdown opened and closed. Partial law search found Wealth Voting. Clearing an empty result restored 21 laws. Law detail and return preserved search and sort. The Society search cleared back to 45 technologies. The Budget and Institutions checks passed again.
- Construction · Paused synthetic priority limits, project details, movement across pages, Ctrl shortcuts, cancellations and reopening passed. The planner submitted a state build. This covers only those controls and the captured picker states. Neither live queue settlement nor an Ohio coal build was verified.
- Markets · In the paused week 13 save, 26 goods with 15 distinct price ratios sorted both ways and reset. Unfilled showed 22 verified rows. Grain was selected in the national market output view.
- Trade · The same save showed two populated goods charts. A live route expanded to show requested and shipped quantities and per-unit charges, then collapsed. The ten `settled-review` views left time, inbox and orders unchanged. These checks do not establish first-week behavior or subsequent delivery.

### Search, local cards and populated markets

Private `786e941568ab6a74cc0e1eb030b583e50040de47` · Earth 1836 USA · `validation7`. All 29 opening images and five paused week 13 images in `settled-review/run-49d73e73f8df4157b7c62383605b5828` measured 3840 × 2160. These observations apply to the reviewed states only.

- Census and Politics · Search text was readable in Census and Laws. Expanded Pennsylvania displayed portraits for all 14 occupations, including Clergymen and Officers. Census search, reset, retention and the bookkeepers link passed again. Clearing the Society search restored 45 cards.
- Registry · The stale hint cleared. Partial reserves showed 74 sites and 90 levels. Folded reset restored 258 sites and 400 levels. Grouping, site view, Grain expansion and collapse passed without orders. Local captures include folding and reopening Urban, opening a site from a card and returning.
- Buildings and Construction · Directory filters and actions passed across the paused USA check. Project detail and priority checks passed in the synthetic queue. Visual issues remain below. These results do not establish settlement.
- Markets and Trade · The week 13 replay sorted 26 goods with 15 distinct price ratios both ways and reset the list. It verified 22 Unfilled rows, two populated goods charts and expansion and collapse of a live route. All five views left time, orders and inbox unchanged.

### Expanded screen and action review

Private `2eb1fe582ed1c95dbbc754d3b816d452d56bc621` · Earth USA · `validation8`. The 11 assignment files listed 173 pairs, or 163 distinct screen and state combinations after trimming and ignoring case. The inventory now includes the front end, map and HUD, events and alerts, diplomacy, freight, shipping and site details. All 252 opening PNGs and 39 week 13 PNGs in `settled-review/run-f7ceaaddd8c84dde8ba3eec5ac11c3d0` measured 3840 × 2160. Image counts do not establish inventory coverage or matched Victoria 3 parity.

- Map and diplomacy · All 27 map legends, state counts, overlay cleanup, comparison, Back and political reset passed. HUD actions preserved speed, clock and orders. Diplomacy covered 129 nations without orders or time changes.
- Buildings and Construction · Directory filters covered 258 sites across 53 states. Registry and state checks passed without orders. Four queue moves crossed two pages. Repeating the queue setup in the combined run failed the ten-row expectation. Separate runs passed active, waiting and bulk cancellation with reopening, planner refresh after submitting a state build and pointer navigation to the state forecast. No settlement was established.
- Population and national management · Census search, reset, retention and the Pennsylvania bookkeepers link passed. Workforce comparison, return, Food Security reset and allegiance tabs passed. The national orders check ended with ten pending orders. Licence purchase lacked a seller. Coalition confirmation and settlement remain unverified.
- Markets and Trade · Grain covered four tabs and 53 local prices. Trade covered six tabs, filtering from 64 goods to six and resetting, and five tariff sort cycles. The paused command check queued four changes covering tariff, revision, embargo and a two-week closure. Zero weeks was rejected.
- Week 13 · The paused replay repeated two-way price sorting and reset for 26 goods with 15 ratios, verified 22 Unfilled rows, displayed two populated trade charts and expanded and collapsed a live route. The settled Population check passed. The log records 28 paused captures with unchanged inbox, orders and time, including diplomacy, freight and overseas views.

### Expanded follow-up and paused orders

Private `a70196f29e3c965fced24fb7e0da0dc3d358813c` · Earth USA · `validation9`. Of 48 groups, 47 passed. Registry stopped during the Grain filter check. All 274 opening PNGs and 46 week 13 PNGs in `settled-review/run-e0fe670cd7e84a1cb30099dd565094c1` measured 3840 × 2160. The coordinator separately confirmed the stable navigation retest at `a0e1da1e`. These checks do not establish full visual parity.

- Construction and sites · Cancellation and reopening passed. The planner order appeared pending after reopening the National Queue. Site detail now reached the project view using a synthetic 45% project. A real populated project and settlement remain unverified.
- Paused commands · Separate opening sessions left ten national orders pending and queued four trade commands covering a Grain import tariff, revision, embargo and two-week closure. Zero weeks was rejected. No licence seller was available. Coalition confirmation and settlement were outside the checks.
- Week 13 · All 30 logged paused captures preserved inbox, orders and time. Markets sorted 26 goods across 15 price ratios and verified 22 Unfilled rows. Trade showed two populated charts and expanded and collapsed a live route. Population and Food Security navigation passed. Politics covered election, government and sorting three movements by support. Cottager purchase detail and available or disabled relief actions lacked examples.

### Registry, map and navigation follow-up

Private `b48802d7f64981e76a6b8d9e0355a3bd4345542e` · Earth USA · `validation10`. 52 of 56 groups passed. All 402 PNGs in the run, including 37 map checks, and the 48 additional week 13 PNGs in `settled-review/run-29e91eabf29d413481f09753fc86f183` measured 3840 × 2160. These counts do not establish full visual or functional parity.

- Registry · The earlier check assumed Grain had consumers. The opening data showed 40 producers and no consumers. Timber covered both roles with 42 input-only sites and 25 producers. Sorting, paging, reserve filters, hint dismissal on folding, reset to 258 sites and 400 levels, individual rows and Grain expansion and collapse passed without orders.
- Construction · The picker queued one level normally, five with Shift and ten with Control. Alt placed each quantity first. These paused results cover the picker only. Site hover, method disclosure, pinned forecast and reset, wage sorting and return passed.
- Map and Census · All 27 map legends, state counts, price comparisons, Back and overlay cleanup passed. Census overview, charts, search, filters, sorting, local wages and return passed.
- Week 13 · All 31 logged paused captures preserved inbox, orders and time. Checks covered 26 goods, 22 Unfilled rows, two populated trade charts, route expansion and collapse, Food Security scopes and sorting three political movements. Cottager purchases remained unavailable. State triage used the first state because no own-state example was available.

### Frame, recovery, Capital and state totals

Private `34d0269e6e6347a8963098f9c4f0386369625977` · Earth USA · `validation11`. All 28 groups passed. All 276 PNGs in the run and 49 additional week 13 PNGs in `settled-review/run-70a0ba6b10454b3a8c84a17e8d4a775d` measured 3840 × 2160. The 32 logged paused captures preserved inbox, orders and time.

- The four groups that failed in the previous run passed. Campaign frame, front menu and missing-file recovery reached the end of their checks. Retry restored map, nation, week and inbox. Budget Capital showed Investors and returned to Overview.
- Maryland and the District · Overview and Population agreed at 590.7k on opening and 619.6k in week 13. Both week 13 profession breakdowns also showed 619.6k.
- State construction · Hovering over Government offices in Maryland and the District showed £3,869.14 construction cost, five weeks and 16.57 Furniture per level, with a link to the planner. The state review left orders unchanged.

### Map, warnings and player actions

Private `ce7b5910618372473383e0ffdfa111b5c555670f` · Earth USA · `validation12`. 11 of 14 groups passed. All 58 PNGs in this run and seven in week 13 `settled-review/run-0df0447d131d4bfbb2a86dd61bfcc232` measured 3840 × 2160. These scoped results leave the visual and interaction gaps below open.

- The HUD check preserved clock, speed and orders. A separate outliner action left one government pause pending. Missing-file retry restored nation, map, week and inbox at the callback. Replacement and setup warnings remain separate checks.
- Site ownership sorting reversed and reset. Subsidy, downsizing and a production adjustment left three orders pending. No suitable loan or cancellable public project was available. In an isolated Grain farm check, Build All submitted one level in each of 53 eligible states. Settlement was not checked.
- History reached Budget, Debt and credit and the National Queue. Journal paths and all four Verdict tabs were exercised. Reopening diplomacy showed one pending US embargo of Mexico without advancing time.
- Market displayed the full Ready-made clothes label across lines. The week 13 flow legend accounted for all 769 states, with 335 exporters, 21 balanced and 413 importers. Overlapping lines still obscure the map.

### Flow visibility, save warnings and directory actions

Private `dec8ddc134de23443ffb3f9ee727d80fd506d75b` · Earth USA · `validation13`. 13 of 15 groups passed. All 153 run PNGs and the separate week 13 flow map in `settled-review/run-6947e3454617422a8d1188773dc52586` measured 3840 × 2160. Map label placement and the recovery path remain open.

- Flows · 26,305 links grouped into 20,786 directions. Of 333 eligible directions, the map displayed 18 while retaining totals for all 769 states. Context controls, wheel input and Sandys Parish passed. The separate zoom-return check still found displaced labels.
- Saves and setup · Setup selection passed without advancing time or changing orders. Both warnings appeared. The isolated manual slot and missing-file retry passed. Retry restored map, nation, week and inbox at the callback.
- Buildings · Directory actions and filters passed across 258 sites in 53 states. Registry checks passed without orders. Maryland fits on one line, with exact staffing on hover.
- Diplomacy · The review covered 129 countries, mixed-case `gBr` search, Overview, Mexico and Journal. The navigation check left orders and clock unchanged.
- Market follow-up · Stock run and long labels now fit. See the separate [Markets and Trade review](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/21/01a29734-2c11-76e0-8c30-4540f16c0639/Markets-Trade-review/index.html) and [National management review](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/21/01a29734-27df-7521-ba65-d33248b6128a/National-review/index.html) for their own evidence and limits. These checks do not establish full parity.

### Map anchors, recovery, keyboard and loading feedback

Private `485cc7692190006666cd25726311c7bf9b754325` · Earth USA · `validation14`. All 12 groups passed. The 58 local PNGs and one separate week 13 flow capture in `settled-review/run-35a679c6127f4097bfc7edb86221b680` measured 3840 × 2160. The [illustrated follow-up](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/UI-review/latest/index.html) collects selected native 4K captures from multiple reviews. Earlier images show historical states. Passing these groups does not establish full parity.

- Map · Zoom return and label anchors passed, including Sandys Parish. Right-clicking the bare map and dismissing the political context with Escape passed. The week 13 view displayed 18 directions and retained all 769 state totals without changing time, orders or inbox.
- Setup and recovery · The decorated menu showed the New Game warning. Replace, Delete and Load warnings left the buttons accessible. In the isolated title check Continue returned the exact Autosave 1 marker at the callback, distinct from Slot 1. Manual save actions and missing-file retry passed.
- Market · Typing `gr` returned Grain and Groceries. Selecting a good in the popup and using Back passed. Grain covered four tabs and sorting, reversing and restoring 53 local prices.
- Navigation · The first frame showed loading feedback before Buildings opened with orders unchanged. HUD folding checks preserved clock, speed and orders.

### Menu return and selection feedback

Stable changes through `993ce942`. Private `df31f9dde7335f63827dab6c33ae8814efa62340` · `validation15` · seven of eight groups passed with 70 native 4K images. The follow-up at `f7b42b581bdaa69e64e13c39fb64dda21a041521` · `validation16` · passed the corrected menu check with one native 4K capture.

- Typing exactly `gr` returned Grain and Groceries. The caret and selection were gold. The goods popup kept Grain checked while Potatoes was hovered. Setup country switching passed. The campaign menu no longer showed the obsolete preview suffix.
- Setup passed in the actual menu. The private campaign check incorrectly expected Earth behind a full-screen menu. The corrected check used Go to open the menu, returned with Back and verified the Earth overlay on the desk with orders unchanged.

### Title panel and return to the campaign

The production title panel at `463064e5` uses original artwork with a patinated brass frame, the latest campaign’s country flag beside Continue and revised spacing around utility controls.

- Private `e566ba72` · `validation17` · Front menu, setup, recovery and campaign menu checks passed. The title actions also passed, but the outer check incorrectly expected the original Earth camera to persist after the title screen closed the atlas.
- Private `58690b15` · `validation18/titlenav` · The corrected check observed atlas teardown, used Back to the game and confirmed the Earth overlay on the active USA campaign. Time and orders stayed unchanged.
- Ten 3840 × 2160 captures cover the title with no save, Continue available from an isolated test save at 80%, 100% and 160% UI scale, focus, hover, Settings, Saves, New game and the restored campaign. Focus used a programmatic submit. Neither a physical keyboard nor loading a campaign through Continue was verified. These checks do not establish full parity.

### Title controls and focus feedback

The pass 18 focus image matched the idle title without a save. The hover image matched the idle title with Continue available. Those captures did not demonstrate visible feedback.

- Private `a23dc22b` · `validation19` · Hover, press and focus became visible, but the Fullscreen button narrowed from 214 to 66 pixels at 100% UI scale.
- Private `1f686ea3` · `validation20` · Fourteen 3840 × 2160 captures. The painted focus rim preserved the original layout. Idle title images at 80%, 100% and 160% matched pass 18 byte for byte, including the original Fullscreen control. Interaction checks in this pass covered 100% only.
- Private `ac35afe2` · `validation21` · Three independent paused sessions ran the full title navigation check at 80%, 100% and 160% UI scale (`scale8`, `scale10`, `scale16`). Each produced 15 native 3840 × 2160 captures. At every scale, image hashes distinguished idle, hover and press. Pointer exit restored idle appearance without focus. The focus rim remained unchanged after pointer exit and clearing focus restored the original idle image.
- At all three scales Back restored the Earth view with no time advance or order change. The checks left gameplay and display mode unchanged. The [illustrated follow-up](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/UI-review/latest/index.html) documents selected states. Display mode changes, physical Tab traversal and activating an enabled Continue remain unverified. These observations do not establish full parity.

### Disposable USA playthroughs

These Earth USA checks used isolated slots. The 18 images in `validation22b`, eight in `validation24` and two directory failure images in `validation25` measured 3840 × 2160. The action checks below do not establish matched visual parity.

- Controls and purchases · At `b1bcba0b`, running at speed one, pausing and stepping a day and a week reached day 10 paused. Grain had two price samples on day seven. The expanded Workforce purchases view for hands showed nine goods. This leaves the earlier cottager example without a report.
- Journal · A week four notification opened Georgia. The separate event run reached week 52 without observing a completed chosen event or a discovery.
- Public construction · A one-level Grain farm project in Devonshire became active. Raymond confirmed one-click cancellation with a [pending receipt](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a295d8-527e-72c2-bcce-ed2e36451147/validation24/sites/images/live-site-receipt.png) and no confirmation dialog. Pass 22b still labeled the site under construction. Pass 24 (`e97fc690`, with the `f97b5438` correction) showed Cancellation pending, then No construction planned after week two accepted cancellation. The stock player received the same site correction on stable `78e7d8a6`. The earlier synthetic layout example remains separate.
- Market and Trade · Pass 24 measured nine Market category icons within half a physical pixel of center on each axis. All eight Trade category icons measured zero offset on both axes. These are frame and icon bounds at 4K.
- Directory Build · Separate Ctrl and Alt checks timed out awaiting a receipt in pass 24. At `bda10cc0`, each check logged one press and one release with the intended modifier, zero activations, no receipt, unchanged order version and no pending order. The trace does not identify why activation failed.

### Disposable Aurelith campaign

Private `dae48885` · `validation23` · Eight native 4K captures precede a failure in alert presentation after the week 156 checkpoint. The run did not finish. These results are separate from USA coverage.

- Site debt · At week 13 the Elelard fishery showed £880.71 debt and loan headings. The single term loan was below the viewport. The images cannot verify row details or a multi-row sort reversal.
- Events · Choice A went pending at week 98 and appeared in Recent outcomes by week 99. The outcome closed. The decision still exposed `P5_AGREE` and `A) A` instead of meaningful player labels.
- Discovery · The week 121 discovery opened Technology. Later campaign states remain unverified after the alert failure.

### Directory modifiers and USA enactment

Private `ace2a3ec` · `validation26` · Normal, Ctrl, Alt and Ctrl+Alt each activated Build once and queued one Grain farm order. Normal and Alt requested one level. Ctrl and Ctrl+Alt requested ten. Only the Alt combinations requested front placement. Each image showed the correct nationwide pending quantity. All four receipt assertions failed despite that visible feedback. These checks did not establish queue position after settlement.

The disposable USA campaign queued Traditionalism and research at opening. Week one showed active enactment and research progress. Political events were disabled in this run. The notification opened a state in week four. Through week 52 this run showed active enactment and a notification. It produced no chosen, automatic or expired event, relief action or discovery.

### Aurelith loan detail, event text and national path

Private `4083046a` · `validation27` · The 19 native 4K images include the live loan and path choices. The replay passed the earlier alert failure. It stopped in the monthly bank failure calculation after the week 884 checkpoint, before a final Verdict.

- The week 13 fishery showed a term loan of £880.71 at 8.6% with £1.74 due weekly. Amount, rate, weekly payment and kind each had forward and reverse captures. Only one loan was present, so row reordering remains unproven.
- The week 98 decision showed Diplomatic proposal, Accept and Decline. Week 99 recorded the chosen response as Accept. The week 121 discovery again opened Technology.
- The Free City of Yorsevholm could choose a national path in week 780. Set B, Investment abroad, was pending in week 781 with both choices disabled and marked chosen in week 782.

### Directory Build receipts

Private `e27397f0` · `validation28` · All four paused directory checks passed with nine native 4K captures. Each gesture triggered one activation, one receipt and one pending order. Normal and Alt requested one level. Ctrl and Ctrl+Alt requested ten. Alt requested front placement at both quantities. The standard receipt expired after 8.16 seconds while the nationwide pending total remained visible. No check advanced these orders through settlement.

### Paused Buildings production methods · partial

At the paused USA opening (3840 × 2160, week 0, day 0), `buildings-method-orders` passed. Changing Cotton plantation Working conditions from Exploitative practices to None updated the icon immediately for all four sites. Reopening showed the current row outlined in gold. Switching back restored Exploitative practices without advancing time. The earlier run also passed in the opposite direction, from None to Exploitative practices and back. Weekly production was unchanged.

Submitting the current choice or the locked Grain farm technique Soil-enriching farming (requires Fodder-crop rotation) issued no order. Clicking outside dismissed the picker and the same tile reopened it. These interactions supplement the 52 Earth native checks.

The USA Buildings Working Conditions picker measured 706 px wide at 2560 × 1440 in the coordinator’s `paused-references/60-cotton-before.jpg`, `60-cotton-other.jpg` and `60-cotton-reopen.jpg` sequence, compared with 1052 px at 3840 × 2160 in Unity. The reference offers different methods and economic values. This comparison covers picker layout and selection feedback only.

### Construction · USA 1836 at 3840 × 2160 · partial

- **Queue** · Private previews `98689837` and `4a8c02c2` used synthetic projects. `queue-edge-zero` showed 12 waiting, zero output and the staffing and inputs hint. In `queue-edge-page`, earlier government projects used all 18 points and the fifth showed Queued. Neither fixture verified allocation through settlement.
- **Picker** · `construction-paused-workers` at `98689837` showed about £770/week for one level at full pace. Jobless counts unemployed workers across all occupations in the state from `households.jobless`. Labour estimates availability for the largest occupation after reservations, including eligible peasants. Both source counts use thousands of people. At `4f1c4b26`, Base means the standard price. The local weekly estimate divides each state’s quote by its full-pace weeks. Actual bills can vary.
- **Planner dock** · Private paused `e42c64b6` opened the expected state comparison for one tile in each of six categories. Works hover changed the text and lower rim, then restored both on exit. Wheel events reached offset 90.57 and returned to 0 with each edge tile fully inside the viewport. Day, inbox and orders stayed unchanged. See `dock-e42c64b6/planner-dock-check/` for `check.log`, `dock-works-end.png` and `dock-works-start.png`. Full Victoria 3 parity remains open.
- **Works scrollbar** · Private paused USA 4K [recheck](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/dock-795ac434/planner-dock-check/check.log) at `795ac434` passed all six category and tile selections and both arrows. The wheel moved from 0 to 90.57 and back, and the [held thumb](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/dock-795ac434/planner-dock-check/dock-works-dragger-held.png) from 0 to 43 and back. Hover, press, release and return to idle passed. Day, inbox and orders stayed unchanged.
- **Expanded sector** · At the real paused USA opening, the [3840 × 2160 sector panel](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/sector-e57ae2ae/planner-sector-check/main.png) expanded, closed and reopened. All three method captions and meter widths matched the report. Separate clicks on the [output label](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/sector-e57ae2ae/planner-sector-check/check.log) and [production method button](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/sector-e57ae2ae/planner-sector-method-check/check.log) each opened Alabama’s site `sou:construction`. Day, inbox and orders stayed unchanged.
- **Queue controls** · Ten paused USA 4K checks at `7cd1ee0c` used cloned reports with synthetic projects. Filters opened with Government selected for [Up](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/review-7cd1ee0c/queue-edge-up/main.png), Down and [progress](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/review-7cd1ee0c/queue-edge-progress/main.png) hovers. Checks also covered the investment pool, disabled arrows, 10 rows then [2 on page two](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/review-7cd1ee0c/queue-edge-boundary/main.png), and [No points](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/review-7cd1ee0c/queue-edge-zero/main.png) for zero output versus Queued for exhausted supply. Cancel was hover-only. Cancellation, settlement and full visual parity remain unverified by these checks.
- **Orders** · At `4f1c4b26`, Build All submitted 53 Grain farm levels in 53 states. Ordinary, Shift and Ctrl orders requested 1, 5 and 10 levels, with Alt placing each quantity first. The first Max check at `4a8c02c2` failed its inbox assertion. At `1b9f0e50`, Max submitted one order for 82 levels in Sandys Parish and disabled Build +, but the sheet said no construction was planned. At `f4ea1d7d`, `construction-paused-max` showed “Pending settlement · 82 levels” once with Build + disabled. These paused checks verified submission only.
- **Two weekly settlements** · Private USA run `88b2da99` showed undistorted labour check marks in the [4K Grain farm picker](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/settle-88b2da99-canonical/day-0-grain-before.png). [Week 1](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/settle-88b2da99-canonical/day-7-before.json) accepted Pause works and all 53 Build All orders, one level in each eligible state. [Down moved Alabama behind Arkansas](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/settle-88b2da99-canonical/day-7-after.json) in the pending queue. Clear queue targeted the reordered rows from index 52 to 0, followed by Resume works. [Week 2](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/settle-88b2da99-canonical/day-14-after.json) accepted all 55 commands. Both private projects remained and the government queue was empty. Clearing in the same settlement left no surviving row to verify lasting priority. The [run log](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/settle-88b2da99-canonical/check.log) confirms two steps and no saved slots.
- **First and Last** · Private paused fixture `3763066e` showed [both capped arrows](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/endpoints-3763066e/queue-endpoints/queue-endpoints-before.png), with First disabled on the first waiting row and Last disabled on the last. [Clicking Last then First](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/endpoints-3763066e/queue-endpoints/check.log) reordered the synthetic rows 1,2,3 → 2,3,1 → 1,2,3. Only two commands were pending. No time advanced and no save was made.
- **Empty National Queue** · At the paused USA opening in `1dbf4fbb`, the [empty Government tab](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/empty-1dbf4fbb/queue-empty-review/queue-government-empty.png) counted two private projects. All projects and Private each restored both rows. Separate detached reports showed an empty Private tab with one government project waiting for points and a [fully empty queue](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/empty-1dbf4fbb/queue-empty-review/queue-empty-cloned.png) for comparison with the [Victoria 3 reference](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a295d8-527e-72c2-bcce-ed2e36451147/paused-references/60-queue-national.jpg). The [check](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/empty-1dbf4fbb/queue-empty-review/check.log) left sites, orders, inbox and day unchanged.
- **Clear filtered** · In paused private fixture `5b999000`, [Clear filtered on page two](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/filter-5b999000/queue-filter-clear/queue-filter-clear-page2.png) requested cancellation of all 12 matching Grain farm orders across both pages in descending original index order. [Three unrelated waiting orders](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/filter-5b999000/queue-filter-clear/queue-filter-clear-after.png), one active government project and two private projects remained. The [check](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/filter-5b999000/queue-filter-clear/check.log) confirmed the second press of a double-click issued no orders. A fresh Clear queue click requested only the remaining three cancellations. All 15 requests stayed pending in this fixture.
- **Filtered settlement and priority** · In real USA run `da3398ff`, [day 7](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/settle-filter-da3398ff/day-7-before.json) confirmed all 57 commands accepted, covering Pause works, three construction sectors and 53 Grain farms. [Down moved Alabama behind Arkansas](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/settle-filter-da3398ff/day-7-after.json), then Clear filtered on page two targeted only the 53 Grain farm orders. [Day 14](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/settle-filter-da3398ff/day-14-before.json) confirmed all 54 commands accepted. The [government queue](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/settle-filter-da3398ff/day-14-government.png) retained Arkansas, Alabama and Colorado in that order, verifying that the ordinary Down move survived settlement. No Grain farm orders remained. Both private sites remained, works stayed paused and save slots were empty.
- **Shortcuts and grouped cancellation** · Disposable USA run `102ed8da` started 99 government sites in week one. Shift queued five construction levels, Ctrl+Alt placed ten ahead of them, two ordinary clicks added one each and Max filled all 82 Grain farm levels in Sandys Parish. [Cancel all 10 levels](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/settle-shortcuts-102ed8da/day-7-cancel-group.png) targeted Maryland and the District. Ctrl+Down moved the first survivor to last, then Alt+Up moved the new second project to first. [Week two](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/settle-shortcuts-102ed8da/day-14-before.json) accepted all three commands. All ten canceled sites were absent and all 89 surviving site IDs matched the expected order, including all 82 farms. The [run log](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/settle-shortcuts-102ed8da/check.log) confirms two weekly steps and no saved slots.
- **Debug visibility** · Private IL2CPP Release `5656ef14` checked production `f611d3bb` in paused USA at 4K. The worldwide private construction ban was visible and clickable only on Private with [Debug enabled](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/debug-5656ef14/queue-debug-visibility/queue-debug-enabled.png) and on [return to Private](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/debug-5656ef14/queue-debug-visibility/queue-debug-private-again.png). It stayed hidden in [normal mode](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/debug-5656ef14/queue-debug-visibility/queue-debug-normal.png) and on [Government](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/debug-5656ef14/queue-debug-visibility/queue-debug-government.png). Turning Debug off hid it [immediately](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/debug-5656ef14/queue-debug-visibility/queue-debug-current-off.png), on [cached return](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/debug-5656ef14/queue-debug-visibility/queue-debug-cached-off.png) and after [reopening](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/debug-5656ef14/queue-debug-visibility/queue-debug-reopened-off.png). The [check](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/debug-5656ef14/queue-debug-visibility/check.log) restored the setting without issuing a policy order or changing the inbox.
- **Group filter** · Private `df6a0e5f` checked production `51b417d5`. In a paused clone, [sorted page two with Rural and Grain farm selected](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/group-df6a0e5f/queue-group-review/queue-group-combined-page2.png) queued 12 farm cancellations. Rural alone then queued two mine cancellations. [Both batches stayed pending](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/group-df6a0e5f/queue-group-review/check.log), preserving active projects, private projects and construction sectors. In a fresh isolated USA run, [Clear filtered on Rural page two](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/settle-group-df6a0e5f-canonical/construction-group-settlement/day-7-filter-page2.png) targeted 53 farm orders on day 7. [Day 14](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/settle-group-df6a0e5f-canonical/construction-group-settlement/day-14-government.png) retained only the reordered sectors in Arkansas, Alabama and Colorado. The [settlement log](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/settle-group-df6a0e5f-canonical/construction-group-settlement/check.log) confirmed all 53 cancellations and no policy change during the clear. Works stayed paused.
- **Treasury restart** · Private `8e876001` checked production `088bc2e3` using detached native snapshots. At [zero funds](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/treasury-8e876001/queue-treasury/queue-treasury-empty.png), clicking disabled Resume issued no command. [Restoring 10236.332889797](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/treasury-8e876001/queue-treasury/queue-treasury-restored.png) cleared only the automatic hold. A manual pause persisted with [zero](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/treasury-8e876001/queue-treasury/queue-treasury-manual-empty.png) and [restored funds](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/treasury-8e876001/queue-treasury/queue-treasury-manual-restored.png). In the original paused disposable USA session, enabling auto-pause queued [one order](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/treasury-8e876001/queue-treasury/queue-treasury-pending.png) (`set_works_autopause`, `on=true`). The [check](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/treasury-8e876001/queue-treasury/check.log) advanced no time and saved nothing. Natural depletion and settlement remain unverified.
- **Immediate queue** · Private `1a291785` checked production `73cd38fd` at 3840×2160 with the USA paused on day 0. The [empty government queue](file:///C:/Users/VIRTU~1.RAY/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/instant-1a291785/queue-instant/queue-instant-before.png) showed [one ordinary Queued row](file:///C:/Users/VIRTU~1.RAY/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/instant-1a291785/queue-instant/queue-instant-after-1.png) after the [first Alabama Grain farm +1 click](file:///C:/Users/VIRTU~1.RAY/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/instant-1a291785/queue-instant/queue-instant-picker-1.png) and [two](file:///C:/Users/VIRTU~1.RAY/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/instant-1a291785/queue-instant/queue-instant-after-2.png) after the [second](file:///C:/Users/VIRTU~1.RAY/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/instant-1a291785/queue-instant/queue-instant-picker-2.png). Both remained [after reopening](file:///C:/Users/VIRTU~1.RAY/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/instant-1a291785/queue-instant/queue-instant-reopened.png) without a Pending label. The [check](file:///C:/Users/VIRTU~1.RAY/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/instant-1a291785/queue-instant/check.log) recorded two receipts and unchanged settled reports. No weekly settlement ran.
- **Compact queue controls** · Private `953fcd00` checked production `f719218d` at 3840×2160 in the paused USA on day zero. [Immediate additions](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/space-953fcd00/queue-instant/queue-instant-after-2.png), reopening and cancellation passed. The [picker](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/space-953fcd00/queue-instant/queue-instant-offer-1.png) explains idle production. Synthetic [waiting orders](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/space-953fcd00/construction-move/check.log) passed ordinary arrows, Ctrl+Up to first, Alt+Down to last and cancellation across two pages. [Active project moves](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/space-953fcd00/construction-active/check.log) also passed. A green up arrow still accompanies zero and the active fill touches the bottom rim.
- **Compact queue recheck** · Production `b6f77fe0` with the same private Navigation capture passed fresh `queue-instant`, `construction-move` and `construction-active` checks at 3840×2160. The owner confirmed neutral £0.00 in the [picker](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/space-b6f77fe0/queue-instant/queue-instant-offer-1.png), clear space around [waiting titles](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/space-b6f77fe0/queue-instant/queue-instant-after-2.png) and an inset [active progress fill](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/space-b6f77fe0/construction-active/main.png).
- **Canceled build room** · The [baseline Alabama card](file:///C:/Users/VIRTU~1.RAY/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/undo-2fbc7dda/queue-instant/queue-instant-offer-restored.png) still showed 6 +2 Grain farm levels and 3,044 free after both cancellations. Private `54a37fce` checked production `f5e57ade` in a fresh paused USA at 4K. Alabama went from [6 with 3,046 free](file:///C:/Users/VIRTU~1.RAY/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/undo-54a37fce/queue-instant/queue-instant-offer-0.png) to [6 +1 with 3,045 free](file:///C:/Users/VIRTU~1.RAY/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/undo-54a37fce/queue-instant/queue-instant-offer-1.png) and returned to [6 with 3,046 free](file:///C:/Users/VIRTU~1.RAY/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/undo-54a37fce/queue-instant/queue-instant-offer-restored.png) after the [first](file:///C:/Users/VIRTU~1.RAY/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/undo-54a37fce/queue-instant/queue-instant-cancel-1.png) and [second cancellation](file:///C:/Users/VIRTU~1.RAY/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/undo-54a37fce/queue-instant/queue-instant-cancel-2.png). The [check](file:///C:/Users/VIRTU~1.RAY/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/undo-54a37fce/queue-instant/check.log) recorded 0 → 1 → 2 → 2 on reopening → 1 → 0 queue rows and four receipts, with no time advance or weekly settlement.
- **Live queue estimate** · Private `0ee68405` checked production `1ef8ac9a` on `28e4d371` in the paused USA at 4K on day zero. At [13.68158 points/week](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/eta-0ee68405/queue-instant/check.log), points/weeks changed from opening through two Alabama Grain farm additions, reopening and two cancellations as [400/30](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/eta-0ee68405/queue-instant/queue-instant-eta-before.png) → [600/44](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/eta-0ee68405/queue-instant/queue-instant-eta-after-1.png) → [800/59](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/eta-0ee68405/queue-instant/queue-instant-eta-after-2.png) → [800/59](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/eta-0ee68405/queue-instant/queue-instant-eta-reopened.png) → [600/44](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/eta-0ee68405/queue-instant/queue-instant-eta-cancel-1.png) → [400/30](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/eta-0ee68405/queue-instant/queue-instant-eta-cancel-2.png). Synthetic [cancel](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/eta-0ee68405/construction-cancel/check.log) and [move](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/eta-0ee68405/construction-move/check.log) reopen checks passed. Raymond’s Pennsylvania coal references ([one](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/Victoria3_Construction_NationalQueue_PennsylvaniaCoal_One_4Months_02.png), [three](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/Victoria3_Construction_NationalQueue_PennsylvaniaCoal_Three_8Months_03.png), [two](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/Victoria3_Construction_NationalQueue_PennsylvaniaCoal_Two_6Months_04.png) projects) show how estimates respond to edits. Different projects preclude exact timing parity. No settlement ran. The ambiguous rail pass fallback remains unverified.
- **Known deposit levels** · Isolated `8b720933` checked production `c8e45b97` + `21d25e93` on `3b4c55b0` at 3840×2160 while paused. Maryland and the District showed [0/1000](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/coal-8b720933/queue-instant/queue-instant-offer-0.png) → [0 +1/1000](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/coal-8b720933/queue-instant/queue-instant-offer-1.png) → [0 +2/1000](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/coal-8b720933/queue-instant/queue-instant-reopened-coal-2.png) → [0 +1/1000](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/coal-8b720933/queue-instant/queue-instant-reopened-coal-3.png) → [0/1000](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/coal-8b720933/queue-instant/queue-instant-offer-restored.png) for coal, with 1000, 999, 998, 999 and 1000 levels free. The [five hovers](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/coal-8b720933/queue-instant/check.log) each showed one forecast, resolving the [Georgia overlap in `b9480dca`](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/coal-b9480dca-run/queue-instant/check.log). Pennsylvania ([4 +1](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/Victoria3_Construction_Picker_PennsylvaniaCoal_4Plus1_01.png) and [4 +2](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/Victoria3_Construction_Picker_PennsylvaniaCoal_4Plus2_05.png)) illustrates the same count format in a different state. No settlement ran.
- **Construction artwork** · Paused USA Earth at 3840×2160 in `a8f531cc` (`82c6a333` plus a disposable Navigation check) showed the enamel header, buttons, worker marks and divider. Maryland and the District showed [one coal forecast](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/art-a8f531cc/queue-instant/queue-instant-offer-1.png) and [two immediate orders](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/art-a8f531cc/queue-instant/queue-instant-after-2.png). Cancellation restored the estimate and [move and reopen](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/art-a8f531cc/construction-move/cancel-reopened.png) passed. Raymond approved the style and delegated batches. [Originals](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Desktop/Kingdom%20Simulator/assets/masters/_original/construction/) include header buttons, ornaments, picker symbols, button layers and queue controls. His Pennsylvania coal references above use different data. Long state names wrap and some states remain uncaptured, so full parity is unverified. Final preview `5315c422` (`826fec77` plus the private route) repeated both paused 4K checks with [the same results](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-292d-7dd0-81b2-fdfdc54b56b1/art-5315c422/queue-instant/queue-instant-after-2.png) using 28 layers across 56 WebPs.
- **History** · The restored week 13 private and goods checks at `4f1c4b26` preserved time, inbox and orders. The history check failed because the restored session lacked two recent balances. In the one authorized disposable `construction-two-week-charts` run at `4a8c02c2`, days 0, 7 and 14 plotted pool balances 79797.7734375, 79983.515625 and 80052.0859375 and weekly spending 0, 283.380554199219 and 365.363067626953 in pounds. Save slots stayed empty. Both balance endpoints read £80k. Paused replay `construction-panel-recorded` at `1b9f0e50` displayed £79,798 and £80,052 from those same samples without advancing time. Restored history and full visual parity remain open.

## Visual evidence only

Private `d31ef688` · Earth 1836 USA · opening paused. All 41 PNGs measured 3840 × 2160. The 37 `combined4k` captures cover Buildings, Registry, state construction, the planner, Markets, Trade, Budget, Politics, Research, Population and Workforce. The four `queue4k` captures show the active queue, movement, cancellation after reopening and planner refresh. These images alone establish neither action results nor Victoria 3 parity. See the later paused checks for refreshed coverage.

At `a2b51bd8`, all 59 PNGs measured 3840 × 2160. The 46 screen captures include the above areas, Research, Budget and Politics. Thirteen more images came from action runs. A capture alone does not confirm controls, hidden or disabled states, or matching Victoria 3 screen and state. Full visual equivalence remains unverified.

At `979f4804` all 54 follow-up PNGs measured 3840 × 2160 across `validation3` (12), `validation4` (38) and `validation5` (4). In the shared screen batch, Earth Colonial Affairs correctly reported that it was unavailable with no Bureaucracy charge. The earlier Aurelith reference was gone. Four Unfilled and five tariff sort arrows were visible again, as were the expanded Staple goods and Grain chevrons. Unfilled indicated that the first weekly report was pending.

## Remaining fixes and regression checks

- Saves · Warnings can briefly obscure the date. Check date visibility while warnings are open.
- Diplomacy · Recheck the Clear tooltip that briefly crosses the heading.
- Markets · Price history varies between observations. Compare matched dates and states before drawing conclusions.
- Visual follow-up · Recheck lingering tooltips, pending payroll and horizontal scrolling in Market. Confirm the missing-file message omits local paths separately from the successful retry.
- Construction and Census · Resolve queue tooltip and sector heading overlap, then inspect both again at 4K. Correct and recheck the Census tooltip. Keep these visual checks open despite passing actions.

- Buildings · Verify the resulting queue priority after directory Build orders settle. The paused checks confirm the requested priority only.
- Politics · Compare the same election and movement states against Victoria 3.
- Buildings and Construction review · Correct the clipped summary label and meter rims. Replace exposed production method identifiers with player-facing names. Recheck the affected states at 4K.
- Markets and Trade · Verify Unfilled immediately after the first weekly report. The populated check used week 13.
- Registry · The illustrated guide’s July 1836 state index now includes folded, ungrouped, no-match, full and non-full reserve views under `Victoria-3/23-registry-*`. Compare the matching Unity states. Separate Empty and Partial reserves and a folded active-filter summary still need matching evidence. Ignore mod-specific overlays.
- Food Security · `23-food-pennsylvania.jpg` documents hover only. Confirm an actual selection and its visible result separately.

Check selection, scroll, focus and exact read and redraw counts. The earlier `72fc6a8a` baseline had three report reads on planner + and one each elsewhere. Outliner redraws were three for planner and pause, two elsewhere. No latency or Windows hang diagnosis is established.

The 4K review at `06d11106` compared Prices and Flows with the reference world map and reviewed Trade, a building site, Mexican diplomacy and Population against the corresponding reference screens. Map treatment, information density and census layout still differ. Exact matching states and full visual acceptance remain open. The earlier research inspector differences remain unresolved. Population has visual evidence only for this pass.

## Controls with separate dependencies

- Ohio coal · The opening planner marks Ohio unavailable for coal. Investigate state eligibility separately before expecting a successful build there.

- Debt and credit · Print money is marked unavailable. There is no player action to verify.
- Population · The cut-harvest explanation marks granary release unavailable. A separate food shortage diagnosis can suggest a store release through `set_store_order` when reserves suffice. That path still needs player verification.
- Planned economy · `set_plan_order` records allocation priorities and `NativeClearing` reads them under a planned economy. Players have no control for changing that order.

## Remaining coverage

The coordinator’s historical pass 14 inventory (`coordinator-combined-validation14-128.json`) identified 22 candidate comparisons from that pass, 96 historical candidates and ten states without candidates. Later playthroughs provide action evidence for several gaps. **None of the 128 pairs has full parity signoff.**

- Campaign frame · The disposable run added running, speed one, pause and step evidence. Other speeds and visual comparisons remain separate.
- Site · The disposable run covered a live public cancellation through settlement. It had no confirmation dialog. Aurelith supplied a visible loan row. Multi-row loan sorting still needs verification. The earlier USA saves at weeks 13, 26, 39 and 52 showed construction loans only.
- Journal · Notification and state navigation now have evidence. Aurelith added decision completion and discovery. The replay showed corrected event text and passed the earlier alert failure.
- National path and Verdict · Aurelith supplied an available path and settled choice. The final result remains unobserved.

The assigned scenario counts below are separate from passing test groups. The authorized saves lack the required game states. Keep these dependencies open without claiming the interactions passed. Exact Victoria 3 counterparts remain unavailable for Ledger-specific workflows.

- National management · The earlier 37 of 41 scenarios now have a separate USA enactment example. Pass 32 recorded an assisted refusal before technology trading was retired. Debt crisis controls remain open.
- Population · Earlier checks covered 42 of 45 scenarios. The disposable run added expanded Workforce purchases. Passes 33–34 added available relief and a freight restriction notice. A disabled relief button remains unverified.

- Settlement of method, ownership, downsizing, research queue and automatic method orders.
- Settlement of the new budget, tax, bond, repayment, tariff, route and embargo orders. Remaining market and trade actions.
- Settlement of law, coalition and institution changes. Remaining diplomacy actions, other path choices and later Verdict assessments.
- Remaining Population, Workforce and state actions, alerts and Journal outcomes outside the observed USA and Aurelith cases.
- Other map actions, Back navigation, filters, sorting, settings, scheduled autosaves and recovery from disk errors.

## Assignment completion

Use `ledger-ui-check` to register the full screen and state inventory from Raymond’s original assignment with `ui-assign` after `ui-start`. Check `ui-status` and add newly discovered states. Keep that inventory independent of individual artwork, search and layout tasks.

For every pair in `assignment_states`, record a matching `screens` comparison of the current 3840 × 2160 Unity view with the same Victoria 3 state. Use original artwork and ignore mod-specific elements. Verify all layers from materials and shadows through control surfaces, icons, typography and layout. Follow every player path to its visible response and resulting game state. Preserve missing mechanics as separate dependencies and identify exactly what remains unavailable.

A passing action, a screenshot or delivery to `master` establishes only that milestone. Missing evidence, mismatched comparisons, untested interactions and known discrepancies keep the assignment open. Require full visual and functional parity for the assigned UI and successful `ui-verify` before signoff. Record genuine blockers, required decisions and Raymond’s pauses or cancellations separately from completion.

## Maintaining this file

Keep one entry per action and scenario. When a check fails, record the observed problem and the remaining acceptance check. When it passes, move the result to verified controls and remove the matching open item. Preserve unrelated entries from other sessions.

Other sessions may have additional evidence. Check existing tests before marking a gap as untested across the project. Replace the relevant row when evidence changes. Record the revision, input method, visible result and whether settlement was checked.

## Trade overview and opening times · Validations 53–54

Trade was integrated on master at `7b6b2357`. The coordinator approved [verification of all 26 Ledger-specific states](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/21/01a29970-c32f-79a2-8783-5c23b7be3939/Trade-7b6b2357/trade-reviewed-53-54.json) covering Foreign Trade, Domestic Trade and opening behavior. This approval covers the assigned Trade states only. General Market parity checks remain separate and open.

The overview summarizes trade and leaves detailed controls in the Trade desk. Domestic Trade reports the share actually dispatched, calculated as units sent divided by units sent plus units held for freight. It does not assign dedicated freight capacity to a good. The layout fix removed name clipping. The diagnostic driver now releases the right mouse button after opening a context menu so the next action can be checked independently.

The [Trade opening diagnostics](../../runs/UI-latency/README.md#trade-overview-opening-times) used one diagnostic binary based on `fc5c7d09`. A selector switched between the legacy default desk and the proposed overview with the same Trade production files on both paths. A hidden Windows player submitted the Trade button through `NavigationSubmit` and reached laid-out controls on paused USA day 0 and copied day 364. The requested resolution was 3840 × 2160. The populated first-open median fell from 1,175.38 to 46.82 ms across three launches per path. No game time elapsed.

### Paused owner checks

The owner’s separate automated checks passed on both isolated USA states. The logs record first and repeat opens, tab retention, Close during loading returning to the desk, rapid switching to Markets, Back during loading returning to Budget, reopening after cancellation and entering Trade from Market.

- Fresh day 0 (`VfreshRev3.log`) exercised the empty Foreign and Domestic views. The order version remained zero.
- Populated day 364 (`VpopRev3.log`) exercised Sugar in Foreign and the Fabric filter in Domestic, including hover cards, context menus and expanded submenus. Selecting Furniture import tariff level +2 added one pending order in memory and disabled the duplicate action. Back and reopening Trade both showed the pending order. The final order version was one.

The [destination and return checks](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/21/01a29970-c32f-79a2-8783-5c23b7be3939/Trade-7b6b2357/VpopDest.log) exercised two separate submenu actions on day 364.

- Foreign Trade · Sugar’s Dutch East Indies partner opened Diplomacy. Back restored Foreign Trade with Sugar selected.
- Domestic Trade · View freight capacity opened Freight. Back restored Domestic Trade with Fabric selected. The check then applied Only Fabric, opened Market and returned with Back. The filter remained active with six Fabric rows.

Both returns left the order count at zero. All checks stayed paused. Settlement was not tested.

## Inline goods in Foreign and Domestic Trade

[Owner checks and diagnostic timings](../../runs/UI-latency/README.md#inline-trade-goods-diagnostics) support the expanded 36-state assignment. The paused USA checks on `dce383c6` exercised grouped goods, inline expansion and collapse, filtered tables, empty rows, menus, button and submenu destinations, Back, tab retention, interrupted navigation and a queued Sugar import tariff. The [populated log](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/21/01a29970-c32f-79a2-8783-5c23b7be3939/Trade-inline/controls/VpopInline3.log) distinguishes 33 campaign destination returns from two UI-only links. Scrolling a 61-entry Other list also used a fixture. The [fresh log](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/21/01a29970-c32f-79a2-8783-5c23b7be3939/Trade-inline/controls/VfreshInline3.log) records day-zero guidance and navigation without orders. The owner verified the controls without advancing through settlement.

Inline Trade reached master in `6236db3f`. After the shared button changes, the coordinator’s `ui-approve` and the owner’s `ui-verify` passed on `ed55b131` for [all 36 Ledger-specific states](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/21/01a29970-c32f-79a2-8783-5c23b7be3939/Trade-inline/validation90/ui-90.json). From Validation 79 to 90, 34 populated frames remained byte-identical and the two fresh frames were reviewed. The final [populated check](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/21/01a29970-c32f-79a2-8783-5c23b7be3939/Trade-inline/controls/VpopInline7.log) passed on day 364 with one pending order. The [fresh check](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/21/01a29970-c32f-79a2-8783-5c23b7be3939/Trade-inline/controls/VfreshInline7.log) passed on day 0 without orders.

### B2 · Quantities and unmet demand

In `45bafc64`, Foreign Trade shows averaged quantities first, including signed adjustments. Net equals exports minus imports. Estimates underneath use prices at the home endpoint. Domestic Trade divides summed regional shortfalls by demand across all owned states, including those fully supplied. Each shortage row shows the share of that state’s demand unmet and its local unit price. No cargo value is inferred.

The [paused USA check](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/21/01a29970-c32f-79a2-8783-5c23b7be3939/Trade-B2/controls/VpopB2a.log) passed on day 364 across all 1,133 checked cells in 64 Foreign goods, 58 Domestic goods and the Furniture tables with 34 partner rows and 51 state rows.

## National Management and Building Registry · 21 Dec 2026 · partial

**National Management.** The [USA run on a74cf899](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/21/01a29734-27df-7521-ba65-d33248b6128a/National-review/compact-a74cf899/compact-play4.log) recorded one enactment order and one week, with no cancellation or saves. The [13 captures and v4 check](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/21/01a29734-27df-7521-ba65-d33248b6128a/National-review/compact-a74cf899/) cover the compact controls, opening and closing negotiations, restoring the active view, showing and dismissing the cancellation hint and returning to All laws. The earlier v3 check stalled waiting for all hints to disappear. This run exercised Traditionalism. The supplied Taxation comparison, group scores, event, later checkpoints and lockout remain unverified.

**Building Registry.** The [paused day-zero USA check on 6ac73d3e](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-2692-73b3-a7b3-92105f5a0d9f/registry-weekly-03/check.log) used historical Earth data d14ca052725b7b70. The owner reported unchanged clock, inbox and slots with no orders. The [Registry images](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/01a29734-2692-73b3-a7b3-92105f5a0d9f/registry-weekly-03/images/) cover uniform Grain 30 and Fertiliser 5, Iron-frame construction at 5 per capacity and 12 mixed livestock sites. The owner confirmed that “Tools × 10” and “Run 40%” each stay together after the wrapping fix.

All 13 law and 44 Registry captures measured 3840 × 2160. Both checks cover private revisions. Full visual parity remains open.

## Missing transport in Trade, Market, Freight and map · 21 Dec 2026 · Raymond approved

Checked at `2e04128e` on Real Earth USA, week 26, paused, 3840 × 2160. The [13 captures, player logs and evidence file](file:///C:/Users/virtu.RAYMONDPC/AppData/Local/Temp/649871dd-4ca4-430f-a310-afb384010430/transport-signals/) cover eight Ledger-specific states: blocked trade tallies, a route without transport, a route with full freight, the Domestic shortfall row and menu, Market Unfilled, Freight and the bottleneck map.

- Pressing Build on a No transport route recorded one wagon yard order for Delaware, and Construction listed it.
- Freight full was checked on an edited copy of the save. No state had full carriers in the original.
- Raymond approved the screens for delivery from five screenshots. The UI coordinator chat was archived, so `ui-approve` and `ui-verify` were not run. This is not a parity signoff.
