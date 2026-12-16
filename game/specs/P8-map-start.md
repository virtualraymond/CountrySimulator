# P8 spec: full Aurelith map and the 1836 start state

> **Reconcile (specs/INDEX.md; overrides any line below):**
> - **Waves:** the map package (s.3-5, s.8.1-8.3: export, converter, checks, legs, reserves) builds in wave 1; the start package (s.6, s.7, s.8.4: warm-up, start tables, `createWorld`, local base prices) in wave 2, after P4-P6 merge, because the freeze must use the final labour, budget and politics rules. Merge after P5-budget for `production.js` (reserves only).
> - Heads and people in thousands (R1) match `startHouseholds`; `startHouseholds` rows also carry P4-pop's age split and `pop.lit` when the warm-up runs with pop on.
> - Nation `laws` rows feed P5-politics `initLaws`, which writes the `nations.*` mirrors (R8); `economicSystem`, `tariff`, `banking`, `monetaryStandard` copies stay for P1-P3 readers.
> - The `unclaimed` pseudo-nation: `world.setup.player` may never be it; P7 skips `playable: false`; P5-politics gives it no campaigns or cards (INDEX Q10 for its people).

Sources: `design/tables/map.md` (s.1-13), `design/drafts/v2/world.md` (s.1-3, 6-7), `design/tables/overseas.md` (s.2), `design/plans/build_plan.md` Phase 8, `design/testmodel/model4_scale.py` (`warm_adjust`, `rebase_old_loans`), `RESULTS.md` rule 8. Contracts in force: `ARCHITECTURE.md`, `core/{market,trade,finance}/CONTRACTS.md`. Not in this spec: the 69 events (separate P8 spec), harvest and disasters (issue D7).

PROV = provisional (tune in build). Money unit = £1k of account (buildings.md wage anchor: Farmhand staff unit 2.4 a month = £29 a worker a year). Pop and heads in thousands.

## 1. Files and owners

| File | Status | Owner | What |
| --- | --- | --- | --- |
| `tools/map-export.js` | new | P8 map pkg | runs the v1 generator read-only, writes `data/aurelith/geometry.json` (s.3) |
| `lon/design/tables/map_edits.md` | new (hand-edited) | regional agents, one section per region | the only hand edits (s.5); converter applies after map.md |
| `tools/md2json.js` `convertMap` | edit | P8 map pkg | new fields and tables (s.4), applies map_edits.md |
| `tables/schemas/{nations,states,legs,sea_zones,sea_legs,rivers,start*}.js`, `tables/check.js` | edit / new | P8 map pkg | schemas; map checks C1-C12 (s.4.6) |
| `tools/warmup.js` | new | P8 start pkg | stage A run + freeze (s.6); writes `data/aurelith/start*.json`, `WARMUP-REPORT.md` |
| `core/state.js` `createWorld` | edit | P8 start pkg | reads start tables (s.7) |
| `core/trade/legs.js` | edit | P8 map pkg | `needsPass` / `passBuilt`, `sea_legs`, `riverDir` (s.8; `maxRail` removed 16 Dec 2026) |
| `core/production.js` | edit | P8 map pkg | reserves (s.8.3) |
| `core/finance/banks.js` `initFinance` | edit | P8 start pkg | reads `startBuildings.loan` (s.6.5) |
| `core/market/clearing.js`, `core/services.js`, `core/households_stub.js` (or its P4 successor) | edit | P8 start pkg | local base prices (s.8.4) |
| `tests/p8-map.test.js`, `scenarios/p8_*.json` | new | both | s.10 |

`data/aurelith/*` stays generated (never hand-edited). `geometry.json` is not in the manifest (not hashed; UI loads it).

## 2. Pipeline (re-runnable, in this order)

```
node tools/map-export.js          # v1 index.html (read only) -> data/aurelith/geometry.json + export check E1-E3
node tools/md2json.js             # map.md + map_edits.md + geometry -> nations, states, legs, sea_zones, sea_legs, rivers
node tools/check-tables.js        # schemas + C1-C12
node tools/warmup.js [--years 60] # stage A run -> start*.json + WARMUP-REPORT.md (fails if not converged)
node tools/check-tables.js        # again, with start tables
```

