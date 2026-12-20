// Households: needs, budgets and buying per group (state x profession), owners' draw, servants planning, plot meals
// (specs/P4-labour.md s.5-8; Reconcile R1, R4, R5). Replaces the Phase 1 stand-in core/households_stub.js (same
// exported names: setBudgets, postBuys, postServiceBuys, noteBuy, afterMarket, wageWeek; the stub file stays for its
// own unit tests only).
//
// HOLDER.HOUSEHOLDS id = group g = s x nP + p. Heads in thousands (R1). Quantities per head per week = basket x
// multipliers x RU x WF; costs C_k per group per week. Every payment is a money.pay between existing holders.
//
// Where it runs: stage 4 setBudgets (clearing step 1) -> postBuys / postServiceBuys / noteBuy
// inside clearing; stage 5 afterMarket (fills, level, realSpend, avail; month end: mix, owners' surplus) and,
// after popWeekly, planServants.

import { HOLDER } from './money.js';
import { HOOKS } from './hooks.js';
import { CLS } from './market/rationing.js';
import { listServices } from './state.js';
import {
  labourParams, WF, MIX_ADJ_BASE, MIX_ADJ_SCALED, MIX_ADJ_SCALE, DISSAVE, SPEND_REF_WEEKS, AVAIL_WEEKS, FEAR, ABOVE_TOP_SPEND,
  CO_RATE, CO_TIER_AT, DS_YEOMEN, BOARD_STAPLE, BOARD_LODGING, stapleGood, P10, expectedWl, DEP, basketAt, lamOfWl, wlOfLam, DEPENDENT_CONSUMPTION, PEASANT_MARKET_SHARE, BASKET_WL,
  aboveTopWeights, levelOfCost,
} from './labour/params.js';
import { taxExpectation, pressure } from './politics/loyalty.js';
import { workers, scratchOf, wageWeek } from './labour/market.js';
import { landOf, cottageOf, subsistOf } from './labour/plots.js';
import { landReformOf } from './labour/landReform.js';
import { literacy } from './people.js';
import { compileRecipes, recipeOf } from './production.js';
import { methodOpen, stepOpen } from './research/gates.js';

export { wageWeek };

// banks.PHASE values (not imported: core/finance/banks.js imports production, which imports this file)
const PHASE_PANIC = 3, PHASE_DEPRESSION = 4;
const yieldOf = (tables, s) => { const r = tables.states.rows[s]; return r.farmYield ?? r.fertility ?? 1; };

/** nProfOf(world) -> professions per state in the household arrays. */
export const nProfOf = (world) => world.households.cash.length / world.dims.nStates;
/** stateOfGroup(world, g) -> state index of household group g. */
export const stateOfGroup = (world, g) => Math.floor(g / nProfOf(world));

const capitalCache = new WeakMap();
/** capitalOf(tables) -> Int32Array(nNations): capital state index (nations row `capital`, else a states row with capital: true), -1 if none. */
export function capitalOf(tables) {
  let c = capitalCache.get(tables);
  if (c) return c;
  c = new Int32Array(tables.nations.rows.length).fill(-1);
  tables.nations.rows.forEach((r, n) => {
    if (typeof r.capital === 'string' && tables.states.index.has(r.capital)) c[n] = tables.states.index.get(r.capital);
  });
  tables.states.rows.forEach((r, s) => {
    const n = tables.nations.index.get(r.nation);
    if (r.capital === true && n !== undefined && c[n] < 0) c[n] = s;
  });
  capitalCache.set(tables, c);
  return c;
}

/** Per-tables lookups: service indices and each good's uses in basket spending order. */
const lookCache = new WeakMap();
function lookups(tables, LP) {
  let L = lookCache.get(tables);
  if (L) return L;
  const svc = listServices(tables), nG = tables.goods.rows.length, nK = svc.length;
  const uses = Array.from({ length: nG }, () => []);
  for (const [i, n] of LP.needs.list.entries()) {
    for (const it of n.items) {
      if (it.kind !== 'good') continue;
      uses[it.idx].push({ need: i, slot: it.slot });
    }
  }
  L = { nK, kDom: svc.findIndex((x) => x.id === 'service'),
    uses, staple: stapleGood(tables, LP) };
  lookCache.set(tables, L);
  return L;
}

/** plotOf(world) -> Int32Array(nS): building index of each state's plot (-1 if none). */
export function plotOf(world) {
  const out = new Int32Array(world.dims.nStates).fill(-1);
  world.buildings.forEach((bd, b) => { if (bd.plot && out[bd.state] < 0) out[bd.state] = b; });
  return out;
}

/**
 * plotMade(world, tables, bd) -> plot output this week: y x min(P, P0) (a fixed output per peasant job), y = plotYield x
 * fertility x mods.output[s,staple], P = the plot's workers (capacity), P0 = the state's plot land (setBudgets' expected
 * made and postSells' realised made are the same number).
 */
export function plotMade(world, tables, bd) {
  const LP = labourParams(tables), g = stapleGood(tables, LP);
  if (g < 0 || !(bd.capacity > 0) || !(bd.run > 0)) return 0;
  const s = bd.state, f = world.states.fertility ? world.states.fertility[s] : yieldOf(tables, s);
  return world.labour.plotYield[s] * Math.min(bd.capacity, landOf(world, tables, s)) * bd.run * f * world.mods.output[s * world.dims.nGoods + g];
}

/**
 * makeable(world, tables) -> Uint8Array nGoods: 1 when some nation has a method open that makes the good, or a
 * building somewhere already makes it (found once a week). Nobody wants a good that no country can make (Raymond,
 * 18 Dec 2026, the Victoria 3 rule): households leave it out of the need's mix, whether or not old stock lies about
 * or an overseas region offers it; a need with no wanted good costs and orders nothing.
 */
