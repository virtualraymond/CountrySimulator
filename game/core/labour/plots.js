// Family plots absorb the jobless (specs/P10-employment.md s.8, owner decisions Q1 and Q5 of 16 Dec 2026).
// A rural state has plot land P0 (su of peasant jobs). The state's plot building is worked by the Cottagers not on their
// own levels (wage workers who reach the plot become Cottagers at once, toPlot; households.onPlot only in the test model
// and old saves, su per group). Plot work counts as work (owner Q1): plot workers are not jobless.
// Arable land, as in V3 (design/buildings-construction.md, Raymond 18 Dec 2026): P0 is the state's arable land no
// agricultural building holds, in plot levels of half a farm level's staff (core/map/land.js, refreshLand weekly). No
// crowding: each peasant makes a fixed output, made = y x min(P, P0); peasants beyond the jobs are unemployed (capPlots).
// Moves: the plot hires the jobless of every profession as Victoria 3's subsistence building does (stage 2f, after hiring):
// up to HIRE_MAX of its full staff a week (00_defines.txt DEFAULT_MAX_HIRING_RATE), no search friction, into its free jobs;
// employed workers quit to a plot paying >= JOB_SWITCH x their wage (owner Q5; at most POACH_MAX of a line a week,
// stage 2d); plot workers take a wage job paying >= JOB_SWITCH x the plot income (hiring source (b), stage 2e).
// No money and no goods move here: plot output is the plot building's (production.plotSell). Victoria 3's subsistence
// buildings with our stockpiles (Raymond 18 Dec 2026): the plot sells all it makes like any seller (unsold stays on its
// shelf), the families buy every need on the market, and each plot worker gets subsistence income (subsistOf), new money
// as in Victoria 3. The plot income hiring and quits compare with a wage (labour.plotWage) is sales + subsistence income.

// DEPEASANTING (docs/ledger/DEPEASANTING.md s.1, s.2, s.4, s.6): a cottage industry (fabric, no inputs) is the plot's second output;
// dues are sold as grain for the Gentry; peasants above P0 (a farm level built on plot land) become jobless; hires from
// the pool move whole families (moveFamilies).

import { HOLDER, pay } from '../money.js';
import { labourParams, P10, DEP, stapleGood, plotYieldDep, plotYieldOf, piWeek, par0OfState } from './params.js';
import { workers } from './market.js';
import { landReformOf, STEP_IDS } from './landReform.js';
import { familyTake, moveGroup, moveLivingConditions } from '../pop/move.js';
import { stepRow } from '../pm.js';
import { salesPlan } from '../production.js';   // (import cycle: read at call time only)
import { hasArable, freeArable, plotLevelStaff } from '../map/land.js';

