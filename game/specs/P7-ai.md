# P7 spec: AI nations (five desks, personalities, difficulty, reasons, stagger)

> **Reconcile (specs/INDEX.md; overrides any line below):**
> - **Waves:** P7a builds in wave 1 (on wave 0 + P3); P7b in wave 2 after P4-P6 merge.
> - **R14** `set_repay { pace, keep }`, `repay_now` and the repayment itself are P5-budget's (`bonds.redeemEarly(ctx, n, R)` from wave 0, run at 6.3b month end); this package adds no `bonds.js` code. P7a builds before P5-budget merges only if it stubs these two commands in its tests; merge after P5-budget.
> - **R28** `flows.treasuryOut` and the `money.js` line are wave 0's; `tick.js` (`runAi`, `initAi`, `ctx.issue`) is pre-wired in wave 0.
> - **R10** player and difficulty come from `world.setup` (P6-paths `progress_setup`); `isAI[n] = n !== setup.player`; `sealed` plays as `hard`.
> - **R20** temperament keys on **`politics.ruling`** (P5-politics; already held 104 weeks), not on the lead; switch at once, no second phase-in. `ai.lead` is a copy of `politics.ruling`.
> - **R21** `initAi` sets `fiscal.auto[n] = 0` for every nation. P7b command names: `set_tax_on`, `set_tax`, `set_duty`, `set_spending`, `set_works { on, level }`, `issue_bond` (P5-budget); `startCampaign`, `concede`, `proposeAgreement`, `answerAgreement`, `retaliate`, `truce` (P5-politics); `researchQueue`, `buyLicence` (P6-research). `lend_abroad`, `nudge`, `state_build` have no command yet (INDEX s.7).
> - **R9** cards: the Cabinet answers open cards of its nation with `event_choose { card, choice }` before their due week (the shared store); P3 crisis cards (`crisisCard`) stay as s.6 says, and M03 / M04 never fire for AI nations.

Sources: `lon\design\drafts\v2\aiui.md` Part 1 (s.1-10), `lon\design\tables\ai_personalities.md` (tbl-ai, s.1-7), `build_plan.md` Phase 7 + s.6.1, `ARCHITECTURE.md`, `core/finance/CONTRACTS.md` (P3: bonds, central bank, cards), `core/trade/CONTRACTS.md` (P2: exceptions, overrides). Where aiui and tbl-ai differ, tbl-ai (the newer table) wins unless said. **PROV** = provisional, tune in build.

Ground rules carried in: no DOM, no `Math.random` (stream `ai:<nationId>` only), `core/dmath.js`, dense-index loops, typed arrays, reasons on change only, ledger every week. **The AI never moves money or goods.** It only issues the player's commands (`COMMAND_HANDLERS`), which are applied at the start of the next week like the player's. All money moves inside existing stages via `pay` / `payAcross` / `bankOp`. So P7 adds no money flow of its own; the only new flow (`bonds.repay`, s.4.2) is a treasury payment to bond holders that already exists in P3 form (REDEEM).

## 0. Build split (dependencies)

| Part | Needs | Desks / rules |
| --- | --- | --- |
| **P7a** (buildable on P3) | P3 finance, P2 tariffs | scheduler, personality + temperament blend, scoring helpers, reasons, Treasury band + bond repayment, Central bank desk, Trade desk (exceptions, export ban, guarantee, embargo), crisis cards |
| **P7b** (after P4-P6) | P4 `jobless[n]`; P5 budget, taxes, works programme, laws, campaigns, interest-group clout, relations, pacts, nudges, state builds; P6 techs | Treasury tax/spend/works, Works desk, Cabinet (laws, pacts, loans abroad, default level), retaliation, hegemon, reacting to the player |

P7b uses P5/P6 command names as their specs fix them; the names below (`set_tax`, `set_spending`, `set_works`, `campaign`, `pact`, `nudge`, `state_build`, `lend_abroad`) are placeholders the builder renames.

## 1. Files

