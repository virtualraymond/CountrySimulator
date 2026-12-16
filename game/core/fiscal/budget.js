// Budget lines (P5-budget s.5.1, s.5.3): line of a building, line caps on public buildings (runCap / upkeepFund),
// bonus wages, poor relief, infrastructure decay, interest booking, repayment, the unemployment ring.
// Money: every payment is pay() from TREASURY[n] or people.hhPayIn (households), booked in flows.spendWeek.

import { HOLDER } from '../money.js';
import * as people from '../people.js';
import * as bonds from '../finance/bonds.js';
import { isWorks } from '../production.js';
import { LINE, N_LINE, LINE_OF_TYPE, LINE_OF_NAME, INFRA_TYPES, FISCAL } from './consts.js';
import { Wf, noteIncome } from './taxes.js';
import { BAND } from './consts.js';

const nid = (ctx, n) => ctx.tables.nations.rows[n]?.id ?? n;

/** lineOf(tables, bd) -> budget line of a TREASURY-owned building (public rows by type / line name; transport INFRA; else STATE_WORKS); -1 if not TREASURY-owned. */
export function lineOf(tables, bd) {
  if (bd.ownerType !== HOLDER.TREASURY) return -1;
  if (LINE_OF_TYPE[bd.type] !== undefined) return LINE_OF_TYPE[bd.type];
  const row = tables.buildings?.rows[tables.buildings.index.get(bd.type)];
  if (row?.public) return LINE_OF_NAME[row.line] ?? LINE.ADMIN;
  if (INFRA_TYPES.includes(bd.type)) return LINE.INFRA;
  return LINE.STATE_WORKS;
}

/** isPublicRow(tables, type) -> the buildings row is a public building. */
export function isPublicRow(tables, type) {
  const i = tables.buildings?.index?.get(type);
  return i !== undefined && tables.buildings.rows[i].public === true;
}

/** bookSpend(world, n, line, amount): flows.spendWeek, spendTotal; the month's spending (buffer) leaves REPAY out. */
export function bookSpend(world, n, line, amount) {
  if (!(amount > 0)) return;
  const F = world.fiscal, i = n * N_LINE + line;
  world.flows.spendWeek[i] += amount;
  F.spendTotal[i] += amount;
  if (line !== LINE.REPAY) F.spendMonth[n] += amount;
}

/** capOf(world, n) -> slider cap of the Public spending law step (100 / 125 / 150%). */
export const capOf = (world, n) => FISCAL.CAP[world.nations.publicSpending[n]] ?? FISCAL.CAP[0];

