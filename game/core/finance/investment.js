// Investors and construction (Phase 3, package B).
// Contract: core/finance/CONTRACTS.md s.2 (stage 7, clearing 2.iv(c)), s.5. Spec: money.md s.6 (owns the investor
// formulas: expected profit, hurdle, planned capacity), capital.md s.3 (pools, shortages, owners' share), s.5
// (construction), buildings.md (build time). Test-model form: model4_pipeline.py invest() / supply_growth() / progress().
// Sites are money holders (HOLDER.SITE): owners' share and loan draws go in, crews and materials go out, weekly.

import * as banks from './banks.js';
import * as firms from './firms.js';
import { ownersShare, hasTech, GATE } from './centralbank.js';
import { HOLDER, pay } from '../money.js';
import { recipeOf } from '../production.js';
import { listServices } from '../state.js';
import { wageWeek, plotGood } from '../households.js';
import { labourParams } from '../labour/params.js';
import { siteFill, donors, payToGroup, profOf, joblessOf } from '../labour/market.js';
import { HOOKS, INCOME } from '../hooks.js';
import { fxRate } from '../trade/tariffs.js';
import { CLS } from '../market/rationing.js';
import * as rail from '../trade/rail.js';

/** Investor constants (money s.6, capital s.3; test-model values; tune in build). */
export const INVEST = Object.freeze({
  EXTRAP: 0.5,              // expected = recent + 0.5 x (recent - older)
  CONF_BASE: 0.7, CONF_K: 0.6, // x (0.7 + 0.6 x conf/100)
  NEW_LINE: 0.7,            // a type new to the state: today's margin x 0.7
  HURDLE: Object.freeze({ proprietors: 0.04, gentry: 0.02, cottagers: 0.03, abroad: 0.06 }),
  INVITE_CUT: 0.02,         // "Invite investment" decree: abroad hurdle - 2 points in one state
  SHORT_FROM: 1.4, SHORT_TO: 1.75, SHORT_CUT: 0.5, // shortage signal by price; return x (1 - 0.5 x signal)
  START_LIMIT_MONTHS: 12,   // materials owed to sites <= 12 months of output + imports
  DEMAND_GROWTH: 0.03,      // demand growth expected over a build, netted off the pipeline share
  PIPE_MIN_UNITS: 5,        // grow = building / max(current, 5 units)
  SIZE_K: 0.02, SIZE_STEPS: 5, SIZE_STEP: 0.05, // size = scale x 0.02 x min(5, (return - hurdle) / 0.05)
  MIN_SIZE: 0.5,            // under half a unit (planned) the project waits
  COST_MARKUP: 1.1,         // cost estimate x 1.1
  FILL_FLOOR: 0.2,          // material cost / max(0.2, fill)
  POOL_MONTH: 0.15,         // owners commit at most 15% of their cash a month
  MAX_SITES: 2,             // live sites per (state, pool)
  TOPUP_COVER: 10,          // owners top up an overrun when their cash > 10 x the shortfall
  STUCK_WEEKS: 52,          // 12 stalled months -> abandoned (site default)
  MONTHS_MIN: 12, MONTHS_MAX: 24, MONTHS_BASE_CW: 15, MONTHS_PER_CW: 0.2, // buildings.md build time
  PRIORITY_BID: 1.2,        // state priority projects pay 20% more for materials
  RING: 36,                 // months of profit kept per (state, type)
  // Owner decisions of 16 Dec 2026 (rules 1 and 2, reference investment): a type is judged by its return across the
  // nation; growth goes only to states where it can be staffed and its good sells; a new line (a state without the
  // type) opens only where the state bought more of the good than it made last month.
  SELLS_RUN: 0.75,          // own (= the warm-up's GROW_RUN): "the good sells" = the type's buildings in the state were
                            // planned (glut rule, unsold stock) at >= 75% of capacity, capacity-weighted
});

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

// ---------------------------------------------------------------- pure helpers (DONE)

/**
 * expectedProfit(recent12, older24, conf) -> expected profit a year. DONE (money s.6).
 * recent12 / older24: mean monthly profit over the last 12 months and the 24 before.
 * = 12 x (recent + 0.5 x (recent - older)) x (0.7 + 0.6 x conf/100).
 */
export function expectedProfit(recent12, older24, conf) {
  return 12 * (recent12 + INVEST.EXTRAP * (recent12 - older24)) * (INVEST.CONF_BASE + INVEST.CONF_K * clamp(conf, 0, 100) / 100);
}

/** ringMeans(ring36) -> { recent12, older24 }: means of the last 12 and the first 24 of a 36-month ring (oldest first). DONE. */
export function ringMeans(ring36) {
  let r = 0, o = 0;
  const n = ring36.length;
  for (let i = 0; i < n; i++) (i >= n - 12 ? (r += ring36[i]) : (o += ring36[i]));
  return { recent12: r / 12, older24: o / Math.max(1, n - 12) };
}

/** hurdle(loanRate, group = 'proprietors', invited = false) -> required yearly return. DONE (money s.6). */
export function hurdle(loanRate, group = 'proprietors', invited = false) {
  return loanRate + INVEST.HURDLE[group] - (group === 'abroad' && invited ? INVEST.INVITE_CUT : 0);
}

/**
 * shortageSignal(fill, price, base) -> 0..1. DONE (capital s.3.3).
 * max(1 - fill, (price/base - 1.4) / 0.35 clamped 0..1). The caller takes the scarcest construction input (no stacking).
 */
export function shortageSignal(fill, price, base) {
  return Math.max(clamp(1 - fill, 0, 1), clamp((price / base - INVEST.SHORT_FROM) / (INVEST.SHORT_TO - INVEST.SHORT_FROM), 0, 1));
}

/** shortageCut(ret, signal) -> return x (1 - 0.5 x signal). DONE. */
export const shortageCut = (ret, signal) => ret * (1 - INVEST.SHORT_CUT * clamp(signal, 0, 1));

/**
 * pipelineShare({ ownBuilding, ownCapacity, mktBuilding, mktCapacity, local = false }) -> 0..1. DONE (R4 rule 1, mild).
 * grow(x) = building / max(capacity, 5); share = (local ? grow(own) : 0.5 grow(own) + 0.5 grow(market)) - 3%, clamp 0..1.
 * Units: capacity units of buildings making the same good (local = freight and other services).
 */
export function pipelineShare({ ownBuilding, ownCapacity, mktBuilding = 0, mktCapacity = 0, local = false }) {
  const grow = (b, c) => b / Math.max(c, INVEST.PIPE_MIN_UNITS);
  const x = local ? grow(ownBuilding, ownCapacity) : 0.5 * grow(ownBuilding, ownCapacity) + 0.5 * grow(mktBuilding, mktCapacity);
  return clamp(x - INVEST.DEMAND_GROWTH, 0, 1);
}

/** buildWeeks(crewWeeks) -> whole weeks: months = clamp(12 + 0.2 x (crewWeeks - 15), 12, 24), x 52/12, rounded. DONE. */
export function buildWeeks(crewWeeks) {
  const months = clamp(INVEST.MONTHS_MIN + INVEST.MONTHS_PER_CW * (crewWeeks - INVEST.MONTHS_BASE_CW),
    INVEST.MONTHS_MIN, INVEST.MONTHS_MAX);
  return Math.round(months * 52 / 12);
}

