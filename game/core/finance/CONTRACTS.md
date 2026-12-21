# Phase 3 contracts: money, banks, credit, investment, construction, firms, central bank, currencies, bonds

Spec: `lon\design\plans\build_plan.md` s.2 Phase 3 (scope; its 10-seed parity table is replaced by the owner's light rule, s.10 below); `lon\design\drafts\v2\money.md` (owns investor formulas, bank rules, central bank, debt); `lon\design\drafts\v2\capital.md` (owner pools, owners' share by Banking law, construction, bankruptcy, bonds s.6.4); `lon\design\tables\overseas.md` s.5-6 (bullion timeline, silver). Test-model form of every verified rule: `lon\design\testmodel\model3.py` / `model4_pipeline.py` (monthly; same rates spread over 52/12 weeks). Phase 1 (`core/market/CONTRACTS.md`) and Phase 2 (`core/trade/CONTRACTS.md`) contracts and `ARCHITECTURE.md` rules still apply: no DOM, no `Math.random`, `core/dmath.js` only, dense-index loops, typed arrays, reason records on change only, ledger checks every week in tests and the scenario tool. Change a signature here first, then the code.

Rule that shapes everything: **money is bank deposits plus coin**. A holder's `cash` (Phase 1/2) is its deposit at its nation's one banking sector, plus its share of coin; coin outside the banks is the nation's hoard. Banks never touch a holder's cash except through the bank operations in s.4, and every one of them is a named, booked flow. Gold and silver are things: they move between bank vaults, hoards, the central bank and the overseas purses, and are only ever created by mines and the world timeline.

## 1. Packages and files

| Pkg | Files (fill the `STUB(x)` bodies; keep the signatures; `DONE` helpers are fixed) | Tests |
| --- | --- | --- |
| A banks and confidence | `core/finance/banks.js`; `core/money.js` (SITE cash, `bankOp`, payAcross hook s.4.3); ledger checks s.7 (`core/finance/checks.js`, new) | `tests/p3-banks.test.js` |
| B investors and construction | `core/finance/investment.js`; clearing hook 2.iv(c) (`postSiteBuys`) and the SITE branch of `settleBook` | `tests/p3-investment.test.js` |
| C firms and default | `core/finance/firms.js`; `production.settle` cover hook (s.2) | `tests/p3-firms.test.js` |
| D central bank and bonds | `core/finance/centralbank.js`, `core/finance/bonds.js`; their `COMMANDS` into `core/commands/index.js` | `tests/p3-central-bonds.test.js` |
| E currencies, standards, bullion | `core/finance/currency.js`; `core/trade/tariffs.js` `payAcross` moves bullion (s.4.3); `tests/economy-fixture.js` (s.6 table fields) | `tests/p3-currency.test.js` |
| F checks and scenarios | `tools/scenario.js` (paths and change-block keys s.9); `scenarios/p3_*.json` (s.10) | `tests/scenario-tool.test.js` |

Lead (this contract): file layout, signatures, world-state shape, the pure helpers marked `DONE` (`tests/p3-contracts.test.js` pins them to the spec), and the stage files `core/stages/finance.js` and `core/stages/investment.js`, wired into `tick.js` now. They return at once while `world.fin` is absent, and nothing creates it yet, so `node --test`, the harness, golden traces and every Phase 1-2 scenario run unchanged. Integration (one change after A-E): `createWorld` calls `initFinance` (s.6), the clearing / settle / payAcross hooks go live, `PHASE3_CHECKS` becomes the scenario tool's default ledger, golden traces re-recorded with `--record` and said so. `STATE_SHAPE_VERSION` stays 1 (no released v2 saves).

## 2. Order of calls (fixed)

Stage order is unchanged (`ARCHITECTURE.md` s.4): ... clearing (4) -> households (5) -> **finance (6)** -> **investment (7)** -> population (8, monthly) ... Phase 3 fills 6 and 7 and adds three hooks inside clearing.

**Stage 4 clearing**, inserts (Phase 1/2 order otherwise):
- 2.iv(c) after `traders.postBuys`: `investment.postSiteBuys` - each site's materials for this week (`site.want[g]`, set by last week's `progress`), buyer `HOLDER.SITE`, `CLS.SITE`, bid = price (state priority projects 1.2 x price). `settleBook`: SITE buyers pay with `money.pay`, goods are `used` at the cell and booked to `site.got[g]` (no site stock).
- 5. `production.settle` keeps the 4-week payout; its owners' cover becomes `firms.cover(ctx, b, amount)`: owners' pool (never below 0) -> overdraft (bank op LEND, kind `overdraft`, limit s.3) -> the rest stays negative and counts as **arrears** for the week.

