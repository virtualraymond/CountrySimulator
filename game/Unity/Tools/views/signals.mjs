// Only active private employers consume wage signals. Send each state and
// profession pair once, including its law hook and available affordability data.
import { labourParams, V3_PKG, BASKET_WL } from '../core/labour/params.js';
import { linesOf, pinOf } from '../core/labour/market.js';
import { HOOKS } from '../core/hooks.js';
import { HOLDER } from '../core/money.js';

export function signalInputs({world:w,tables}) {
  const lp=labourParams(tables), h=w.households, buildings=w.buildings;
  const groups=new Int32Array(w.dims.nStates*lp.nP).fill(-1);
  const used=[], ceiling=new Float64Array(groups.length);
  let count=0, p=0;
  let bytes=Buffer.allocUnsafe(1024+buildings.length*160);
  function room(n) {
    if (p+n<=bytes.length) return;
    const larger=Buffer.allocUnsafe(Math.max(p+n,bytes.length*2));
    bytes.copy(larger,0,0,p);
    bytes=larger;
  }
  const num=x=>{p=bytes.writeDoubleLE(x,p);};
  const int=x=>{p=bytes.writeInt32LE(x,p);};
  if (!h.payPackages) {
    for (const cost of V3_PKG) num(cost);
    for (const level of BASKET_WL) bytes[p++]=level;
  }
  for (let b=0;b<buildings.length;b++) {
    const bd=buildings[b];
    if (bd.plot || bd.mothballed || bd.closed || !(bd.capacity>0) || bd.ownerType===HOLDER.TREASURY ||
        tables.buildings?.rows[tables.buildings.index.get(bd.type)]?.public===true) continue;
    const s=bd.state, lines=linesOf(tables,lp,bd), pin=pinOf(w,bd);
    const flags=(typeof pin?.margin==='number'?1:0) | (typeof pin?.reserve==='number'?2:0) | (typeof pin?.rho==='number'?4:0);
    room(73);
    int(b); num(bd.revE??0); num(bd.costE??0); num(bd.cash??0); num(bd.wage??0); num(w.labour.w0Fa?.[s]??0);
    bytes[p++]=flags;
    if (flags&1) num(pin.margin);
    if (flags&2) num(pin.reserve);
    if (flags&4) num(pin.rho);
    int(lines.length);
    for (let i=0;i<lines.length;i++) {
      const x=lines[i], g=s*lp.nP+x.p;
      room(28);
      num(x.lad); num(x.perCap); num(bd.emp?.[i]??0);
      if (groups[g]<0) {groups[g]=used.length;used.push(g);}
      int(groups[g]);
      if (!(flags&4)) ceiling[g]=Math.max(ceiling[g],(bd.wage??0)*x.lad);
    }
    count++;
  }
  const offset=p;
  for (const g of used) {
    room(25);
    num(HOOKS.lawWageFloor(w,Math.floor(g/lp.nP),g%lp.nP)); num(h.rho?.[g]??1); num(h.wlE?.[g]??0);
    if (!(h.payC?.[4*g]>0 && h.wlE?.[g]>0)) { bytes[p++]=0;continue; }
    const saving=h.payS?.[g]??0;
    // For non-negative saving, no employer's spendable pay exceeds the
    // group's highest gross wage. Drop only the suffix entirely above it.
    // Even irregular price curves retain all reachable levels.
    let length=h.payPackages?99:4;
    const costs=h.payPackages??h.payC, start=h.payPackages?g*100+1:g*4;
    if (h.payPackages && saving>=0)
      while (length && costs[start+length-1]>ceiling[g]) length--;
    bytes[p++]=length+1;
    room(16+length*8);
    num(saving); num(h.payB?.[g]??0);
    for (let k=0;k<length;k++) num(costs[start+k]);
  }
  return {count,offset,packages:!!h.payPackages,data:bytes.toString('base64',0,p)};
}

export function applySignals({world,scratch},result) {
  const bytes=Buffer.from(result.data,'base64');
  const rows=scratch.nativeSignals=new Array(world.buildings.length);
  let p=0;
  const num=()=>{const x=bytes.readDoubleLE(p);p+=8;return x;};
  while (p<bytes.length) {
    const b=bytes.readInt32LE(p); p+=4;
    const m=num(),res=num(),rho=num(),Rs=num(),floor=num(),pm=!!bytes[p++];
    rows[b]={sig:{m,res,rho,Rs,pm},floor};
  }
}