/** clampLevels(world, n): slider lines 0-7 and WORKS <= CAP; forced budget: lines 0-7 <= 0.8, works off. */
export function clampLevels(world, n) {
  const F = world.fiscal, cap = capOf(world, n);
  for (let l = 0; l <= LINE.WORKS; l++) {
    const i = n * N_LINE + l;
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

/** reliefNeed(world, tables, s) -> k(poorRelief) x Wf(s) x J(s), J = u(s) x L(s) (weekly). */
export function reliefNeed(world, tables, s) {
  const n = world.states.nation[s];
  const k = FISCAL.RELIEF_K[world.nations.poorRelief[n]] ?? 0;
  if (!(k > 0)) return 0;
  return k * Wf(world, tables, s) * unemp(world, s) * Math.max(0, people.labourForce(world, s));
}

/** reliefPerWorker(world, s) -> k(poorRelief) x Wf(s) (R23 wage floor; HOOKS.reliefPerWorker; Wf cached in fiscal.wf). */
export function reliefPerWorker(world, s) {
  const n = world.states.nation[s];
  return (FISCAL.RELIEF_K[world.nations.poorRelief[n]] ?? 0) * world.fiscal.wf[s];
}

/** interestWeek(world, n) -> Σ rate / 52 x face over n's bonds (the coupons bonds.weekly pays this week). */
export function interestWeek(world, n) {
  let t = 0;
  for (const b of world.credit?.bonds ?? []) if (b.issuer === n && b.face > 0) t += b.rate / 52 * b.face;
  return t;
}

/**
 * runCaps(ctx): every TREASURY-owned building: ADMIN / EDUCATION / HEALTH public rows run at most min(1, f) next week
 * (bd.runCap); INFRA pays upkeep x min(1, f) (bd.upkeepFund). EDUCATION writes research.fund[n] = min(1, f) when the
 * field exists (P6). Public rows created without an owner type become TREASURY-owned (R11). Also the weekly need report.
 */
export function runCaps(ctx) {
  const { world, tables } = ctx, F = world.fiscal, nN = world.dims.nNations, nat = world.states.nation;
  const need = F.need;
  need.fill(0);
  for (let b = 0; b < world.buildings.length; b++) {
    const bd = world.buildings[b];
    if (bd.ownerType === undefined && isPublicRow(tables, bd.type)) bd.ownerType = HOLDER.TREASURY;
    if (bd.ownerType !== HOLDER.TREASURY) continue;
    const n = bd.ownerNation ?? nat[bd.state], line = lineOf(tables, bd);
    const f = levelOf(world, n, line), a = bd.acct;
    const costs = a.wages + a.inputs + a.upkeep;
    if (line === LINE.ADMIN || line === LINE.EDUCATION || line === LINE.HEALTH) {
      bd.runCap = Math.min(1, f);
      need[n * N_LINE + line] += costs / Math.max(bd.run, 0.01);
    } else if (line === LINE.INFRA) {
      bd.upkeepFund = Math.min(1, f);
      need[n * N_LINE + line] += Math.max(0, costs - a.revenue);
    } else need[n * N_LINE + line] += Math.max(0, costs - a.revenue);
  }
  const fund = world.research?.fund;
  for (let n = 0; n < nN; n++) {
    if (fund) fund[n] = Math.min(1, levelOf(world, n, LINE.EDUCATION));
    need[n * N_LINE + LINE.SUBSIDIES] = world.nations.subsidyWeek?.[n] ?? 0;
    need[n * N_LINE + LINE.INTEREST] = interestWeek(world, n);
    need[n * N_LINE + LINE.REPAY] = F.pace[n] * world.nations.debt[n];
  }
  for (let s = 0; s < world.dims.nStates; s++) need[nat[s] * N_LINE + LINE.RELIEF] += reliefNeed(world, tables, s);
  for (const site of world.sites ?? []) {
    if (site.done || site.abandoned || site.ownerType !== HOLDER.TREASURY) continue;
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
    bookSpend(world, n, line, paid);
    noteIncome(world, BAND.LOWER, bd.state, paid);
  }
}

/** payRelief(ctx): weekly, each state: f x k x Wf(s) x J(s), TREASURY -> households of s ('jobless'). */
export function payRelief(ctx) {
  const { world, tables } = ctx, nat = world.states.nation;
  for (let s = 0; s < world.dims.nStates; s++) {
    const n = nat[s], amt = levelOf(world, n, LINE.RELIEF) * reliefNeed(world, tables, s);
    if (!(amt > 0)) continue;
    bookSpend(world, n, LINE.RELIEF, people.hhPayIn(world, HOLDER.TREASURY, n, s, amt, 'jobless'));
  }
}

/** infraDecay(ctx): month end: INFRA buildings funded below 1 lose capacity x D x (1 - min(1, f)) (D 0.004; works 0.0025). */
export function infraDecay(ctx) {
  const { world, tables } = ctx, nat = world.states.nation;
  for (const bd of world.buildings) {
    if (bd.ownerType !== HOLDER.TREASURY || lineOf(tables, bd) !== LINE.INFRA || bd.closed) continue;
    const n = bd.ownerNation ?? nat[bd.state], f = Math.min(1, levelOf(world, n, LINE.INFRA));
    if (!(f < 1)) continue;
    const row = tables.buildings?.rows[tables.buildings.index.get(bd.type)];
    const D = row && (isWorks(row) || ['railway', 'port'].includes(bd.type)) ? FISCAL.INFRA_DECAY_WORKS : FISCAL.INFRA_DECAY;
    bd.capacity -= bd.capacity * D * (1 - f);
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
