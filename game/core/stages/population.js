// Stage 8, population (month end), and the stage-5 popWeekly step: specs/P4-population.md s.4 (Reconcile block wins).
//   initShape (= initPopShape): createWorld, after P4-labour's initShape.   initPop(world, tables, rng): createSim
//   (skipped with createSim({ pop: false }): pop.on stays 0 and nothing below runs).
//   popWeekly(ctx): stage 5 after households.afterMarket: famine counters, month accumulators.
//   runPopulation(ctx): stage 8 at month end, in the s.4 order:
//     1 inputs (+ pins; first month end: freeze pop.ref)  2 city  3 disease (switch epidemics)  4 vital (switch vital)
//     5 professions (switch professions)  6 migration plan (switch migration) + emigration (switch overseas) ->
//     out-cap -> moves  7 immigration, returns, remittances (switch overseas)  8 expectations (+ year-end literacy)
//     9 totals (households.heads / adults, pop.month, pop.year), accumulators zeroed.

import { MONTH_WEEKS } from '../state.js';
import { initPopShape, initPop as initPopState, meta, syncTotals } from '../pop/state.js';
import { COL, NCOL_FLOW, NCOL_MONTH } from '../pop/params.js';
import * as inputs from '../pop/inputs.js';
import * as city from '../pop/city.js';
import * as disease from '../pop/disease.js';
import * as vital from '../pop/vital.js';
import * as professions from '../pop/professions.js';
import * as migration from '../pop/migration.js';
import * as abroad from '../pop/abroad.js';
import * as expect from '../pop/expect.js';
import { legGraph } from '../trade/legs.js';
import { fitStaff } from '../labour/market.js';

function nationArg(ctx, cmd) {
  const n = ctx.tables.nations.index.get(cmd.nation);
  if (n === undefined) { ctx.alert({ kind: 'command-rejected', command: cmd.kind, code: 'unknown_nation' }); return -1; }
  return n;
}

/** Commands (s.11; R8: popLaw dropped, laws change through P5-politics). They set flags only. */
export const COMMANDS = {
  /** quarantine { on }: port quarantine of the nation (cholera seeding x (1 - 0.8)). */
  quarantine(ctx, cmd) { const n = nationArg(ctx, cmd); if (n >= 0) ctx.world.nations.quarantine[n] = cmd.args?.on ? 1 : 0; },
  /** consent { on }: Gentry's consent decree (cottagers and farmers may leave under Tied to the land). */
  consent(ctx, cmd) { const n = nationArg(ctx, cmd); if (n >= 0) ctx.world.nations.consent[n] = cmd.args?.on ? 1 : 0; },
};

/** initShape(world, tables): P4-population's world shape (zero people). */
export function initShape(world, tables) { initPopShape(world, tables); }

/** initPop(world, tables, rng): start people (createSim, pop on). */
export function initPop(world, tables, rng) { initPopState(world, tables, rng); city.seedCity(world, tables); }

/** popWeekly(ctx): famine counters and the month fed sum; Lodging sold, traffic and port use accumulators. */
export function popWeekly(ctx) {
  const { world, tables } = ctx, Pp = world.pop;
  if (!Pp?.on) return;
  vital.famineWeek(ctx);
  const M = meta(tables), S = world.dims.nStates;
  if (M.lodging >= 0) for (let s = 0; s < S; s++) Pp.lodgAcc[s] += world.services.sold[s * M.nK + M.lodging];
  const L = world.legs;
  if (L) {
    const G = legGraph(tables), nm = G.n > 0 ? L.used.length / G.n : 0;
    for (let l = 0; l < G.n; l++) {
      let u = 0;
      for (let k = 0; k < nm; k++) u += L.used[l * nm + k];
      Pp.trafficAcc[G.from[l]] += u; Pp.trafficAcc[G.to[l]] += u;
    }
    for (let s = 0; s < S; s++) { Pp.trafficAcc[s] += L.portUsed[s]; Pp.portAcc[s] += L.portUsed[s]; }
  }
  Pp.weeksAcc += 1;
}

/** freezeRef: pop.ref at the first month end (continent people-weighted real income per head; Hands-weighted Hands
 *  wage x par). */
function freezeRef(world, tables, I) {
  const M = meta(tables), Pp = world.pop, S = world.dims.nStates, P = M.nP, n = Pp.n;
  let inc = 0, N = 0, hw = 0, hN = 0;
  for (let s = 0; s < S; s++) {
    const pn = world.nations.par?.[world.states.nation[s]] ?? 1;
    for (let p = 0; p < P; p++) {
      const g = s * P + p, Ng = n[g * 3] + n[g * 3 + 1] + n[g * 3 + 2];
      inc += Ng * I.realIncome[g]; N += Ng;
      if (p === M.ha) { hw += Ng * I.wage[g] * pn; hN += Ng; }
    }
  }
  Pp.ref.income = N > 0 ? inc / N : 0;
  Pp.ref.handWage = hN > 0 ? hw / hN : 0;
  Pp.ref.set = 1;
}

/** runPopulation(ctx): month-end population (stage 8), s.4 order. */
export function runPopulation(ctx) {
  const { world, tables, date } = ctx, Pp = world.pop;
  if (!Pp?.on) return;
  const S = world.dims.nStates, sw = Pp.switch;
  const weeks = MONTH_WEEKS[date.month], mf = weeks * 12 / 52;
  if (date.month === 0) { Pp.lastYear.set(Pp.year); Pp.year.fill(0); }
  // 1. inputs; first month end: freeze the reference values
  const I = inputs.read(ctx);
  I.first = !Pp.ref.set;
  if (I.first) freezeRef(world, tables, I);
  // 2-5
  const C = city.update(ctx, I, mf);
  if (sw.epidemics) disease.month(ctx, C, mf, weeks);
  if (sw.vital) vital.month(ctx, I, C, mf);
  if (sw.professions) professions.month(ctx, I, mf);
  // 6. moves: internal + between nations, emigration -> out-cap -> moves in dense order
  const LW = migration.landWeeks(world, tables);
  const berth = abroad.berths(world, tables, mf);
  ctx.scratch.popBerthUsed = new Float64Array(S);
  const exits = [];
  if (sw.migration) exits.push(...migration.plan(ctx, I, mf, LW));
  if (sw.overseas) { abroad.decay(world, mf); exits.push(...abroad.planOut(ctx, I, mf, LW, date, berth)); }
  migration.run(ctx, exits, mf, date);
  // 7. immigration, returns, remittances
  if (sw.overseas) {
    const left = Float64Array.from(berth, (b, s) => b - ctx.scratch.popBerthUsed[s]);
    abroad.inflow(ctx, I, mf, date, left);
  }
  // 8. expectations (+ year-end literacy, R6)
  expect.month(ctx, I, mf, date);
  // 9. totals, report rows, accumulators
  syncTotals(world);
  fitStaff(ctx);                                                    // P10: staff stocks never above the people
  const fl = world.flows.pop;
  for (let s = 0; s < S; s++) {
    for (let c = 0; c < NCOL_FLOW; c++) {
      Pp.month[s * NCOL_MONTH + c] = fl[s * NCOL_FLOW + c];
      Pp.year[s * NCOL_FLOW + c] += fl[s * NCOL_FLOW + c];
    }
    Pp.month[s * NCOL_MONTH + COL.SLUM] = C.Pr[s] > 0 ? C.Ps[s] / C.Pr[s] : 0;
  }
  Pp.fedSum.fill(0); Pp.lodgAcc.fill(0); Pp.trafficAcc.fill(0); Pp.portAcc.fill(0);
  Pp.weeksAcc = 0;
}