**Stage 6 finance** (`core/stages/finance.js`), weekly:
1. `currency.weekly` - world gold timeline -> overseas purses; Aurelith mines -> the mint (MINT); silver price; `nations.par` for every standard (fixed, or paper float 1/26 of the gap a week, 1/8 in Panic); revaluation of bank metal and foreign claims to capital (REVAL).
2. `centralbank.weekly` - bank rate (moves at most 0.5 point per 4 weeks, `week % 4 === 0`); lending-limit factor (month end); lender of last resort lends / is repaid; `continent.rate`.
3. `banks.service` - every loan record pays interest + principal (INTEREST, REPAY); short cash -> arrears on the record; repayment doubles while the lender's confidence < 30; overdrafts repaid first from cash above 1 week of costs.
4. `bonds.weekly` - coupons and redemptions (COUPON, REDEEM); new issues when a treasury is below 0 (buyers: home banks BOND_BUY, then owners' pool, then foreign banks); month end: premium, debt ratios, tax-crisis alert, default test.
5. `firms.weekly` - month end: missed months, default (3 missed months) -> `bankrupt` (WRITE_OFF, sale at up to 50% off, 10% closed for good); mothball ONE level after 26 loss weeks (owner answer E, 16 Dec 2026: `building.moth`; the last level = `mothballed`, run 0; a level reopens through `firms.reopenLevel` from `investment.reopen` at the month end); then the auto-downsize count of every private building (6 month ends with 1+ and 10%+ of the levels empty: one level goes; the last level closes it).
6. `banks.weekly` - runs and hoards (coin moves vault <-> hoard), lending room, call-in when room < 0, freeze counters; month end: dividends (DIVIDEND), loss ring, normal capital, confidence (target, step, floor), panic test and contagion hit, failure -> owners (RECAP), chosen treasury rescue (BAILOUT), then one residual deposit cut (CUT), credit phase, Strain alert, continent-wide crisis count.

**Stage 7 investment** (`core/stages/investment.js`), weekly:
1. `investment.recordProfits` - adds each building's `acct.profit` to its (state, type) month cell; month end rolls the 36-month ring (the month's profit per unit of all capacity, mothballed levels included: owner answer I of 16 Dec 2026) and the nation's profit ring (confidence input).
2. `investment.progress` - each live site: owners top up overruns (paid as you go), loan draws (LEND to the site), crews paid SITE -> HOUSEHOLDS[state], progress = funded and staffed work × 0.5 if any outstanding material reaches 175% of local base, otherwise full work. No separate delivery requirement at completion, stall / stuck counters, `want[g]` for next week; done -> `firms.openVintage`; stuck 52 weeks -> `firms.abandonSite`.
3. `date.monthEnd`: `investment.plan` - each nation's owners' pool ranks (state, type) candidates (s.5), starts sites, finances them (the pool pays as far as it reaches, only the shortfall is borrowed from the cheapest bank with room incl. foreign at +0.5 point), shrinks when short of cash.
4. `investment.updatePipeline` - `invest.pipeline` (output a week under construction, state x good) and `invest.coming` (share of current output: the "being built" figure); year end `compactSites`.

Why this order: wages, sales and covers of the week are known before banks collect (finance after clearing, as the test model); loans and confidence are settled before investors decide (investment after finance); materials bought by sites clear in the same book as everyone else (they compete and are rationed by the Economic system law, `CLS.SITE`).

## 3. Money: deposits, loans, coin (who pays whom)

Holders: Phase 1/2's plus `HOLDER.SITE` (6, id = index in `world.sites`, cash `site.cash`, its nation's currency); `cashCell`, `moneyTotal`, `nationCash` learn SITE. Ordinary payments are unchanged (`money.pay` same nation, `tariffs.payAcross` across).

