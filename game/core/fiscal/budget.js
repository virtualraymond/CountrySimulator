// Budget lines (P5-budget s.5.1, s.5.3): line of a building, line caps on public buildings (runCap),
// bonus wages, poor relief, interest booking, repayment, the unemployment ring.
// Money: every payment is pay() from TREASURY[n] or people.hhPayIn (households), booked in flows.spendWeek.

import { HOLDER } from '../money.js';
import * as people from '../people.js';
import * as bonds from '../finance/bonds.js';
import { LINE, N_LINE, LINE_OF_TYPE, LINE_OF_NAME, INFRA_TYPES, FISCAL, N_TAX_SLOTS } from './consts.js';
import { Wf, noteIncome } from './taxes.js';
import { hasTreasuryShare, treasuryFrac } from '../finance/shares.js';
import { BAND } from './consts.js';
import { reliefK } from './socialSecurity.js';
import { linesOf } from '../labour/market.js';
import { labourParams } from '../labour/params.js';

const nid = (ctx, n) => ctx.tables.nations.rows[n]?.id ?? n;

/** lineOf(tables, bd) -> budget line of a building the treasury holds a share of (public rows by type / line name; transport INFRA; else STATE_WORKS); -1 if the treasury holds none. */
export function lineOf(tables, bd) {
  if (!hasTreasuryShare(bd)) return -1;
  if (LINE_OF_TYPE[bd.type] !== undefined) return LINE_OF_TYPE[bd.type];
  const row = tables.buildings?.rows[tables.buildings.index.get(bd.type)];
  if (row?.public) return LINE_OF_NAME[row.line] ?? LINE.ADMIN;
  if (INFRA_TYPES.includes(bd.type)) return LINE.INFRA;
  return LINE.STATE_WORKS;
}

/** stateOwnedRow(tables, type) -> the treasury owns every building of the type: public rows, and (Raymond, 17 Dec 2026 night, as in
 *  Victoria 3) the construction sector. The row is not 'public': its run, budget line and labour stay those of a firm. */
export function stateOwnedRow(tables, type) {
  return type === 'construction' || isPublicRow(tables, type);
}

/** isPublicRow(tables, type) -> the buildings row is a public building. */
export function isPublicRow(tables, type) {
  const i = tables.buildings?.index?.get(type);
  return i !== undefined && tables.buildings.rows[i].public === true;
}

/**
 * ensureMonth(F, nN) -> F: the month's spending split for the revenue cap (answer M5; created here for saves from
 * before it): lineMonth[n] = this month's spending on lines 0-7, siteMonth[n] = the part of it paid to state works
 * sites and named projects (statebuild.js; not scaled by the cut). Reset with spendMonth at the month end.
 */
export function ensureMonth(F, nN) {
  if (F.lineMonth?.length !== nN) { F.lineMonth = new Float64Array(nN); F.siteMonth = new Float64Array(nN); }
  return F;
}

/**
 * Lines that are paid as the week's trade, levy and political orders come in, not as a slider (V3WAY-17DEC s.1): the
 * building-subsidy nudges (SUBSIDIES), food guarantees, export subsidies, law campaigns / patronage / press bureau /
 * political events (POLITICS), the Planned-economy buy-out (BUYOUT), assisted-passage fares (MIGRATION), bank rescues
 * (BANK_RESCUE) patent licences bought (LICENCES) and the embassies kept (EMBASSIES). Their need is the average of the last 4 weeks' spending
 * (F.obl4, nN x 3 x 4, kept by noteObligations at the end of 6.3b: subsidyWeek is zeroed in planFlows before runCaps).
 */
