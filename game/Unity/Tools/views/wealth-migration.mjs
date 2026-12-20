import {encodeValue,decodeValue} from '../saves/codec.js';
import {P10,V3_PKG} from '../core/labour/params.js';

export function wealthMigrationInputs(world) {
  const h=world.households,p10=world.labour?.p10;
  if (!h?.wl || (p10!==1 && p10!==2)) return null;
  const wl=Array.isArray(h.wl) ? Float64Array.from(h.wl) : h.wl;
  return encodeValue({p10,wl,notes:!!h.lvlNote,pkg:V3_PKG,min:P10.WL_MIN,max:P10.WL_MAX});
}

export function applyWealthMigration(world,result) {
  const h=world.households,{wl,lvlNote,p10}=decodeValue(result);
  // Write through the existing columns, preserving references and any trailing notes.
  for (let i=0;i<wl.length;i++) {
    h.wl[i]=wl[i];
    if (lvlNote) h.lvlNote[i]=lvlNote[i];
  }
  world.labour.p10=p10;
}
