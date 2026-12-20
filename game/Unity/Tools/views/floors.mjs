import { initLegs } from '../core/trade/legs.js';
import { RUNNING_COST_SERVICES, serviceIndex } from '../core/services.js';
import { recipeOf } from '../core/production.js';

function encode(values) {
  const data=Float64Array.from(values);
  return Buffer.from(data.buffer).toString('base64');
}

export function floorInputs({world:w,tables}) {
  if (!w.services.floor) initLegs(w,tables);
  const services=RUNNING_COST_SERVICES.map(id=>serviceIndex(tables,id)).filter(k=>k>=0);
  const types=[], index=new Map(), rows=[];
  for (const b of w.buildings) {
    if (!(b.capacity>0)) continue;
    const recipe=recipeOf(tables,b);
    if (!index.has(recipe)) {
      const active=recipe.outputs.some(o=>o.item.kind==='service' && services.includes(o.item.idx));
      index.set(recipe,active?types.length:-1);
      if (active) types.push({type:b.type,method:recipe.id});
    }
    const i=index.get(recipe);
    if (i>=0) rows.push(i,b.state,b.capacity);
  }
  return {services,types,rows:encode(rows),states:w.dims.nStates,wages:encode(w.labour.wage),
    prices:encode(w.markets.price),local:encode(w.services.price),bases:encode(w.services.base)};
}

export function applyFloors({world:w},result) {
  const data=Buffer.from(result,'base64');
  if (data.length!==w.services.floor.length*8) throw Error('Unexpected freight floor size');
  for(let i=0;i<w.services.floor.length;i++) {
    const value=data.readDoubleLE(i*8);
    if (!Number.isNaN(value)) w.services.floor[i]=value;
  }
}