## 3. Geometry export (`tools/map-export.js`)

Read `lon/v2/index.html` as text; take the generator block from `/* ---------- terrain ---------- */` (line ~2692) to the end of the state set-up (~2836); run it in `node:vm` with DOM stubs; seed 1847 (`sd`). Writes per alive state (`ST`, area > 300 px): `num` (v1 id), `seat: [lx, ly]`, `centroid: [x, y]`, `area`, `h`, `mtn`, `forest`, `moist`; `raster` = `sid` (Int16, 1000 x 640) run-length coded, base64; `rivers` = v1 river polylines.

| Check | Must hold, else exit 1 |
| --- | --- |
| E1 | 60 alive states; every `num` and name equals map.md s.7 |
| E2 | neighbour pairs = the 145 legs of map.md s.11 (as sets) |
| E3 | coastal flags = the 32 states with a sea zone |

## 4. Converted tables (`data/aurelith/`)

### 4.1 `nations` (10 rows)

map.md s.3 rows 0-8 plus a pseudo-nation row 9 `unclaimed` (issue D2): name "Unorganised territory", `playable: false`, `archetype: null`, `capital: null`, rate 1.0, silver standard, banking `banking.no_banking`, `economicSystem: economic_system.traditional_order`, other laws null, treasury 0.

| Field | Rule |
| --- | --- |
| `laws` | `{ <group>: <laws id> }` for the 17 groups of s.4, by slug match on step name; fixed map: Estates -> `land_tenure.estates_enclosure`, Free trade / Moderate / Protectionist -> `tariff.free_trade_0` / `moderate_10` / `protectionist_25`; unmatched name = converter error |
| `economicSystem`, `tariff`, `banking`, `monetaryStandard` | copies of `laws[...]` (P1-P3 readers) |
| `par0` | = `rate` (gold value of one unit, s.3 column "Starting rate") |
| `goldPar` | `rate` (gold, bimetallic standards) |
| `silverPar` | `rate x 15.5` (silver, bimetallic; overseas.md s.6 ratio 15.5) |
| `treasury` | s.3 £k ÷ `rate` (own currency). Example: Rosrosmark 400 ÷ 0.5 = 800 lantern |
| `compactRealm` | true for Cascoren only (s.12 row 10) |
| `playable` | true rows 0-8, false row 9; AI desks and the league skip `playable: false` |

### 4.2 `states` (60 rows; existing fields kept)

| New / changed field | Type | Rule |
| --- | --- | --- |
| `nation` | id | s.7; the 3 unclaimed -> `unclaimed` |
| `seaZone` | sea_zones id or null | slug of s.7 name |
| `people` | `{ <profession id>: heads k }` | s.8 per-state table (11 columns) |
| `slots` | `{ arable, forest, fish, cotton, rubber }` | the `known` levels of grain, timber, fish, cotton, rubber deposits |
| `deposits` | `[{ good, known, total, kind, reserve }]` | coal, iron, gold, silver, sulphur, oil; `kind` s.8.3; `reserve` s.8.3 |
| `irrigationMax` | 0-2 | `min(2, risks.drought)` PROV |
| `drainageMax` | 0-2 | 2 if terrain Wetlands, else 1 if `risks.flood >= 2`, else 0 PROV (no Wetlands state exists) |
| `isthmus` | bool | true on Arlunova only (Warm Gulf, shortest after-canal zone, overseas.md s.2) PROV, regional edit may move it |
| `fertility` | 0.7-1.3 | s.7 value (base); world keeps base + works (s.7) |

### 4.3 `legs` (145 rows; existing fields kept)