/** projectSize(scale, ret, need) -> capacity units: scale x 0.02 x min(5, (ret - need) / 0.05); 0 when ret <= need. DONE. */
export function projectSize(scale, ret, need) {
  if (!(ret > need)) return 0;
  return scale * INVEST.SIZE_K * Math.min(INVEST.SIZE_STEPS, (ret - need) / INVEST.SIZE_STEP);
}

/**
 * shrinkToCash(size, equity, budget) -> { size, equity }: built smaller in proportion when owners' budget < equity;
 * size 0 when it falls under MIN_SIZE (the project waits). DONE (capital s.3.4).
 */
export function shrinkToCash(size, equity, budget) {
  if (equity <= budget) return { size, equity };
  const s = equity > 0 ? size * budget / equity : 0;
  return s < INVEST.MIN_SIZE ? { size: 0, equity: 0 } : { size: s, equity: budget };
}

// ---------------------------------------------------------------- stage functions

/**
 * Package B choices beyond the contract text (all PROVISIONAL, tune in build; listed in the package report):
 * - CREW_UNITS: a crew-week is 20 staff units of Hands at the Hands wage (buildings.md C31; contractors' +15% not
 *   charged in Phase 3). Test model (no professions): one worker-week at the state's wageWeek.
 * - Build time uses the per-unit crew-weeks (buildings.md quotes months per level); a bigger project puts more
 *   crews on site, not more months.
 * - NEW_LINE_POP / NEW_LINE_MIN: minimum new-line scale = max(5 units, 3% of the state's population) (test model
 *   0.03 x N[s]; its railway / 4 is not copied). A (state, type) with under 5 units of capacity is valued as a new line.
 * - Profit rings start filled with today's per-unit margin (no warm-up years in the game).
 * - Extra world.invest fields: avgPrice (12-month mean price, EMA 1/52 a week), fillAcc / fillLast (last month's
 *   mean fill), priceLast (last month-end price), supplyAcc / supplyMonth (nation x good: output + net imports a
 *   month, EMA 1/6, for the start limit), natProfit (this month's nation profit), capRing helper none.
 * - Site extra fields: credit (undrawn loan line), gotWeek (this week's receipts), abandoned.
 */
const CREW_UNITS = 20;
const HANDS_ID = 'hands';
const NEW_LINE_POP = 0.03;
const NEW_LINE_MIN = 5;
const AVG_PRICE_WEEK = 1 / 52;
const SUPPLY_EMA = 1 / 6;
const TOPUP_MARGIN = 1.05;   // test model: remaining bill x 1.05 against cash + credit
const DONE_SHARE = 0.99;
const EPS = 1e-9;

const typeRows = (tables) => tables.buildings?.rows ?? [];
const isTestModel = (row) => typeof row.output === 'string';

/** crewPerUnit(row): crew-weeks per unit of capacity (full tables build.crewWeeks; test model buildLabourWeeks). */
export function crewPerUnit(row) {
  return isTestModel(row) ? (row.buildLabourWeeks ?? 0) : (row.build?.crewWeeks ?? 0);
}

/**
 * projectCost(ctx, type, s, size) -> cost of a project of `size` units of `type` in state s (P5-budget works sites):
 * the owners' cost per unit of candidates() = (crews x crew wage + materials at the 12-month mean price ÷
 * max(0.2, last fill)) x 1.1, times size.
 */
export function projectCost(ctx, type, s, size) {
  const { world, tables } = ctx, inv = world.invest, nG = world.dims.nGoods;
  const row = typeRows(tables)[tables.buildings.index.get(type)];
  let cost = crewPerUnit(row) * crewWage(world, tables, s);
  for (const mt of matPerUnit(tables, row)) {
    const i = s * nG + mt.g;
    const price = inv?.avgPrice?.[i] ?? world.markets.price[i];
    cost += mt.q * price / Math.max(INVEST.FILL_FLOOR, inv?.fillLast?.[i] ?? 1);
  }
  return cost * INVEST.COST_MARKUP * size;
}

/** matPerUnit(tables, row) -> [{ g, id, q }] materials per unit of capacity (goods only, table order). */
const matCache = new WeakMap();
function matPerUnit(tables, row) {
  let byRow = matCache.get(tables);
  if (!byRow) { byRow = new Map(); matCache.set(tables, byRow); }
  let out = byRow.get(row.id);
  if (out) return out;
  const list = isTestModel(row)
    ? (row.buildIron > 0 ? [{ good: 'iron', qty: row.buildIron }] : [])
    : (row.build?.materials ?? []);
  out = [];
  for (const m of list) {
    const g = tables.goods.index.get(m.good);
    if (g !== undefined && m.qty > 0) out.push({ g, id: m.good, q: m.qty });
  }
  byRow.set(row.id, out);
  return out;
}

/**
 * crewWage(world, tables, s): money per crew-week in state s = CREW x the Hands wage (P4-labour s.4.5: CREW 20 full
 * tables, 1 in the test model; no Hands profession: the generic wage).
 */
function crewWage(world, tables, s) {
  const LP = labourParams(tables);
  return LP.ha < 0 ? wageWeek(world, tables, s, -1) : LP.CREW * wageWeek(world, tables, s, LP.ha);
}

/** buildable(world, tables, n, s, row): the owners' pool of n may build this type in state s now. */
function buildable(world, tables, n, s, row) {
  if (row.public) return false;
  if (isTestModel(row)) {
    if (row.fromYear != null && world.startYear + Math.floor(world.week / 52) < row.fromYear) return false;
    if (row.restricted && !(tables.states.rows[s].allowed ?? []).includes(row.id)) return false;
    return crewPerUnit(row) > 0 || matPerUnit(tables, row).length > 0;
  }
  if (!row.build) return false;
  for (const t of row.unlockTechs ?? []) if (!hasTech(world, tables, n, t)) return false;
  return true;
}

const yieldOf = (tables, s) => { const r = tables.states.rows[s]; return r.farmYield ?? r.fertility ?? 1; };

/** itemPrice(world, tables, s, item) -> current local price of a recipe item (good or service). */
function itemPrice(world, tables, s, item) {
  if (item.kind === 'good') return world.markets.price[s * world.dims.nGoods + item.idx];
  const nK = listServices(tables).length;
  return world.services?.price?.[s * nK + item.idx] ?? 1;
}

/** mainOut(recipe) -> first output (good or service) or null. */
const mainOut = (r) => r.outputs[0] ?? null;

/** outPerUnit(world, tables, s, recipe, o) -> weekly output of item o per unit of capacity at full run in s. */
function outPerUnit(world, tables, s, r, o) {
  let q = o.perCap;
  if (o.item.kind === 'good') q *= world.mods?.output?.[s * world.dims.nGoods + o.item.idx] ?? 1;
  if (r.yieldApplies) q *= yieldOf(tables, s);
  return q;
}

/** marginWeek(world, tables, s, recipe) -> profit per unit of capacity per week at today's prices and wages. */
function marginWeek(world, tables, s, r) {
  let m = 0;
  for (const o of r.outputs) m += outPerUnit(world, tables, s, r, o) * itemPrice(world, tables, s, o.item);
  for (const x of r.inputs) m -= x.perCap * itemPrice(world, tables, s, x.item);
  for (const x of r.upkeepGoods) m -= x.perCap * itemPrice(world, tables, s, x.item);
  for (const x of r.staff) m -= x.perCap * wageWeek(world, tables, s, x.prof);
  for (const x of r.upkeepStaff) m -= x.perCap * wageWeek(world, tables, s, x.prof);
  return m;
}

