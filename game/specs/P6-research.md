# P6-A spec: research, the tech tree, diffusion, unlock gates

> **Reconcile (specs/INDEX.md; overrides any line below):**
> - **R17** `tick.js` (politics slot: `roll` -> `runResearch` -> `runPolitics`), `initResearch` in `createSim` and the research `COMMANDS` are pre-wired in wave 0; no `tick.js` edit here.
> - **R25** `core/research/gates.js` is written by the lead in wave 0 from s.6 as it stands, then owned here. Without a techs table: `lawOpen`, `methodOpen`, `buildingOpen` (by `fromYear`) are open; `taxOpen` defers to `fiscal.testTech` (P5-budget); `centralbank.hasTech` unchanged (closed).
> - **R15** the `payAcross` edit and the fields `tradeMonth`, `tradeRing` are dropped: `tradeYear[n,m]` = Σ_g of `world.trade.book.year` (importer x exporter, gold value of **goods** trade, both directions summed as in s.3); interest and loans no longer count (D6 changed). Step 1 of s.4 is the wave-0 `book.roll`, which runs before this stage.
> - **R6** `research.lit[s]` stays as the stand-in and scenario knob; when `world.pop` exists it is refreshed at step 4 from `people.literacy` (heads-weighted over professions). Default 0.30 unchanged.
> - **R19** no `STATE_SHAPE_VERSION` bump and no migration (no released v2 saves).
> - `research.fund[n]` is written by P5-budget (EDUCATION line, `min(1, level)`); `diplo.pact` is 0/1 (P5-politics); `nations.patents`, `nations.pressFree` are P5-politics mirrors (R8).

Sources: `lon\design\drafts\v2\progress.md` s.2-4 (rules), `lon\design\tables\tech_tree.md` (ids, tiers, needs, unlocks, Exp. from; already converted to `data/tables/techs.json`, 124 rows), `lon\design\tables\buildings.md` (university, research laboratory, methods). Phase 1-3 contracts and `ARCHITECTURE.md` rules apply (dmath only, dense loops, typed arrays, reasons on change, money only through `pay` / `payAcross`). **P** = provisional choice made here (tune in build). Out of scope (part B): national paths, Verdict, difficulty, "invite engineers" / "send students abroad", method refits, the non-gate rule effects of s.6.3 (owners listed).

## 1. Files (builder creates / edits)

| File | What |
|---|---|
| `core/research/tree.js` (new) | static data derived once per `tables` (WeakMap cache, never saved): `baseCost[t]`, `needs[t]` (Int16 lists), `decadeYear[t]`, `expTypes[t]` (building indices + flags STEAM / BANK), `techsByType[ty]`, `neighbour` U8 nN×nN, `methodNeeds[m]` |
| `core/research/research.js` (new) | `initResearch`, `monthly(ctx)`, `rateOf`, `costOf`, `learn`, `refresh`, ledger check `RESEARCH_CHECK` |
| `core/research/gates.js` (new) | `knows`, `methodOpen`, `bestMethod`, `buildingOpen`, `lawOpen`, `taxOpen`, `shareLevel` (s.6) |
| `core/research/licences.js` (new) | order execution, lump sum and royalty payments (s.5) |
| `core/stages/research.js` (new) | `runResearchStage(ctx)` = `research.monthly(ctx)` |
| `core/tick.js` (edit, 2 lines) | politics slot: `run: runResearchStage` (Phase 5 later composes `(ctx) => { runResearchStage(ctx); runPolitics(ctx); }`, research first so a tech learned this month gates laws at once); `createSim` calls `initResearch(world, tables)` after `initFinance` (and when finance is off) |
| ~~`core/trade/tariffs.js` (edit, 1 line)~~ | dropped (R15): trade comes from `world.trade.book` |
| `core/commands/index.js` (edit) | add research `COMMANDS` (s.7) |
| ~~`core/state.js`, `saves/migrations.js`~~ | dropped (R19): no shape bump in waves 1-2 |
| `tools/scenario.js` (edit) | key `"techTable": "full"`: add `data/tables/techs.json` as `tables.techs` when the source has none (replaces `withGateTechs`); axis `tech` (ids like `T-25`); call `research.refresh` after the start block and after any `techs` / `set research.*` change; paths `research.<field>[<nation>][<tech>]` |
| `tests/p6-research.test.js`, `scenarios/p6_*.json` | s.9 |