export const OBL_LINES = Object.freeze([LINE.SUBSIDIES, LINE.FOOD_GUARANTEE, LINE.EXPORT_SUBSIDY, LINE.POLITICS, LINE.BUYOUT, LINE.BANK_RESCUE, LINE.LICENCES, LINE.EMBASSIES]);
const OBL_WEEKS = 4;
function oblRing(world) {
  const F = world.fiscal, nN = world.dims.nNations;
  if (F.obl4?.length !== nN * OBL_LINES.length * OBL_WEEKS) F.obl4 = new Float64Array(nN * OBL_LINES.length * OBL_WEEKS);
  return F.obl4;
}
/** oblAvg(world, n, k): the 4-week average spend of OBL_LINES[k] (weeks not yet recorded count as 0). */
export function oblAvg(world, n, k) {
  const r = oblRing(world), b = (n * OBL_LINES.length + k) * OBL_WEEKS;
  return (r[b] + r[b + 1] + r[b + 2] + r[b + 3]) / OBL_WEEKS;
}
/** noteObligations(world): this week's spend on OBL_LINES into the ring; need = the 4-week average. */
export function noteObligations(world) {
  const F = world.fiscal, nN = world.dims.nNations, r = oblRing(world), slot = world.week % OBL_WEEKS;
  for (let n = 0; n < nN; n++) {
    for (let k = 0; k < OBL_LINES.length; k++) {
      r[(n * OBL_LINES.length + k) * OBL_WEEKS + slot] = world.flows.spendWeek[n * N_LINE + OBL_LINES[k]];
      F.need[n * N_LINE + OBL_LINES[k]] = oblAvg(world, n, k);
    }
  }
}

/**
 * bookSpend(world, n, line, amount, s = -1): flows.spendWeek, spendTotal; the month's spending (buffer) leaves REPAY out.
 * s: the state the money went to, for the Budget panel's States tab (flows.spendState, display only); -1 nation-wide.
 */
export function bookSpend(world, n, line, amount, s = -1) {
  if (!(amount > 0)) return;
  const F = world.fiscal, i = n * N_LINE + line;
  world.flows.spendWeek[i] += amount;
  if (s >= 0) {
    const nS = world.dims.nStates;
    if (!world.flows.spendState || world.flows.spendState.length !== nS) world.flows.spendState = new Float64Array(nS);
    world.flows.spendState[s] += amount;
  }
  F.spendTotal[i] += amount;
  if (line !== LINE.REPAY) F.spendMonth[n] += amount;
  if (line <= LINE.RELIEF) ensureMonth(F, world.dims.nNations).lineMonth[n] += amount;
}

/**
 * bookUnpaid(world, n, line, amount): a state-owned building's loss the treasury could not cover under the revenue cap
 * (firms.cover, N2 (a)). Owner answer to REVIEW-MONEY-FLOW R2-Q4 (b), 16 Dec 2026: the unpaid part counts as the month's
 * spending for capToRevenue (spendMonth, and lineMonth for lines 0-7), so the cap scales the lines down and the holes
 * stop growing. Nothing is paid: flows.spendWeek and spendTotal (what the treasury paid) are left alone.
 */
export function bookUnpaid(world, n, line, amount) {
  if (!(amount > 0) || !world.fiscal) return;
  const F = world.fiscal;
  if (line !== LINE.REPAY) F.spendMonth[n] += amount;
  if (line >= 0 && line <= LINE.RELIEF) ensureMonth(F, world.dims.nNations).lineMonth[n] += amount;
}

/**
 * bookPaid(world, n, line, amount): the treasury paid a building's hole it takes over at scrap or bankruptcy (owner
 * answer NQ5 (b), firms.takeOver): booked as paid on the line (spendWeek, spendTotal), not again as the month's
 * spending (the hole was, bookUnpaid, when it arose).
 */
export function bookPaid(world, n, line, amount) {
  if (!(amount > 0) || !world.fiscal) return;
  const i = n * N_LINE + line;
  world.flows.spendWeek[i] += amount;
  world.fiscal.spendTotal[i] += amount;
}

/** bookSite(world, n, amount): the part of a STATE_WORKS payment that funds a state works site or named project (after bookSpend). */
export function bookSite(world, n, amount) {
  if (amount > 0) ensureMonth(world.fiscal, world.dims.nNations).siteMonth[n] += amount;
}

/**
 * monthTax(world, n, monthWeeks) -> this month's taxes so far, this week's included (flows.taxWeek + levyWeek: the
 * week's ring slot is written at step 4, after the month-end steps), earlier weeks from taxRing. Same at step 3 and 4.
 */
export function monthTax(world, n, monthWeeks) {
  const F = world.fiscal, W = 52, tw = world.flows.taxWeek, lw = world.flows.levyWeek;
  let R = lw ? lw[n] : 0;
  for (let k = 0; k < N_TAX_SLOTS; k++) R += tw[n * N_TAX_SLOTS + k];
  for (let j = 1; j < monthWeeks; j++) R += F.taxRing[n * W + (((world.week - j) % W) + W) % W];
  return R;
}