const recipeOfType = (tables, id) => recipeOf(tables, { type: id });

/** itemKey(item, nG): goods index, or nG + service index. */
const itemKey = (item, nG) => (item.kind === 'good' ? item.idx : nG + item.idx);

const isLive = (site) => !site.done && !site.abandoned;
const confOf = (world, n) => world.banks?.conf?.[n] ?? 60;

function scratchOf(ctx) {
  if (!ctx.scratch) ctx.scratch = {};
  return ctx.scratch;
}

/** loanById(ctx, id) -> the credit.loans record (scratch map, rebuilt when the book changed). */
function loanById(ctx, id) {
  if (id == null || id < 0) return null;
  const loans = ctx.world.credit?.loans;
  if (!loans) return null;
  const sc = scratchOf(ctx);
  let map = sc.invLoans;
  if (!map || sc.invLoansN !== loans.length || !map.has(id)) {
    map = new Map();
    for (let i = 0; i < loans.length; i++) map.set(loans[i].id, i);
    sc.invLoans = map; sc.invLoansN = loans.length;
  }
  const i = map.get(id);
  return i === undefined ? null : loans[i];
}

/** draw(ctx, i, amount) -> amount drawn on site i's credit line (LEND at the lending bank; deposits created). Exported for
 * banks.service: interest during construction is drawn on the line when the site's cash is short. */
export function draw(ctx, i, amount) {
  const site = ctx.world.sites[i];
  const want = Math.min(amount, site.credit);
  if (!(want > EPS)) return 0;
  const loan = loanById(ctx, site.loanId);
  if (!loan) return 0;
  const got = banks.bankOp(ctx, loan.bank, banks.OP.LEND, HOLDER.SITE, i, want, loan) || 0;
  site.credit -= got;
  return got;
}

/** init(world, tables): world.invest (contract s.6), world.sites = []. Called by banks.initFinance. */
export function init(world, tables) {
  const { nStates: nS, nNations: nN, nGoods: nG } = world.dims;
  const rows = typeRows(tables), nT = rows.length;
  const price = world.markets.price;
  const inv = {
    profitCell: new Float64Array(nS * nT),
    profitRing: new Float64Array(nS * nT * INVEST.RING),
    pipeline: new Float64Array(nS * nG),
    coming: new Float64Array(nS * nG),
    owed: new Float64Array(nN * nG),
    held: Array(nN).fill(null),
    avgPrice: Float64Array.from(price),
    fillAcc: new Float64Array(nS * nG),
    fillLast: new Float64Array(nS * nG).fill(1),
    priceLast: Float64Array.from(price),
    supplyAcc: new Float64Array(nN * nG),
    supplyMonth: new Float64Array(nN * nG),
    natProfit: new Float64Array(nN),
    weeks: 0,                                   // weeks accumulated in this month's cells
  };
  ensureTrade(world, tables, inv);
  // Start rings: today's per-unit margin a month for every (state, type) present; supply from start capacity.
  const cap = new Float64Array(nS * nT);
  for (const b of world.buildings) {
    if (b.closed) continue;
    const t = tables.buildings?.index?.get(b.type);
    if (t !== undefined) cap[b.state * nT + t] += b.capacity;
  }
  for (let s = 0; s < nS; s++) {
    const n = world.states.nation[s];
    for (let t = 0; t < nT; t++) {
      if (!(cap[s * nT + t] > 0)) continue;
      const r = recipeOfType(tables, rows[t].id);
      const m = marginWeek(world, tables, s, r) * 52 / 12;
      inv.profitRing.fill(m, (s * nT + t) * INVEST.RING, (s * nT + t + 1) * INVEST.RING);
      for (const o of r.outputs) {
        if (o.item.kind !== 'good') continue;
        inv.supplyMonth[n * nG + o.item.idx] += cap[s * nT + t] * outPerUnit(world, tables, s, r, o) * 52 / 12;
      }
    }
  }
  world.invest = inv;
  world.sites = [];
}

/**
 * ensureTrade(world, tables, inv): the state's own buying and making per state x item (goods, then services) for the
 * new-line rule (owner rule 2 of 16 Dec 2026): buyAcc / makeAcc this month, buyLast / makeLast last month (created
 * lazily for older saves; "last month" is then empty, so no new line opens until a month has been recorded).
 */
function ensureTrade(world, tables, inv) {
  const nI = world.dims.nStates * (world.dims.nGoods + listServices(tables).length);
  if (inv.buyAcc?.length === nI) return;
  inv.buyAcc = new Float64Array(nI); inv.makeAcc = new Float64Array(nI);
  inv.buyLast = new Float64Array(nI); inv.makeLast = new Float64Array(nI);
}

/**
 * noteTrade(ctx, inv): this week's buying and making of each state, into buyAcc / makeAcc. Goods: buy =
 * markets.buyLocal (orders of the state's own buyers, not traders shipping out), make = flows.made less the family
 * plots' output (subsistence, never on the market; owner rule 3). Services: buy = services.demand, make = supply.
 */
function noteTrade(ctx, inv) {
  const { world, tables } = ctx;
  const { nStates: nS, nGoods: nG } = world.dims, nK = listServices(tables).length, nI = nG + nK;
  ensureTrade(world, tables, inv);
  const m = world.markets, f = world.flows, sv = world.services;
  for (let s = 0; s < nS; s++) {
    for (let g = 0; g < nG; g++) {
      const i = s * nG + g;
      inv.buyAcc[s * nI + g] += m.buyLocal ? m.buyLocal[i] : m.demand[i];
      inv.makeAcc[s * nI + g] += f.made[i];
    }
    for (let k = 0; k < nK; k++) {
      inv.buyAcc[s * nI + nG + k] += sv?.demand?.[s * nK + k] ?? 0;
      inv.makeAcc[s * nI + nG + k] += sv?.supply?.[s * nK + k] ?? 0;
    }
  }
  for (const bd of world.buildings) {
    if (!bd.plot || !(bd.acct?.made > 0)) continue;
    const g = plotGood(tables);
    if (g >= 0) inv.makeAcc[bd.state * nI + g] = Math.max(0, inv.makeAcc[bd.state * nI + g] - bd.acct.made);
  }
}

