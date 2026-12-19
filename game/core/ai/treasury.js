// Treasury desk (specs/P7-ai.md s.4.1-4.2, P7a part; weekly). Cash band, good-year repayment pace, surplus order
// step (1) repay_now. Commands only: set_repay { pace, keep } and repay_now { amount } are P5-budget's (R14), issued
// only while world.fiscal runs (createSim fiscal on). P5-budget's keep is in WEEKS of spending (its buffer), so the
// band low lo = 13 x S x B is sent as keep = 13 x B weeks (the same floor in P5's own spending measure).
// P7b (wave 2): works programme switch, surplus steps 2-3, deficit order, debt guard, tax adoption (s.4.2-4.3).
// Phase 10: surplus step 4 (fund the best Works project above 0.8) is the Works desk's state_build at its lowered bar
// (gaps.worksStateBuild); step 5 lends abroad (gaps.lendStep); step 6 (subsidies) is the Works desk's nudges.

import { PHASE } from '../finance/banks.js';
import { BAND, BAND_IDS, cashBand, bandState, spendBase, worksLevel, taxPick } from './score.js';
import { TAX, N_TAX, N_TAX_SLOTS, N_BAND, LINE, N_LINE, LINE_IDS, RATE, TAX_IDS, DUTY_GOODS } from '../fiscal/consts.js';
import { quarterOf, taxOpen } from '../fiscal/taxes.js';
import { capOf } from '../fiscal/budget.js';
import { NG, TAX_STANCE, NLG, L as LAWG, LG_IDS } from '../politics/consts.js';
import { aiReason } from './reasons.js';
import { issue, joblessOf } from './util.js';
import { tradeYear } from './trade.js';
import { defaultLevel, levelAt, levelLock, lawCap, subventionPart } from '../trade/tariffs.js';
import { TARIFF_LAW_IDS, TARIFF_LEVELS } from '../trade/tariffs.js';
import { ensureLevies } from '../fiscal/levies.js';
import { retryWeek, campaignOpen } from '../politics/laws.js';
import * as people from '../people.js';
import { bureauOf, INSTITUTIONS, levelCost } from '../politics/bureaucracy.js';

export const QUARTER = 13;            // one step a quarter per nation (surplus / deficit orders)
export const SURPLUS_WEEKS = 13;      // weeks in 'surplus' (cash > 1.5 x hi) before the surplus order (Q6)
export const GOOD_JOBLESS = 0.055;
export const WORKS_OFF = 0.055;       // works programme off below 5.5% jobless (lag weeks)
export const DEBT_GUARD = 0.7;        // debt / output: taxes +1 point a quarter
export const ADOPT_COLLECTION = 0.8;  // adopt Profit / Income tax once collection >= 80%
export const LINE_STEP = 0.10;        // surplus: the most underfunded line +10 points a quarter
// Deficit tax step (Phase 10 tuning, REVIEW-W2 item 3, PROVISIONAL): the spec's +1 point a quarter closed a gap of
// half the revenue (the 1836 start: head tax 25%, 1 point = 4% of its yield) only after 3 years of freeze. The
// deficit order now steps ceil(gap / base / 4) points, 1 to DEFICIT_MAX_POINTS: a year's gap (52 S - revenue a
// year) closed over four quarters at the picked tax's base (revenue / rate); P5's rate range still caps it.
export const DEFICIT_MAX_POINTS = 5;
// Works programme affordability (Phase 10 tuning, PROVISIONAL; "no nation defaults"): the programme is paid with works
// bonds, and P3 defaults a government whose debt service passes 40% of its revenue. The AI switches it on only while
// service is under WORKS_SERVICE_ON (half that line) and the band is not frozen, and switches it off at once when
// service reaches WORKS_SERVICE_OFF or the band freezes (p3_contagion with the AI on: works from week 4 on an empty
// treasury, default at week 16, Panic at t5_b's banks at week 20).
export const WORKS_SERVICE_ON = 0.2, WORKS_SERVICE_OFF = 0.3;
const UPPER = 2;                      // income band stepped by the AI (upper; PROV, tbl-ai 3.2 point 9 (b))    // a good year: jobless under 5.5% (P4; unknown before P4 counts as good)

/**
 * spendS(world, n) -> S (s.4.1): scenario override, else ring / 13 floored at revenueYear / 52 x 0.5.
 * Phase 10 AI check: while the ring is filling (ai.spendWeeks < 13) the sum is scaled to 13 weeks (the mean of the weeks
 * recorded, as progress.spend13 does). Before, week 0 saw one week of spending over 13, so S was the floor, every
 * nation with a start treasury read as "surplus" and the Works desk built at the idle bar on money it needed for its
 * budget (Aurelith all-AI year: Tirholm queued state toolworks at week 0 and shops at weeks 4 and 8, then borrowed).
 */
export function spendS(world, n) {
  const o = world.ai.override?.spend?.[n];
  if (typeof o === 'number') return o;
  let sum = 0;
  const ring = world.ai.spendRing, k = world.ai.spendWeeks ?? 13;
  for (let i = 0; i < 13; i++) sum += ring[n * 13 + i];
  if (k > 0 && k < 13) sum *= 13 / k;
  return spendBase({ ringSum: sum, revenueYear: world.nations.revenueYear?.[n] ?? 0 });
}

/** goodYear(world, n) -> no Panic / Depression, works programme off, and (P4) jobless < 5.5% (s.4.2). */
export function goodYear(world, n) {
  const ph = world.banks?.phase?.[n];
  if (ph === PHASE.PANIC || ph === PHASE.DEPRESSION) return false;
  if (world.ai.worksOn[n] || world.fiscal?.works?.[n]) return false;
  const j = joblessOf(world, n);
  return j === null || j < GOOD_JOBLESS;
}

