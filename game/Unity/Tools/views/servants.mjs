import { labourParams } from '../core/labour/params.js';

// After popWeekly. Transfer only the staple columns of the goods order matrix.
export function servantInputs({world,tables,scratch}) {
  const sc=scratch?.hh;
  if (!sc) return {data:null};
  const {needs}=labourParams(tables), {heads}=world.households, {nGoods}=world.dims;
  const items=needs.list[needs.staple]?.items ?? [];
  const goods=new Set(items.filter(it=>it.kind==='good').map(it=>it.idx));
  const a=new Float64Array(heads.length*(4+goods.size));
  a.set(heads);
  a.set(sc.ds,heads.length);
  a.set(sc.stapleQ,2*heads.length);
  a.set(sc.stapleGot,3*heads.length);
  let pos=4*heads.length;
  for (const k of goods) for (let g=0;g<heads.length;g++) a[pos++]=sc.qG[g*nGoods+k];
  return {data:Buffer.from(a.buffer).toString('base64')};
}

export function applyServants({world,scratch},result) {
  const sc=scratch?.hh;
  if (!sc) return;
  function read(key,size) {
    const bytes=Buffer.from(result[key],'base64');
    if (bytes.length!==size*8) throw Error('Wrong household order size for '+key);
    return new Float64Array(bytes.buffer,bytes.byteOffset,size);
  }
  const want=world.households.svcWant;
  want.set(read('svcWant',want.length));
  sc.unmetStaple=result.unmetStaple==null ? null : read('unmetStaple',world.dims.nStates*world.dims.nGoods);
}
