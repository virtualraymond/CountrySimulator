// Government bonds: issue, buyers, yield and risk premium, coupons, repayment, default (Phase 3, package D).
// Contract: core/finance/CONTRACTS.md s.2 (stage 6.4), s.3. Spec: money.md s.12, capital.md s.6.4 (rate, soft debt
// ceilings ~0.5 / ~0.8 x yearly output, visible interest, repayment pace, default). The public works programme that
// spends the bonds is Phase 5; the bonds themselves are here. Bonds bought by banks create deposits (BOND_BUY);
// bonds bought by owners are plain payments; foreign banks ship metal (currency.shipMetal).

import * as banks from './banks.js';
import * as currency from './currency.js';
import { OP } from './banks.js';
import { GATE, hasTech } from './centralbank.js';
import { HOLDER, pay, REDEEM_PURPOSE } from '../money.js';
import { HOOKS } from '../hooks.js';
import { FISCAL, N_TAX_SLOTS } from '../fiscal/consts.js';
import * as fiscalEvents from '../fiscal/events.js';
import { dateOf } from '../state.js';
import { privateFrac } from './shares.js';
import { recordGdp } from '../stats/gdp.js';

/** Bond constants (money s.12; PROVISIONAL values, tune in build). Rates yearly. */
export const BOND = Object.freeze({
  KINDS: Object.freeze({ '10y': 520, '20y': 1040, perpetual: 0 }),   // term in weeks (0 = never redeemed)
  BASE: 0.005,              // premium 0.5%
  PER_REVENUE_HALF: 0.01,   // +1% per 50% that debt exceeds one year's revenue
  PER_DEFAULT: 0.03,        // +3% per default in the last 30 years
  DEFAULT_YEARS: 30,
  LOW_CONF: 0.02, LOW_CONF_BELOW: 30, // +2% if confidence < 30
  PAPER: 0.015, GOLD: -0.005,         // +1.5% Paper money, -0.5% gold standard
  CEILING: 0.5, STEP_PER_TENTH: 0.01, // above 0.5 x yearly output: +1 point per 0.1 x output
  CRISIS: 0.8,              // above 0.8 x yearly output: tax-crisis alert (a warning only; the bond market does the rest)
  DEFAULT_SERVICE: 0.40,    // default when debt service passes 40% of revenue, or a week's service cannot be paid
  RESCHEDULE: Object.freeze({ loss: 0.20, premium: 0.03 }),
  PARTIAL: Object.freeze({ loss: 0.50, premium: 0.06 }),
  FULL_BAN_YEARS: 15,
  AI_REPAY_MONTH: 0.015,    // AI repayment pace in good years: 1.5% of the debt a month
});

// ---------------------------------------------------------------- pure helpers (DONE)

/**
 * debtStep(debtToOutput) -> extra premium above the soft ceiling: +1 point per 0.1 x output above 0.5. DONE.
 * Continuous (0.65 x output -> +1.5 points).
 */
export const debtStep = (ratio) => (ratio > BOND.CEILING ? BOND.STEP_PER_TENTH * (ratio - BOND.CEILING) / 0.1 : 0);

/**
 * creditLimit(output, reserves) -> the HARD ceiling of state borrowing (owner answer K (a), 16 Dec 2026: no bond sells
 * past it, limitOf / issue; the debt step above it stays in the premium for debt already over it, e.g. after output
 * falls) (P10 owner decision Q4, reference rule: a base +
 * the nation's building reserves + a share of yearly output): CREDIT_BASE + reserves + CEILING x output. CREDIT_BASE
 * is 0 (own, units: the reference base is a fixed sum with no equivalent at our money scale; with no reserves this is
 * the P3 ceiling 0.5 x output, unchanged).
 */
export const CREDIT_BASE = 0;
export const creditLimit = (output, reserves = 0) => CREDIT_BASE + Math.max(0, reserves) + BOND.CEILING * Math.max(0, output);
/** debtStepOver(debt, limit, output) -> +1 point per 0.1 x output of debt above the credit limit (= debtStep with no reserves). */
export const debtStepOver = (debt, limit, output) => (output > 0 && debt > limit ? BOND.STEP_PER_TENTH * (debt - limit) / (0.1 * output) : 0);

/**
 * reservesOf(world, n) -> Σ cash >= 0 of the private (not state-owned) buildings in n's states: their reserves (P10 Q4).
 */
export function reservesOf(world, n) {
  let r = 0;
  const nat = world.states.nation;
  for (const bd of world.buildings) {
    if (bd.plot || bd.closed || nat[bd.state] !== n) continue;
    if (bd.cash > 0) r += bd.cash * privateFrac(bd);   // only the private shares' part (Raymond, 18 Dec 2026)
  }
  return r;
}