/** bandNow(world, n, d) -> the cash band state run would record now, with no orders or reasons (the player's auto-build). */
export function bandNow(world, n, d) {
  const S = spendS(world, n), { lo, hi } = cashBand({ S, B: d.B }), cash = world.nations.treasury[n];
  return bandState({ cash, lo, hi, S, unsold: cash < -1e-9 });
}

/**
 * run(ctx, n, dials, opts) -> work units (1). opts (the warm-up's stage A only, owner Q7 of 16 Dec 2026, tools/stagea.js):
 * works = false skips the works programme switch (stage A keeps the programme off: the investment stage builds it);
 * lend = false skips surplus step 5 (loans abroad: the frozen start has no table for government loans);
 * tariff = 'direct' lowers the tariff law with setTariff (stage A, politics off); the default 'campaign' asks for the
 * law campaign (owner answer to REVIEW-MONEY-FLOW Q2 (b), 16 Dec 2026).
 */
export function run(ctx, n, d, { works = true, lend = true, tariff = 'campaign' } = {}) {
  const { world } = ctx, ai = world.ai, nat = world.nations;
  const S = spendS(world, n);
  const { lo, hi } = cashBand({ S, B: d.B });
  const cash = nat.treasury[n];
  const unsold = cash < -1e-9;                       // the deficit issue at 6.4 could not sell it all
  const st = bandState({ cash, lo, hi, S, unsold });
  ai.bandLo[n] = lo; ai.bandHi[n] = hi; ai.bandS[n] = S;
  if (st !== ai.band[n]) {
    const was = ai.band[n];
    ai.band[n] = st;
    aiReason(ctx, n, 'treasury', st === BAND.FREEZE ? 'freeze' : 'band', { target: { type: 'band', id: BAND_IDS[st] }, amount: cash,
      because: [{ factor: 'cash', value: cash }, { factor: 'band_low', value: lo }, { factor: 'band_high', value: hi },
        { factor: 'spend_week', value: S }, { factor: 'was', value: BAND_IDS[was] }] });
  }
  ai.surplusWeeks[n] = st === BAND.SURPLUS ? Math.min(32000, ai.surplusWeeks[n] + 1) : 0;
  ai.shortWeeks[n] = st === BAND.SHORT || st === BAND.FREEZE ? Math.min(32000, ai.shortWeeks[n] + 1) : 0;

  // Repayment pace (s.4.2): good year -> pace = temperament repay, keep = band low; else pace 0. On change only.
  const good = goodYear(world, n);
  const pace = good ? d.repay : 0, keep = 13 * d.B;          // keep: weeks of spending (= lo / S)
  if (world.fiscal && (pace !== ai.repayPace[n] || (pace > 0 && keep !== ai.repayKeep[n]))) {
    const args = pace > 0 ? { pace, keep } : { pace: 0 };
    if (issue(ctx, n, 'set_repay', args)) {
      ai.repayPace[n] = pace; ai.repayKeep[n] = pace > 0 ? keep : 0;
      aiReason(ctx, n, 'treasury', 'repay_pace', { amount: pace,
        because: [{ factor: 'good_year', value: good ? 1 : 0 }, { factor: 'phase', value: world.banks?.phase?.[n] ?? null },
          { factor: 'keep_weeks', value: args.keep ?? 0 }, { factor: 'jobless', value: joblessOf(world, n) }] });
    }
  }

  if (!world.fiscal) return 1;
  trackBases(world, n, !!ctx.date?.monthEnd);
  if (works) worksSwitch(ctx, n, d);
  orders(ctx, n, d, { S, hi, cash, st }, lend, tariff === 'direct', tariff === 'off');
  return 1;
}

// ---------------------------------------------------------------- P7b: works programme, taxes, spending (s.4.2-4.3)

/**
 * worksSwitch(ctx, n, d) (s.4.3, R21): the trigger must hold `lag` weeks in a row: on when jobless > worksOn (0.07;
 * Leagues 0.065), off when jobless < 0.055. set_works { on: true, level } with level = min(1 + k, law cap) (Q2:
 * need-based programme, slump response on top); set_works { on: false }. Not while the budget is forced (P5 rejects).
 */
