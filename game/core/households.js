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
  labourParams, WF, MIX_STEP, OWNERS_SPEND_WEEK, SPEND_REF_WEEKS, AVAIL_WEEKS, FEAR, ABOVE_TOP_SPEND, DUES,
  CO_RATE, CO_TIER_AT, DS_YEOMEN, BOARD_STAPLE, BOARD_LODGING, stapleGood,
} from './labour/params.js';
import { workers, scratchOf, payToGroup, wageWeek } from './labour/market.js';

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
 * plotMade(world, tables, bd) -> plot output this week: plotYield x capacity x 1 x yield(s) x mods.output[s,staple]
 * (s.6.1; setBudgets' expected made and postSells' realised made are the same number).
 */
export function plotMade(world, tables, bd) {
  const LP = labourParams(tables), g = stapleGood(tables, LP);
  if (g < 0 || !(bd.capacity > 0) || !(bd.run > 0)) return 0;
  return world.labour.plotYield[bd.state] * bd.capacity * bd.run * yieldOf(tables, bd.state) * world.mods.output[bd.state * world.dims.nGoods + g];
}

/** duesOf(world, s) -> plot dues share by the nation's land tenure (s.6.1). */
export const duesOf = (world, s) => DUES[world.nations.landTenure?.[world.states.nation[s]] ?? 2] ?? 0;

/**
 * statePrices(world, tables, LP, s) -> { share (nSlots: renormalised mix over available goods), Pn (per need unit
 * price incl. shop trade), Pb (same shares at base prices), Psv (servant-week incl. board) } (s.5.2).
 */