| File | Owner | Content |
| --- | --- | --- |
| `core/ai/index.js` | P7 | `initAi(world, tables, { player, difficulty })`, `runAiStage(ctx)` (scheduler s.3), work-unit cap |
| `core/ai/personality.js` | P7 | `DIFF` (s.2.3), `TEMPER` (s.2.2), `BUILD_WEIGHT` (s.2.4), `dialsOf(world, n)`, `blendLead(world, n)` |
| `core/ai/score.js` | P7 | pure helpers, marked DONE once pinned by tests: `benefitRatio`, `shortageCut`, `expectedPrice`, `noiseDraw`, `bondMargin`, `cashBand`, `bankRateTarget`, `cardCosts` |
| `core/ai/treasury.js`, `central.js`, `trade.js`, `works.js` (P7b), `cabinet.js` (P7b) | P7 | one per desk: `run(ctx, n, dials)` returns work units used |
| `core/ai/reasons.js` | P7 | `aiReason(ctx, n, desk, act, {...})`, recent ring (20), intents (3) |
| `core/stages/ai.js` | P7 | `export const runAi = runAiStage` |
| `tests/p7-*.test.js`, `scenarios/p7_*.json` | P7 | s.9 |
| Changes to existing files (after P3 integration lands) | P7 | `core/tick.js`: import `runAi` into the `ai` stage; `ctx.issue(cmd)` = `sim.inbox.push({...cmd, src: 'ai'})`; `createSim` calls `initAi` after `initFinance`. `core/money.js` `pay`/`payAcross`: `flows.treasuryOut[n] += amount` when the payer is TREASURY and `purpose !== 'redeem'` (one line each). `core/finance/bonds.js`: `COMMANDS.set_repay`, `repay_now` and `repay(ctx)` (s.4.2) unless P5 lands them first. `tools/scenario.js`: `ai` change-block key and `ai.*` paths (s.9). |

## 2. Personality

### 2.1 Base dials (from `data/tables/archetypes.json`, row `nations.archetype`; test maps without it: `granary_crown`)

| field (archetypes row) | dial | unit |
| --- | --- | --- |
| `horizonYears` | H0 | years |
| `cashBand` | B0 | factor |
| `debtCeiling` | C0 | interest ÷ revenue, yearly |
| `rateShift` | r0 | rate points as a fraction (−0.005 dove, +0.005 hawk) |
| `slumpResponse` | k: weak 0.10, moderate 0.25, strong 0.40 | share of S52 (s.4.3) |
| `centralBankStance` | guardian / growth | s.5 |
| `crisisDefault` | lend / bailout / fail / lend_then_suspend (Bullion) | s.6 |
| `pactAppetite` | wanted pacts: high 4, medium 2, low 1 | P7b |

Railways for frontier_union and bullion_state: H × 1.25 when scoring rail and ports on whole routes (PROV, aiui s.7 "longer").

### 2.2 Temperament (leading interest group = most clout, P5 `politics.clout`; none before P5)

`TEMPER[group] = { H: ×, B: ×, C: ×, r: +, repay, worksOn }`:

| group | H | B | C | r | repay /month | works on at |
| --- | --- | --- | --- | --- | --- | --- |
| millmasters | 1.10 | 0.90 | 1.15 | −0.005 | 0.015 | 0.07 |
| squires | 0.90 | 1.10 | 0.85 | 0 | 0.015 | 0.07 |
| exchange | 1.00 | 1.20 | 0.80 | +0.005 | 0.020 | 0.07 |
| leagues | 0.90 | 0.80 | 1.10 | −0.005 | 0.015 | 0.065 |
| grange | 1.00 | 1.00 | 1.10 | −0.005 | 0.015 | 0.07 |
| reform_clubs | 1.20 | 1.00 | 1.00 | 0 | 0.015 | 0.07 |