export function worksSwitch(ctx, n, d) {
  const { world } = ctx, ai = world.ai, F = world.fiscal;
  // AI nations run no works programme, as in Victoria 3 (18 Dec 2026): sites hire nobody, so it made no jobs; jobs come
  // from the subsidised construction sector. A programme on is switched off; its sites finish. The player's auto-budget keeps it.
  if (ai.isAI?.[n]) { if (F.works[n] && !F.forced[n]) issue(ctx, n, 'set_works', { on: false }); return; }
  const j = joblessOf(world, n);
  if (j === null) return;
  const on = ai.worksOn[n] === 1;
  const nat = world.nations, rev = nat.revenueYear?.[n] ?? 0, svc = nat.serviceYear?.[n] ?? 0;
  const service = rev > 0 ? svc / rev : svc > 0 ? Infinity : 0;
  const frozen = ai.band[n] === BAND.FREEZE;
  const broke = service >= WORKS_SERVICE_OFF || frozen;               // affordability stop (PROVISIONAL)
  // P5 turns works off under a forced budget; once it lifts, the AI's programme is switched back on (no new reason).
  if (on && !broke && !F.works[n] && !F.forced[n] && j >= WORKS_OFF) issue(ctx, n, 'set_works', { on: true, level: worksLevel({ k: d.k, cap: capOf(world, n) }) });
  // Freeze stop hysteresis (Phase 10 AI tuning, PROVISIONAL): a programme stopped because the band froze (a deficit
  // issue went unsold) stays off until the treasury is back in its band (cash >= band low). Before, 'freeze' and
  // 'short' alternated as the weekly issues sold or not, and the switch flipped on and off every 4-5 weeks
  // (Aurelith all-AI year on the current start: Rosrosmark on at weeks 3, 11, 24, 37 and off at 7, 12, 25, 38).
  const hold = ai.worksHold;
  if (hold && hold[n] && ai.band[n] !== BAND.SHORT && !frozen) hold[n] = 0;
  const held = !!(hold && hold[n]);
  const trig = on ? j < WORKS_OFF || broke : j > d.worksOn && service < WORKS_SERVICE_ON && !frozen && !held;
  ai.worksWeeks[n] = trig ? Math.min(32000, ai.worksWeeks[n] + 1) : 0;
  if ((ai.worksWeeks[n] < d.lag && !(on && broke)) || (!on && F.forced[n])) return;
  const level = worksLevel({ k: d.k, cap: capOf(world, n) });
  if (!issue(ctx, n, 'set_works', on ? { on: false } : { on: true, level })) return;
  ai.worksOn[n] = on ? 0 : 1;
  ai.worksWeeks[n] = 0;
  if (on && frozen && hold) hold[n] = 1;
  aiReason(ctx, n, 'treasury', on ? 'works_off' : 'works_on', { amount: on ? 0 : level,
    because: [{ factor: 'jobless', value: j }, { factor: 'threshold', value: on ? WORKS_OFF : d.worksOn }, { factor: 'service_revenue', value: service },
      { factor: 'weeks_held', value: d.lag }, { factor: 'slump_response', value: d.k }] });
}

/** cloutOf(world, n, g) -> P5 clout share of group g (1/6 each before P5-politics). */
const cloutOf = (world, n, g) => world.politics?.clout?.[n * NG + g] ?? 1 / NG;

/** taxView(world, n) -> { on, rate, max, min, weight, base } per tax (taxPick input). Duty never stepped (per good). */
export function taxView(world, n, emergency = false) {
  const F = world.fiscal, w1 = Math.max(1, world.week + 1);
  const v = { on: new Uint8Array(N_TAX), rate: new Float64Array(N_TAX), max: new Float64Array(N_TAX), min: new Float64Array(N_TAX),
    weight: new Float64Array(N_TAX), base: new Float64Array(N_TAX) };
  for (let t = 0; t < N_TAX; t++) {
    const i = n * N_TAX + t, inc = t === TAX.INCOME;
    v.on[t] = t !== TAX.DUTY && F.on[i] ? 1 : 0;
    v.rate[t] = inc ? F.band[n * N_BAND + UPPER] : F.rate[i];
    const legal = inc ? RATE.BAND_MAX[UPPER] : RATE.MAX[t];
    // V3 00_default_strategy: normal maximum High, Very High in financial
    // emergencies. Match the levels used by politics/loyalty.pressure.
    v.max[t] = emergency || t === TAX.DUTY ? legal : t === TAX.PROFIT ? 0.15 : 0.85 * legal;
    v.min[t] = inc ? RATE.BAND_MIN[UPPER] : Math.max(RATE.MIN[t], RATE.AI_MIN[t]);   // AI never below V3's 'low'
    let wt = 0;
    for (let g = 0; g < NG; g++) wt += cloutOf(world, n, g) * Math.max(0, -TAX_STANCE[t][g]);
    v.weight[t] = wt;
    const revYear = F.revTotal[n * N_TAX_SLOTS + t] / w1 * 52;
    v.base[t] = v.rate[t] > 0 ? revYear / v.rate[t] : 0;
    const be = world.ai.taxBaseE, ok = world.ai.taxBaseOk;          // measured base (trackBases), when there is one
    if (be?.length === world.dims.nNations * N_TAX && ok[n * N_TAX + t]) v.base[t] = 52 * be[n * N_TAX + t];
  }
  return v;
}

export const BASE_EMA = 1 / 3;        // monthly smoothing of the measured tax bases (about a quarter)

/**
 * trackBases(world, n, monthEnd): called every week before the orders; measures at month ends only, so a monthly tax
 * (profit, paid at the month end) is counted once a window. Per steppable tax t the revenue since the last
 * month end (revTotal), ÷ the weeks since, ÷ the rate in force = its base (money a week per unit of rate), smoothed
 * (BASE_EMA a month) in ai.taxBaseE; the other revenue (duties, tariffs) a week likewise in ai.otherE. A tax at rate 0
 * keeps its last base. The first month end only records where revTotal stands (a whole month is measured from the
 * second). Fields created here (older saves too).
 */