export function statePrices(world, tables, LP, s) {
  const N = LP.needs, H = world.households, nG = world.dims.nGoods, X = lookups(tables, LP), nK = X.nK;
  const svc = listServices(tables);
  const share = new Float64Array(N.nSlots), Pn = new Float64Array(N.nN), Pb = new Float64Array(N.nN);
  const price = (it) => (it.kind === 'good' ? world.markets.price[s * nG + it.idx] : world.services.price[s * nK + it.idx]);
  // P8-start s.8.4: bases are local (markets.base, services.base = table base ÷ par0); old worlds read the tables
  const mb = world.markets.base;
  const base = (it) => (it.kind === 'good' ? (mb ? mb[s * nG + it.idx] : (tables.goods.rows[it.idx].basePrice ?? 1))
    : (mb ? world.services.base[s * nK + it.idx] : (svc[it.idx].basePrice ?? world.services.base[s * nK + it.idx])));
  const shopP = X.kShop >= 0 ? world.services.price[s * nK + X.kShop] : 0;
  const shopB = X.kShop >= 0 ? base({ kind: 'service', idx: X.kShop }) : 0;
  N.list.forEach((n, i) => {
    let tot = 0;
    n.items.forEach((it, j) => {
      const ok = j === 0 || (it.kind === 'good' ? H.avail[s * nG + it.idx] > 0 : H.availK[s * nK + it.idx] > 0);
      if (ok) tot += H.mix[s * N.nSlots + it.slot];
    });
    n.items.forEach((it, j) => {
      const ok = j === 0 || (it.kind === 'good' ? H.avail[s * nG + it.idx] > 0 : H.availK[s * nK + it.idx] > 0);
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
    stapleGot: new Float64Array(G), ds: new Float64Array(G), eat: new Float64Array(world.dims.nStates),
    plotPrice: new Float64Array(world.dims.nStates), services: false,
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
  for (let s = 0; s < nat.length; s++) {
    const n = nat[s];
    if (!(hs[n] > 0)) continue;
    const In = OWNERS_SPEND_WEEK * Math.max(0, world.nations.ownersCash[n]);
    for (const p of own) {
      const g = s * nP + p, Ig = In * H.heads[g] / hs[n];
      lab.ownI[g] = Ig;
      const draw = Math.min(Math.max(0, world.nations.ownersCash[n]), Math.max(0, Ig - H.cash[g]));
      if (draw > 0) payToGroup(world, HOLDER.OWNERS, n, s, p, draw);
    }
  }
}

/**
 * setBudgets(ctx): clearing step 1 (s.5.3, s.6). Per state: prices, CPI (R5), Psv, the plot's expected made and
 * V_plot, Cottagers' wage. Per group with heads: I, tier (Cottagers), S, u, X, plan, orders per good / service
 * (board goods for hired servants in the employer's staple and lodging), budget = plan spend - V_eat - servant
 * wages paid this week (never above cash), spendPlan, spendRef; 'needs' reason when floor(lambda) changes.
 * opts.start: the start planning pass (s.9: no orders, no reasons).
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
    // plot (s.6.1)
    let made = 0, Vplot = 0, Wco = 0;
    const pStaple = gStaple >= 0 ? world.markets.price[s * nG + gStaple] : 0;
    if (LP.co >= 0) {
      Wco = workers(world, LP, s, LP.co);
      if (plots[s] >= 0) made = plotMade(world, tables, world.buildings[plots[s]]);
      Vplot = made * pStaple * (1 - duesOf(world, s));
      Lb.wage[o + LP.co] = Wco > 0 ? Vplot / Wco : 0;
    }
    sc.plotPrice[s] = pStaple;
    for (let p = 0; p < nP; p++) {
      const g = o + p, heads = H.heads[g];
      const I = H.incomeAcc[g] + (p === LP.co ? Vplot : 0);
      H.incomeLast[g] = I; H.incomeAcc[g] = 0;
      if (!(heads > 0)) { H.budget[g] = 0; H.spendPlan[g] = 0; continue; }
      if (p === LP.co) {                                            // tier from this week's income (s.6.1)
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
      const rate = p === LP.co ? CO_RATE[H.tier[s]] : LP.RATE[p];
      const bl = LP.BLINE[p] === 1 ? C[0] : LP.BLINE[p] === 2 ? C[1] : 0;
      const S = rate * fear * Math.max(0, I - bl);
      const W = LP.WP[p] ? workers(world, LP, s, p) : 0;
      const u = LP.WP[p] && W > 0 ? Math.max(0, Math.min(1, (W - H.employed[g]) / W)) : 0;
      const cashAv = Math.max(0, H.cash[g]) + lab.svcPaid[g];       // servant wages paid this week are part of X
      const f = LP.OWNER[p] ? 1 : ABOVE_TOP_SPEND;
      // tools/warmup.js stage A only (world.warm.dissave; never in a game): stage A has no banks, so the stand-in
      // for "savings go to the banking sector" (labour.md s.9) is that a group spends down cash above `weeks` of its
      // income at `rate` a week; with it, savings and orders no seller filled come back as demand instead of
      // piling up for ever (PROVISIONAL, economy closure)
      const dv = world.warm?.dissave;
      const dis = dv && !LP.OWNER[p] ? dv.rate * Math.max(0, H.cash[g] - dv.weeks * Math.max(0, I)) : 0;
      let Xg, Veat = 0, eaten = 0;
      if (LP.OWNER[p]) Xg = opts.start ? lab.ownI[g] : Math.min(cashAv, lab.ownI[g]);   // X = I_g (s.7); start pass: the draw
      else if (p === LP.co) {
        const X0 = Math.max(0, I - S + dis);
        const p0 = plan(LP, Q, pr.Pn, C, heads, X0, f);
        eaten = N.staple >= 0 ? Math.min(made, heads * p0.Qh[N.staple]) : 0;
        Veat = eaten * pStaple;
        Xg = Math.min(cashAv + Veat, X0);
      } else Xg = Math.max(0, Math.min(cashAv, I - S + u * heads * H.spendRef[g] + dis));
      const pl = plan(LP, Q, pr.Pn, C, heads, Xg, f);
      H.spendPlan[g] = Xg;
      if (1 - u > 0) H.spendRef[g] += ((I - S) / (heads * (1 - u)) - H.spendRef[g]) / SPEND_REF_WEEKS;
      sc.Veat[g] = Veat; sc.ds[g] = pl.ds;
      if (p === LP.co) sc.eat[s] = eaten;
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
        if (eaten > 0 && gStaple >= 0) {                            // Cottagers buy only Q_staple - eaten (s.6.1)
          let left = eaten;
          const cut = Math.min(left, sc.qG[g * nG + gStaple]); sc.qG[g * nG + gStaple] -= cut; left -= cut;
          for (const it of N.staple >= 0 ? N.list[N.staple].items : []) {
            if (!(left > 0) || it.kind !== 'good') continue;
            const c = Math.min(left, sc.qG[g * nG + it.idx]); sc.qG[g * nG + it.idx] -= c; left -= c;
          }
        }
        for (let k = 0; k < nG; k++) if (X.stapleMask[k]) sc.stapleQ[g] += sc.qG[g * nG + k];
        H.budget[g] = Math.min(Math.max(0, H.cash[g]), Math.max(0, pl.spend - Veat - lab.svcPaid[g]));
        const fl = Math.floor(pl.lam);
        if (fl !== H.lvlNote[g]) {
          ctx.reason({ kind: 'needs', actor: { type: 'group', id: `${tables.states.rows[s].id}:${LP.ids[p]}` },
            act: fl > H.lvlNote[g] ? 'up' : 'down', amount: pl.lam,
            because: [{ factor: 'income', value: I }, { factor: 'basket_cost', value: C[Math.min(3, Math.max(0, H.lvlNote[g]))] }] });
          H.lvlNote[g] = fl;
        }
      } else {
        H.budget[g] = 0;
        H.level[g] = pl.lam;
        H.lvlNote[g] = Math.floor(pl.lam);
      }
    }
  }
}

/**
 * postBuys(ctx, book, s, g): each group of s with an order for good g: { type HOUSEHOLDS, id: group, qty <= budget
 * left / price, bid: budget left / qty, cls: Proprietors / Gentry ELITE, others HH }. (Phase 1's owners' order at the
 * capital is gone: the owners' pool spends through its Proprietor and Gentry groups, s.7.)
 */
export function postBuys(ctx, book, s, g) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), nP = LP.nP, nG = world.dims.nGoods, sc = hh(ctx);
  const price = world.markets.price[s * nG + g];
  if (!(price > 0)) return;
  for (let p = 0; p < nP; p++) {
    const G = s * nP + p, want = sc.qG[G * nG + g];
    if (!(want > 0)) continue;
    const left = Math.max(0, world.households.budget[G]);
    const qty = Math.min(want, left / price);
    if (qty > 0) book.addBuy({ type: HOLDER.HOUSEHOLDS, id: G, qty, bid: left / qty, cls: LP.OWNER[p] ? CLS.ELITE : CLS.HH });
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
  const price = world.services.price[s * X.nK + k];
  if (!(price > 0)) return;
  for (let p = 0; p < nP; p++) {
    const G = s * nP + p;
    let want = 0;
    if (k === X.kShop) { for (let i = 0; i < nG; i++) if (X.shopRate[i] > 0) want += sc.got[G * nG + i] * X.shopRate[i]; }
    else want = sc.qK[G * X.nK + k];
    if (!(want > 0)) continue;
    const left = Math.max(0, world.households.budget[G]);
    const qty = Math.min(want, left / price);
    if (qty > 0) book.addBuy({ type: HOLDER.HOUSEHOLDS, id: G, qty, bid: left / qty, cls: LP.OWNER[p] ? CLS.ELITE : CLS.HH });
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
 * (R5), avail (supply this week); month end: mix 10% toward the price^-2 targets, owners' groups' cash above I_g
 * back to OWNERS[n].
 */
export function afterMarket(ctx) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), nP = LP.nP, H = world.households, nS = world.dims.nStates, nG = world.dims.nGoods;
  const X = lookups(tables, LP), nK = X.nK, sc = ctx.scratch.hh, lab = scratchOf(ctx);
  if (sc) {
    for (let G = 0; G < H.heads.length; G++) {
      const heads = H.heads[G];
      H.foodFill[G] = sc.stapleQ[G] > 0 ? Math.min(1, sc.stapleGot[G] / sc.stapleQ[G]) : 1;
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
  for (let s = 0; s < nS; s++) mixStep(world, tables, LP, s, MIX_STEP);
  for (let s = 0; s < nS; s++) {
    const n = world.states.nation[s];
    for (const p of [LP.pr, LP.ge]) {
      if (p < 0) continue;
      const g = s * nP + p, extra = H.cash[g] - lab.ownI[g];
      if (extra > 0) pay(world, HOLDER.HOUSEHOLDS, g, HOLDER.OWNERS, n, extra);
    }
  }
}

/** mixStep(world, tables, LP, s, step): mix += step x (target - mix), target_g = weight x price^-2 / Σ over available goods (s.5.2). */
export function mixStep(world, tables, LP, s, step) {
  const N = LP.needs, H = world.households, nG = world.dims.nGoods, nK = lookups(tables, LP).nK;
  for (const n of N.list) {
    const t = new Float64Array(n.items.length);
    let tot = 0;
    n.items.forEach((it, j) => {
      const ok = j === 0 || (it.kind === 'good' ? H.avail[s * nG + it.idx] > 0 : H.availK[s * nK + it.idx] > 0);
      const pr = it.kind === 'good' ? world.markets.price[s * nG + it.idx] : world.services.price[s * nK + it.idx];
      t[j] = ok && pr > 0 ? it.weight / (pr * pr) : 0;
      tot += t[j];
    });
    n.items.forEach((it, j) => {
      const i = s * N.nSlots + it.slot, target = tot > 0 ? t[j] / tot : 0;
      H.mix[i] += step * (target - H.mix[i]);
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

/** plotGood(tables) -> goods index the plots grow (the staple; -1 if none). */
export const plotGood = (tables) => stapleGood(tables, labourParams(tables));
/** cottagersOf(tables) -> Cottagers' profession index (-1 if none). */
export const cottagersOf = (tables) => labourParams(tables).co;
