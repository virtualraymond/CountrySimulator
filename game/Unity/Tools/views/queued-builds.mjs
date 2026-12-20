import { ensureState, shareAllows, privateSiteLevels } from '../core/fiscal/statebuild.js';
import { buildingOpen } from '../core/research/gates.js';
import { legSize, RAIL_TYPE } from '../core/trade/rail.js';
import { CONSTRUCTION } from '../core/finance/construction.js';
import { HOLDER } from '../core/money.js';
import { buildMult } from '../core/politics/principles.js';
import { crewPerUnit, cpCost, matPerUnit, limitRoom, queuedCheck, startSite } from '../core/finance/investment.js';

function priceInputs(w,tables,q) {
  const row=tables.buildings.rows[tables.buildings.index.get(q.type)];
  const materials=matPerUnit(tables,row).map(mt=>{
    const i=q.state*w.dims.nGoods+mt.g;
    return [mt.q,w.invest?.avgPrice?.[i]??w.markets.pe[i]];
  });
  return {crews:crewPerUnit(row),point:cpCost(w,tables,q.state),materials,mult:buildMult(w,q.type,q.state)};
}

function orderInputs(ctx,n,q,F) {
  const {world:w,tables}=ctx;
  if(w.states.nation[q.state]!==n) return {owned:false};
  const automatic=q.ai===1, rail=q.leg>=0, share=shareAllows(ctx,n,q.type);
  const packet={owned:true,automatic,rail,share};
  if(!share) return packet;
  if(!automatic&&!rail) {
    const room=limitRoom(ctx,q.state,q.type);
    packet.room=Number.isFinite(room)?room:null;
    packet.privateLevels=room+1e-9<1?privateSiteLevels(ctx,q.state,q.type):0;
  }
  packet.open=buildingOpen(w,tables,n,q.type);
  if(!packet.open) return packet;
  Object.assign(packet,{forced:!!F.forced[n],pause:F.worksPaused[n],autoPause:!!F.worksAutoPause[n],
    cash:w.nations.treasury[n],size:q.size,legSize:rail?legSize(w,tables,q.leg):1,
    recheck:!!w.invest&&!rail&&q.type!==RAIL_TYPE&&q.type!==CONSTRUCTION&&!q.freight,
    price:priceInputs(w,tables,q)});
  return packet;
}

// Re-read the next order after the new sites exist. A start can change the
// room, the private share and the choices available to the next AI order.
export function* queuedBuilds(ctx,n,{frontOnly=false}={}) {
  const {world:w,tables}=ctx, F=ensureState(w);
  for(let at=0;at<F.queue.length;) {
    const q=F.queue[at];
    if(q.nation!==n||(frontOnly&&!q.front)) { at++; continue; }
    const packet=orderInputs(ctx,n,q,F);
    let result=yield {phase:'queuedBuilds',packet};
    if(result.action==='check') {
      packet.checked=queuedCheck(ctx,n,q);
      result=yield {phase:'queuedBuilds',packet};
    }
    if(result.action==='wait') { at++; continue; }
    if(result.size!=null) q.size=result.size;
    F.queue.splice(at,1);
    if(result.action==='remove') continue;
    const reason={kind:'invest',actor:{type:'nation',id:tables.nations.rows[n]?.id??n},
      act:'state_build_dropped',target:{type:'building',id:q.type},where:{state:q.state},amount:q.size};
    if(result.action==='drop') {
      if(result.factor) reason.because=[{factor:result.factor,value:1}];
    } else if(result.action==='start') {
      reason.act='state_build';
      for(let k=0;k<result.levels;k++) {
        const i=startSite(ctx,{state:q.state,type:q.type,owner:n,ownerType:HOLDER.TREASURY,purpose:'state',
          size:result.each,cost:result.cost,equity:0,loan:0,bank:-1,priority:!!q.priority,leg:q.leg,end:q.end});
        if(q.front) w.sites[i].front=q.front;
        if(k===0) reason.site=i;
      }
      F.stateStarted[n]++;
      reason.because=[{factor:'cost',value:result.total}];
    } else throw Error('Unexpected state construction decision');
    ctx.reason(reason);
  }
}
