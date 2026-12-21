import { bookInputs, applyBook } from './book-batch.mjs';
import { beginServiceRecording, FREIGHT_SERVICES, listServices, floorMult, recordService, updateServicePrice, noteCpBill, atS, nServicesOf } from '../core/services.js';
import * as clearing from '../core/market/clearing.js';
import * as production from '../core/production.js';
import * as households from '../core/households.js';
import * as traders from '../core/trade/traders.js';
import { HOOKS } from '../core/hooks.js';
import * as investment from '../core/finance/investment.js';
import { CONSTRUCTION, pointCost } from '../core/finance/construction.js';

function postLocal(ctx,b,s,k) {
  production.postServiceSells(ctx,b,s,k);
  production.postBuys(ctx,b,s,k,true);
  households.postServiceBuys(ctx,b,s,k);
  traders.postFreightBuys(ctx,b,s,k);
}

// State books use separate budgets within one service. The next service sees
// prior purchases and input fills. Keep production reasons beside their book.
export function* serviceClearing(ctx,book) {
  const {world:w,tables}=ctx, sv=w.services, list=listServices(tables);
  beginServiceRecording(ctx);
  const count=w.dims.nStates, pool=[], posting=Object.create(ctx);
  const scratch=i=>pool[i]??=new clearing.Book(8);
  for(let k=0;k<nServicesOf(w);k++) {
    if(list[k]?.id===CONSTRUCTION) {
      yield* construction(ctx,book,k,scratch);
      continue;
    }
    const freight=FREIGHT_SERVICES.includes(list[k]?.id);
    const books=[], reasons=[];
    for(let s=0;s<count;s++) {
      const b=s===count-1?book:scratch(s);
      books.push(b);
      b.reset(s,k,true);
      posting.reason=r=>(reasons[s]??=[]).push(r);
      postLocal(posting,b,s,k);
      const cap=list[k]?.id==='lodging'?HOOKS.rentCap(w,s):0;
      b.fixed=false;
      b.basis=sv.base[atS(w,s,k)];
      b.cap=cap>0?cap:Infinity;
      b.floor=floorMult(tables,k,w,s)*b.basis;
      b.cover=clearing.SERVICE_COVER;
      b.eta=clearing.ETA;
    }
    const packet=bookInputs(ctx,books);
    if(freight) packet.freightVersion=1;
    const result=yield {phase:'serviceClearing',packet};
    const totals=Buffer.from(result.services,'base64');
    for(let s=0;s<count;s++) {
      const b=books[s], i=atS(w,s,k);
      if(reasons[s]) for(const r of reasons[s]) ctx.reason(r);
      applyBook(ctx,b,result,s);
      if(freight) {
        clearing.recordFreightSchedule(b,b.basis,Math.max(b.floor,clearing.PRICE.FLOOR*b.basis),clearing.PRICE.CEIL*b.basis);
        ctx.scratch.freightSchedules[i]=b.freightSchedule;
        sv.freightRaw[i]=b.buyTotal;
        b.buyTotal=b.freightLocalPressure;
        b.rationed=Math.max(b.rationed,b.buyTotal-b.offerAtP);
      }
      clearing.settleBook(ctx,b,b.pStar);
      sv.supply[i]=b.offerAtP;
      (sv.sellOrd??=new Float64Array(sv.supply.length))[i]=b.normalTotal;
      sv.demand[i]=b.buyTotal;
      sv.sold[i]=totals.readDoubleLE(s*16);
      sv.fill[i]=freight ? (b.buyTotal>0?sv.sold[i]/b.buyTotal:1) : totals.readDoubleLE(s*16+8);
      updateServicePrice(ctx,s,k,null,b);
    }
  }
}

function postNational(ctx,b,states,k) {
  const {world:w,tables}=ctx, offer=new Float64Array(states.length);
  for(const [j,s] of states.entries()) {
    const start=b.nSell;
    production.postServiceSells(ctx,b,s,k);
    for(let e=start;e<b.nSell;e++) offer[j]+=b.sQty[e];
  }
  for(const s of states) {
    production.postBuys(ctx,b,s,k,true);
    households.postServiceBuys(ctx,b,s,k);
  }
  let total=0, weighted=0, plain=0;
  for(const [j,s] of states.entries()) {
    const cost=pointCost(w,tables,s);
    plain+=cost; total+=offer[j]; weighted+=offer[j]*cost;
  }
  const base=total>0?weighted/total:plain/states.length;
  investment.postSiteServiceBuys(ctx,b,states,base);
  noteCpBill(w,tables,w.states.nation[states[0]],states,total>0?offer:null);
  w.services.base[atS(w,states[0],k)]=base;
  return base;
}

function* construction(ctx,book,k,scratch) {
  const {world:w,tables}=ctx, nat=w.states.nation, sv=w.services;
  const groups=new Map(), entries=[];
  for(let s=0;s<w.dims.nStates;s++) {
    if(!(nat[s]>=0)) entries.push([s]);
    else {
      if(!groups.has(nat[s])) groups.set(nat[s],[]);
      groups.get(nat[s]).push(s);
    }
  }
  entries.push(...groups.values());
  const projects=new Set(w.sites?.filter(site=>!site.done&&!site.abandoned).map(site=>site.state));
  // A site can draw credit when posting. Finish earlier settlements before
  // each such book, keeping the site priority queue and bank hooks in order.
  for(let start=0;start<entries.length;) {
    let end=start+1;
    while(end<entries.length && !entries[end].some(s=>projects.has(s))) end++;
    const books=[], reasons=[], posting=Object.create(ctx);
    for(let j=start;j<end;j++) {
      const states=entries[j], s=states[0], i=atS(w,s,k);
      const b=j===end-1?book:scratch(j-start);
      books.push(b);
      b.reset(s,k,true);
      b.fixed=true;
      posting.reason=r=>(reasons[j]??=[]).push(r);
      // The first book posts after the preceding batch has settled, so
      // even ledger callbacks raised during a credit draw can run immediately.
      const source=j===start?ctx:posting;
      if(nat[s]>=0) b.basis=postNational(source,b,states,k);
      else {
        postLocal(source,b,s,k);
        b.basis=sv.base[i]=pointCost(w,tables,s);
        sv.lastPrice[i]=sv.price[i]; sv.price[i]=b.basis;
        investment.postSiteServiceBuys(source,b,s,b.basis);
      }
    }
    const result=yield {phase:'serviceClearing',packet:bookInputs(ctx,books)};
    for(let j=start;j<end;j++) {
      const b=books[j-start], states=entries[j], s=states[0], n=nat[s];
      if(reasons[j]) for(const r of reasons[j]) ctx.reason(r);
      applyBook(ctx,b,result,j-start);
      b.fixed=false;
      const share=n>=0 && w.politics?w.lawFx?.stateBuild?.[n]:null;
      investment.queueSiteService(w,b,share??null);
      clearing.settleBook(ctx,b,b.basis);
      recordService(w,b,s,k);
      updateServicePrice(ctx,s,k,n>=0?b.basis:null,b);
      const first=atS(w,s,k);
      for(let e=1;e<states.length;e++) {
        const i=atS(w,states[e],k);
        for(const field of ['price','lastPrice','pe','base','band','supply','demand','sold','fill'])
          if(sv[field]) sv[field][i]=sv[field][first];
      }
    }
    start=end;
  }
}
