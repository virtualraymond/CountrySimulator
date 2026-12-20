import { tools } from '../core/finance/centralbank.js';
import { STANDARD } from '../core/finance/currency.js';
import { issue } from '../core/ai/util.js';
import { aiReason } from '../core/ai/reasons.js';

function inputs({world:w,tables,date},n,d) {
  const a=w.ai,c=w.central,b=w.banks;
  const available=c && tools(w,tables,n);
  if (!available?.rate) return {enabled:false};
  return {
    enabled:true,limit:available.limit,week:w.week,year:date.year,month:date.month,monthEnd:!!date.monthEnd,
    q:Array.from(a.qIn.subarray(n*4,n*4+4)),overrides:a.override?.q?.[n],
    gold:w.nations.standard?.[n]===STANDARD.GOLD,r:d.r,stance:d.stance,
    rateTarget:c.rateTarget[n],rate:c.rate[n],manual:c.manual[n],factor:c.limitFactor[n],
    stuckWeeks:a.stuckWeeks[n],stuck:a.stuck[n],limMonth:a.limMonth[n],
    failures:b?.failures?.[n]??0,noFailUntil:b?.noFailUntil?.[n]??0
  };
}

export function* centralDesk(ctx,n,d) {
  const result=yield {phase:'centralDesk',packet:inputs(ctx,n,d)};
  const a=ctx.world.ai;
  for (const effect of result.effects) {
    if (effect.month!=null) { a.limMonth[n]=effect.month; continue; }
    if (effect.command && !issue(ctx,n,effect.command,effect.args)) continue;
    if (effect.act==='rate_stuck') a.stuck[n]=1;
    aiReason(ctx,n,'central',effect.act,{amount:effect.amount,because:effect.because});
  }
  return result.units;
}
