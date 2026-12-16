# P9 spec: screens and teaching (the v2 interface contract)

> **Reconcile (specs/INDEX.md; overrides any line below):**
> - **Waves:** U0 + U1 start in wave 1 with P4-P6; screens read every phase field with `?.` (R8 absent rule), so they merge last in wave 1 and fill in as phases land; P4-P7 explain modules are wave 2.
> - **R31** this package owns `worker/*` including `host.js`; per-state people sums come from `people.stateSums(world)` (P4-labour), not from a P4 edit to `host.js`.
> - **R9** `ui/screens/cards.js` shows the one shared card store `world.events.cards` (send it in `lists` when it changes) and answers with `event_choose { card, choice }`; there is no other card command.
> - **R26** owed commands: bonds are P5-budget's `issue_bond { face, kind }` and `repay_now { amount }` (s.14's `issueBond` / `repayBond` dropped); budget, law, diplomacy and research commands use the names in P5-budget s.7, P5-politics s.12, P6-research s.7; setup is P6-paths `progress_setup` (`world.setup`).
> - Sources of the reserved snapshot fields (s.3.2): SP `pHead` = `households.heads`, `pJobless` = workers − `households.employed`, `pWage` = `labour.wage`, `pRealWage` = wage ÷ `households.cpi`, `pLiving` = `households.level`, `pLiteracy` = `pop.lit`, `pOpen` = `labour.openUp + openProd`; S `jobless` = `households.jobless`, `fed` = staple `markets.hhFill`, `disease` = `pop.cholera`, `literacy` = `people.literacy`, `births … migOut` = `pop.month`, `cityShare`, `rent` = lodging `services.price`, `housing` = `pop.places`; P5 `taxWeek`, `spendWeek` = `flows.*`, `works` = `fiscal.works`, `worksWeek` = `spendWeek[WORKS]`, `voice` = `politics.clout`, `mood` = `politics.mood`, `law` = `politics.law`, `relations` = `diplo.rel`, `unrest` = `politics.unrest`; P6 `rpWeek` = `research.rate`, `studying` = `research.queue[0]`, `studyLeft` = `cost − prog`, `standing`, `verdict` = `verdict.*`.

Scope: build_plan s.2 Phase 9. Sources: `lon\design\tables\ui_screens.md` (UI), `lon\design\tables\tutorial.md` (TUT), `lon\design\drafts\v2\aiui.md` Part 2 (AIUI), `lon\design\tables\names_audit.md` (NAMES), `lon\design\VISUAL-LANGUAGE.md` (VL), contracts `core/{market,trade,finance}/CONTRACTS.md` (C1, C2, C3), `ARCHITECTURE.md` (ARCH).
This spec is the UI contract: snapshot fields, detail/explain messages, components, per-screen acceptance. No new maths: every number shown is a world value or the output of an exported core helper. **PROV** = provisional choice made here.

## 0. Ground rules (all packages)

| # | Rule |
|---|---|
| R1 | Screens read only: worker snapshots (s.3), `detail` replies (s.4), and table JSON for **static labels only** (names, icons, categories, tech `needs` edges, law step names). Never a number the sim changes. |
| R2 | No screen computes its own version of a sim number. Derived display numbers (median, national being-built, ratios, ledger lines) are computed **in the worker** (`worker/*.js`, read-only on `world`, calling exported core helpers). |
| R3 | Worker modules never write `world`, never draw from `sim.rng`, never touch `world.alerts`. `hashWorld` must be identical with and without the UI attached (test T1). |
| R4 | Commands only through `IN.COMMAND` with existing handler names (s.8 "Cmd" columns). Unknown or owed commands render the button disabled with a `lock` + "not yet" chip, never a dead click. |
| R5 | Colour never alone: every `tn-pos/neg/warn/info/fame` element contains an icon, ▲/▼, +/−/±0, hatching/dots, or a band word. Enforced by `tone()` (s.6) and selfcheck S1. |
| R6 | Tooltip = one level, ≤ 12 lines. Click tooltip or underlined term → Explain drawer (pinned). Touch: tap shows, 2nd tap pins. |
| R7 | No new keyboard shortcuts. Only: Space pause, Escape close, ? / H help, V / Shift+V overlay cycle, + / − zoom, [ / ] prev/next own state, Enter/Space on a focused item. |
| R8 | Missing data (field absent because its phase is not built, or `null`): show `—` plus a neutral `lock` chip "not yet"; never `NaN`, `undefined`, `Infinity`, `null` text. |
| R9 | Names (NAMES 2.1/2.2, build_plan "Settled"): player text uses the right column. |

| Design word | Player text | Status |
|---|---|---|
| lens | **Overlay** | settled |
| interest group(s) | **Interests** | settled |
| production method | **Method** | settled |
| Homestead acts | **Settlers' grants** | settled |
| sphere / Spheres lens | **Orbit** / Orbits overlay | settled |
| situation | **Development** | settled |
| clout / clout ring | **Voice** / voice ring | PROV (NAMES rec.) |
| approval | **Mood** (Hostile · Angry · Uneasy · Content · Pleased) | PROV |
| prestige | **Standing** (laurel icon; token `--fame`) | PROV |
| decree | **Order** | PROV |
| sway | **Pull** | PROV |
| Ironman | **Sealed ledger** | PROV |
| era (tech) | **Decade** (1836 1846 1856 1866 1876 1888, from `techs.decade`) | settled |
| Policies (TUT ch6) | **Laws** board | fix |

## 1. Files and packages (one owner each; screens never import each other)