Later hand-over (not part A code; note in the P3 file when it lands): `investment.buildable` should call `gates.buildingOpen` (today it requires **every** `unlockTechs`, wrong for university / sanitation_works / government_offices, see D11); new vintages take `gates.bestMethod`, not makeBuilding's lowest-order default. `centralbank.hasTech` reads the same `nations.tech` array: keep it.

## 2. World state (`world.research`, saved; nT = techs rows, 0 on the test model unless `techTable: full`)

| Field | Type / shape | Meaning |
|---|---|---|
| (`nations.tech`) | U8 nN×nT | **known** bit, owned by P3 `initFinance` (nations row `techs`); `initResearch` creates it only if absent. Never cleared |
| `prog` | F64 nN×nT | points already put into each tech (kept when the player switches) |
| `pool` | F64 nN | unspent points (only when nothing is researchable) |
| `queue` | I16 nN×4, -1 empty | study order; slot 0 is studied |
| `auto` | U8 nN, 1 | 1 = auto-pick when the queue is empty (P, until the Phase 7 AI) |
| `rate` | F64 nN | RP a week, this month |
| `src` | F64 nN×5 | weekly RP by source: 0 uni, 1 lab, 2 public, 3 press, 4 academy |
| `exp` | F64 nN×nT | experience E, 0..1 |
| `cost` | F64 nN×nT | effective cost now (0 if known); UI tech card and scenarios |
| `spread` | F64 nN×nT | spread discount after absorption (UI) |
| `lit` | F64 nS | literacy share 0..1, stand-in until Phase 4 (states row `literacy`, default **0.30**, P). When `households.literate` exists (Phase 4) research reads that instead |
| `extraUni` | F64 nN, 0 | university levels added by scenarios / tests (test model has no `university`) |
| `fund` | F64 nN, 1 | education funding share 0..1 (Phase 5 budget writes it) |
| `first` / `firstWeek` | I16 nT -1 / I32 nT -1 | first nation to **research** it and when (start techs and licences do not count) |
| `tradeMonth` | F64 nN×nN | gold value paid by row nation to column nation this month |
| `tradeRing` | F64 nN×nN×12 | slot = `date.month` |
| `tradeYear` | F64 nN×nN | Σ ring (rebuilt at month end) |
| `orders` | [] `{ nation, tech, seller, mode: 'sum'|'royalty', seq }` | licence orders waiting for month end |
| `licences` | [] `{ tech, buyer, seller, mode, week, until }` | `until = week + 520` (royalty only) |
| `royaltyMonth` | F64 nN | royalties paid by each nation this month (report) |

Constants (`research.js`, P unless marked): `TIER = {I:1500, II:2500, III:4000, IV:6000, V:9000, VI:12000}`, `MOD = {K:1.25, light:0.6, heavy:1.5}` (design), `EARLY = 0.10`/year (design), `UNI_RP = 4` (6 with S-ED4) (design), `LAB_RP = 3` (design), `PUB_STEP = 100000`, `PUB_KNEE = 2000000` (design), `PRESS_SHARE = 0.25`, `PRESS_S_PR3 = 1.5` (design ×1.5), `ACADEMY_RP = 2`, `EXP_MAX = 0.35` (design), `EXP_FULL = 40` levels, `EXP_LAG = 1/24` a month, `BANK_PER_LEVEL = 10000` money, `SPREAD_NB = 0.06`, `SPREAD_TRADE = 0.01 per 100000` gold value a year, `SPREAD_PACT = 0.04`, `SPREAD_CAP = 0.40`, `ABSORB_LIT = 60` (design), `DISC_CAP = 0.70` (design), `PAT_NONE = 1.5`, `PAT_STRONG = 0.5`, `PAT_YEARS_W = 780`, `PAT_STRONG_RP = 1.10` (design), `LIC_SHARE = 0.40`, `LIC_PER_RP = 3` money (design), `ROYALTY = 0.01`, `ROYALTY_W = 520` (design).

## 3. Formulas