export function trackBases(world, n, monthEnd) {
  const ai = world.ai, F = world.fiscal, nN = world.dims.nNations;
  if (ai.taxBaseE?.length !== nN * N_TAX) {
    ai.taxBaseE = new Float64Array(nN * N_TAX); ai.taxBaseOk = new Uint8Array(nN * N_TAX);
    ai.otherE = new Float64Array(nN); ai.otherOk = new Uint8Array(nN);
    ai.taxSeen = new Float64Array(nN * N_TAX_SLOTS); ai.taxSeenWeek = new Int32Array(nN).fill(-1);
  }
  if (!monthEnd) return;
  const last = ai.taxSeenWeek[n], dw = world.week - last;
  const view = last >= 0 && dw > 0 ? taxView(world, n) : null;
  let other = 0;
  for (let k = 0; k < N_TAX_SLOTS; k++) {
    const i = n * N_TAX_SLOTS + k, rev = F.revTotal[i] - ai.taxSeen[i];
    ai.taxSeen[i] = F.revTotal[i];
    if (!view) continue;
    if (k >= N_TAX || !view.on[k]) { other += rev / dw; continue; }
    const r = view.rate[k];
    if (!(r > 0)) continue;
    const j = n * N_TAX + k, b = rev / dw / r;
    ai.taxBaseE[j] = ai.taxBaseOk[j] ? ai.taxBaseE[j] + BASE_EMA * (b - ai.taxBaseE[j]) : b;
    ai.taxBaseOk[j] = 1;
  }
  if (view) {
    ai.otherE[n] = ai.otherOk[n] ? ai.otherE[n] + BASE_EMA * (other - ai.otherE[n]) : other;
    ai.otherOk[n] = 1;
  }
  ai.taxSeenWeek[n] = world.week;
}

/**
 * currentRevenue(world, n, view) -> a year's taxes at today's rates: 52 x (Σ_t on rate_t x base_t + other), from the
 * measured bases (trackBases); null until every open steppable tax has one.
 */
export function currentRevenue(world, n, view) {
  const ai = world.ai, be = ai.taxBaseE;
  if (!(be?.length === world.dims.nNations * N_TAX) || !ai.otherOk?.[n]) return null;
  let wk = ai.otherE[n];
  for (let t = 0; t < N_TAX; t++) {
    if (!view.on[t]) continue;
    if (!ai.taxBaseOk[n * N_TAX + t]) { if (view.rate[t] > 0) return null; continue; }
    wk += view.rate[t] * be[n * N_TAX + t];
  }
  return 52 * wk;
}

/** highestRate(view) -> the open tax with the highest rate that can still be cut a point (ties: lower index); -1 if none. */
export function highestRate(view) {
  let best = -1;
  for (let t = 0; t < view.on.length; t++) {
    if (!view.on[t] || !(view.rate[t] - 0.01 >= view.min[t] - 1e-12)) continue;
    if (best < 0 || view.rate[t] > view.rate[best] + 1e-12) best = t;
  }
  return best;
}

/** taxStep(ctx, n, t, dir, why, view, extra, points = 1) -> true when set_tax (1 point = 0.01; income: the upper band) was issued. */
function taxStep(ctx, n, t, dir, why, view, extra = [], points = 1) {
  const { world } = ctx, F = world.fiscal;
  if (F.lastQ[n * N_TAX + t] === quarterOf(world, world.week + 1)) return false;   // P5: one change a tax a quarter
  let rate = Math.round((view.rate[t] + 0.01 * points * dir) * 1e6) / 1e6;
  if (dir > 0) rate = Math.min(rate, view.max[t]);
  else rate = Math.max(rate, view.min[t]);
  if (dir * (rate - view.rate[t]) <= 1e-9) return false;
  const args = t === TAX.INCOME ? { tax: 'income', band: 'upper', rate } : { tax: TAX_IDS[t], rate };
  if (!issue(ctx, n, 'set_tax', args)) return false;
  world.ai.lastTax[n] = world.week;
  aiReason(ctx, n, 'treasury', 'tax', { target: { type: 'tax', id: TAX_IDS[t] }, amount: rate,
    because: [{ factor: why, value: dir }, { factor: 'payers_clout', value: view.weight[t] }, ...extra] });
  return true;
}

/**
 * orders(ctx, n, d, band) (s.4.2-4.3; one step a quarter per nation, ai.lastStep):
 *   (owner answers of 16 Dec 2026, audit M2: the surplus order falls back to the tax with the highest rate when no hated tax
 *   can be cut and no line raised (step 3b); the deficit order stops once the gap at the current rates, currentRevenue, is closed.)
 *   surplus (13 weeks above 1.5 x hi, Q6): (1) repay_now { cash - hi } if in debt; (2) cut the most hated tax 1 point;
 *   (3) raise the most underfunded line (lines 0-7) 10 points, up to its need (level 1) and the law cap; (3b) no hated
 *   tax to cut and no line to raise: cut the tax with the highest rate 1 point (fiscal N2 (b), 16 Dec 2026); then (owner
 *   answer to REVIEW-MONEY-FLOW Q1 (a) + (b), 16 Dec 2026) (3c) the highest consumption duty -1 point (dutyStep), (3d) an
 *   adopted tax still collecting at its floor switched off (offStep: the income tax's 5% upper band), (3e) a licence fee
 *   cancelled (licenceStep); (3f) every tax lever spent and lines 0-7 full: lower the tariff law one level (tariffStep;
 *   owner answer W2 (a); in a game by the law campaign, Q2 (b); before loans abroad, Q7 (a));
 *   (4) fund Works: the Works desk's state_build at its 0.8 bar; (5) lend abroad (gaps.lendStep); (6) subsidies: Works desk nudges.
 *   deficit ('short' or 'freeze' for lag weeks): (1) the tax whose payers have least clout +1 point; (2) delay Works:
 *   no state works queue yet; (3) bonds: P3 issues when the treasury is below 0.
 *   debt guard (debt / output >= 0.7): tax +1 point a quarter (works kept on; > 0.8 is P3's tax-crisis alert, then the bond market).
 *   adopt Profit tax / Income tax once their gate is open, collection >= 80% and the band is short or frozen (Q1 (b): only
 *   when the desk needs revenue, never in a surplus; set_tax_on; P5 runs the budget act).
 */