const makeCache = new WeakMap();
export function makeable(world, tables) {
  const c = makeCache.get(world);
  if (c && c.week === world.week && c.tables === tables) return c.out;
  const nG = world.dims.nGoods, nN = world.dims.nNations ?? world.nations?.count ?? 0, out = new Uint8Array(nG);
  for (const r of compileRecipes(tables).list) {
    let open = null;
    for (const o of r.outputs) {
      if (o.item.kind !== 'good' || out[o.item.idx]) continue;
      if (open === null) { open = false; for (let n = 0; n < nN && !open; n++) open = methodOpen(world, tables, n, r.id); }
      if (open) out[o.item.idx] = 1;
    }
  }
  // A secondary output can attract its first orders before a mill switches to it.
  for (const step of tables.methodsteps?.rows ?? []) {
    for (const o of step.delta?.outputs ?? []) {
      const g = tables.goods.index.get(o.good);
      if (g == null || out[g] || !(o.qty > 0)) continue;
      const techniques = tables.methods.rows.filter(m=>m.building===step.building);
      for (let n=0;n<nN;n++) if (stepOpen(world,tables,n,step) && techniques.some(m=>methodOpen(world,tables,n,m.id))) {
        out[g] = 1;
        break;
      }
    }
  }
  // start mills run methods whose technology no nation is recorded as knowing: a good being made is makeable
  for (const b of world.buildings ?? []) {
    if (!(b.capacity > 0)) continue;
    for (const o of recipeOf(tables, b).outputs) if (o.item.kind === 'good') out[o.item.idx] = 1;
  }
  makeCache.set(world, { week: world.week, tables, out });
  return out;
}

/**
 * statePrices(world, tables, LP, s) -> { share (nSlots: mix renormalised over the goods some nation can make; the
 * need's default, its first good, when the mix of those is 0), Pn (per need unit
 * price), Pb (same shares at base prices), Psv (servant-week incl. board) } (s.5.2).
 */
export function statePrices(world, tables, LP, s) {
  const N = LP.needs, H = world.households, nG = world.dims.nGoods, X = lookups(tables, LP), nK = X.nK;
  const svc = world.markets.base ? null : listServices(tables);
  const share = new Float64Array(N.nSlots), Pn = new Float64Array(N.nN), Pb = new Float64Array(N.nN), can = makeable(world, tables);
  // households plan on expected prices (18 Dec 2026: every decision reads pe)
  const mpe = world.markets.pe ?? world.markets.price, spe = world.services.pe ?? world.services.price;
  const price = (it) => (it.kind === 'good' ? mpe[s * nG + it.idx] : spe[s * nK + it.idx]);
  // P8-start s.8.4: bases are local (markets.base, services.base = table base ÷ par0); old worlds read the tables
  const mb = world.markets.base;
  const base = (it) => (it.kind === 'good' ? (mb ? mb[s * nG + it.idx] : (tables.goods.rows[it.idx].basePrice ?? 1))
    : (mb ? world.services.base[s * nK + it.idx] : (svc[it.idx].basePrice ?? world.services.base[s * nK + it.idx])));
  N.list.forEach((n, i) => {
    let tot = 0;
    n.items.forEach((it, j) => {
      const ok = it.kind !== 'good' || can[it.idx] === 1;
      if (ok) tot += H.mix[s * N.nSlots + it.slot];
    });
    n.items.forEach((it, j) => {
      const ok = it.kind !== 'good' || can[it.idx] === 1;
      share[it.slot] = !ok ? 0 : tot > 0 ? H.mix[s * N.nSlots + it.slot] / tot : (j === 0 ? 1 : 0);
      // Shares allocate base value. More expensive substitutes fulfil more per unit.
      if (N.packages) share[it.slot] *= base(n.items[0]) / base(it);
      Pn[i] += share[it.slot] * price(it);
      Pb[i] += share[it.slot] * base(it);
    });
  });
  const sv = LP.sv;
  const Psv = (sv >= 0 ? world.labour.wage[s * LP.nP + sv] : 0)
    + LP.HPS * WF * (BOARD_STAPLE * LP.RU_GOOD * (N.staple >= 0 ? Pn[N.staple] : 0)
      + BOARD_LODGING * LP.RU_LODGING * (N.lodging >= 0 ? Pn[N.lodging] : 0));
  return { share, Pn, Pb, Psv };
}

/**
 * groupQ(world, LP, s, p, eSv) -> { q: F64 nN x 4 per head per week, ds: F64 4 servant su per head } (s.5.1):
 * Bq x M x (k <= 1 ? Gt : 1) x RU x WF x dc (dependents at half). Servants' staple / lodging / heat x (1 - eSv); Lodging with pop on
 * pop.city[s,p] / heads (R4); Cottagers' household gate 0.5 for yeomen; yeomen Domestic service 0.05 / 0.05.
 */
export function groupQ(world, LP, s, p, eSv) {
  const N = LP.needs, nN = N.nN, H = world.households, g = s * LP.nP + p;
  const q = new Float64Array(nN * 4), ds = new Float64Array(4);
  const yeoman = p === LP.co && H.tier[s] === 2;
  const city = world.pop?.on ? world.pop.city : null;
  // Victoria 3: dependents consume DEPENDENT_CONSUMPTION_RATIO of a working adult's needs (common/defines/00_defines.txt;
  // a pop's needs are "multiplied ... from the amount of workforce and dependents"): the whole package per head x dc
  const heads = H.heads[g], dc = consumptionRatio(heads, heads > 0 ? workers(world, LP, s, p) : 0);
  if (N.packages) {
    for (let j=0;j<q.length;j++) q[j] = N.Bq[j] * dc;
    return {q, ds, dc, market:p === LP.co ? PEASANT_MARKET_SHARE : 1};
  }
  for (let i = 0; i < nN; i++) {
    const n = N.list[i];
    let m = N.mult[p * nN + i];
    if (p === LP.sv && (i === N.staple || n.lodging || n.id === 'heat_and_light')) m *= 1 - eSv;
    if (n.lodging && city && city.length === H.heads.length) m = H.heads[g] > 0 ? city[g] / H.heads[g] : 0;
    let gate = N.gate[p * nN + i];
    if (p === LP.co && i === N.household) gate = yeoman ? 0.5 : 0;
    const ru = n.lodging ? LP.RU_LODGING : LP.RU_GOOD;
    for (let k = 0; k < 4; k++) q[i * 4 + k] = N.Bq[i * 4 + k] * m * (k <= 1 ? gate : 1) * ru * WF * dc;
  }
  for (let k = 0; k < 4; k++) ds[k] = N.DS[p * 4 + k] * dc;
  if (yeoman) { ds[2] = DS_YEOMEN[0]; ds[3] = DS_YEOMEN[1]; }
  return { q, ds };
}

function consumptionRatio(heads, workers) {
  const Wf = Math.min(heads, workers);
  return heads > 0 ? (Wf + DEPENDENT_CONSUMPTION * (heads - Wf)) / heads : 1;
}

const priceCurves = new WeakMap();

