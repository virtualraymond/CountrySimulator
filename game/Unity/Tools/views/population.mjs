import { totalInputs, applyTotals } from './population-totals.mjs';
import { MONTH_WEEKS } from '../core/state.js';
import * as vital from '../core/pop/vital.js';
import * as professions from '../core/pop/professions.js';
import * as migration from '../core/pop/migration.js';
import * as abroad from '../core/pop/abroad.js';
import { fitStaff } from '../core/labour/market.js';
import { populationInputs } from './pop-inputs.mjs';
import { cityInputs, applyCity } from './city.mjs';
import { diseaseInputs, applyDisease } from './disease.mjs';

// Monthly stage 8. The caller yields the population day after all moves,
// reports and accumulator resets, including when population is disabled.
export function* population(ctx) {
  const { world, tables, date } = ctx, Pp = world.pop;
  if (!Pp?.on) return;
  const S = world.dims.nStates, sw = Pp.switch;
  const weeks = MONTH_WEEKS[date.month], mf = weeks * 12 / 52;
  if (date.month === 0) { Pp.lastYear.set(Pp.year); Pp.year.fill(0); }
  // 1. inputs; first month end: freeze the reference values
  const I = yield* populationInputs(ctx);
  const C = applyCity(ctx, yield {phase:'city',packet:cityInputs(ctx, I, mf)});
  if (sw.epidemics) applyDisease(ctx, yield {phase:'disease',packet:diseaseInputs(ctx, C, weeks)});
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
  applyTotals(ctx, yield {phase:'populationTotals',packet:totalInputs(ctx,I,C,mf)}, fitStaff);
}