/** monthInterest(world, n, monthWeeks) -> this month's interest booked (this week's from the bond book, earlier from intRing). */
export function monthInterest(world, n, monthWeeks) {
  const F = world.fiscal, W = 52;
  let I = interestWeek(world, n);
  for (let j = 1; j < monthWeeks; j++) I += F.intRing[n * W + (((world.week - j) % W) + W) % W];
  return I;
}

/**
 * noBorrow(tables, n) -> true for the unclaimed lands (the playable: false pseudo-nation, P8 s.4.1). Owner answer of
 * 16 Dec 2026: the AI still runs their budget (Q9; stage A Q7), but their spending is capped at revenue: no borrowing
 * (bonds.weekly issues them no deficit bond; capToRevenue caps their lines), in stage A and in the game.
 */
export const noBorrow = (tables, n) => tables.nations?.rows?.[n]?.playable === false;

/**
 * capToRevenue(ctx, n, monthWeeks): month end, after the month's spending and the week's tax ring (fiscalWeekly step 4),
 * for the unclaimed lands (owner answer of 16 Dec 2026: spending capped at revenue, no borrowing) and for a nation in a
 * default spell (owner answer K (a): the forced budget, bonds.enterSpell). R = the month's taxes (taxRing, the last
 * monthWeeks weeks, levies in), S = the month's spending (spendMonth: every line but REPAY), A = R + min(0, treasury) (a
 * treasury below 0 is paid back from revenue, never carried: that would be borrowing). Answer M5 (the cut only scales
 * lines 0-7): P = the month's spending on lines 0-7 less what state works sites and named projects took, Q = S - P
 * (interest, works programme, sites: paid first). S > A: every slider line and poor relief (lines 0-7) is scaled by
 * max(0, A - Q) ÷ P for the next month (spending follows the levels), so P + Q <= A in one step when the levels drive
 * P; Q > A cuts them to 0. The AI Treasury desk keeps setting levels and taxes as before, under this cap. Reason
 * 'budget' / 'revenue_cap'. Owner answer to REVIEW-MONEY-FLOW Q6 (b), 16 Dec 2026: for the unclaimed lands (noBorrow) a
 * treasury above 0 counts too, above the band's low (the Treasury desk's ai.bandLo; without the AI, the buffer bufferOf):
 * A = R + (T < 0 ? T : max(0, T - low)), so their positive treasury is spent down to the band instead of only growing.
 */
export function capToRevenue(ctx, n, monthWeeks) {
  const { world } = ctx, F = ensureMonth(world.fiscal, world.dims.nNations), W = 52;
  let R = 0;
  for (let j = 0; j < monthWeeks; j++) R += F.taxRing[n * W + (((world.week - j) % W) + W) % W];
  const T = world.nations.treasury[n], nb = noBorrow(ctx.tables, n);
  const low = nb && T > 0 ? (world.ai?.bandLo?.[n] ?? bufferOf(world, n, monthWeeks)) : 0;
  const S = F.spendMonth[n], A = R + (T < 0 ? T : nb ? Math.max(0, T - low) : 0);
  if (!(S > A) || !(S > 0)) return;
  const P = Math.max(0, F.lineMonth[n] - F.siteMonth[n]), Q = Math.max(0, S - P);
  if (!(P > 0)) return;                                   // nothing the levels scale
  const k = Math.min(1, Math.max(0, A - Q) / P);
  for (let l = 0; l <= LINE.RELIEF; l++) if (l !== LINE.STATE_WORKS) F.level[n * N_LINE + l] *= k;
  ctx.reason({ kind: 'budget', actor: { type: 'nation', id: nid(ctx, n) }, act: 'revenue_cap', amount: k,
    because: [{ factor: 'revenue', value: R }, { factor: 'spending', value: S }, { factor: 'lines_0_7', value: P },
      { factor: 'paid_first', value: Q }, { factor: 'treasury', value: world.nations.treasury[n] }] });
}