| Field | Rule |
| --- | --- |
| `needsPass` | s.11 "Pass needed" (19 legs) |
| `roadFactor`, `railFactor` | needsPass: **4.0 / null** (issue D1); else s.11 values |
| `length` | `d = |seat_a - seat_b|` (px); `length = round(clamp(d / mean_145(d), 0.6, 1.6), 0.1)` PROV (issue D8) |
| `river` | river id or null; `navigable` bool; `riverDir` +1 = water flows from -> to, -1 reverse: from the state with higher `h` to lower (geometry); map_edits may override |
| `canalSite` | null, or cost multiplier = `roadFactor` when `roadFactor <= 1.5` and not needsPass (68 legs) PROV; bill = the canal works type x multiplier (issue D9) |
| ~~`maxRail`~~ | Removed 16 Dec 2026 (Raymond): rail levels on a leg have no cap |
| `railLevels` | 0, except 1 on `elelard-halsund` and `ethay-wentaveck` (map.md open point 3(b): the Free City and Forge Kingdom lines) PROV |

### 4.4 New tables

| Table | Rows | Fields |
| --- | --- | --- |
| `sea_zones` | 6, ring order | `sunset_sea` (W) 0, `hoarfrost_sound` (NW) 1, `northern_reach` (N) 2, `amber_sea` (NE) 3, `warm_gulf` (SE) 4, `lantern_straits` (S) 5; `name`, `compass`, `ring` |
| `sea_legs` | 15 (pairs) | `from, to, sailWeeks = min(|ia - ib|, 6 - |ia - ib|)` (1-3) PROV (issue D5). Same zone: no sea leg (coast + coast only) |
| `rivers` | 5 + map_edits | `id, name, states` (source -> mouth), `mouth`, `seaZone`, `navigableLegs` [leg ids], `floodMonth` 3 (April) PROV |

### 4.5 Starting seed tables (inputs to the warm-up only; replaced by s.6 output)

| Table | Source |
| --- | --- |
| `seedBuildings` | s.9 levels; name -> type: Grain farm `farm`, Timber camp `timbercamp`, Fishing harbour `fishery`, Coal mine `coalmine`, Iron mine `ironmine`, Gold diggings `goldmine`, Cotton plantation `cottonp`, Rubber grove `rubberp`, Cotton mill `textile`, Furniture works `furniture`, Iron and steel works `steelworks`, Tool works `toolworks`, Wagon yard `wagonyard`, Port (sail) `port` (method `port.sailing_quays`), Trade centre `trade_centre`, Government offices `government_offices`, School `school`; Railway -> 0 except one `railway` level in Elelard and Ethay (the two lines of 4.3). Totals: farm 134, wagonyard 69, fishery 62, timbercamp 39, port 25, ... (C8) |
| money seeds | per state household cash `2.5 x W_s` (W_s = monthly wage income: Σ_p heads_{s,p} x 0.5 x wageMonth_p ÷ rate, Cottagers at the Farmhand wage, Gentry/Proprietors 0); owners `6 x Σ_s W_s` per nation; trader cash per P2 rule (10% of owners). All PROV: stage A rescales (s.6.3) |

### 4.6 Map checks (`tables/check.js`, error unless noted)

| id | holds |
| --- | --- |
| C1 | 60 states, 10 nations, 145 legs, 6 zones; every state `nation` resolves |
| C2 | Σ states.pop = 41,930; per nation Σ pop = s.3 People; per state Σ people = pop ± 6 (rounding) |
| C3 | every leg links two different states; no duplicate pair; every state degree ≥ 2 |
| C4 | leg terrain = rougher of its two states unless map_edits says so |
| C5 | needsPass legs: 19; road 4.0, rail null |
| C6 | coastal states 32 (zones 5/3/6/7/3/8); harbour 0 iff no zone; Cascoren 0 coastal |
| C7 | a navigable leg has both states on its river; `riverDir` ends each river at its mouth (warning) |
| C8 | seed levels ≤ slots / known deposit levels; port levels ≤ harbour cap 1/3/5; fishery only on coast |
| C9 | no rail on needsPass legs (the `railLevels ≤ maxRail` part was removed 16 Dec 2026) |
| C10 | every law id exists in `laws`; one step per group per nation |
| C11 | deposit totals (warning if changed): silver 8 states 5/13, gold 16 states 18/41, coal 203/272, iron 116/169, sulphur 22/40, oil 0/28 |
| C12 | start tables (s.6.4): every id resolves; Σ owners' held = stock; no NaN |

