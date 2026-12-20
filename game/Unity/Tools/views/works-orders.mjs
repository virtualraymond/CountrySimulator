import { check, isStateSite } from '../core/fiscal/statebuild.js';
import { checkNudge, ensureLevies, fullSubsidyOf } from '../core/fiscal/levies.js';
import { siteLimit } from '../core/finance/investment.js';
import { legSize } from '../core/trade/rail.js';
import { HOLDER } from '../core/money.js';
import { buildWeight } from '../core/ai/personality.js';
import { aiReason } from '../core/ai/reasons.js';
import { mainGood, issue } from '../core/ai/util.js';

function* build(ctx,n,{best,bar,audit}) {
  if(!best)return false;
  const {world:w,tables}=ctx, c=best.c, u=c.perUnit, place=c.place, staff=place?.staff;
  const rail=c.leg!==undefined;
  const queued=(w.fiscal.queue??[]).some(q=>q.nation===n);
  let sites=0;
  for(const x of w.sites??[])if(isStateSite(x)&&w.states.nation[x.state]===n)sites++;
  // Unlimited room and free labour can be Infinity, so preserve them as doubles.
  const values=Float64Array.of(best.R,bar,c.scale,u.ret,u.hurdle,c.maxSize??Infinity,
    place?.room??Infinity,staff?.perCap??0,staff?.free??0,rail?legSize(w,tables,c.leg)||1:1);
  const packet={mode:'build',band:w.ai.band[n],queued,sites,cp:siteLimit(ctx,n).cp,
    rail,whole:!!c.whole,capped:c.maxSize!==undefined,staffed:staff?.prof>=0,
    data:Buffer.from(values.buffer).toString('base64')};
  const result=yield {phase:'worksOrders',packet};
  function denied(why) {if(audit && why)audit.orderHold=why;return false;}
  if(result.size==null)return denied(result.why);
  const args={state:tables.states.rows[c.state].id,type:c.type,size:result.size};
  if(rail)args.leg=tables.legs.rows[c.leg].id;
  const why=check(ctx,n,args);
  if(why)return denied(why);
  if(!issue(ctx,n,'state_build',args))return denied('order_rejected');
  aiReason(ctx,n,'works','build',{target:{type:'building',id:c.type,state:args.state},amount:args.size,
    because:[{factor:'benefit_ratio',value:best.R},{factor:'bar',value:bar},{factor:'cost_unit',value:u.cost}]});
  return true;
}

function nudgeInputs({world:w,tables},n,{d,all,spend}) {
  const f=ensureLevies(w), types=[], index=new Map(), floor=w.ai.tw?.floor;
  const mine=new Set(f.nudges.filter(x=>x.nation===n).map(x=>x.type));
  const full=new Set(fullSubsidyOf(w,n));
  function typeId(type) {
    if(!index.has(type)) {
      index.set(type,types.length);
      types.push([type,buildWeight(d.arch,type),mine.has(type),full.has(type)]);
    }
    return index.get(type);
  }
  const entries=[];
  for(const c of all)entries.push(typeId(c.type),c.perUnit.hurdle,c.perUnit.ret,c.perUnit.signal);
  for(const b of w.buildings) {
    if(!index.has(b.type)||b.closed||w.states.nation[b.state]!==n||(b.ownerType??HOLDER.OWNERS)!==HOLDER.OWNERS)continue;
    entries.push(index.get(b.type),b.acct?.revenue??0);
  }
  const sites=new Set();
  if(floor)for(const s of w.sites??[]) {
    if(s.done||s.abandoned||s.retool||s.owner!==n||(s.ownerType??HOLDER.OWNERS)!==HOLDER.OWNERS)continue;
    sites.add(s.type);
  }
  const licences=[];
  for(const type of sites) {
    const good=mainGood(tables,{type});
    if(good>=0)licences.push([typeId(type),floor[n*w.dims.nGoods+good]]);
  }
  return {mode:'nudge',band:w.ai.band[n],types,licences,spend,count:all.length,
    data:Buffer.from(Float64Array.from(entries).buffer).toString('base64')};
}

export function* orders(ctx,n,mode,options) {
  if(!ctx.world.fiscal)return false;
  if(mode==='build')return yield* build(ctx,n,options);
  const packet=nudgeInputs(ctx,n,options);
  const result=yield {phase:'worksOrders',packet};
  // Check each proposal against live player rules. A rejected subsidy can
  // still fall through to a licence. Stop after the first accepted command.
  for(const {args,amount,because} of result.proposals) {
    if(checkNudge(ctx,n,args)||!issue(ctx,n,'nudge',args))continue;
    aiReason(ctx,n,'works','nudge',{target:{type:'building',id:args.type},amount,because});
    return true;
  }
  return false;
}