Effective dial: `D = D0 × clamp(m, 0.75, 1.25)` for H, B, C (cap ±25% of base); `r = clamp(r0 + rT, −0.01, +0.01)` (additive; see issue 6). **Phase-in** when the lead changes at week w0: `m(t) = mOld + (mNew − mOld) × min(1, (t − w0)/104)`; same for rT, repay; worksOn threshold switches at once. Gazette alert `ai-lead` once at w0.
Worked: Bullion (B0 1.6), Exchange takes the lead, 52 weeks later: m = 1 + 0.2 × 0.5 = 1.10 → B = 1.76; at 104 weeks B = 1.92 (under the cap 2.0).

### 2.3 Difficulty (`DIFF`, from `difficulty.json`; its dials are strings, so the numbers live here; ironman = hard)

| id | Hf (horizon ×) | K (options fully scored per desk run) | lag (weeks a trigger must hold) | a (noise ±) | v (sees state-side capacity being built) | cross-desk | reacts to player |
| --- | --- | --- | --- | --- | --- | --- | --- |
| gentle | 0.7 | 4 | 8 | 0.20 | 0 | none: projects funded from cash above band low only | no |
| standard | 1.0 | 8 | 4 | 0.10 | 0.5 | Works may plan a bond with Treasury | yes |
| hard | 1.3 | 12 | 2 | 0.05 | 1.0 | all five (Trade counts own sites when protecting) | yes + pacts with player's buyers |

Never changed by difficulty: money, output, research, private investors, credit rules, data read, bank-rate lateness. Private investors (P3) keep their own pipeline rule untouched.

### 2.4 Build weights `BUILD_WEIGHT[archetype][buildingType]` (PROV)
Ported from v1 `ARCH[].ai.build` (`lon\v2\index.html` ~line 10180) mapped to v2 building ids; missing = 1.0; clamp 0.7-1.6.

## 3. Scheduler (stage 10 `ai`, every week, after investment)