/**
 * riskPremium({ debt, revenue, output, defaults30, conf, standard, reserves }) -> { total, parts }. DONE (money s.12).
 * parts: base 0.5%; debt_level = 1% x max(0, debt/revenue - 1) / 0.5; past_default 3% each; low_conf 2% (< 30);
 * standard +1.5% paper / -0.5% gold (standard: currency.STANDARD index, 3 paper, 2 gold); debt_step (debtStep).
 * parts are kept for the ledger line "5.8% = 3.5% base + 1.4% debt level + 0.9% past default".
 */
export function riskPremium({ debt, revenue, output, defaults30 = 0, conf = 60, standard = 2, reserves = 0 }) {
  const parts = {
    base: BOND.BASE,
    debt_level: revenue > 0 ? BOND.PER_REVENUE_HALF * Math.max(0, debt / revenue - 1) / 0.5 : 0,
    past_default: BOND.PER_DEFAULT * defaults30,
    low_conf: conf < BOND.LOW_CONF_BELOW ? BOND.LOW_CONF : 0,
    standard: standard === 3 ? BOND.PAPER : standard === 2 ? BOND.GOLD : 0,
    debt_step: output > 0 ? debtStepOver(debt, creditLimit(output, reserves), output) : 0,
  };
  let total = 0;
  for (const k of Object.keys(parts)) total += parts[k];
  return { total, parts };
}

/** factors(obj) -> reason 'because' list [{ factor, value }] (ARCHITECTURE.md reason records), in key order. */
const factors = (o) => Object.entries(o).map(([factor, value]) => ({ factor, value }));

/** bondRate(bankRate, premium, mult) -> coupon rate of a new bond: (bank rate + premium) x the law's loan interest multiplier. */
export const bondRate = (bankRate, premium, mult = 1) => (bankRate + premium) * mult;

/** loanRateMult(world, n) -> the economic law's multiplier on n's new government loans (V3 country_loan_interest_rate_mult:
 *  01_economic_system.txt law_laissez_faire -0.25); 1 without politics. */
export const loanRateMult = (world, n) => world.lawFx?.loanRate?.[n] || 1;

/** taxCrisis(debt, output) -> true above 0.8 x yearly output. DONE. */
export const taxCrisis = (debt, output) => output > 0 && debt / output > BOND.CRISIS;

/**
 * mustDefault({ serviceYear, revenueYear, paidWeek }) -> service > 40% of revenue, or this week's service unpaid.
 * Audit F4 (AUDIT-fiscal BUG 6): with no revenue any service is more than 40% of it (it used to pass for ever).
 */
export const mustDefault = ({ serviceYear, revenueYear, paidWeek = true }) =>
  !paidWeek || (revenueYear > 0 ? serviceYear / revenueYear > BOND.DEFAULT_SERVICE : serviceYear > 0);

// ---------------------------------------------------------------- world state and stage functions

const WEEKS_YEAR = 52;
export const AVG_WEEKS = 13;     // V3WAY-17DEC s.3: a yearly figure = 52 x a 13-week average
const OWNERS_SHARE_CAP = 0.15;          // owners' pool buys at most 15% of its cash a month (capital s.3.4 monthly commit)
/** Default spell (owner answer K (a) and its details, 16 Dec 2026): left when debt <= SPELL_EXIT x the credit limit and treasury >= 0. */
export const SPELL_EXIT = 0.9;
const LOSS = Object.freeze({ reschedule: BOND.RESCHEDULE.loss, partial: BOND.PARTIAL.loss, full: 1 });
const ACT = Object.freeze({ reschedule: 'reschedule', partial: 'partial_default', full: 'default' });

const nid = (ctx, n) => ctx.tables.nations?.rows?.[n]?.id ?? n;
const parOf = (world, n) => world.nations.par?.[n] || 1;

/**
 * init(world, tables): credit.bonds = [], credit.defaults = []; nations.debt / revenueYear / outputYear / premium F64
 * (reports). Start debt (owner decision (b) of 16 Dec 2026: the warm-up's stage A borrows, so 1836 may open with debt):
 * a settled start keeps each bond. A legacy row with only debt becomes one 10-year owners' bond (stage A has no banks,
 * so the owners bought it): face = debt, rate = debtRate (the stage A bonds' face-weighted coupon), redeemed debtWeeks
 * after week 0 (their face-weighted weeks to redemption, 1..520). No money moves: the treasury and owners' cash of the
 * start already hold what the stage A sales paid.
 */