**Research points (weekly rate R[n], computed at month end; the month adds `R × MONTH_WEEKS[month]`)**

| Source | Formula (RP a week) |
|---|---|
| universities | `Σ_b cap_b × fill_b × (UNI_RP or 6 if knows S-ED4) × (0.5 + 0.5 × fund[n])` over buildings of type `university` in n's states, plus `extraUni[n]` levels at fill 1. `fill_b` = Phase 4 staff fill, 1 until then. Linear fund rule is P (design: "underfunded give half") |
| laboratories | `Σ cap × fill × LAB_RP` over `research_laboratory` buildings |
| literate public | `L = Σ_s∈n pop_s × 1000 × lit_s` (pop in thousands, map.md). `L ≤ 2,000,000: L / 100,000`; above: `20 × sqrt(L / 2,000,000)` (Math.sqrt is exact; P reading of "square-rooted above 2 million": continuous at the knee) |
| press | if knows S-PR1 and Free press in force (`nations.pressFree?.[n] ?? 1`, Phase 5): `0.25 × public × (1.5 if knows S-PR3)` |
| academies | `ACADEMY_RP` per nation (P; great works add in part B) |

`R[n] = (Σ sources) × (1.10 if Patents = Strong)`. Patents step from `nations.patents?.[n]` (0 none, 1 registry, 2 strong; Phase 5), default 1. No hidden AI bonus.

**Cost of tech t for nation n** (snapshot at step 6; base = `TIER[tier] × Π MOD`, sums to 651,875 for the tree):
```
early  = 1 + 0.10 × max(0, decadeYear[t] - date.year)            // whole calendar years
dExp   = 0.35 × E[n,t]
raw    = Σ_{m≠n, knows(m,t)} ( 0.06·nb(n,m) + 0.01·(tradeYear[n,m] + tradeYear[m,n]) / 100000 + 0.04·pact(n,m) )
pat    = (1.5 if Patents(n) = none) × (0.5 if first[t]=h≥0, h≠n, Patents(h)=strong, week-firstWeek[t] < 780)
dSpr   = min(0.40, raw) × pat × min(1, litPct(n) / 60)               // litPct = 100 × L / (Σ pop × 1000)
cost   = base × early × (1 - min(0.70, dExp + dSpr))
```
`nb` = some leg (any mode) joins a state of n and a state of m (legs table, static). `pact` = `world.diplo?.pact[n*nN+m] ?? 0` (Phase 5). A licence holder of t ignores the Strong-patents halving (no-op: holding a licence means it knows t).

**Experience E[n,t]** (month end, before costs): `X = Σ cap_b` over buildings b in n's states with `type ∈ expTypes[t]` and **b runs `bestMethod(n, type)`** (the highest-order open method; types with no methods, or the test model, count every level); a state with ≥1 `research_laboratory` level counts its largest such building (cap ≥ 5) twice (P); flag STEAM ("any building on a steam method"): buildings whose method id contains `steam`; flag BANK ("bank loans"): `banks.loans[n] / 10000` (0 without finance). Unknown / "—" tokens: none (checker warning). `target = min(1, X / 40)`; `E += (target - E) / 24`. `initResearch` sets `E = target` (no warm-up at 1836).

**Spending (per nation, dense order; snapshot costs make it order-free)**
```
avail = pool[n] + R[n] × w
loop: if queue empty and auto: push argmin_t cost[n,t] over researchable t (ties: lower row) -> reason 'pick'
      if queue empty: pool[n] = avail; break                  // tree done or auto off: alert 'research-idle' once
      t = queue[0]; if known or needs not all known: shift, reason 'drop', continue
      need = cost[n,t] - prog[n,t]
      if avail >= need: avail -= need; prog[n,t] = 0; learn(n,t,'research'); shift; continue
      prog[n,t] += avail; avail = 0; pool[n] = 0; break
```
Researchable = not known and every `needs` known (any decade; early penalty only).