/** recordProfits(ctx): stage 7.1. profitCell[state, type] += acct.profit of every open building; month end: roll rings. */
export function recordProfits(ctx) {
  const { world, tables } = ctx;
  const inv = world.invest;
  const { nStates: nS, nNations: nN, nGoods: nG } = world.dims;
  const nT = typeRows(tables).length;
  const nat = world.states.nation;
  for (const b of world.buildings) {
    if (b.closed) continue;
    const t = tables.buildings?.index?.get(b.type);
    const p = b.acct?.profit ?? 0;
    if (t !== undefined) inv.profitCell[b.state * nT + t] += p;
    inv.natProfit[nat[b.state]] += p;
  }
  // Market memory for investors: 12-month mean price, this month's fill, nation output + net imports.
  const m = world.markets, f = world.flows;
  for (let i = 0; i < nS * nG; i++) {
    inv.avgPrice[i] += (m.price[i] - inv.avgPrice[i]) * AVG_PRICE_WEEK;
    inv.fillAcc[i] += m.fill[i];
  }
  for (let s = 0; s < nS; s++) {
    const n = nat[s];
    for (let g = 0; g < nG; g++) {
      const i = s * nG + g;
      inv.supplyAcc[n * nG + g] += f.made[i] + (f.shippedIn ? f.shippedIn[i] - f.shippedOut[i] : 0);
    }
  }
  noteTrade(ctx, inv);
  inv.weeks += 1;
  if (!ctx.date?.monthEnd) return;
  inv.buyLast.set(inv.buyAcc); inv.makeLast.set(inv.makeAcc);
  inv.buyAcc.fill(0); inv.makeAcc.fill(0);

  // Month end: per-unit profit into the 36-month rings (capacity 0: repeat the last month, as the test model).
  const cap = new Float64Array(nS * nT);
  for (const b of world.buildings) {
    if (b.closed) continue;
    const t = tables.buildings?.index?.get(b.type);
    if (t !== undefined) cap[b.state * nT + t] += b.capacity;
  }
  const R = INVEST.RING;
  for (let c = 0; c < nS * nT; c++) {
    const o = c * R;
    const last = inv.profitRing[o + R - 1];
    inv.profitRing.copyWithin(o, o + 1, o + R);
    inv.profitRing[o + R - 1] = cap[c] > 0 ? inv.profitCell[c] / cap[c] : last;
    inv.profitCell[c] = 0;
  }
  const pr = world.banks?.profitRing;
  if (pr) {
    const PR = pr.length / nN;
    for (let n = 0; n < nN; n++) {
      pr.copyWithin(n * PR, n * PR + 1, (n + 1) * PR);
      pr[(n + 1) * PR - 1] = inv.natProfit[n];
    }
  }
  inv.natProfit.fill(0);
  const w = Math.max(1, inv.weeks);
  for (let i = 0; i < nS * nG; i++) {
    inv.fillLast[i] = inv.fillAcc[i] / w;
    inv.priceLast[i] = m.price[i];
    inv.fillAcc[i] = 0;
  }
  for (let i = 0; i < nN * nG; i++) {
    inv.supplyMonth[i] += (Math.max(0, inv.supplyAcc[i]) - inv.supplyMonth[i]) * SUPPLY_EMA;
    inv.supplyAcc[i] = 0;
  }
  inv.weeks = 0;
}

/**
 * outputNow(ctx) -> { cur: Float64Array(nS x (nG + nK)), bld: same }: weekly output at full run of current
 * capacity and of live sites, per state x item (goods, then services). Used for the pipeline share.
 */
function outputNow(ctx) {
  const { world, tables } = ctx;
  const { nStates: nS, nGoods: nG } = world.dims;
  const nI = nG + listServices(tables).length;
  const cur = new Float64Array(nS * nI), bld = new Float64Array(nS * nI);
  for (const b of world.buildings) {
    if (b.closed || !(b.capacity > 0)) continue;
    const r = recipeOf(tables, b), o = mainOut(r);
    if (o) cur[b.state * nI + itemKey(o.item, nG)] += b.capacity * outPerUnit(world, tables, b.state, r, o);
  }
  for (const site of world.sites) {
    if (!isLive(site)) continue;
    const r = recipeOfType(tables, site.type), o = mainOut(r);
    if (o) bld[site.state * nI + itemKey(o.item, nG)] += site.size * outPerUnit(world, tables, site.state, r, o);
  }
  return { cur, bld, nI };
}

/** isLocal(tables, item): freight and other services count their own state only (pipeline). */
function isLocal(tables, item) {
  if (item.kind === 'service') return true;
  const k = tables.goods.rows[item.idx].kind;
  return k === 'freight' || k === 'service';
}

/** cheapestRate(ctx, n) -> the cheapest bank's loan rate for n's owners (home, or foreign with T-43). */
function cheapestRate(ctx, n) {
  const { world, tables } = ctx;
  let best = banks.loanRate(banks.bankRateOf(world, n), confOf(world, n));
  const nN = world.dims.nNations;
  for (let m = 0; m < nN; m++) {
    if (m === n || !foreignOk(ctx, m, n)) continue;
    const r = banks.loanRate(banks.bankRateOf(world, m), confOf(world, m), true);
    if (r < best) best = r;
  }
  return best;
}

/** foreignOk(ctx, m, n): banks of m may lend to borrowers in n (T-43 at m, a banking law, no capital controls). */
function foreignOk(ctx, m, n) {
  const { world, tables } = ctx;
  if ((world.nations.banking?.[m] ?? banks.BANKING.CHARTERED) === banks.BANKING.NONE) return false;
  if (world.credit?.controls?.[m] || world.credit?.controls?.[n]) return false;
  if (!HOOKS.lendOpen(world, m, n)) return false;            // P5-politics relations / embargo (default open)
  return hasTech(world, tables, m, GATE.LEND_ABROAD);
}

/**
 * sitesNow(ctx, nT) -> { liveST: live sites per state x type, staffSP: full staff (su) the live sites of each state
 * will want, per state x profession } (owner rule 1: workers already promised to sites are not free for another).
 */
function sitesNow(ctx, nT) {
  const { world, tables } = ctx, nS = world.dims.nStates;
  const LP = labourParams(tables), nP = LP.nP;
  const liveST = new Float64Array(nS * nT), staffSP = new Float64Array(nS * Math.max(1, nP));
  for (const site of world.sites ?? []) {
    if (!isLive(site)) continue;
    const t = tables.buildings.index.get(site.type);
    if (t !== undefined) liveST[site.state * nT + t] += 1;
    if (!(nP > 0)) continue;
    for (const x of recipeOfType(tables, site.type).staff) {
      const p = profOf(LP, x.prof);
      if (p >= 0) staffSP[site.state * nP + p] += site.size * x.perCap;
    }
  }
  return { liveST, staffSP };
}

/**
 * staffRoom(ctx, s, r, staffSP) -> capacity units the free workers of state s could staff for recipe r (owner rule 1,
 * "where it can be staffed"): main line = the production staff line with the largest perCap, profession p;
 * free = jobless p + p on family plots (they take a wage job; s.8.4) + jobless of p's donor professions (P4 s.4.2)
 * - staff promised to live sites in s -> { prof: p, perCap, free: max(0, free) su }; prof -1 (no limit) with no staff
 * line or no labour model. Capacity it can staff = free ÷ perCap.
 */
function staffRoom(ctx, s, r, staffSP) {
  const { world, tables } = ctx;
  const none = { prof: -1, perCap: 0, free: Infinity };
  if (!r.staff.length || !world.households?.employed || !world.labour) return none;
  const LP = labourParams(tables), nP = LP.nP;
  let main = r.staff[0];
  for (const x of r.staff) if (x.perCap > main.perCap) main = x;
  const p = profOf(LP, main.prof);
  if (p < 0 || !(main.perCap > 0)) return none;
  const H = world.households;
  let free = joblessOf(world, LP, s, p) + (H.onPlot ? H.onPlot[s * nP + p] : 0);
  for (const q of LP.donors?.[p] ?? []) free += joblessOf(world, LP, s, q);
  free -= staffSP[s * nP + p];
  return { prof: p, perCap: main.perCap, free: Math.max(0, free) };
}

/**
 * candidates(ctx, n) -> [{ state, type, perUnit: { exp, cost, ret, signal, coming, hurdle }, scale, place }] sorted by
 * return - hurdle, best first, dense order on ties. Owner rule 1 (16 Dec 2026): exp is the TYPE's across nation n (the
 * capacity-weighted per-unit ring of its states) once n has PIPE_MIN_UNITS of it, else the new-line rule in the state;
 * place = { newLine (no capacity and no live site of the type in the state), imports (last month the state's own
 * buyers ordered more of the main output than the state made off the plots, owner rule 2), sells (planned run of
 * the type's buildings there >= SELLS_RUN), staff (staffRoom) } for plan's placement. Pure read of the world: expectedProfit (ringMeans, conf of n),
 * pipeline (pipelineShare on invest.pipeline and current capacity), shortage (shortageSignal on the scarcest
 * construction input: test model iron, full tables every build material), hurdle at the cheapest bank's rate.
 */
