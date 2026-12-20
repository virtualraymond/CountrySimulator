import { labourParams } from '../core/labour/params.js';
import { makeable } from '../core/households.js';

// A bit per cell followed by nonzero orders in market order.
function ordersOf(values) {
  if (!values) return null;
  const length = Math.ceil(values.length/8);
  const bytes = Buffer.allocUnsafe(length + 8*values.length);
  bytes.fill(0,0,length);
  let pos = length;
  for (let i=0;i<values.length;i++) {
    if (values[i]===0) continue;
    bytes[i>>3] |= 1 << (i&7);
    pos = bytes.writeDoubleLE(values[i],pos);
  }
  return bytes.toString('base64',0,pos);
}

export function* householdMix(ctx,snap=false,orders=null) {
  const { world:w, tables } = ctx, { needs } = labourParams(tables);
  if (!snap && !needs.packages && !ctx.date?.monthEnd) return;
  const mix = w.households.mix, target = Buffer.from(mix.buffer,mix.byteOffset,mix.byteLength);
  const owners = Buffer.allocUnsafe(w.dims.nStates*2);
  for (let i=0;i<w.dims.nStates;i++) owners.writeInt16LE(w.states.nation[i],2*i);
  const result = yield { phase:'householdMix', packet:{
    snap, owners:owners.toString('base64'), mix:target.toString('base64'),
    can:Buffer.from(ctx.scratch?.hh?.can ?? makeable(w,tables)).toString('base64'),
    goods:ordersOf(w.markets.sellOrd ?? w.markets.supply),
    services:ordersOf(w.services.sellOrd ?? w.services.supply), orders:ordersOf(orders)
  } };
  const data = Buffer.from(result.data,'base64');
  if (data.length!==target.length) throw Error('Household mix packet size mismatch');
  data.copy(target);
}