/**
 * spellPartial(ctx, n, monthWeeks) -> true when it defaulted. Owner answer to fiscal N1 (16 Dec 2026): in a default
 * spell, a month whose interest + works + sites exceed its revenue (the treasury still sinks under the forced budget)
 * ends in a PARTIAL default (holders lose 50%, bonds.defaultOn 'partial'). Month end, before capToRevenue: R = the
 * month's taxes (taxRing, levies in), Q = the month's spending less lines 0-7 net of sites = interest + works programme
 * + sites (capToRevenue's "paid first"). Only a month spent wholly inside the spell is judged (its interest is after
 * the entry reschedule), and at most one partial default per spell (the entry reschedule stays the spell's first).
 * Reason 'bond' / 'partial_default' (defaultOn) with 'spell_over_revenue'.
 */
export function spellPartial(ctx, n, monthWeeks) {
  const { world } = ctx, F = ensureMonth(world.fiscal, world.dims.nNations), nat = world.nations, W = 52;
  if (!bonds.inSpell(world, n) || !(nat.debt[n] > 0)) return false;
  const from = nat.spellWeek?.[n] ?? -1;
  if (from < 0 || from > world.week - monthWeeks + 1) return false;                 // the month began before the spell
  if ((world.credit?.defaults ?? []).some((d) => d.nation === n && d.kind === 'partial' && d.week >= from)) return false;
  let R = 0;
  for (let j = 0; j < monthWeeks; j++) R += F.taxRing[n * W + (((world.week - j) % W) + W) % W];
  const Q = Math.max(0, F.spendMonth[n] - Math.max(0, F.lineMonth[n] - F.siteMonth[n]));
  if (!(Q > R + 1e-9)) return false;
  ctx.reason({ kind: 'budget', actor: { type: 'nation', id: nid(ctx, n) }, act: 'spell_over_revenue', amount: Q - R,
    because: [{ factor: 'revenue', value: R }, { factor: 'paid_first', value: Q }, { factor: 'debt', value: nat.debt[n] }] });
  bonds.defaultOn(ctx, n, 'partial');
  return true;
}

/**
 * capped(tables, world, n) -> the nation's spending is capped at revenue this month: the unclaimed lands (noBorrow),
 * a nation in a default spell (bonds.inSpell, owner answer K (a)) or one carrying an unsold overdraft below its credit
 * limit (bonds.carrying, owner answer to I1 (b) of 16 Dec 2026: until it is paid).
 */
export const capped = (tables, world, n) => noBorrow(tables, n) || bonds.inSpell(world, n) || bonds.carrying(world, n);

/** capOf(world, n) -> slider cap of the Public spending law step (100 / 125 / 150%). */
export const capOf = (world, n) => FISCAL.CAP[world.nations.publicSpending[n]] ?? FISCAL.CAP[0];

/** clampLevels(world, n): slider lines 0-7 and WORKS <= CAP; forced budget: lines 0-7 <= 0.8, works off. */
export function clampLevels(world, n) {
  const F = world.fiscal, cap = capOf(world, n);
  for (let l = 0; l <= LINE.WORKS; l++) {
    const i = n * N_LINE + l;
    if (l === LINE.STATE_WORKS) { F.level[i] = 1; continue; }   // no slider: state works pay as they buy; old saves' level is ignored
    if (F.level[i] > cap) F.level[i] = cap;
    if (F.forced[n] && l <= LINE.RELIEF && F.level[i] > FISCAL.FORCED_CAP) F.level[i] = FISCAL.FORCED_CAP;
  }
  if (F.forced[n]) F.works[n] = 0;
}

/** levelOf(world, n, line) -> slider level f. */
export const levelOf = (world, n, line) => world.fiscal.level[n * N_LINE + line];

/**
 * unemp(world, s) -> u(s): uOverride[s] when >= 0 (-1 = none); else people.jobless / people.labourForce (R7; the façade stub is
 * the jobs stand-in of s.5.1, private jobs only: works crews are left out); 0 with no labour force.
 */
export function unemp(world, s) {
  const o = world.fiscal.uOverride[s];
  if (o >= 0) return o;
  const L = people.labourForce(world, s);
  return L > 0 ? Math.min(1, Math.max(0, people.jobless(world, s) / L)) : 0;
}

