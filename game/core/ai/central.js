// Central bank desk (specs/P7-ai.md s.5; runs when (w + n) % 4 === 0 and the Central bank law is in force, tools as
// P3 tools()). Uses the player's commands (setBankRate, setLendingLimit, setOwnersShare), so its values are held
// (central.manual) and P3's built-in climate rule stays only as the player's "auto" (issue 5). Inputs are read late:
// ai.qIn from the last quarter end (or the scenario override ai.override.q[n]).

import { BANKING, OWNERS_SHARE } from '../finance/banks.js';
import { tools, lendGrowth, CB, MANUAL } from '../finance/centralbank.js';
import { STANDARD } from '../finance/currency.js';
import { bankRateTarget, limitTarget, stepLimit, stepShare } from './score.js';
import { aiReason } from './reasons.js';
import { issue, joblessOf, monthNo } from './util.js';

export const RATE_MOVE = 0.0025;      // issue setBankRate when |T - rateTarget| >= 0.25 point
export const STUCK_WEEKS = 52;        // rate at 2% or 10% for 52 weeks -> rate_stuck
const FAIL_MEMORY = 520;              // growth stance turns guardian for 10 years after a bank failure
const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

/** lendGrowthOf(world, n) -> P3 lending growth over 12 month ends (0 without finance). */
export const lendGrowthOf = (world, n) => (world.central ? lendGrowth(world, n) : 0);
/** joblessIn(world, n) -> P4 unemployment share, or the 0.06 stand-in (term 0) before P4. */
export const joblessIn = (world, n) => joblessOf(world, n) ?? 0.06;

/** inputsOf(world, n) -> { priceRise, lendGrowth, jobless, goldLost }: qIn, each replaced by ai.override.q[n] when set. */
export function inputsOf(world, n) {
  const q = world.ai.qIn, o = world.ai.override?.q?.[n] ?? {};
  const pick = (k, i) => (typeof o[k] === 'number' ? o[k] : q[n * 4 + i]);
  return { priceRise: pick('priceRise', 0), lendGrowth: pick('lendGrowth', 1), jobless: pick('jobless', 2), goldLost: pick('goldLost', 3) };
}

/** failedRecently(world, n) -> a bank failure in n within the last 520 weeks (noFailUntil = failure week + 104). */
export function failedRecently(world, n) {
  const B = world.banks;
  if (!B || !(B.failures?.[n] > 0)) return false;
  return B.noFailUntil[n] - 104 > world.week - FAIL_MEMORY;
}

/** run(ctx, n, dials) -> work units (1). */
export function run(ctx, n, d) {
  const { world, tables, date } = ctx, ai = world.ai, c = world.central;
  if (!c) return 1;
  const t = tools(world, tables, n);
  if (!t.rate) return 1;
  const inp = inputsOf(world, n);
  const gold = world.nations.standard?.[n] === STANDARD.GOLD;

  // Bank rate target (s.5)
  const T = bankRateTarget({ ...inp, r: d.r, gold });
  // While P3's auto rule still holds the rate (no manual bit yet), any difference hands it to the desk.
  const gap = Math.abs(T - c.rateTarget[n]), held = (c.manual[n] & MANUAL.RATE) !== 0;
  if (gap >= RATE_MOVE - 1e-12 || (!held && gap > 1e-12)) {
    if (issue(ctx, n, 'setBankRate', { rate: T })) {
      aiReason(ctx, n, 'central', 'rate_target', { amount: T, because: [
        { factor: 'price_rise', value: inp.priceRise }, { factor: 'lend_growth', value: inp.lendGrowth },
        { factor: 'jobless', value: inp.jobless }, { factor: 'gold_lost', value: gold ? inp.goldLost : 0 },
        { factor: 'stance', value: d.r }] });
    }
  }
  // Rate stuck at a bound for 52 weeks (counted in record): tell the Treasury (P7b uses spending)
  if (ai.stuckWeeks[n] >= STUCK_WEEKS && !ai.stuck[n]) {
    ai.stuck[n] = 1;
    aiReason(ctx, n, 'central', 'rate_stuck', { amount: c.rate[n], because: [{ factor: 'weeks', value: ai.stuckWeeks[n] }] });
  }

  // Lending limit and building-loan limit (T-44): monthly, at the first desk run in or after a month-end week.
  const mNow = monthNo(date);
  if (mNow > ai.limMonth[n]) {
    ai.limMonth[n] = mNow;
    const recent = failedRecently(world, n);
    const guardian = d.stance === 'guardian' || recent;
    if (t.limit) {
      const f = c.limitFactor[n];
      const Fs = limitTarget({ stance: guardian ? 'guardian' : 'growth', lendGrowth: inp.lendGrowth, failedRecently: recent });
      const next = clamp(stepLimit(f, Fs), CB.LIMIT_MIN, CB.LIMIT_MAX);
      if (Math.abs(next - f) > 1e-9 && issue(ctx, n, 'setLendingLimit', { factor: next })) {
        aiReason(ctx, n, 'central', 'limit', { amount: next, because: [{ factor: 'target', value: Fs },
          { factor: 'lend_growth', value: inp.lendGrowth }, { factor: 'failed_recently', value: recent ? 1 : 0 }] });
      }
    }
    if (t.buildingLimit) {
      const share = c.ownersShare[n];
      const law = OWNERS_SHARE[world.nations.banking?.[n] ?? BANKING.CHARTERED];
      const next = guardian
        ? clamp(stepShare({ share, phase: world.banks?.phase?.[n], lawDefault: law }), CB.SHARE_PLAYER[0], CB.SHARE_PLAYER[1])
        : law;
      if (Math.abs(next - share) >= 0.001 && issue(ctx, n, 'setOwnersShare', { share: next })) {
        aiReason(ctx, n, 'central', 'owners_share', { amount: next, because: [{ factor: 'phase', value: world.banks?.phase?.[n] ?? null },
          { factor: 'law_default', value: law }, { factor: 'was', value: share }] });
      }
    }
  }
  return 1;
}