export function candidates(ctx, n) {
  const { world, tables } = ctx;
  const inv = world.invest;
  const { nStates: nS, nGoods: nG } = world.dims;
  const rows = typeRows(tables), nT = rows.length, R = INVEST.RING;
  const conf = confOf(world, n);
  const confK = INVEST.CONF_BASE + INVEST.CONF_K * clamp(conf, 0, 100) / 100;
  const rate = cheapestRate(ctx, n);
  const need = hurdle(rate, 'proprietors') + HOOKS.hurdleAdd(world, n);   // P5-politics laws (default 0)
  const { cur, bld, nI } = outputNow(ctx);
  // Whole-market totals per item (Phase 3: the continent is one market for traded goods).
  const curAll = new Float64Array(nI), bldAll = new Float64Array(nI);
  for (let s = 0; s < nS; s++) for (let k = 0; k < nI; k++) { curAll[k] += cur[s * nI + k]; bldAll[k] += bld[s * nI + k]; }
  const capST = new Float64Array(nS * nT), runST = new Float64Array(nS * nT);
  for (const b of world.buildings) {
    if (b.closed) continue;
    const t = tables.buildings?.index?.get(b.type);
    if (t === undefined) continue;
    capST[b.state * nT + t] += b.capacity;
    runST[b.state * nT + t] += b.capacity * (b.mothballed ? 0 : (b.runPlan ?? b.run ?? 1));
  }
  // Owner rule 1 (16 Dec 2026, reference): a type's expected return is the nation's. Per-unit monthly profit ring of
  // type t across n's states: Σ_s K_st x ring_st ÷ Σ_s K_st (K = open capacity now); used when Σ_s K_st >= PIPE_MIN_UNITS.
  const natRing = new Float64Array(nT * R), natCap = new Float64Array(nT);
  for (let s = 0; s < nS; s++) {
    if (world.states.nation[s] !== n) continue;
    for (let t = 0; t < nT; t++) {
      const K = capST[s * nT + t];
      if (!(K > 0)) continue;
      natCap[t] += K;
      const o = (s * nT + t) * R;
      for (let i = 0; i < R; i++) natRing[t * R + i] += K * inv.profitRing[o + i];
    }
  }
  for (let t = 0; t < nT; t++) if (natCap[t] > 0) for (let i = 0; i < R; i++) natRing[t * R + i] /= natCap[t];
  const { liveST, staffSP } = sitesNow(ctx, nT);
  const out = [];
  for (let s = 0; s < nS; s++) {
    if (world.states.nation[s] !== n) continue;
    const wage = crewWage(world, tables, s);
    const pop = world.households?.pop?.[s] ?? tables.states.rows[s].pop ?? 0;
    for (let t = 0; t < nT; t++) {
      const row = rows[t];
      if (!buildable(world, tables, n, s, row)) continue;
      const r = recipeOfType(tables, row.id), o = mainOut(r);
      if (!o) continue;
      if (row.id === rail.RAIL_TYPE && world.legs && rail.bulkPerLevel(tables) > 0) {   // P10 rail lines: one candidate per leg at s, valued by its gap
        railCandidates(ctx, s, row, r, confK, wage, need, out);
        continue;
      }
      const capNow = capST[s * nT + t];
      let exp, trend = 0;
      if (natCap[t] >= INVEST.PIPE_MIN_UNITS) {
        const { recent12, older24 } = ringMeans(natRing.subarray(t * R, (t + 1) * R));
        exp = expectedProfit(recent12, older24, conf);
        trend = recent12 - older24;
      } else {
        exp = INVEST.NEW_LINE * 52 * marginWeek(world, tables, s, r) * confK;
      }
      // Placement (rules 1 and 2): a new line needs the state to have bought more of the good than it made last
      // month; a present line needs its good to sell (planned run); either needs workers (staff room, su).
      const newLine = !(capNow > 0) && !(liveST[s * nT + t] > 0);
      const buys = (inv.buyLast?.[s * nI + itemKey(o.item, nG)] ?? 0), makes = (inv.makeLast?.[s * nI + itemKey(o.item, nG)] ?? 0);
      const imports = buys > makes;
      const sells = newLine || !(capNow > 0) || runST[s * nT + t] / capNow >= INVEST.SELLS_RUN;
      const staff = staffRoom(ctx, s, r, staffSP);
      // Pipeline (mild): expected price falls 1:1 with the share of supply being built.
      const q1 = outPerUnit(world, tables, s, r, o);
      let coming = 0;
      if (q1 > 0) {
        const k = itemKey(o.item, nG);
        coming = pipelineShare({
          ownBuilding: bld[s * nI + k] / q1, ownCapacity: cur[s * nI + k] / q1,
          mktBuilding: bldAll[k] / q1, mktCapacity: curAll[k] / q1, local: isLocal(tables, o.item),
        });
        exp -= coming * 52 * q1 * itemPrice(world, tables, s, o.item);
      }
      // Cost per unit: crews + materials at the 12-month mean price / max(0.2, fill), x 1.1; scarcest input signal.
      let cost = crewPerUnit(row) * wage, signal = 0;
      for (const mt of matPerUnit(tables, row)) {
        const i = s * nG + mt.g;
        cost += mt.q * inv.avgPrice[i] / Math.max(INVEST.FILL_FLOOR, inv.fillLast[i]);
        signal = Math.max(signal, shortageSignal(inv.fillLast[i], inv.priceLast[i], tables.goods.rows[mt.g].basePrice ?? 1));
      }
      cost *= INVEST.COST_MARKUP;
      if (!(cost > 0)) continue;
      const raw = exp / cost;
      const ret = shortageCut(raw, signal);
      const scale = Math.max(capNow, NEW_LINE_MIN, NEW_LINE_POP * pop);
      out.push({ state: s, type: row.id, perUnit: { exp, cost, ret, raw, signal, coming, trend, hurdle: need }, scale,
        place: { newLine, imports, buys, makes, sells, staff } });
    }
  }
  out.sort((a, b) => (b.perUnit.ret - b.perUnit.hurdle) - (a.perUnit.ret - a.perUnit.hurdle)); // stable: dense ties
  return out;
}

/**
 * railCandidates(ctx, s, row, r, confK, wage, need, out): P10 rail lines (specs/P10-rail-lines.md s.5). Per leg at s
 * where rail may run and traffic exceeds the lines and sites (gap > 0): fill of a new level f = min(1, gap / b1);
 * exp per capacity unit = 52 x f x margin x confK; same cost per unit as candidates(); scale = leg size x
 * max(1, gap / b1); maxSize = leg size x gap / b1 (track levels no traffic would fill are never built).
 */
