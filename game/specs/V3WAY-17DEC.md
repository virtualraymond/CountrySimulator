# Victoria 3 way: build spec for decisions 1-6 (17 Dec 2026)

Owner decision of 17 Dec 2026 (bible decisions log, "Raymond: do it the Victoria 3 way"). Maths notes in the bible tab
"Maths notes: Victoria 3 way (17 Dec)". Every open question below is settled (Claude owns maths and details).
Rules for builders: keep each file's line endings (check with node: count \r\n); no long simulations; `node --test
tests/*.test.js` must stay green apart from the known `fix 6: p2_overseas_flood`; write a small unit test per rule.
Do not commit. Do not run tools/warmup.js. Another session is renaming display strings in ui/, data/, tutorial/,
tests/: change UI files only where a rule below names them, and keep edits small.

## 1. Food guarantees and export subsidies are budget lines

Today: guarantee paid in core/trade/traders.js dispatch (~line 1480, `pay(TREASURY[guarantor] -> TRADER[n], loss)`,
loss = max(0, costUnit - dstPrice) x q); export subsidy in core/trade/tariffs.js `paySubsidy` (~221, payAcross,
rate x q x srcPrice, also `nations.subsidyWeek`). Neither calls `bookSpend`; `runCaps` (core/fiscal/budget.js ~278)
puts subsidyWeek into need[SUBSIDIES].

Rule:
- core/fiscal/consts.js: two new obligation lines after REPAY, no slider: FOOD_GUARANTEE = 11, EXPORT_SUBSIDY = 12;
  N_LINE 11 -> 13. Every array sized by N_LINE or with stride 11 (`flows.spendWeek[n*11+line]`, saves, snapshot,
  worker/explain/budget.js, ui budget screen) follows. Search for the literal 11 used as the line count.
- Both payments call `bookSpend(world, n, LINE.X, amount)` in the payer's money. The guarantee switches from `pay` to
  `payAcross` (currency bug: foreign trader got an unconverted amount).
- Export subsidies leave need[SUBSIDIES]; need[EXPORT_SUBSIDY] and need[FOOD_GUARANTEE] = their 4-week average spend.
- Both lines count in `spendMonth` (so capToRevenue and the repayment buffer see them) but not in `lineMonth`.
- worker/explain/budget.js "Also paid this week, not on a budget line": keep the line as a check; it should now read
  ~0. Shown only when off > 0.5% of booked spend.
- Budget screen (ui): two read-only rows "Food guarantees" and "Export subsidies", note "set by your trade orders".
- AI treasury desk (core/ai/treasury.js), deficit order: before the first tax rise, if export subsidy spend > 0 and
  (guarantee + subsidy) > 10% of weekly revenue (52-week basis), drop the costliest export-subsidy exception
  (the same command the player uses). The desk never cancels a guarantee. It raises an alert/reason once a quarter
  when the guarantee line exceeds 25% of weekly revenue ("Food guarantees cost N% of revenue").

### 1 review fixes
- Guarantee loss is in the destination's money (costUnit): convert(loss, dstNation, guarantor) before payAcross and bookSpend.
- Hard-coded stride: core/politics/inputs.js:86 (n*11), worker/history.js spendWeek 'NL', worker/snapshot.js ~526 (nL === LINE_IDS.length): LINE_IDS gains the two ids.
- set_spending (core/fiscal/index.js ~195, 287) refuses the two obligation lines.
- Old saves: re-stride every nN x 11 array (level, need, spendTotal, flows.spendWeek, history rings) on load.
- need[SUBSIDIES] = 4-week average of building-subsidy nudges (levies.js 203, 211). Keep stored 4-week averages per line (subsidyWeek is zeroed in planFlows before runCaps).
- "The desk never cancels a guarantee" means the treasury desk; the AI trade desk (ai/trade.js ~113) keeps its own guarantee rules.

## 2. Migration: a memoryless monthly limit instead of the yearly cap

Today: core/pop/migration.js `run` (~238): scale[s] = min(1, capM/tot, capY/tot), capM = 0.01 x mf x N,
capY = 0.06 x N - prev (12-month ring `Pp.outRing`, written ~274).

Rule:
- Remove capY and the ring use. out_max[s] = R_W x weeks_in_month x N x LAW_OUT[movement law], R_W = 0.0023 a week.
  weeks_in_month = mf x 52/12 (mf = MONTH_WEEKS[month] x 12/52, so weeks = MONTH_WEEKS[month]).
- LAW_OUT by movement law step mv (the same index LAW_MULT uses): [0.25, 0.5, 1] (tied_to_the_land,
  internal_passports, free_movement). Put R_W and LAW_OUT in core/pop/params.js; drop OUT_YEAR, OUT_MONTH.
- scale[s] = min(1, out_max / tot). Emigration is included as today.
- Keep `outRing` in the state only if saves need it; nothing reads it for the cap.
- "capped" tag (worker/snapshot.js ~446): capped[s] = 1 when scale[s] < 1 at the last month end (store scale or a
  flag per state in Pp). Tooltip (ui/screens/population.js ~194): "hit the monthly limit: at most N people a month
  can leave". Migration Explain (worker/explain/people.js ~387 cap_year line) becomes "Moved out this month: X of a
  limit of Y".

### 2 review fixes
- Use Pp.outNoted[s] (already the scale when capped) for the tag. Do not touch bonds.js outRing (a different field). Rewrite tests/audit-labour.test.js ~641 (OUT_MONTH/OUT_YEAR). Rename reason factors cap_month/cap_year to cap_limit.

## 3. Yearly figures: 52 x a 13-week average

Today: core/finance/bonds.js recordWeek (~386): revenueYear = revSum x 52/ringWeeks, outputYear likewise (52-week
ring). fiscal.taxYear and interestYear (core/fiscal/index.js ~166) are raw 52-week ring sums; callers patch with
max(taxYear, revenueYear) (levies.js ~136, abroad.js ~53, diplomacy.js ~317).

Rule:
- X_year = 52 x xbar, xbar <- xbar + (x_week - xbar)/13, for output, revenue, tax and interest (per nation; tax per
  slot if taxYear is per slot). On the first recorded week (ringWeeks/flag 0) xbar = x_week (no ramp).
- If startNations has `outputWeek` / `revenueWeek` (written by a future freeze), xbar starts from them at createWorld,
  so week 0 reads correctly. Add those two fields to the warm-up freeze (tools/warmup.js startNations rows) and the
  schema (tables/schemas/start.js). Do not run the warm-up.
- Keep the rings only if something else reads them (reservesMean keeps its own ring).
- Remove the patches that existed only for the partial ring: the max(taxYear, revenueYear) calls use the new
  taxYear; ui/screens/money/debt.js first-year skip (~198-203, `skip = 13 - fromWeek`) goes.
- Keep limitOf's week-0 Infinity and the campaign dialog's week-0 text only for the case where xbar is still unset
  (no start fields and no week recorded).

### 3 review fixes
- Keep taxRing / intRing (month revenue and interest read them); only taxYear / interestYear become 52 x the average.
- tools/warmup.js ~237 resets the yearly arrays: add the new averages and the first-week flag. Update worker/explain/money.js ~242 (gdp explain).
- Stamp duties and licence fees arrive in lumps: a lump L adds 4L to revenueYear and fades over ~13 weeks. Accepted.

## 4. Famine lowers the standard of living

Today: H.wl (0-99) moves only with income (core/households.js levelStep ~284). Deaths already rise with hunger
(core/pop/vital.js fD) — no change there.

Rule:
- New per-group weekly fed share fE: fE <- fE + 0.25 x (foodFill - fE), foodFill as households.js ~564 computes it
  (start fE = 1).
- New per-group standard of living H.sol = clamp(wl - 50 x (1 - fE), 0, 99); while the group is in famine
  (Pp famine flag) sol <= 24.
- wl stays the spending level (basket, H.rho). Switch every reader of wl that means "how well people live" to sol:
  interest-group mood and unrest (core/politics), the migration prospects term LS_K x wfh x ls (core/pop/migration.js
  ~70; check what I.ls is), radicalism, the Population and State screens' living-standard figures and Why? trails.
  List what you switched in your report.
- Snapshot sends sol where it sent the living standard.

## 5. Whole building levels (revised after the maths review: the model's capacity does not change)

Review finding: rounding capacity up breaks 1836 (653 of 860 seed rows are under 1 level; hiring, rail, ports,
lodging, public buildings and investment returns all read capacity). So capacity stays the economic size in use.

Rule:
- New whole-number field `levels` on every building (not plots): what is built. At createWorld (start rows, seed rows,
  saves without it): levels = max(1, ceil(built - 1e-6)). `capacity` (float, <= levels) stays the size in use and
  every model reader keeps reading it. Wear keeps lowering capacity as today (levels in use fall; levels built stay).
- New construction (core/finance/investment.js site sizing, firms.js ~541 new vintage): on the full tables (not the
  test model, not P10 rail legs) a site is exactly 1 level: capacity = built = levels = 1. staffCap, shrinkToCash,
  the start limit and the level-limit room decide whether to build (all-or-nothing, >= 1 level), not how much.
- Staffing shown = capacity x staffFill / levels (share of the built levels' jobs filled).
- UI: building screen (ui/screens/building.js levelsHtml ~235, worn share ~206): "N levels · K idle · staffing S%".
  Planner (ui/screens/planner.js ~43, 227) sums `levels` (whole). Snapshot sends bLevels.
- set_idle / mothballLevel unchanged.

## 6. Research pace

Today (core/research/research.js rateOf ~115, publicRP ~99, core/research/tree.js ~12): uni 4 RP a level, labs 3,
public = L/100,000 up to 2M then 20 x sqrt(L/2M), academy 2 flat; tier costs 1,500/2,500/4,000/6,000/9,000/12,000.

Rule:
- Academy flat 2 -> 8. Public RP = L/40,000 up to L = 1,000,000, then 25 x sqrt(L/1,000,000) (continuous at 1M).
- University RP 4 -> 10 a level (6 -> 15 with S-ED4, same x1.5), labs 3 -> 8.
- Tier costs 400 / 900 / 1,800 / 3,000 / 5,000 / 7,000; modifiers unchanged.
- Check: Joror (L = 353k) 8.8 + 8 = 16.8 RP/wk; Era I tech of base 400 in about 24 weeks.

## 7. No state-to-state loans (code part)

- Remove the AI lend step: lendStep in core/ai/gaps.js ~120-136. Update tests/warmup-confirm.test.js ~312, tests/p10-scope-gaps.test.js ~128-149 and ~240, scenarios/p10_lend_abroad.json.
- The player/AI lend-abroad command (find it: scenarios/p10_lend_abroad.json shows its name) is refused with code
  `no_state_loans`; keep the code path for old saves but never start new loans. Update or retire its test/scenario.