| When | Op (s.4) | Holder side | Bank side (nation n) |
| --- | --- | --- | --- |
| term loan disbursed (site draws as it spends) | LEND | site cash += L | loans += L, deposits += L |
| overdraft (firms.cover) | LEND | building cash += L | loans += L, deposits += L |
| interest | INTEREST | borrower cash -= i | deposits -= i, capital += i |
| principal | REPAY | borrower cash -= p | deposits -= p, loans -= p |
| loan written off (bankruptcy, abandoned site) | WRITE_OFF | none | loans -= w, capital -= w, loss month += w |
| dividend (capital over 10% of max(loans, 0.2 x deposits), 10% of the excess a month) | DIVIDEND | OWNERS[n] += d | deposits += d, capital -= d |
| bank buys a home bond | BOND_BUY | TREASURY[n] += f | bondsHeld += f, deposits += f |
| coupon / redemption to a bank | COUPON / REDEEM | TREASURY -= c | deposits -= c, capital += c (COUPON) or bondsHeld -= c (REDEEM) |
| bond default, bank holder | WRITE_OFF | none | bondsHeld -= w, capital -= w |
| mint buys bullion (gold or silver output) | MINT | seller cash += v | metal += q, deposits += v |
| printing (Paper money only) | PRINT | TREASURY += v | deposits += v, `cbDebt` -= v (notes of the central bank held in the vault: a negative debt, so the s.7 identity holds) |
| failure deposit cut | CUT | every holder of n with cash > 0: cash x (1 - c) | deposits -= cut, capital += cut |
| recapitalisation | RECAP | OWNERS[n] -= r | deposits -= r, capital += r |
| treasury bail-out (crisis card) | BAILOUT | TREASURY[n] -= b | deposits -= b, capital += b |
| run: holders take coin | (no op) | none (cash = deposit + coin) | metal -> hoard, deposits -= h, `hoard` += h |
| LOLR loan to a bank | (no op) | none | metal += g, cbDebt += g (central bank's metal -> vault) |
| revaluation (par or silver price moved) | REVAL | none | capital += Δ value of metal and foreign claims |

Owners and households never go below 0 through a bank op (callers cap by cash); overdrafts are the only way a building's cash is lifted. Owners' pool overdrafts: none (they borrow only through projects).

**Loan terms** (money s.4): rate = bank rate (or `continent.rate`) + 2% + 4% x (1 - conf/100), +0.5 point from a foreign bank, fixed for the loan's life; term loans 520 weeks, equal principal a week; repayment doubles while the lender's confidence < 30; overdraft limit = 4 weeks of the building's costs x max(0.25, conf/100) (PROVISIONAL size; the 0.25 floor is decided). **No money, no purchase** (R4 rule 6): traders and sites never buy past cash + undrawn credit.

**Paying for a private project** (Raymond, 18 Dec 2026): owners pay from the pool as far as it reaches (equity = min(cost, pool)); only the shortfall is borrowed from the cheapest bank with room. No bank with room -> built smaller in proportion to the pool, under the minimum size it waits.

## 4. The money-creation ledger rules (decided here)

1. **Loans create deposits; repayments destroy them.** LEND, BOND_BUY (a bank buying a bond is a loan to the treasury), DIVIDEND, MINT and PRINT add money; REPAY, INTEREST, COUPON, REDEEM, RECAP, BAILOUT and CUT remove it. Nothing else changes the money of a nation except cross-border payments.
2. **Write-offs destroy the loan, not the deposit.** The money a bad loan paid out stays with whoever was paid; the bank's capital takes the loss (and the loss enters the 12-month loss record that drives confidence and panic). Each contribution reduces deposits and raises capital equally. To reach 1.6% of remaining deposits collect (0.016 D - K) / 1.016, owners first, then an elected bailout, then up to 30% of remaining deposits spread over positive balances. Treasury deposit losses are separate from rescue spending.
3. **Every bank op goes through one function**, `banks.bankOp(ctx, n, op, holderType, holderId, amount, loan?)`: it moves the holder's cash, the bank's running totals and `flows.bankOp[op x nN + n]` in one place. No other code writes `banks.*` totals (central bank and currency write their own fields and call `bankOp` for anything that touches deposits).
4. **Gold and silver are conserved.** Metal lives in `banks.gold/silver` (vaults), `banks.hoardGold/hoardSilver` (coin outside banks), `central.gold/silver`, `continent.overseas.purse` (gold) and is created only by `currency.mine` (Aurelith mines, MINT) and `currency.worldOutput` (the timeline, into the purses). Cross-border payments ship metal (s.4.3), they never make it.
5. **Running totals, never rescans** (`ARCHITECTURE.md` s.3): `banks.deposits/loans/bondsHeld/foreign` move on every op and every cross-border payment. The ledger checks (s.7) rescan in tests only.

### 4.3 Cross-border payments (replaces Phase 2's `goldNet`-only booking)

`payAcross` keeps its signature, fee and conversion (Phase 2 s.3). With finance on it also: payer nation `deposits -= amountFrom`, payee nation `deposits += got + fee-part`, `flows.bankCross` out[payer] += amountFrom, in[payee] += received (own currencies), and ships metal `g = (1 - FX_FEE) x amountFrom x par[payer]` (gold value) from the payer's vault to the payee's vault (`currency.shipMetal`: the payer's standard metal first, valued at the silver price; overseas payers pay gold from the purse). If the payer's vault is short, the shortfall becomes an **interbank loan** from the payee's banks (`credit.loans` kind `interbank`, borrower `{type: BANK, id: payer}`, foreign rate): payments never refuse and metal never goes negative. `nations.goldNet` stays as a report.

**Cross-border lending is the contagion channel** (money s.11): a bank m lending L (borrower's currency) to a borrower in n ships metal worth L x par[n] from m's vault to n's vault; n's deposits += L; m's `foreign` += L x fx(n -> m). Repayments ship it back. Defaults abroad are WRITE_OFFs at m. Bonds bought by foreign banks work the same way (`foreignBonds`). Foreign lending needs **T-43** at the lender (bonds abroad **T-39**), a foreign lending limit (share of the lender's loans abroad, default 20%, PROVISIONAL) and no capital controls at either end. Panic entry in n hits every m's confidence by `contagionHit` (s.8), halved with **T-34** at m.

## 5. Investors, construction, firms (formulas: money s.6 owns them)

- **Forecast.** Owners estimate additional annual profit from sales, costs and the effect of the next level on existing operations. Reprice affected candidates after each commitment.
- **Private financing.** Use the available pool first. The required annual return is the loan share times the rate of the cheapest eligible lender with room. Cash alone requires positive profit. If financing is unavailable, a fractional project can shrink to the cash budget.
- **Eligibility.** Owner return equals annual profit divided by `cost × (1 + required return × construction years)` and must exceed the required return. A matching local return must meet the requirement. Keep government quotes separate.
- **Priority.** Rank eligible projects by profit per worker, output, prices, industrial and military use, seeded preferences and construction points. Multiply by five for relieving a local shortage and by 0.01 for worsening one. Both can apply. Exclude refills and account for queued supply.
- **Size.** Production buildings start one level at a time. Rail legs and test models retain fractional sizing. Check staff, site capacity and local limits before committing funds.

- **Build time** (buildings.md): months = clamp(12 + 0.2 x (crew-weeks - 15), 12, 24) (test model: `buildLabourWeeks`), slowed by short materials; crews on site = crew-weeks ÷ build weeks.
- **Construction** (capital s.5, PROVISIONAL open point 8): work plus a materials bill, paid weekly; owners top up overruns when their pool has 10x the shortfall; a site whose cash + undrawn loan cannot pay the week stalls; 52 stalled weeks -> abandoned (lost: WRITE_OFF of its loan, the cash left goes to owners).
- **Firms by vintage:** a finished site becomes a new building record (`vintage` = week opened, `book` = cost, `loanIds`), never merged into an older one, so each vintage carries its own debt and can fail alone. Default: 3 month-ends in a row with arrears -> bankrupt: the bank takes it, sells it at `firesale` (at most 50% off book, to the owners' pool if it has the cash, else the treasury, else scrapped), writes off the rest; 10% of its capacity closes for good. Mothball: 26 loss weeks in a row -> run 0 (idle decay applies); public types (schools, offices: no sales, their costs are their budget line) never count loss weeks (warm-up converge round). Scrap: capacity < 40% of `built` while idle -> `closed` (records are never spliced during a run).

## 6. World state added (plain data, saved)

Laws and techs (scenario tool and Phase 5/6 commands set them):
- `nations.banking` Int8 (`BANKING`: 0 none, 1 free, 2 chartered, 3 central; nations row `banking` law id, default chartered on test maps), `nations.standard` Int8 (`STANDARD`: 0 silver, 1 bimetallic, 2 gold, 3 paper; row `monetaryStandard`, default gold on test maps), `nations.metalPar` F64 (units of the standard metal per currency unit; row `goldPar` / `silverPar`), `nations.tech` Uint8 (nation x techs table rows; row `techs` list; test model: no techs table -> length 0, every gate false unless the scenario sets `techs`).
- `nations.par` (Phase 2) now moves (s.2 stage 6.1); `nations.goldNet` stays as a report.

`world.banks` (replaces the `[]` placeholder; per nation, F64 unless said): `gold`, `silver` (vault metal), `hoard` (coin outside banks, currency), `hoardGold`, `hoardSilver`, `deposits`, `loans` (home loan book), `foreign` (claims on other nations, own currency), `bondsHeld`, `foreignBonds`, `cbDebt`, `capital`, `conf` (0-100), `confTarget`, `panic` U8, `phase` Int8 (`PHASE`), `strainUntil` I32, `freezeUntil` I32, `noFailUntil` I32, `failures` I32, `lossRing` (nation x 12 months), `loss12`, `profitRing` (nation x 36 months, the nation's building profit), `loansRing` (nation x 13 months, for lending growth), `confRing` (nation x 4 months, Strain), `room`. The week's op totals live in `world.flows.bankOp` / `bankCross` (below), zeroed by the tick, so payAcross in clearing and every op in stages 6-7 land in the same week the money check reads.
- `world.central` (per nation): `on` U8 (Central bank law in force), `rate` (bank rate), `rateTarget`, `gold`, `silver` (LOLR reserve), `lent` (LOLR loans out), `limitFactor` (0.75-1.75), `rateMovedWeek` I32.
- `world.credit`: `loans` [] records `{ id, bank: nation, kind: 'term'|'overdraft'|'site'|'interbank', bType, bId (HOLDER, index), cur: nation (currency), principal, arrears, rate, weekly, start, missedMonths, foreign: bool }`, `bonds` [] `{ id, issuer: nation, kind: '10y'|'20y'|'perpetual', face, rate, start, term, holderType: 'bank'|'owners'|'foreign', holder: nation, purpose }`, `nextId`, `foreignLimit` F64 (nation, default 0.2), `controls` U8 (nation; capital controls decree), `defaults` [] `{ nation, week, kind }` (30-year memory for the premium).
- `world.sites` [] (HOLDER.SITE id = index; compacted at year end with loan borrower ids remapped): `{ id, type, state, nation, owner: nation (pool), size, cost, crewWeeks, workDone, mat: {good: qty}, got: {good: qty}, want: {good: qty}, weeks, age, stall, stuck, cash, loanId, priority, done }`.
- `world.invest`: `profitCell` (state x building types, this month's profit sum), `profitRing` (state x types x 36), `pipeline` (state x good, output a week being built), `coming` (state x good, pipeline ÷ current output: the market screen's "+18% coming"), `owed` (nation x good, materials owed to sites), `held` [] (last month's best blocked candidate per nation, for the 'hold' record on change).
- Buildings gain (`firms.initFirm`): `vintage` (week opened, -1 at start), `ownerNation`, `book`, `loanIds` [], `arrearsWeek`, `missedMonths`, `lossWeeks`, `mothballed`, `closed`; `moth` (mothballed capacity units, set only once a level is mothballed; `state.mothCap` / `openCap`).
- `world.continent`: `rate` (continent rate), `bullion` { `plan` (drawn era windows), `goldStock`, `silverStock` (world, metal units), `silverPrice` (gold per silver unit, start 1/15.5), `minedWeek`, `outputWeek`, `era` }, `crisis` { `panicWeek` I32 per nation (last week each entered Panic), `count`, `lastWeek` }.
- `world.flows` (zeroed by the tick): `bankOp` (OP x nation) and `bankCross` (2 x nation: in, out), `metalMade` (2: gold, silver mined this week, world incl. overseas output).

Map and table additions (pkg E, schema first): nations `banking`, `monetaryStandard`, `goldPar`, `silverPar`, `techs`, `bankLoans` (start loan book, PROVISIONAL until the converged start), `goldMiner` (test maps: gold mined a week as a share of Aurelith's timeline share); test maps default every nation to gold standard, chartered banks, par 1. Start (`initFinance`): deposits = Σ holder cash; loans from `bankLoans` (default 0) with matching building loans; capital = max(1.6% of deposits, 8% of loans); vault gold = deposits + capital - loans (part of the start stock, not minted); central bank gold = 20% of the vault, taken from it, when the law is in force; hoards 0; confidence 60.

**Earth 1836, week zero only.** Before central bank allocation, cap bank metal at a share of deposits using [US specie against circulation and deposits](https://www.govinfo.gov/content/pkg/SERIALSET-03059_00_00-002-0038-0001/pdf/SERIALSET-03059_00_00-002-0038-0001.pdf#page=115) (40,019,594 / 255,405,478) and [Bank of England bullion against liabilities](https://upload.wikimedia.org/wikipedia/commons/f/fa/The_History_And_Principles_Of_Banking_%28IA_in.ernet.dli.2015.36962%29.pdf#page=116) (7,076,000 / 36,431,000) for their respective countries. Other banking nations use the midpoint as a proxy. The two sources cover different institutions and cannot establish other countries' ratios. The remaining vault value goes into the existing `issued` balance without changing cash or debt. Later reserves follow simulated flows with no targeting.

## 7. Ledger checks (`PHASE3_CHECKS`, every week once finance is on)

`PHASE2_CHECKS` minus `money-gold` and `money-nation` (they assume fixed par and no bank money), plus:

| id | holds |
| --- | --- |
| `money-banks` | per nation: Δ(Σ holder cash, own currency) = Σ creating ops - Σ destroying ops (s.4 rule 1) + crossIn - crossOut |
| `deposits` | per nation: `banks.deposits` = Σ holder cash - `banks.hoard` (running total against a rescan) |
| `bank-balance` | per nation: (gold + Σ gold-valued silver) ÷ par + loans + foreign + bondsHeld + foreignBonds - deposits - cbDebt = capital |
| `loan-book` | per nation: `banks.loans` = Σ principal + arrears of its home loan records; `foreign` = Σ of its records abroad x fx; bonds likewise |
| `bullion` | world gold: Σ vaults + hoards + central + purses = start + Σ `flows.metalMade[gold]`; silver the same (no purses) |
| `hoard` | per nation: `hoard` x par = hoardGold + hoardSilver x silverPrice (coin is metal) |

Every Phase 3 scenario prints the goods ledger and, per nation, money start + created - destroyed + cross = end, and gold start + mined = end.

## 8. Reason records and alerts (codes, no prose; on change only)

| Module | When | Record |
| --- | --- | --- |
| banks `bankOp` LEND (term) | a project loan is granted | `kind 'lend'`, actor `{type:'bank', id: nation}`, act `'loan'`, target `{type:'site', id}`, amount, because `rate`, `room`, `conf` |
| banks `weekly` | room < 0 starts / stops calling loans | `kind 'lend'`, act `'call'` / `'resume'`, amount room, because `conf`, `capital_ratio` |
| banks month end | phase changes | `kind 'bank'`, actor bank, act `'phase'`, amount new `PHASE`, because `conf`, `lend_growth`, `loss_share` |
| banks month end | panic starts / ends | act `'panic'` / `'calm'`, amount loss12, because `loss_share` (loss12 ÷ normal capital), `normal_capital`; alert `panic` |
| banks month end | contagion hit | act `'contagion'`, target `{type:'nation', id: source}`, amount points lost, because `exposure`, `capital` |
| banks `fail` | failure | act `'fail'`, amount cut, because `capital`, `deposits`, `cut_share`; then act `'recap'`, amount; alert `bank-failure` (professions hit, cut share, owners, bailout, treasury deposits, households, businesses and remaining shortfall) |
| banks `weekly` | run starts / ends (hoard moves > 1% of deposits) | act `'run'` / `'return'`, amount, because `conf` |
| banks month end | Strain | alert `strain` (timer 13 weeks, `conf_drop`, `defaults`); continent crisis: alert `continent-crisis`, `kind 'bank'` actor `{type:'continent'}` act `'crisis'`, because `panic_deposit_share` |
| investment `plan` | site started | `kind 'invest'`, actor `{type:'owners', id: nation}`, act `'build'`, target `{type:'building', id: type}`, `where {state}`, amount size, because `expected_return`, `hurdle`, `profit_trend`, `coming_share`, `shortage_cut`, `conf` |
| investment `plan` | built smaller | act `'shrink'`, amount size, because `owners_cash` |
| investment `plan` | best candidate blocked (on change) | act `'hold'`, because `shortage` \| `start_limit` \| `no_credit` \| `owners_cash` |
| investment `progress` | finished / stalled / resumed / abandoned | act `'finish'` / `'stall'` / `'resume'` / `'abandon'`, target site, amount |
| firms | missed month, bankruptcy, sale, mothball, scrap | `kind 'default'`, actor bank (bankruptcy) or owners, act `'missed'` / `'bankrupt'` / `'sold'` / `'mothball'` (amount = levels) / `'reopen'` / `'scrap'`, target building, amount written off / price, because `missed_months`, `debt`, `book`, `price` |
| centralbank | rate / limit moves; LOLR lends or is repaid | `kind 'central'`, actor `{type:'nation', id}`, act `'rate'` / `'limit'` / `'lolr'` / `'lolr_repaid'`, amount, because `lend_growth`, `unemployment`, `conf` |
| bonds | issue, default | `kind 'bond'`, actor nation, act `'issue'` / `'reschedule'` / `'partial_default'` / `'default'`, amount, because `premium`, `debt_output`, `service_revenue`; alert `tax-crisis` past 0.8 x output |
| currency | era changes; paper par moves 2%+ since last record; gold drain | `kind 'fx'`, actor nation or continent, act `'era'` / `'float'`, amount; alert `gold-drain` (vault lost > 10% in 13 weeks) |

Interest, repayments, coupons, dividends, mining and coin moves under 1% are rules, not choices: no records (visible in `flows.bankOp`).

## 9. Scenario tool (pkg F)

Change-block keys: `laws { <nation>: { banking, monetaryStandard } }`, `techs { <nation>: [ids] }`, `finance { <nation>: { conf, capital, bankRate, limitFactor, foreignLimit } }`, `loans [{ bank, borrower (building id | site id), principal, rate? }]`, `shock {kind: 'loss', nation, amount}` (a write-off), `{kind: 'gold', nation, amount}` (a find, booked as mined). Paths: `banks.<field>[<nation>]`, `central.<field>[<nation>]`, `invest.coming[<state>][<good>]`, `sites.count`, `credit.loans.count`, `bonds.debt[<nation>]`, `continent.bullion.goldStock`, `money.created[<nation>]`, `money.destroyed[<nation>]`. Ledger `"phase3"` = `PHASE3_CHECKS` (default once integration lands).

## 10. Light checks for Phase 3 (owner's standing rule: one year, one seed, scenario tool; no parity runs)

`p3_loan.json` (one loan: deposits +L, repayments destroy, ledger prints created/destroyed), `p3_confidence.json` (profit surprise and loss12 -> target; slow up 5%, fast down 15% a month; floor 20), `p3_panic_fail.json` (write-off past 1/3 of normal capital -> Panic; capital < 0 -> one cut to 1.6% of deposits, cap 30%, recap, 26-week freeze, no second failure), `p3_invest.json` (expected profit, hurdle, shortage cut, pipeline share, shrink with short cash; worked numbers), `p3_build.json` (site paid weekly, 12-24 months, opens as a vintage), `p3_bankrupt.json` (3 missed months -> sale at 50% off, 10% closed), `p3_central.json` (rate step 0.5/4 weeks; LOLR to solvent bank only; limit factor), `p3_bonds.json` (premium worked example; 0.5 / 0.8 x output steps), `p3_fx_gold.json` (gold nation imports: metal leaves, money falls; paper par floats 1/26; a mine adds gold and money; bullion check), `p3_contagion.json` (foreign loans, panic in A hits B's confidence). Each one year, one seed, with `PHASE3_CHECKS`; report actual output.

## 11. PROVISIONAL here (tune in build)

Overdraft size (4 weeks of costs), interbank shortfall loans, paper-float target (`currency.paperTarget`), world gold stock scale (Aurelith = 15% of world money gold at start), bimetallic arbitrage (cheaper metal shipped first), silver to the Jade Coast (not in Phase 3: purses stay gold), foreign lending limit 20%, firesale price `min(debt, 0.6 x capacity x unit cost x (0.3 + conf/100), 0.5 x owners' cash)` (test model) capped at 50% off book, new-line minimum size, asset-value test of Overheating (no asset prices yet: lending growth only), open point 4 (who bears a failure first: as tested, depositors then owners).