Nation n is AI when `world.ai.isAI[n] = 1` (player's nation 0; harness/scenario may set all). Absolute week `w = world.week` (not `weekOfMonth`, see issue 3):

| desk | runs for nation n when | cost (work units) |
| --- | --- | --- |
| Treasury | every week | 1 |
| Central bank (Central bank law) | `(w + n) % 4 === 0` | 1 |
| Works (P7b) | `(w + n) % 4 === 0`, or a crew came free this week | 1 per state shortlisted + 1 per option scored |
| Trade review | `(w + n) % 13 === 0` | 1 per good reviewed |
| Trade watch (food bans, guarantees) | every week | 1 |
| Cabinet (P7b) | `(w + 4n) % 52 === 0`, plus crisis window every week while `banks.panic[n]` or a default test is due | 1 per option |

Order inside the stage: nations 0..nN−1; per nation Treasury → Central → Trade → Works → Cabinet. **Work cap** `U_MAX = 400` units a week (PROV; calibrate so 400 units ≈ 6 ms on the reference laptop). A desk run that would pass the cap is pushed to `ai.deferred` (FIFO, nation order) and runs first next week. Deterministic: wall-clock time is measured outside the world (`sim.timing.aiMs`) and never decides anything (issue 4). Estimates (shortlists, expected profits) cached 4 weeks in `ai.cache*`.

## 4. Treasury desk (weekly)

### 4.1 Cash band
- `S` = mean weekly treasury spending over the last 13 weeks = `Σ flows.treasuryOut[n]` ring / 13 (coupons included, redemptions excluded). Floor: `S ≥ revenueYear/52 × 0.5`.
- `lo = 13 × S × B`, `hi = 26 × S × B` (£, own currency).
- `cash = nations.treasury[n]`. States: `surplus` if cash > 1.5 × hi; `over` if cash > hi; `in`; `short` if cash < lo; `freeze` if cash < 4 × S and the last issue was partly unsold.
- `surplusWeeks` +1 each week in `surplus`, else 0. Reason on state change only (`act 'band'`).
Worked: S = £1,000/wk, Bullion B 1.6: lo £20,800, hi £41,600, surplus above £62,400; Merchant (0.9): £11,700-£23,400.

### 4.2 Bonds and repayment (P7a)
Commands (player buttons too; added to `bonds.js` if P5 has not):
- `set_repay { pace, keep }`: month end, in `bonds.weekly` after coupons and before the deficit issue: `R = min(pace × debt, max(0, treasury − keep))`.
- `repay_now { amount }`: next run of `bonds.weekly`: `R = min(amount, debt, max(0, treasury))`.
- `bonds.repay(ctx, n, R)`: bonds sorted rate desc, id asc; each bond gets `x = min(face, left)`; paid by P3 `payHolder(ctx, bond, x, OP.REDEEM)` (bank: REDEEM; owners: `pay TREASURY→OWNERS`; foreign: `shipMetal` + REDEEM at the holder); `bond.face −= x`, `nations.debt −= x`. Reason `kind 'bond'`, act `'repay'`.
AI rules:
- **Good year** = no Panic/Depression (`banks.phase`), works programme off, and (P4) jobless < 5.5%. Good year: `set_repay { pace: repay (0.015; Exchange 0.02), keep: lo }`; else `set_repay { pace: 0 }`. Issued on change only.
- **Surplus order** when `surplusWeeks ≥ 13`: (1) `repay_now { amount: cash − hi }` if debt > 0; then P7b (2) cut the most hated tax 1 point a quarter, (3) raise the most underfunded line 10 points a quarter, (4) fund the best Works option ≥ 0.8, (5) lend abroad, (6) subsidies. One step per quarter per nation; `surplusWeeks` reset after a step.
- **Deficit order** (`short` for `lag` weeks): P7b (1) tax +1 point a quarter, (2) delay Works starts; (3) bonds: P3 already issues when treasury < 0.
- **Ordinary bonds** (Works projects, P7b): only if `(serviceInterestYear + face × rate) / revenueYear ≤ C` and project return ≥ `rate + margin`, `margin = clamp(0.03 − 0.025 × (H − 6)/9, 0.005, 0.03)` (H 6 yr → 3 points, 15 yr → 0.5). Works bonds ignore C (s.4.3).

### 4.3 Works programme and taxes (P7b)
- Switch **on** when `jobless[n] > on` (0.07; Leagues 0.065) for `lag` weeks; **off** when `< 0.055` for `lag` weeks. `set_works { on, weekly: W }`.
- `W = min(k, kLaw) × S52`, S52 = mean weekly ordinary spending over 52 weeks; `kLaw` Frugal 0.10, Public works 0.25, Grand projects 0.40 (PROV, issue 9). Funded: cash above lo first, then works bonds.
- Debt guard: debt/outputYear ≥ 0.7 → tax +1 point a quarter (no stop of works); > 0.8 → P3 `tax-crisis`; default level choice in Cabinet.
- Taxes: adopt Profit tax (T-36) / Income tax (T-42) once collection ≥ 80%; raise the tax whose payers' groups have least clout; cut the most hated (largest approval loss per £). Steps quarterly. Sliders: fund to need, capped by the Public spending law (100/125/150%).

## 5. Central bank desk (P7a; Central bank law in force, tools by tech as P3 `tools()`)

The AI uses the player's commands, so its value is held (`central.manual`) and P3's built-in climate rule stays only as the player's "auto" (issue 5).

**Inputs, read late** (from the last quarter end, month ends 3/6/9/12 of the year; `ai.qIn`): `priceRise` = P_q / P_(q−12 months) − 1, with `P` = mean of price/base over the nation's state × good cells that are not services (same as the scenario tool's `index.price[nation]`; P4 CPI replaces it when it exists); `lendGrowth` = P3 `lendGrowth(world, n)`; `jobless` (P4; before P4: 0.06 so the term is 0); `goldLost` = max(0, 1 − G_q / G_(q−3 months)), G = vault + central gold.

**Bank rate target:**
`T = 0.04 + 1.5 × (priceRise − 0.01) + 0.5 × boom × 0.01 − 0.5 × (jobless − 0.06) + r + [gold standard] 0.1 × goldLost`, `boom = clamp((lendGrowth − 0.05)/0.10, −1, 1)` (PROV, issue 7), clamp 0.02-0.10. Issue `setBankRate { rate: T }` when |T − rateTarget| ≥ 0.0025. P3 steps the rate 0.5 point per 4 weeks toward it.