## 5. Hand edits (`map_edits.md`, PROV, map.md open point 4(b) "used in the build")

Format, one table per region: `| target (leg id or state id) | field | value | why |`. Fields allowed: leg `river, navigable, riverDir, terrain, roadFactor, railFactor, canalSite, length, maxRail`; state `harbour, seaZone, isthmus, deposits.<good>.total|kind`, rivers rows. Converter applies them after map.md and lists each in `CHECK-REPORT.md`.

First proposal (12 navigable legs; regional agents may add up to 3 more, target about 15):

| River | Legs made navigable | Note |
| --- | --- | --- |
| Armere (kept) | casarum-pelay, casarum-armark, pelay-armark | as map.md |
| Yorval (kept) | tirlunith-yorvalia | as map.md |
| Armere, plains branch (new) | casarum-quinvale, quinvale-osgarane, casarum-yorwenard, yorwenard-elen | through Ulith's plains |
| Southern river (new; name placeholder) | marvale-aldorith, aldorith-marane, marane-garbrisund | Joror; jorard-marvale stays not navigable (Highlands) |
| Halwater (extended) | marvale-halsund | Halsund mouth |

Also to confirm by hand: harbours (rule in map.md s.2), canal sites (4.3 rule), isthmus (4.2), hidden gold placement (deposit `total`), terrain of valley legs.

## 6. The 1836 start: warm-up tool (`tools/warmup.js`, R4 rule 11)

### 6.1 Stage A set-up

| Item | Setting |
| --- | --- |
| Tables | `data/tables/` + `data/aurelith/` with `seedBuildings`, no start tables |
| Sim | `createSim({ seed: 'warmup-1836', startYear: 1776, finance: false })` (credit-free) |
| Stages | real `STAGES` with `finance`, `investment`, `population`, `politics`, `ai` replaced by no-ops (labour from P4 on; prices, freight, trade, overseas on) |
| Fixed | population and people; laws; no techs; overseas `cycleOn = 0` (prices at reference); harvest quality 1 |
| Ledger | the default checks every week (a break stops the tool) |

### 6.2 Monthly capacity step (tool side, after a month-end week; `model4_scale.warm_adjust`)

For each building b in state s, except public buildings (`public: true`) and `railway`:

```
prof_b  = Σ_13w acct.profit ÷ max(1e-9, Σ_13w acct.wages)                 (tool keeps 13-week sums)
room_sp = clamp((0.96 x L_sp - J_sp) ÷ L_sp, -0.02, +0.02)                 L = labour force, J = filled jobs, profession p (P4)
room_b  = Σ_p staff_bp x room_sp ÷ Σ_p staff_bp                            staff of b's method
g_b     = 0.03 x clamp(prof_b, -1, 1) + (prof_b > 0 ? room_b : min(room_b, 0))
capacity_b = min(limit_b, capacity_b x (1 + g_b));  built_b = capacity_b
```

`limit_b` = slots / known deposit levels / harbour cap (4.2). Capacity is not money or goods: no payment, ledger unaffected. Per month a building moves at most -5% to +5%.

### 6.3 Yearly money rescale (week % 52 = 51)

`PI = Σ_{s,g} price x made ÷ Σ_{s,g} baseLocal x made` over the year (goods only). If PI is outside 0.97-1.03: every holder's cash in Aurelith (households, owners, treasury, traders, buildings) x 1/PI, and P4 wage levels x 1/PI (model3 rescale, ÷ 0.69 there). Overseas purses untouched. Booked by the tool as `injected` (report), not a game payment; the tool's money check is start + injected = end.

### 6.4 Convergence and freeze

Test at each year end from year 10; freeze after 2 passing years in a row; fail at 60 years with the 20 worst cells in the report.

