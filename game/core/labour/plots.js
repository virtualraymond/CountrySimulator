// Family plots absorb the jobless (specs/P10-employment.md s.8, owner decisions Q1 and Q5 of 16 Dec 2026).
// A rural state has plot land P0 (su). The state's plot building is worked by the Cottagers not on their own levels
// (wage workers who reach the plot become Cottagers at once, toPlot; households.onPlot only in the test model and old
// saves, su per group). Plot work counts
// as work (owner Q1): plot workers are not jobless. Output has diminishing returns above P0:
// made = y x (P <= P0 ? P : P0 x sqrt(P / P0)); each worker's share of it is onPlot_g / P (Cottagers: their free workers).
// Moves: the jobless reach a plot at PLOT_RATE of the excess over the search friction a week (stage 2f, after hiring);
// employed workers quit to a plot paying >= JOB_SWITCH x their wage (owner Q5; at most POACH_MAX of a line a week,
// stage 2d); plot workers take a wage job paying >= JOB_SWITCH x the plot income (hiring source (b), stage 2e).
// No money and no goods move here: plot output is the plot building's (production.plotSell). Owner rule 3 (16 Dec
// 2026, reference subsistence): the families eat what they grow and nothing is sold; the surplus spoils. So the plot
// income that hiring and quits compare with a wage (labour.plotWage) is the food eaten per plot worker, in kind.

// DEPEASANTING (docs/ledger/DEPEASANTING.md s.1, s.2, s.4, s.5, s.6): plot land is P0 only (peasants crowd it with the
// wage workers parked on it); peasant income plotWage = (1 - dues) x plot product per worker x the 13-week staple price
// + cottage cash; a cottage industry (fabric, no inputs) is the plot's second output; dues are sold as grain for the
// Gentry; Homesteading opens spare land; peasants above PLOT_CAP x P0 after an enclosure cut become jobless; hires from
// the pool move whole families (moveFamilies).

import { HOLDER, pay } from '../money.js';
import { labourParams, P10, DEP, stapleGood, plotYieldDep, plotYieldOf, piWeek } from './params.js';
import { workers } from './market.js';
import { landReformOf } from './landReform.js';
import { familyTake, moveGroup } from '../pop/move.js';
import { stepRow } from '../pm.js';

/** The cottage industry's method row (tools/methods-gen.js COTTAGE: wool in, cloth out, per level of Cottagers). */
const COTTAGE_ROW = 'plots.secondary.cottage_spinning';

/** Start mix by archetype (DEPEASANTING s.1): peasant share of people, c = P0 / start peasant workers, towns share. */
export const ARCH_MIX = Object.freeze({
  teeming_empire: { peas: 0.70, c: 0.50, towns: 0.12 },
  granary_crown: { peas: 0.65, c: 0.60, towns: 0.15 },
  planters_republic: { peas: 0.55, c: 0.65, towns: 0.12 },
  bullion_state: { peas: 0.55, c: 0.65, towns: 0.18 },
  frontier_union: { peas: 0.50, c: 1.30, towns: 0.15 },
  lyceum_realm: { peas: 0.45, c: 0.75, towns: 0.22 },
  merchant_admiralty: { peas: 0.40, c: 0.75, towns: 0.25 },
  forge_kingdom: { peas: 0.35, c: 0.80, towns: 0.28 },
  counting_house_republic: { peas: 0.25, c: 0.90, towns: 0.35 },
  unclaimed: { peas: 0.85, c: 1.50, towns: 0.05 },
});
/** archMixOf(tables, s) -> the ARCH_MIX row of state s's nation (the unclaimed nation by id), or null. */
export function archMixOf(tables, s) {
  const n = tables.nations?.index?.get(tables.states.rows[s].nation), r = n === undefined ? null : tables.nations.rows[n];
  return r ? (ARCH_MIX[r.archetype] ?? ARCH_MIX[r.id] ?? null) : null;
}