| case | priceRise | lendGrowth | jobless | r | goldLost | T |
| --- | --- | --- | --- | --- | --- | --- |
| A boom, hawk | 0.03 | 0.15 | 0.04 | +0.005 | 0 | 0.04+0.03+0.005+0.01+0.005 = **0.090** |
| B slump, dove | −0.02 | −0.05 | 0.10 | −0.005 | 0 | 0.04−0.045−0.005−0.02−0.005 = −0.035 → **0.020** |
| C gold drain, neutral | 0.01 | 0.05 | 0.06 | 0 | 0.25 | 0.04+0+0+0+0.025 = **0.065** |

**Rate stuck:** at 0.02 or 0.10 for 52 weeks → reason `rate_stuck`, sets `ai.stuck[n]` for Treasury (P7b uses spending).

**Lending limit (T-44)**, monthly at the desk run in a month-end week or the first run after: target factor `F*` = guardian: 1.25 (10% ÷ 8%), 1.50 when lendGrowth > 0.10; growth: 1.00 (8%), guardian rules if a failure in the last 520 weeks (`banks.noFailUntil − 104 > w − 520`). Issue `setLendingLimit { factor: f + clamp(F* − f, −0.03, 0.03) }` when it changes.
**Building-loan limit (T-44, optional):** guardian only: OVERHEATING +0.01/month to 0.55; PANIC or DEPRESSION −0.01 to 0.20; else 5% of the gap back to the law default (`OWNERS_SHARE[banking]`). Growth: `setOwnersShare { share: law default }` once. Issue on change ≥ 0.001.
LOLR is automatic in P3 (no AI choice).

## 6. Crisis cards (Cabinet crisis window; every week, every AI nation with `banks.panic = 1` and `central.card = 0`)

Estimate if it failed now: `D = banks.deposits`, `hole = max(0, −capital) + 0.016 × D + loss12` (losses so far repeat, PROV), `cut = min(0.30 × D, hole)`.
`cost(fail) = 1.05 × cut`; `cost(bailout) = hole × (1 + 0.2 × [treasury < hole])`; `cost(lend)` only with T-38 and capital > 0: `= 0.9 × cost(fail)` (solvent: LOLR covers the run); suspend gold: not a card choice for AI (issue 10).
Pick the lowest cost; if the personality default's cost ≤ 1.10 × lowest, pick the default. Issue `crisisCard { card }`. One card per Panic (P3). Bullion: `lend` card; and `suspendGold` (currency command) only if `goldLost > 0.30` in 13 weeks.
Worked (P3 `p3_panic_fail` numbers at Panic entry: D ≈ 300,000 assumed, capital 7,000, loss12 7,000): hole = 0 + 4,800 + 7,000 = 11,800; cut = 11,800. Rich treasury: fail 12,390, bailout 11,800 → lowest bailout; Granary default fail 12,390 ≤ 12,980 → **fail**; Forge → **bailout**. Treasury £5,000: bailout 14,160, fail 12,390 → fail unless default within 10% (Forge: 14,160 > 13,629 → **fail**).

## 7. Trade desk (P7a)

Per AI nation; exceptions via `tariffException { good, kind }`, overrides via `override { kind, good, state, target, weeks }` / `{ cancel }`. Cap `exceptionCap()` (2 + 1 per 6 states). Counters `ai.tw*` (nation × good, Int16), updated weekly in Trade watch:

| rule | condition (per nation, per good) | action | undo |
| --- | --- | --- | --- |
| Export ban (food: goods `category === 'staple'`; test model: grain) | any own state at the ceiling (`markets.band = +1`) for `max(4, lag)` weeks | `override export_ban { good, weeks: 26 }` | `cancel` after 8 weeks with every own state below 1.3 × base; never > 26 weeks (P2 expiry also 26); then no new ban for 13 weeks |
| Guarantee supply | capital state (row 0 of the nation), then the state with most unrest (P5), food fill < 0.9 for `lag` weeks; at most 2 | `override guarantee` | cancel when fill ≥ 1 for 8 weeks |
| Protect (review) | imports of g undercut a home building type on the archetype chain (`BUILD_WEIGHT > 1`) that lost money 13+ weeks | `tariffException protect` | review score < 1.0 |
| Export subsidy (review) | home price at floor (`band = −1`) 8+ weeks; Σ `subsidyWeek` ≤ 5% of S | `tariffException subsidise` | same |
| Embargo (review, P7b) | relations < −40; never food into a state in famine | `override embargo` | relations > −30 |
| Retaliation / truce (P7b) | as tbl-ai 3.3 | | |

Review score of an exception = (yearly £ gain to the protected home producers or exporters − yearly £ cost to home buyers) ÷ (0.01 × revenueYear); keep if ≥ 1.0; add a new one if ≥ 1.2 (bar). K best goods scored per review (difficulty K).

## 8. Works and Cabinet (P7b; scoring shared)

**Benefit ratio** (aiui s.2 / tbl-ai s.1; issue 1):
`R = (G − U) × Hf × H × (1 − 0.5 × sig) × wt × (1 + e) ÷ cost`, act if `R ≥ bar` (1.2; 0.8 when `over`/`surplus` or works programme on, for works projects).
- G = yearly revenue at expected price − input costs, local state prices after freight and tariff; U = yearly upkeep (labour + materials); cost = build cost (P3 formula: crew-weeks × Hands wage + materials at 12-month price ÷ max(0.2, fill), × 1.1).
- Expected price: `p_e = p × (1 − 0.75 × q_new / supply − 1.0 × x)`, floored at the floor price; `x = v × (grow_own + grow_market)` for state works and nudges, grow as P3 (issue 8).
- `sig` = P3 shortage signal of the scarcest input; start limit as P3 (12 months).
- wt = `BUILD_WEIGHT`; labour-heavy works × (1 + 0.5 × jobless) while the programme is on.
- e = `rng.stream('ai:'+id).range(−a, a)`, one draw per fully scored option, in shortlist order.
Worked: railway G £2,000, U £400, cost £10,000, Frontier H 10, Standard, sig 0.4, wt 1.2, e +0.05: R = 1,600 × 10 × 0.8 × 1.2 × 1.05 ÷ 10,000 = **1.613** → build.
**Shortlist:** 6 own states by price signal `Σ_g max(0, price/base − 1) × demand × base`, × 8 types by margin (P3 `expectedProfit` per unit, cached 4 weeks) → 48 pre-scores (no noise) → top K fully scored. Nudges (subsidy, licence, guarantee, invitation) as tbl-ai 3.5 with the same R. Idle a state plant when upkeep > revenue 26 weeks.
**Cabinet:** law value per tbl-ai 3.1 using P5 odds; campaign if value ratio ≥ 1.2 and odds ≥ 0.40; one campaign; 10-year no-reversal; pacts score ≥ 1.2 propose / ≥ 1.0 accept; loans abroad if return ≥ home bond rate + 0.01, relations ≥ 0, ≤ 25% of reserves per debtor; default level (reschedule → partial → full) only past 0.8 × output or the ceiling with cash < 4 weeks and no buyers. Concessions always kept (open point B (a)).

## 9. State, reasons, visibility, scenarios