export function init(world, tables) {
  const nN = world.dims.nNations, nat = world.nations;
  world.credit ??= {};
  world.credit.bonds = [];
  world.credit.defaults = [];
  world.credit.nextId ??= 1;
  nat.debt = new Float64Array(nN);          // face of bonds outstanding, own currency
  nat.revenueYear = new Float64Array(nN);   // treasury revenue over the last 52 weeks (annualised while < 1 year)
  nat.outputYear = new Float64Array(nN);    // value added of the nation's buildings over the last 52 weeks (same)
  nat.premium = new Float64Array(nN).fill(riskPremium({ debt: 0, revenue: 0, output: 0 }).total);
  // contract additions (reports and memory, plain data):
  // V3WAY-17DEC s.3: a yearly figure is 52 x a 13-week average (xbar += (x - xbar) / 13), no ring. avgSet 0 = no week
  // yet (the first week sets xbar = the week; a startNations outputWeek / revenueWeek sets it at the start).
  nat.revAvg = new Float64Array(nN);        // 13-week average of the week's revenue
  nat.outAvg = new Float64Array(nN);        // 13-week average of the week's value added
  nat.avgSet = new Uint8Array(nN);
  nat.ringWeeks = 0;                        // weeks recorded (the limit is known from week 1)
  nat.serviceYear = new Float64Array(nN);   // interest + principal falling due a year
  nat.taxCrisis = new Uint8Array(nN);       // above 0.8 x output (alert on change)
  nat.unpaid = new Uint8Array(nN);          // a week this month whose service could not be paid
  nat.bondBanUntil = new Int32Array(nN).fill(-1); // full default: no foreign lending until this week
  nat.serviceBreach = new Uint8Array(nN);
  nat.spell = null;                         // the hard credit limit's fields (ensureBook)
  ensureBook(world);
  for (const r of tables?.startNations?.rows ?? []) {
    const n = tables.nations.index.get(r.id);
    if (n !== undefined && (r.outputWeek != null || r.revenueWeek != null)) {   // the freeze's weekly figures (tools/warmup.js)
      nat.outAvg[n] = r.outputWeek ?? 0; nat.revAvg[n] = r.revenueWeek ?? 0;
      nat.outputYear[n] = WEEKS_YEAR * nat.outAvg[n]; nat.revenueYear[n] = WEEKS_YEAR * nat.revAvg[n];
      nat.avgSet[n] = 1;
    }
    if (n === undefined) continue;
    // A full settlement carries the actual creditors and maturities. Only stage A and
    // older starts have a single face-weighted owners' claim.
    if (r.bonds != null) {
      let total = 0;
      for (const { kind, face, rate, age, holderType, holder, purpose } of r.bonds) {
        const m = tables.nations.index.get(holder), term = BOND.KINDS[kind];
        if (m === undefined || !['owners', 'bank', 'foreign'].includes(holderType) ||
            (holderType === 'foreign') !== (m !== n) || !Number.isInteger(term) ||
            !(face > 0 && Number.isFinite(face)) || !(rate >= 0 && Number.isFinite(rate)) || !Number.isInteger(age))
          throw Error('Invalid start bond for ' + r.id);
        world.credit.bonds.push({ id: world.credit.nextId++, issuer: n, kind, face, rate, start: world.week - age,
          term, holderType, holder: m, purpose });
        total += face;
      }
      if (total !== (r.debt ?? 0)) throw Error('Start bonds do not match debt for ' + r.id);
      nat.debt[n] = total;
      continue;
    }
    if (!(r.debt > 0)) continue;
    const term = BOND.KINDS['10y'], left = Math.min(term, Math.max(1, Math.round(r.debtWeeks ?? term)));
    const rate = r.debtRate > 0 ? r.debtRate : bondRate(banks.BANK.CONTINENT_RATE, BOND.BASE);
    world.credit.bonds.push({ id: world.credit.nextId++, issuer: n, kind: '10y', face: r.debt, rate, start: world.week + left - term,
      term, holderType: 'owners', holder: n, purpose: 'start' });
    nat.debt[n] += r.debt;
  }
}

/**
 * ensureBook(world): the hard credit limit's fields (owner answers of 16 Dec 2026: K (a) and its details; created here
 * for worlds and saves from before them, so they start empty): nations.spell (1 while in a default spell) and
 * spellWeek (its first week); resRing / resSum / resWeeks (52-week ring of the building reserves, reservesOf, read as
 * their mean by the credit limit, answer M6); ownBondKey / ownBondBase / ownBondBought (the owners' pool's bond buys
 * this month, capital s.3.4: at most 15% of its cash at the month's first issue, audit F7).
 */
export function ensureBook(world) {
  const nat = world.nations, nN = world.dims.nNations;
  if (nat.spell?.length === nN) return;
  nat.spell = new Uint8Array(nN);
  nat.spellWeek = new Int32Array(nN).fill(-1);
  nat.resRing = new Float64Array(nN * WEEKS_YEAR);
  nat.resSum = new Float64Array(nN);
  nat.resWeeks = 0;
  nat.ownBondKey = new Int32Array(nN).fill(-1);
  nat.ownBondBase = new Float64Array(nN);
  nat.ownBondBought = new Float64Array(nN);
}

/** reservesMean(world, n) -> the 52-week mean of reservesOf(world, n) (answer M6); before the first week recorded, the reserves now. */
export function reservesMean(world, n) {
  const nat = world.nations;
  return nat.resWeeks > 0 ? nat.resSum[n] / nat.resWeeks : reservesOf(world, n);
}

/**
 * limitOf(world, n) -> nation n's hard credit limit now (owner answer K (a)): creditLimit(outputYear, 52-week mean of
 * the reserves). Infinity before the bond book has recorded a week of output (outputYear not known yet: a bond ordered
 * at the start or at week 0's 6.3b, before the first bonds.weekly, is not limited). A start with outputWeek (the freeze)
 * knows its output from week 0, so it is limited from then.
 */
