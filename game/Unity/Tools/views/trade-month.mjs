import { perLevel, TRADE_CENTRE } from '../core/trade/centre.js';
import { normShares } from '../core/finance/shares.js';

export function* tradeMonth({world:w,tables,date}) {
  const b=w.trade?.book, cells=b?.month.length??0;
  const active=tables.buildings?.index?.has(TRADE_CENTRE);
  const routes=active?w.trade?.routes??[]:[];
  const centres=active?w.buildings.filter(x=>x.type===TRADE_CENTRE&&!x.closed):[];
  let bytes=Buffer.allocUnsafe(4096+16*routes.length+20*centres.length), pos=0;
  const int=x=>{pos=bytes.writeInt32LE(x,pos);};
  const num=x=>{pos=bytes.writeDoubleLE(x,pos);};
  int(routes.length);
  for(const r of routes) { int(r.src); int(r.dst); num(r.avg??r.flow??0); }
  int(centres.length);
  for(const x of centres) { int(x.state); num(x.capacity); num(perLevel(w,w.states.nation[x.state])); }
  for(let m=0;m<12;m++) {
    const row=m===date.month?b?.month:b?.ring.subarray(m*cells,(m+1)*cells);
    for(let i=0;i<cells;i++) if(row[i]!==0) {
      if(bytes.length-pos<12) {
        const next=Buffer.allocUnsafe(bytes.length*2);
        bytes.copy(next,0,0,pos);
        bytes=next;
      }
      int(i); num(row[i]);
    }
  }
  const result=yield {phase:'tradeMonth',packet:{states:w.dims.nStates,cells,data:bytes.toString('base64',0,pos)}};
  const data=Buffer.from(result.data,'base64');
  pos=0;
  for(const x of centres) {
    const size=data.readDoubleLE(pos), levels=data.readInt32LE(pos+8);
    pos+=12;
    if(size===x.capacity) continue;
    x.capacity=x.built=size;
    x.levels=levels;
    normShares(w,x);
  }
  if(b) {
    b.ring.set(b.month,date.month*cells);
    b.year.fill(0);
    for(;pos<data.length;pos+=12) b.year[data.readInt32LE(pos)]=data.readDoubleLE(pos+4);
    b.month.fill(0);
  }
}