/** The cottage industry's method row (tools/methods-gen.js COTTAGE: fabric out, no input, per level of Cottagers). */
const COTTAGE_ROW = 'plots.secondary.cottage_spinning';
/** The plot's grain row (tools/methods-gen.js PLOT_GRAIN: Victoria 3's subsistence farm grain, per level of Cottagers). */
const GRAIN_ROW = 'plots.base.subsistence_farming';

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
  L.plotRev = new Float64Array(nS).fill(-1);                      // last week's plot sales per plot worker (-1: none yet)
  L.plotIn = new Float64Array(nS); L.plotOut = new Float64Array(nS);   // su this month (reasons)
  L.plotFull = new Uint8Array(nS);
  L.pAvg = new Float64Array(nS);
  L.emancWeek = new Int32Array(world.dims.nNations).fill(-1); L.lrPrev = new Int8Array(world.dims.nNations).fill(2);
  L.crewLab = new Float64Array(nS);
  L.crewPeas = new Float64Array(nS); L.quotaHit = new Uint8Array(nS);
  const sr = tables.startStates?.rows ?? [];
  for (let s = 0; s < nS; s++) {
    const o = s * nP;
    let hWP = 0;
    for (let p = 0; p < nP; p++) if (LP.WP[p]) hWP += H.heads[o + p];
    const hCo = LP.co >= 0 ? H.heads[o + LP.co] : 0, hFa = LP.fm >= 0 ? H.heads[o + LP.fm] : 0;   // farm people: Peasants + Farmers (Laborers work in towns too)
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
    // plot land: the free arable land on the full map (refreshLand); else the start's P0 (a state without a rural flag
    // but with peasants keeps one plot per peasant)
    L.plotP0[s] = hasArable(tables, s) ? freeArable(world, tables, s) * plotLevelStaff(tables) : rural ? base : wCo;
    // plot yield: the old reference for the test model; else Victoria 3's subsistence grain (plotGrainRate); tables without that
    // row keep y from the start dues so the start income is 1 PI (s.2)
    L.plotYield[s] = LP.test ? plotYieldOf(tables, LP, s) : plotGrainRate(tables) ?? plotYieldDep(tables, LP, s, landReformOf(world, tables, s).dues, cottageStart(tables, s));
    L.pAvg[s] = priceOf(world, tables, s);
    L.plotWage[s] = (1 - landReformOf(world, tables, s).dues) * plotYieldNow(world, tables, s) * L.pAvg[s] + (LP.test ? 0 : cottageStart(tables, s) * piWeek(tables, s)) + subsistOf(world, tables, s);
  }
}

/** refreshLand(world, tables): weekly, before the labour market: P0 = the free arable land in peasant jobs (full map). */
export function refreshLand(world, tables) {
  const L = world.labour;
  if (!L?.plotP0) return;
  const k = plotLevelStaff(tables);
  for (let s = 0; s < world.dims.nStates; s++) if (hasArable(tables, s)) L.plotP0[s] = freeArable(world, tables, s) * k;
}

/** peasantIncome(world, tables, s, avgProd, price) -> (1 - dues) x plot product per worker x staple price + cottage cash + subsistence income (s.2). */
export function peasantIncome(world, tables, s, avgProd, price, dues) {
  return (1 - dues) * avgProd * price + cottageOf(world, tables, s).cash + subsistOf(world, tables, s);
}

/**
 * subsistOf(world, tables, s) -> subsistence income per plot worker a week (Victoria 3 concept_subsistence_output: in-kind
 * income "not paid out from the building's revenue and is not subject to income taxes"). New money (money.issueSubsistence),
 * fixed in money: SUBSIST_PI x 1 PI of the state, x SUBSIST_SERF while the nation's land reform is Serfdom (V3: 3 under
 * Manorialism's corvee labour, 4 otherwise).
 */
export function subsistOf(world, tables, s) {
  const LP = labourParams(tables);
  if (LP.co < 0) return 0;
  const serf = landReformOf(world, tables, s).step === STEP_IDS[0];
  return DEP.SUBSIST_PI * piWeek(tables, s) * (serf ? DEP.SUBSIST_SERF : 1);
}

/**
 * cottageRate(tables) -> fabric per peasant worker (su) a week from the cottage row (tools/methods-gen.js COTTAGE: Victoria 3's
 * subsistence farm, 0.5 fabric per 5,000 peasants a week; the row is per 100 Cottagers a month), or null without the row.
 */
export function cottageRate(tables) {
  const row = tables.methodsteps ? stepRow(tables, COTTAGE_ROW) : null;
  const out = row?.delta.outputs.find((o) => o.good === 'fabric')?.qty, staff = row?.delta.staff?.find((x) => x.profession === 'cottagers')?.qty;
  return out > 0 && staff > 0 ? out / staff * 12 / 52 : null;
}

/**
 * plotGrainRate(tables) -> staple per peasant worker (su) a week at fertility 1 from the plot's grain row (tools/methods-gen.js
 * PLOT_GRAIN: Victoria 3's subsistence farm, 1 grain per 5,000 peasants a week; design/economy-arc.md), or null without the row
 * or when the staple is not its good.
 */
