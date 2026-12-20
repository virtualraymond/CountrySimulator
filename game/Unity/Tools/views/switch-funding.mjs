import { hostRate, hurdle, startRetool } from '../core/finance/investment.js';
import { switchNow } from '../core/finance/firms.js';
import { HOLDER } from '../core/money.js';
import { banksFor } from './private-quotes.mjs';

// Free switches can be quoted together. Apply each one in its original queue
// position so staff, reasons and the caller's audit observe each change.
const freeQuotes=new WeakMap();
export function* switchFunding(ctx,n,it,cheapestRate,o) {
  const w=ctx.world, bd=w.buildings[it.b], cost=it.equipVal??0;
  let quote=freeQuotes.get(it);
  if(quote&&quote.cost===cost) {
    freeQuotes.delete(it);
    quote=quote.result;
  } else {
    const costs=[cost], queue=o.queue??[];
    for(let i=0;i<queue.length&&i<255&&queue[i].sw;i++) costs.push(queue[i].equipVal??0);
    const packet={costs};
    if(cost>0) Object.assign(packet,{budget:o.budget,k:hostRate(w,n,w.states.nation[bd.state]),
      levels:it.levels,bill:it.bill.map(x=>[x.id,x.q])});
    quote=yield {phase:'switchFunding',packet};
    for(let i=1;i<quote.free;i++) freeQuotes.set(queue[i-1],{cost:costs[i],result:quote});
  }
  const actor={type:'owners',id:n};
  const gain={factor:'gain_year_per_level',value:it.gain}, know={factor:'know_how',value:it.k}, conf={factor:'conf',value:o.conf};
  if(quote.free) {
    switchNow(ctx,it.b,it.alt.id);
    ctx.reason({kind:'invest',actor,act:'retool',target:{type:'building',id:bd.type},where:{state:bd.state},
      amount:0,because:[gain,know,conf]});
    return quote.outcome;
  }
  const {equity,loan,mats}=quote;
  let {outcome}=quote, lender=null;
  if(loan>0) {
    // Only invoke foreign access hooks when a loan is actually needed.
    const banks=banksFor(ctx,w.states.nation[bd.state],o.roomLeft,[]);
    ({outcome,lender}=yield {phase:'switchFunding',packet:{loan,banks}});
    if(!lender) {o.unf(quote.unfunded);return outcome;}
  }
  o.set(quote.budget);
  if(lender) o.roomLeft[lender.bank]-=lender.amt;
  const site=startRetool(ctx,{b:it.b,method:it.alt.id,owner:n,ownerType:HOLDER.OWNERS,
    mats,cost,equity,loan,bank:lender?.bank??-1,rate:lender?.rate??0});
  ctx.reason({kind:'invest',actor,act:'retool',target:{type:'building',id:bd.type},where:{state:bd.state},amount:cost,
    because:[{factor:'expected_return',value:it.ret},{factor:'hurdle',value:hurdle(cheapestRate(ctx,n))},
      gain,{factor:'ramp_loss_per_level',value:it.lost},know,conf],site});
  return outcome;
}
