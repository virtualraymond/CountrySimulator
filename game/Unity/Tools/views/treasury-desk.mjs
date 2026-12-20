import { BAND, BAND_IDS } from '../core/ai/score.js';
import { issue, joblessOf } from '../core/ai/util.js';
import { aiReason } from '../core/ai/reasons.js';
import { capOf } from '../core/fiscal/budget.js';
import { trackBudget, budgetOrders } from './budget-desk.mjs';

export function* treasuryDesk(ctx,n,d,{works=true,lend=true,tariff='campaign',preview=false}={}) {
  const w=ctx.world, a=w.ai, F=w.fiscal, N=w.nations, override=a.override?.spend?.[n];
  const packet={preview,revenue:N.revenueYear?.[n]??0,cash:N.treasury[n],factor:d.B,
    ring:Array.from(a.spendRing.subarray(n*13,n*13+13)),weeks:a.spendWeeks??13,
    override:typeof override==='number'?override:null,phase:w.banks?.phase?.[n]??null,
    jobless:joblessOf(w,n),on:!!a.worksOn[n],enabled:!!F?.works[n],forced:!!F?.forced[n],
    repay:d.repay,surplus:a.surplusWeeks[n],short:a.shortWeeks[n],works:works&&!!F,
    isAI:!!a.isAI?.[n],service:N.serviceYear?.[n]??0,hold:!!a.worksHold?.[n],
    duration:a.worksWeeks[n],threshold:d.worksOn,lag:d.lag,k:d.k,cap:F?capOf(w,n):0};
  const result=yield {phase:'treasuryDesk',packet};
  const {lo,hi,S,st,cash,pace,keep}=result;
  if(preview) return st;
  a.bandLo[n]=lo; a.bandHi[n]=hi; a.bandS[n]=S;
  if(st!==a.band[n]) {
    const was=a.band[n];
    a.band[n]=st;
    aiReason(ctx,n,'treasury',st===BAND.FREEZE?'freeze':'band',{target:{type:'band',id:BAND_IDS[st]},amount:cash,
      because:[{factor:'cash',value:cash},{factor:'band_low',value:lo},{factor:'band_high',value:hi},
        {factor:'spend_week',value:S},{factor:'was',value:BAND_IDS[was]}]});
  }
  a.surplusWeeks[n]=result.surplus;
  a.shortWeeks[n]=result.short;
  if(!F) return 1;
  if(pace!==a.repayPace[n] || (pace>0&&keep!==a.repayKeep[n])) {
    const args=pace>0?{pace,keep}:{pace:0};
    if(issue(ctx,n,'set_repay',args)) {
      a.repayPace[n]=pace;
      a.repayKeep[n]=args.keep??0;
      aiReason(ctx,n,'treasury','repay_pace',{amount:pace,because:[{factor:'good_year',value:result.good?1:0},
        {factor:'phase',value:packet.phase},{factor:'keep_weeks',value:args.keep??0},{factor:'jobless',value:packet.jobless}]});
    }
  }
  yield* trackBudget(ctx,n);
  if(result.stop) issue(ctx,n,'set_works',{on:false});
  if(result.duration!=null) {
    const {level}=result, {on}=packet;
    if(result.restart) issue(ctx,n,'set_works',{on:true,level});
    if(a.worksHold) a.worksHold[n]=+result.hold;
    a.worksWeeks[n]=result.duration;
    if(result.change && issue(ctx,n,'set_works',on?{on:false}:{on:true,level})) {
      a.worksOn[n]=on?0:1;
      a.worksWeeks[n]=0;
      if(on&&st===BAND.FREEZE&&a.worksHold) a.worksHold[n]=1;
      aiReason(ctx,n,'treasury',on?'works_off':'works_on',{amount:on?0:level,
        because:[{factor:'jobless',value:packet.jobless},{factor:'threshold',value:on ? .055 : d.worksOn},
          {factor:'service_revenue',value:result.ratio??Infinity},{factor:'weeks_held',value:d.lag},
          {factor:'slump_response',value:d.k}]});
    }
  }
  yield* budgetOrders(ctx,n,d,{S,hi,cash,st},lend,tariff==='direct',tariff==='off');
  return 1;
}
