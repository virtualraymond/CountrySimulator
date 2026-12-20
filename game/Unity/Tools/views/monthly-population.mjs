import { totalInputs, applyTotals } from './population-totals.mjs';
import { MONTH_WEEKS } from '../core/state.js';
import { vitalInputs, applyVital } from './vital.mjs';
import { emigration } from './emigration.mjs';
import { professionInputs,applyProfessions } from './professions.mjs';
import { migrationPlans } from './migration-plans.mjs';
import { migrationLimitInputs, applyMigrationLimits } from './migration-limits.mjs';
import { immigrationInputs,applyImmigration } from './immigration.mjs';
import { distressInputs,applyDistress } from './distress.mjs';
import { fitStaff } from '../core/labour/market.js';
import { populationInputs } from './pop-inputs.mjs';
import { cityInputs, applyCity } from './city.mjs';
import { diseaseInputs, applyDisease } from './disease.mjs';

// Monthly stage 8. The caller yields the population day after all moves,
// reports and accumulator resets, including when population is disabled.
export function* population(ctx) {
  const { world, date } = ctx, Pp = world.pop;
  if (!Pp?.on) return;
  const S = world.dims.nStates, sw = Pp.switch;
  const weeks = MONTH_WEEKS[date.month], mf = weeks * 12 / 52;
  if (date.month === 0) { Pp.lastYear.set(Pp.year); Pp.year.fill(0); }
  // 1. inputs; first month end: freeze the reference values
  const I = yield* populationInputs(ctx);
  const C = applyCity(ctx, yield {phase:'city',packet:cityInputs(ctx, I, mf)});
  if (sw.epidemics) applyDisease(ctx, yield {phase:'disease',packet:diseaseInputs(ctx, C, weeks)});
  if (sw.vital) applyVital(ctx,yield {phase:'vital',packet:vitalInputs(ctx,I,C,mf)});
  if (sw.professions) applyProfessions(ctx,yield {phase:'professions',packet:professionInputs(ctx,I,mf)});
  // 6. moves: internal + between nations, emigration -> out-cap -> moves in dense order
  const {LW,exits} = yield* migrationPlans(ctx,I,mf);
  ctx.scratch.popBerthUsed = new Float64Array(S);
  const berth = yield* emigration(ctx,I,mf,LW,exits);
  applyMigrationLimits(ctx,exits,yield {phase:'migrationLimits',packet:migrationLimitInputs(ctx,exits,mf)});
  // 7. immigration, returns, remittances
  if (sw.overseas) {
    applyDistress(ctx,yield {phase:'distress',packet:distressInputs(ctx,mf)});
    const left = Float64Array.from(berth, (b, s) => b - ctx.scratch.popBerthUsed[s]);
    applyImmigration(ctx,left,yield {phase:'immigration',packet:immigrationInputs(ctx,I,mf,date,left)});
  }
  applyTotals(ctx, yield {phase:'populationTotals',packet:totalInputs(ctx,I,C,mf)}, fitStaff);
}