export function limitOf(world, n) {
  const nat = world.nations;
  if (!(nat.ringWeeks > 0) && !nat.avgSet?.[n]) return Infinity;
  return creditLimit(nat.outputYear[n], reservesMean(world, n));
}

/** atLimit(world, n) -> nation n's debt is at its hard credit limit (fiscal N3, 16 Dec 2026: only then does an unsold week open a spell). */
export const atLimit = (world, n) => { const L = limitOf(world, n); return world.nations.debt[n] >= L - 1e-9 * Math.max(1, Math.abs(L)); };

/** inSpell(world, n) -> nation n is in a default spell: no bond sells, the budget is capped at revenue (fiscal/budget.js capToRevenue). */
export const inSpell = (world, n) => world.nations.spell?.[n] === 1;

/**
 * carrying(world, n) -> nation n carries an unsold overdraft BELOW its credit limit (fiscal N3: no spell there). Owner
 * answer to I1 (b), 16 Dec 2026: while it carries one its spending is capped at revenue (fiscal/budget.js capped ->
 * capToRevenue, which also pays the overdraft back from revenue) until it is paid (a bond sells or revenue clears it).
 * nations.carry (1 while carried) is created the first time a nation carries one, so worlds that never do keep their hash.
 */
export const carrying = (world, n) => world.nations.carry?.[n] === 1;

/** setCarry(world, n, on): nations.carry[n] = on (weekly, after the deficit issue). */
function setCarry(world, n, on) {
  const nat = world.nations;
  if (!on && !nat.carry) return;
  nat.carry ??= new Uint8Array(world.dims.nNations);
  nat.carry[n] = on ? 1 : 0;
}

/**
 * defaults30(world, n) -> defaults of nation n in the last 30 years (premium memory). With the budget on (P5-budget
 * s.6, D3) weighted: reschedule 1, partial 2, full 2 (premium +3 / +6 points).
 */
export function defaults30(world, n) {
  const since = world.week - BOND.DEFAULT_YEARS * WEEKS_YEAR;
  let k = 0;
  for (const d of world.credit.defaults) {
    if (d.nation === n && d.week > since) k += world.fiscal ? FISCAL.DEFAULT_WEIGHT[d.kind] ?? 1 : 1;
  }
  return k;
}

/**
 * premiumOf(world, n) -> riskPremium for nation n now (debt, revenue, output, defaults, conf, standard), plus
 * HOOKS.premiumAdd(world, n) as part `politics` when it is not 0 (P5-politics Exchange mood, run on the treasury).
 */
export function premiumOf(world, n, extraDebt = 0) {   // extraDebt: the Debt tab's preview of a new issue (read-only)
  const nat = world.nations;
  // With the budget on, the debt-to-revenue term is dropped (INDEX Q3, P5-budget D1): output step + default memory.
  const p = riskPremium({ debt: nat.debt[n] + extraDebt, revenue: world.fiscal ? 0 : nat.revenueYear[n], output: nat.outputYear[n],
    defaults30: defaults30(world, n), conf: world.banks?.conf?.[n] ?? 60, standard: nat.standard?.[n] ?? 2,
    reserves: reservesMean(world, n) });
  const add = HOOKS.premiumAdd(world, n);
  if (add) { p.parts.politics = add; p.total += add; }
  return p;
}

/** foreignRoom(world, tables, m, n) -> how much (m's currency) bank m may still put into nation n's bonds. */
function foreignRoom(world, tables, m, n) {
  const b = world.banks, cr = world.credit;
  if (!hasTech(world, tables, m, GATE.BONDS_ABROAD)) return 0;
  if (cr.controls?.[m] || cr.controls?.[n]) return 0;
  if (world.nations.bondBanUntil[n] > world.week) return 0;
  if (!HOOKS.lendOpen(world, m, n)) return 0;               // P5-politics relations / embargo (default open)
  const room = banks.roomOf(world, m, tables);
  if (!(room > 0)) return 0;
  const lim = cr.foreignLimit?.[m] ?? 0.2;
  const abroad = (b.foreign[m] ?? 0) + (b.foreignBonds[m] ?? 0);
  const total = abroad + (b.loans[m] ?? 0) + (b.bondsHeld[m] ?? 0);
  const byLimit = lim < 1 ? (lim * total - abroad) / (1 - lim) : Infinity;
  return Math.max(0, Math.min(room, byLimit));
}

function newBond(ctx, n, kind, face, rate, holderType, holder, purpose) {
  const cr = ctx.world.credit;
  const bond = { id: cr.nextId++, issuer: n, kind, face, rate, start: ctx.world.week, term: BOND.KINDS[kind],
    holderType, holder, purpose };
  cr.bonds.push(bond);
  ctx.world.nations.debt[n] += face;
  return bond;
}

