// Government loans abroad (INDEX s.7 gap "lend_abroad", P7b placeholder; design aiui.md s.4 surplus order step 5,
// politics.md s.6 "Loans and debt", tbl-ai 3.6 "loans abroad"). Phase 10 scope-gaps.
//
// lend_abroad { to, amount, years? } (amount in the lender's money; years 10 by default, 5-30):
//   checks: unknown_nation / self; range; relations >= 0 (P5 diplomacy, when on); lendOpen (no embargo, relations
//   >= -25); limit: all that is owed to n by `to`, in n's money, + amount <= 25% of n's treasury (tbl-ai 3.6);
//   refused: the borrower takes it only while short, treasury < a quarter of its yearly taxes (PROVISIONAL: the
//   design gives no acceptance rule for a government loan; the same rule for the player and the AI).
//   Rate = the borrower's own bond rate now (bonds.bondRate(bankRateOf(to), premiumOf(to))).
// The command writes the loan record with `pending` = amount (no money moves); 6.3b pays it: payAcross TREASURY n ->
// TREASURY to (FX fee, metal and deposits as any payment across a border); the loan is held in the borrower's money:
// owed = orig = what arrived, rate fixed then.
// Month end, each loan: interest i = owed x rate / 12 accrues (owed += i); due = i + original / (12 x years);
//   paid = min(due, owed, max(0, borrower treasury)); payAcross TREASURY to -> TREASURY lender; owed -= paid.
//   The interest part (min(paid, i)) is booked on the borrower's INTEREST line and as treasury spending; the rest is
//   repayment. Unpaid interest stays in owed (PROVISIONAL: no default rule for government loans; nations.debt and
//   the bond premium leave these loans out).
// world.fiscal.govLoans [] { id, lender, borrower, pending, owed, orig, rate, months, start, missed }.

import { HOLDER, REDEEM_PURPOSE, noteTreasuryOut } from '../money.js';
import { HOOKS } from '../hooks.js';
import { payAcross } from '../trade/tariffs.js';
import { fx, bankRateOf } from '../finance/banks.js';
import { bondRate, premiumOf, loanRateMult } from '../finance/bonds.js';
import { LINE } from './consts.js';
import { bookSpend } from './budget.js';

export const ABROAD = Object.freeze({ YEARS: 10, YEARS_MIN: 5, YEARS_MAX: 30, LIMIT: 0.25, REL_MIN: 0, SHORT_SHARE: 0.25, MARGIN: 0.01 });

const nid = (ctx, n) => ctx.tables.nations.rows[n]?.id ?? n;

export function ensureAbroad(world) {
  const F = world.fiscal;
  F.govLoans ??= [];
  F.govLoanId ??= 1;
  return F;
}

/** borrowRate(world, d) -> the borrower's bond rate now. */
export function borrowRate(world, d) {
  return bondRate(bankRateOf(world, d), premiumOf(world, d).total, loanRateMult(world, d));
}

/** owedTo(world, lender, borrower) -> Σ owed of lender's loans to borrower, in the lender's money. */
export function owedTo(world, n, d) {
  let t = 0;
  for (const L of world.fiscal?.govLoans ?? []) if (L.lender === n && L.borrower === d) t += L.pending + L.owed * fx(world, d, n);
  return t;
}

/** wantsLoan(world, d) -> the borrower is short: treasury < 25% of its yearly taxes (PROVISIONAL). */
export function wantsLoan(world, d) {
  const tax = world.fiscal?.taxYear ? world.fiscal.taxYear[d] : world.nations.revenueYear?.[d] ?? 0;
  return world.nations.treasury[d] < ABROAD.SHORT_SHARE * tax;
}

/** check(ctx, n, a) -> reject code or null. */
export function check(ctx, n, a) {
  const { world, tables } = ctx;
  ensureAbroad(world);
  const d = typeof a.to === 'number' ? a.to : tables.nations.index.get(a.to);
  if (d === undefined || d < 0 || d >= world.dims.nNations) return 'unknown_nation';
  if (d === n) return 'self';
  if (!(typeof a.amount === 'number' && Number.isFinite(a.amount) && a.amount > 0)) return 'range';
  if (a.years !== undefined && !(Number.isInteger(a.years) && a.years >= ABROAD.YEARS_MIN && a.years <= ABROAD.YEARS_MAX)) return 'range';
  const D = world.diplo, nN = world.dims.nNations;
  if (D && D.rel[n * nN + d] < ABROAD.REL_MIN) return 'relations';
  if (!HOOKS.lendOpen(world, n, d)) return 'closed';
  if (owedTo(world, n, d) + a.amount > ABROAD.LIMIT * Math.max(0, world.nations.treasury[n])) return 'limit';
  if (!wantsLoan(world, d)) return 'refused';
  return null;
}

/** order(ctx, n, a): the loan record, pending until 6.3b pays it. */
export function order(ctx, n, a) {
  const { world, tables } = ctx, F = ensureAbroad(world);
  const d = typeof a.to === 'number' ? a.to : tables.nations.index.get(a.to);
  F.govLoans.push({ id: F.govLoanId++, lender: n, borrower: d, pending: a.amount, owed: 0, orig: 0, rate: 0,
    months: 12 * (a.years ?? ABROAD.YEARS), start: -1, missed: 0 });
}

/** runLoans(ctx): 6.3b. New loans paid out; month end: service. */
export function runLoans(ctx) {
  const { world, date } = ctx, F = world.fiscal;
  if (!F?.govLoans?.length) return;
  for (const L of F.govLoans) {
    if (!(L.pending > 0)) continue;
    L.rate = borrowRate(world, L.borrower);
    const got = payAcross(ctx, HOLDER.TREASURY, L.lender, HOLDER.TREASURY, L.borrower, L.pending, REDEEM_PURPOSE);  // a loan, not spending
    ctx.reason({ kind: 'lend', actor: { type: 'nation', id: nid(ctx, L.lender) }, act: 'lend_abroad',
      target: { type: 'nation', id: nid(ctx, L.borrower) }, amount: L.pending,
      because: [{ factor: 'rate', value: L.rate }, { factor: 'years', value: L.months / 12 }] });
    L.pending = 0; L.owed = got; L.orig = got; L.start = world.week;
  }
  if (!date.monthEnd) return;
  const keep = [];
  for (const L of F.govLoans) {
    const i = L.owed * L.rate / 12;
    L.owed += i;
    const due = i + L.orig / L.months;
    const paid = Math.min(due, L.owed, Math.max(0, world.nations.treasury[L.borrower]));
    if (paid > 0) {
      payAcross(ctx, HOLDER.TREASURY, L.borrower, HOLDER.TREASURY, L.lender, paid, REDEEM_PURPOSE);
      const intPaid = Math.min(paid, i);
      bookSpend(world, L.borrower, LINE.INTEREST, intPaid);
      noteTreasuryOut(world, L.borrower, intPaid);
      L.owed -= paid;
    }
    L.missed = paid + 1e-9 < due ? L.missed + 1 : 0;
    if (L.owed > 1e-9) keep.push(L);
  }
  F.govLoans = keep;
}
