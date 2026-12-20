import { desktopPlanDays } from '../core/finance/investment.js';
import { queuedBuilds } from './queued-builds.mjs';
import { weeklyProgress } from './weekly-progress.mjs';
import { fillGovernmentNative } from './auto-build.mjs';
import { poolIncome, compact } from './owner-planning.mjs';
import { recordProfits, updatePipeline } from './returns.mjs';
import { siteInputs, applySites } from './sites.mjs';
import { innovationInputs, applyInnovation } from './innovation.mjs';

export function* investmentDays(ctx) {
  const {world:w,date}=ctx;
  if (w.fin) {
    yield* recordProfits(ctx);
    yield* poolIncome(w);
    applySites(ctx,yield {phase:'sites',packet:siteInputs(ctx)});
    if(w.fiscal?.queue?.length)
      for(let n=0;n<w.dims.nNations;n++) yield* queuedBuilds(ctx,n);
    if(date.monthEnd) yield* desktopPlanDays(ctx);
    const player=w.setup?.player;
    if(w.ai?.autoBuild?.[player]) yield* fillGovernmentNative(ctx,player);
    yield* updatePipeline(ctx);
    if(date.monthEnd && date.month===11) yield* compact(ctx);
  } else if(date.monthEnd) {
    yield {phase:'day',label:'early investment'};
    yield {phase:'day',label:'investment'};
  }
  yield* weeklyProgress(ctx);
  if (!date.monthEnd && w.research)
    applyInnovation(ctx,yield {phase:'innovation',packet:innovationInputs(ctx)});
}