/** initPlots(world, tables): rural flag and plot land per state from the start heads (s.8.1); onPlot 0; plotWage. */
export function initPlots(world, tables) {
  const LP = labourParams(tables), nP = LP.nP, nS = world.dims.nStates, H = world.households, L = world.labour;
  H.onPlot = new Float64Array(nS * nP);
  H.onPlotS = new Float64Array(nS);
  H.rural = new Uint8Array(nS);
  L.plotP0 = new Float64Array(nS);
  L.plotWage = new Float64Array(nS);
  L.plotIn = new Float64Array(nS); L.plotOut = new Float64Array(nS);   // su this month (reasons)
  L.plotFull = new Uint8Array(nS);
  L.pAvg = new Float64Array(nS); L.spareLand = new Float64Array(nS); L.p0Start = new Float64Array(nS);
  L.emancWeek = new Int32Array(world.dims.nNations).fill(-1); L.lrPrev = new Int8Array(world.dims.nNations).fill(2);
  L.crewLab = new Float64Array(nS);
  L.fabD0 = new Float64Array(nS); L.crewPeas = new Float64Array(nS); L.quotaHit = new Uint8Array(nS);
  const sr = tables.startStates?.rows ?? [];
  for (let s = 0; s < nS; s++) {
    const o = s * nP;
    let hWP = 0;
    for (let p = 0; p < nP; p++) if (LP.WP[p]) hWP += H.heads[o + p];
    const hCo = LP.co >= 0 ? H.heads[o + LP.co] : 0, hFa = LP.fa >= 0 ? H.heads[o + LP.fa] : 0;
    let rural = LP.co >= 0 && hCo + hFa > 0 && hCo + hFa >= P10.RURAL_SHARE * (hCo + hWP);
    let wWP = 0;
    for (let p = 0; p < nP; p++) if (LP.WP[p]) wWP += workers(world, LP, s, p);
    let base = rural ? P10.PLOT_BASE * wWP : 0;
    const row = tables.states.rows[s];
    const wCo = LP.co >= 0 ? workers(world, LP, s, LP.co) : 0, mix = LP.test ? null : archMixOf(tables, s);
    if (typeof row.rural === 'boolean') rural = row.rural && LP.co >= 0;
    const st = sr.find((r) => r.id === row.id);
    if (st) { if (typeof st.rural === 'boolean') rural = st.rural && LP.co >= 0; if (typeof st.plotP0 === 'number') base = st.plotP0; }
    else if (mix && wCo > 0) { rural = true; base = mix.c * wCo; }       // no frozen start: c x the start peasant workers (s.1)
    else if (rural && !(base > 0)) base = P10.PLOT_BASE * wWP;
    H.rural[s] = rural ? 1 : 0;
    // plot land is P0 only (s.0): a state without a rural flag but with peasants keeps one plot per peasant (c = 1)
    L.plotP0[s] = rural ? base : wCo;
    L.p0Start[s] = L.plotP0[s];
    const nat = tables.nations.rows[tables.nations.index.get(row.nation)];
    L.spareLand[s] = nat && (nat.archetype === 'frontier_union' || nat.id === 'unclaimed') ? DEP.SPARE_MULT * L.plotP0[s] : 0;
    // plot yield: the old reference for the test model; else y from c and the start dues so the start income is 1 PI (s.2)
    L.plotYield[s] = LP.test ? plotYieldOf(tables, LP, s)
      : plotYieldDep(tables, LP, s, wCo > 0 && L.plotP0[s] > 0 ? L.plotP0[s] / wCo : 1, landReformOf(world, tables, s).dues);
    L.pAvg[s] = priceOf(world, tables, s);
    const avg = wCo > 0 ? plotYieldNow(world, tables, s) * effLand(wCo, L.plotP0[s]) / wCo : plotYieldNow(world, tables, s);
    L.plotWage[s] = (1 - landReformOf(world, tables, s).dues) * avg * L.pAvg[s] + (LP.test ? 0 : DEP.CASH_PI * piWeek(tables, s));
  }
}

/** peasantIncome(world, tables, s, avgProd, price) -> (1 - dues) x plot product per worker x staple price + cottage cash (s.2). */
export function peasantIncome(world, tables, s, avgProd, price, dues) {
  return (1 - dues) * avgProd * price + cottageOf(world, tables, s).cash;
}

