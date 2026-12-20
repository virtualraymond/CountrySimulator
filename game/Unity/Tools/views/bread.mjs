import { UNREST } from '../core/politics/consts.js';

// Read the ring before the new prices are pushed at the end of politics.
export function* breadFlagsNative({world:w,tables},pin) {
  const count=w.dims.nStates, grain=tables.goods.index.get('grain')??-1;
  const stride=grain<0?1:2+UNREST.GRAIN_RING;
  const input=new Float64Array(count*stride);
  for (let s=0;s<count;s++) {
    input[s*stride]=pin.bread[s];
    if (grain<0 || pin.bread[s]>=0) continue;
    input[s*stride+1]=w.markets.price[s*w.dims.nGoods+grain];
    input.set(w.politics.grainRing.subarray(s*UNREST.GRAIN_RING,(s+1)*UNREST.GRAIN_RING),s*stride+2);
  }
  const packet={count,grain,data:Buffer.from(input.buffer).toString('base64')};
  const result=yield {phase:'bread',packet};
  return Uint8Array.from(Buffer.from(result.data,'base64'));
}
import { NG } from '../core/politics/consts.js';
import { ensureTurmoil, SRC_R, SRC_L } from '../core/politics/unrest.js';
import { profInfo } from '../core/politics/inputs.js';
import { reliefJobless } from '../core/fiscal/socialSecurity.js';
import { foodBonus } from '../core/pop/starve.js';

function unrestInputs({world:w,tables,scratch},pin) {
  const p=w.politics, h=w.households, S=w.dims.nStates, N=w.dims.nNations;
  const chunks=[];
  function add(column) {
    const a=column instanceof Float64Array?column:Float64Array.from(column);
    chunks.push(Buffer.from(a.buffer,a.byteOffset,a.byteLength));
  }
  // Welfare and public health remain owned by the existing institution hooks.
  const nations=new Float64Array(N*6);
  for (let n=0;n<N;n++) nations.set([w.nations.policing?.[n]??0,w.security?.police?.size[n]??0,
    reliefJobless(w,n),foodBonus(w,n),p.governance?.[n]??0,p.legitimacy?.[n]??50],6*n);
  add(nations);
  for (const a of [w.states.nation,pin.unrestFix,p.unrest,p.turmoilTax,p.revAcc,p.evAcc,p.eventsByHead,p.movementAcc,
    p.previousMood,pin.heads,pin.expected,p.rad,p.loy,p.headsPrev,p.solPrev,p.fired]) add(a);
  const optional=[h.wl,w.health?.solAdd,h.fE,scratch?.localSupport];
  for (const a of optional) if (a)add(a);

  // Preserve JS integer-key iteration and distinguish a present empty row
  // (no surviving origin) from an absent row (the original group).
  for (const g in p.origins) {
    const row=p.origins[g];
    if (!row) continue;
    const ids=Object.keys(row);
    const bytes=Buffer.allocUnsafe(8+ids.length*12);
    bytes.writeInt32LE(+g,0);
    bytes.writeInt32LE(ids.length,4);
    for (let i=0;i<ids.length;i++) {
      bytes.writeInt32LE(+ids[i],8+12*i);
      bytes.writeDoubleLE(row[ids[i]],12+12*i);
    }
    chunks.push(bytes);
  }
  const mods=p.mods.filter(m=>m.field==='stateTaxMult' && m.state>=0 && m.state<S && m.until>w.week)
    .map(m=>[m.state,m.mult]);
  return {S,N,P:pin.nP,NG,peasant:profInfo(tables).cottagers,history:p.historyStart!=null,
    optional:optional.map(Boolean),mods,data:Buffer.concat(chunks).toString('base64')};
}

export function* unrestNative(ctx,pin) {
  const {world:w,tables}=ctx, p=w.politics, S=w.dims.nStates, P=pin.nP;
  ensureTurmoil(p,S,P);
  const result=yield {phase:'unrest',packet:unrestInputs(ctx,pin)};
  const bytes=Buffer.from(result.data,'base64');
  let pos=0;
  function read(a,offset,n) {
    bytes.copy(Buffer.from(a.buffer,a.byteOffset+offset*8,n*8),0,pos,pos+n*8);
    pos+=n*8;
  }
  read(p.policeRelief,0,S);
  read(p.stateTaxMult,0,S);
  p.expected.set(pin.expected);
  for (let s=0;s<S;s++) {
    if (w.states.nation[s]<0) continue;
    for (const a of [p.rad,p.loy,p.solPrev,p.fired])read(a,s*P,P);
    p.headsPrev.set(pin.heads.subarray(s*P,(s+1)*P),s*P);
    for (const a of [p.evAcc,p.eventsByHead,p.movementAcc])a.fill(0,s*4,s*4+4);
    p.revAcc[s]=0;
    read(p.gainR,s*SRC_R.length,SRC_R.length);
    read(p.gainL,s*SRC_L.length,SRC_L.length);
    if (p.historyStart!=null)read(p.previousMood,2*s,2);
    const old=p.unrest[s];
    for (const a of [p.monthHeads,p.unrest,p.loyal,p.turmoilTax,p.buildMult,p.pullMult]) {
      a[s]=bytes.readDoubleLE(pos); pos+=8;
    }
    const crossings=bytes[pos++];
    for (let i=0;i<crossings;i++) {
      const because=[];
      for (let j=0;j<3;j++) {
        const k=bytes[pos+j];
        because.push({factor:SRC_R[k],value:p.gainR[s*SRC_R.length+k]});
      }
      ctx.reason({kind:'unrest',actor:{type:'state',id:tables.states.rows[s].id},
        act:p.unrest[s]>old?'rise':'fall',amount:p.unrest[s],because});
    }
    if (crossings)pos+=3;
  }
  p.origins={};
  read(p.stateTaxMult,0,S);
  if (pos!==bytes.length)throw Error('Unrest result size mismatch');
}
