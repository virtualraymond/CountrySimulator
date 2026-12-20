import { LIMIT } from '../core/map/land.js';
import { linesOf } from '../core/labour/market.js';
import { labourParams } from '../core/labour/params.js';

export function* placementLimits({world,tables},local) {
  const lp=world.labour && world.households?.employed ? labourParams(tables) : null;
  const ids=new Map(),types=[],data=[];
  function typeId(type) {
    if (!ids.has(type)) {
      ids.set(type,types.length);
      types.push([String(type),LIMIT[type]??null]);
    }
    return ids.get(type);
  }
  // Do not resolve recipes for discarded records or without a labour model.
  // Each eligible row carries its actual host-local cell and variable staff lines.
  for (const b of local.buildings) {
    const flags=(b.plot?1:0)|(b.closed?2:0)|(b.mothballed?4:0)|(Array.isArray(b.emp)?8:0);
    const t=lp && !(flags&7) && b.capacity>0 ? tables.buildings?.index?.get(b.type) : undefined;
    const lines=t===undefined?[]:linesOf(tables,lp,b);
    data.push(b.state,typeId(b.type),b.capacity??0,flags,b.moth??0,b.hiredWk??-9,
      t===undefined?-1:local.offset[b.state]+t,lines.length);
    for (let i=0;i<lines.length;i++) data.push(lines[i].p,lines[i].perCap,(flags&8)?b.emp[i]??0:0);
  }
  for (const site of local.sites) data.push(site.state,typeId(site.type),site.size,
    (site.done?1:0)|(site.abandoned?2:0)|(site.retool?4:0));
  const packet={week:world.week,cells:lp?local.cells:0,types,buildings:local.buildings.length,
    data:Buffer.from(Float64Array.from(data).buffer).toString('base64')};
  const result=yield {phase:'placementLimits',packet};
  const buf=Buffer.from(result.staff,'base64'),staff=new Map();
  for (let i=0;i<buf.length;i+=13) staff.set(buf.readInt32LE(i),[buf.readDoubleLE(i+4),buf[i+12]===1]);
  const employ=!lp?()=>null:(s,t)=>{
    const pair=staff.get(local.offset[s]+t);
    return pair?{share:pair[0],hired:pair[1]}:null;
  };
  return {employ,used:new Map(result.used)};
}
