import { labourParams } from '../core/labour/params.js';
import { makeable } from '../core/households.js';

// A bit per cell followed by nonzero values in market order.
function packed(values) {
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

export function* householdMix(ctx,snap=false) {
  const { world:w, tables } = ctx, { needs } = labourParams(tables);
  if (!snap && !needs.packages && !ctx.date?.monthEnd) return;
  const mix = w.households.mix, target = Buffer.from(mix.buffer,mix.byteOffset,mix.byteLength);
  const result = yield { phase:'householdMix', packet:{
    snap, mix:target.toString('base64'),
    can:Buffer.from(ctx.scratch?.hh?.can ?? makeable(w,tables)).toString('base64'),
    goodsPrices:packed(w.markets.pe ?? w.markets.price), goodsBase:packed(w.markets.base),
    servicePrices:packed(w.services.pe ?? w.services.price), serviceBase:packed(w.services.base)
  } };
  const data = Buffer.from(result.data,'base64');
  if (data.length!==target.length) throw Error('Household mix packet size mismatch');
  data.copy(target);
}