**`world.ai`** (saved): `isAI` U8[nN]; `difficulty` Int8 (0 gentle, 1 standard, 2 hard); `arch` Int8[nN]; `lead`, `leadPrev` Int8[nN] (−1 none), `leadSince` I32[nN]; `band` Int8[nN] (state), `bandLo`, `bandHi` F64[nN]; `spendRing` F64[nN × 13], `spend52` F64[nN × 52]; `surplusWeeks`, `shortWeeks` I16[nN]; `lastStep` I32[nN] (quarterly steps); `repayPace` F64[nN]; `worksOn` U8[nN], `worksWeeks` I16[nN]; `qIn` F64[nN × 4] (priceRise, lendGrowth, jobless, goldLost), `priceRing` F64[nN × 16], `goldRing` F64[nN × 4]; `stuckWeeks` I16[nN]; `tw` { `ceil`, `below`, `banWeeks`, `banCool`, `floor`, `loss` } I16[nN × nGoods]; `cacheWeek` I32[nN], `cache` F64[nN × 48 × 2]; `deferred` [] ({n, desk}); `recent` [nN][≤20] reason records; `intents` [nN][≤3] {desk, act, target, week}; `override` {} (scenario-only inputs, empty in games). `flows.treasuryOut` F64[nN] (zeroed by the tick).

**Reason record** (`ctx.reason`, kind `'ai'`):
`{ kind:'ai', actor:{type:'nation', id}, desk:'treasury'|'central'|'trade'|'works'|'cabinet', act, target?, amount?, because:[{factor, value}] (top 3 by |value| contribution), passed?:{act, target, factor, value}, vis:'public'|'partners' }`.
Acts: treasury `band`, `repay_pace`, `repay`, `freeze`, `works_on`/`works_off`, `tax`, `spend`, `adopt_tax`; central `rate_target`, `limit`, `owners_share`, `rate_stuck`; trade `protect`, `subsidise`, `embargo`, `drop`, `export_ban`, `lift_ban`, `guarantee`, `retaliate`, `truce`; works `build`, `idle`, `nudge`; cabinet `card`, `campaign`, `pact`, `lend_abroad`, `default`. Also kept in `ai.recent[n]` (last 20).
**Visibility** (snapshot filter, worker host; tbl-ai s.5, point 21 (b) PROV): every nation sees public acts and reasons (`vis 'public'`), band lo/hi, debt, rate lean word (`r < 0` dove / `> 0` hawk), archetype + leading group icons; pact partners also see `intents` and exact dials; never: rejected scores, noise draws. Icons per desk (coin, crane, bank, ship, scroll), ▲/▼ on each factor.

**Scenario tool additions:** change-block `ai { nations: [ids] | "all", difficulty, archetype: {nation: id}, lead: {nation: group}, spendOverride: {nation: £/wk}, override: {nation: {priceRise, lendGrowth, jobless, goldLost}} }`; paths `ai.<field>[<nation>]`, `ai.tw.<f>[<nation>][<good>]`, `central.rateTarget[<nation>]`.

**One-year checks (seed 1, `PHASE3_CHECKS` every week):**

| file | setup | expect |
| --- | --- | --- |
| `p7_band_repay` | test5; t5_a AI, bullion; spendOverride 1,000; start `bonds [{t5_a, 20000}]`, treasury set 80,000 | `ai.bandLo` = 20,800, `bandHi` = 41,600 from week 0 (override fixes S); pace 0.015 issued week 0: `debt@12` = `debt@0` × 0.985³ (±0.1%); surplusWeeks reaches 13 after week 12 → `repay_now` → `bonds.debt[t5_a]@13` = 0; money and gold ledgers hold |
| `p7_rate` | test5; t5_a AI, bullion (hawk), banking central, techs T-29; override case A from start, case B at week 44 | (override replaces the late `qIn` inputs) `central.rateTarget@1` = 0.09; rate 0.04 @3, 0.045 @4, +0.005 every 4 weeks, 0.085 @39, 0.09 @40..47; target 0.02 from week 45; rate 0.085 @48..51 |
| `p7_export_ban` | test5; t5_b AI; output shock grain ×0.1 in t5_b states weeks 0-20 | grain at ceiling in t5_b by week 6; `export_ban` override present by first-ceiling week + 5; ban ≤ 26 weeks; lifted by week 52 after 8 weeks < 1.3 × base; no ban on non-food |
| `p7_card_fail` / `p7_card_bailout` | `p3_panic_fail` + t5_b AI granary / forge, treasury 200,000 | `central.card[t5_b]` = 3 (fail) / 2 (bailout) by Panic week + 1; fail: one CUT, `failures` 1; bailout: CUT 0, BAILOUT op > 0, treasury falls by the hole; one failure only |
| `p7_works_switch` (P7b) | t5_a AI, override jobless 0.072 weeks 4-29, 0.05 after | `ai.worksOn` 0 @6, 1 @7 (4 weeks held, Standard), 0 @33 |
| `p7_all_ai` | mid12, every nation AI, standard | ledger holds every week; ≥ 1 `ai` reason per nation; 0 `command-rejected` from `src 'ai'`; work units ≤ 400 every week; `sim.timing.aiMs` printed (mean < 6 ms target) |

