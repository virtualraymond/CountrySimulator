// Households: needs, budgets and buying per group (state x profession), owners' draw, servants planning, plot meals
// (specs/P4-labour.md s.5-8; Reconcile R1, R4, R5). Replaces the Phase 1 stand-in core/households_stub.js (same
// exported names: setBudgets, postBuys, postServiceBuys, noteBuy, afterMarket, wageWeek; the stub file stays for its
// own unit tests only).
//
// HOLDER.HOUSEHOLDS id = group g = s x nP + p. Heads in thousands (R1). Quantities per head per week = basket x
// multipliers x RU x WF; costs C_k per group per week. Every payment is a money.pay between existing holders.
//
// Where it runs: stage 2b ownersDraw; stage 4 setBudgets (clearing step 1) -> postBuys / postServiceBuys / noteBuy
// inside clearing; stage 5 afterMarket (fills, level, realSpend, avail; month end: mix, owners' surplus) and,
// after popWeekly, planServants.

import { HOLDER, pay } from './money.js';
import { HOOKS } from './hooks.js';
import { CLS } from './market/rationing.js';
import { listServices } from './state.js';
import {
  labourParams, WF, MIX_ADJ_BASE, MIX_ADJ_SCALED, MIX_ADJ_SCALE, OWNERS_SPEND_WEEK, DISSAVE, SPEND_REF_WEEKS, AVAIL_WEEKS, FEAR, ABOVE_TOP_SPEND,
  CO_RATE, CO_TIER_AT, DS_YEOMEN, BOARD_STAPLE, BOARD_LODGING, stapleGood, P10, expectedWl, DEP,
} from './labour/params.js';
import { workers, scratchOf, payToGroup, wageWeek } from './labour/market.js';
import { landOf, cottageOf } from './labour/plots.js';
import { landReformOf } from './labour/landReform.js';
import { literacy } from './people.js';
import { compileRecipes, recipeOf } from './production.js';
import { methodOpen } from './research/gates.js';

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

/** Per-tables lookups: service indices (shop trade, Domestic service), shop rate per good, staple-good mask. */
const lookCache = new WeakMap();
function lookups(tables, LP) {
  let L = lookCache.get(tables);
  if (L) return L;
  const svc = listServices(tables), nG = tables.goods.rows.length, nK = svc.length;
  const shopRate = new Float64Array(nG), stapleMask = new Uint8Array(nG);
  for (const [i, n] of LP.needs.list.entries()) {
    for (const it of n.items) {
      if (it.kind !== 'good') continue;
      shopRate[it.idx] = Math.max(shopRate[it.idx], it.shop);
      if (i === LP.needs.staple) stapleMask[it.idx] = 1;
    }
  }
  L = { nK, kShop: svc.findIndex((x) => x.id === 'shoptrade'), kDom: svc.findIndex((x) => x.id === 'service'),
    shopRate, stapleMask, staple: stapleGood(tables, LP) };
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
 * price incl. shop trade), Pb (same shares at base prices), Psv (servant-week incl. board) } (s.5.2).
 */
