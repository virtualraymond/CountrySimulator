import { SECTOR, GAPS, FREIGHT, freeHands } from '../core/ai/gaps.js';
import { constructionNeed } from './construction-need.mjs';
import { carrierNeeds } from './carrier-needs.mjs';
import { BAND } from '../core/ai/score.js';
import { issue, capitalState } from '../core/ai/util.js';
import { aiReason } from '../core/ai/reasons.js';
import { stateSums } from '../core/people.js';
import { bureauOf } from '../core/politics/bureaucracy.js';
import { CONSTRUCTION } from '../core/finance/construction.js';
import { limitRoom, queuedLevels } from '../core/finance/investment.js';
import { RAIL_TYPE } from '../core/trade/rail.js';
import { SB, check } from '../core/fiscal/statebuild.js';

export function* projects(ctx,n,mode) {
  const {world:w,tables}=ctx, F=w.fiscal, band=w.ai.band[n];
  if(!F||w.week<1||band===BAND.SHORT||band===BAND.FREEZE) return false;
  const queue=F.queue??[], own=queue.filter(q=>q.nation===n), sites=(w.sites??[]).filter(x=>!x.done&&!x.abandoned);
  if(own.length>=(mode==='construction'?SB.AI_QUEUE:SB.AI_QUEUE/2)) return false;
  const busy=(s,type)=>own.some(q=>q.state===s&&q.type===type)||sites.some(x=>x.state===s&&x.type===type);
  const rows=[], packet={mode,rows};
  let because;
  if(mode==='construction') {
    const {need,room,staff,person}=yield* constructionNeed(ctx,n);
    if(!need||!room) return false;
    const {want,made}=need, cap=capitalState(w,tables,n);
    const has=new Set();
    for(const b of w.buildings) if(b.type===CONSTRUCTION&&!b.closed&&b.capacity>0)has.add(b.state);
    for(const b of [...queue,...sites]) if(b.type===CONSTRUCTION)has.add(b.state);
    for(let s=0;s<w.dims.nStates;s++) if(w.states.nation[s]===n)
      rows.push({s,capital:s===cap,hands:freeHands(w,tables,s),has:has.has(s),people:(w.households?.pop?.[s]??0)*person});
    Object.assign(packet,{type:CONSTRUCTION,want,made,staff,sector:SECTOR});
    because=[{factor:'construction_wanted',value:want},{factor:'construction_made',value:made}];
  } else if(mode==='bureaucracy') {
    const type='government_offices';
    if(!tables.buildings?.index?.has(type))return false;
    const bu=bureauOf(w,tables,n);
    if(!(bu.balance<0)||!(yield* constructionNeed(ctx,n,true)).room)return false;
    const {heads}=stateSums(w);
    for(let s=0;s<w.dims.nStates;s++) if(w.states.nation[s]===n&&!busy(s,type))rows.push({s,heads:heads[s]});
    Object.assign(packet,{type,balance:bu.balance});
    because=[{factor:'bureaucracy_produced',value:bu.produced},{factor:'bureaucracy_used',value:bu.used},
      {factor:'bureaucracy_short',value:-bu.balance}];
  } else {
    if(!w.legs?.held||!(yield* constructionNeed(ctx,n,true)).room)return false;
    for(const need of (yield* carrierNeeds(ctx,n))) {
      const {s,type}=need;
      if(!busy(s,type))rows.push({...need,room:type===RAIL_TYPE?null:limitRoom(ctx,s,type)-queuedLevels(ctx,s,type)});
    }
    Object.assign(packet,{step:GAPS.FREIGHT_STEP,critical:FREIGHT.CRITICAL});
  }
  if(!rows.length)return false;
  const {orders}=yield {phase:'publicWorks',packet};
  for(const {s,ratio,...order} of orders) {
    const args={state:tables.states.rows[s].id,...order};
    if(check(ctx,n,args)||!issue(ctx,n,'state_build',args))continue;
    aiReason(ctx,n,'works','build',{target:{type:'building',id:args.type,state:args.state},amount:args.size,
      because:because??[{factor:'freight_capacity_ratio',value:ratio},{factor:'priority',value:args.priority?1:0}]});
    return true;
  }
  return false;
}