/** costs(LP, Q, Pn, Psv, heads) -> F64 4: C_k = heads x (Σ_n q_k x P_n + DS_k / HPS x Psv). */
export function costs(LP, Q, Pn, Psv, heads, C = new Float64Array(4)) {
  const {nN,packages} = LP.needs;
  if (packages) {
    let unit = priceCurves.get(Pn);
    if (!unit) {
      unit = new Float64Array(100);
      for (let l=1;l<=99;l++) for (let i=0;i<nN;i++) unit[l] += packages[l*nN+i] * Pn[i];
      priceCurves.set(Pn,unit);
    }
    C.curve ??= new Float64Array(100);
    for (let l=1;l<=99;l++) C.curve[l] = unit[l] * heads * Q.dc;
    for (let k=0;k<4;k++) C[k] = C.curve[BASKET_WL[k]];
    return C;
  }
  for (let k = 0; k < 4; k++) {
    let c = Q.ds[k] / LP.HPS * Psv;
    for (let i = 0; i < nN; i++) c += Q.q[i * 4 + k] * Pn[i];
    C[k] = heads * c;
  }
  return C;
}

/** levelOf(X, C) -> lambda 0..4 (s.5.3). */
export function levelOf(X, C) {
  if (!(C[0] > 0)) return X > 0 ? 4 : 0;
  if (X < C[0]) return Math.max(0, X) / C[0];
  for (let k = 0; k < 3; k++) if (X < C[k + 1]) return k + 1 + (C[k + 1] > C[k] ? (X - C[k]) / (C[k + 1] - C[k]) : 1);
  return 4;
}

/**
 * plan(LP, Q, Pn, C, heads, X, f) -> { lam, Qh (F64 nN per head per week), ds (servant su per head), spend } (s.5.3):
 * X < C0 needs in table order at Subsistence until money ends; between levels every need and DS interpolated;
 * X >= C3: Prosperous plus f x (X - C3) on fine goods (f 0.5; Proprietors and Gentry 1).
 */
export function plan(LP, Q, Pn, C, heads, X, f, wealth, quantities) {
  const N = LP.needs, nN = N.nN, Qh = quantities ? quantities.fill(0) : new Float64Array(nN);
  if (!(heads > 0) || !(X > 0)) return { lam: 0, Qh, ds: 0, spend: 0 };
  if (N.packages) {
    const l = wealth ?? Math.max(1,topLevel(C,X));
    const target = C.curve[l] * Q.market;
    const fraction = target > 0 ? Math.min(1,X / target) : 0;
    for (let i=0;i<nN;i++) Qh[i] = N.packages[l*nN+i] * Q.dc * Q.market * fraction;
    return {lam:lamOfWl(l),Qh,ds:0,spend:target * fraction};
  }
  if (C[0] > 0 && X < C[0]) {
    let left = X;
    for (let i = 0; i < nN && left > 0; i++) {
      const cost = heads * Q.q[i * 4] * Pn[i];
      if (cost <= left) { Qh[i] = Q.q[i * 4]; left -= cost; } else { Qh[i] = Q.q[i * 4] * left / cost; left = 0; }
    }
    return { lam: X / C[0], Qh, ds: 0, spend: X };
  }
  for (let k = 0; k < 3; k++) {
    if (X < C[k + 1]) {
      const phi = C[k + 1] > C[k] ? (X - C[k]) / (C[k + 1] - C[k]) : 1;
      for (let i = 0; i < nN; i++) Qh[i] = Q.q[i * 4 + k] + phi * (Q.q[i * 4 + k + 1] - Q.q[i * 4 + k]);
      return { lam: k + 1 + phi, Qh, ds: Q.ds[k] + phi * (Q.ds[k + 1] - Q.ds[k]), spend: X };
    }
  }
  for (let i = 0; i < nN; i++) Qh[i] = Q.q[i * 4 + 3];
  let spend = C[3];
  // above the last table basket (V3 wealth 25) the extra splits over needs as Victoria 3's buy packages grow at the
  // wealth X affords (aboveTopWeights), among the needs with goods on sale; none: the fine goods take it all
  const E = X - C[3], fine = N.fine;
  if (E > 0) {
    const w = aboveTopWeights(N, levelOfCost(C, X));
    let tot = 0;
    for (let i = 0; i < nN; i++) if (Pn[i] > 0 && w[i] > 0) tot += w[i];
    if (tot > 0) {
      for (let i = 0; i < nN; i++) if (Pn[i] > 0 && w[i] > 0) Qh[i] += f * E * (w[i] / tot) / (heads * Pn[i]);
      spend += f * E;
    } else if (fine >= 0 && Pn[fine] > 0) { Qh[fine] += f * E / (heads * Pn[fine]); spend += f * E; }
  }
  return { lam: 4, Qh, ds: Q.ds[3], spend };
}

/** Weekly working data of the clearing stage (ctx.scratch.hh). */
function hh(ctx) {
  const { world, tables } = ctx;
  const G = world.households.cash.length, nG = world.dims.nGoods;
  if (ctx.scratch.hh && ctx.scratch.hh.spent.length === G) return ctx.scratch.hh;
  const LP = labourParams(tables), nK = lookups(tables, LP).nK;
  ctx.scratch.hh = {
    qSlot: new Float64Array(G * LP.needs.nSlots),
    qG: new Float64Array(G * nG), qK: new Float64Array(G * nK), got: new Float64Array(G * nG),
    spent: new Float64Array(G), C: new Float64Array(G * 4), stapleQ: new Float64Array(G),
    curves: new Array(G), homeValue: new Float64Array(G), eatG: new Float64Array(G), stapleGot: new Float64Array(G), stapleNeed: new Float64Array(G), ds: new Float64Array(G),
    plotPrice: new Float64Array(world.dims.nStates), dues: new Float64Array(world.dims.nStates), services: false,
  };
  return ctx.scratch.hh;
}

/** basketAt(C, L): the cost of wealth level L in Victoria 3 points (labour/params.js). */
export { basketAt };

/** topLevel(C, x) -> max { L in 0..WL_MAX : C(L) <= x } (0 if none). */
function topLevel(C, x) {
  for (let L = P10.WL_MAX; L > 0; L--) if (basketAt(C, L) <= x) return L;
  return 0;
}
const rnd = (x) => Math.floor(x + 0.5);

/** levelPin(world, id) -> active p10pin group record { target, deep } for group id 'state:prof' this week, or null. */
function levelPin(world, id) {
  const pins = world.labour.pins;
  if (!pins) return null;
  for (const p of pins) {
    if (p.group !== id) continue;
    const from = p.from ?? 0;
    if (world.week >= from && (p.weeks == null || world.week < from + p.weeks)) return p;
  }
  return null;
}