export function statePrices(world, tables, LP, s) {
  const N = LP.needs, H = world.households, nG = world.dims.nGoods, X = lookups(tables, LP), nK = X.nK;
  const svc = listServices(tables);
  const share = new Float64Array(N.nSlots), Pn = new Float64Array(N.nN), Pb = new Float64Array(N.nN), can = makeable(world, tables);
  // households plan on expected prices (18 Dec 2026: every decision reads pe)
  const mpe = world.markets.pe ?? world.markets.price, spe = world.services.pe ?? world.services.price;
  const price = (it) => (it.kind === 'good' ? mpe[s * nG + it.idx] : spe[s * nK + it.idx]);
  // P8-start s.8.4: bases are local (markets.base, services.base = table base ÷ par0); old worlds read the tables
  const mb = world.markets.base;
  const base = (it) => (it.kind === 'good' ? (mb ? mb[s * nG + it.idx] : (tables.goods.rows[it.idx].basePrice ?? 1))
    : (mb ? world.services.base[s * nK + it.idx] : (svc[it.idx].basePrice ?? world.services.base[s * nK + it.idx])));
  const shopP = X.kShop >= 0 ? spe[s * nK + X.kShop] : 0;
  const shopB = X.kShop >= 0 ? base({ kind: 'service', idx: X.kShop }) : 0;
  N.list.forEach((n, i) => {
    let tot = 0;
    n.items.forEach((it, j) => {
      const ok = it.kind !== 'good' || can[it.idx] === 1;
      if (ok) tot += H.mix[s * N.nSlots + it.slot];
    });
    n.items.forEach((it, j) => {
      const ok = it.kind !== 'good' || can[it.idx] === 1;
      share[it.slot] = !ok ? 0 : tot > 0 ? H.mix[s * N.nSlots + it.slot] / tot : (j === 0 ? 1 : 0);
      Pn[i] += share[it.slot] * (price(it) + it.shop * shopP);
      Pb[i] += share[it.slot] * (base(it) + it.shop * shopB);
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
 * Bq x M x (k <= 1 ? Gt : 1) x RU x WF. Servants' staple / lodging / heat x (1 - eSv); Lodging with pop on
 * pop.city[s,p] / heads (R4); Cottagers' household gate 0.5 for yeomen; yeomen Domestic service 0.05 / 0.05.
 */
export function groupQ(world, LP, s, p, eSv) {
  const N = LP.needs, nN = N.nN, H = world.households, g = s * LP.nP + p;
  const q = new Float64Array(nN * 4), ds = new Float64Array(4);
  const yeoman = p === LP.co && H.tier[s] === 2;
  const city = world.pop?.on ? world.pop.city : null;
  for (let i = 0; i < nN; i++) {
    const n = N.list[i];
    let m = N.mult[p * nN + i];
    if (p === LP.sv && (i === N.staple || n.lodging || n.id === 'heat_and_light')) m *= 1 - eSv;
    if (n.lodging && city && city.length === H.heads.length) m = H.heads[g] > 0 ? city[g] / H.heads[g] : 0;
    let gate = N.gate[p * nN + i];
    if (p === LP.co && i === N.household) gate = yeoman ? 0.5 : 0;
    const ru = n.lodging ? LP.RU_LODGING : LP.RU_GOOD;
    for (let k = 0; k < 4; k++) q[i * 4 + k] = N.Bq[i * 4 + k] * m * (k <= 1 ? gate : 1) * ru * WF;
  }
  for (let k = 0; k < 4; k++) ds[k] = N.DS[p * 4 + k];
  if (yeoman) { ds[2] = DS_YEOMEN[0]; ds[3] = DS_YEOMEN[1]; }
  return { q, ds };
}

/** costs(LP, Q, Pn, Psv, heads) -> F64 4: C_k = heads x (Σ_n q_k x P_n + DS_k / HPS x Psv). */
export function costs(LP, Q, Pn, Psv, heads) {
  const C = new Float64Array(4), nN = LP.needs.nN;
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
export function plan(LP, Q, Pn, C, heads, X, f) {
  const N = LP.needs, nN = N.nN, Qh = new Float64Array(nN);
  if (!(heads > 0) || !(X > 0)) return { lam: 0, Qh, ds: 0, spend: 0 };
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
  const E = X - C[3], fine = N.fine;
  if (E > 0 && fine >= 0 && Pn[fine] > 0) { Qh[fine] += f * E / (heads * Pn[fine]); spend += f * E; }
  return { lam: 4, Qh, ds: Q.ds[3], spend };
}

/** Weekly working data of the clearing stage (ctx.scratch.hh). */
function hh(ctx) {
  const { world, tables } = ctx;
  const G = world.households.cash.length, nG = world.dims.nGoods;
  if (ctx.scratch.hh && ctx.scratch.hh.spent.length === G) return ctx.scratch.hh;
  const nK = lookups(tables, labourParams(tables)).nK;
  ctx.scratch.hh = {
    qG: new Float64Array(G * nG), qK: new Float64Array(G * nK), got: new Float64Array(G * nG),
    spent: new Float64Array(G), Veat: new Float64Array(G), C: new Float64Array(G * 4), stapleQ: new Float64Array(G),
    stapleGot: new Float64Array(G), stapleNeed: new Float64Array(G), ds: new Float64Array(G), eat: new Float64Array(world.dims.nStates), eatG: new Float64Array(G),
    plotPrice: new Float64Array(world.dims.nStates), dues: new Float64Array(world.dims.nStates), services: false,
  };
  return ctx.scratch.hh;
}

/**
 * ownersDraw(ctx): stage 2b (s.7). I_n = OWNERS_SPEND_WEEK x max(0, ownersCash[n]) split over n's Proprietor and Gentry
 * groups by heads (I_g kept for setBudgets and the month-end return); draw = min(ownersCash, max(0, I_g - cash_g))
 * OWNERS[n] -> HOUSEHOLDS[g] (income).
 */
export function ownersDraw(ctx) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), nP = LP.nP, H = world.households, nat = world.states.nation;
  const lab = scratchOf(ctx);
  lab.ownI.fill(0);
  const own = [LP.pr, LP.ge].filter((p) => p >= 0);
  if (!own.length) return;
  const hs = new Float64Array(world.dims.nNations);
  for (let s = 0; s < nat.length; s++) for (const p of own) hs[nat[s]] += H.heads[s * nP + p];
  // REVIEW-MONEY-FLOW fix (16 Dec 2026): I_n is read ONCE per nation from the pool before this week's draws (s.7); it
  // was read per state from what the earlier states had left, so a nation's later states drew a little less
  const In0 = new Float64Array(world.dims.nNations);
  for (let n = 0; n < In0.length; n++) In0[n] = OWNERS_SPEND_WEEK * Math.max(0, world.nations.ownersCash[n]);
  for (let s = 0; s < nat.length; s++) {
    const n = nat[s];
    if (!(hs[n] > 0)) continue;
    const In = In0[n];
    for (const p of own) {
      const g = s * nP + p, Ig = In * H.heads[g] / hs[n];
      lab.ownI[g] = Ig;
      const draw = Math.min(Math.max(0, world.nations.ownersCash[n]), Math.max(0, Ig - H.cash[g]));
      if (draw > 0) payToGroup(world, HOLDER.OWNERS, n, s, p, draw);
    }
  }
}

/**
 * basketAt(C, L) -> C(L) (P10 s.7.1): the cost of wealth level L (0..WL_MAX = 99) from the four table baskets C[0..3],
 * λ = L ÷ WL_PER (24.75; owner decision 16 Dec 2026): λ >= 1: C_k + φ (C_k+1 - C_k), k = min(3, floor(λ)) - 1,
 * φ = λ - (k+1); λ < 1: λ x C_0.
 */
export function basketAt(C, L) {
  const lam = L / P10.WL_PER;
  if (lam < 1) return Math.max(0, lam) * C[0];
  const k = Math.min(3, Math.floor(lam)) - 1, phi = lam - (k + 1);
  return C[k] + phi * (C[k + 1] - C[k]);
}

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
    const t = Math.max(0, Math.min(P10.WL_MAX, pin.target));
    if (t > wl) return Math.min(P10.WL_MAX, wl + Math.max(1, rnd(P10.UP_K * (t - wl))));
    if (t < wl) return Math.max(0, wl - Math.max(1, rnd((pin.deep ? P10.DEEP_K : P10.DOWN_K) * (wl - t))));
    return wl;
  }
  if (wl < P10.WL_MAX && incE >= P10.CLIMB * basketAt(C, wl + 1)) {
    const up = topLevel(C, incE / P10.CLIMB);
    return Math.min(P10.WL_MAX, wl + Math.max(1, rnd(P10.UP_K * (up - wl))));
  }
  if (wl > 0 && incE < P10.HOLD * basketAt(C, wl)) {
    const dn = topLevel(C, incE / P10.HOLD), deep = incE < P10.DEEP * basketAt(C, wl);
    return Math.max(0, wl - Math.max(1, rnd((deep ? P10.DEEP_K : P10.DOWN_K) * (wl - dn))));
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
 * level step, X = min(C(wl) (+ f x the excess at wl 40), cash + V_eat + servant wages paid), plan, eaten plot food,
 * orders, budget, spendPlan, rho = wl ÷ (WAGE_TARGET x expected level, owner Q6), wlE (an EMPLOYED worker's expected
 * level: strata and literacy with no plot share, owner answer to labour N1 (b), 16 Dec 2026), payC / payS / payB
 * (a worker family's baskets and saving rule per worker, read by the buildings' ρ, M1), basicCost[s] (Basic basket per
 * worker, the Wage boards floor, L5); 'needs' reason when floor(wl/WL_PER)
 * (the table basket) changes. opts.start: the start planning pass (P4 s.9 income-based X; sets wl = floor(WL_PER λ0), incE = I - S; no
 * orders, no reasons).
 */
export function setBudgets(ctx, opts = {}) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), nP = LP.nP, H = world.households, Lb = world.labour, N = LP.needs;
  const nS = world.dims.nStates, nG = world.dims.nGoods, X = lookups(tables, LP), nK = X.nK;
  ctx.scratch.hh = null;
  const sc = hh(ctx), lab = scratchOf(ctx);
  const plots = plotOf(world);
  const gStaple = X.staple;
  for (let s = 0; s < nS; s++) {
    const o = s * nP, n = world.states.nation[s];
    const pr = statePrices(world, tables, LP, s);
    let c1 = 0, b1 = 0;
    N.list.forEach((nd, i) => { const ru = nd.lodging ? LP.RU_LODGING : LP.RU_GOOD; c1 += N.Bq[i * 4 + 1] * ru * pr.Pn[i]; b1 += N.Bq[i * 4 + 1] * ru * pr.Pb[i]; });
    H.cpi[s] = b1 > 0 ? c1 / b1 : 1;
    const fear = world.fin && (world.banks?.phase?.[n] === PHASE_PANIC || world.banks?.phase?.[n] === PHASE_DEPRESSION) ? FEAR : 1;
    const eSv = LP.sv >= 0 ? (() => { const W = workers(world, LP, s, LP.sv); return W > 0 ? Math.min(1, H.employed[o + LP.sv] / W) : 0; })() : 0;
    // plot (P10 s.8.3; owner rule 3 of 16 Dec 2026: subsistence, the output is eaten, never sold)
    let made = 0, Wco = 0, Veats = 0, P = 0;
    const pStaple = gStaple >= 0 ? (world.markets.pe ?? world.markets.price)[s * nG + gStaple] : 0;
    const share = plotShares(world, tables, LP, s, lab.coOwn[s]);
    if (LP.co >= 0) {
      Wco = workers(world, LP, s, LP.co);
      const pb = plots[s] >= 0 ? world.buildings[plots[s]] : null;
      if (pb) { made = plotMade(world, tables, pb); P = pb.capacity; }
    }
    sc.plotPrice[s] = pStaple;
    sc.eat[s] = 0;
    // DEPEASANTING s.5: dues are a share of the plot product, sold as grain for the Gentry (production.plotSell); the
    // families share and eat the rest. The staple price a peasant values the plot at is a 13-week average (s.2)
    const dues = LP.co >= 0 ? landReformOf(world, tables, s).dues : 0;
    if (Lb.pAvg) Lb.pAvg[s] += (pStaple - Lb.pAvg[s]) / DEP.PRICE_WEEKS;
    sc.dues[s] = dues;
    made *= 1 - dues;                                               // the families' part (the dues part is sold, plotSell)
    let basicC = 0, basicW = 0;                                     // Wage boards floor (L5): Basic basket per worker
    for (let p = 0; p < nP; p++) {
      const g = o + p, heads = H.heads[g];
      const madeG = share[p] * made;
      // Owner rule 3 (16 Dec 2026, reference subsistence): a plot family eats what it grows, up to the staple of its
      // basket at last week's level and at least the Subsistence basket's staple (C[0]); the rest of its share
      // spoils (production.plotSell). Its plot income is in kind: Veat = eaten x the local staple price, part of I
      // (the level it can afford) and of X (what it eats), never cash. Was: the whole share sold, V_g in cash.
      let eaten = 0, Veat = 0;
      if (heads > 0 && madeG > 0 && N.staple >= 0) {               // basket at the group's needs of last week's tier
        const Q0 = groupQ(world, LP, s, p, eSv), C0 = costs(LP, Q0, pr.Pn, pr.Psv, heads);
        const at0 = opts.start ? C0[0] : Math.max(C0[0], basketAt(C0, H.wl[g]));
        eaten = Math.min(madeG, heads * plan(LP, Q0, pr.Pn, C0, heads, at0, LP.OWNER[p] ? 1 : ABOVE_TOP_SPEND).Qh[N.staple]);
        Veat = eaten * pStaple;
      }
      Veats += Veat;
      // P10 s.7.2: I = incomeAcc + plot food eaten (in kind); Proprietors / Gentry: their draw share ownI (incomeAcc
      // holds only the top-up of their cash to it, i.e. last week's spending: reading that as income let the owners'
      // level, and with it their spending, run down to nothing while the owners' pool kept the money)
      const I = (LP.OWNER[p] ? lab.ownI[g] : H.incomeAcc[g]) + Veat;
      H.incomeLast[g] = I; H.incomeAcc[g] = 0;
      if (p === LP.co) Lb.wage[o + LP.co] = Wco > 0 ? Veat / Wco : 0;   // the Cottagers' income per worker: food in kind
      if (!(heads > 0)) { H.budget[g] = 0; H.spendPlan[g] = 0; if (H.payC) H.payC.fill(0, g * 4, g * 4 + 4); continue; }
      if (p === LP.co) {                                            // tier from this week's income (P4 s.6.1)
        const wf = LP.fa >= 0 ? Lb.wage[o + LP.fa] : 0;
        const r = Wco > 0 && wf > 0 ? (I / Wco) / wf : 0;
        const tier = r < CO_TIER_AT[0] ? 0 : r < CO_TIER_AT[1] ? 1 : 2;
        if (tier !== H.tier[s] && !opts.start) {
          ctx.reason({ kind: 'cottagers', actor: { type: 'group', id: `${tables.states.rows[s].id}:cottagers` }, act: 'tier', amount: r,
            because: [{ factor: 'tier_from', value: H.tier[s] }, { factor: 'tier_to', value: tier }] });
        }
        H.tier[s] = tier;
      }
      const Q = groupQ(world, LP, s, p, eSv);
      const C = costs(LP, Q, pr.Pn, pr.Psv, heads);
      sc.C.set(C, g * 4);
      // Raymond 17 Dec 2026: the ration the fed share is measured against is the Subsistence basket's staple, whatever the
      // group can afford (a poor group that orders less must read hungry: "a poor group in a dear state can starve")
      sc.stapleNeed[g] = N.staple >= 0 ? heads * Q.q[N.staple * 4] : 0;
      const rate = p === LP.co ? CO_RATE[H.tier[s]] : LP.RATE[p];
      const bl = LP.BLINE[p] === 1 ? C[0] : LP.BLINE[p] === 2 ? C[1] : 0;
      const S = rate * fear * Math.max(0, I - bl);
      // owner answer M1 (16 Dec 2026): what one worker family of the group affords on a wage, read next week by the
      // buildings' ρ (labour.payLevel): the four table baskets per worker (C ÷ workers) and the saving rule per worker
      const Wg = workers(world, LP, s, p);
      if (H.payC) {
        for (let k = 0; k < 4; k++) H.payC[g * 4 + k] = Wg > 0 ? C[k] / Wg : 0;
        H.payS[g] = rate * fear; H.payB[g] = Wg > 0 ? bl / Wg : 0;
      }
      if (LP.WP[p] && Wg > 0) { basicC += C[1]; basicW += Wg; }
      const cashAv = Math.max(0, H.cash[g]) + lab.svcPaid[g];       // servant wages paid this week are part of X
      const f = LP.OWNER[p] ? 1 : ABOVE_TOP_SPEND;
      // a group spends down cash above `weeks` of its income at `rate` a week (PROVISIONAL, economy closure): stage A's
      // stand-in for "savings go to the banking sector" (labour.md s.9), kept in the game too (owner answer to
      // REVIEW-MONEY-FLOW Q4 (a), 16 Dec 2026: one bounded rule, no week-0 demand drop); world.warm.dissave overrides
      const dv = world.warm?.dissave ?? DISSAVE;
      const dis = dv && !LP.OWNER[p] ? dv.rate * Math.max(0, H.cash[g] - dv.weeks * Math.max(0, I)) : 0;
      const Y = I - S + dis;
      const id = `${tables.states.rows[s].id}:${LP.ids[p]}`;
      let want;
      if (opts.start) {
        // P4 s.9 start pass: the income-based spending of the old rule gives the start level λ0
        const W = LP.WP[p] ? workers(world, LP, s, p) : 0;
        const u = LP.WP[p] && W > 0 ? Math.max(0, Math.min(1, (W - H.employed[g] - (H.onPlot ? H.onPlot[g] : 0)) / W)) : 0;
        if (LP.OWNER[p]) want = lab.ownI[g];
        else if (p === LP.co) want = Math.max(0, Y);
        else want = Math.max(0, Math.min(cashAv, Y + u * heads * H.spendRef[g]));
        const lam = plan(LP, Q, pr.Pn, C, heads, want, f).lam;
        H.wl[g] = Math.max(0, Math.min(P10.WL_MAX, Math.floor(P10.WL_PER * lam + 1e-9))); H.incE[g] = Y;
      } else {
        H.incE[g] += P10.WL_EMA * (Y - H.incE[g]);
        const pin = levelPin(world, id);
        H.wl[g] = levelStep(H.wl[g], H.incE[g], C, pin);
        const wl = H.wl[g];
        want = basketAt(C, wl) + (wl >= P10.WL_MAX ? f * Math.max(0, H.incE[g] - C[3]) : 0);
      }
      let Xg;
      if (opts.start && LP.OWNER[p]) Xg = want;
      else Xg = Math.max(0, Math.min(cashAv + Veat, want));
      const pl = plan(LP, Q, pr.Pn, C, heads, Xg, f);
      H.spendPlan[g] = Xg;
      sc.Veat[g] = Veat; sc.ds[g] = pl.ds; sc.eatG[g] = eaten;
      sc.eat[s] += eaten;
      // owner rule 3 (reference): literacy adds only a quarter to the expected level of subsistence work; a group's
      // subsistence share = its workers on the plot (Cottagers: those not on their own levels)
      const sub = p === LP.co ? (Wco > 0 ? Math.max(0, Wco - lab.coOwn[s]) / Wco : 0)
        : (LP.WP[p] && Wg > 0 && H.onPlot ? Math.min(1, H.onPlot[g] / Wg) : 0);
      const lit = literacy(world, s, p), wlE = expectedWl(LP, p, lit, sub);
      H.rho[g] = wlE > 0 ? H.wl[g] / (P10.WAGE_TARGET * wlE) : 1;
      // owner answer to labour N1 (b), 16 Dec 2026: a building's ρ (labour.payRho) divides by an employed worker's own
      // expected level (sub 0), so the group's plot workers do not lower it (was: the group's level, wlE above)
      if (H.wlE) H.wlE[g] = expectedWl(LP, p, lit, 0);
      // orders
      if (!opts.start) {
        N.list.forEach((nd, i) => {
          let qn = heads * pl.Qh[i];
          if (i === N.staple) qn += H.svcHired[g] * LP.HPS * WF * BOARD_STAPLE * LP.RU_GOOD;
          if (nd.lodging) qn += H.svcHired[g] * LP.HPS * WF * BOARD_LODGING * LP.RU_LODGING;
          if (!(qn > 0)) return;
          for (const it of nd.items) {
            const sh = pr.share[it.slot];
            if (!(sh > 0)) continue;
            if (it.kind === 'good') sc.qG[g * nG + it.idx] += qn * sh; else sc.qK[g * nK + it.idx] += qn * sh;
          }
        });
        if (eaten > 0 && gStaple >= 0) {                            // plot workers buy only Q_staple - eaten (P10 s.8.3)
          let left = eaten;
          const cut = Math.min(left, sc.qG[g * nG + gStaple]); sc.qG[g * nG + gStaple] -= cut; left -= cut;
          for (const it of N.staple >= 0 ? N.list[N.staple].items : []) {
            if (!(left > 0) || it.kind !== 'good') continue;
            const c = Math.min(left, sc.qG[g * nG + it.idx]); sc.qG[g * nG + it.idx] -= c; left -= c;
          }
        }
        for (let k = 0; k < nG; k++) if (X.stapleMask[k]) sc.stapleQ[g] += sc.qG[g * nG + k];
        H.budget[g] = Math.min(Math.max(0, H.cash[g]), Math.max(0, pl.spend - Veat - lab.svcPaid[g]));
        const fl = Math.floor(H.wl[g] / P10.WL_PER);
        if (fl !== H.lvlNote[g]) {
          ctx.reason({ kind: 'needs', actor: { type: 'group', id },
            act: fl > H.lvlNote[g] ? 'up' : 'down', amount: H.wl[g] / P10.WL_PER,
            because: [{ factor: 'income', value: H.incE[g] }, { factor: 'basket_cost', value: basketAt(C, H.wl[g]) }] });
          H.lvlNote[g] = fl;
        }
      } else {
        H.budget[g] = 0;
        H.level[g] = pl.lam;
        H.lvlNote[g] = Math.floor(H.wl[g] / P10.WL_PER);
      }
    }
    // AUDIT-labour L5: the Basic basket (table basket 2) per worker of the state's wage professions at this week's
    // prices, Σ C1 ÷ Σ workers; the Wage boards law floor is 1.2 x it (stages/politics.js lawWageFloor), read next week
    if (H.basicCost) H.basicCost[s] = basicW > 0 ? basicC / basicW : 0;
    // the plot's income per worker, in kind (owner rule 3): the food its families ate ÷ the plot's workers; with
    // nobody on it, what one worker's output is worth at the local price. The JOB_SWITCH bar both ways (s.8.4, Q5)
    if (LP.co >= 0 && Lb.plotWage) {
      const y = gStaple >= 0 ? Lb.plotYield[s] * (world.states.fertility ? world.states.fertility[s] : yieldOf(tables, s)) * world.mods.output[s * nG + gStaple] : 0;
      // peasant income = the food a plot worker's family eats (at most its share after dues) x the 13-week staple price +
      // cottage cash. Grain beyond their need spoils and is no income (Raymond, 18 Dec 2026; was the whole share after dues).
      // With nobody on the plot: one worker's share after dues, as before.
      // (made is already the families' part after dues, above)
      const eatPer = P > 0 && made > 0 ? Math.min(made, sc.eat?.[s] ?? 0) / P : (1 - dues) * y;
      const cot = cottageOf(world, tables, s);
      Lb.plotWage[s] = eatPer * (Lb.pAvg ? Lb.pAvg[s] : pStaple) + cot.cash;
      if (Lb.fabD0 && world.week < 5 && !LP.test) {              // the state's start fabric demand (the cottage cap), read off the first weeks' orders
        const gC = tables.goods.index.get('cloth');
        if (gC !== undefined) {
          let q = 0;
          for (let p = 0; p < nP; p++) q += sc.qG[(s * nP + p) * nG + gC];
          Lb.fabD0[s] = Math.max(Lb.fabD0[s], world.markets.demand[s * nG + gC], q);
        }
      }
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
 * postServiceBuys(ctx, book, s, k): Lodging (and any other priced service need) as planned; shop trade = Σ_g got x
 * shop rate of g this week; Domestic service gets no household orders (servants are hired, s.8).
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
    let want = 0;
    if (k === X.kShop) { for (let i = 0; i < nG; i++) if (X.shopRate[i] > 0) want += sc.got[G * nG + i] * X.shopRate[i]; }
    else want = sc.qK[G * X.nK + k];
    if (!(want > 0)) continue;
    const left = Math.max(0, world.households.budget[G]);
    const qty = Math.min(want, left / price);
    if (qty > 0) book.addBuyAt(HOLDER.HOUSEHOLDS, G, qty, left / qty, LP.OWNER[p] ? CLS.ELITE : CLS.HH, -1, -1, -1);
  }
}

/**
 * noteBuy(ctx, G, idx, ordered, got, cost): budget -= cost; actual spending; goods: got per group (shop trade,
 * food fill) and HOOKS.noteBuy(world, s, g, cost) (P5-budget duty base).
 */
export function noteBuy(ctx, G, idx, ordered, got, cost) {
  const { world, tables } = ctx;
  const sc = hh(ctx), nG = world.dims.nGoods;
  world.households.budget[G] -= cost;
  sc.spent[G] += cost;
  if (sc.services) return;
  sc.got[G * nG + idx] += got;
  if (lookups(tables, labourParams(tables)).stapleMask[idx]) sc.stapleGot[G] += got;
  HOOKS.noteBuy(world, stateOfGroup(world, G), idx, cost);
}

/**
 * afterMarket(ctx): stage 5. foodFill, level (actual spending incl. eaten plot food and servant wages), realSpend
 * (R5), avail (supply this week); month end: mix toward the supply-share targets (mixStep), owners' groups' cash above I_g
 * back to OWNERS[n].
 */
export function afterMarket(ctx) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), nP = LP.nP, H = world.households, nS = world.dims.nStates, nG = world.dims.nGoods;
  const X = lookups(tables, LP), nK = X.nK, sc = ctx.scratch.hh, lab = scratchOf(ctx);
  if (sc) {
    for (let G = 0; G < H.heads.length; G++) {
      const heads = H.heads[G];
      // fed share = (own plot food eaten + staple bought) ÷ (eaten + staple ordered) (P4-population s.3 fedWeek: "own
      // plot, board and purchases ÷ ration"; P10 final check: was bought ÷ ordered, so a plot family that ate most of its
      // staple and could not buy the rest read 0% fed and went into famine)
      // Raymond 17 Dec 2026: ÷ the larger of what it ordered and its Subsistence staple need (stapleNeed), so going without
      // food it cannot afford counts as hunger (was ÷ ordered only: a family that could pay for 6 of 10 read 100% fed)
      const eat = sc.eatG[G], qF = Math.max(sc.stapleQ[G] + eat, sc.stapleNeed[G]);
      H.foodFill[G] = qF > 0 ? Math.min(1, (sc.stapleGot[G] + eat) / qF) : 1;
      if (H.fE) H.fE[G] += P10.FE_RATE * (H.foodFill[G] - H.fE[G]);   // V3WAY s.4: weekly fed share, 25% a week toward this week's fill
      if (!(heads > 0)) { H.level[G] = 0; H.realSpend[G] = 0; continue; }
      const act = sc.spent[G] + sc.Veat[G] + lab.svcPaid[G];
      H.level[G] = levelOf(act, sc.C.subarray(G * 4, G * 4 + 4));
      const cpi = H.cpi[Math.floor(G / nP)];
      H.realSpend[G] = act / heads * (52 / 12) / (cpi > 0 ? cpi : 1);
    }
  }
  for (let s = 0; s < nS; s++) {
    for (let g = 0; g < nG; g++) { const i = s * nG + g; H.avail[i] = world.markets.supply[i] > 0 ? AVAIL_WEEKS : Math.max(0, H.avail[i] - 1); }
    for (let k = 0; k < nK; k++) { const i = s * nK + k; H.availK[i] = world.services.supply[i] > 0 ? AVAIL_WEEKS : Math.max(0, H.availK[i] - 1); }
  }
  if (!ctx.date?.monthEnd) return;
  for (let s = 0; s < nS; s++) mixStep(world, tables, LP, s);
  for (let s = 0; s < nS; s++) {
    const n = world.states.nation[s];
    for (const p of [LP.pr, LP.ge]) {
      if (p < 0) continue;
      const g = s * nP + p, extra = H.cash[g] - lab.ownI[g];
      if (extra > 0) pay(world, HOLDER.HOUSEHOLDS, g, HOLDER.OWNERS, n, extra);
    }
  }
}

/**
 * mixStep(world, tables, LP, s, snap = false): the Victoria 3 split of a need's spending between its goods. Target of
 * good j ∝ weight_j × clamp(share_j, min_j, max_j), share_j = its supply in the state market ÷ the supply of the
 * need's goods some nation can make (price does not enter); a good no nation can make gets 0; when every target is
 * 0 the need's default (its first good) takes it all. The mix moves toward the target by at most MIX_ADJ_BASE +
 * MIX_ADJ_SCALED × min(1, |gap| ÷ MIX_ADJ_SCALE) an update (Victoria 3 defines), once a month; snap sets it
 * (start). Design: pops-wages-needs.md (Needs and spending).
 */
export function mixStep(world, tables, LP, s, snap = false) {
  const N = LP.needs, H = world.households, nG = world.dims.nGoods, nK = lookups(tables, LP).nK, can = makeable(world, tables);
  const sup = (it) => (it.kind === 'good' ? world.markets.supply[s * nG + it.idx] : world.services.supply[s * nK + it.idx]) || 0;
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
 * group's basket at its level, plot food eaten already off). A good of the staple need is missing in s when the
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
      out[s * nG + k] = U;
    }
  }
  return out;
}

/** plotGood(tables) -> goods index the plots grow (the staple; -1 if none). */
export const plotGood = (tables) => stapleGood(tables, labourParams(tables));
/** cottagersOf(tables) -> Cottagers' profession index (-1 if none). */
export const cottagersOf = (tables) => labourParams(tables).co;