/**
 * issue(ctx, n, { face, kind, purpose }) -> bond ids. Rate = bondRate(bankRateOf(n), premium, loanRateMult). Buyers in order:
 * home banks up to their room (BOND_BUY), owners' pool up to 15% of its cash (pay OWNERS -> TREASURY), foreign
 * banks with T-39 and room (shipMetal + BOND_BUY at the foreign bank) unless n is banned (full default < 15 years).
 * Unsold part: the treasury stays short (Phase 5 forced budget). Reason 'issue'. Without a bank book (world.fin
 * absent: the warm-up's stage A, owner decision (b) of 16 Dec 2026) no bank has room, home or abroad: the owners' pool
 * is the only buyer.
 * Foreign bank m: shipMetal(m -> n, f x par[n]) then bankOp(ctx, m, BOND_BUY, TREASURY, n, f, bond); bankOp books
 * deposits / flows at the holder's nation n and foreignBonds (x fx) at m (contract fix, s.4.3 "bonds likewise").
 */
export function issue(ctx, n, { face, kind = '10y', purpose = 'deficit' } = {}) {
  const { world, tables } = ctx;
  if (!(face > 0) || BOND.KINDS[kind] === undefined) return [];
  ensureBook(world);
  const prem = premiumOf(world, n);
  const rate = bondRate(banks.bankRateOf(world, n), prem.total, loanRateMult(world, n));
  const ids = [];
  // Hard credit limit (owner answer K (a) and its details, 16 Dec 2026): every bond (deficit, works, named, any other)
  // sells at most limit - debt; none while the nation is in a default spell. The rest is unsold like a buyer shortfall.
  const limit = limitOf(world, n), spell = inSpell(world, n);
  const limitRoom = spell ? 0 : Math.max(0, limit - world.nations.debt[n]);
  const barred = Math.max(0, face - limitRoom);
  let left = face - barred;
  // 1. home banks (a bank buying a bond is a loan to the treasury: deposits are created)
  const room = !world.fin || HOOKS.bondRefuse(world, n) ? 0 : banks.roomOf(world, n, tables);   // P5-politics: run on the treasury
  if (left > 0 && room > 0) {
    const f = Math.min(left, room);
    const bond = newBond(ctx, n, kind, f, rate, 'bank', n, purpose);
    banks.bankOp(ctx, n, OP.BOND_BUY, HOLDER.TREASURY, n, f, bond);
    ids.push(bond.id); left -= f;
  }
  // 2. the owners' pool (crowding out building): a plain payment, at most 15% of its cash A MONTH (capital s.3.4;
  // audit F7: it was 15% every issue, and the deficit issue runs weekly): the cap is 15% of the pool's cash at the
  // month's first issue, less what it already bought this month.
  const nat0 = world.nations, own = nat0.ownersCash[n];
  const d = ctx.date?.year != null ? ctx.date : dateOf(world.week, world.startYear), key = d.year * 12 + d.month;
  if (nat0.ownBondKey[n] !== key) { nat0.ownBondKey[n] = key; nat0.ownBondBase[n] = Math.max(0, own); nat0.ownBondBought[n] = 0; }
  if (left > 0 && own > 0) {
    const f = Math.min(left, own, OWNERS_SHARE_CAP * nat0.ownBondBase[n] - nat0.ownBondBought[n]);
    if (f > 0) {
      const bond = newBond(ctx, n, kind, f, rate, 'owners', n, purpose);
      pay(world, HOLDER.OWNERS, n, HOLDER.TREASURY, n, f);
      nat0.ownBondBought[n] += f;
      ids.push(bond.id); left -= f;
    }
  }
  // 3. foreign banks (T-39, room, foreign limit, no controls, no ban), in nation order
  for (let m = 0; m < world.dims.nNations && left > 0 && world.fin; m++) {
    if (m === n) continue;
    const fx = parOf(world, n) / parOf(world, m);          // m's currency per unit of n's
    const f = Math.min(left, foreignRoom(world, tables, m, n) / fx);
    if (!(f > 0)) continue;
    const bond = newBond(ctx, n, kind, f, rate, 'foreign', m, purpose);
    currency.shipMetal(ctx, m, n, f * parOf(world, n));
    banks.bankOp(ctx, m, OP.BOND_BUY, HOLDER.TREASURY, n, f, bond);
    ids.push(bond.id); left -= f;
  }
  const nat = world.nations;
  left += barred;
  ctx.reason({ kind: 'bond', actor: { type: 'nation', id: nid(ctx, n) }, act: 'issue', amount: face - left,
    because: factors({ premium: prem.total, ...Object.fromEntries(Object.entries(prem.parts).map(([k, v]) => [`premium_${k}`, v])),
      rate, kind, purpose, unsold: left, credit_limit: Number.isFinite(limit) ? limit : null, over_limit: barred,
      in_default: spell ? 1 : 0,
      debt_output: nat.outputYear[n] > 0 ? nat.debt[n] / nat.outputYear[n] : null,
      service_revenue: nat.revenueYear[n] > 0 ? nat.serviceYear[n] / nat.revenueYear[n] : null }) });
  return ids;
}

