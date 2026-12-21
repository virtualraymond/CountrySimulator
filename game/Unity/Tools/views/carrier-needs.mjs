import { HELD, ports } from '../core/trade/legs.js';
import { HOOKS } from '../core/hooks.js';
import { eosMult } from '../core/scale.js';
import { recipeOf } from '../core/production.js';
import { listServices } from '../core/state.js';
import { atS } from '../core/services.js';

export function* carrierNeeds({world:w,tables},n) {
  const states=[], firms=[], services=listServices(tables);
  const indices=['haulage','shipping','railfreight'].map(id=>services.findIndex(row=>row.id===id));
  // Only transfer producers of one of the freight services. Resolve mixed
  // methods and test-model type aliases through the same recipe catalogue.
  for(const b of w.buildings) {
    if((b.into!=null && b.into>=0) || !(b.capacity>0) || w.states.nation[b.state]!==n) continue;
    if(!recipeOf(tables,b).outputs.some(o=>o.item.kind==='service'&&indices.includes(o.item.idx))) continue;
    firms.push({s:b.state,type:b.type,method:b.method,capacity:b.capacity,moth:b.moth??0,
      closed:!!b.closed,mothballed:!!b.mothballed,hold:!!b.hold,
      bloc:HOOKS.blocOut(w,tables,b),scale:eosMult(w,tables,b)});
  }
  const port=ports(w,tables), legs=w.legs;
  for(let s=0;s<w.dims.nStates;s++) if(w.states.nation[s]===n) {
    const demand=indices.map(k=>k<0?0:w.services.demand[atS(w,s,k)]??0);
    states.push([s,...demand,port.levels[s],legs.portUsed?.[s]??0,legs.held?.[s*HELD.N+HELD.port]??0]);
  }
  if(!states.length) return [];
  const {needs}=yield {phase:'carrierNeeds',packet:{states,firms}};
  return needs;
}