/**

 * cottageOf(world, tables, s) -> { q, made, cash, price, taper, wool } (s.4): fabric per free peasant worker a week.
 * The method is the secondary row 'Home spinning and hand weaving' of the plots (TECH-REWORK s.3): wool in, cloth out, the wool
 * valued at the state's market price (own sheep, but the market is what the peasant gives up). A cloth made nets
 * margin = fabric price - wool per cloth x wool price. q = 0.1 PI ÷ the base margin x taper (full at 60% of the base margin,
 * zero at 40%: it loses to the mill as soon as cloth falls), the state's total capped at 60% of its start fabric demand
 * (labour.fabD0); made = q x free peasant workers; cash = q x margin (income per peasant); wool = the wool they use a week.
 * Without the row (old tables) the fabric costs nothing, as before the rework.
 */
export function cottageOf(world, tables, s) {
  const none = { q: 0, made: 0, cash: 0, price: 0, taper: 0, wool: 0 };
  const LP = labourParams(tables);
  if (LP.test || LP.co < 0) return none;
  const g = tables.goods.index.get('cloth');
  if (g === undefined) return none;
  const nG = world.dims.nGoods, i = s * nG + g, L = world.labour;
  const price = world.markets.pe[i], base = world.markets.base ? world.markets.base[i] : (tables.goods.rows[g].basePrice ?? 1);
  if (!(price > 0) || !(base > 0)) return none;
  const row = tables.methodsteps ? stepRow(tables, COTTAGE_ROW) : null;
  const gW = tables.goods.index.get('wool'), cloth = row?.delta.outputs.find((o) => o.good === 'cloth')?.qty, wool = row?.delta.inputs.find((o) => o.good === 'wool')?.qty;
  const woolPer = row && gW !== undefined && cloth > 0 && wool > 0 ? wool / cloth : 0;   // wool a cloth uses (0: no row, free fabric)
  const priceW = woolPer > 0 ? world.markets.pe[s * nG + gW] : 0;
  const baseW = woolPer > 0 ? (world.markets.base ? world.markets.base[s * nG + gW] : (tables.goods.rows[gW].basePrice ?? 0)) : 0;
  const margin = price - woolPer * priceW, baseMargin = base - woolPer * baseW;
  if (!(baseMargin > 0)) return none;
  const taper = Math.max(0, Math.min(1, (margin / baseMargin - DEP.TAPER_LO) / (DEP.TAPER_HI - DEP.TAPER_LO)));
  const free = freePeasants(world, tables, s);
  const q0 = DEP.CASH_PI * piWeek(tables, s) / baseMargin;
  const cap = DEP.CAP_SHARE * (L.fabD0?.[s] ?? 0);
  const q = (free > 0 ? Math.min(q0, cap / free) : q0) * taper;
  return { q, made: q * free, cash: q * Math.max(0, margin), price, taper, wool: q * woolPer };
}

/** freePeasants(world, tables, s) -> peasant workers on the plot: Cottagers not on their own levels and not on a construction site (su). */
export function freePeasants(world, tables, s) {
  const LP = labourParams(tables);
  if (LP.co < 0) return 0;
  return Math.max(0, workers(world, LP, s, LP.co) - (world.labour.coOwnS?.[s] ?? 0) - (world.labour.crewPeas?.[s] ?? 0));
}

/**
 * moveFamilies(ctx, s, from, to, wk) -> workers moved: wk workers of profession `from` change to profession `to` with
 * their families (the group's workers-to-heads ratio: heads and the children and old move with the working-age).
 * Cash moves with the heads (pay HOUSEHOLDS to HOUSEHOLDS). With the people on (pop.on) the ages move by familyTake.
 */
export function moveFamilies(ctx, s, from, to, wk) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), nP = LP.nP, H = world.households;
  if (!(wk > 0) || from === to) return 0;
  const gf = s * nP + from, gt = s * nP + to;
  if (world.pop?.on && world.pop.n.length === H.heads.length * 3) {
    const take = familyTake(world, gf, wk / LP.PW[from]);
    return moveGroup(ctx, gf, gt, take) > 0 ? wk : 0;
  }
  const Wf = workers(world, LP, s, from);
  if (!(Wf > 0)) return 0;
  const f = Math.min(1, wk / Wf), h = H.heads[gf] * f, amount = Math.max(0, H.cash[gf]) * f;
  if (amount > 0) pay(world, HOLDER.HOUSEHOLDS, gf, HOLDER.HOUSEHOLDS, gt, amount);
  H.heads[gf] -= h; H.heads[gt] += h;
  return Wf * f;
}