/** unempNation(world, n) -> labour-force-weighted mean of u(s) over n's states. */
export function unempNation(world, n) {
  const nat = world.states.nation;
  let w = 0, u = 0;
  for (let s = 0; s < nat.length; s++) {
    if (nat[s] !== n) continue;
    const L = Math.max(0, people.labourForce(world, s));
    w += L; u += L * unemp(world, s);
  }
  return w > 0 ? u / w : 0;
}

/** monthRing(world): month end: push each nation's private unemployment into uRing (12 months). */
export function monthRing(world) {
  const F = world.fiscal, nN = world.dims.nNations;
  for (let n = 0; n < nN; n++) {
    F.uRing[n * 12 + (F.uCount[n] % 12)] = unempNation(world, n);
    F.uCount[n] += 1;
  }
}

/** avgU(world, n, k) -> mean of the last min(k, recorded) months of uRing (at least 1; 0 before the first month end). */
export function avgU(world, n, k) {
  const F = world.fiscal, c = F.uCount[n];
  const m = Math.min(k, c, 12);
  if (m <= 0) return 0;
  let t = 0;
  for (let j = 1; j <= m; j++) t += F.uRing[n * 12 + ((c - j) % 12)];
  return t / m;
}

/**
 * reliefCovered(world, step, p) -> the poor relief step insures profession p: a wage profession (not Peasants, Gentry...)
 * (every wage profession under a Welfare step that pays relief). No Social Security: none.
 */
export function reliefCovered(world, step, p) {
  if (!(step > 0)) return false;
  const L = world.labour;
  return !!L?.wp?.[p];
}

/** reliefBase(world, tables, s, step) -> Wf(s) x J_cov(s): the jobless part of the welfare a step pays in s at a share of 1, J_cov = the jobless of the professions it covers. */
export function reliefBase(world, tables, s, step) {
  return Wf(world, tables, s) * people.joblessIn(world, s, (p) => reliefCovered(world, step, p));
}

/**
 * reliefByProf(world, tables, k, step, only = -1) -> F64 nS x nP: the weekly welfare payments of each covered profession of
 * each state (of state only when only >= 0), Victoria 3 welfare payments (concepts_l_english concept_welfare_payments_desc:
 * "paid by a country to all pops in the workforce that receive wages lower than the defined fraction of the normal wage"):
 * every covered worker is topped up to k(n) x Wf(s), the jobless by all of it, the employed by what their building line's
 * wage falls short. k is a share or (n) -> share. Relief is income, not a wage floor: wages and job moves compare wages
 * alone, so the top-up gives no building a reason to cut pay (V3 BUILDING_WAGES_WELFARE_INCOME_FACTOR guards the same).
 */
export function reliefByProf(world, tables, k, step, only = -1) {
  const nS = world.dims.nStates, nP = world.labour.wp.length, out = new Float64Array(nS * nP), nat = world.states.nation;
  const kOf = typeof k === 'function' ? k : () => k, T = new Float64Array(nS), cov = new Uint8Array(nS * nP);
  for (let s = 0; s < nS; s++) {
    if (only >= 0 && s !== only) continue;
    const n = nat[s], st = typeof step === 'number' ? step : world.nations.poorRelief[n], kk = kOf(n);
    if (!(kk > 0) || !(st > 0)) continue;
    T[s] = kk * Wf(world, tables, s);
    for (let p = 0; p < nP; p++) if (reliefCovered(world, st, p)) { cov[s * nP + p] = 1; out[s * nP + p] = T[s] * people.joblessGroup(world, s, p); }
  }
  let LP = null;
  for (const bd of world.buildings) {
    const s = bd.state;
    if (!(T[s] > 0) || bd.plot || bd.mothballed || bd.closed || !(bd.capacity > 0) || !bd.emp) continue;
    LP ??= labourParams(tables);
    const lines = linesOf(tables, LP, bd);
    for (let l = 0; l < lines.length; l++) {
      const E = bd.emp[l], g = s * nP + lines[l].p, w = (bd.wage ?? 0) * lines[l].lad;
      if (E > 0 && cov[g] && w < T[s]) out[g] += (T[s] - w) * E;
    }
  }
  return out;
}

