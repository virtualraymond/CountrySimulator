import {decodeValue} from '../saves/codec.js';

// Send held lots and domestic queues in browser order. Multiple nations and queues
// can share a stock cell, so transfer its running balances only on first use.
export function traderSpoilInputs(ctx) {
  const {trade,stocks,flows,dims:{nGoods,nStates}}=ctx.world;
  const stocked=ctx.scratch?.stockedTraders;
  const cells=new Set(), lots=[], queues=[];
  const area=nGoods*nStates;
  for(const j of stocked??trade.held.keys()) if(trade.held[j]>0) {
    lots.push(j);
    cells.add(j%area);
  }
  for(let i=0;i<trade.routes.length;i++) {
    const r=trade.routes[i];
    if(r.waiting>0 && r.src>=0) {
      queues.push(i);
      cells.add(r.src*nGoods+r.good);
    }
  }
  const buf=Buffer.allocUnsafe(cells.size*28+lots.length*12+queues.length*24);
  let p=0;
  const index=i=>{p=buf.writeInt32LE(i,p);};
  const value=x=>{p=buf.writeDoubleLE(x,p);};
  for(const i of cells) {
    index(i); value(stocks.qty[i]); value(flows.used[i]); value(flows.spoiled[i]);
  }
  for(const j of lots) { index(j); value(trade.held[j]); }
  for(const i of queues) {
    const r=trade.routes[i];
    index(i); index(r.src*nGoods+r.good); value(r.waiting); value(r.unpaid||0);
  }
  return {area,nGoods,cells:cells.size,lots:lots.length,queues:queues.length,data:buf.toString('base64')};
}

export function applyTraderSpoil(ctx,result) {
  const {trade,stocks,flows}=ctx.world;
  if(ctx.scratch?.stockedTraders) ctx.scratch.stockedTraders=null;
  const buf=Buffer.from(result.data,'base64');
  let p=0;
  const index=()=>{p+=4; return buf.readInt32LE(p-4);};
  const value=()=>{p+=8; return buf.readDoubleLE(p-8);};
  for(let k=0;k<result.lots;k++) trade.held[index()]=value();
  for(let k=0;k<result.queues;k++) {
    const r=trade.routes[index()];
    r.waiting=value();
    const unpaid=value();
    if(r.unpaid) r.unpaid=unpaid;
  }
  while(p<buf.length) {
    const i=index();
    stocks.qty[i]=value(); flows.used[i]=value(); flows.spoiled[i]=value();
  }
}

export function traderSettlementInputs({world:w}) {
  const packet={publish:!!w.trade.moneyIn,week:w.week,overseas:w.continent?.overseas!=null};
  if(packet.week===0 && !packet.overseas) {
    const made=w.flows.made;
    packet.nGoods=w.dims.nGoods;
    packet.made=Buffer.from(made.buffer,made.byteOffset,made.byteLength).toString('base64');
  }
  return packet;
}

export function applyTraderSettlement({world:w},result) {
  // In-place array copies avoid marshalling the entire national cash ledger twice.
  if(result.publish) {
    const t=w.trade;
    t.weekIn.set(t.moneyIn); t.weekOut.set(t.moneyOut);
    t.moneyIn.fill(0); t.moneyOut.fill(0);
  }
  if(result.overseas) w.continent.overseas=decodeValue(result.overseas);
}
