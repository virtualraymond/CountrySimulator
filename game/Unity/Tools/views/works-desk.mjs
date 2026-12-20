import { buildAudit } from '../core/finance/buildAudit.js';
import { candidates, investorHold } from '../core/finance/investment.js';
import { baseOf } from '../core/state.js';
import { INFRA_TYPES } from '../core/fiscal/consts.js';
import { buildWeight } from '../core/ai/personality.js';
import { addIntent } from '../core/ai/reasons.js';
import { joblessOf, nid } from '../core/ai/util.js';
import { worksStateBuild, worksNudge, worksConstruction, worksFreight, worksBureaucracy } from '../core/ai/gaps.js';
import { spendS } from '../core/ai/treasury.js';

function inputs({world:w,tables},n,d,all,rng,audit) {
  const G=w.dims.nGoods, states=[], types=[], indices=new Map();
  for(let s=0;s<w.dims.nStates;s++)if(w.states.nation[s]===n)states.push(s);
  const b=Buffer.allocUnsafe(24*G*states.length+36*all.length);
  let p=0;
  const num=x=>{p=b.writeDoubleLE(x,p);};
  const int=x=>{p=b.writeInt32LE(x,p);};
  for(const s of states)for(let g=0;g<G;g++) {
    num(baseOf(w,tables,s,g));
    num(w.markets.pe[s*G+g]);
    num(w.markets.demand[s*G+g]);
  }
  // Share the private investment eligibility rule, while retaining every
  // original candidate for audit records and the later investment nudge.
  for(let i=0;i<all.length;i++) {
    const c=all[i];
    if(investorHold(c))continue;
    if(!indices.has(c.type)) {
      indices.set(c.type,types.length);
      types.push([c.type,buildWeight(d.arch,c.type),INFRA_TYPES.includes(c.type)]);
    }
    int(i);int(c.state);int(indices.get(c.type));
    num(c.perUnit.exp);num(c.perUnit.cost);num(c.perUnit.signal??0);
  }
  const prev=w.ai.intents[n].at(-1);
  return {G,states,types,data:b.toString('base64',0,p),rng:Array.from(rng.s),
    works:w.fiscal?.works?.[n]===1||w.ai.worksOn[n]===1,band:w.ai.band[n],jobless:joblessOf(w,n)??0,
    arch:d.arch,H:d.H,Hf:d.Hf??1,K:d.K,noise:d.a,audit:!!audit,
    previous:prev?.desk==='works'?[prev.target?.id,prev.target?.state]:null,
    stateIds:states.map(s=>tables.states.rows[s]?.id??s)};
}

export function* worksDesk(ctx,n,d,{nudge=true,projects=null,orders=null}={}) {
  const {world:w,tables}=ctx,a=w.ai;
  if(!w.invest)return 1;
  const audit=buildAudit(ctx,n,'ai');
  const all=candidates(ctx,n,n,audit);
  const rng=ctx.rng.stream('ai:'+nid(tables,n));
  const result=yield {phase:'worksDesk',packet:inputs(ctx,n,d,all,rng,audit)};
  rng.s.set(result.rng);
  const best=result.index<0?null:{R:result.score,c:all[result.index]};
  a.planR[n]=result.score;
  a.planType[n]=best?.c.type??null;
  a.planState[n]=best?.c.state??-1;
  if(result.intent) {
    const c=best.c, target={type:'building',id:c.type,state:tables.states.rows[c.state]?.id??c.state};
    addIntent(w,n,{desk:'works',act:'build',target});
  }
  if(projects)yield* projects(ctx,n,'construction');
  else worksConstruction(ctx,n);
  const ordered=orders ? yield* orders(ctx,n,'build',{best,bar:result.bar,audit})
    : worksStateBuild(ctx,n,best,result.bar,audit);
  if(audit) {
    const byIndex=new Map(result.audit.map(row=>[row.index,row]));
    for(let i=0;i<all.length;i++) {
      const c=all[i],row=byIndex.get(i);
      const why=investorHold(c)??row?.why??(ordered?'highest_score_ordered':audit.orderHold??'order_blocked');
      audit.record(c,why,{...row?.score,bar:result.bar},c===best?.c);
    }
    audit.finish();
  }
  if(projects)yield* projects(ctx,n,'bureaucracy');
  else worksBureaucracy(ctx,n);
  if(projects)yield* projects(ctx,n,'freight');
  else worksFreight(ctx,n);
  if(nudge) {
    if(orders)yield* orders(ctx,n,'nudge',{d,all,spend:spendS(w,n)});
    else worksNudge(ctx,n,d,all,spendS(w,n));
  }
  return result.units;
}