/**
 * levelStep(wl, incE, C, pin) -> new wl (P10 s.7.3): climb when incE >= CLIMB x C(wl + 1) by max(1, rnd(UP_K x (Lup -
 * wl))), Lup = max { L : C(L) <= incE / CLIMB }; fall when incE < HOLD x C(wl) by max(1, rnd(k x (wl - Ldn))), Ldn = max
 * { L : C(L) <= incE / HOLD }, k = DEEP_K when incE < DEEP x C(wl) else DOWN_K. A pin replaces Lup / Ldn by its target
 * (and deep by its flag): the direction is then target vs wl.
 */
export function levelStep(wl, incE, C, pin = null) {
  if (pin) {
    const t = Math.max(P10.WL_MIN, Math.min(P10.WL_MAX, pin.target));
    if (t > wl) return Math.min(P10.WL_MAX, wl + Math.max(1, rnd(P10.UP_K * (t - wl))));
    if (t < wl) return Math.max(P10.WL_MIN, wl - Math.max(1, rnd((pin.deep ? P10.DEEP_K : P10.DOWN_K) * (wl - t))));
    return wl;
  }
  if (wl < P10.WL_MAX && incE >= P10.CLIMB * basketAt(C, wl + 1)) {
    const up = topLevel(C, incE / P10.CLIMB);
    return Math.min(P10.WL_MAX, wl + Math.max(1, rnd(P10.UP_K * (up - wl))));
  }
  if (wl > P10.WL_MIN && incE < P10.HOLD * basketAt(C, wl)) {
    const dn = topLevel(C, incE / P10.HOLD), deep = incE < P10.DEEP * basketAt(C, wl);
    return Math.max(P10.WL_MIN, wl - Math.max(1, rnd((deep ? P10.DEEP_K : P10.DOWN_K) * (wl - dn))));
  }
  return wl;
}

/**
 * plotShares(world, tables, LP, s, coOwn) -> F64 nP: each group's share of the state's plot (P10 s.8.3): onPlot_q ÷ P,
 * Cottagers max(0, W_co - coOwn) ÷ P (Σ = 1 when P > 0).
 */
export function plotShares(world, tables, LP, s, coOwn = world.labour.coOwnS?.[s] ?? 0) {
  const nP = LP.nP, H = world.households, out = new Float64Array(nP);
  const wco = LP.co >= 0 ? Math.max(0, workers(world, LP, s, LP.co) - coOwn - (world.labour.crewPeas?.[s] ?? 0)) : 0;   // peasants on a site give up the share (s.6)
  let P = wco;
  for (let p = 0; p < nP; p++) if (H.onPlot && p !== LP.co) P += H.onPlot[s * nP + p];
  if (!(P > 0)) return out;
  for (let p = 0; p < nP; p++) out[p] = p === LP.co ? wco / P : (H.onPlot ? H.onPlot[s * nP + p] / P : 0);
  return out;
}

/**
 * setBudgets(ctx): clearing step 1 (P4 s.5.3 and s.6; P10 s.7, s.8.3). Per state: prices, CPI (R5), Psv, the plot's
 * expected made, V_plot, plot shares per group, plotWage (per su; read next week by hiring and quits), the
 * Cottagers' wage. Per group with heads: I (+ plot share V_g), tier (Cottagers), S, incE (EMA of I - S), wealth
 * level step, X = min(C(wl) (+ f x the excess at wl 40), cash + servant wages paid), plan,
 * orders, budget, spendPlan, rho = wl ÷ (WAGE_TARGET x expected level, owner Q6), wlE (an EMPLOYED worker's expected
 * level: strata and literacy with no plot share, owner answer to labour N1 (b), 16 Dec 2026), payC / payS / payB
 * (a worker family's baskets and saving rule per worker, read by the buildings' ρ, M1), basicCost[s] (Basic basket per
 * worker, the Wage boards floor, L5); 'needs' reason when floor(lamOfWl(wl))
 * (the table basket) changes. opts.start: the start planning pass (P4 s.9 income-based X; sets wl = V3 wealth level of λ0, incE = I - S; no
 * orders, no reasons).
 */