/** reliefNeed(world, tables, s) -> the week's welfare payments in s at its nation's relief share and Welfare step (reliefByProf). */
export function reliefNeed(world, tables, s) {
  const n = world.states.nation[s], k = reliefK(world, n);   // the Social Security institution's relief share (socialSecurity.js)
  if (!(k > 0)) return 0;
  const a = reliefByProf(world, tables, k, world.nations.poorRelief[n], s), nP = world.labour.wp.length;
  let t = 0;
  for (let p = 0; p < nP; p++) t += a[s * nP + p];
  return t;
}

/**
 * reliefPerWorker(world, s, p) -> the weekly income welfare tops a covered worker of profession p in s up to: k x Wf(s)
 * when the step in force covers p, else 0 (HOOKS.reliefPerWorker; Wf cached in fiscal.wf). Not a wage floor.
 */
export function reliefPerWorker(world, s, p) {
  const step = world.nations.poorRelief[world.states.nation[s]];
  if (!reliefCovered(world, step, p)) return 0;
  return reliefK(world, world.states.nation[s]) * world.fiscal.wf[s];
}

/** interestWeek(world, n) -> Σ rate / 52 x face over n's bonds (the coupons bonds.weekly pays this week). */
export function interestWeek(world, n) {
  let t = 0;
  for (const b of world.credit?.bonds ?? []) if (b.issuer === n && b.face > 0) t += b.rate / 52 * b.face;
  return t;
}

/**
 * runCaps(ctx): every TREASURY-owned building: ADMIN / EDUCATION / HEALTH public rows run at most min(1, f) next week
 * (bd.runCap), and so do the public rows of the INFRA line; INFRA method buildings are paid what their costs exceed their revenue. EDUCATION writes research.fund[n] = min(1, f) when the
 * field exists (P6). Public rows created without an owner type become TREASURY-owned (R11). Also the weekly need report.
 */
export function runCaps(ctx) {
  const { world, tables } = ctx, F = world.fiscal, nN = world.dims.nNations, nat = world.states.nation;
  const need = F.need;
  need.fill(0);
  for (let b = 0; b < world.buildings.length; b++) {
    const bd = world.buildings[b];
    if (bd.ownerType === undefined && stateOwnedRow(tables, bd.type)) bd.ownerType = HOLDER.TREASURY;
    const fr = treasuryFrac(bd);                    // Raymond, 18 Dec 2026: the treasury's share of a mixed building's losses and needs (public rows and infrastructure: all of it)
    if (!(fr > 0)) continue;
    const n = bd.ownerNation ?? nat[bd.state], line = lineOf(tables, bd);
    const f = levelOf(world, n, line), a = bd.acct;
    const costs = (a.wages + a.inputs) * fr;
    if (line === LINE.ADMIN || line === LINE.EDUCATION || line === LINE.HEALTH || (line === LINE.INFRA && isPublicRow(tables, bd.type))) {
      bd.runCap = Math.min(1, f);
      need[n * N_LINE + line] += costs / Math.max(bd.run, 0.01);
    } else need[n * N_LINE + line] += Math.max(0, costs - a.revenue * fr);
  }
  const fund = world.research?.fund;
  for (let n = 0; n < nN; n++) {
    if (fund) fund[n] = Math.min(1, levelOf(world, n, LINE.EDUCATION));
    for (let k = 0; k < OBL_LINES.length; k++) need[n * N_LINE + OBL_LINES[k]] = oblAvg(world, n, k);
    need[n * N_LINE + LINE.INTEREST] = interestWeek(world, n);
    need[n * N_LINE + LINE.REPAY] = F.pace[n] * world.nations.debt[n];
  }
  const rel = reliefByProf(world, tables, (n) => reliefK(world, n)), nPr = world.labour.wp.length;
  for (let s = 0; s < world.dims.nStates; s++) for (let p = 0; p < nPr; p++) need[nat[s] * N_LINE + LINE.RELIEF] += rel[s * nPr + p];
  for (const site of world.sites ?? []) {
    if (site.done || site.abandoned || site.retool || site.ownerType !== HOLDER.TREASURY) continue;   // a retool site is pre-funded
    const line = site.purpose === 'state' ? LINE.STATE_WORKS : LINE.WORKS;
    need[site.owner * N_LINE + line] += (site.cost ?? 0) / Math.max(1, site.weeks);
  }
}