function orders(ctx, n, d, { S, hi, cash, st }, lend = true, direct = false, noTariff = false) {
  const { world } = ctx, ai = world.ai, F = world.fiscal, nat = world.nations, w = world.week;
  const out = nat.outputYear?.[n] ?? 0, debt = nat.debt?.[n] ?? 0;
  const emergency = st === BAND.FREEZE || (out > 0 && debt / out >= DEBT_GUARD);
  const view = taxView(world, n, emergency);
  const revNow = currentRevenue(world, n, view);           // a year's taxes at today's rates (null until measured)
  const stepFree = w - ai.lastStep[n] >= QUARTER;
  // V3 min_tax_level = low: a tax below the AI floor goes straight up to it (one change, at most one a tax a quarter)
  for (let t = 0; t < N_TAX; t++) {
    if (!view.on[t] || !(view.rate[t] < view.min[t] - 1e-9) || t === TAX.INCOME) continue;
    // the week's later orders read the floor rate (commands apply next week; one change a tax a quarter)
    if (taxStep(ctx, n, t, +1, 'tax_floor', view, [], Math.ceil(100 * (view.min[t] - view.rate[t]) - 1e-9))) view.rate[t] = view.min[t];
  }
  // Retire exceptional rates one tax per quarter once normal reserves and
  // current receipts cover spending. This includes inherited save rates.
  if (!emergency && stepFree && st !== BAND.SHORT && (revNow ?? nat.revenueYear?.[n] ?? 0) >= 52 * S) {
    for (let t = 0; t < N_TAX; t++) {
      if (!view.on[t] || view.rate[t] <= view.max[t] + 1e-9) continue;
      const points = 100 * (view.rate[t] - view.max[t]);
      if (taxStep(ctx, n, t, -1, 'tax_recovery', view, [], points)) {
        ai.lastStep[n] = w;
        ai.surplusWeeks[n] = 0;
        return;
      }
    }
  }
  if (ai.surplusWeeks[n] >= SURPLUS_WEEKS && stepFree) {
    let done = false;
    const amount = cash - hi;
    if (nat.debt?.[n] > 0 && amount > 0 && issue(ctx, n, 'repay_now', { amount })) {
      done = true;
      aiReason(ctx, n, 'treasury', 'repay', { amount,
        because: [{ factor: 'cash', value: cash }, { factor: 'band_high', value: hi }, { factor: 'debt', value: nat.debt[n] }] });
    }
    if (!done) {
      // owner answer of 16 Dec 2026 (audit M2 (a), F6): the most hated tax first
      const hated = taxPick(view, 'cut');
      if (hated >= 0) done = taxStep(ctx, n, hated, -1, 'surplus', view, [{ factor: 'hated_per_pound', value: view.weight[hated] / Math.max(1e-9, view.base[hated]) }]);
    }
    if (!done) done = raiseLine(ctx, n);
    if (!done) done = institutionStep(ctx, n, +1);             // V3 AI invests in institutions (score 10 each, 00_ai.txt divisor): one level
    if (!done) {
      // when no hated tax is left above its minimum and no line is underfunded: the tax with the highest rate (a tax no
      // group dislikes, raised by the deficit order, is cut back too: no ratchet). Owner answer to fiscal N2 (b), 16 Dec
      // 2026: this comes AFTER raising an underfunded line (was: before it, at step 2)
      const t = highestRate(view);
      if (t >= 0) done = taxStep(ctx, n, t, -1, 'surplus', view, [{ factor: 'highest_rate', value: view.rate[t] }]);
    }
    // owner answer to REVIEW-MONEY-FLOW Q1 (a) + (b), 16 Dec 2026: the revenue the desk could not cut before the tariff
    if (!done) done = dutyStep(ctx, n);                        // step 3c: the highest consumption duty -1 point
    if (!done) done = offStep(ctx, n, view);                   // step 3d: an adopted tax still collecting at its floor off
    if (!done) done = licenceStep(ctx, n);                     // step 3e: a licence fee cancelled
    if (!done && !noTariff) done = tariffStep(ctx, n, view, cash, hi, direct); // step 3f (owner answer W2 (a); Q2 (b); Q7 (a): before loans abroad)
    // step 5 (loans abroad) was removed: no state-to-state loans (V3WAY-17DEC s.7); `lend` is kept as an ignored option
    if (done) { ai.lastStep[n] = w; ai.surplusWeeks[n] = 0; }
  } else if (ai.shortWeeks[n] >= d.lag && stepFree && (st === BAND.SHORT || st === BAND.FREEZE)) {
    // owner answer of 16 Dec 2026 (audit M2): the order stops once the gap at the CURRENT rates is closed (a year's
    // spending vs a year's taxes at today's rates), not when 13 weeks of cash are saved (that wound up 30% past balance)
    // V3WAY-17DEC s.1: before the first tax rise, drop the costliest export-subsidy exception while guarantees + subsidies
    // are over 10% of weekly revenue (the treasury desk never cancels a guarantee)
    if (obligationStep(ctx, n)) ai.lastStep[n] = w;
    else deficitTax();
  }
  function deficitTax() {
    const t = taxPick(view, 'raise');
    const gap = 52 * S - (revNow ?? nat.revenueYear?.[n] ?? 0);
    const pts = t >= 0 && view.base[t] > 0 && gap > 0 ? Math.min(DEFICIT_MAX_POINTS, Math.max(1, Math.ceil(100 * gap / view.base[t] / 4 - 1e-9))) : 1;
    if (t >= 0 && gap > 0 && taxStep(ctx, n, t, +1, 'deficit', view, [{ factor: 'cash', value: cash }, { factor: 'gap_year', value: gap }], pts)) ai.lastStep[n] = w;
    else if (t < 0 && gap > 0 && institutionStep(ctx, n, -1, gap)) ai.lastStep[n] = w;   // no tax left to raise: one institution level fewer
  }
  // Debt guard (s.4.3): debt / outputYear >= 0.7 -> +1 point a quarter.
  if (out > 0 && debt / out >= DEBT_GUARD && w - ai.lastTax[n] >= QUARTER) {
    const t = taxPick(view, 'raise');
    if (t >= 0) taxStep(ctx, n, t, +1, 'debt_output', view, [{ factor: 'debt_output', value: debt / out }]);
  }
  // Adopt Profit / Income tax (tbl-ai 3.2): gate open, national collection >= 80%, one a quarter, no campaign running;
  // owner answer to REVIEW-MONEY-FLOW Q1 (b), 16 Dec 2026: only when the desk needs revenue (band short or frozen),
  // never in a surplus (was: whenever the gate was open, a one-way ratchet on revenue)
  const needs = st === BAND.SHORT || st === BAND.FREEZE;
  if (needs && w - ai.lastTax[n] >= QUARTER && !world.politics?.campaign?.[n]) {
    const coll = collectionOf(world, n);
    for (const t of [TAX.PROFIT, TAX.INCOME]) {
      const i = n * N_TAX + t;
      if (F.on[i] || coll < ADOPT_COLLECTION || !taxOpen(world, ctx.tables, n, t)) continue;
      if (F.lastQ[i] === quarterOf(world, w + 1)) continue;
      if (issue(ctx, n, 'set_tax_on', { tax: TAX_IDS[t], on: true })) {
        ai.lastTax[n] = w;
        aiReason(ctx, n, 'treasury', 'adopt_tax', { target: { type: 'tax', id: TAX_IDS[t] }, amount: coll,
          because: [{ factor: 'collection', value: coll }, { factor: 'bar', value: ADOPT_COLLECTION }] });
        break;
      }
    }
  }
}