export function setBudgets(ctx, opts = {}) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), nP = LP.nP, H = world.households, Lb = world.labour, N = LP.needs;
  const nS = world.dims.nStates, nG = world.dims.nGoods, X = lookups(tables, LP), nK = X.nK;
  ctx.scratch.hh = null;
  const sc = hh(ctx), lab = scratchOf(ctx);
  // Package orders consume their quantities immediately. Only the price
  // curves survive to afterMarket, with one disjoint row per group.
  const quantities = new Float64Array(N.nN);
  const curves = N.packages ? new Float64Array(H.cash.length * 100) : null;
  const costRow = new Float64Array(4);
  // Weekly spending per group and state spending on goods by need, filled by noteBuy.
  if (N.packages) H.payPackages ??= new Float64Array(H.cash.length * 100);
  if (!opts.start) (H.needSpend ??= new Float64Array(nS * N.nN)).fill(0);
  (H.buyG ??= new Float64Array(H.cash.length * nG)).fill(0);
  (H.buyK ??= new Float64Array(H.cash.length * nK)).fill(0);
  const plots = plotOf(world);
  const gStaple = X.staple;
  for (let s = 0; s < nS; s++) {
    const o = s * nP, n = world.states.nation[s];
    const pr = statePrices(world, tables, LP, s);
    let c1 = 0, b1 = 0;
    N.list.forEach((nd, i) => { const ru = N.packages ? 1 : nd.lodging ? LP.RU_LODGING : LP.RU_GOOD; c1 += N.Bq[i * 4 + 1] * ru * pr.Pn[i]; b1 += N.Bq[i * 4 + 1] * ru * pr.Pb[i]; });
    H.cpi[s] = b1 > 0 ? c1 / b1 : 1;
    const fear = world.fin && (world.banks?.phase?.[n] === PHASE_PANIC || world.banks?.phase?.[n] === PHASE_DEPRESSION) ? FEAR : 1;
    const eSv = LP.sv >= 0 ? (() => { const W = workers(world, LP, s, LP.sv); return W > 0 ? Math.min(1, H.employed[o + LP.sv] / W) : 0; })() : 0;
    // plot (P10 s.8.3): Victoria 3's subsistence buildings with our stockpiles (Raymond 18 Dec 2026): the plot sells all it
    // makes (production.plotSell), the families buy every need on the market; their income is the sales plus subsistence income
    let made = 0, Wco = 0, P = 0;
    const pStaple = gStaple >= 0 ? (world.markets.pe ?? world.markets.price)[s * nG + gStaple] : 0;
    // Only the opening estimate splits unsold output. Later weeks already
    // have each group's realized plot income in incomeAcc.
    const share = opts.start ? plotShares(world, tables, LP, s, lab.coOwn[s]) : null;
    if (LP.co >= 0) {
      Wco = workers(world, LP, s, LP.co);
      const pb = plots[s] >= 0 ? world.buildings[plots[s]] : null;
      if (pb) { if (opts.start) made = plotMade(world, tables, pb); P = pb.capacity; }
    }
    sc.plotPrice[s] = pStaple;
    // DEPEASANTING s.5: dues are a share of the plot's grain sales, paid to the Gentry (production.settlePlot); the families
    // share the rest. The staple price a peasant values an empty plot at is a 13-week average (s.2)
    const dues = LP.co >= 0 ? landReformOf(world, tables, s).dues : 0;
    if (Lb.pAvg) Lb.pAvg[s] += (pStaple - Lb.pAvg[s]) / DEP.PRICE_WEEKS;
    sc.dues[s] = dues;
    made *= 1 - dues;                                               // the families' part (start pass estimate below)
    const taxTier = pressure(world, world.states.nation[s]);
    const si = LP.co >= 0 ? subsistOf(world, tables, s) : 0;       // subsistence income per plot worker (paid in settlePlot)
    const cot = LP.co >= 0 ? cottageOf(world, tables, s, plots[s]) : null;
    let basicC = 0, basicW = 0;                                     // Wage boards floor (L5): Basic basket per worker
    for (let p = 0; p < nP; p++) {
      const g = o + p, heads = H.heads[g];
      // the start pass has no sales yet: a plot group's income is estimated as the plot sales its own staple needs (the
      // Subsistence basket's staple, at most its share of the families' grain) plus its share of homespun and subsistence income
      let est = 0;
      if (opts.start && share[p] > 0 && heads > 0) {
        const madeG = share[p] * made;
        if (madeG > 0 && N.staple >= 0) {
          const Q0 = groupQ(world, LP, s, p, eSv), C0 = costs(LP, Q0, pr.Pn, pr.Psv, heads);
          est += Math.min(madeG, heads * plan(LP, Q0, pr.Pn, C0, heads, C0[0], LP.OWNER[p] ? 1 : ABOVE_TOP_SPEND).Qh[N.staple]) * pStaple;
        }
        est += share[p] * P * (si * (N.packages && p===LP.co ? PEASANT_MARKET_SHARE : 1) + (cot ? cot.cash : 0));
      }
      // P10 s.7.2: I = incomeAcc (wages, plot sales and subsistence income; Proprietors / Gentry: their dividend income,
      // the Victoria 3 split of 19 Dec 2026, finance/dividends.js)
      const I = H.incomeAcc[g] + est;
      H.incomeLast[g] = I; H.incomeAcc[g] = 0;
      if (p === LP.co) Lb.wage[o + LP.co] = Wco > 0 ? I / Wco : 0;   // the Cottagers' income per worker
      if (!(heads > 0)) { H.budget[g] = 0; H.spendPlan[g] = 0; if (H.payC) H.payC.fill(0, g * 4, g * 4 + 4); continue; }
      if (p === LP.co) {                                            // tier from this week's income (P4 s.6.1)
        const wf = LP.ha >= 0 ? Lb.wage[o + LP.ha] : 0;
        const r = Wco > 0 && wf > 0 ? (I / Wco) / wf : 0;
        const tier = r < CO_TIER_AT[0] ? 0 : r < CO_TIER_AT[1] ? 1 : 2;
        if (tier !== H.tier[s] && !opts.start) {
          ctx.reason({ kind: 'cottagers', actor: { type: 'group', id: `${tables.states.rows[s].id}:cottagers` }, act: 'tier', amount: r,
            because: [{ factor: 'tier_from', value: H.tier[s] }, { factor: 'tier_to', value: tier }] });
        }
        H.tier[s] = tier;
      }
      const Wg = workers(world, LP, s, p);
      const Q = N.packages
        ? { dc: consumptionRatio(heads, Wg), market: p === LP.co ? PEASANT_MARKET_SHARE : 1 }
        : groupQ(world, LP, s, p, eSv);
      if (curves) costRow.curve = curves.subarray(g * 100, g * 100 + 100);
      const C = costs(LP, Q, pr.Pn, pr.Psv, heads, costRow);
      sc.C.set(C, g * 4);
      if (curves) sc.curves[g] = { curve: C.curve };
      // Raymond 17 Dec 2026: the ration the fed share is measured against is the Subsistence basket's staple, whatever the
      // group can afford (a poor group that orders less must read hungry: "a poor group in a dear state can starve")
      if (!N.packages) sc.stapleNeed[g] = N.staple >= 0 ? heads * Q.q[N.staple * 4] : 0;
      const rate = p === LP.co ? CO_RATE[H.tier[s]] : LP.RATE[p];
      const bl = (LP.BLINE[p] === 1 ? C[0] : LP.BLINE[p] === 2 ? C[1] : 0) * (Q.market ?? 1);
      const S = rate * fear * Math.max(0, I - bl);
      // owner answer M1 (16 Dec 2026): what one worker family of the group affords on a wage, read next week by the
      // buildings' ρ (labour.payLevel): the four table baskets per worker (C ÷ workers) and the saving rule per worker
      if (H.payC) {
        for (let k = 0; k < 4; k++) H.payC[g * 4 + k] = Wg > 0 ? C[k] / Wg : 0;
        if (C.curve && Wg > 0) for (let l=1;l<=99;l++) H.payPackages[g*100+l] = C.curve[l]/Wg;
        H.payS[g] = rate * fear; H.payB[g] = Wg > 0 ? bl / Wg : 0;
      }
      if (LP.WP[p] && Wg > 0) { basicC += C[1]; basicW += Wg; }
      const cashAv = Math.max(0, H.cash[g]) + lab.svcPaid[g];       // servant wages paid this week are part of X
      const f = LP.OWNER[p] ? 1 : ABOVE_TOP_SPEND;
      // a group spends down cash above `weeks` of its income at `rate` a week (PROVISIONAL, economy closure): stage A's
      // stand-in for "savings go to the banking sector" (labour.md s.9), kept in the game too (owner answer to
      // REVIEW-MONEY-FLOW Q4 (a), 16 Dec 2026: one bounded rule, no week-0 demand drop); world.warm.dissave overrides
      const dv = world.warm?.dissave ?? DISSAVE;
      const dis = dv ? dv.rate * Math.max(0, H.cash[g] - dv.weeks * Math.max(0, I)) : 0;
      // Compare the cash budget to the market part of the package. The rest
      // is produced at home and cannot also pay for goods or land tax.
      const Y = (I - S + dis) / (Q.market ?? 1);
      const id = `${tables.states.rows[s].id}:${LP.ids[p]}`;
      let want;
      if (opts.start) {
        // P4 s.9 start pass: the income-based spending of the old rule gives the start level λ0
        const W = LP.WP[p] ? workers(world, LP, s, p) : 0;
        const u = LP.WP[p] && W > 0 ? Math.max(0, Math.min(1, (W - H.employed[g] - (H.onPlot ? H.onPlot[g] : 0)) / W)) : 0;
        if (LP.OWNER[p] || p === LP.co) want = Math.max(0, Y);
        else want = Math.max(0, Math.min(cashAv, Y + u * heads * H.spendRef[g]));
        const lam = plan(LP, Q, pr.Pn, C, heads, want, f).lam;
        H.wl[g] = N.packages ? Math.max(1,topLevel(C,want)) : lam >= 4 ? topLevel(C, want) : Math.max(P10.WL_MIN, Math.min(P10.WL_MAX, Math.floor(wlOfLam(lam) + 1e-9))); H.incE[g] = Y;
      } else {
        H.incE[g] += P10.WL_EMA * (Y - H.incE[g]);
        const pin = levelPin(world, id);
        H.wl[g] = levelStep(H.wl[g], H.incE[g], C, pin);
        const wl = H.wl[g];
        want = basketAt(C, wl) + (!N.packages && wl >= P10.WL_MAX ? f * Math.max(0, H.incE[g] - basketAt(C, wl)) : 0);
      }
      if (N.packages) {
        const l = H.wl[g];
        want = C.curve[l] * Q.market;
        if (Q.market < 1) {
          sc.homeValue[g] = C.curve[l] * (1-Q.market);
          sc.eatG[g] = heads * Q.dc * (1-Q.market) * (N.packages[l*N.nN+N.staple] +
            N.packages[l*N.nN+N.luxuryFood] * stapleValue(tables,N,N.list[N.luxuryFood].items[0].idx));
        }
        sc.stapleNeed[g] = heads * N.packages[N.nN+N.staple] * Q.dc;
      }
      let Xg;
      if (opts.start && LP.OWNER[p]) Xg = want;
      else Xg = Math.max(0, Math.min(cashAv, want));
      const pl = plan(LP, Q, pr.Pn, C, heads, Xg, f, H.wl[g], quantities);
      H.spendPlan[g] = Xg;
      sc.ds[g] = pl.ds;
      // owner rule 3 (reference): literacy adds only a quarter to the expected level of subsistence work; a group's
      // subsistence share = its workers on the plot (Cottagers: those not on their own levels)
      const sub = p === LP.co ? (Wco > 0 ? Math.max(0, Wco - lab.coOwn[s]) / Wco : 0)
        : (LP.WP[p] && Wg > 0 && H.onPlot ? Math.min(1, H.onPlot[g] / Wg) : 0);
      const lit = literacy(world, s, p), adjustment = taxExpectation(taxTier, LP.strata[p]);
      const wlE = expectedWl(LP, p, lit, sub) + adjustment;
      H.rho[g] = wlE > 0 ? H.wl[g] / (P10.WAGE_TARGET * wlE) : 1;
      // owner answer to labour N1 (b), 16 Dec 2026: a building's ρ (labour.payRho) divides by an employed worker's own
      // expected level (sub 0), so the group's plot workers do not lower it (was: the group's level, wlE above)
      if (H.wlE) H.wlE[g] = expectedWl(LP, p, lit, 0) + adjustment;
      // orders
      if (!opts.start) {
        N.list.forEach((nd, i) => {
          let qn = heads * pl.Qh[i];
          if (!N.packages && i === N.staple) qn += H.svcHired[g] * LP.HPS * WF * BOARD_STAPLE * LP.RU_GOOD;
          if (nd.lodging) qn += H.svcHired[g] * LP.HPS * WF * BOARD_LODGING * LP.RU_LODGING;
          if (!(qn > 0)) return;
          for (const it of nd.items) {
            const sh = pr.share[it.slot];
            if (!(sh > 0)) continue;
            if (it.kind === 'good') {
              const qty = qn * sh;
              sc.qSlot[g * N.nSlots + it.slot] = qty;
              sc.qG[g * nG + it.idx] += qty;
              if (i === N.staple || i === N.luxuryFood) sc.stapleQ[g] += N.packages ? qty * stapleValue(tables,N,it.idx) : qty;
            } else sc.qK[g * nK + it.idx] += qn * sh;
          }
        });
        H.budget[g] = Math.min(Math.max(0, H.cash[g]), Math.max(0, pl.spend - lab.svcPaid[g]));
        const fl = Math.floor(lamOfWl(H.wl[g]));
        if (fl !== H.lvlNote[g]) {
          ctx.reason({ kind: 'needs', actor: { type: 'group', id },
            act: fl > H.lvlNote[g] ? 'up' : 'down', amount: lamOfWl(H.wl[g]),
            because: [{ factor: 'income', value: H.incE[g] }, { factor: 'basket_cost', value: basketAt(C, H.wl[g]) }] });
          H.lvlNote[g] = fl;
        }
      } else {
        H.budget[g] = 0;
        H.level[g] = pl.lam;
        H.lvlNote[g] = Math.floor(lamOfWl(H.wl[g]));
      }
    }
    // AUDIT-labour L5: the Basic basket (table basket 2) per worker of the state's wage professions at this week's
    // prices, Σ C1 ÷ Σ workers; the law wage floor is a multiple of it (stages/politics.js lawWageFloor), read next week
    if (H.basicCost) H.basicCost[s] = basicW > 0 ? basicC / basicW : 0;
    // the plot's income per worker (the land-or-job choice, JOB_SWITCH both ways, s.8.4, Q5): last week's sales per plot
    // worker (production.settlePlot: the families' grain after dues and homespun) + subsistence income. With nobody on the
    // plot (or before its first sale): one worker's grain after dues at the 13-week staple price + homespun.
    if (LP.co >= 0 && Lb.plotWage) {
      const y = gStaple >= 0 ? Lb.plotYield[s] * (world.states.fertility ? world.states.fertility[s] : yieldOf(tables, s)) * world.mods.output[s * nG + gStaple] : 0;
      const sold = P > 0 && Lb.plotRev && Lb.plotRev[s] >= 0 ? Lb.plotRev[s] : (1 - dues) * y * (Lb.pAvg ? Lb.pAvg[s] : pStaple) + (cot ? cot.cash : 0);
      Lb.plotWage[s] = sold + si;
    }
  }
}

