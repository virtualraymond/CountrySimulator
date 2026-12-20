import { HOLDER, pay } from '../core/money.js';
import { SB, ensureState, privateSiteLevels } from '../core/fiscal/statebuild.js';
import { limitRoom, queuedLevels } from '../core/finance/investment.js';
import { buildingOpen } from '../core/research/gates.js';
import { isFixedType } from '../core/trade/centre.js';
import { RAIL_TYPE, linesOn, legsAt } from '../core/trade/rail.js';

function siteRow(w,x,i) {
  return {i,state:x.state,type:x.type,size:x.size,cash:x.cash,age:x.age,owner:x.owner,
    nation:w.states.nation[x.state],treasury:x.ownerType===HOLDER.TREASURY,purpose:x.purpose,
    gone:!!(x.done||x.abandoned),retool:!!x.retool};
}

export function* constructionOrders(ctx,cmd) {
  const {world:w,tables}=ctx,f=w.fiscal,a=cmd.args??{},n=tables.nations.index.get(cmd.nation);
  const packet={kind:cmd.kind,nation:cmd.nation,fiscal:!!f,week:w.week,state:a.state,type:a.type};
  if (f && n!==undefined) {
    if (cmd.kind==='state_site_cancel') {
      Object.assign(packet,{site:a.site,started:a.started,all:!!a.all});
      const selected=w.sites?.[a.site];
      if (Number.isInteger(a.site) && selected) {
        packet.selected=siteRow(w,selected,a.site);
        if (a.all) {
          packet.related=[];
          w.sites.forEach((x,i)=>{
            if (x.state===selected.state && x.type===selected.type) packet.related.push(siteRow(w,x,i));
          });
        }
      }
    } else {
      // Preserve the actual queue indices even with other nations interleaved.
      packet.own=[];
      f.queue?.forEach((q,i)=>{
        if (q.nation===n) packet.own.push({i,type:q.type,state:q.state,size:q.size,front:!!q.front});
      });
      if (cmd.kind==='state_build') {
        const s=typeof a.state==='number'?a.state:tables.states.index.get(a.state);
        Object.assign(packet,{owner:w.states.nation[s],states:w.dims.nStates,ai:cmd.src==='ai',
          front:!!a.front,priority:!!a.priority,serial:f.frontSerial??0,freight:!!a.freight,
          size:a.size,defaultSize:SB.DEFAULT_SIZE,leg:a.leg});
        if (packet.owner===n && tables.buildings?.index?.has(a.type)) {
          packet.fixed=isFixedType(a.type);
          packet.open=buildingOpen(w,tables,n,a.type);
          packet.rail=a.type===RAIL_TYPE && linesOn(w,tables);
          if (!packet.rail && packet.open && !packet.fixed) {
            const room=limitRoom(ctx,s,a.type);
            if (room!==Infinity) Object.assign(packet,{room,private:privateSiteLevels(ctx,s,a.type),queued:queuedLevels(ctx,s,a.type)});
          }
        }
      } else Object.assign(packet,{index:a.index,dir:a.dir});
    }
  }
  let r=yield {phase:'constructionOrders',packet};
  if (r.observeRail!==undefined) {
    // leg observations can initialize old saves. A rejected order must not do that.
    packet.legs=legsAt(w,tables,r.observeRail).map(({leg,end,gap,want})=>({leg,end,gap,want}));
    r=yield {phase:'constructionOrders',packet};
  }
  if (r.ensure) ensureState(w);
  if (r.alert) { ctx.alert(r.alert); return; }
  if (r.remove!==undefined) f.queue.splice(r.remove,1);
  if (r.reorder) {
    const entries=r.reorder.map(i=>f.queue[i]);
    packet.own.forEach(({i},k)=>{ f.queue[i]=entries[k]; });
  }
  if (r.item) {
    if (r.item.front!==undefined) f.frontSerial=r.item.front;
    if (r.before!==undefined) f.queue.splice(r.before,0,r.item);
    else f.queue.push(r.item);
  }
  for (const [i,back] of r.cancel??[]) {
    if (back>0) pay(w,HOLDER.SITE,i,HOLDER.TREASURY,r.n,back);
    const site=w.sites[i];
    site.done=site.abandoned=site.cancelled=true;
  }
  if (r.reason) ctx.reason(r.reason);
}
