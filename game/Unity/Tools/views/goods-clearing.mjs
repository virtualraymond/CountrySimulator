import { Book, coverOf, etaOf, settleBook, noteSales, sellerUpdates } from '../core/market/clearing.js';
import * as production from '../core/production.js';
import * as traders from '../core/trade/traders.js';
import * as stores from '../core/stores.js';
import * as households from '../core/households.js';
import { postSiteBuys } from '../core/finance/investment.js';
import { HOLDER } from '../core/money.js';
import { HOOKS } from '../core/hooks.js';
import { bookInputs, applyBook } from './book-batch.mjs';

const fields=['exportAvg','seedWaitAvg','recurring','useWait','buildingUse','localWanted','localWait',
  'budgetGap','bidGap','supply','sellOrd','bldWait','expWait','demand','buyLocal','fill','hhFill',
  'lastPrice','price','pe','flowAvg'];

function goodsInputs(ctx,books) {
  const {markets:m,dims,trade}=ctx.world;
  const history=Buffer.allocUnsafe(57*books.length+books.reduce((size,b)=>size+8*b.nBuy,0));
  let pos=0;
  const num=x=>{pos=history.writeDoubleLE(x,pos);};
  for(const b of books) {
    const i=b.state*dims.nGoods+b.item;
    num(b.basis); num(b.cover); num(m.price[i]); num(m.pe[i]); num(m.flowAvg?.[i]??0);
    num(m.exportAvg?.[i]??0); num(m.seedWaitAvg?.[i]??0);
    pos=history.writeInt8(m.band[i],pos);
    for(let j=0;j<b.nBuy;j++) num(b.bType[j]===HOLDER.TRADER
      ? trade.routes[b.bTag[j]]?.seedFlow??0 : b.bUse[j]);
  }
  return {...bookInputs(ctx,books),history:history.toString('base64')};
}

function publish(ctx,b,reports,index) {
  const {world:w,tables}=ctx, m=w.markets, i=b.state*w.dims.nGoods+b.item;
  let pos=index*(8*fields.length+1);
  for(const key of fields) {
    if(key==='lastPrice') ctx.observe?.book?.(ctx,b);
    const value=reports.readDoubleLE(pos); pos+=8;
    if((key==='buyLocal'||key==='flowAvg')&&!m[key]) continue;
    (m[key]??=new Float64Array(m.supply.length))[i]=value;
  }
  const band=reports.readInt8(pos);
  if(m.band[i]===band) return;
  m.band[i]=band;
  const buy={factor:'buy',value:m.demand[i]}, sell={factor:'sell',value:m.supply[i]};
  ctx.reason({kind:'price',actor:{type:'state',id:tables.states.rows[b.state].id},
    act:band<0?'floor':band>0?'ceiling':'normal',target:{type:'good',id:tables.goods.rows[b.item].id},
    amount:b.pStar,because:buy.value>=sell.value?[buy,sell]:[sell,buy]});
}

// A merchant bids from the destination's expected price. When a lower-index
// destination has already cleared this good, its updated price must be visible
// before posting the origin. States in between can share one solver call.
export function dependencies(world) {
  const {nStates,nGoods}=world.dims;
  const last=new Int32Array(nStates*nGoods).fill(-1);
  for(const r of world.trade.routes) {
    if(!(r.order>0) || r.dst<0 || r.dst>=r.src || r.src<0) continue;
    const i=r.good*nStates+r.src;
    last[i]=Math.max(last[i],r.dst);
  }
  return last;
}

export function* clearGoods(ctx,g,last,pool) {
  const {world:w,tables}=ctx, {nStates,nGoods}=w.dims;
  const cover=coverOf(tables)[g], eta=etaOf(tables)[g];
  for(let start=0;start<nStates;) {
    let end=start+1;
    while(end<nStates && last[g*nStates+end]<start) end++;
    const books=[], records=[];
    const reason=ctx.reason;
    try {
      for(let s=start;s<end;s++) {
        const book=pool[s-start]??=new Book(16);
        books.push(book);
        const events=[];
        records.push(events);
        ctx.reason=record=>events.push(record);
        book.reset(s,g,false);
        production.postSells(ctx,book,s,g);
        traders.postSells(ctx,book,s,g);
        stores.postSells(ctx,book,s,g);
        production.postBuys(ctx,book,s,g,false);
        households.postBuys(ctx,book,s,g);
        stores.postBuys(ctx,book,s,g);
        traders.postBuys(ctx,book,s,g);
        if(w.fin) postSiteBuys(ctx,book,s,g);
        book.basis=w.markets.base?w.markets.base[s*nGoods+g]:(tables.goods.rows[g].basePrice??1);
        book.cover=cover;
        book.eta=eta;
        book.cap=HOOKS.priceCap(w,s,g);
      }
    } finally { ctx.reason=reason; }
    const result=yield {phase:'goodsBooks',packet:goodsInputs(ctx,books)};
    const reports=Buffer.from(result.reports,'base64');
    for(let i=0;i<books.length;i++) {
      const book=books[i];
      for(const event of records[i]) ctx.reason(event);
      applyBook(ctx,book,result,i);
      settleBook(ctx,book,book.pStar);
      noteSales(ctx,book);
      sellerUpdates(ctx,book,book.pStar);
      publish(ctx,book,reports,i);
    }
    start=end;
  }
}