/**
 * postBuys(ctx, book, s, g): each group of s with an order for good g: { type HOUSEHOLDS, id: group, qty <= budget
 * left / pe (the EXPECTED price: decisions read pe, 18 Dec 2026), bid: budget left / qty, cls: Proprietors / Gentry ELITE,
 * others HH }. Households spend a budget: in clearing they buy min(qty, qty x bid / p) at the clearing price p. (Phase 1's owners' order at the
 * capital is gone: the owners' pool spends through its Proprietor and Gentry groups, s.7.)
 */
export function postBuys(ctx, book, s, g) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), nP = LP.nP, nG = world.dims.nGoods, sc = hh(ctx);
  // Goods absent from every need never receive an order in setBudgets.
  if (!lookups(tables, LP).uses[g].length) return;
  const price = world.markets.pe[s * nG + g];
  if (!(price > 0)) return;
  for (let p = 0; p < nP; p++) {
    const G = s * nP + p, want = sc.qG[G * nG + g];
    if (!(want > 0)) continue;
    const left = Math.max(0, world.households.budget[G]);
    const qty = Math.min(want, left / price);
    if (qty > 0) book.addBuyAt(HOLDER.HOUSEHOLDS, G, qty, left / qty, LP.OWNER[p] ? CLS.ELITE : CLS.HH, -1, -1, -1);
  }
}