/** plotYieldNow(world, tables, s) -> staple per plot su per week (plotYield x fertility x mods.output). */
export function plotYieldNow(world, tables, s) {
  const LP = labourParams(tables), g = stapleGood(tables, LP);
  if (g < 0) return 0;
  const f = world.states.fertility ? world.states.fertility[s] : (tables.states.rows[s].farmYield ?? tables.states.rows[s].fertility ?? 1);
  return world.labour.plotYield[s] * f * world.mods.output[s * world.dims.nGoods + g];
}

/** priceOf(world, tables, s) -> the local staple price (plot food is valued in kind at it; no dues: nothing is sold). */
function priceOf(world, tables, s) {
  const g = stapleGood(tables, labourParams(tables));
  return g < 0 ? 0 : world.markets.pe[s * world.dims.nGoods + g];
}

/**
 * landOf(world, tables, s) -> P0 (su): the state's plot land, and nothing else (DEPEASANTING s.2: peasants crowd it, no
 * max with their workers). The test model (no methods table) keeps the old max: its peasants are set by the tests and
 * scenarios after the start, with no start mix to seed land from.
 */
export function landOf(world, tables, s) {
  const P0 = world.labour.plotP0?.[s] ?? 0, LP = labourParams(tables);
  return LP.test && LP.co >= 0 ? Math.max(workers(world, LP, s, LP.co), P0) : P0;
}

/** plotWorkers(world, tables, s, coOwn) -> P = free Cottager workers + Σ onPlot (su). */
export function plotWorkers(world, tables, s, coOwn) {
  const LP = labourParams(tables), H = world.households, nP = LP.nP;
  let P = LP.co >= 0 ? Math.max(0, workers(world, LP, s, LP.co) - coOwn - (world.labour.crewPeas?.[s] ?? 0)) : 0;   // peasants on a site give up the plot share (s.6)
  if (H.onPlot) for (let p = 0; p < nP; p++) P += H.onPlot[s * nP + p];
  return P;
}

/** effLand(P, P0) -> the plot's working size: P up to P0, then P0 x sqrt(P / P0) (diminishing returns, s.8.3). */
export const effLand = (P, P0) => (P <= P0 ? P : P0 > 0 ? P0 * Math.sqrt(P / P0) : 0);

/**
 * toPlot(ctx, s, q, x) -> workers moved: x workers of profession q start working the state's family plot. Whoever works
 * a subsistence plot is a Peasant (V3: a pop's type is the job it holds; Raymond 18 Dec 2026), so they become Cottagers
 * with their families at once. The test model (no start mix, scenarios set onPlot) keeps them on onPlot in their profession.
 */
export function toPlot(ctx, s, q, x) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), H = world.households;
  if (!(x > 0)) return 0;
  if (LP.co < 0 || LP.test || q === LP.co) { H.onPlot[s * LP.nP + q] += x; return x; }
  return moveFamilies(ctx, s, q, LP.co, Math.min(x, workers(world, LP, s, q)));
}

/**
 * absorb(ctx, J): stage 2f (s.8.2), rural states after hiring, crews and servants. J = F64 G of jobless su left.
 * move_q = PLOT_RATE x max(0, J_q - PLOT_FRICTION x W_q), scaled down to the room under PLOT_CAP x P0.
 */
export function absorb(ctx, J, coOwnS) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), nP = LP.nP, H = world.households, L = world.labour;
  for (let s = 0; s < world.dims.nStates; s++) {
    if (!H.rural[s]) continue;
    const o = s * nP, P0 = landOf(world, tables, s), cap = P10.PLOT_CAP * P0;
    const P = plotWorkers(world, tables, s, coOwnS[s]);
    let tot = 0;
    const mv = new Float64Array(nP);
    for (let q = 0; q < nP; q++) {
      if (!LP.WP[q]) continue;
      mv[q] = P10.PLOT_RATE * Math.max(0, J[o + q] - P10.PLOT_FRICTION * workers(world, LP, s, q));
      tot += mv[q];
    }
    if (!(tot > 0)) continue;
    const k = P + tot > cap ? Math.max(0, cap - P) / tot : 1;
    for (let q = 0; q < nP; q++) {
      if (!(mv[q] > 0)) continue;
      const m = toPlot(ctx, s, q, mv[q] * k);
      J[o + q] -= m; L.plotIn[s] += m;
    }
    if (k < 1 && !L.plotFull[s]) {
      L.plotFull[s] = 1;
      ctx.alert({ kind: 'plots-full', state: tables.states.rows[s].id, amount: cap });
    } else if (k >= 1 && L.plotFull[s] && P + tot < cap) L.plotFull[s] = 0;
  }
}