export function plotGrainRate(tables) {
  const row = tables.methodsteps ? stepRow(tables, GRAIN_ROW) : null, g = stapleGood(tables, labourParams(tables));
  const o = row?.delta.outputs[0], staff = row?.delta.staff?.find((x) => x.profession === 'cottagers')?.qty;
  return o && g >= 0 && tables.goods.rows[g].id === o.good && o.qty > 0 && staff > 0 ? o.qty / staff * 12 / 52 : null;
}

/**
 * cottageStart(tables, s) -> the cottage industry's income per peasant worker a week at the state's base prices, in PI: the
 * row's fabric x (fabric - its wool) at the local base (par0); DEP.CASH_PI without the row. The start plot yield leaves room for it.
 */
export function cottageStart(tables, s) {
  const q = cottageRate(tables), g = tables.goods?.index?.get('fabric');
  if (q === null || g === undefined) return DEP.CASH_PI;
  const row = stepRow(tables, COTTAGE_ROW), gW = tables.goods.index.get('wool');
  const cloth = row.delta.outputs.find((o) => o.good === 'fabric').qty, wool = row.delta.inputs.find((o) => o.good === 'wool')?.qty ?? 0;
  const par = par0OfState(tables, s), base = (tables.goods.rows[g].basePrice ?? 1) / par;
  const baseW = wool > 0 && gW !== undefined ? (tables.goods.rows[gW].basePrice ?? 0) / par : 0;
  return q * Math.max(0, base - wool / cloth * baseW) / piWeek(tables, s);
}

/**
 * cottageOf(world, tables, s) -> { q, made, cash, price, wool } (s.4): fabric per free peasant worker a week.
 * The method is the secondary row 'Home spinning and hand weaving' of the plots (TECH-REWORK s.3): fabric out, no wool input any more, the wool
 * valued at the state's market price (own sheep, but the market is what the peasant gives up). A fabric made nets
 * margin = fabric price - wool per cloth x wool price. The row's fabric per worker (cottageRate) is the most they make, as Victoria 3's
 * subsistence farms make a fixed amount per worker (12_subsistence.txt, workforce_scaled); they make only what sells: made = the plot's
 * salesPlan (its fabric sales plus refilling its shelf) up to the row's rate x free peasant workers (Raymond 18 Dec 2026); q = made per
 * worker; cash = q x margin (income per peasant); wool = the wool they use a week.
 * Without the row (old tables): q = 0.1 PI ÷ the base margin and the fabric costs nothing, as before the rework.
 */
