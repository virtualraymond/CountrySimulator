import {FIRM,levelOf,ownerOf} from '../core/finance/firms.js';
import {HOLDER} from '../core/money.js';
import {expectedWeek,linesOf} from '../core/labour/market.js';
import {labourParams} from '../core/labour/params.js';

export function* reopenLevels(ctx,n,cands) {
  const {world:w,tables}=ctx,buildings=[];
  for(let id=0;id<w.buildings.length;id++) {
    const bd=w.buildings[id];
    if(!bd.mothballed && !(bd.moth>0))continue;
    buildings.push({id,host:w.states.nation[bd.state]??-1,state:bd.state,type:bd.type,capacity:bd.capacity??0,
      closed:!!bd.closed,plot:!!bd.plot,hold:!!bd.hold,all:!!bd.mothballed,moth:bd.moth??0,
      level:levelOf(tables,bd,FIRM.REOPEN_LEVEL)});
  }
  const candidates=(cands??[]).map(c=>[c.state,c.type]);
  const {actions}=yield {phase:'reopenLevels',packet:{nation:n,candidates,buildings}};
  for(const [b,index,amount,left,share] of actions) {
    const bd=w.buildings[b],c=index<0?null:cands[index];
    bd.mothballed=false;
    if(left>0)bd.moth=left;else delete bd.moth;
    if(Array.isArray(bd.emp)&&w.labour?.wage) {
      const e=expectedWeek(w,tables,bd,linesOf(tables,labourParams(tables),bd),bd.wage);
      bd.revE=e.rev*share;bd.costE=e.cost*share;bd.opened=w.week;
    }
    bd.lossWeeks=0;
    const own=ownerOf(w,bd);
    const because=c?[{factor:'expected_return',value:c.perUnit.ret},{factor:'hurdle',value:c.perUnit.hurdle}]:[];
    because.push({factor:'mothballed',value:left});
    ctx.reason({kind:'default',actor:{type:own.type===HOLDER.TREASURY?'nation':'owners',id:tables.nations.rows[own.id].id},
      act:'reopen',target:{type:'building',id:bd.id},amount,because});
  }
}