**Point conservation (check, tests only):** per nation per month `pool₀ + R×w = pool₁ + Σ_t(prog₁ - prog₀) + Σ_learned-by-research (cost − 0) + Σ_learned-by-licence prog₀[t]` (a licensed tech's sunk progress is dropped).

## 4. Month-end order (politics slot, `date.monthEnd`, before politics)

1. Trade: `tradeRing[.., month] = tradeMonth`; `tradeYear = Σ ring`; `tradeMonth = 0`.
2. Licence orders (s.5), in `seq` order.
3. Royalties for live royalty licences (s.5).
4. Sources -> `src`, `rate`.
5. Experience update.
6. Cost snapshot -> `cost`, `spread` (all nations, all unknown techs).
7. Spending (s.3), nations 0..nN-1.
8. `refresh`: recompute `cost` / `spread` with the new known bits (same E and trade), so paths and the UI show the post-learn state. `refresh` is also called by `initResearch` and the scenario tool.

`learn(ctx, n, t, how)`: set `nations.tech[n*nT+t] = 1`; if `how === 'research'` and `first[t] < 0`: `first[t] = n`, `firstWeek[t] = world.week`; reason + alert `tech` `{ nation, tech }`. Nothing else is written: every unlock is read live through s.6.

## 5. Licences (money: through `payAcross` only, no money made)

Command `buyLicence { tech, seller, mode }` only queues an order (commands never move money). At step 2:
- Reject (alert `command-rejected`, code) if: seller does not know t (`seller`), buyer knows t (`known`), buyer lacks a need (`needs`), seller's Patents = none ("your inventions earn nothing") (`patents`), `research.sells?.[seller] === 0` (`refused`; Phase 7 sets refusals to rivals).
- `sum`: price (gold value) `P = 0.40 × base[t] × 3`; buyer pays `amountFrom = P / par[buyer]`; reject `cash` if `treasury[buyer] < amountFrom`. `payAcross(ctx, TREASURY, buyer, TREASURY, seller, amountFrom)`. Then `learn(n, t, 'licence')`; `prog[n,t] = 0`.
- `royalty`: `learn` at once; push `{ until: week + 520 }`. Each month end while `week < until`: for every building b in buyer's states whose method's `needs` include t: `due = 0.01 × b.acct.revenue × w` (last week's revenue × weeks in the month, P reading of "1% of output"), `amt = min(due, max(0, b.cash))`; `payAcross(ctx, BUILDING, b, TREASURY, seller, amt)`; `royaltyMonth[buyer] += amt`.
Payer -> payee: TREASURY[buyer] -> TREASURY[seller] (fee to OWNERS[buyer] as Phase 2); BUILDING[b] -> TREASURY[seller]. Same currency rules, metal shipping and deposits as every `payAcross`.

## 6. What an unlock changes at run time (`gates.js`; tables stay read-only)

| Gate | Rule |
|---|---|
| `knows(world, tables, n, t)` | `nations.tech[n*nT + t] === 1` (id or index) |
| `methodOpen(n, m)` | `!openTech && (start || every needs known)`. The six `openTech` methods are never open (tech_tree op 5) |
| `bestMethod(n, type)` | open method of that type with the highest `order`, or -1 |
| `buildingOpen(n, type)` | `(row.start || knows(unlockTechs[0])) && (no methods || some methodOpen)`; `unlockTechs[1..]` of public buildings are public-method upgrades (D11) |
| public methods | university RP 4 -> 6 (S-ED4), Polytechnic (S-ED5, Phase 4 places); school Monitor (S-ED1) / Trained teacher (S-ED2) / Graded classes (S-ED6); hospital S-HE6, S-HE7; sanitation S-HE4, S-HE5, S-HE8; government offices S-AD7: consumers ask `knows` |
| `lawOpen(n, law)` | every `laws.needs` known; non-tech conditions (law in force, Leagues 40%, unused arable, literacy 30%) are Phase 5's |
| `taxOpen(n, tax)` | head, land: S-AD1; consumption, drawback: T-28; profit: T-36; income: T-42 |
| `shareLevel(n)` | 0; 1 T-31 (charters, stock exchange); 2 T-33; 3 T-37; 4 T-45 |
| central bank | existing `centralbank.GATE` (T-29, T-34, T-38, T-39, T-43, T-44, T-46) unchanged |
| rule effects | read live by their owners with `knows`: transport T-01/02/05/06/07/09/10/11/12/14/15/16/17/18/19/22 (`core/trade/legs.js`, `overseas.js`: the "Phase 6 adds the tech gate" notes; part B); information T-08, T-13, T-21, S-ST1, S-ST5 (traders, alerts; part B); P-03, P-19, P-11, P-15, P-17, P-35, P-43, T-25, T-27, T-32, T-37, T-40 (production / goods / finance; part B); S-HE*, S-ED*, S-LB*, S-AD6 (Phase 4); S-AD3/4/7, S-ID*, S-PR3 campaigns (Phase 5) |

## 7. Commands and reason records

| Command | args | Effect (applied at once, between weeks) |
|---|---|---|
| `researchQueue` | `{ ids: [≤4 tech ids] }` | replaces `queue`; unknown id or known tech -> reject `tech`; more than 4 -> reject `queue` |
| `setResearchAuto` | `{ on }` | `auto[n]` |
| `buyLicence` | `{ tech, seller, mode }` | pushes an order (s.5) |

Reasons (`kind: 'research'`, actor `{type:'nation', id}`, target `{type:'tech', id}`): act `learn` (amount = cost paid, because `experience` dExp, `spread` dSpr, `early` early-1, biggest first); `pick` (amount cost); `drop` (because `needs` or `known`); `licence` (amount money, because `seller` index, `mode`). Alerts: `tech` (learned), `research-idle` (once when the queue empties with auto off or tree done), `command-rejected`.

## 8. Checks against the design

| Check | Result |
|---|---|
| tree total and decades (tech_tree s.7.1) | recomputed from techs.json: 36,000 / 58,625 / 83,400 / 110,400 / 173,250 / 190,200 = **651,875** ✓; branch counts 45/42/37 ✓; every tier matches its decade; no need sits in a later decade; 1836 pool = 26 = every ★, no ★ needs a non-★ |
| leader (progress s.2) | 100 RP × 3,328 w = 332,800; ÷ 0.8 = 416,000 + 22,000 start = 438,000 raw. 1836-1866 = 288,425, leaves 149,575 of 1876's 173,250 (~16 of 18) -> ~107 techs ≈ 86% (design 104-106) ✓ |
| laggard | 35 × 3,328 = 116,480; ÷ 0.7 = 166,400 + 11,000 = 177,400 ≈ 1836-1856 (178,025) -> ~70 techs, 56% ✓ |
| sources vs 100 RP | 45 RP of universities = 7.5 levels at 6 RP (≤ 2 a state: OK). 35 RP of public needs L = 6.1 M literate under the s.3 rule: more than most full-map nations will have (largest 7.2 M people): see D3 |

## 9. One-year scenarios (map `test5`, `techTable: "full"`, seed 1, finance on, ledger `phase3`)

Common: no `literacy` on test5 states -> lit 0.30; A pop 2,700k -> L 810,000 -> public 8.1, +2 academy = **10.1**/wk; B 2,000k -> 6.0 + 2 = **8.0**/wk. Month-end weeks: 3, 7, 12, 16, 20, 25, 29, 33, 38, 42, 46, 51.

| File | Set-up | Expect |
|---|---|---|
| `p6_rp_basic` | `set research.extraUni[t5_a] = 5` (+20/wk -> 30.1); command `researchQueue t5_a [T-25]` | `research.rate[t5_a] == 30.1 at week 3`; `nations.tech[t5_a][T-25] == 0 at week 46` (Σ 1,414.7); `== 1 at end` (Σ 1,565.2 ≥ 1,500); `research.prog[t5_a][S-ED1] == 65.2` (leftover, auto-pick: S-ED1 is the first 900-RP light tech with no needs); B auto-picks S-ED1: `research.prog[t5_b][S-ED1] == 416` |
| `p6_early` | `startYear 1845`; `techs t5_a [S-ED1]`; extraUni 12 (58.1/wk); queue `[S-ED2]` | `research.cost[t5_a][S-ED2] == 2750 at start` (2,500 × 1.1); not known at week 46 (Σ 2,730.7); known at end (Σ 3,021.2); `research.prog` of the auto-picked tech == 271.2 |
| `p6_spread` | `techs t5_b [T-25]` | `research.cost[t5_a][T-25] == 1455 at start` (neighbour leg a2-b3: 6% × absorb 30/60); event week 0 `set research.lit[t5_a0..a2] = 0.6`: `<= 1410 at week 3` (absorb 1; the trade term can only lower it) and `>= 900` (40% cap); `research.cost[t5_b][T-25] == 0` |
| `p6_experience` | (farms count for P-33; A has 800 farm capacity ≥ 40 -> E 1) event week 0 remove `t5_a0:farm`, `t5_a1:farm`, `t5_a2:farm` | `research.cost[t5_a][P-33] == 975 at start` (×0.65); `== 996.875 at week 3` (E = 23/24); `≈ 1184.97 at end` (E = (23/24)^12 = 0.60007; tol 0.01); B unchanged `== 975 always` |
| `p6_licence` | `set nations.treasury[t5_a] = 5000`; `techs t5_b [T-25]`; command `buyLicence t5_a { tech: T-25, seller: t5_b, mode: sum }` | `nations.tech[t5_a][T-25] == 0 at week 2`, `== 1 at week 3`; `nations.treasury[t5_a] == 3200 at week 3` (1,800 = 0.4 × 1,500 × 3, par 1); `nations.treasury[t5_b] == start + 1791 at week 3` (FX_FEE 0.5%); `reasons.research >= 1`; ledger holds |

Tests (`tests/p6-research.test.js`): tree totals; gates on a hand-built tables fixture (methodOpen with two needs, bestMethod, buildingOpen for textile / cementworks / university, lawOpen for economic_system.mixed_economy); cost formula with each discount alone and the 70% cap; point conservation check over 24 months; save -> load -> 52 weeks hash equal with research on.

## 10. Design issues found and choices made

| # | Issue | Choice |
|---|---|---|
| D1 | progress s.4 lists **licences** under "discounts" but describes buying the tech | a licence gives the tech outright (lump sum or royalty); the cost card shows the licence price beside the cost. P |
| D2 | "full experience" and "levels running the previous best method" are not quantified | X = levels on the best open method; full at 40 levels ("forty steel works"); monthly lag 1/24; start at target. P |
| D3 | "1 RP per 100k literate, square-rooted above 2 M" is ambiguous, and 35 RP needs ~6 M literate, more than most full-map nations | `20 × sqrt(L/2M)` above the knee (continuous); leader public RP will run below 35%: tune in build with UNI_RP |
| D4 | learned societies and press (~20%) have no numbers | academy 2 RP + press 0.25 × public (×1.5 S-PR3). P |
| D5 | Patents None "+50%" vs the 40% spread cap; whose law halves under Strong patents | ×1.5 after the cap (max 60% × absorb, then the 70% total cap); the inventor's Strong patents halves everyone else's spread for 780 weeks; Patents None at the seller blocks licence sales |
| D6 | trade partners "per £100k of yearly trade": no bilateral tally exists; units: buildings.md says money is in thousands but quotes £ figures as game units | new `tradeMonth` hook in `payAcross` (all cross-border payments between Aurelith nations, gold value; includes interest and loans that go through it, P); £ figures here = game money units |
| D7 | "underfunded universities give half" | linear `0.5 + 0.5 × fund` |
| D8 | no research stage in `STAGES`; switching away from a tech is silent | runs monthly first in the politics slot; progress kept per tech; a queue of 4; auto-pick cheapest when empty (P until Phase 7) |
| D9 | "+10% per year early" | whole calendar years `decade − year`, no cap |
| D10 | `textile` and `woolmill` are start buildings with **no start method** (first methods need P-27 / P-29), but P-27 is not in tech_tree s.7.2's "every nation" set | existing start buildings keep their method; new ones need an open method. Recommend adding P-27 to every start set (Phase 8) |
| D11 | `buildings.unlockTechs` mixes the building gate with public-method upgrades (university S-ED4/S-ED5 as a start building; sanitation_works S-HE4/5/8; government_offices S-AD7); P3 `investment.buildable` requires all of them | gate = `unlockTechs[0]` for non-start rows only (s.6); P3 call to be switched |
| D12 | six `openTech` methods have no tech (tech_tree op 5) | never open until a tech is named |
| D13 | Phase 4 literacy not built; royalty "1% of output" | stand-in `research.lit` per state (0.30); royalty = 1% of revenue of buildings whose method needs the tech |