| Pkg | Owns (creates) | Edits | Test |
|---|---|---|---|
| U0 shell + kit (lead, first) | `index.html` (the game), `debug.html` (today's debug page moved, unchanged), `ui/app.js` (boot, router, speed, keys R7), `ui/store.js`, `ui/bus.js`, `ui/theme.css`, `ui/kit/{icons,fmt,tone,chips,table,spark,gauge,bar,tooltip,dialog,reasons}.js`, `ui/selfcheck.js` | `ui/debug.js` import path only | `tests/p9-kit.test.js` |
| U1 worker side (lead, first) | `worker/snapshot.js` (moves `buildSnapshot` + `tradeSnapshot` out of host.js, adds s.3), `worker/history.js`, `worker/detail.js`, `worker/explain/{prices,production,trade,money,index}.js`, `worker/why.js`, `worker/overlays.js` | `worker/host.js` (call them; DETAIL), `worker/protocol.js` (s.2), `worker/client.js` | `tests/p9-snapshot.test.js` |
| U2 top bar, alerts | `ui/screens/{topbar,alerts,toasts,log,gazette,cards}.js` | — | |
| U3 map | `ui/map/{map,geometry,overlays,legend}.js` | — | |
| U4 state + building | `ui/screens/{state,building}.js` | — | |
| U5 market | `ui/screens/{market,goodcard}.js`, `ui/kit/pricetip.js` | — | |
| U6 trade | `ui/screens/{trade,overseas}.js` | — | |
| U7 money | `ui/screens/money/{index,budget,debt,central,banks,currency,invest}.js` | — | |
| U8 politics | `ui/screens/{laws,interests,diplomacy}.js` | — | |
| U9 people | `ui/screens/{workforce,population}.js` | — | |
| U10 tech tree | `ui/screens/techtree.js`, `ui/screens/techlayout.js` (pure, Node-testable) | — | `tests/p9-techlayout.test.js` |
| U11 explain | `ui/screens/{drawer,why}.js` | — | |
| U12 tutorial | `ui/tutorial/{runner,chapters/ch1..ch9}.js`, `tutorial/ch<N>.scenario.json`, `tools/make-tutorials.js`, `data/tutorial/ch<N>.json` (generated) | — | `tests/p9-tutorial.test.js` |
| U13 end, setup, saves | `ui/screens/{verdict,paths,setup,saves,title}.js` | — | |
| Reviewer | read-only; runs selfcheck on every screen at week 400 | — | |

Order: U0 + U1 first (1 wave), then U2–U13 in parallel. Screen module interface (fixed):

```js
export const id = 'market';                       // router key
export function mount(el, ctx) {}                 // build DOM once
export function update(snap, ctx) {}              // called per snapshot while mounted; ≤ 4 ms
export function unmount() {}
// ctx = { store, me /*player nation index*/, send(cmd), detail(what, id, args) -> Promise<data>,
//         open(screenId, args), tip(el, explainId), pin(explainId), why(ref), bus, tables /*static labels*/ }
```

`ui/bus.js` events (tutorial and selfcheck read them; every screen emits its own): `open {screen, tab}`, `overlay {id, good?, ref?}`, `select {type, id}`, `tip {explainId}`, `pin {explainId}`, `crumb {length, last}`, `back {}`, `why {ref}`, `whyLink {ref}`, `command {kind, args}`, `preview {kind, id}`.

## 2. Protocol additions (`worker/protocol.js`, PROTOCOL_VERSION 2)

| Dir | type | fields | notes |
|---|---|---|---|
| in | `init` | + `nation` (player nation id; default the first nation), `envelope?` (start from a save: tutorial) | |
| in | `detail` | `what, id, args, reqId` | answered between weeks, in arrival order, before the next week runs; at most 20 queued (older dropped with `error` `busy`) |
| out | `ready` | + `me` (nation index), `static` (s.3.1), `month` (s.3.3, current), `history` (empty rings info) | |
| out | `snapshot` | + `arrays` s.3.2, `month` (only when `date.monthEnd`), `lists` (only when a list changed, s.3.4) | budget: build + post < 5 ms (hard 10) on full map |
| out | `detail` | `reqId, what, id, data` (s.4) | data plain JSON |

## 3. Snapshot contract

Axes: `C` = state×good (`s*nGoods+g`), `SV` = state×service, `N` = nation, `NG` = nation×good, `S` = state, `B` = building (list order), `SP` = state×profession (professions row order), `NT` = nation×tech, `NI` = nation×interest, `NL` = nation×law group, `NN` = nation×nation. Typed arrays transferred. "Phase" = who fills the world field; absent field → R8.

### 3.1 `ready.static` (once)
`ids` (existing: states, nations, goods, services) + `professions, interests, techs, lawGroups, buildingTypes, methods` ids; `goodsBase`, `stateNation`, `legs` (existing); `capital` (N: state index, from nations row); `nationColour` (from nations row or VL default); `geometry` (S: `{x, y, poly?}` from map table, test maps: generated grid); `regions` (existing).

### 3.2 `arrays` (weekly)

| Field | Axis | Type | Source (`world.`…) | Phase |
|---|---|---|---|---|
| existing (keep names) | | | price, lastPrice, band, supply, demand, fill, stock, store, made, spoiled, sPrice, sLastPrice, sBase, sBand, sSupply, sDemand, sFill, hhCash, ownersCash, treasury, econ, bCap…bShort | P1-2 |
| `used`, `hhFill`, `inTransit`, `shippedIn`, `shippedOut` | C | F64 | flows.used, markets.hhFill, stocks.inTransit, flows.shippedIn/Out | P1-2 |
| `sFloor` | SV | F64 | services.floor | P2 |
| `coming`, `pipeline` | C | F64 | invest.coming, invest.pipeline | P3 |
| `nComing` | NG | F64 | Σ_{s∈n} pipeline ÷ Σ_{s∈n} made (0 if made = 0 and pipeline = 0; `null`→NaN-free: write −1 = "new good, none made") | P3 (worker) |
| `conf`, `phase`, `panic`, `failures` | N | F64/I8/U8/I32 | banks.conf, phase (PHASE_IDS), panic, failures | P3 |
| `strain`, `freeze`, `noFail` | N | I32 | weeks left: max(0, banks.strainUntil − week), freezeUntil, noFailUntil | P3 (worker) |
| `deposits`, `loans`, `capital`, `foreignClaims`, `cbDebt`, `hoard` | N | F64 | banks.* | P3 |
| `metalValue` | N | F64 | (gold + silver × silverPrice) ÷ metalPar, own currency (same expression as check `bank-balance`) | P3 (worker) |
| `lendGrowth` | N | F64 | **owed by P3**: `banks.lendGrowth[n]` stored at month end (banks.js line ~661 computes it but does not store); until then absent | P3 |
| `bankRate`, `cbOn`, `rateTarget`, `limitFactor`, `ownersShare`, `lolrLent`, `cbGold`, `card` | N | F64/U8 | central.rate (or continent.rate when `!on`), on, rateTarget, limitFactor, ownersShare, lent, gold, card | P3 |
| `rateRule` | N | F64 | **owed by P3**: the AI desk's rule-of-thumb rate (AIUI s.5) stored each 4 weeks even under manual | P3 |
| `debt`, `revenueYear`, `outputYear`, `premium`, `serviceYear` | N | F64 | nations.* (bonds.js) | P3 |
| `par`, `standard`, `banking`, `goldNet` | N | F64/I8 | nations.par, standard, banking, goldNet | P2-3 |
| `tech` | NT | U8 | nations.tech | P3/P6 |
| `contRate`, `crisisCount` | scalar in `cont` (plain) | | continent.rate, continent.crisis.count | P3 |
| `bVintage`, `bArrears`, `bMissed`, `bMothballed`, `bClosed`, `bDebt`, `bRevenue`, `bWages`, `bInputs`, `bUpkeep`, `bDecay` | B | | building.vintage, arrearsWeek, missedMonths, mothballed, closed, Σ loan principal+arrears (worker), acct.revenue, acct.wages, acct.inputs, acct.upkeep, decayMonth | P1-3 |
| reserved P4 | SP | F64 | `pHead, pJobless, pWage, pRealWage, pLiving, pLiteracy, pOpen` (openings) | P4 |
| reserved P4 | S | F64 | `jobless, fed, disease, literacy, births, deaths, migIn, migOut, cityShare, rent, housing` | P4 |
| reserved P5 | N / NI / NL / NN / S | | `taxWeek, spendWeek` (N×line, line order = budget table), `works` U8, `worksWeek`; `voice, mood` (NI); `law` (NL step index), `campaign` (plain); `relations` (NN, −100..100); `unrest` (S) | P5 |
| reserved P6 | N | | `rpWeek, studying (tech index −1), studyLeft, standing, verdict` (N×6) | P6 |
| reserved P7 | — | | AI reason records already flow through `reasons` | P7 |

`reasons` (weekly, existing): the week's records, unchanged shape (ARCH s.6). `alerts` (existing).

### 3.3 `month` (plain, on month end; also in `ready`)
`banks: [{ n, health, cracks, capitalRatio (capital ÷ loans), minCapital (0.016 × deposits), badLoans12 (lossRing sum) }]` (health rule s.8 M4), `bonds: [{ id, issuer, kind, face, rate, start, term, holderType, holder }]` (own nation's + held by own banks), `sites: [{ id, type, state, nation, size, frac, weeks, age, stall, stuck, priority, want: {good: qty} }]`, `spread: { good: { max, min, median } }` (gold-valued, s.9.2) , `invest: { held: [...] }` (invest.held).

### 3.4 `lists` (only when changed)
`buildings: [{ id, type, state, method }]` (replaces ready.buildings; B axis order), `exceptions`, `overrides` (trade.exceptions / overrides as stored).

### 3.5 Worker history (`worker/history.js`; host memory, **not saved**, PROV)
52-week Float32 rings: price, sPrice, supply, demand, shippedIn (C/SV); conf, treasury, bankRate, lendGrowth, debt/outputYear (N). Yearly (64 slots): spread per good. Reason ring: last 4,000 records. After a load the rings restart; sparklines draw only the weeks held and say "since <date>". (Saving them is a later shape bump: owed, PROV.)

## 4. `detail` requests (`worker/detail.js`)

| what | id / args | data |
|---|---|---|
| `explain` | entry id (s.5) | Explain entry (s.5.1) |
| `why` | `{ref}`: alert index in history, `explain:<id>`, or `reason:<week>:<i>` | Why trail (s.7) |
| `series` | `{field, axis, index \| indices[], weeks ≤ 52}` | `{ fromWeek, values: number[][] }` from history |
| `overlay` | overlay id + args (s.9) | per state `{ v, band, label, mark }` |
| `building` | building index | record copy (held by goods order, inFill, loans list, owners) |
| `state` | state index | per-tab lists for the state view (buildings, sites, top goods) |
| `route` | route key | route record copy (C2 shape) |
| `preview` | `{kind, args}` (s.8 "Preview") | first-order lines (s.5.3) |
| `tech` | tech id | unlocks, who knows it (NT), cost entry (P6) |
| `reasons` | `{actor?, target?, kinds?, from?, limit ≤ 200}` | records from the reason ring |

## 5. Explain entries

### 5.1 Entry shape (all areas)
```js
{ id, title, icon, unit: 'money'|'pct'|'qty'|'ratio'|'weeks', value,
  lines: [{ key, label, icon, value, sign: +1|-1|0, link?: explainId }],   // Σ sign*value === value exactly
  spark?: { field, axis, index }, links: [explainId] (≤ 3), hint?: string, bandBar?: {lo, hi, floor, ceil, at} }
```
Exact-sum rule: the worker computes all lines in full precision; the **last** line is the residual (`value − Σ others`) with a named key (never hidden). The kit formats to display precision; if Σ displayed parts ≠ displayed total, the kit adds a `rounding` line = displayed total − Σ displayed parts (only ever ≤ half the last digit × n lines). The kit test (T-K2) pins this.

### 5.2 Entries with data now (P1-P3). Ids: `<kind>:<args…>`.

| Entry id | value | lines (in order; last = residual) | links |
|---|---|---|---|
| `price:s:g` importing (largest-flow live route into s, dst = s) | price[s,g] | source price × fx (`r.srcPrice`·`r.fx`, flag of src) · freight (`r.freightUnit`, mode icons `r.modes`) · tariff (`r.tariff`) · export subsidy (−`r.subsidy`) · traders' margin (`r.margin`) · **above landed cost** = price − `r.landed` (residual; label "below landed cost" when < 0) | `price:src:g`, `route:key`, `tariff:n:g` |
| `price:s:g` exporting (largest route out of s) | price[s,g] | buyer's price ÷ fx (in s money) · − freight · − tariff · − traders' margin · **gap** residual | `price:dst:g`, `route:key` |
| `price:s:g` no route in or out | price[s,g] | "Made and used here: no freight" · last week `lastPrice` · change (residual, ▲/▼; sub-line buy `demand` vs sell `supply`) | `ration:s:g` if band = +1 |
| `sprice:s:k` (service) | sPrice | last week · change (residual); floor line `sFloor × sBase` with "running below cost" when sBand = −1 | |
| `ration:s:g` | fill[s,g] | orders `demand` · filled `fill×demand` · rule word by `econ` (Traditional / highest bidders / plan order) | Laws (econ) |
| `glut:s:g` | stock change into stores/held this week | supply − sold (residual) | |
| `tariff:n:g` | tariff per unit on the largest route into n | national level (`tariffLevel`: 0/10/25%) or exception kind × border value (`r.border`) | |
| `bprofit:b` | acct.profit (week) | revenue · − wages · − inputs · − upkeep (wrench) · **other** (residual: interest, taxes, covers) | input `price:s:g` per input |
| `buse:b` | run × min input fill | run (planned) · input fill per slot (`inFill`) · result | worst input price |
| `decay:b` | capacity lost this month (`decayMonth`) | capacity × (1 − run) × DECAY (0.004; works 0.0025, `isWorks`) × weeks/month; year if idle: 1 − (1 − DECAY)^12 (0.4% → 4.7%; 0.25% → 2.96%) | |
| `bond:n` (rate of a new bond) | bankRate + premium | bank rate (or continent rate) · base 0.5% · debt level · past default · low confidence · standard (gold −0.5% / paper +1.5%) · debt step (residual = `nations.premium − Σ`, should be 0) — parts from exported `riskPremium(...)` | `debt:n`, `cb:n` |
| `debt:n` (gauge) | debt ÷ outputYear | debt · ÷ yearly output; marks 0.5, 0.8 | |
| `conf:n` | conf | target drivers from the latest `bank` `phase`/`panic` record `because` (conf, lend_growth, loss_share) + bank rate vs `rateRule`; floor 20 line after a panic | `phase:n` |
| `phase:n` | phase | phase rule (`phaseOf` text: Panic if panic; Depression while conf < 40 not rising; Overheating > 15%; Recovery after Depression < 5%; Expansion 5–15%) with today's conf and lendGrowth | |
| `health:n` | health word | capital · ÷ loans = ratio vs 8% yardstick · minimum 1.6% of deposits · bad loans 12 months | |
| `crisis:n:card` | cut share (fail) / treasury cost (bailout) | fail: `failureCut(capital, deposits)` (cap 30%) and owners' recap to 1.6%; bailout: −capital paid by treasury; lend: LOLR need; suspend: gold kept — each from exported helpers | |
| `fx:n:m` | `fxRate(n→m)` | par n · par m · fee `FX_FEE` | |
| `gold:n` | metal change 13 weeks | goldNet (trade) · mined · LOLR · residual | |
| `coming:n:g` / `coming:s:g` | nComing / coming | pipeline · ÷ output; mark `INVEST.DEMAND_GROWTH` (3%) | sites making g |
| `project:site` | expected return | from its `invest` `build` record `because` (expected_return, hurdle, profit_trend, coming_share, shortage_cut, conf) | |

Entries owned by later phases (reserve the ids; each phase writes its explain module in `worker/explain/` with its stage): P4 `wage:s:p`, `realwage`, `jobless`, `moves`, `needs`, `literacy`, `deaths`, `fed`, `disease`, `rent`, `migration`; P5 `balance:n`, `cashband:n`, `taxrate:n:tax`, `spend:n:line`, `works:n`, `voice`, `mood`, `wants`, `campaign`, `unrest:s`, `lawstep`, `relations`, `pull`, `answer`; P6 `rp:n`, `techcost:n:t`, `verdict:n:m`, `standing`, `gap:p`.

### 5.3 Previews (PROV): first-order exact lines, no ranges
Ranges ("lending ▼ 6–10 points") need a forecast engine the design does not specify. Phase 9 previews show only what an exported helper gives exactly, plus the design's fixed honest line:

| Preview | Lines |
|---|---|
| bank rate r→r' | new loan rate `loanRate(r', conf)` vs now ▲/▼; time to reach it (0.5 point per 4 weeks); fixed line "Steers prices and the currency; little effect on how deep a slump goes"; jobs "≈ no clear change" |
| lending limit f→f' | lending room now vs `lendingRoom({... capitalRatio: 0.08 × f'})` ▲/▼; fixed line "Fewer bank failures when the boom ends" |
| owners' share | share of new building borrowed 1 − share; fixed line |
| bond issue A | rate `bondRate(bankRate, riskPremium(debt + A, ...).total)`; debt gauge after; crosses 0.5/0.8? |
| tariff exception | landed cost now vs `landedCost(... tariff')` on the largest route; "home price ▲ up to" min(new landed, ceiling) − price |
| crisis cards | `crisis:n:card` entries |
Forecast ranges: owed, open (designer).

## 6. Visual kit (`ui/kit/`)

| Module | Contract |
|---|---|
| `tone.js` | `tone(kind, {icon?, sign?, word?})` → class + required pair; throws in dev if no pair (R5). Kinds: pos, neg, warn, neutral, info, fame. Tokens from VL a); add `--ph-*` = recovery `--info`, expansion `--pos`, overheating `--warn`, panic `--neg`, depression `--neg` (AIUI s.3), `--pf-*` 11, `--ig-*` from interest_groups table colours. |
| `fmt.js` | money `£` + 2 dp under 10, 0 dp ≥ 1,000 with `k`/`M` (one rule everywhere); pct 0 dp (1 dp under 10%); signs: `+`, `−` (U+2212), `±0`; arrows ▲▼ ▶; never prints NaN (→ `—`). |
| `move(now, before, upIsGood?)` | arrow + signed %; neutral colour for prices (UI 0.1); `upIsGood` true/false gives pos/neg tone. |
| `band(r)` | r = price ÷ reference: cheap < 0.75 ≤ low < 0.9 ≤ normal < 1.15 ≤ high < 1.3 ≤ dear; `--px-*` + word + ▲/▼ (▼ for cheap/low, ▲ for high/dear). Boundaries: left-closed. |
| `icons.js` | id → art manifest image (48/96) else inline SVG symbol else Unicode glyph with `aria-label`; registry marks `missing` (selfcheck lists them). Sets: goods (`goods.icon`), buildings, professions, interests, phases (bandage, up-arrow, flame, broken-bank, cracked-coin), freight modes, exception kinds (shield, push-arrow, barred-gate), overrides (crossed-export, padlocked-crate), lid, pallet, crane, wrench, gear-run/short/idle, hard-hat, shovel-rail, life-ring, lock, timer, warning, check, cross, info, rp, laurel (Standing), why (magnifier on chain), 7 overlay groups. UI s.21 list is the art order. |
| `reasons.js` | `(rec, ctx) → { icon, text, tone }` for every kind/act in C1 s.6, C2 s.6, C3 s.8 (list in T-K3); unknown → `info` icon + "<kind> <act>" (never blank). |
| `gauge.js`, `spark.js`, `bar.js` | credit dial (0–100, floor notch 20 greyed while `panic`, strain triangle when `strain > 0`); sparkline (stroke `--px-*` of the latest band); two-tone supply/demand bar; capacity bar with hatched lost part (built − capacity). |
| `tooltip.js` | one level, ≤ 12 lines, built from an Explain entry (`lines` ≤ 8 shown, rest "… in the drawer"); click → `ctx.pin`. |

## 7. Explain drawer and Why? trail (U11; UI s.16, AIUI s.9)

- Drawer: right side, stays open while running; breadcrumb of entry ids (max 8; back arrow pops); each entry renders lines, band bar, sparkline (`series`), ≤ 3 links, hint. Re-requests its entry each week while open (live).
- Why trail data: `{ links: [{ week, icon, label, value, unit, ref }], also: [...], stop: 'event'|'decision'|'law'|'start'|'depth' }`, newest first, ≤ 5 links.
- Walk (in `worker/why.js`): from the start quantity take its contributors over the window (4 weeks for prices, 13 for money), follow the largest by |share|; list others with share ≥ 20% of the effect under `also`; stop at a reason record that is a decision (`invest build/hold`, `central *`, `bond *`, crisis card command, `trade route/blocked`, P5 laws, P7 `ai`) or at depth 5.
- Contributor rules now (others registered by their phase with `registerWatch(id, fn)`):

| Quantity | Contributors (share of the change) | Next link |
|---|---|---|
| price s,g | Δln demand vs −Δln supply over 4 weeks; split supply into made (buildings in s) and shippedIn | made ↓ → building with `produce cut/short` or `decay` record, else its worst input `price`; shippedIn ↓ → route `stop/cut/blocked` record |
| building use | worst input fill | `price:s:g` of that input |
| conf n | loss_share, profit surprise, contagion (from `bank` records' `because`) | largest `default bankrupt` record in n within 52 weeks → that building's `bprofit` → its main output price |
| alert `panic`/`bank-failure`/`strain` | same as conf n | |
| alert `tax-crisis` | debt Δ vs output Δ | `bond issue` records |
| alert `gold-drain` | goldNet vs mined | largest import routes |

## 8. Screens (UI s.1 inventory; acceptance G1–G6 apply to every screen)

Generic acceptance (selfcheck `?selfcheck=1`, run on mid12 at week 400 and on test5 at week 52):
G1 opens with no console error; G2 `innerText` has no `NaN|undefined|Infinity|null|[object`; G3 every toned element passes R5; G4 at 1280×800 no element with content is clipped (scrollHeight within its scroll container) ; G5 update ≤ 4 ms per snapshot, no frame > 100 ms at top speed (PerformanceObserver longtask); G6 every number has a unit icon or unit word and an Explain id (tooltip opens) or is a plain count.

| # | Screen (pkg) | Reads | Components | Actions → Cmd | Specific acceptance |
|---|---|---|---|---|---|
| T1 | Top bar (U2) | date, treasury, conf/phase/strain/panic, bankRate; P4 jobless/fed; P5 voice/mood, works; P6 rpWeek/studying, standing | date+speed, treasury (weekly Δ ▲/▼ from history), credit dial, voice ring, research, Standing, jobless (badge shovel-rail when `works`), food | speed (protocol `run`/`step`); each item opens its screen | dial phase word+icon equals `PHASE_IDS[phase]`; strain triangle iff `strain>0`; floor notch grey iff `panic` |
| T2 | Map + overlays (U3) | `overlay` detail; geometry | s.9 | click state → State view; right-click menu (build, guarantee, Why? unrest) | every overlay has a legend naming each colour/symbol and a compare line |
| T3 | State view, 6 tabs (U4) | `state` detail; C/SV/S/SP arrays | Overview, Markets, Workforce, People and city, Buildings, Land and works | guarantee supply → `override {kind:'guarantee', state, good}`; ban export → `override {kind:'export_ban', good}`; store order → `set_store_order` | opens on last tab used; foreign state read-only with diplomacy block (P5) |
| T4 | Building page (U4) | `building` detail; B arrays | profit ledger `bprofit`, use `buse`, staff (P4), idle chip with `decay` timer, capacity bar, method cards (profit per method at local prices: **owed P1 helper** `methodProfit(tables, world, b, method)`), loans, owners | change method, subsidise, guarantee, expand: owed (P5/P6 commands) → disabled R4 | idle share > 0 ⇒ `--warn` "idle" + timer; lost capacity hatched with "−x%" |
| T5 | Market view + good card + price tooltip (U5) | price/band/supply/demand/stock/store at capital and national sums; `nComing`; `series` 26 w; imports/exports = Σ shippedIn/Out over own states | rows by category (goods then services, table order); filters short/glut/export/import; crane "+x% coming" red ▼ when nComing > `INVEST.DEMAND_GROWTH` | tariff exception → Trade; ban export; guarantee | every price cell has tooltip = `price:capital:g`; good card top-5 dearest/cheapest from `overlay prices` |
| T6 | Trade (U6) | `trade` section (existing), `exceptions`, `overrides`, `tariffWeek`, `subsidyWeek` | By good, Routes (20 largest by flow×landed), Tariff panel, Overrides, Best savings (P6/P7: owed, show `lock`), Agreements (P5) | `setTariff {level}`, `tariffException {good, kind}`, `override {...}` / `{cancel}` | route row text from its `trade route` reason; preview before every exception |
| T7 | Overseas (U6) | `continent.overseas` via `detail` `overseas` (price, normal, purse, glut) | 4 region cards; emigration panel (P4) | — (buy abroad etc. owed) | appetite > 100% ⇒ `--warn` + "sagging" |
| T8–T13 | Money, 6 tabs (U7): Budget (P5 data), Debt, Credit and central bank, Banks, Currency, Investment | N arrays, `month.bonds/banks/sites`, `invest.held` | Debt gauge (s.8 M1), credit dial large + cycle chart (history conf; panic pins from `bank panic` records; continent crisis pins from `crisis` records), tool rows by tech gate (`lock` + tech id: rate T-29 with `cbOn`, LOLR T-38, limit T-44, owners' share T-44 under "More tools"), banks table, crisis cards | `setBankRate {rate}`, `setLendingLimit {factor}`, `setOwnersShare {share}`, `crisisCard {card}`, `suspendGold`, `setForeignLimit`, `capitalControls`; `{auto:true}` checkbox; bond issue / repay / print: owed (P5) | header line "Fewer bank failures, smaller panics. For jobs in a slump, use the works programme (Budget)."; crisis cards shown iff `panic==1 && card==0`; card lines from `crisis:n:card`; "if no card is played, the banks are let fail" |
| T14 | Laws board (U8) | P5 `law`, campaign; table laws (17 groups, steps, stances) | rows, stance dots per Interest (icon + ▲/▼/·) | P5 commands | Joint-stock and Taxation pointer to Tech tree |
| T15 | Interests (U8) | P5 voice, mood | 6 cards (table colours) | P5 | marginal (< 5% voice) dimmed with word |
| T16 | Workforce (U9) | P4 SP arrays | 11 rows (table order) | P4/P5 | Cottagers + Servants extra lines |
| T17 | Population (U9) | P4 S arrays | | P5 orders | famine: fed < 0.8 for 8 weeks ⇒ `--neg` + warning |
| T18 | Tech tree (U10) | `tech` NT, P6 rp/studying | s.10 | P6 `research {tech}` / `queue` | 124 nodes, every `needs` edge drawn |
| T19 | Diplomacy (U8) | P5 relations; reasons ring (Recent moves: last 20 per nation via `reasons {actor}`) | matrix, nation card | P5 | private plans `lock` "Plans: unknown (no pact)" |
| T20 | Drawer + Why (U11) | s.5, s.7 | | | sums exact (T-K2); trail ≤ 5 links |
| T21 | Alerts bar, toasts, log, Gazette (U2) | `alerts`, `reasons` | severity red (`--neg`+warning) / amber (`--warn`+timer) / blue (`--info`+info); ≤ 5 red; duplicates grouped by kind; ≤ 3 lever buttons (open screen + highlight; never act) | snooze (right-click) | every alert kind in C1–C3 has a text + lever map; Gazette yearly from reasons + crisis records |
| T22 | Event + crisis cards (U2) | alerts `panic`, `bank-failure`, `tax-crisis`; P5 events | medallion, Why?, 2–4 options with effect chips | pause rules: panic, default, famine, revolution pause (host `run {speed:0}`) | |
| T23–T25 | Verdict, paths, setup (U13) | P6 verdict/standing; difficulty table | | new game → `init` | |
| — | Saves (U13) | `save`/`load` (saves/ IndexedDB, 20 slots + rolling autosave) | slot list | | v1 save refused with ARCH s.9 message |

Money details (fixed here):
- M1 Debt gauge: x = debt ÷ outputYear (outputYear 0 → `—`); x < 0.5 neutral; 0.5 ≤ x < 0.8 `--warn`+warning "bonds get dearer"; x ≥ 0.8 `--neg`+warning "tax crisis risk"; ▲/▼ = x now vs history 52 weeks ago.
- M2 Debt service share = serviceYear ÷ revenueYear: > 25% warn, > 40% neg (BOND.DEFAULT_SERVICE).
- M3 Cash band (P5): 13–26 weeks of spending × archetype factor; outside ⇒ `--warn`.
- M4 Bank health (PROV, one banking sector per nation): **Failing** = capital < 0; **Rebuilding** = `freeze > 0` (26 weeks after a failure); **Weak** = capital < 1.6% × deposits; **Stretched** = capital < 8% × loans or lending room < 0 (`calling`); else **Sound**. Cracks 4/3/2/1/0 in that order; tones neg+warning, info+timer, neg+warning, warn+word, pos+check.

## 9. Map overlays (U3; UI s.3, AIUI s.8)

### 9.1 List, groups, cycling
24 overlays in 7 groups exactly as UI s.3.1 (Spheres renamed Orbits). V = next overlay in the current group (wraps); Shift+V = first overlay of the next group (PROV, UI open point 2 rec.). Overlays whose data phase is not built are listed with `lock` and skipped by V. Data now: Political, Terrain, Resources (deposits from states table), Prices, Freight, Shortages, Flows, Confidence, Industry (idle filter), Railways (legs.railLevels).

### 9.2 Prices overlay (exact)
- Args: `good`, `ref` = `median` (default) | `capital`.
- Worker: p′ₛ = price[s,g] × fxRate(nation(s) → me) (player money). Market states M = { s : supply[s,g] + demand[s,g] > 0 }; others → `band:'none'`, grey + "—" + "no market".
- median: sort p′ over M; |M| odd → middle; even → mean of the two middle. rₛ = p′ₛ ÷ median. capital: rₛ = p′ₛ ÷ p′(capital(me)); if the capital has no market → fall back to median with a note.
- Colour `band(rₛ)` (s.6); mark: band[s,g] = +1 → diagonal hatching + lid; −1 → dots + pallet. Label at close zoom: p′ₛ and ▲/▼ % vs reference (neutral).
- Header: "<Good>: continent median £m · spread max/min = k× (▲/▼ from k₀× in <year−10>)" with k from `month.spread` (gold-valued, i.e. p × par-to-gold) and k₀ from the yearly history (shown only when held). Foreign states note "converted at today's rates".
- Hover: price tooltip `price:s:g`. Click: State view Markets tab on g.

### 9.3 Other overlays with data now
Freight: per state the service price `sPrice[s, k]` for k ∈ {haulage, railfreight, shipping} (toggle), light→dark with £ label; legs drawn by mode, width ∝ `legs.used` total, "below cost" `--warn` mark where `sBand = −1`. Shortages: good icon with fill % on cells with band = +1; food/fuel (`goods.need` staple/energy) red ring + warning; hard-hat where `invest.held` names the good as shortage. Flows: arrows src→dst of routes, width ∝ flow × landed, good icon head, ship for sea. Confidence: nation tint by phase + phase icon on capital; broken-bank pin if a `bank fail` record in 52 weeks.

## 10. Tech tree (U10; UI s.14)

- Layout (`techlayout.js`, pure): columns = 6 decades (`techs.decade`), lanes = branch P / T / S in that order, rows inside a lane = `strand` in first-appearance order of the table; nodes in a (lane, strand, decade) cell stacked by table order. Output `{ nodes: [{id, x, y, w, h}], edges: [{from, to, points}] }` with orthogonal elbows; edges = every id in `needs` (cross-lane allowed).
- Node: icon, name, cost (P6 `techcost`, else tier label I–VI + K/light/heavy), state: Known (`tech`=1: check + pos), Studying (rp + info + bar), Available (all needs known), Locked (lock + neutral), Queued (queue + n). "Ahead of its time" warn + timer when studying year < decade (P6 cost line).
- Unlock icons under node from `unlockIds` (methods, buildings, law steps; taxes T-36/T-42; joint-stock T-31/33/37/45; CB tools T-29/38/44).
- Hover a node: light its whole `needs` chain back and forward. Rival flags: nations with `tech`=1.
- Acceptance: T-L1 124 nodes, 0 overlaps; every `needs` id is an edge; edges never go right-to-left (a need's decade ≤ the tech's; table checker owns that).

## 11. Tutorial (U12; TUT, AIUI s.13)

Machinery: each chapter = prepared world (scenario-format file `tutorial/ch<N>.scenario.json` on the Aurelith map, `nation: cascoren`) → `tools/make-tutorials.js` runs the scenario tool's change blocks to week 0 and writes a save envelope `data/tutorial/ch<N>.json` → the runner starts it with `init {envelope}`. Steps tick on bus events and snapshot predicates; "Show me" ring = CSS spotlight on a selector; skip = `step {weeks:13}` (one per chapter, two in 5, 8, 9 per TUT/rule 5 — TUT ch5 allows two: kept); success card with before/now table (snapshot values at step 1 vs now) and "What you learned". Player's own save untouched. Chapter files export `{ id, title, steps:[{id, card, showMe, tick(ctx)}], skips, success:{check(ctx), table}, learned }`. Card numbers are **live** (read from snapshot/explain), the TUT numbers are set-up targets.

| Ch | Needs | Tick predicates (bus / snapshot) | Explain step | Set-up fixes |
|---|---|---|---|---|
| 1 Feed your people | P1-3, Aurelith loads | overlay {prices, grain}; tip `price:jorosum:grain`; pin same; command build ×2 farm (owed P5/P6 `build`); crumb length 2 | `price:jorosum:grain` → link freight `route` | ledger "£0.04 rounding" is really margin + gap: card shows live "traders' margin" and "above landed cost" lines |
| 2 Resources and mines | same | select garranova; open state Buildings; build coal mine; pin `price:garranova:coal` (exporting form); back | back arrow used | Garranova–Jorosum is **one Hills leg** (map.md), not 4 hops: card says "one hills leg"; gap set by haulage price |
| 3 Supply chains | same | why on alert (ceiling alert from `price ceiling` record); overlay shortages; build 2 iron mines; snapshot steel made ≥ 5/wk; pin `buse:<steelworks>` | use line | Zanaror is **adjacent** (1 Highlands leg) and has an iron mine at start: set-up removes it; card "next door" |
| 4 Methods and professions | P4 | method picker open; method set (owed command `setMethod`); open workforce; build trade school or Next; 6 weeks; pin `wage:jorosum:mechanics` | wage line (P4) | — |
| 5 Roads and rails | P1-3 + rail build | overlay freight; open trade Best savings (P6/P7 owed → step shows lock and Next); build railway; railway open; overlay prices grain; pin price, crumb ends at route | route link | — |
| 6 Laws and Interests | P5 | open laws; tip squires; preview board schools; campaign; law passed; pin `campaign` | chance line 14% = 8 + 6 − 4 + 4 ✓ | "Policies" → "Laws"; clout → Voice; approval → Mood |
| 7 Trade and tariffs | P2 + P7 rival records | why on cloth alert; whyLink to Joror `ai`/`invest build` record; overlay flows cloth; `tariffException {good:'cloth', kind:'protect'}`; Next; pin `price:jorosum:cloth` | tariff link | tariff is levied on the **border value** (source + freight before the border, C2 `landedCost`), not on the source price: live card, the £0.15 example becomes ≈ £0.17 if all £0.09 freight is before the border |
| 8 Money and credit | P3 + bond command (owed) | open money budget; bond issued; tip credit dial; `setBankRate` ≥ 5%; limit raised or Next; lendGrowth < 12%; pin `bond:cascoren`, crumb 2 | bond rate line | "Five sections" → six tabs; bond line must follow `riskPremium` parts: e.g. "4.0% = 3.0% bank rate + 0.5% base + 1.0% debt level − 0.5% gold standard" (debt level 1% needs debt ÷ revenue = 1.5); TUT's "3.5% base … 0.4% no record yet" has no rule behind it; preview shows first-order lines (s.5.3) not ranges |
| 9 Weathering a panic | P3 + P4 jobless + P5 works | why on strain alert; phase = panic + pause; `crisisCard`; works on (P5) or Next; phase = recovery or 26 weeks; whyLink to own crisis-card decision | decision link | "Bank of Garranova" impossible (one banking sector per nation): card says "Cascoren's banks"; card chosen **during the Panic** (code: one card per Panic, default let fail), not within 4 weeks after a failure; forced bust at week 4 needs owed `tutorial` write-off |

Rule (TUT 2): rivals do not build the asked thing → owed `world.tutorial = { chapter, freeze: [buildingType] }` read by P3 investment and P7 AI (core owners). Tutorial availability: chapters unlock as their "Needs" phases land; the chapter list shows `lock` + "needs <system>" otherwise.

## 12. Checks (light: one seed, one year; Node, no DOM unless said)

| # | Check | Expected |
|---|---|---|
| T1 | `tests/p9-snapshot.test.js`: run `p3_ledger.json` 52 weeks through `createHost` (fake post) with every `detail` kind requested each week, and the same scenario without the host | `hashWorld` equal at week 52 (UI is read-only); snapshot build ≤ 5 ms average on mid12 (report it) |
| T2 | `p2_gap.json` year: `explain price:t5_a1:grain` every week from week 4 | Σ lines = price[t5_a1,grain] exactly (\|d\| < 1e-9); importing form with source t5_a0 while the route is live; freight line = route `freightUnit`; margin line = 3% × srcPrice × fx (C2 MIN_MARGIN) |
| T3 | `p3_bond_ceiling.json` year: `explain bond:t5_a` and `debt:t5_a` | line values = `riskPremium` parts and bankRate; total = bankRate + nations.premium; gauge x ≈ 0.43 after week 5 (neutral), ≈ 0.59 after week 13 (warn + "bonds get dearer"), ≈ 0.70 after week 17 (warn); debt-step line = 1 point per 0.1 above 0.5 (0.59 → +0.9 point, 0.70 → +2.0 points) |
| T4 | `p3_panic_fail.json` year | phase `panic` from the week-12 month end (dial icon broken-bank, notch grey); `crisis:t5_b:fail` preview cut share = the share in the `bank fail` record of the failure week (same helper `failureCut`, ≤ 30%); health words Sound/Stretched → Failing (capital < 0) → Rebuilding for 26 weeks; no second Failing→Rebuilding after the week-46 loss (noFail) |
| T5 | `grain_shock.json` year: `overlay prices {good:'grain', ref:'median'}` | t5_b4 band `dear` (r ≥ 1.3) by week 12; hatched (band = +1) on weeks it sits at 1.75 × base; r of the other four states in [0.75, 1.3); median = middle of the 5 converted prices |
| T6 | `tests/p9-kit.test.js` + `tests/p9-techlayout.test.js` | K1 `band()` boundaries 0.75/0.9/1.15/1.3 left-closed; K2 rounding line: lines 0.31+0.27+0.0093+0.0307 = 0.62 → displays "£0.31 + £0.27 + £0.01 + £0.03 = £0.62", no rounding line; 1/3+1/3+1/3 = 1 → "£0.33 ×3 + £0.01 rounding = £1.00"; K3 every kind/act in C1 s.6, C2 s.6, C3 s.8 has a template; L1 124 nodes, no overlaps, all `needs` edges; selfcheck G1–G6 green on each screen (browser, `tools/serve.js`, mid12 week 400) — run by the reviewer, numbers reported |

## 13. Design issues found and choices

1. Money screen: UI s.9 six tabs vs AIUI s.10 / TUT ch8 "five sections" → **six tabs** (UI open point 4).
2. Bank health words: UI s.9.4 (Sound, Stretched, Shaky, Failing, Failed) vs AIUI s.4 (Sound, Stretched, Weak, Failed, Rebuilding) → M4 merge (PROV).
3. "Named largest banks" / "Bank of Garranova" (UI 9.4, TUT ch9): the model has **one banking sector per nation** (C3 s.6) → one row per nation; ch9 text changed.
4. Crisis card timing: AIUI s.4 "choice within 4 weeks after a failure" vs code (one card per Panic, played before failure, default let fail) → follow code.
5. Price ledger "rounding" (UI 0.2, TUT ch1 £0.04) hides traders' margin and the gap above landed cost → named lines; "rounding" only for display rounding.
6. Bond-rate ledger examples (UI 9.2 "3.5% + 1.4% + 0.9% past default"; TUT ch8 "0.4% no record yet") do not match `riskPremium` (base 0.5%, 3% per default, gold −0.5%, no "no record" part) → ledger shows the code's parts; examples to be rewritten live.
7. Previews with ranges need a forecast engine nobody specifies → first-order exact lines + fixed honest lines (PROV; ranges open).
8. Overheating "asset prices > 1.4× trend" and "railway shares ▲ 60%" driver: no asset prices in P3 (C3 s.11) → drivers omit it.
9. TUT ch2 "4 hops" and ch3 "2 hops": all Cascoren states border Jorosum (map.md legs) → "one leg"; Zanaror's start iron mine removed in set-up.
10. TUT ch7 tariff on source price vs C2 tariff on border value → live numbers.
11. Price tooltip content exceeds the 12-line limit (headline, ledger, band bar, movers, sparkline, investors' view, being built, hint) → tooltip: headline, ≤ 8 ledger lines, band bar, being built, hint; movers + sparkline in the drawer.
12. Names: UI/TUT/AIUI still say lens, interest groups, clout, approval, prestige, decree, Spheres, Ironman, Policies, production methods → R9 table.
13. "13 overlays today": v2 has none; all 24 are new; data-less ones locked until their phase.
14. Market "43 goods": goods table has 49 rows + services table → counts from tables, never hard-coded.
15. National "being built" undefined (C3 has per-state `coming`) → nComing = Σ pipeline ÷ Σ made; red when > `INVEST.DEMAND_GROWTH` (3%).
16. Why-trail history and sparklines are not in saves → restart after load (PROV); saving them is a later shape bump.
17. Prices-overlay median with even count and no-market states unspecified → s.9.2 rule.

## 14. Owed by other packages (not Phase 9 code)

P3: store `banks.lendGrowth`, `central.rateRule`; commands `issueBond {amount, kind}`, `repayBond`, tutorial write-off (`world.tutorial` only); `world.tutorial.freeze` read by investment. P1: exported `methodProfit(...)`. P4–P7: the reserved snapshot fields (s.3.2), explain modules (s.5.2 last row), `registerWatch` contributors, commands `build`, `setMethod`, budget/law/diplomacy/research. P8: Aurelith loads in `createWorld` (unclaimed states), state geometry in the map table.