/** payBonus(ctx): public ADMIN / EDUCATION / HEALTH buildings with f > 1: (f - 1) x this week's wages TREASURY -> households of s. */
export function payBonus(ctx) {
  const { world, tables } = ctx, nat = world.states.nation;
  for (const bd of world.buildings) {
    if (bd.ownerType !== HOLDER.TREASURY) continue;
    const line = lineOf(tables, bd);
    if (line !== LINE.ADMIN && line !== LINE.EDUCATION && line !== LINE.HEALTH) continue;
    const n = bd.ownerNation ?? nat[bd.state], f = levelOf(world, n, line);
    if (!(f > 1)) continue;
    const bonus = (f - 1) * bd.acct.wages;
    const paid = people.hhPayIn(world, HOLDER.TREASURY, n, bd.state, bonus, 'wages');
    bookSpend(world, n, line, paid, bd.state);
    noteIncome(world, BAND.LOWER, bd.state, paid);
  }
}

/** payRelief(ctx): weekly, each state: f x its welfare payments (reliefByProf), TREASURY -> each covered profession of s, its own top-ups. */
export function payRelief(ctx) {
  const { world, tables } = ctx, nat = world.states.nation, nP = world.labour.wp.length;
  const rel = reliefByProf(world, tables, (n) => reliefK(world, n));
  for (let s = 0; s < world.dims.nStates; s++) {
    const n = nat[s], f = levelOf(world, n, LINE.RELIEF);
    if (!(f > 0)) continue;
    let paid = 0;
    for (let p = 0; p < nP; p++) { const amt = f * rel[s * nP + p]; if (amt > 0) paid += people.hhPayIn(world, HOLDER.TREASURY, n, s, amt, { prof: p }); }
    if (paid > 0) bookSpend(world, n, LINE.RELIEF, paid, s);
  }
}

/** bufferOf(world, n) -> keep x mean weekly spending of the month (all lines except REPAY); keep = 13 weeks by default. */
export function bufferOf(world, n, monthWeeks) {
  const F = world.fiscal;
  return F.keep[n] * F.spendMonth[n] / Math.max(1, monthWeeks);
}

/**
 * repay(ctx, n, monthWeeks): month end. R = min(pace x debt, max(0, treasury - buffer)); auto: only in a good year
 * (avg12 < 5% and works off; reason on change of `repaying`); player: whenever pace > 0; forced budget: 0. Then the
 * player's repay_now order (up to treasury - buffer). bonds.redeemEarly, dearest coupon first; booked as REPAY.
 */
export function repay(ctx, n, monthWeeks) {
  const { world } = ctx, F = world.fiscal, nat = world.nations;
  const room = () => Math.max(0, nat.treasury[n] - bufferOf(world, n, monthWeeks));
  let R = 0;
  if (!F.forced[n] && nat.debt[n] > 0) {
    if (F.auto[n]) {
      const a12 = avgU(world, n, 12);
      const good = a12 < FISCAL.GOOD_YEAR_U && !F.works[n];
      const want = good ? Math.min(F.pace[n] * nat.debt[n], room()) : 0;
      const on = want > 0 ? 1 : 0;
      if (on !== F.repaying[n]) {
        F.repaying[n] = on;
        ctx.reason({ kind: 'budget', actor: { type: 'nation', id: nid(ctx, n) }, act: on ? 'repay_start' : 'repay_stop',
          amount: want, because: [{ factor: 'debt_output', value: nat.outputYear[n] > 0 ? nat.debt[n] / nat.outputYear[n] : null },
            { factor: 'unemployment_avg12', value: a12 }, { factor: 'pace', value: F.pace[n] }] });
      }
      R = want;
    } else if (F.pace[n] > 0) R = Math.min(F.pace[n] * nat.debt[n], room());
  }
  if (R > 0) bookSpend(world, n, LINE.REPAY, bonds.redeemEarly(ctx, n, R));
  const order = F.repayOrder[n];
  F.repayOrder[n] = 0;
  if (order > 0 && !F.forced[n] && nat.debt[n] > 0) {
    const x = Math.min(order, room(), nat.debt[n]);
    if (x > 0) bookSpend(world, n, LINE.REPAY, bonds.redeemEarly(ctx, n, x));
  }
}
