import { sellTo } from '../core/trade/overseas.js';

// Map route keys once, retaining the last duplicate as arrive() does. Send
// one starting balance per touched stock or trader cell, never the full grids.
export function transitInputs({world:w}) {
  const {routes,lots,held,landed}=w.trade, {nStates,nGoods}=w.dims;
  const o=w.continent?.overseas;
  const buf=Buffer.allocUnsafe(4+16*routes.length+73*lots.length);
  let pos=4, seeds=0;
  const number=x=>{ pos=buf.writeDoubleLE(x,pos); };
  const integer=x=>{ pos=buf.writeInt32LE(x,pos); };
  const byKey=new Map(), cells=new Set(), traders=new Set();
  for (let i=0;i<routes.length;i++) {
    const r=routes[i];
    if (lots.length) byKey.set(r.key,i);
    if (r.seedWeeks>0) {
      integer(i); integer(r.seedWeeks); number(r.seed);
      seeds++;
    }
  }
  buf.writeInt32LE(seeds,0);
  for (const lot of lots) {
    const {dst,good,nation}=lot, sea=dst<0;
    const i=(sea ? -1-dst : dst)*nGoods+good, key=sea ? ~i : i;
    const t=(nation*nStates+dst)*nGoods+good;
    integer(dst);
    pos=buf.writeUInt16LE(good,pos);
    pos=buf.writeUInt16LE(nation,pos);
    integer(lot.arrive); integer(byKey.get(lot.route)??-1); number(lot.qty);
    const first=!cells.has(key), trader=!sea && !traders.has(t);
    buf[pos++]=(first?1:0)|(trader?2:0);
    if (first) {
      cells.add(key);
      if (sea) { number(o.inbound[i]); number(o.wkSpoil[i]); }
      else {
        number(w.stocks.inTransit[i]); number(w.stocks.qty[i]);
        number(w.flows.used[i]); number(w.flows.spoiled[i]);
      }
    }
    if (trader) {
      traders.add(t);
      number(held[t]);
      if (landed) number(landed[t]);
    }
  }
  return {week:w.week,states:nStates,routes:routes.length,lots:lots.length,landed:!!landed,data:buf.toString('base64',0,pos)};
}

// Complete spoilage before the first sale. Keep the original lot objects for
// later arrivals and replay each sale with the original FX and ledger hooks.
export function applyTransit(ctx,result,markSeller) {
  const w=ctx.world, {lots,routes,held,landed}=w.trade, o=w.continent?.overseas;
  const buf=Buffer.from(result.data,'base64');
  let pos=0;
  const number=()=>{ const x=buf.readDoubleLE(pos); pos+=8; return x; };
  const integer=()=>{ const x=buf.readInt32LE(pos); pos+=4; return x; };
  for (const lot of lots) {
    const code=buf.readUInt8(pos++);
    if (!code) continue;
    const i=integer();
    lot.qty=number();
    if (code===1) {
      w.stocks.inTransit[i]=number();
      w.flows.used[i]=number();
      w.flows.spoiled[i]=number();
    } else {
      o.inbound[i]=number();
      o.wkSpoil[i]=number();
    }
  }
  for (const route of routes) route.arrived=0;
  for (let count=integer();count>0;count--) {
    const route=routes[integer()];
    route.seedWeeks=integer();
    route.arrived=number();
  }
  const keep=[];
  for (const lot of lots) {
    const code=buf.readUInt8(pos++);
    if (!code) { keep.push(lot); continue; }
    if (code&4) routes[integer()].arrived=number();
    if (code&2) {
      if (code&8) sellTo(ctx,integer(),lot.good,lot.qty,lot.nation);
    } else {
      const i=integer();
      w.stocks.inTransit[i]=number();
      if (code&8) {
        const t=integer();
        held[t]=number();
        markSeller?.(w,t);
        w.stocks.qty[i]=number();
        if (landed) landed[t]=number();
      }
    }
  }
  if (pos!==buf.length) throw Error('Transit packet size mismatch');
  w.trade.lots=keep;
}