/** payHolder(ctx, bond, amount, op): coupon or redemption to the bond's holder (treasury of the issuer pays). */
function payHolder(ctx, bond, amount, op) {
  if (!(amount > 0)) return;
  const { world } = ctx, n = bond.issuer;
  if (bond.holderType === 'bank') banks.bankOp(ctx, n, op, HOLDER.TREASURY, n, amount, bond);
  else if (bond.holderType === 'owners') pay(world, HOLDER.TREASURY, n, HOLDER.OWNERS, bond.holder, amount, op === OP.REDEEM ? REDEEM_PURPOSE : null);
  else {                                   // foreign bank: metal ships back, then the op at the holder bank
    currency.shipMetal(ctx, n, bond.holder, amount * parOf(world, n));
    banks.bankOp(ctx, bond.holder, op, HOLDER.TREASURY, n, amount, bond);
  }
}

/**
 * redeemBond(ctx, bond, amount) -> amount redeemed (R14, wave 0): x = min(amount, face) paid to the holder through
 * payHolder with op REDEEM (bank: deposits destroyed; owners: pay; foreign: metal ships back), face -= x, debt -= x.
 * Spent bonds (face 0) are dropped by the next bonds.weekly. Used by P6-paths' debt commission and redeemEarly.
 */
export function redeemBond(ctx, bond, amount) {
  const x = Math.min(Math.max(0, amount), Math.max(0, bond.face));
  if (!(x > 0)) return 0;
  payHolder(ctx, bond, x, OP.REDEEM);
  bond.face -= x;
  ctx.world.nations.debt[bond.issuer] -= x;
  return x;
}

/**
 * redeemEarly(ctx, n, R) -> amount redeemed (R14, wave 0; P5-budget repayment): nation n's bonds by coupon rate,
 * dearest first (ties: lower id first), each redeemBond(min(face, left)) until R is used up.
 */
export function redeemEarly(ctx, n, R) {
  let left = Math.max(0, R);
  if (!(left > 0)) return 0;
  const list = (ctx.world.credit?.bonds ?? []).filter((b) => b.issuer === n && b.face > 0)
    .sort((a, b) => b.rate - a.rate || a.id - b.id);
  for (const bond of list) {
    if (!(left > 0)) break;
    left -= redeemBond(ctx, bond, Math.min(bond.face, left));
  }
  return Math.max(0, R) - left;
}

/**
 * recordWeek(world): this week's treasury revenue (Phase 3: tariff revenue, PROVISIONAL until taxes in Phase 5) and
 * value added (building revenue - inputs); revenueYear / outputYear = 52 x a 13-week average (V3WAY-17DEC s.3): xbar
 * moves 1/13 of the way to the week; the first week recorded sets it (no ramp). reservesMean keeps its own 52-week ring.
 */
function recordWeek(world) {
  const nat = world.nations, nN = world.dims.nNations, slot = world.week % WEEKS_YEAR;
  const out = new Float64Array(nN), res = new Float64Array(nN), nation = world.states.nation;
  for (const b of world.buildings) {
    const a = b.acct, n = nation[b.state];
    if (a) out[n] += a.revenue - a.inputs;
    // building reserves (reservesOf's sum) for their 52-week mean in the credit limit (answer M6)
    if (b.cash > 0 && !b.plot && !b.closed) res[n] += b.cash * privateFrac(b);
  }
  nat.ringWeeks = Math.min(WEEKS_YEAR, nat.ringWeeks + 1);
  nat.resWeeks = Math.min(WEEKS_YEAR, nat.resWeeks + 1);
  const lw = world.fiscal ? world.flows.levyWeek : null;
  for (let n = 0; n < nN; n++) {
    const i = n * WEEKS_YEAR + slot;
    let rev = nat.tariffWeek?.[n] ?? 0;            // Phase 3: tariffs only
    const tw = world.fiscal ? world.flows.taxWeek : null;
    if (tw) {                                      // P5-budget s.6: every tax paid this week (slot 5 = tariffs)
      rev = lw ? lw[n] : 0;                        // audit F5: stamp duties and licence fees count, as in the budget's tax ring
      for (let k = 0; k < N_TAX_SLOTS; k++) rev += tw[n * N_TAX_SLOTS + k];
    }
    nat.resSum[n] += res[n] - nat.resRing[i]; nat.resRing[i] = res[n];
    if (nat.avgSet[n]) {
      nat.revAvg[n] += (rev - nat.revAvg[n]) / AVG_WEEKS;
      nat.outAvg[n] += (out[n] - nat.outAvg[n]) / AVG_WEEKS;
    } else {   // first week (an old save seeds from its yearly figures)
      nat.revAvg[n] = nat.revenueYear[n] > 0 ? nat.revenueYear[n] / WEEKS_YEAR : rev;
      nat.outAvg[n] = nat.outputYear[n] > 0 ? nat.outputYear[n] / WEEKS_YEAR : out[n];
      nat.avgSet[n] = 1;
    }
    nat.revenueYear[n] = WEEKS_YEAR * nat.revAvg[n];
    nat.outputYear[n] = WEEKS_YEAR * nat.outAvg[n];
  }
}