/**
 * postServiceBuys(ctx, book, s, k): Lodging (and any other priced service need) as planned; Domestic service gets no household orders (servants are hired, s.8).
 */
export function postServiceBuys(ctx, book, s, k) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), nP = LP.nP, nG = world.dims.nGoods, X = lookups(tables, LP), sc = hh(ctx);
  sc.services = true;
  if (k === X.kDom) return;
  const price = world.services.pe[s * X.nK + k];
  if (!(price > 0)) return;
  for (let p = 0; p < nP; p++) {
    const G = s * nP + p;
    const want = sc.qK[G * X.nK + k];
    if (!(want > 0)) continue;
    const left = Math.max(0, world.households.budget[G]);
    const qty = Math.min(want, left / price);
    if (qty > 0) book.addBuyAt(HOLDER.HOUSEHOLDS, G, qty, left / qty, LP.OWNER[p] ? CLS.ELITE : CLS.HH, -1, -1, -1);
  }
}

export function stapleValue(tables,N,idx) {
  return tables.goods.rows[idx].basePrice / tables.goods.rows[N.list[N.staple].items[0].idx].basePrice;
}

/**
 * noteBuy(ctx, G, idx, ordered, got, cost): budget -= cost; actual spending; goods: got per group (food
 * fill, the worker's purchase summary) and HOOKS.noteBuy(world, s, g, cost) (P5-budget duty base).
 */
export function noteBuy(ctx, G, idx, ordered, got, cost) {
  const { world, tables } = ctx;
  const sc = hh(ctx), nG = world.dims.nGoods;
  world.households.budget[G] -= cost;
  sc.spent[G] += cost;
  const H = world.households;
  if (sc.services) { if (H.buyK) H.buyK[G * (H.buyK.length / H.cash.length) + idx] += cost; return; }
  if (H.buyG) H.buyG[G * nG + idx] += cost;
  const s = stateOfGroup(world, G), k = G * nG + idx;
  // The book combines uses of one good. Credit deliveries in spending order
  // (pops-wages-needs.md): staples before luxury food, each unit and pound once.
  const LP = labourParams(tables), N = LP.needs;
  let prior = sc.got[k], left = got;
  sc.got[k] += got;
  for (const { need, slot } of lookups(tables, LP).uses[idx]) {
    if (!(left > 0)) break;
    const planned = sc.qSlot[G * N.nSlots + slot];
    const qty = Math.min(left, Math.max(0, planned - prior));
    prior = Math.max(0, prior - planned);
    if (!(qty > 0)) continue;
    if (need === N.staple || need === N.luxuryFood) sc.stapleGot[G] += N.packages ? qty * stapleValue(tables,N,idx) : qty;
    H.needSpend[s * N.nN + need] += cost * (qty / got);
    left -= qty;
  }
  HOOKS.noteBuy(world, s, idx, cost);
}

/**
 * afterMarket(ctx): stage 5. foodFill, level (actual spending incl. servant wages), realSpend
 * (R5), avail (supply this week); month end: mix toward the supply-share targets (mixStep).
 */
export function afterMarket(ctx) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), nP = LP.nP, H = world.households, nS = world.dims.nStates, nG = world.dims.nGoods;
  const X = lookups(tables, LP), nK = X.nK, sc = ctx.scratch.hh, lab = scratchOf(ctx);
  if (sc) {
    for (let G = 0; G < H.heads.length; G++) {
      const heads = H.heads[G];
      // Only the staple portion of shared goods counts on either side.
      // Raymond 17 Dec 2026: ÷ the larger of what it ordered and its Subsistence staple need (stapleNeed), so going without
      // food it cannot afford counts as hunger (was ÷ ordered only: a family that could pay for 6 of 10 read 100% fed)
      const home = sc.eatG[G], qF = Math.max(sc.stapleQ[G]+home, sc.stapleNeed[G]);
      H.foodFill[G] = qF > 0 ? Math.min(1, (sc.stapleGot[G]+home) / qF) : 1;
      if (H.fE) H.fE[G] += P10.FE_RATE * (H.foodFill[G] - H.fE[G]);   // V3WAY s.4: weekly fed share, 25% a week toward this week's fill
      if (!(heads > 0)) { H.level[G] = 0; H.realSpend[G] = 0; continue; }
      const act = sc.spent[G] + lab.svcPaid[G] + sc.homeValue[G];
      H.level[G] = sc.curves[G] ? lamOfWl(levelOfCost(sc.curves[G], act)) : levelOf(act, sc.C.subarray(G * 4, G * 4 + 4));
      const cpi = H.cpi[Math.floor(G / nP)];
      H.realSpend[G] = act / heads * (52 / 12) / (cpi > 0 ? cpi : 1);
    }
  }
  for (let s = 0; s < nS; s++) {
    for (let g = 0; g < nG; g++) { const i = s * nG + g; H.avail[i] = world.markets.supply[i] > 0 ? AVAIL_WEEKS : Math.max(0, H.avail[i] - 1); }
    for (let k = 0; k < nK; k++) { const i = s * nK + k; H.availK[i] = world.services.supply[i] > 0 ? AVAIL_WEEKS : Math.max(0, H.availK[i] - 1); }
  }
  if (!LP.needs.packages && !ctx.date?.monthEnd) return;
  const orders = LP.needs.packages ? marketSupply(world) : null;
  for (let s = 0; s < nS; s++) mixStep(world, tables, LP, s, false, orders);
}