function railCandidates(ctx, s, row, r, confK, wage, need, out) {
  const { world, tables } = ctx, inv = world.invest, nG = world.dims.nGoods;
  const b1 = rail.bulkPerLevel(tables);
  if (!(b1 > 0)) return;
  let cost = crewPerUnit(row) * wage, signal = 0;
  for (const mt of matPerUnit(tables, row)) {
    const i = s * nG + mt.g;
    cost += mt.q * inv.avgPrice[i] / Math.max(INVEST.FILL_FLOOR, inv.fillLast[i]);
    signal = Math.max(signal, shortageSignal(inv.fillLast[i], inv.priceLast[i], tables.goods.rows[mt.g].basePrice ?? 1));
  }
  cost *= INVEST.COST_MARKUP;
  if (!(cost > 0)) return;
  const margin = marginWeek(world, tables, s, r);
  for (const x of rail.legsAt(world, tables, s)) {
    if (!(x.gap > 0)) continue;
    const f = Math.min(1, x.gap / b1);
    const exp = 52 * f * margin * confK, raw = exp / cost;
    const ret = shortageCut(raw, signal);
    out.push({ state: s, type: row.id, leg: x.leg, end: x.end, maxSize: x.size * x.gap / b1,
      perUnit: { exp, cost, ret, raw, signal, coming: 0, trend: 0, hurdle: need }, scale: x.size * Math.max(1, x.gap / b1),
      // rail lines are placed by their traffic gap (P10-rail-lines), not by owner rules 1-2 (a leg is not a market)
      place: { newLine: false, imports: true, buys: 0, makes: 0, sells: true, staff: { prof: -1, perCap: 0, free: Infinity } } });
  }
}

/** findLender(ctx, n, loan, roomLeft) -> { bank, rate } or null: the cheapest bank with room for `loan` (n's money). */
function findLender(ctx, n, loan, roomLeft) {
  const { world } = ctx;
  const B = world.banks, nN = world.dims.nNations, wk = world.week;
  const open = (m) => (world.nations.banking?.[m] ?? banks.BANKING.CHARTERED) !== banks.BANKING.NONE
    && !((B?.freezeUntil?.[m] ?? -1) > wk);
  let best = null;
  for (let m = 0; m < nN; m++) {
    if (!open(m)) continue;
    const foreign = m !== n;
    if (foreign && !foreignOk(ctx, m, n)) continue;
    const amt = foreign ? loan * fxRate(world, n, m) : loan;
    if (!(roomLeft[m] >= amt)) continue;
    if (foreign) {
      const lim = world.credit?.foreignLimit?.[m] ?? 0.2;
      const abroad = B?.foreign?.[m] ?? 0, home = B?.loans?.[m] ?? 0;
      if (abroad + amt > lim * (home + abroad + amt)) continue;
    }
    const rate = banks.loanRate(banks.bankRateOf(world, m), confOf(world, m), foreign);
    if (!best || rate < best.rate) best = { bank: m, rate, amt };
  }
  return best;
}

function noteHold(ctx, n, c, why) {
  const inv = ctx.world.invest;
  const prev = inv.held[n];
  const key = c ? `${c.state}|${c.type}|${why}` : null;
  if ((prev?.key ?? null) === key) return;
  inv.held[n] = key ? { key, state: c.state, type: c.type, why } : null;
  if (!key) return;
  ctx.reason({
    kind: 'invest', actor: { type: 'owners', id: n }, act: 'hold',
    target: { type: 'building', id: c.type }, where: { state: c.state },
    because: [{ factor: why, value: 1 }, { factor: 'expected_return', value: c.perUnit.ret }, { factor: 'hurdle', value: c.perUnit.hurdle }],
  });
}

/**
 * placeHold(c) -> null when candidate c (from candidates) may be built under owner rules 1-2 of 16 Dec 2026, else the
 * hold code: 'below_hurdle' (the type's return in the nation is not above the hurdle), 'no_imports' (a new line where
 * the state's own buyers did not order more of the good than the state made last month), 'unsold' (the good of the
 * type's buildings in the state does not sell: planned run under SELLS_RUN). Shared by private investment (plan) and
 * the AI's state building projects (ai/works.js; owner decision (c) of 16 Dec 2026: the same rules).
 */
export function placeHold(c) {
  const u = c.perUnit, pl = c.place;
  if (!(u.ret > u.hurdle)) return 'below_hurdle';
  if (pl?.newLine && !pl.imports) return 'no_imports';
  if (pl && !pl.sells) return 'unsold';
  return null;
}

/**
 * staffCap(c, size, promised = 0) -> size capped by the workers free to staff it (owner rule 1, "where it can be
 * staffed"): min(size, (free - promised) ÷ perCap) on the candidate's main staff line; size unchanged with no limit.
 */
export function staffCap(c, size, promised = 0) {
  const st = c.place?.staff;
  if (!st || !(st.prof >= 0) || !(st.perCap > 0)) return size;
  return Math.min(size, Math.max(0, st.free - promised) / st.perCap);
}

/**
 * plan(ctx): stage 7.3, month end. For each nation's owners' pool (dense order): budget = 15% of owners' cash;
 * take candidates above the hurdle and placeable (owner rules 1-2: a new line only where the state imports the good,
 * a present line only where its good sells; size capped by the free workers less those promised this month);
 * size = projectSize, capped by the start limit (invest.owed vs 12 months of
 * output + imports); equity = owners' share (banks.OWNERS_SHARE / central.ownersShare) x cost; shrinkToCash;
 * loan from the cheapest bank with room (home, else foreign at +0.5 point with T-43 and the foreign limit);
 * no bank -> owners pay all if they can, else skip; startSite. Reasons 'build' / 'shrink' / 'hold'.
 */
