import { planDays, compactSites } from '../core/finance/investment.js';
import { startQueued } from '../core/fiscal/statebuild.js';
import { runProgress } from '../core/stages/progress.js';
import { fillGovernment } from '../core/ai/works.js';
import { notePoolIn } from '../core/ai/gaps.js';
import { recordProfits, updatePipeline } from './returns.mjs';
import { siteInputs, applySites } from './sites.mjs';
import { innovationInputs, applyInnovation } from './innovation.mjs';

export function* investmentDays(ctx) {
  const {world:w,date}=ctx;
  if (w.fin) {
    yield* recordProfits(ctx);
    notePoolIn(w);
    applySites(ctx,yield {phase:'sites',packet:siteInputs(ctx)});
    if(w.fiscal?.queue?.length)
      for(let n=0;n<w.dims.nNations;n++) startQueued(ctx,n);
    if(date.monthEnd) for(const label of planDays(ctx)) yield {phase:'day',label};
    const player=w.setup?.player;
    if(w.ai?.autoBuild?.[player]) fillGovernment(ctx,player);
    yield* updatePipeline(ctx);
    if(date.monthEnd && date.month===11) compactSites(ctx);
  } else if(date.monthEnd) {
    yield {phase:'day',label:'early investment'};
    yield {phase:'day',label:'investment'};
  }
  runProgress(ctx);
  if (!date.monthEnd && w.research)
    applyInnovation(ctx,yield {phase:'innovation',packet:innovationInputs(ctx)});
}