/**
 * obligationStep(ctx, n) -> true when it dropped a subvention (V3WAY-17DEC s.1). Subvention spend > 0 and
 * (food guarantees + subventions, 4-week average need) > 10% of weekly revenue (revenueYear / 52): the costliest subvention
 * in force (its rate x the good's yearly trade, exports or imports) returns to the legal default, by the same command the
 * player uses (setTariffLevel; a level in its cooldown is skipped). Never a
 * guarantee. Also notes, once a quarter, when the guarantee line alone is over 25% of weekly revenue.
 */
export const OBLIGATION_SHARE = 0.10, GUARANTEE_NOTE_SHARE = 0.25;
export function obligationStep(ctx, n) {
  const { world, tables } = ctx, F = world.fiscal, ai = world.ai;
  const rev = (world.nations.revenueYear?.[n] ?? 0) / 52;
  if (!F || !(rev > 0)) return false;
  const guar = F.need[n * N_LINE + LINE.FOOD_GUARANTEE], sub = F.need[n * N_LINE + LINE.EXPORT_SUBSIDY];
  if (guar > GUARANTEE_NOTE_SHARE * rev && world.week - ai.lastGuaranteeNote[n] >= QUARTER) {
    ai.lastGuaranteeNote[n] = world.week;
    aiReason(ctx, n, 'treasury', 'guarantee_cost', { amount: guar / rev,
      because: [{ factor: 'guarantee_share', value: guar / rev }, { factor: 'guarantee_week', value: guar }, { factor: 'revenue_week', value: rev }] });
  }
  if (!(sub > 0) || !(guar + sub > OBLIGATION_SHARE * rev)) return false;
  const law = world.nations.tariffLevel?.[n] ?? 0;
  let best = null, cost = -1, bestDir = null;
  for (let g = 0; g < world.dims.nGoods; g++) {
    for (const dir of ['export', 'import']) {
      const lv = levelAt(world, dir, n, g);
      if (lv >= 0 || levelLock(world, dir, n, g).locked) continue;
      const c = subventionPart(lv, lawCap(law, dir === 'export' ? 'expS' : 'impS')) * tradeYear(world, n, g, dir === 'export' ? 'out' : 'in');
      if (c > cost) { cost = c; best = tables.goods.rows[g].id; bestDir = dir; }
    }
  }
  if (best === null || !issue(ctx, n, 'setTariffLevel', { good: best, dir: bestDir, level: defaultLevel(world, n, bestDir) })) return false;
  aiReason(ctx, n, 'treasury', 'drop_subsidy', { target: { type: 'good', id: best }, amount: cost,
    because: [{ factor: 'obligations_share', value: (guar + sub) / rev }, { factor: 'bar', value: OBLIGATION_SHARE }, { factor: 'subsidy_week', value: sub }] });
  return true;
}

/** collectionOf(world, n) -> mean P5 collection rate over n's states. */
export function collectionOf(world, n) {
  const F = world.fiscal, nat = world.states.nation;
  let t = 0, k = 0;
  for (let s = 0; s < nat.length; s++) if (nat[s] === n) { t += F.collect[s]; k++; }
  return k ? t / k : 0;
}

/**
 * dutyPick(ctx, n) -> the dutiable good with the highest consumption duty above 0 that set_duty can lower now (duty tax
 * on, its gate open, no duty change this quarter; ties: the lower good index), else -1.
 */