/**
 * capPlots(ctx): the plot holds at most PLOT_CAP x P0 workers (an enclosure cut lowers P0, s.5): the excess wage workers
 * on the plot go back to the jobless, then the excess peasants become jobless Farm laborers (their families move
 * with them; they look for wage work, another state or the ships). Returns the peasant workers moved.
 */
export function capPlots(ctx) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), nP = LP.nP, H = world.households, L = world.labour;
  let moved = 0;
  if (LP.co < 0 || LP.fa < 0 || LP.test) return 0;
  for (let s = 0; s < world.dims.nStates; s++) {
    const cap = P10.PLOT_CAP * landOf(world, tables, s);
    let over = plotWorkers(world, tables, s, L.coOwnS?.[s] ?? 0) - cap;
    if (!(over > 1e-9)) continue;
    for (let p = 0; p < nP && over > 1e-9; p++) {
      const g = s * nP + p, x = Math.min(over, H.onPlot[g]);
      if (x > 0) { H.onPlot[g] -= x; over -= x; }
    }
    if (over > 1e-9) moved += moveFamilies(ctx, s, LP.co, LP.fa, Math.min(over, freePeasants(world, tables, s)));
  }
  return moved;
}

/**
 * homestead(ctx): month end, Homesteading only (s.5): in a state with spare land (frontier_union and unclaimed: 3 x the
 * start P0) P0 grows by HOME_MONTH of the spare land a month while P > HOME_LOAD x P0 (the plot is full).
 */
export function homestead(ctx) {
  const { world, tables } = ctx;
  const L = world.labour;
  if (!L.spareLand) return;
  for (let s = 0; s < world.dims.nStates; s++) {
    if (!(L.spareLand[s] > 0) || !landReformOf(world, tables, s).homestead) continue;
    const P = plotWorkers(world, tables, s, L.coOwnS?.[s] ?? 0);
    if (!(P > DEP.HOME_LOAD * L.plotP0[s])) continue;
    const d = DEP.HOME_MONTH * L.spareLand[s];
    L.plotP0[s] += d; L.spareLand[s] -= d;
  }
}

/**
 * settle(ctx): month end: wage workers still parked on the family plot (saves from before 18 Dec 2026; toPlot makes
 * them Peasants on arrival now) become Peasants (Cottagers) with their families, all at once (Raymond 18 Dec 2026: who
 * works a subsistence plot is a Peasant). The plot's workers P do not change (onPlot falls, free Cottagers rise by the
 * same). Returns workers moved.
 */
export function settle(ctx) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), nP = LP.nP, H = world.households;
  if (LP.co < 0 || LP.test || !H.onPlot) return 0;
  let moved = 0;
  for (let s = 0; s < world.dims.nStates; s++) {
    for (let p = 0; p < nP; p++) {
      const g = s * nP + p;
      if (p === LP.co || !(H.onPlot[g] > 1e-9)) continue;
      const x = Math.min(H.onPlot[g], workers(world, LP, s, p));
      const m = moveFamilies(ctx, s, p, LP.co, x);
      if (m > 0) { H.onPlot[g] = Math.max(0, H.onPlot[g] - m); moved += m; }
    }
  }
  return moved;
}

/** sumPlots(world): households.onPlotS[s] = Σ_p onPlot. */
export function sumPlots(world, nP) {
  const H = world.households;
  for (let s = 0; s < H.onPlotS.length; s++) {
    let t = 0;
    for (let p = 0; p < nP; p++) t += H.onPlot[s * nP + p];
    H.onPlotS[s] = t;
  }
}
