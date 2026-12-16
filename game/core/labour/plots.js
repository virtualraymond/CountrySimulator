// Family plots absorb the jobless (specs/P10-employment.md s.8, owner decisions Q1 and Q5 of 16 Dec 2026).
// A rural state has plot land P0 (su). The state's plot building is worked by the Cottagers not on their own levels
// plus the wage workers on the plot (households.onPlot, su per group; they stay in their profession). Plot work counts
// as work (owner Q1): plot workers are not jobless. Output has diminishing returns above P0:
// made = y x (P <= P0 ? P : P0 x sqrt(P / P0)); each worker's share of it is onPlot_g / P (Cottagers: their free workers).
// Moves: the jobless reach a plot at PLOT_RATE of the excess over the search friction a week (stage 2f, after hiring);
// employed workers quit to a plot paying >= JOB_SWITCH x their wage (owner Q5; at most POACH_MAX of a line a week,
// stage 2d); plot workers take a wage job paying >= JOB_SWITCH x the plot income (hiring source (b), stage 2e).
// No money and no goods move here: plot output is the plot building's (production.plotSell). Owner rule 3 (16 Dec
// 2026, reference subsistence): the families eat what they grow and nothing is sold; the surplus spoils. So the plot
// income that hiring and quits compare with a wage (labour.plotWage) is the food eaten per plot worker, in kind.

import { labourParams, P10, stapleGood } from './params.js';
import { workers } from './market.js';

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
    if (typeof row.rural === 'boolean') rural = row.rural && LP.co >= 0;
    const st = sr.find((r) => r.id === row.id);
    if (st) { if (typeof st.rural === 'boolean') rural = st.rural && LP.co >= 0; if (typeof st.plotP0 === 'number') base = st.plotP0; }
    else if (rural && !(base > 0)) base = P10.PLOT_BASE * wWP;
    H.rural[s] = rural ? 1 : 0;
    L.plotP0[s] = rural ? base : 0;
    L.plotWage[s] = plotYieldNow(world, tables, s) * priceOf(world, tables, s);   // setBudgets: food eaten per worker
  }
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
  return g < 0 ? 0 : world.markets.price[s * world.dims.nGoods + g];
}

/**
 * landOf(world, tables, s) -> P0 (su): the state's plot land; Cottagers always work their own land, so P0 is at least
 * the Cottager workers of now (own reading of s.8.1: a non-rural state has no land for wage workers, P0 = W_co, and a
 * Cottager group that grows keeps the old constant returns).
 */
export function landOf(world, tables, s) {
  const LP = labourParams(tables);
  const wco = LP.co >= 0 ? workers(world, LP, s, LP.co) : 0;
  return Math.max(wco, world.labour.plotP0?.[s] ?? 0);
}

/** plotWorkers(world, tables, s, coOwn) -> P = free Cottager workers + Σ onPlot (su). */
export function plotWorkers(world, tables, s, coOwn) {
  const LP = labourParams(tables), H = world.households, nP = LP.nP;
  let P = LP.co >= 0 ? Math.max(0, workers(world, LP, s, LP.co) - coOwn) : 0;
  if (H.onPlot) for (let p = 0; p < nP; p++) P += H.onPlot[s * nP + p];
  return P;
}

/** effLand(P, P0) -> the plot's working size: P up to P0, then P0 x sqrt(P / P0) (diminishing returns, s.8.3). */
export const effLand = (P, P0) => (P <= P0 ? P : P0 > 0 ? P0 * Math.sqrt(P / P0) : 0);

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
      const m = mv[q] * k;
      H.onPlot[o + q] += m; J[o + q] -= m; L.plotIn[s] += m;
    }
    if (k < 1 && !L.plotFull[s]) {
      L.plotFull[s] = 1;
      ctx.alert({ kind: 'plots-full', state: tables.states.rows[s].id, amount: cap });
    } else if (k >= 1 && L.plotFull[s] && P + tot < cap) L.plotFull[s] = 0;
  }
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