| Test | Pass |
| --- | --- |
| price level | `|PI - 1| ≤ 0.03` |
| prices | every traded (state, good): `|mean_y - mean_{y-1}| ≤ 0.02 x baseLocal` |
| capacity | Σ |Δcapacity| over the year ≤ 1% of Σ capacity |
| jobs | every state: building-profession unemployment 2-8% |

At freeze (in order): (1) lots in transit land at their destination (owner: the trader; reported); (2) loan rebase (6.5); (3) write tables (all numbers 6 significant figures; ids, never indices):

| Table | Row id | Fields |
| --- | --- | --- |
| `startBuildings` | building id | `state, type, method, levels (= capacity), built, cash, held {good: qty}, sales, loan` |
| `startHouseholds` | `state:profession` | every per (state x profession) field P4 initialises from tables (heads, cash, wage, ...) |
| `startMarkets` | `state:good` / `state:service` | `price, lastPrice, store` / `price` |
| `startNations` | nation id | `ownersCash, treasury, traderCash, bankLoans` |
| `startFlows` | `from>to:good` | `qtyWeek` (P2 route seeds) |
| `startOverseas` | `region:good` | `pool, price, normal`; region `purse` |

Week resets to 0 in 1836; no rng state is kept (each game seeds its own). Run report: years to converge, PI, staff multiplier proposal (6.6), unemployment by state, top 20 price moves, injected money.

### 6.5 Loan rebase (RESULTS rule 8, PROV share)

```
bankLoans_n = 0.5 x D_n                         D_n = Σ cash of n's holders at freeze (own currency)
w_b = capacity_b x max(0, Σ_52w acct.profit_b)  private buildings of n only
loan_b = bankLoans_n x w_b ÷ Σ w                 (0 if Σ w = 0)
```

`initFinance` makes one `term` loan per `loan_b > 0`: principal `loan_b`, rate = bank rate + 2% + 4% x (1 - 60/100) = bank rate + 3.6%, 520 weeks, weekly principal `loan_b ÷ 520`; no cash moves (an old loan, its deposit already spent); the P3 start identity then gives vault gold = deposits + capital - loans. Report check: Σ yearly service (rate + 10%) x loan ≤ 50% of Σ yearly profit per nation, else warn.

### 6.6 Staff multiplier (issue D4)

If `buildings` has no staff multiplier when the tool runs, it starts with `STAFF_MULT = Σ_s Σ_p 0.96 x L_sp ÷ Σ seed staff units` over Farmhands, Hands, Operatives, Mechanics, Bookkeepers (one global number, 0.1 steps) and reports it as a proposal for `buildings.md`. Seed jobs today: Farmhands about 1,580 staff units (farm 134 x 9, timbercamp 39 x 7, cottonp 8 x 11) against 12,160k heads; Hands about 1,200 against 6,628k.

## 7. `createWorld` with start tables (no new stage)