export function plan(ctx) {
  const { world, tables } = ctx;
  const inv = world.invest;
  const { nStates: nS, nNations: nN, nGoods: nG } = world.dims;
  const rows = typeRows(tables);
  const roomLeft = new Float64Array(nN);
  for (let m = 0; m < nN; m++) roomLeft[m] = Math.max(0, world.banks?.room?.[m] ?? 0);
  for (let n = 0; n < nN; n++) {
    if (HOOKS.privateInvest(world, n) === 0) continue;       // P5-politics: no private starts (Planned economy)
    let budget = INVEST.POOL_MONTH * Math.max(0, world.nations.ownersCash[n]) * HOOKS.investMult(world, n);
    const live = new Int32Array(nS);
    for (const site of world.sites) {                         // owners' sites only (P5-budget: not TREASURY works)
      if (isLive(site) && site.owner === n && (site.ownerType ?? HOLDER.OWNERS) === HOLDER.OWNERS) live[site.state] += 1;
    }
    const matRoom = new Float64Array(nG);
    for (let g = 0; g < nG; g++) matRoom[g] = INVEST.START_LIMIT_MONTHS * inv.supplyMonth[n * nG + g] - inv.owed[n * nG + g];
    const share = ownersShare(world, tables, n);
    const conf = confOf(world, n);
    let blocked = null;
    const block = (c, why) => { if (!blocked) blocked = { c, why }; };
    const promised = new Map();                               // su promised this month per 'state|profession'
    for (const c of candidates(ctx, n)) {
      const u = c.perUnit, pl = c.place;
      // owner rules 1-2 (16 Dec 2026): return above the hurdle, then placement in the nation's states (placeHold)
      const why = placeHold(c);
      if (why === 'below_hurdle') {
        if (u.raw > u.hurdle) block(c, 'shortage');
        continue;
      }
      if (why) { block(c, why); continue; }
      if (live[c.state] >= INVEST.MAX_SITES) continue;
      let size = projectSize(c.scale, u.ret, u.hurdle);
      if (c.maxSize !== undefined) size = Math.min(size, c.maxSize);   // P10 rail lines: no more track than traffic
      if (size < INVEST.MIN_SIZE) continue;
      const sk = `${c.state}|${pl.staff.prof}`;
      if (pl.staff.prof >= 0) {
        size = staffCap(c, size, promised.get(sk) ?? 0);
        if (size < INVEST.MIN_SIZE) { block(c, 'no_staff'); continue; }
      }
      const mats = matPerUnit(tables, rows[tables.buildings.index.get(c.type)]);
      for (const mt of mats) size = Math.min(size, Math.max(0, matRoom[mt.g]) / mt.q);
      if (size < INVEST.MIN_SIZE) { block(c, 'start_limit'); continue; }
      const planned = size;
      let cost = size * u.cost, equity = share * cost;
      const shr = shrinkToCash(size, equity, budget);
      if (!(shr.size > 0)) { block(c, 'owners_cash'); continue; }
      if (shr.size !== size) { size = shr.size; cost = size * u.cost; equity = shr.equity; }
      let loan = cost - equity, lender = null;
      if (loan > EPS) {
        lender = findLender(ctx, n, loan, roomLeft);
        if (!lender) {
          if (cost <= budget) { equity = cost; loan = 0; } else { block(c, 'no_credit'); continue; }
        }
      } else loan = 0;
      budget -= equity;
      if (pl.staff.prof >= 0) promised.set(sk, (promised.get(sk) ?? 0) + size * pl.staff.perCap);
      for (const mt of mats) matRoom[mt.g] -= size * mt.q;
      if (lender) roomLeft[lender.bank] -= lender.amt;
      live[c.state] += 1;
      const i = startSite(ctx, {
        state: c.state, type: c.type, owner: n, size, cost, equity, loan,
        bank: lender ? lender.bank : -1, rate: lender ? lender.rate : 0, priority: false, leg: c.leg, end: c.end,
      });
      ctx.reason({
        kind: 'invest', actor: { type: 'owners', id: n }, act: 'build',
        target: { type: 'building', id: c.type }, where: { state: c.state }, amount: size,
        because: [
          { factor: 'expected_return', value: u.ret }, { factor: 'hurdle', value: u.hurdle },
          { factor: 'profit_trend', value: u.trend }, { factor: 'coming_share', value: u.coming },
          { factor: 'shortage_cut', value: INVEST.SHORT_CUT * u.signal }, { factor: 'conf', value: conf },
          ...(pl.staff.prof >= 0 ? [{ factor: 'free_workers', value: pl.staff.free }] : []), ...(pl.newLine ? [{ factor: 'imports', value: pl.buys - pl.makes }] : []),
        ],
        site: i,
      });
      if (size < planned) {
        ctx.reason({
          kind: 'invest', actor: { type: 'owners', id: n }, act: 'shrink',
          target: { type: 'building', id: c.type }, where: { state: c.state }, amount: size,
          because: [{ factor: 'owners_cash', value: equity }, { factor: 'owners_share', value: share }],
        });
      }
    }
    noteHold(ctx, n, blocked?.c ?? null, blocked?.why);
  }
}

/**
 * startSite(ctx, { state, type, owner, size, cost, equity, loan, bank, priority }) -> site index.
 * Pushes the site record; owners' equity paid OWNERS[owner] -> SITE now; the loan is a credit line drawn weekly
 * (banks.newLoan kind 'site', principal grows with draws); crewWeeks and materials from the buildings table
 * (test model: buildLabourWeeks, buildIron x size); weeks = buildWeeks(crewWeeks).
 */
export function startSite(ctx, spec) {
  const { world, tables } = ctx;
  const row = typeRows(tables)[tables.buildings.index.get(spec.type)];
  const i = world.sites.length;
  const mat = {}, got = {}, want = {}, gotWeek = {};
  for (const mt of matPerUnit(tables, row)) { mat[mt.id] = mt.q * spec.size; got[mt.id] = 0; want[mt.id] = 0; gotWeek[mt.id] = 0; }
  const cpu = crewPerUnit(row);
  const site = {
    id: i, type: spec.type, state: spec.state, nation: world.states.nation[spec.state], owner: spec.owner,
    size: spec.size, cost: spec.cost, crewWeeks: cpu * spec.size, workDone: 0,
    mat, got, want, gotWeek,
    weeks: buildWeeks(cpu), age: 0, stall: 0, stuck: 0, cash: 0,
    loanId: -1, credit: 0, priority: !!spec.priority, done: false, abandoned: false,
  };
  if (spec.leg !== undefined && spec.leg >= 0) { site.leg = spec.leg; site.end = spec.end ? 1 : 0; }   // P10 rail lines
  if (world.fiscal || spec.ownerType !== undefined) {        // P5-budget: who funds and owns it, and why
    site.ownerType = spec.ownerType ?? HOLDER.OWNERS;
    site.purpose = spec.purpose ?? 'private';
  }
  world.sites.push(site);
  if (spec.equity > 0) {
    if ((site.ownerType ?? HOLDER.OWNERS) === HOLDER.OWNERS) {
      pay(world, HOLDER.OWNERS, spec.owner, HOLDER.SITE, i, Math.min(spec.equity, Math.max(0, world.nations.ownersCash[spec.owner])));
    } else pay(world, site.ownerType, spec.owner, HOLDER.SITE, i, spec.equity);
  }
  if (spec.loan > 0 && spec.bank >= 0) {
    const rec = banks.newLoan(ctx, {
      bank: spec.bank, kind: 'site', bType: HOLDER.SITE, bId: i, principal: 0,
      rate: spec.rate ?? banks.loanRate(banks.bankRateOf(world, spec.bank), confOf(world, spec.bank), spec.bank !== site.nation),
    });
    if (rec) { site.loanId = rec.id; site.credit = spec.loan; }
  }
  setWant(ctx, site);
  return i;
}

/** setWant(ctx, site): materials follow work: cumulative target = mat x min(1, (workDone + this week's crews) / crewWeeks). */
function setWant(ctx, site) {
  const crewWk = site.crewWeeks > 0 ? site.crewWeeks / Math.max(1, site.weeks) : 0;
  const frac = site.crewWeeks > 0 ? Math.min(1, (site.workDone + crewWk) / site.crewWeeks) : Math.min(1, (site.age + 1) / Math.max(1, site.weeks));
  for (const id of Object.keys(site.mat)) site.want[id] = Math.max(0, site.mat[id] * frac - site.got[id]);
}

/**
 * postSiteBuys(ctx, book, s, g): clearing 2.iv(c). For every live site in state s wanting g: buyer HOLDER.SITE,
 * CLS.SITE, qty = want[g] capped by (cash + undrawn credit) / price, bid = price (x 1.2 priority).
 * The part of the order not covered by cash is drawn on the credit line first (no money, no purchase).
 */
export function postSiteBuys(ctx, book, s, g) {
  const { world, tables } = ctx;
  const sites = world.sites;
  if (!sites?.length) return;
  const id = tables.goods.rows[g].id;
  const price = world.markets.price[s * world.dims.nGoods + g];
  if (!(price > 0)) return;
  for (let i = 0; i < sites.length; i++) {
    const site = sites[i];
    if (site.state !== s || !isLive(site)) continue;
    const w = site.want[id];
    if (!(w > EPS)) continue;
    const qty = Math.min(w, Math.max(0, site.cash + site.credit) / price);
    if (!(qty > EPS)) continue;
    const short = qty * price - site.cash;
    if (short > 0) draw(ctx, i, short);
    const q = Math.min(qty, Math.max(0, site.cash) / price);
    book.addBuy({ type: HOLDER.SITE, id: i, qty: q, bid: price * (site.priority ? INVEST.PRIORITY_BID : 1), cls: CLS.SITE });
  }
}