export function ensureServiceBreach(nat) {
  // Old saves recorded only a date. Preserve an unresolved default if service was still unsustainable.
  nat.serviceBreach ??= Uint8Array.from(nat.debt, (debt, n) => debt > 0 && nat.lastDefault?.[n] >= 0
    && mustDefault({ serviceYear: nat.serviceYear[n], revenueYear: nat.revenueYear[n] }) ? 1 : 0);
}

/**
 * weekly(ctx): stage 6.4. Coupons (rate/52 x face) and redemptions due, treasury -> holders (COUPON / REDEEM for
 * banks, pay / payAcross for owners and foreign); treasury < 0 -> issue('10y', purpose 'deficit'); month end:
 * debt, premium, taxCrisis alert, mustDefault -> default (AI chooses reschedule; player gets the event in Phase 5).
 * Coupons are paid in full (the treasury may dip below 0) and refinanced the same week; a week whose deficit could
 * not be sold AT the credit limit starts a default spell (enterSpell; owner answer K (a); fiscal N3: below the limit
 * with no buyer the short is carried a week), which ends at a month end once debt <= 0.9 x limit and treasury >= 0.
 * A bond sold this week pays no coupon this week (audit F3).
 */
export function weekly(ctx) {
  const { world, date } = ctx, cr = world.credit, nat = world.nations;
  if (!cr?.bonds) return;
  const nN = world.dims.nNations, week = world.week;
  ensureBook(world);
  recordWeek(world);
  recordGdp(ctx);   // quarterly GDP and price level for growth a year (core/stats/gdp.js)
  ensureServiceBreach(nat);
  nat.serviceYear.fill(0);
  let spent = false;
  for (const bond of cr.bonds) {
    if (!(bond.face > 0)) { spent = true; continue; }
    const n = bond.issuer;
    // audit F3: a bond sold this week (works and named bonds at 6.3b) pays its first coupon next week; the INTEREST
    // line, booked at 6.3b before they are sold, holds exactly the coupons paid here
    if (bond.start !== week) payHolder(ctx, bond, bond.rate / WEEKS_YEAR * bond.face, OP.COUPON);
    if (bond.term > 0 && week >= bond.start + bond.term) {
      payHolder(ctx, bond, bond.face, OP.REDEEM);
      nat.debt[n] -= bond.face; bond.face = 0; spent = true;
      continue;
    }
    // P5-budget s.6 / D2 (INDEX Q4): with the budget on, interest only (maturing bonds are rolled over by the deficit issue)
    nat.serviceYear[n] += bond.face * (bond.rate + (bond.term > 0 && !world.fiscal ? WEEKS_YEAR / bond.term : 0));
  }
  if (spent) cr.bonds = cr.bonds.filter((b) => b.face > 0);
  for (let n = 0; n < nN; n++) {
    const short = -nat.treasury[n];
    // owner answer of 16 Dec 2026: the unclaimed lands (playable: false) never borrow; their spending is capped at
    // revenue (fiscal/budget.js capToRevenue), so a short week is paid back from the next months' revenue
    if (ctx.tables?.nations?.rows?.[n]?.playable === false) continue;
    // in a default spell no bond sells (the budget is capped at revenue until the spell ends)
    if (short > 1e-9 && !inSpell(world, n)) {
      issue(ctx, n, { face: short, kind: '10y', purpose: 'deficit' });
      // owner answer to fiscal N3 (16 Dec 2026): only an unsold week AT the credit limit opens a spell; below it (no
      // buyer: no bank room, owners' pool capped) the short treasury is carried to next week's issue
      if (nat.treasury[n] < -1e-9 && atLimit(world, n)) enterSpell(ctx, n, short);
    }
    // owner answer to I1 (b), 16 Dec 2026: an overdraft carried below the limit caps spending at revenue until paid
    setCarry(world, n, nat.treasury[n] < -1e-9 && !inSpell(world, n));
  }
  if (!date.monthEnd) return;
  for (let n = 0; n < nN; n++) {
    const rev = nat.revenueYear[n], out = nat.outputYear[n];
    const prem = premiumOf(world, n);
    nat.premium[n] = prem.total;
    // the spell ends at a month end once debt <= 0.9 x the credit limit and the treasury is back to >= 0
    if (inSpell(world, n) && nat.debt[n] <= SPELL_EXIT * limitOf(world, n) + 1e-9 && nat.treasury[n] >= 0) {
      nat.spell[n] = 0;
      ctx.reason({ kind: 'bond', actor: { type: 'nation', id: nid(ctx, n) }, act: 'default_end', amount: nat.debt[n],
        because: factors({ debt: nat.debt[n], credit_limit: limitOf(world, n), treasury: nat.treasury[n], weeks: week - nat.spellWeek[n] }) });
    }
    const crisis = taxCrisis(nat.debt[n], out) ? 1 : 0;
    if (crisis && !nat.taxCrisis[n]) {
      ctx.alert({ kind: 'tax-crisis', nation: nid(ctx, n), debt: nat.debt[n], output: out, debt_output: nat.debt[n] / out });
    }
    nat.taxCrisis[n] = crisis;
    // the debt service test (kept beside the credit limit, answer M4 (a)); one default per spell (M3): none in a spell.
    // An unsold week no longer fails this test: it starts a default spell at once (enterSpell).
    // Without the budget (Phase 3 worlds, fiscal off) revenue is only the tariff stand-in: no revenue there means none
    // measured, not none earned, so F4's zero-revenue rule applies only with the budget on.
    // One restructuring per continuous debt-service breach.
    const breach = nat.serviceBreach;
    const test = nat.debt[n] > 0
      && (world.fiscal || rev > 0) && mustDefault({ serviceYear: nat.serviceYear[n], revenueYear: rev, paidWeek: !nat.unpaid[n] });
    nat.unpaid[n] = 0;
    if (!test) { breach[n] = 0; continue; }
    if (!breach[n] && !inSpell(world, n)) {
      if (world.fiscal) fiscalEvents.onDefaultTest(ctx, n);       // P5-budget: auto reschedules, else the M09 card
      else defaultOn(ctx, n, 'reschedule');        // Phase 3: every government reschedules
    }
  }
}

