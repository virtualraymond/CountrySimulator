import { LIMIT } from '../core/map/land.js';
import { blocOfActive } from '../core/politics/principles.js';

// State-by-good markets, then sparse shelf, normal output and idle capacity
// observations. Preserve the addition order of every nonzero trader holding.
export function inventoryInputs({world:w,tables},includeIdle=false) {
  const {nStates,nGoods,nNations}=w.dims, cells=nStates*nGoods;
  const m=w.markets, mods=w.mods.output, types=[], ids=new Map();
  let buf=Buffer.allocUnsafe(nStates*10+cells*10+w.buildings.length*32+32), pos=0;
  function reserve(bytes) {
    if (pos+bytes<=buf.length) return;
    const next=Buffer.allocUnsafe(Math.max(buf.length*2,pos+bytes));
    buf.copy(next,0,0,pos);
    buf=next;
  }
  const number=x=>{ pos=buf.writeDoubleLE(x,pos); };
  const integer=x=>{ pos=buf.writeInt32LE(x,pos); };
  for (let s=0;s<nStates;s++) {
    pos=buf.writeInt16LE(w.states.nation[s],pos);
    if (w.states.fertility) number(w.states.fertility[s]);
  }
  for (let i=0;i<cells;i++) {
    const f=m.flowAvg[i], ex=m.exportAvg?.[i]??0, wait=m.seedWaitAvg?.[i]??0;
    reserve(33);
    buf[pos++]=(f!==0?1:0)|(ex!==0?2:0)|(wait!==0?4:0)|(mods[i]!==1?8:0);
    if (f!==0) number(f);
    if (ex!==0) number(ex);
    if (wait!==0) number(wait);
    if (mods[i]!==1) number(mods[i]);
  }
  function add(code,index,value) {
    reserve(13);
    buf[pos++]=code; integer(index); number(value);
  }
  for (const b of w.buildings) {
    const offset=b.state*nGoods;
    for (const id in b.held) {
      const g=tables.goods.index.get(id);
      if (g!==undefined && b.held[id]!==0) add(0,offset+g,b.held[id]);
    }
    for (const id in b.outAvg) {
      const g=tables.goods.index.get(id);
      if (g!==undefined && b.outAvg[id]!==0) add(1,offset+g,b.outAvg[id]);
    }
    if (b.plot || b.closed || b.mothballed || !(b.capacity>0) || !(b.idleSales>0)) continue;
    const key=b.type+'\0'+(b.method??'');
    if (!ids.has(key)) { ids.set(key,types.length); types.push({type:b.type,method:b.method}); }
    reserve(33);
    buf[pos++]=2;
    integer(b.state); integer(ids.get(key)); number(b.capacity); number(b.moth??0); number(b.idleSales);
  }
  const held=w.trade.held;
  for (let i=0;i<held.length;i++) if (held[i]>0) add(0,i%cells,held[i]);
  const principles=Array.from({length:nNations},(_,n)=>blocOfActive(w,n)?.principles??null);
  return {data:buf.toString('base64',0,pos),types,limits:LIMIT,principles,
    tech:Buffer.from(w.nations.tech??[]).toString('base64'),fertility:!!w.states.fertility,includeIdle};
}

export function readInventory(result) {
  const buf=Buffer.from(result.data,'base64'), n=result.cells;
  const out={shelf:new Float64Array(n),own:new Float64Array(n),spare:new Float64Array(n),
    gap:new Float64Array(n),makers:new Uint8Array(n)};
  if (result.includeIdle) out.idle=new Float64Array(n);
  let pos=0;
  const number=()=>{ const x=buf.readDoubleLE(pos); pos+=8; return x; };
  for (let i=0;i<n;i++) {
    const flags=buf.readUInt8(pos++);
    out.makers[i]=flags&1;
    if (flags&2) out.shelf[i]=number();
    if (flags&4) out.own[i]=number();
    if (flags&8) out.spare[i]=number();
    if (flags&16) out.gap[i]=number();
    if (flags&32) out.idle[i]=number();
  }
  if (pos!==buf.length) throw Error('Inventory packet size mismatch');
  return out;
}