/**
 * noteSiteBuy(ctx, i, g, units): the SITE branch of clearing.settleBook (contract s.2): units bought by site i are
 * used at the cell by settleBook (flows.used) and booked here to site.got / gotWeek. (Contract addition: the hook
 * settleBook calls; wiring it is part of integration.)
 */
export function noteSiteBuy(ctx, i, g, units) {
  const site = ctx.world.sites[i];
  const id = ctx.tables.goods.rows[g].id;
  if (!(id in site.got)) return;
  site.got[id] += units;
  site.gotWeek[id] += units;
}

/**
 * progress(ctx): stage 7.2. For each live site: owners top up overruns (cash > 10 x shortfall); loan draws for
 * the week's bill; crews paid SITE -> HOUSEHOLDS[the state's pool group] (crew-weeks this week x Hands wage); work share and
 * material share this week (got / want); progress = the smaller; stall when it cannot pay; stuck 52 weeks ->
 * firms.abandonSite; done (work and materials >= 99% and weeks elapsed) -> firms.openVintage; set want[] for next week.
 */
export function progress(ctx) {
  const { world, tables } = ctx;
  const sites = world.sites;
  const nG = world.dims.nGoods;
  for (let i = 0; i < sites.length; i++) {
    const site = sites[i];
    if (!isLive(site)) continue;
    const s = site.state, n = site.owner;
    site.age += 1;
    const wage = crewWage(world, tables, s);
    // Owners top up an overrun when their pool holds 10x the shortfall (test model progress()).
    let left = Math.max(0, site.crewWeeks - site.workDone) * wage;
    for (const id of Object.keys(site.mat)) {
      left += Math.max(0, site.mat[id] - site.got[id]) * world.markets.price[s * nG + tables.goods.index.get(id)];
    }
    const shortfall = left * TOPUP_MARGIN - site.cash - site.credit;
    const ownersSite = (site.ownerType ?? HOLDER.OWNERS) === HOLDER.OWNERS;   // P5-budget: treasury sites are funded at 6.3b
    if (ownersSite && shortfall > 0 && world.nations.ownersCash[n] > INVEST.TOPUP_COVER * shortfall) {
      pay(world, HOLDER.OWNERS, n, HOLDER.SITE, i, shortfall);
    }
    // Material share this week (got / want), work share (what cash + credit can pay of this week's crews).
    let mShare = 1;
    for (const id of Object.keys(site.want)) {
      const w = site.want[id];
      if (w > EPS) mShare = Math.min(mShare, site.gotWeek[id] / w);
    }
    const crewWk = site.crewWeeks > 0 ? Math.min(site.crewWeeks / Math.max(1, site.weeks), site.crewWeeks - site.workDone) : 0;
    const want = crewWk * Math.min(1, mShare) * wage;
    let wShare = 1;
    if (want > EPS) {
      if (site.cash < want) draw(ctx, i, want - site.cash);
      wShare = Math.min(1, Math.max(0, site.cash) / want);
    }
    const pShare = Math.min(1, mShare) * wShare;
    const work = crewWk * pShare * siteFill(world, tables, s);   // crews hired through the labour market (P4-labour s.4.5)
    if (work > 0) {
      const ha = labourParams(tables).ha, dn = ha >= 0 ? donors(world, s, ha) : [];
      if (dn.length) for (const [q, sh] of dn) payToGroup(world, HOLDER.SITE, i, s, q, work * wage * sh);
      else payToGroup(world, HOLDER.SITE, i, s, 0, work * wage);
      HOOKS.noteIncome(world, INCOME.LOWER, s, work * wage);   // crews: lower income band (P5-budget)
      site.workDone = Math.min(site.crewWeeks, site.workDone + work);
    }
    for (const id of Object.keys(site.gotWeek)) site.gotWeek[id] = 0;
    // Stall: cash + credit cannot pay the week's crews.
    const stalled = want > EPS && wShare < 1 - EPS;
    if (stalled !== (site.stall === 1)) {
      site.stall = stalled ? 1 : 0;
      ctx.reason({ kind: 'invest', actor: { type: 'owners', id: n }, act: stalled ? 'stall' : 'resume',
        target: { type: 'site', id: i }, amount: site.workDone / Math.max(EPS, site.crewWeeks) });
    }
    site.stuck = stalled ? site.stuck + 1 : 0;
    if (site.stuck >= INVEST.STUCK_WEEKS) {
      firms.abandonSite(ctx, i);
      site.abandoned = true;
      ctx.reason({ kind: 'invest', actor: { type: 'owners', id: n }, act: 'abandon', target: { type: 'site', id: i }, amount: site.cost });
      continue;
    }
    let matsDone = true;
    for (const id of Object.keys(site.mat)) if (site.got[id] < DONE_SHARE * site.mat[id]) matsDone = false;
    if (matsDone && site.workDone >= DONE_SHARE * site.crewWeeks && site.age >= site.weeks) {
      const b = firms.openVintage(ctx, i);
      site.done = true;
      ctx.reason({ kind: 'invest', actor: { type: 'owners', id: n }, act: 'finish', target: { type: 'site', id: i }, amount: site.size, building: b });
      continue;
    }
    setWant(ctx, site);
  }
}

/** updatePipeline(ctx): stage 7.4. invest.pipeline (state x good, output a week of live sites), invest.coming, invest.owed. */
export function updatePipeline(ctx) {
  const { world, tables } = ctx;
  const inv = world.invest;
  const { nStates: nS, nGoods: nG } = world.dims;
  const { cur, bld, nI } = outputNow(ctx);
  for (let s = 0; s < nS; s++) {
    for (let g = 0; g < nG; g++) {
      const c = cur[s * nI + g], b = bld[s * nI + g];
      inv.pipeline[s * nG + g] = b;
      inv.coming[s * nG + g] = b > 0 ? (c > 0 ? b / c : 1) : 0;
    }
  }
  inv.owed.fill(0);
  for (const site of world.sites) {
    if (!isLive(site)) continue;
    for (const id of Object.keys(site.mat)) {
      const g = tables.goods.index.get(id);
      inv.owed[site.owner * nG + g] += Math.max(0, site.mat[id] - site.got[id]);
    }
  }
}

/** compactSites(ctx): year end. Drops done sites with no cash and no loan; remaps credit.loans bId of SITE borrowers. */
export function compactSites(ctx) {
  const { world } = ctx;
  const sites = world.sites;
  const loans = world.credit?.loans ?? [];
  const hasLoan = new Uint8Array(sites.length);
  for (const l of loans) if (l.bType === HOLDER.SITE && l.bId >= 0 && l.bId < sites.length) hasLoan[l.bId] = 1;
  const map = new Int32Array(sites.length).fill(-1);
  const kept = [];
  for (let i = 0; i < sites.length; i++) {
    const site = sites[i];
    if (!isLive(site) && !hasLoan[i] && Math.abs(site.cash) <= EPS) continue;
    map[i] = kept.length;
    site.id = kept.length;
    kept.push(site);
  }
  if (kept.length === sites.length) return;
  for (const l of loans) if (l.bType === HOLDER.SITE) l.bId = map[l.bId];
  world.sites = kept;
  if (ctx.scratch) ctx.scratch.invLoans = null;
}