/**
 * enterSpell(ctx, n, short): the first week a deficit issue is left unsold (owner answer K (a) and its details, 16 Dec
 * 2026: at the credit limit; since the answer to fiscal N3 ONLY there, weekly carries an unsold week below it): the nation defaults
 * ONCE for the whole spell (a reschedule: holders lose 20%, +3 premium points for 30 years; no record when it has no
 * debt), and its budget is forced: no bond sells while the spell lasts, the works programme is paid first within
 * revenue (fiscal/works.js fund) and lines 0-7 are cut to max(0, revenue - interest - works - sites) at each month end
 * (fiscal/budget.js capToRevenue). Ends at a month end once debt <= 0.9 x the limit and the treasury >= 0 (weekly).
 * Reason 'bond' / 'default_spell'; alert 'forced-budget'.
 */
export function enterSpell(ctx, n, short) {
  const { world } = ctx, nat = world.nations;
  ensureBook(world);
  if (nat.spell[n]) return;
  nat.spell[n] = 1;
  nat.spellWeek[n] = world.week;
  const limit = limitOf(world, n);
  ctx.reason({ kind: 'bond', actor: { type: 'nation', id: nid(ctx, n) }, act: 'default_spell', amount: -nat.treasury[n],
    because: factors({ short, unsold: -nat.treasury[n], debt: nat.debt[n], credit_limit: Number.isFinite(limit) ? limit : null,
      cause: nat.debt[n] >= limit - 1e-9 ? 'credit_limit' : 'no_buyer' }) });
  if (nat.debt[n] > 0) defaultOn(ctx, n, 'reschedule');
  ctx.alert({ kind: 'forced-budget', nation: nid(ctx, n) });
}

/**
 * defaultOn(ctx, n, level: 'reschedule' | 'partial' | 'full'): holders lose 20% / 50% / 100% of face (banks:
 * banks.writeOff; owners: claim cut, no money moves), credit.defaults.push, premium memory; full: no foreign
 * lending for 15 years. A bank holder's loss can start a Panic at home and abroad. Reason by level.
 * banks.writeOff(ctx, bond, w) books the bank side only (bondsHeld, or foreignBonds x fx at a foreign holder;
 * capital; loss ring); this function cuts bond.face (contract fix: writeOff takes bond records too).
 */
export function defaultOn(ctx, n, level) {
  const { world } = ctx, nat = world.nations, cr = world.credit;
  const share = LOSS[level];
  if (share === undefined) return 0;
  let lost = 0;
  for (const bond of cr.bonds) {
    if (bond.issuer !== n || !(bond.face > 0)) continue;
    const w = bond.face * share;
    if (bond.holderType !== 'owners') banks.writeOff(ctx, bond, w, 'bond_default');
    bond.face -= w; lost += w;
  }
  nat.debt[n] -= lost;
  if (share === 1) cr.bonds = cr.bonds.filter((b) => b.face > 0);
  cr.defaults.push({ nation: n, week: world.week, kind: level });
  (nat.serviceBreach ??= new Uint8Array(world.dims.nNations))[n] = 1;
  if (level === 'full') nat.bondBanUntil[n] = world.week + BOND.FULL_BAN_YEARS * WEEKS_YEAR;
  ctx.reason({ kind: 'bond', actor: { type: 'nation', id: nid(ctx, n) }, act: ACT[level], amount: lost,
    because: factors({ premium: nat.premium[n], debt_output: nat.outputYear[n] > 0 ? nat.debt[n] / nat.outputYear[n] : null,
      service_revenue: nat.revenueYear[n] > 0 ? nat.serviceYear[n] / nat.revenueYear[n] : null }) });
  return lost;
}