Unit tests: score helpers against the worked numbers above (2.2, 4.1, 5 cases A-C, 6, 8); determinism (two runs, same `hashWorld`); save at week 26 → load → same hash at 52.

## 10. Design issues found and choices

1. **Score units:** "score ≥ bar 1.2" compares £ with a ratio. Chosen: benefit ÷ cost ratio R (s.8).
2. **Hoarding check mismatch:** build plan "above the band top > 13 weeks" vs tbl-ai T1 "2× top" vs surplus order at 1.5× top for 13 weeks (nations may sit at 1-1.5× top forever). Chosen: surplus order as designed + lowered bar 0.8 above top; gate = T1. **Needs Raymond.**
3. **Stagger rule** (`ARCHITECTURE.md` s.4: `i % 4 === weekOfMonth % 4`) runs group 0 twice in 5-week months and cannot carry weekly Treasury or 13/52-week desks. Chosen: absolute-week offsets (s.3). ARCHITECTURE table to be updated.
4. **Time slice by wall clock** (aiui s.9) breaks determinism and replays. Chosen: deterministic work-unit cap.
5. **P3 already has an AI rate rule** (climate steps, `aiRateTarget`) that differs from the design formula. Chosen: design formula via the player's `setBankRate`; P3 rule kept as the player's auto.
6. **±25% cap** cannot apply to additive dials with base 0 (neutral rate stance). Chosen: cap on H, B, C only; rate shift total clamped ±1 point (PROV).
7. **"Lending boom index"** is undefined. Chosen: clamp((growth − 5%)/10%, −1, 1), worth ±0.5 point (PROV).
8. **Two price responses:** own plant 0.75 × share vs pipeline 1:1; and "sees capacity being built: half" for Standard = private rule. Chosen: both kept as written; v = 0 / 0.5 / 1 (PROV).
9. **Works size:** "normal works budget" undefined, and Frugal's 100% cap would forbid any works. Chosen: W = min(k, kLaw) × S52, kLaw 0.10/0.25/0.40 (PROV). **Needs Raymond.**
10. **Crisis default "lend first, suspend gold last"** but P3 allows one card per Panic. Chosen: Bullion plays `lend`; suspends gold through the currency command past 30% gold lost in 13 weeks.
11. **Lending limit:** aiui (climate ±0.03, loose/tight ±0.1) vs tbl-ai (guardian 10%→12%, growth 8% flat) vs tbl-ai 2.1 ("growth near its loosest", which is 6%). Chosen: tbl-ai 3.4 targets, approached 0.03 a month.
12. **Repayment 1.5% of debt a month** (18% a year) can be more than revenue. Chosen: paid only from cash above band low (`keep: lo`), never borrowed for.
13. **Trade desk every 13 weeks** cannot meet the 4-week food-ban rule. Chosen: weekly watch for bans and guarantees, 13-week review for exceptions.
14. **Missing data:** bond margin per archetype (0.5-3 points), building weights, temperament dials, numeric difficulty dials are not in tables. Chosen: margin from horizon, weights from v1, `TEMPER` / `DIFF` constants (PROV).
15. **"Good years"** and the reaction-lag meaning are undefined. Chosen: s.4.2 definition; lag = weeks a trigger must hold.
16. Card timing: a failure in the same month end as the Panic starts gets no card (the AI acts the next week, like a player). Accepted.