export function cottageOf(world, tables, s, plotIndex) {
  const none = { q: 0, made: 0, cash: 0, price: 0, wool: 0 };
  const LP = labourParams(tables);
  if (LP.test || LP.co < 0) return none;
  const g = tables.goods.index.get('fabric');
  if (g === undefined) return none;
  const nG = world.dims.nGoods, i = s * nG + g;
  const price = world.markets.pe[i], base = world.markets.base ? world.markets.base[i] : (tables.goods.rows[g].basePrice ?? 1);
  if (!(price > 0) || !(base > 0)) return none;
  const row = tables.methodsteps ? stepRow(tables, COTTAGE_ROW) : null;
  const gW = tables.goods.index.get('wool'), cloth = row?.delta.outputs.find((o) => o.good === 'fabric')?.qty, wool = row?.delta.inputs.find((o) => o.good === 'wool')?.qty;
  const woolPer = row && gW !== undefined && cloth > 0 && wool > 0 ? wool / cloth : 0;   // wool a cloth uses (0: no row, free fabric)
  const priceW = woolPer > 0 ? world.markets.pe[s * nG + gW] : 0;
  const baseW = woolPer > 0 ? (world.markets.base ? world.markets.base[s * nG + gW] : (tables.goods.rows[gW].basePrice ?? 0)) : 0;
  const margin = price - woolPer * priceW, baseMargin = base - woolPer * baseW;
  if (!(baseMargin > 0)) return none;
  const free = freePeasants(world, tables, s);
  const q0 = cottageRate(tables) ?? DEP.CASH_PI * piWeek(tables, s) / baseMargin;
  // Raymond, 18 Dec 2026: the families spin only what sells (the plot's fabric sales plus refilling its shelf), like every producer
  const plot = plotIndex === undefined ? world.buildings.find((bd) => bd.plot && bd.state === s) : world.buildings[plotIndex];
  const made = plot ? salesPlan(world, tables, plot, g, q0 * free) : q0 * free, q = free > 0 ? made / free : q0;
  return { q, made, cash: q * Math.max(0, margin), price, wool: q * woolPer };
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
  moveLivingConditions(world,gf,gt,h,H.heads[gf],H.heads[gt]);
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
 * landOf(world, tables, s) -> P0 (su): the state's peasant plot jobs. The test model (no methods table) keeps the old max: its peasants are set by the tests and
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
 * absorb(ctx, J): stage 2f, rural states after hiring, crews and servants. J = F64 G of jobless su left. The family plot is
 * Victoria 3's subsistence building: any unemployed pop may be hired there (pop_types/peasants.txt can_always_hire), at most
 * HIRE_MAX of its full staff P0 a week (00_defines.txt DEFAULT_MAX_HIRING_RATE), into its free jobs P0 - P; every jobless
 * profession pro rata. Was an own rule: 10% of the jobless above a 3% search friction a week, which left jobless beside free land.
 */
export function absorb(ctx, J, coOwnS) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), nP = LP.nP, L = world.labour;
  for (let s = 0; s < world.dims.nStates; s++) {
    if (!world.households.rural[s]) continue;
    const o = s * nP, cap = landOf(world, tables, s);
    const room = Math.max(0, cap - plotWorkers(world, tables, s, coOwnS[s]));
    let tot = 0;
    for (let q = 0; q < nP; q++) if (LP.WP[q] && J[o + q] > 0) tot += J[o + q];
    if (!(tot > 0)) continue;
    const k = Math.min(1, Math.min(room, P10.HIRE_MAX * cap) / tot);
    for (let q = 0; q < nP && k > 0; q++) {
      if (!LP.WP[q] || !(J[o + q] > 0)) continue;
      const m = toPlot(ctx, s, q, J[o + q] * k);
      J[o + q] -= m; L.plotIn[s] += m;
    }
    if (tot > room && !L.plotFull[s]) {
      L.plotFull[s] = 1;
      ctx.alert({ kind: 'plots-full', state: tables.states.rows[s].id, amount: cap });
    } else if (tot < room && L.plotFull[s]) L.plotFull[s] = 0;
  }
}

/**
 * capPlots(ctx): the plot holds at most P0 workers (a farm level built on plot land lowers P0): the excess wage workers
 * on the plot go back to the jobless, then the excess peasants become jobless Farm laborers (their families move
 * with them; they look for wage work, another state or the ships). Returns the peasant workers moved.
 */
export function capPlots(ctx) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), nP = LP.nP, H = world.households, L = world.labour;
  let moved = 0;
  if (LP.co < 0 || LP.ha < 0 || LP.test) return 0;
  for (let s = 0; s < world.dims.nStates; s++) {
    const cap = landOf(world, tables, s);
    let over = plotWorkers(world, tables, s, L.coOwnS?.[s] ?? 0) - cap;
    if (!(over > 1e-9)) continue;
    for (let p = 0; p < nP && over > 1e-9; p++) {
      const g = s * nP + p, x = Math.min(over, H.onPlot[g]);
      if (x > 0) { H.onPlot[g] -= x; over -= x; }
    }
    if (over > 1e-9) moved += moveFamilies(ctx, s, LP.co, LP.ha, Math.min(over, freePeasants(world, tables, s)));
  }
  return moved;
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
