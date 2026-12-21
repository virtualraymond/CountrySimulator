import { buildAudit } from '../core/finance/buildAudit.js';
import { candidates, investorHold, siteLimit, sitePlan } from '../core/finance/investment.js';
import { cpPrice } from '../core/finance/construction.js';
import { dialsOf } from '../core/ai/personality.js';
import { aiReason } from '../core/ai/reasons.js';
import { check, isStateSite, startOrder, worksPaused } from '../core/fiscal/statebuild.js';

function capacityInputs(ctx,n) {
  const {world:w,tables}=ctx, a=w.ai, override=a.override?.spend?.[n];
  const treasury={preview:true,revenue:w.nations.revenueYear?.[n]??0,cash:w.nations.treasury[n],
    factor:dialsOf(w,tables,n).B,ring:Array.from(a.spendRing.subarray(n*13,n*13+13)),
    weeks:a.spendWeeks??13,override:typeof override==='number'?override:null};
  const sites=[];
  for (const x of w.sites) {
    if (x.done || x.abandoned || w.states.nation[x.state]!==n)continue;
    const gov=isStateSite(x);
    sites.push(+gov,sitePlan(w,tables,x),gov?0:cpPrice(w,tables,x.state),x.cash??0,x.credit??0);
  }
  return {mode:'capacity',treasury,staffed:siteLimit(ctx,n).staffed,
    share:w.politics?w.lawFx?.stateBuild?.[n]??0:0,data:Buffer.from(Float64Array.from(sites).buffer).toString('base64')};
}

// Forecast keys are opaque. Assign dense tokens shared by every candidate
// so native repricing requests follow exactly the book's dependency sets.
function choicesInputs(choices) {
  const ids=new Map(), values=[];
  for (const c of choices) {
    const p=c.place,u=c.perUnit,st=p.staff,keys=c.keys??[];
    values.push(c.state,u.ret,u.hurdle,p.room,+(!!p.own && !!(p.own.ring||p.newLine)),p.own?.ret??0,
      +!!p.moth,p.employ?.share??1,+!!p.employ?.hired,st.prof,st.perCap,st.free,st.pool??0,
      +!!c.reprice,keys.size??keys.length);
    for (const key of keys) {
      if(!ids.has(key))ids.set(key,ids.size);
      values.push(ids.get(key));
    }
  }
  return {mode:'choices',count:choices.length,data:Buffer.from(Float64Array.from(values).buffer).toString('base64')};
}

export function* fillGovernmentNative(ctx,n) {
  const {world:w,tables}=ctx,F=w.fiscal;
  if(!F||!w.invest||w.ai?.autoBuild?.[n]!==1||w.setup?.player!==n||tables.nations.rows[n]?.playable===false||
    worksPaused(w,n)||F.forced[n])return;
  const capacity=yield {phase:'autoBuild',packet:capacityInputs(ctx,n)};
  if(!capacity.open)return;
  const audit=buildAudit(ctx,n,'auto');
  const all=candidates(ctx,n,n,audit);
  const choices=all.filter(c=>c.whole && c.leg===undefined && c.place.room>=1);
  const rejected=audit&&new Map();
  let packet=choicesInputs(choices);
  for(;;) {
    const result=yield {phase:'autoBuild',packet};
    if(result.done)break;
    const best=choices[result.index];
    if(!best) {
      if(audit)for(const c of all)audit.record(c,rejected.get(c)??investorHold(c)??'separate_queue');
      break;
    }
    const {state,type,place}=best, args={state:tables.states.rows[state].id,type,size:1};
    const why=check(ctx,n,args);
    if(why) {
      rejected?.set(best,why);
      place.room=0;
      packet={mode:'reject'};
      continue;
    }
    const site=startOrder(ctx,n,{state,type,size:1},1);
    if(audit)for(const c of all) {
      const reason=rejected.get(c)??(!c.whole||c.leg!==undefined?'separate_queue':investorHold(c));
      audit.record(c,c===best?'best_available_return':reason??(c.perUnit.ret===best.perUnit.ret?'tie':'lower_return'),
        {site},c===best);
    }
    const points=sitePlan(w,tables,w.sites[site]);
    aiReason(ctx,n,'works','build',{target:{type:'building',id:type,state:args.state},amount:1,
      because:[{factor:'expected_return',value:best.perUnit.ret},{factor:'hurdle',value:best.perUnit.hurdle}]});
    all.fc?.add(state,type,1);
    const updates=Buffer.from(result.updates,'base64'),returns=[];
    for (let p=0;p<updates.length;) {
      const c=choices[updates.readInt32LE(p)],flags=updates[p+4];p+=5;
      if(flags&1){c.place.staff.free=updates.readDoubleLE(p);p+=8;}
      if(flags&2){c.place.staff.pool=updates.readDoubleLE(p);p+=8;}
      if(flags&4){
        c.reprice();
        returns.push(c.perUnit.ret,c.place.own?.ret??0);
      }
    }
    place.room-=1;
    packet={mode:'accept',points,data:Buffer.from(Float64Array.from(returns).buffer).toString('base64')};
  }
  audit?.finish();
}