/**
 * mixStep(world, tables, LP, s, snap = false): the Victoria 3 split of a need's spending between its goods. Target of
 * good j ∝ weight_j × clamp(share_j, min_j, max_j), share_j = its sell orders in the state market (the sellers' normal weekly
 * output, sold or not: V3 common/pop_needs/00_pop_needs.txt "market Sell Order share") ÷ those of the
 * need's goods some nation can make (price does not enter); a good no nation can make gets 0; when every target is
 * 0 the need's default (its first good) takes it all. The mix moves toward the target by at most MIX_ADJ_BASE +
 * MIX_ADJ_SCALED × min(1, |gap| ÷ MIX_ADJ_SCALE) an update (Victoria 3 defines), weekly for packages; snap sets it
 * (start). Design: pops-wages-needs.md (Needs and spending).
 */
export function marketSupply(world) {
  const {nGoods,nStates,nNations} = world.dims, out = new Float64Array(nNations*nGoods);
  const supply = world.markets.sellOrd ?? world.markets.supply;
  for (let s=0;s<nStates;s++) {
    const offset = world.states.nation[s]*nGoods;
    for (let g=0;g<nGoods;g++) out[offset+g] += Math.max(0,supply[s*nGoods+g]);
  }
  return out;
}

export function mixStep(world, tables, LP, s, snap = false, orders = null) {
  const N = LP.needs, H = world.households, nG = world.dims.nGoods, nK = lookups(tables, LP).nK, can = makeable(world, tables);
  // sell orders, not units sold at the clearing price: a good nobody buys yet sells nothing, so a sales share kept it out of the mix for ever
  const mo = world.markets.sellOrd ?? world.markets.supply, so = world.services.sellOrd ?? world.services.supply;
  if (N.packages) orders ??= marketSupply(world);
  const sup = (it) => orders && !tables.goods.rows[it.idx].local
    ? orders[world.states.nation[s]*nG+it.idx] || 0 : (it.kind === 'good' ? mo[s * nG + it.idx] : so[s * nK + it.idx]) || 0;
  for (const n of N.list) {
    const t = new Float64Array(n.items.length);
    const ok = (it) => it.kind !== 'good' || can[it.idx] === 1;
    let S = 0, tot = 0;
    for (const it of n.items) if (ok(it)) S += Math.max(0, sup(it));
    n.items.forEach((it, j) => {
      if (!ok(it)) return;
      const sh = S > 0 ? Math.max(0, sup(it)) / S : 0;
      t[j] = it.weight * Math.min(it.max, Math.max(it.min, sh));
      tot += t[j];
    });
    if (!(tot > 0) && ok(n.items[0])) { t[0] = 1; tot = 1; }
    n.items.forEach((it, j) => {
      const i = s * N.nSlots + it.slot, target = tot > 0 ? t[j] / tot : 0, gap = target - H.mix[i];
      if (snap) { H.mix[i] = target; return; }
      const cap = MIX_ADJ_BASE + MIX_ADJ_SCALED * Math.min(1, Math.abs(gap) / MIX_ADJ_SCALE);
      H.mix[i] += Math.max(-cap, Math.min(cap, gap));
    });
  }
}

/** planServants(ctx): stage 5 last. svcWant[g] = DS at the group's planned spending x heads / HPS (s.8). */
export function planServants(ctx) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), H = world.households, sc = ctx.scratch.hh;
  if (!sc) return;
  for (let g = 0; g < H.heads.length; g++) H.svcWant[g] = H.heads[g] > 0 ? sc.ds[g] * H.heads[g] / LP.HPS : 0;
}

/**
 * unmetStaple(ctx) -> F64 nS x nG, or null when nothing is unmet (owner Q6 of 16 Dec 2026: the households' unmet need
 * for a missing staple counts as demand (orders), so a first line of it can open; read by owner rule 2's imports test
 * only: investment noteTrade and the warm-up's new lines). Read after afterMarket, the same week. Per state s:
 * U_s = Σ_groups max(0, staple ordered - staple bought) this week (scratch.hh stapleQ / stapleGot: the staple of each
 * group's basket at its level). A good of the staple need is missing in s when the
 * state's households ordered none of it this week (not on sale there, households.avail: its share of the need was 0);
 * every missing staple good gets U_s as orders. A staple good the households did order is already in markets.buyLocal.
 */
export function unmetStaple(ctx) {
  const sc = ctx.scratch?.hh;
  if (!sc) return null;
  const { world, tables } = ctx, LP = labourParams(tables), N = LP.needs;
  if (!(N.staple >= 0)) return null;
  const nS = world.dims.nStates, nG = world.dims.nGoods, nP = LP.nP;
  const goods = [...new Set(N.list[N.staple].items.filter((it) => it.kind === 'good').map((it) => it.idx))];
  let out = null;
  for (let s = 0; s < nS; s++) {
    let U = 0;
    for (let p = 0; p < nP; p++) { const g = s * nP + p; U += Math.max(0, sc.stapleQ[g] - sc.stapleGot[g]); }
    if (!(U > 0)) continue;
    for (const k of goods) {
      let ordered = 0;
      for (let p = 0; p < nP; p++) ordered += sc.qG[(s * nP + p) * nG + k];
      if (ordered > 0) continue;
      out ??= new Float64Array(nS * nG);
      out[s * nG + k] = N.packages ? U / stapleValue(tables,N,k) : U;
    }
  }
  return out;
}

/** plotGood(tables) -> goods index the plots grow (the staple; -1 if none). */
export const plotGood = (tables) => stapleGood(tables, labourParams(tables));
/** cottagersOf(tables) -> Cottagers' profession index (-1 if none). */
export const cottagersOf = (tables) => labourParams(tables).co;