export function dutyPick(ctx, n) {
  const { world, tables } = ctx, F = world.fiscal, nG = world.dims.nGoods, i = n * N_TAX + TAX.DUTY;
  if (!F.on[i] || !taxOpen(world, tables, n, TAX.DUTY)) return -1;
  let best = -1;
  for (const id of DUTY_GOODS) {
    const g = tables.goods.index.get(id);
    if (g === undefined || !(F.duty[n * nG + g] > 1e-12)) continue;
    if (best < 0 || F.duty[n * nG + g] > F.duty[n * nG + best] + 1e-12 || (Math.abs(F.duty[n * nG + g] - F.duty[n * nG + best]) <= 1e-12 && g < best)) best = g;
  }
  return best;
}

/**
 * dutyStep(ctx, n) -> true when set_duty cut the highest consumption duty 1 point (surplus step 3c; owner answer to
 * REVIEW-MONEY-FLOW Q1 (a), 16 Dec 2026: duties were revenue the desk never cut). One duty change a quarter (P5).
 */
function dutyStep(ctx, n) {
  const { world, tables } = ctx, F = world.fiscal, g = dutyPick(ctx, n);
  if (g < 0 || F.lastQ[n * N_TAX + TAX.DUTY] === quarterOf(world, world.week + 1)) return false;
  const was = F.duty[n * world.dims.nGoods + g], rate = Math.max(RATE.DUTY_MIN, Math.round((was - 0.01) * 1e6) / 1e6);
  const good = tables.goods.rows[g].id;
  if (!issue(ctx, n, 'set_duty', { good, rate })) return false;
  world.ai.lastTax[n] = world.week;
  aiReason(ctx, n, 'treasury', 'duty', { target: { type: 'good', id: good }, amount: rate,
    because: [{ factor: 'surplus', value: -1 }, { factor: 'duty_was', value: was }] });
  return true;
}

/**
 * offPick(view) -> an adopted tax (profit, income) that is on, at its floor and still collecting there (floor above 0:
 * the income tax's upper band, 5%), else -1 (owner answer to REVIEW-MONEY-FLOW Q1 (b), 16 Dec 2026).
 */
export function offPick(view) {
  for (const t of [TAX.PROFIT, TAX.INCOME]) if (view.on[t] && view.min[t] > 0 && view.rate[t] <= view.min[t] + 1e-12) return t;
  return -1;
}

/** offStep(ctx, n, view) -> true when set_tax_on { on: false } switched off offPick's tax (surplus step 3d). */
function offStep(ctx, n, view) {
  const { world } = ctx, F = world.fiscal, t = offPick(view);
  if (t < 0 || F.lastQ[n * N_TAX + t] === quarterOf(world, world.week + 1)) return false;
  if (!issue(ctx, n, 'set_tax_on', { tax: TAX_IDS[t], on: false })) return false;
  world.ai.lastTax[n] = world.week;
  aiReason(ctx, n, 'treasury', 'drop_tax', { target: { type: 'tax', id: TAX_IDS[t] }, amount: 0,
    because: [{ factor: 'surplus', value: -1 }, { factor: 'rate_floor', value: view.min[t] }] });
  return true;
}

/** licencePick(world, n) -> the id of n's oldest licence-fee nudge, else -1. */
export function licencePick(world, n) {
  if (!world.fiscal) return -1;
  let id = -1;
  for (const x of ensureLevies(world).nudges) if (x.nation === n && x.kind === 'licence' && (id < 0 || x.id < id)) id = x.id;
  return id;
}

/** licenceStep(ctx, n) -> true when nudge { cancel } ended a licence fee (surplus step 3e; owner answer to Q1, 16 Dec 2026). */
function licenceStep(ctx, n) {
  const id = licencePick(ctx.world, n);
  if (id < 0 || !issue(ctx, n, 'nudge', { cancel: id })) return false;
  aiReason(ctx, n, 'treasury', 'licence_off', { target: { type: 'nudge', id }, amount: 0, because: [{ factor: 'surplus', value: -1 }] });
  return true;
}

/**
 * tariffStep(ctx, n, view, cash, hi, direct) -> true when n's tariff law was stepped down one level (owner answer W2 (a)
 * of 16 Dec 2026, the surplus order's last tax step, stage A and the game): only when no tax lever is left (no hated
 * tax, no highest rate, no duty, no adopted tax at its floor, no licence fee: steps 2-3e) and lines 0-7 are at their
 * cap, and n's tariff is above free trade. Owner answer to REVIEW-MONEY-FLOW Q2 (b), 16 Dec 2026: in a game the desk
 * asks for the lower-tariff law campaign (startCampaign, checked with the command's own rules; the Cabinet's 10-year
 * no-reversal memory is set), and a customs-union member that does not lead its union is skipped (the leader's law
 * applies to its imports from outside); only stage A (direct, politics off) sets the law's own field with setTariff
 * (nations.tariffLevel, the P1-P3 source of truth; with politics off in a game too). The step waits while a campaign runs.
 */
