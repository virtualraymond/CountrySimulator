# Review: the whole money circulation (stage A and the game), after the W1 (c) / W2 (a) build

> [Historical JavaScript reference](ARCHIVE.md). Check current design and Unity separately.

Maths review by reading the code (16 Dec 2026, branch v2 at 363a0eb plus the uncommitted W1 (c) / W2 (a) build). No
simulations were run. Owner rules: plain code bugs against agreed rules are fixed (2, each with a test, s.5). Model
questions are listed with options and a recommendation, and none is picked (s.6). Nothing is committed. `node --test`
passes 535/535.

Method: every payment in the core goes through `money.pay`, `tariffs.payAcross` or `banks.bankOp`. A grep of those
calls, and of every direct write to a cash cell, gives the full list of flows. Direct writes outside `money.js` are:
the FX fee in `payAcross` (to the owners), `currency.js` purse moves (metal), `labour/init` and `state.js` (start data
only) and `tools/warmup.js rescale` (guard).

Stage A runs: the households, clearing, traders and overseas markets, fiscal and bonds (owners are the only buyers),
firms' loss weeks and mothballing, migration, the Treasury desk and the Cabinet's M09 cards. Off in stage A:
investment (sites, owners' projects, works), banks, the central bank, currency, politics and loans abroad. Capacity
growth in stage A is the warm-up's `capacityStep`, which creates capacity for free and moves no money.

## 1. Pools: what pays in, what pays out, and what returns the money

"Return rule" means a rule that always spends the pool, or pays it back, as it grows (a ceiling), or refills it as it
empties (a floor).

| Pool | Pays in | Pays out | Return rule, stage A | Return rule, game | Verdict |
| --- | --- | --- | --- | --- | --- |
| **Household groups** `households.cash[g]` (non-owners) | Wages (bw), servants' pay, plot cash (old saves only), poor relief and line bonuses, works crews (game), migration in, remittances and immigrant gold (game) | Purchases (goods and services), board, head tax, duty and lower income tax (`hhPayOut`, capped by cash), migration out, emigrant savings and fares (game) | Spending follows the income EMA less savings S = rate x (I - baseline). The stage A stand-in `world.warm.dissave` adds 5% a week of the cash above 8 weeks of income, so cash settles near 8 I + S / 0.05 (at most about 11 weeks of income). **Bounded.** | **None.** The dissave rule is off, so savings of 1-15% of income above the baseline pile up as deposits. The only counter-flow is bank credit, created when someone borrows. | Stage A: OK. Game: **grows without limit** (Q4). |
| **Owner groups** (Proprietors, Gentry) | `ownersDraw` from the pool | Purchases, taxes | At each month end, cash above this week's draw share `ownI` goes back to the pool (`afterMarket`). **Bounded.** | Same | OK |
| **Owners' pool** `nations.ownersCash[n]` | Dividends (building cash above its reserve), traders' cash above their buffer, FX fees, bond coupons and redemptions, unspent owner cash at the month end; game: bank dividends, patron grants, buy-outs, leftover site cash, transfers | `ownersDraw` (6% of the pool a month), cover of building losses (floor 0, Q4 (b)), bond buying (15% a month), upper income tax, trader top-ups; game: site equity (15% a month), overruns, stamp duty, bank recapitalisation, fire-sale purchases | The draw is proportional to the pool, so the pool settles where inflow = draw. Floor at 0: an uncovered loss mothballs a level (I3 (b)). **Bounded once owner heads exist (W1 (c)).** | Same, plus investment | OK after W1 (c). The draw base bug is fixed (s.5, fix 1). |
| **Building reserves** `bd.cash` | Sales, owners' covers, subsidies, fire-sale price, leftover site cash; game: loans (LEND) | Wages, inputs, upkeep, land and profit tax, licence fees, dividends, loan service | Cash above RES_WEEKS (4) x costE is paid out every week (ceiling). Below 0, the owners pay it back when they have cash. With the owners at 0 the hole stays (see s.3). | Same, plus forced overdraft and write-off at bankruptcy | Ceiling OK. Floor: unbacked holes in stage A (s.3, note). |
| **State-owned buildings** | As above | As above; owner = treasury | The treasury covers every loss (on its line); dividends go to the treasury | Same | OK |
| **Treasury** `nations.treasury[n]` | Taxes (head, land, duty, profit, income), tariffs (trader pays), licence fees, stamp duty, dividends of state buildings, bonds sold; game: licences, loan repayments from abroad, transfers | Covers of public buildings (lines 0-7), bonuses above level 1, poor relief, subsidies, interest and redemption; game: works and state sites, export subsidies and guarantees, loans abroad, patronage, buy-outs, bail-outs, fares | **Floor:** a deficit is sold as bonds to the owners, with a hard credit limit, spell and forced budget (K (a), I1 (b)). **Ceiling:** the surplus order, one step a quarter: repay, cut the most hated tax, raise an underfunded line, cut the highest rate, then **(new) lower the tariff one level**. After the last step, nothing. | Same order, plus works (the Works desk), loans abroad and subsidies | **Can still grow without limit** after the tariff reaches free trade, on revenue the desk never cuts (Q1). |
| **Unclaimed lands' treasury** | Taxes | Lines 0-7, capped at revenue | `capToRevenue`: A = month taxes + min(0, treasury). A positive treasury is never spent. | Same | **One-way ratchet** (small: about 1,800) (Q6). |
| **Unclaimed lands' owners' pool** | Dividends of their buildings, traders, FX fees | Now `ownersDraw` to 10+11, 7+7 and 5+5 owner heads | Proportional draw (W1 (c)) | Same | **Fixed by W1 (c)** (was 14,800 to 195,263) |
| **Traders' cash** `trade.cash[n]` | Sales at destinations, overseas sales, export subsidies, guarantees, owners' top-ups | Purchases at source, tariffs, freight, overseas carriers' share, overseas purchases | Above max(start, BUFFER x weekly buying), cash goes to the owners. Below its start cash, the owners top it up (T7). **Bounded.** | Same | OK |
| **Overseas purses** `continent.overseas.purse[r]` | Aurelith's overseas purchases, carriers' share, emigrant savings and fares (game); game: `currency.worldOutput` gold timeline, `repayOwed` | Overseas purchases of exports (capped by the purse), remittances and immigrant gold (game) | Floor: under THIN (50% of normal) bids fall, and under BARTER they stop. **No ceiling:** a full purse does not buy more. No mint or world output in stage A. | Same, plus the world gold timeline adding to the purses | **Grows without limit** on net imports. In stage A that is a one-way leak of Aurelith money (Q5). |
| **Sites** (game) `site.cash` | Owners' equity, loan draws, treasury (works and state), overruns | Crews, materials, interest | Spent every week. Leftover cash goes back to the owner (abandon) or to the building (open). | | OK |
| **Banks** (game) | INTEREST, COUPON, REDEEM (capital), RECAP, BAILOUT | DIVIDEND (10% a month of capital above 10% of max(loans, 0.2 x deposits)), write-offs | n/a | The dividend is a ceiling on capital, and failure plus recapitalisation is the floor | OK |
| **Central bank** (game) | Its metal reserve | Lender-of-last-resort loans, PRINT (paper money) | n/a | Rules in `centralbank.js` (contract s.2.2) | Not a cash pool; metal is conserved |

## 2. Money created or destroyed

- **Created by design (game):** bank LEND, BOND_BUY, DIVIDEND, MINT (mined gold), PRINT (paper money), the world gold
  timeline into the purses, and write-offs (the loan is destroyed, the deposit it paid stays: contract s.4 rule 2).
- **Destroyed by design (game):** REPAY, INTEREST, COUPON / REDEEM to banks, RECAP, BAILOUT and CUT.
- **Stage A:** money is fixed except for the warm-up rescale guard (`tools/warmup.js rescale`: every Aurelith holder
  x k when PI leaves [0.5, 1.5]; reported as injected money; never acted in the last run). The overseas purses are
  not rescaled.
- **No other creation or destruction was found.** Every other flow is `pay` or `payAcross` (the FX fee stays in the
  payer's nation, with the owners; an overseas payer's fee stays in the payee's nation). Partial defaults cut bond
  face values (claims, not money). Losses that are not covered leave negative cash (s.3), not destroyed money.

## 3. Pools that grow without limit or drain to zero; ratchets

1. **Treasury surplus after the last lever (W2, part left).** Once every steppable tax is at 0 and the tariff is at
   free trade, some revenue is still collected that the desk never cuts:
   - consumption **duties** (10% on 6 goods; the AI never issues `set_duty`; `taxView` leaves DUTY out);
   - once adopted, the **income tax**: the upper band has a 5% minimum and the AI never switches an adopted tax off;
   - **licence fees**.

   The AI also **adopts** the profit and income taxes whenever their gate is open and collection is at least 80%,
   even in a surplus. That is a one-way ratchet on revenue. If this left-over revenue exceeds lines 0-7 at their cap
   plus interest, the treasury grows linearly with no rule returning it (Q1). Stage A cannot show its size without a
   run: the next warm-up report should split revenue by slot at the end of stage A.
2. **The tariff ratchet.** The desk only ever lowers the tariff. Neither the deficit order nor the debt guard raises
   it back (Q3). In stage A that is by the W2 (a) design. In the game, only a Cabinet law campaign can raise it.
3. **Household savings in the game (no dissave).** They grow without limit. Also, at the 1836 start the households
   stop spending the dissave share they spent in stage A, so demand falls at week 0 compared with the frozen
   equilibrium (Q4).
4. **Overseas purses.** There is no ceiling rule. Net imports from overseas take Aurelith money out for good, in
   stage A at least (Q5).
5. **The unclaimed lands' positive treasury** is never spent (Q6). This is small.
6. **Building holes in stage A (note, no question).** A building whose owners' pool is at 0 still pays wages and
   inputs from negative cash; no rule stops a building buying below 0. The hole is an IOU on the owners' pool, repaid
   first whenever the pool has cash (`cover` takes the whole hole every week). It is limited only by the mothball
   pace: 1 level per 4 weeks, plus the 26-loss-week rule. Stage A has no bank to turn it into an overdraft. Once W1 and
   W2 keep the pools above 0, this should be rare. The next report should list the sum of negative building cash.
7. **No investment outflow in stage A (note).** Capacity grows for free in the warm-up, so the frozen owners' pools
   are sized for a world whose only outflows are consumption, covers and bonds. In the game the owners also commit up
   to 15% a month to sites, and crews' wages appear. This is a start discontinuity, not a leak.

## 4. The W1 (c) / W2 (a) build against the owner's answers

- **W1 (c): matches.** I checked Yorsevholm's rural states: Proprietors 21 of 1,654 = 1.270% and Gentry 22 of 1,654
  = 1.330%. The data matches: Rosen 808 people (10 + 11), Arard 525 (7 + 7) and Casard 381 (5 + 5), rounded, with
  Gentry taken from the Cottagers and Proprietors from the Hands, and totals kept. The changes are in `states.json`,
  `startHouseholds.json` (owner cash 0, spendRef 0) and the converter. `ownersDraw` now draws the unclaimed pool. The
  builder's "existing bug" (draw base per state) was real and is fixed (s.5, fix 1).
- **W2 (a): matches, with one bug and two open points.** The step is in the right place in the order (3c: after the
  highest-rate cut, before loans abroad; agreed, keep (a) as the builder recommends). It runs one step a quarter, uses
  `setTariff` (the source-of-truth field; politics' `syncMirrors` copies it into the law), waits during a campaign,
  and is frozen into startNations `tariff` with the reload check. **Bug:** it required all lines 0-7 at their cap
  literally. A line with no need is never raised by `raiseLine`, so once a revenue cap (`capToRevenue`: the unclaimed
  lands, I1 (b) carry, a spell) had scaled such a line down, the step could never fire again (fixed, s.5, fix 2).
  **Open:** in the game the AI changes a law without a campaign (Q2), and the tariff only ever goes down (Q3). Minor:
  for a member of a customs union, its own tariff is not the one applied to imports from outside (`unionLevel` uses
  the leader's), so the step lowers a law that brings in no revenue. Harmless, and part of Q2.

## 5. Fixes (code bugs against agreed rules; one test each, `tests/warmup-confirm.test.js`)

1. **`households.ownersDraw` reads I_n once per nation** (P10 s.7: I_n = OWNERS_SPEND_WEEK x max(0, ownersCash[n])).
   It was re-read for each state from what the earlier states had left, so later states drew a little less, in every
   nation. Test `FIXED (REVIEW-MONEY-FLOW): households.ownersDraw reads I_n once per nation ...`. The ANSWER W1 (c) test
   now expects exactly OWNERS_SPEND_WEEK of the pool.
2. **`treasury.tariffStep`: "lines 0-7 full" = no line the desk could raise** (raiseLine's own test: below the cap
   and need > 0). Test `FIXED (REVIEW-MONEY-FLOW): a slider line with no need ... does not block the W2 (a) tariff step`.

## 6. Model questions for the owner (not picked)

- **Q1. Treasury revenue that the desk never cuts, after free trade.**
  - Options:
    - (a) a surplus step before the tariff cuts duties, 1 point a quarter, on the good with the highest duty;
    - (b) the AI adopts the profit and income taxes only when the treasury is not in surplus, and the surplus order may
      switch an adopted tax off;
    - (c) cash above the band's top goes to poor relief or a rebate;
    - (d) accept it, and report the left-over revenue in the warm-up.
  - **Recommend (a) + (b):** both are tax levers the desk lacks today, in the reference spirit (taxes follow the
    budget). (c) is a transfer with no reference behind it.
- **Q2. The tariff step in the game.**
  - Options:
    - (a) as coded: a direct `setTariff` (no campaign cost or clout);
    - (b) in the game the Treasury desk asks the Cabinet to start the lower-tariff law campaign (it bypasses politics
      only in stage A); skip a customs-union member.
  - **Recommend (b):** the player must campaign for laws, so the AI should too.
- **Q3. The tariff only goes down.**
  - Options:
    - (a) as coded: deficits raise taxes, and tariffs move up only through Cabinet campaigns (game);
    - (b) the deficit order's first step raises a tariff the desk itself lowered.
  - **Recommend (a):** taxes already close deficits, and tariffs stay a law.
- **Q4. Household savings in the game.**
  - Options:
    - (a) keep stage A's dissave rule in the game too: one rule, bounded, and no week-0 demand drop;
    - (b) savings above N weeks of income go to the owners' or investment pool (the reference's investment pool);
    - (c) as coded: deposits grow, and only bank credit returns money to circulation.
  - **Recommend (a).** The reference keeps no household cash hoard, and (a) keeps the 1836 start equal to the stage A
    equilibrium.
- **Q5. Overseas purses have no ceiling.**
  - Options:
    - (a) as coded: a bullion drain, which stage A's rescale guard may catch;
    - (b) a purse above normal raises the region's bids (purseFactor above 1, the mirror of THIN), so the gold comes back
      as export demand;
    - (c) stage A only: the purses are reset to normal every year.
  - **Recommend (b):** one rule for stage A and the game.
- **Q6. The unclaimed lands' positive treasury is never spent** (capToRevenue counts only a negative treasury).
  - Options:
    - (a) as coded: the owner's "capped at revenue", taken literally;
    - (b) A = month taxes + treasury above the band's low.
  - **Recommend (b).** Low priority (about 1,800).
- **Q7 (where the tariff step sits, raised by the builder).**
  - Options:
    - (a) before loans abroad, as coded;
    - (b) after them.
  - **Recommend (a):** the same as the builder.

## 7. Round 2: the build of the owner's answers to Q1-Q7, N1 and N2 (16 Dec 2026)

Maths review by reading the code (branch v2 at d56584c plus the uncommitted build). No simulations. `node --test` passes
546/546 (the builder's 546, one test extended by the fix below). Nothing is committed.

### 7.1 Each answer against the code

- **Q1 (a) + (b): matches.** `treasury.orders` surplus order after the highest-rate cut: 3c `dutyStep` (highest duty
  -1 point, `set_duty`; P5's one duty change a quarter respected; duties reach exactly 0, `DUTY_MIN` = 0), 3d `offStep`
  (`set_tax_on { on: false }` for an adopted tax at a floor above 0: only the income tax, upper band 5%; the profit tax
  has floor 0 and collects nothing there), 3e `licenceStep` (`nudge { cancel }`, a valid command), 3f the tariff, which
  now also waits for 3c-3e. Adoption runs only when the band is SHORT or FREEZE; `gaps.worksNudge` adds no licence fee in
  SURPLUS. The deficit order cannot raise a duty (`taxView` leaves duties out), so duty cuts are permanent for the AI:
  agreed (Q3 (a): deficits raise taxes).
- **Q2 (b): matches.** The campaign path repeats `startCampaign`'s own checks (lock, adjacent step, `lawOpen`, a supporter
  at marginal clout), sets the Cabinet's 520-week no-reversal memory (`ai.lawFrom/lawAt`), skips a union member that does
  not lead (`diplo.union[n] !== n`, the leader's law is the one `unionLevel` applies). Law step = `tariffLevel` index
  (0 = free trade). Stage A passes `tariff: 'direct'`. See R2-Q5 for the unclaimed lands.
- **Q3 (a), Q7 (a): matches** (no code change; a test each).
- **Q4 (a): matches.** `DISSAVE` { 8 weeks, 5% } is the game default in `setBudgets`; the warm-up reads the same
  constants, so the 1836 start keeps stage A's spending. The three re-expected tests are consistent with the rule.
- **Q5 (b): matches.** `purseFactor` = 1 / (0.5 + 1 / share) above 2 x normal (continuous at 2, 1.2 at 3, < 2); it
  multiplies the bid target and `planBid`, so the traders plan exports on it. No check bounds bids at ref. See R2-Q2.
- **Q6 (b): matches.** `capToRevenue`: A = R + (T < 0 ? T : max(0, T - bandLo)) for `playable: false` only; the desk
  runs for the unclaimed lands in stage A and the game, so `ai.bandLo` is set.
- **N2 (a): matches, with one interaction (R2-Q4).** `firms.cover` pays only from treasury cash above 0 while `capped`
  (unclaimed lands, spell, `carry`). Yorsevholm's case is `carry` (bond issued, no buyer, below the limit). The other
  treasury spending under the cap is the line levels (scaled) and bonds (none sell): no other unscaled outflow in stage A.
- **N1 (a): not built; the builder's reading is right.** `currency.weekly` sets metal pars from the metal alone and
  `paperTarget` returns today's par; nothing reads the trade balance. In the game the adjustment under a metal standard is
  the gold drain through the banks' vaults (credit), not a rate. Stage A has no vaults.
- **Report: matches** (`moneyYear`: revenue slots = 5 taxes + tariffs, levies = 3 slots, `goldNet` deltas, year-end
  owners' pool, tariff law, negative building cash; purses with start size).

### 7.2 Pools after the build (changes to s.1 only)

| Pool | Stage A | Game |
| --- | --- | --- |
| Household groups | Bounded (dissave) | **Now bounded** (same rule, Q4 (a)) |
| Owners' pool | Bounded per nation; **no route between nations** (N1 open): 6 of 10 pools at 0 in run 2 | Same, plus banks and loans abroad move money between nations |
| Building reserves | Ceiling as before; under the N2 cap a state firm's or public building's loss is a hole, paid first once the treasury is above 0 | Same |
| Treasury | Surplus order now reaches every tax lever (3c-3f). Left with no returner once all are spent: dividends of state-owned firms (works and loans abroad are off in stage A). Small; measure as treasury change - taxes + spending in the next report | Same levers, then Works and loans abroad: OK |
| Unclaimed lands' treasury | **Spent down to the band's low** (Q6 (b)) | Same |
| Overseas purses | **Soft ceiling** above 2 x normal (Q5 (b)); between 1 and 2 x normal Aurelith money can still leave (provisional dead band) | The world gold timeline also fills them: see R2-Q2 |

No new creation or destruction of money: every new flow is `pay` (covers) or a command; `cover` pays less, never more.

### 7.3 Fix (plain bug; test extended, `ANSWER N2 (a)` in `tests/warmup-confirm.test.js`)

1. **`firms.cover`: the mothball reason of a state firm named the owners' pool.** Under the N2 cap a state firm mothballs
   a level, but the reason's first factor was `owners_cash` with the nation's owners' pool. It now reads `treasury_cash`
   with the treasury for a treasury owner (owners' buildings unchanged).

### 7.4 Model questions for the owner (not picked)

**ANSWERED by the owner 16 Dec 2026 and built:** R2-Q1 (b) (owners' loans across borders in stage A, `tools/stagea.js ownersLend`), R2-Q2 (b), R2-Q3 (a), R2-Q4 (b), R2-Q5 (b). See `specs/P10-employment.md`, top owner block.

- **R2-Q1 (= N1, the builder's).** Money between nations' owners' pools in stage A. Options: (a) a new trade-balance rate
  rule; (b) surplus owners' pools lend to empty pools abroad (stand-in for the banks' cross-border lending and loans
  abroad); (c) run banks and currency in stage A; (d) report only. **Recommend (b), after one run reads the new
  trade-balance column** (as the builder): (a) has no game rule behind it, (c) brings in the whole bank model.
- **R2-Q2. World gold and Q5 (b) in the game.** `currency.worldOutput` adds 1-4.3% a year (by era) of the world stock (Aurelith's
  money gold / 0.15, about 6.7 x Aurelith's gold) to the purses, whose start total is about 80,750. Mining alone can take a
  purse past 2 x normal within a decade, and then every bid for Aurelith's exports rises (up to 2 x ref), whatever
  Aurelith's own trade. Options: (a) accept (world gold raises world prices); (b) the yardstick grows with the world
  stock (`normalPurse x goldStock / goldStock0`), so only Aurelith's own imbalance moves bids; (c) world output fills a
  purse only up to 2 x normal. **Recommend (b):** Q5 (b) was meant to return Aurelith's own outflow.
- **R2-Q3. Order of the new surplus steps** (builder's choice): duty, then income tax off, then licence fee. Options:
  (a) as coded; (b) licence fees first (they fall on one building type, a distortion). **Recommend (a)** (largest revenue
  first; licences are rare).
- **R2-Q4. Public buildings' holes under the cap.** `capToRevenue` measures the month's booked spending; an uncovered
  loss is not booked, so the cap sees less spending and stops scaling the lines while the holes grow; they are paid in
  one go once the treasury is back above 0, which opens a new overdraft (a cycle, bounded by revenue over time). Options:
  (a) as coded (the builder's choice); (b) count the unpaid cover in the month's spending, so the lines are scaled down
  and the holes stop growing. **Recommend (b).**
- **R2-Q5. The unclaimed lands' tariff step in a game.** `UNCLAIMED_DESKS` (Q9: "as in stage A") has no
  `tariff: 'direct'`, so in a game the pseudo-nation, which has no Cabinet desk, would start a law campaign. Options:
  (a) as coded (campaign); (b) `tariff: 'direct'` as in stage A. **Recommend (b).**
- **Provisional (builder's), no pick needed now:** the purse dead band between 1 and 2 x normal.

## 8. Round 3: the build of the owner's answers to Q-A..Q-D and R2-Q1..Q5 (16 Dec 2026)

Maths review by reading the code (branch v2 at e4b63ee plus the uncommitted build). No simulations; one data read of the
frozen start tables (`data/aurelith/start*.json`) for the bank trace. `node --test` passes 554/554 (the builder's 554,
the R2-Q4 test extended by the fix below). Nothing is committed.

### 8.1 Each answer against the code

- **Q-A (a): matches; the ages load exactly as frozen** (to the tables' 6 significant digits). Stage A keeps heads equal
  to the people (`syncPeopleToHeads`, `syncTotals`), so `agesRow` shares x frozen heads = stage A's people; `startAges`
  normalises the shares, `initPop` sets n = heads x share and literacy from `startLit`, the start pass counts heads x
  work share x PW (= the people's count), and `reloadCheck` compares both. Stage A itself builds its households from the
  seed (`stageTables` drops the start tables), so a previous freeze's ages never leak into stage A. Note: a world with the
  population stage off that loads these tables also counts workers on the frozen work share for the whole game (not
  only before the people exist); consistent with the rule, no change needed.
- **Q-B: matches; gold conserved.** `passOn` moves purse above 2 x `sellerYardstick` to the buying regions in proportion
  to their yardsticks (the shares sum to 1; a seller-only region gets none); purse to purse, no money or bullion moves.
  Runs in stage A and the game (overseas stage), before the bids. A frozen start keeps the Jade Coast seller-only
  (`state.js`: `r.normalPurse ?? r.purse` reads the written 0).
- **Q-C: matches.** `holeOf` = -treasury at `bondRate(bankRateOf, premiumOf)`, 520 weeks, merged face-weighted into the
  one owners-held start bond (`bonds.init`); treasury written 0; the treasury-by-line table reads `spendTotal` deltas
  (n x N_LINE). See NQ4 for what the game does with this bond in its first month.
- **Q-D = R2-Q4 (b): built, with a plain bug (fixed, 8.3).**
- **N1 / R2-Q1 (b): matches; conserved; the pools are bounded; the claims are not (NQ6).** Every movement is `payAcross`
  OWNERS -> OWNERS (the FX fee stays in the payer's own pool, so it is a pure transfer). A lender gives at most 15% a
  month of its cash above T, so it never falls below T; a borrower asks at most 0.5 T - cash and at most T owed, and
  pays only from cash above 0, so no pool goes negative or runs away. Loans repay at interest + 1/120 a month whenever
  the borrower's pool holds cash at a month end. RATE = loanRate(5%, 60, foreign) = 9.1%. `rescale` scales `owed`.
- **R2-Q2 (b): matches.** `yardstick` = normalPurse x goldStock / goldStock0 in `weekly`, `bidPrice`, `planBid`; 1
  without the bullion book (stage A) and for saves without goldStock0. `currency.js` still spreads mined gold by
  `normalPurse` (proportional: same shares).
- **R2-Q3 (a), R2-Q5 (b): match** (`treasury.run` passes `tariff === 'direct'` to `orders`).

### 8.2 Pools after the build (changes to s.1 and s.7.2 only)

| Pool | Stage A | Game |
| --- | --- | --- |
| Owners' pool | **Now a route between nations** (loans to pools under half their fair share, repaid with interest) | Unchanged (banks, loans abroad) |
| Owners' loan claims (not money) | Repaid from the borrower's cash; **unpaid interest compounds with no cap** (NQ6); not carried into the start (NQ3) | None |
| Overseas purse, seller-only region | **Returner now: `passOn`** above 2 x two years of its sales | Same |
| Treasury hole | Bounded by the cap (R2-Q4 (b), fixed below); written as start bond debt at the freeze (Q-C) | Start bond: coupons to the owners' pool, drawn; see NQ4 |
| Negative cash of a treasury-owned building | Stops growing (R2-Q4 (b)); paid only when the treasury is above 0; **no returner while the treasury stays below 0** (stage A has no scrap) | **Written off at the home bank when the building is scrapped** (forced overdraft): see 8.4 and NQ5 |

Every other pool keeps the spender or returner of s.1 and s.7.2. No new creation or destruction of money, except the
decided Q-C start debt (NQ2).

### 8.3 Fix (plain bug; test extended, `ANSWER R2-Q4 (b)` in `tests/warmup-confirm.test.js`)

1. **`firms.cover` booked the whole hole as unpaid spending every week.** `production.settle` calls `cover` each week
   with the building's whole shortfall (hole carried in + the week's loss), so `bookUnpaid` added the full hole to
   `spendMonth` / `lineMonth` every week (about 4 x the hole a month, and again every month), and `capToRevenue` cut the
   lines far below what the answer asks. Now only the hole's growth since the last week's cover is booked
   (`bd.unpaid` / `bd.unpaidWk`; a hole that stops growing books nothing; after a week with no shortfall a new hole
   counts from 0).

### 8.4 Trace by reading: the game's bank confidence falls from 60 to 10 at the first month end (week 3)

Confidence moves at a month end by at most 15% of the gap (60 -> 51 at worst); exactly 10 comes only from a Panic entry
(`conf = min(conf, 10)`) or a 50-point contagion hit, and no nation holds foreign bonds or loans at the start (no T-39),
so it is a Panic: the month's write-offs above a third of normal capital.
- **Yorsevholm (week 3, plain mechanism):** its bank opens with deposits = net holders' money = 584 (the -20,537
  treasury and -6,505 building holes are netted in), loans 292, capital 23.4, so the Panic line is a 7.8 loss. Its three
  public buildings in Elelard (trade centre, government offices, school; ADMIN / EDUCATION) hold the holes (-3,382,
  -1,409, -1,714), decayed below 40% of built while their lines stood at 0 in stage A, and run 0 (lines frozen at 0,
  `runCaps`). Stage A never runs the scrap rule; the game's first month end does (`firms.monthStep` -> `shouldScrap` ->
  `scrap`): `forceOverdraft` lends the 6,505 from the home bank and writes it off. Panic (10), capital below 0, failure 1.
  Q-C removes the treasury part of the deposit netting at the next freeze (capital about 338, line about 113), but the
  6,505 still lands on the bank: the trace holds after the next freeze too. NQ5.
- **Wensolmark (and Tirholm), positive treasury:** the treasury does not enter the panic test. Their owners' pools are 0
  (N1), so `cover` pays nothing: losing private buildings mothball a level and go below 0 cash (`monthArrears`), and
  after 3 month ends `bankrupt` writes off what the fire sale (the treasury buys) does not repay. Wensolmark's loan book
  (15,981, rebased on holders' cash including its 25.8k treasury) has its Panic line at 426 (2.7% of loans). N1 (b)
  should refill these pools at the next freeze.

### 8.5 Model questions for the owner (not picked)

- **NQ4. The Q-C start bond fails the debt-service test at the first month end.** Yorsevholm's hole is 17 years of
  revenue, Cascoren's 45: at about 5% the interest is 86% and 223% of revenue (test: 40%), so the AI reschedules at week
  3 (owners lose 20%, no bank loss) and again every 52 weeks until service is under 40% (Yorsevholm about 4 times).
  Options: (a) as built (an honest default of an insolvent start); (b) the start bond counts as rescheduled at week 0
  (one year's grace, +3 premium points); (c) cap the start debt so service is 40% of revenue, the rest as (NQ2) money.
  **Recommend (a), and use the next run's treasury-by-line table to find what dug the holes** (Q-C's trace).
- **NQ5. A treasury-owned building's hole at scrap or bankruptcy.** `forceOverdraft` (pre-N2 rule) puts it on the home
  bank as a written-off loan, while N2 (a) says the hole is paid by the treasury "when it has cash again". Also public
  buildings at line level 0 run 0 and are scrapped by the idle rule, which `mothballStep` already exempts them from.
  Options: (a) as now (the bank eats the hole: Yorsevholm's Panic and failure at week 3); (b) the treasury takes the hole
  over at scrap / bankruptcy (pay treasury -> building, booked on its line; a negative treasury then goes the bond / cap
  way); (c) public buildings are never scrapped by the idle rule (their run is their line's level); (d) stage A runs the
  scrap rule too. **Recommend (b) + (c).**
- **NQ6. Unpaid interest on owners' loans compounds without a cap** (no default rule in stage A): a borrower whose pool
  is spent to 0 by every month end owes T x 1.095^years (about 15 x T after 30 years). Only a claim, never carried (NQ3 (a)),
  but it can swamp the report. Options: (a) as built; (b) no interest accrues while the claim is at or above LIMIT x T;
  (c) the part above LIMIT x T is written off (a stand-in default). **Recommend (b).**

## 9. Round 4: the build of the owner's answers NQ1-NQ8 (16 Dec 2026)

Maths review by reading the code (branch v2 at bcb8be1 plus the uncommitted build). No simulations. `node --test`
passes 557/557 (the NQ5 test extended by the fixes below). Nothing is committed.

### 9.1 Each answer against the code

- **NQ7 (d): matches; conserved; cannot overshoot.** `ownersLend`, its state and its report columns are gone (no other
  reference left). `stagea.topUpPools` runs once in `warmup.freeze`, after the last match and before anything reads
  the holders' cash (loan rebase, `startNations.ownersCash`). In gold: Σ T_n x par_n = k x Σ outputYear x par = Σ max(0,
  cash) x par, so with no pool below 0, Σ need = Σ offer and every pool ends at exactly T; with a pool below 0, Σ need >
  Σ offer, M = Σ offer, the pools above T end at T and the pools below get M x need_n / Σ need < need_n. Each receiver
  gets at most need_n (never above T), each giver pays at most offer_m (never below T). Each pair is `payAcross` OWNERS m
  -> OWNERS n of g / ((1 - FX_FEE) par_m): m loses g / par_m net of the fee it keeps, n gains (1 - fee) a x par_m /
  par_n = g / par_n; m != n always (need and offer exclude each other). Stage A runs with finance off, so no deposits or
  metal move; `goldNet` changes but is not written to the start.
- **NQ5 (b) + (c): matches; no state building loss reaches a bank.** `takeOver` pays the hole (TREASURY -> building,
  `pay`, cash ends at exactly 0) and, at scrap, every loan's principal + arrears (REPAY: arrears first, the loan ends at
  0, so scrap's write-off loop finds nothing); at bankruptcy the arrears only (no sale, no 10% cut, `bankrupt` returns
  before `forceOverdraft`). State works and state sites carry no bank loan (`loan: 0, bank: -1`), so `abandonSite`
  cannot hit a bank for the state either. (Sovereign default on bank-held bonds stays a bank loss by design.) The idle
  rule skips public rows. Bookings: the hole by `bookPaid` (spendWeek, spendTotal only). It cannot double count: a
  treasury-owned building only keeps a hole while its treasury is capped (uncapped, `cover` pays it all), and then
  `bookUnpaid` already counted it as the month's spending.
- **NQ8 (a): matches.** Buildings go inactive only in the finance stage (mothball, bankrupt, scrap), which runs before
  the population stage; `fitStaff` (after ageing, deaths, professions, moves) now zeroes inactive staff as the labour
  stage does, then `allocate` rebuilds `from` over the active staff only, so Σ staff <= own + donor workers at the month
  end. Nothing after the population stage (politics, AI) deactivates a building.
- **NQ4 (b): matches** (`holeOf`: premium total less `debt_level` and `debt_step`, the names `premium` uses).
- **NQ1 (a), NQ2 (a): unchanged.** NQ3, NQ6 moot (no owners' loans).

### 9.2 Pools after the build (changes to s.1, s.7.2 and s.8.2 only)

| Pool | Stage A | Game |
| --- | --- | --- |
| Owners' pool | **No route between nations any more** (as s.1); once, at the freeze, topped up to the fair pool from the pools above it | Unchanged |
| Owners' loan claims | **Gone** | None |
| Negative cash of a treasury-owned building | As s.8.2 (no returner while the treasury stays below 0; written as is at the freeze) | **Returner: its treasury**, by `cover` when the treasury is above 0 or uncapped, else by `takeOver` at the 3rd missed month (bankruptcy) or at scrap; never the bank |
| Treasury | Unchanged | **New spender: `takeOver`**, not capped (NQ10) |

Every pool keeps a spender or a returner. No new creation or destruction of money.

### 9.3 Fixes (plain bugs; test extended, `ANSWER NQ5 (b) + (c)` in `tests/warmup-confirm.test.js`)

1. **`takeOver` left `cover`'s unpaid mark (`bd.unpaid`) at the old hole.** After a bankruptcy takeover the building
   runs on; a new hole under the cap was then booked as the month's spending only once it outgrew the old, paid one
   (R2-Q4 (b) cut short). Now the mark restarts at 0 when the hole is paid.
2. **The takeover reason named the state's nation and its treasury**, not the owner (`own.id`; they differ after a
   cession). Now the owner's.
3. The warm-up report's money table still said the trade balance was "goldNet less the owners' loans"; text fixed.

### 9.4 Model questions for the owner (not picked)

- **NQ9 (builder's): a state building's loans at bankruptcy.** (a) the treasury pays the arrears, the loans run on
  (built); (b) it repays them whole. **Recommend (a).**
- **NQ10 (builder's, widened): a capped treasury taking over a hole.** Not only the unclaimed lands: a treasury-owned
  building only has a hole while its treasury is capped (N2 (a)), so every takeover's hole part is paid by a capped
  treasury, uncapped, every 3 months while the cap lasts (bankruptcy resets the missed months). The builder's (b) "the
  rest is written off" cannot be built as stated: setting a negative cash to 0 either creates money or needs a payer
  (the bank, against NQ5). Options: (a) as built (the treasury may go below 0; the cap's own path then repays it from
  revenue); (c) it pays only from cash above 0, the rest stays the building's hole (and at scrap stays on the closed
  building until the treasury has cash, which needs a new returner). **Recommend (a).**
- **NQ11: the loans a treasury pays at a takeover are booked as the line's spending** (`bookSpend` on STATE_WORKS /
  the public line, so in the month's spending and the cap), though every payment is principal (interest is never
  carried in arrears). Options: (a) as built; (b) book them on REPAY (outside the month's spending, like other debt
  repayment). **Recommend (b).**
