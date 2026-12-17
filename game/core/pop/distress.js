// Distress emigration (DEPEASANTING.md s.7, 17 Dec 2026): peasants (Cottagers) and laborers (Farm Laborers, Hands) leave the
// continent for the overseas world when they sit below the Subsistence standard of living for 8 weeks, or when plots are
// 30% more crowded than at the start (P/P0 > 1.3 / c(start), c = P0 / start peasant workers) in a bad harvest year.
// Up to 0.5% of the group a month, scaled by how far below Subsistence (or by the crowding excess). Heads and their cash
// move, never deleted: heads -> flows.pop EMIG, pop.abroad memories and the pop.distress counter (state x region);
// cash -> the region's purse (world.continent.overseas.purse, HOLDER.OVERSEAS) and the pop.distressCash counter.
// Weekly counter: weekWatch(ctx) (called from vital.famineWeek). Monthly: month(ctx, mf) (called from migration.run).

import { POP, COL, NCOL_FLOW } from './params.js';
import { meta, groupN } from './state.js';
import { takeOut, familyTake } from './move.js';
import { HOLDER } from '../money.js';
import { payAcross } from '../trade/tariffs.js';
import { solOf } from '../people.js';
import { P10 } from '../labour/params.js';
import { regionProspects, yearOf } from './abroad.js';

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

/** Distress constants. */
export const DISTRESS = Object.freeze({
  WEEKS: 8,            // weeks below Subsistence before people leave
  RATE: 0.005,         // share of the group a month at full distress
  CROWD: 1.3,          // plots 30% more crowded than at start
  BAD_HARVEST: 0.80,   // harvest quality x disaster multiplier under this (events/harvest.js HARVEST.FAIL)
  SUBSISTENCE: P10.WL_PER, // Subsistence standard of living = basket 1 = 24.75 levels
});

/** ensure(world, tables): the counters (created on first use so older worlds and saves keep working). */
function ensure(world, tables) {
  const Pp = world.pop, M = meta(tables), S = world.dims.nStates, G = S * M.nP, R = M.nR;
  if (!Pp.subWeeks || Pp.subWeeks.length !== G) Pp.subWeeks = new Uint8Array(G);
  if (!Pp.c0 || Pp.c0.length !== S) Pp.c0 = new Float64Array(S);
  if (!Pp.distress || Pp.distress.length !== S * R) { Pp.distress = new Float64Array(S * R); Pp.distressCash = new Float64Array(S * R); }
  return M;
}

const groupsOf = (M) => [M.co, M.fa, M.ha].filter((p) => p >= 0);

/** weekWatch(ctx): weekly count of weeks each peasant / laborer group sits below Subsistence (reset when it does not). */
export function weekWatch(ctx) {
  const { world, tables } = ctx, Pp = world.pop, H = world.households;
  if (!H?.wl) return;
  const M = ensure(world, tables), S = world.dims.nStates;
  for (let s = 0; s < S; s++) {
    for (const p of groupsOf(M)) {
      const g = s * M.nP + p;
      Pp.subWeeks[g] = groupN(world, g) > 0 && solOf(world, g) < DISTRESS.SUBSISTENCE ? Math.min(255, Pp.subWeeks[g] + 1) : 0;
    }
  }
}

/** badHarvest(world, s): this year's harvest quality of s (times its disaster multiplier) is under 0.80. */
const badHarvest = (world, s) => {
  const H = world.harvest;
  return !!(H?.on && H.q[s] * (H.dMult?.[s] ?? 1) < DISTRESS.BAD_HARVEST);
};

/** crowding(world, M, s) -> P/P0 x c(start) (1 at the start; c0 recorded at the first month); 0 without plots. */
function crowding(world, M, s) {
  const Pp = world.pop, H = world.households, P0 = world.labour?.plotP0?.[s] ?? 0;
  if (!(P0 > 0) || M.co < 0) return 0;
  let P = Pp.n[(s * M.nP + M.co) * 3 + 1];
  if (H.onPlot) for (let q = 0; q < M.nP; q++) if (q !== M.co) P += H.onPlot[s * M.nP + q];
  if (!(Pp.c0[s] > 0) && P > 0) Pp.c0[s] = P0 / P;
  return Pp.c0[s] > 0 ? (P / P0) * Pp.c0[s] : 0;
}

/**
 * month(ctx, mf) -> heads emigrated. Month end, after the moves. Region: the overseas region with the best Hands
 * prospects (none: nobody leaves). Cash per head of the group goes with them to the region's purse.
 */
export function month(ctx, mf) {
  const { world, tables } = ctx, Pp = world.pop, H = world.households;
  if (!H?.wl || !world.continent?.overseas) return 0;
  const M = ensure(world, tables), S = world.dims.nStates, R = M.nR;
  if (!R || M.ha < 0 || !(Pp.ref?.handWage > 0)) return 0;
  const y = yearOf(ctx.date);
  let r = -1, best = 0;
  for (let k = 0; k < R; k++) { const v = regionProspects(world, tables, k, M.ha, y); if (v > best) { best = v; r = k; } }
  if (r < 0) return 0;
  let total = 0;
  for (let s = 0; s < S; s++) {
    const crowd = crowding(world, M, s), bad = badHarvest(world, s);
    for (const p of groupsOf(M)) {
      const g = s * M.nP + p, work = Pp.n[g * 3 + 1];
      if (!(work > 0)) continue;
      let scale = 0;
      if (Pp.subWeeks[g] >= DISTRESS.WEEKS) scale = clamp(1 - solOf(world, g) / DISTRESS.SUBSISTENCE, 0, 1);
      if (p === M.co && bad && crowd > DISTRESS.CROWD) scale = Math.max(scale, clamp(crowd / DISTRESS.CROWD - 1, 0, 1));
      if (!(scale > 0)) continue;
      const N = groupN(world, g), cash = Math.max(0, H.cash[g]);
      const take = familyTake(world, g, DISTRESS.RATE * scale * mf * work);
      const t = takeOut(world, g, take), Mv = t[0] + t[1] + t[2];
      if (!(Mv > 0)) continue;
      const amount = N > 0 ? cash * Mv / N : 0;
      if (amount > 0) payAcross(ctx, HOLDER.HOUSEHOLDS, g, HOLDER.OVERSEAS, r, amount);
      world.flows.pop[s * NCOL_FLOW + COL.EMIG] += Mv;
      const k = s * R + r;
      Pp.abroad[k] += Mv; Pp.abroad5[k] += Mv; Pp.abroad10[k] += Mv;
      Pp.distress[k] += Mv; Pp.distressCash[k] += amount;
      ctx.reason({ kind: 'migrate', actor: { type: 'state', id: tables.states.rows[s].id }, act: 'distress',
        target: { type: 'region', id: M.regions[r].id }, amount: Mv,
        because: [{ factor: 'below_subsistence', value: scale }, { factor: 'weeks_below', value: Pp.subWeeks[g] }, { factor: 'crowding', value: crowd }] });
      total += Mv;
    }
  }
  return total;
}