function tariffStep(ctx, n, view, cash, hi, direct = false) {
  const { world, tables } = ctx, F = world.fiscal, P = world.politics, lvl = world.nations.tariffLevel?.[n] ?? 0;
  if (!(lvl > 0) || P?.campaign?.[n]) return false;
  const U = world.diplo?.union;
  if (U && U[n] >= 0 && U[n] !== n) return false;
  if (taxPick(view, 'cut') >= 0 || highestRate(view) >= 0 || dutyPick(ctx, n) >= 0 || offPick(view) >= 0 || licencePick(world, n) >= 0) return false;
  // "lines 0-7 full" = no line the desk could raise (raiseLine's own test): a line with no need (no hospitals, no
  // subsidies, no state sites) spends nothing at any level and raiseLine never lifts it, so it must not block the step
  // (REVIEW-MONEY-FLOW fix, 16 Dec 2026: after a revenue cap, capToRevenue, had scaled such a line down, the tariff
  // step could never fire again)
  const cap = Math.min(1, capOf(world, n));
  for (let l = 0; l <= LINE.RELIEF; l++) if (l !== LINE.STATE_WORKS && F.level[n * N_LINE + l] < cap - 1e-9 && F.need[n * N_LINE + l] > 0) return false;
  const because = [{ factor: 'surplus', value: cash - hi }, { factor: 'tariff_was', value: TARIFF_LEVELS[lvl] }, { factor: 'band_high', value: hi }];
  if (direct || !P?.law) {
    if (!issue(ctx, n, 'setTariff', { level: lvl - 1 })) return false;
    aiReason(ctx, n, 'treasury', 'tariff', { target: { type: 'law', id: TARIFF_LAW_IDS[lvl - 1] }, amount: lvl - 1, because });
    return true;
  }
  const i = n * NLG + LAWG.TARIFF, cur = P.law[i], step = cur - 1;
  if (!(step >= 0) || retryWeek(world, tables, n, LAWG.TARIFF, step) > world.week + 1 || !campaignOpen(ctx, people, n, LAWG.TARIFF, step).ok) return false;
  if (!issue(ctx, n, 'startCampaign', { lawGroup: LG_IDS[LAWG.TARIFF], step: TARIFF_LAW_IDS[step] })) return false;
  aiReason(ctx, n, 'treasury', 'tariff_campaign', { target: { type: 'law', id: TARIFF_LAW_IDS[step] }, amount: step, because });
  return true;
}

/**
 * institutionStep(ctx, n, dir, gap) -> true when one institution of the Bureaucracy registry (politics/bureaucracy.js INSTITUTIONS:
 * Schools, Workplace Safety, ...) moved one investment level. Victoria 3's choice (common/defines/00_ai.txt 702
 * INSTITUTION_CURRENT_INVESTMENT_DIVISOR 0.25): each institution's AI score (00_default_strategy.txt, 10 each) / (1 + 0.25 x its
 * levels after the first). dir +1 (surplus order): the highest score whose next level fits in the Bureaucracy room (produced covers
 * used plus that level); dir -1 (Bureaucracy short and the deficit order can raise no tax): the lowest score, not below its minimum.
 * Ties go to registry order. Not ported: the GDP-scaled spending cap and random factor (00_ai.txt 701, 703-706): our room rule
 * stands for them. Reason '<id>' / '<id>_cut'.
 */
export function institutionStep(ctx, n, dir, gap = 0) {
  const { world, tables } = ctx, bu = bureauOf(world, tables, n);
  if (dir < 0 && !(bu.used > bu.produced)) return false;
  let best = null, bestScore = 0, bestCost = 0;
  for (const inst of INSTITUTIONS) {
    if (!inst.range || !inst.cmd) continue;
    const [lo, hi] = inst.range(world, n, tables), lv = inst.level(world, n), to = lv + dir;
    if (hi === 0 || to < lo || to > hi) continue;
    const cost = levelCost(world, tables, n, inst.id);
    if (dir > 0 && bu.produced < bu.used + cost) continue;
    const score = (inst.score ?? 10) / (1 + 0.25 * Math.max(0, lv - 1));
    if (!best || (dir > 0 ? score > bestScore : score < bestScore)) { best = inst; bestScore = score; bestCost = cost; }
  }
  if (!best) return false;
  const to = best.level(world, n) + dir;
  if (!issue(ctx, n, best.cmd, { level: to })) return false;
  aiReason(ctx, n, 'treasury', dir > 0 ? best.id : `${best.id}_cut`, { target: { type: 'institution', id: best.id }, amount: to,
    because: [{ factor: 'cost_level', value: bestCost }, { factor: 'ai_score', value: bestScore }, { factor: 'bureaucracy_produced', value: bu.produced }, { factor: 'bureaucracy_used', value: bu.used }, ...(gap > 0 ? [{ factor: 'gap_year', value: gap }] : [])] });
  return true;
}

/** raiseLine(ctx, n) -> true when set_spending raised the most underfunded line ((1 - level) x need, lines 0-7) 10 points. */
function raiseLine(ctx, n) {
  const { world } = ctx, F = world.fiscal, cap = Math.min(1, capOf(world, n));
  let best = -1, gap = 0;
  for (let l = 0; l <= LINE.RELIEF; l++) {
    if (l === LINE.STATE_WORKS) continue;                    // no slider
    const lv = F.level[n * N_LINE + l], g = (cap - lv) * F.need[n * N_LINE + l];
    if (lv < cap - 1e-9 && g > gap) { gap = g; best = l; }
  }
  if (best < 0 || F.forced[n]) return false;
  const level = Math.min(cap, Math.round((F.level[n * N_LINE + best] + LINE_STEP) * 1e6) / 1e6);
  if (!issue(ctx, n, 'set_spending', { line: LINE_IDS[best], level })) return false;
  aiReason(ctx, n, 'treasury', 'spend', { target: { type: 'line', id: LINE_IDS[best] }, amount: level,
    because: [{ factor: 'underfunded', value: gap }, { factor: 'need_week', value: F.need[n * N_LINE + best] }] });
  return true;
}