Order: base arrays -> nation laws, `par0` -> `markets.base` (8.4) -> start tables overwrite (buildings from `startBuildings` in row order, held goods set through the stock helpers, `qty` = Σ held + store + trade held; prices, `lastPrice`, households, nations' cash) -> `initTrade` (routes from `startFlows`) -> `initFinance` (`bankLoans`, `loan`). Without start tables (test maps, stage A) nothing changes.

World state added:

| Field | Shape | Start |
| --- | --- | --- |
| `markets.base` | F64 state x good | `basePrice ÷ par0[nation(s)]` |
| `services.base` | (exists) | `basePrice ÷ par0` where the base is fixed |
| `states.fertility` | F64 state | row `fertility` (works add later, cap 1.6) |
| `states.reserve` | F64 state x good | deposits `reserve` (0 elsewhere) |
| `states.reserve0` | F64 state x good | same, never changes |
| `legs.passBuilt` | U8 leg | 0 |

`STATE_SHAPE_VERSION` stays 1 (no released v2 saves).

## 8. Runtime rules

### 8.1 Legs (`legs.js`, freight stage 3)

| Rule | Formula |
| --- | --- |
| pass | needsPass and `passBuilt = 0`: road 4.0, rail not allowed; `passBuilt = 1`: road 2.5, rail 3.5 (world.md s.1). Read in `legCost` (world-dependent), not baked into the static graph |
| sea hop | port a -> port b: coast 0.15 + `sailWeeks(za, zb) x 0.06` + coast 0.15 (steam 0.10 / 0.033); `sailWeeks` from `sea_legs`, 0 in one zone. Replaces `SEA_WEEKS_PER_HOP` |
| river | mode allowed on `navigable` legs; downstream (direction = `riverDir`) 0.25, upstream 0.40 |
| rail | capacity 100 x `railLevels`; no level cap (16 Dec 2026) |
| length | `freight = bulk x length x terrain x mode` (unchanged) |

### 8.2 Overseas legs

Unchanged (P2 reads overseas.md s.2 per zone). Zone ids now from `sea_zones`.

### 8.3 Reserves (production stage 1, inside the output step of a building whose type's limit says "reserve")

```
f      = min(1, 2 x reserve[s,g] ÷ reserve0[s,g])          (full until half is dug, then falls)
made   = min(planned made x f, reserve[s,g])
if reserve[s,g] - made < 0.01 x reserve0[s,g]: made = reserve[s,g]   (the tail is dug out; else it never ends)
reserve[s,g] -= made
```

`reserve0 = total levels x out_g x 52 x Y_g`, `out_g` = weekly output per level of the type's start method, `Y` (years at full 1836 levels) PROV: coal 150, iron 120, sulphur 80, oil 60, silver 40, gold lode 40, gold placer 8 (placer: 3-4 years full, then about -78% by year 10, world.md "about 70%"). `kind`: silver lode; gold placer if total ≤ 3, else lode PROV. Example: Halsund coal 12 x (19 x 12/52) x 52 x 150 = 410,400. A gold or silver find adds to `reserve` and `reserve0` (P6 / events). When `reserve` reaches 0: run 0. No money moves (output just stops); goods ledger unchanged (`made` is what was dug).

### 8.4 Local base prices (issue D3)

Every use of `goods.basePrice` in clearing (target, clamp 0.25-1.75, floors), services' fixed bases and the wage anchor read the local value `÷ par0[n]` (`markets.base[s,g]`, `services.base`, `WAGE_ANCHOR_MONTH ÷ par0`). `par0` is fixed at 1836; later moves of `par` change prices through trade, not the clamps.

## 9. Reason records and alerts

| When | Record |
| --- | --- |
| reserve below half (f < 1 first time) | `kind 'produce'`, actor `{type:'building', id}`, act `'depleting'`, target good, amount reserve, because `reserve_share` |
| reserve 0 | act `'exhausted'`, amount 0; alert `mine-exhausted` `{state, good}` |
| pass built | (P6 works) `kind 'freight'`, actor `{type:'leg', id}`, act `'pass'` |

The warm-up tool writes no game reasons; its report is `WARMUP-REPORT.md`.

## 10. Checks (owner's light rule: one year, one seed)

| # | File | Set-up | Expect |
| --- | --- | --- | --- |
| 1 | `tests/p8-map.test.js` | load `data/tables` + `data/aurelith` | C1-C12 pass; `legGraph`: 145 legs, 19 with rail NaN and road 4.0; navigable legs 12; ports 25 levels in 25 states |
| 2 | `p8_freight.json` | map aurelith, 1 week, print freight per unit | grain all road on dorlunholm-wenverith-osdunith-jorholm = 2.5 x L1 + 1.5 x L2 + 1.0 x L3 (= 5.0 at lengths 1, world.md); with rail on all three = 0.375 x L1 + 0.2125 x L2 + 0.125 x L3 (0.71); briay -> fenholm (amber, northern: 1 hop) by sail = 0.36; elelard -> halsund by sea (same zone) = 0.30; ulsund-jorard (needsPass) rail cost n/a, road 4.0 x L |
| 3 | `p8_start_year.json` | frozen start, 52 weeks, seed 1, default ledger | 0 ledger breaks; continent unemployment ≤ start + 3 points every month; PI at week 52 within 0.95-1.05 of start; `alerts.bank-failure == 0`; capacity closed (mothball + scrap) < 1% |
| 4 | `p8_seed_year.json` (diagnostic, not a gate) | seed tables, no start tables, same year | prints unemployment and PI; expected worse than #3 (R4: guessed start, 60% unemployment) |
| 5 | `p8_reserve.json` | one coal mine, `reserve = reserve0 = 10 x` its weekly output, run pinned 1 | (output 1/week, R0 10) made 1 in weeks 1-6, 0.8 in week 7, then x 0.8 a week (R = 4 x 0.8^(w-6)); week 23 digs the last 0.1126 (0.1126 - 0.0225 < 0.1 = 1% of R0); Σ made = 10 to 1e-9; run 0 from week 24; alerts `mine-exhausted == 1`; goods ledger holds |
| 6 | warm-up tool | `node tools/warmup.js` twice | converges ≤ 60 years; both runs write byte-identical start tables; reload check: `createWorld` with the start tables equals the frozen world on every field of s.6.4 (6 significant figures) |

Plus the build-plan checks of Phase 8 (full league, month budget 150 ms, download budget) after this.

## 11. Design issues found (choice made)

| # | Issue | Choice |
| --- | --- | --- |
| D1 | map.md s.2: a pass leg is road 4.0, no rail until a pass; s.11 and today's `legs.json` give the 19 pass legs Highlands 2.5 / 3.0, and `legs.js` lets rail run on them | converter writes 4.0 / null + `needsPass`; built pass 2.5 / 3.5 (world.md) |
| D2 | the 3 unclaimed states have no nation: `createWorld` throws; s.8 gives them all 11 professions but s.12 row 14 says "Cottagers and Hands only" | pseudo-nation row `unclaimed` (`playable: false`); keep s.8 people PROV, needs Raymond |
| D3 | starting rates 0.5-1.2, but base prices, the 0.25-1.75 clamp and the wage anchor are in £ for every currency: Rosrosmark (0.5) would hit its ceiling at 0.875 x base in gold | local base = base ÷ `par0` PROV |
| D4 | no global staff multiplier: seed jobs are about 13% of Farmhand and 18% of Hand heads; how Cottager plots share arable slots is not defined | warm-up proposes `STAFF_MULT` (6.6); farms limited by `slots.arable` only, plots not counted PROV |
| D5 | sea legs between zones are undefined (P2 uses 1 for every hop); overseas.md rows break the triangle rule on a ring (Hoarfrost and Lantern to the Old Realms 6 > 1 + 4 via the Sunset Sea) | ring of 6, 1 sail week a step, same zone 0 PROV; overseas.md weeks kept as written |
| D6 | world.md open point 1 says map.md still has v1 rail factors (it has v2); map.md s.12 row 6 says silver in 9 states (the table has 8) | text slips only; data follow the tables |
| D7 | harvest quality, wet / dry runs, blights and disasters (world.md s.5-6) are in no phase of the build plan | not in this spec; climate and risks are stored for them; needs a home (P4 or P8 events) |
| D8 | map.md has no leg length; world.md's worked route (5.0 -> 0.71) assumes 1.0 | lengths from seat distances, 0.6-1.6 PROV; checks use table lengths |
| D9 | works costs: world.md canal £600k-2,500k (v1 scale) against buildings.md's farm level about £661: a 1,000x scale gap | canal site stores a cost multiplier only; the bill belongs to the works type (P6) |
| D10 | only 4 navigable legs (map.md open point 4) | 12 by the 5 proposal; regional agents up to 15 |
| D11 | "one short railway" for the Free City and Forge Kingdom is per state in s.9, but railways are per leg | `elelard-halsund` and `ethay-wentaveck` 1 level PROV |
