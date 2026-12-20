import { clearGoods, dependencies } from './goods-clearing.mjs';
import { Book } from '../core/market/clearing.js';
import { startQueued } from '../core/fiscal/statebuild.js';
import { serviceClearing } from './service-clearing.mjs';
import { budgetInputs, applyBudgets } from './budgets.mjs';
import { settle } from '../core/production.js';
import { indexSellers } from '../core/trade/traders.js';
import { spoilInputs, applySpoil } from './spoil.mjs';
import { dispatchInputs, applyDispatch } from './dispatch.mjs';
import { traderSpoilInputs, applyTraderSpoil, traderSettlementInputs, applyTraderSettlement } from './trader-settlement.mjs';

// As in stages/clearing.js, reserve front orders before household budgets.
// Each service sees all sales, and buildings settle after dispatch.
export function* clearMarkets(ctx,order) {
  const {world:w,scratch}=ctx;
  if (w.fin && w.fiscal?.queue?.some(q=>q.front))
    for (let n=0;n<w.dims.nNations;n++) startQueued(ctx,n,{frontOnly:true});
  const book=scratch.book??=new Book();
  applyBudgets(ctx,yield {phase:'budgets',packet:budgetInputs(ctx)});
  scratch.traderSellers=indexSellers(ctx);
  const last=dependencies(w), pool=[];
  if(!order.length && !ctx.date.monthEnd) yield {phase:'day',label:'first markets'};
  for(let i=0;i<order.length;i++) {
    if(!ctx.date.monthEnd && i===Math.floor(order.length/2)) yield {phase:'day',label:'first markets'};
    yield* clearGoods(ctx,order[i],last,pool);
  }
  scratch.traderSellers=null;
  yield {phase:'day',label:'goods'};
  applySpoil(ctx,yield {phase:'spoil',packet:spoilInputs(ctx)});
  applyTraderSpoil(ctx,yield {phase:'traderSpoil',packet:traderSpoilInputs(ctx)});
  yield* serviceClearing(ctx,book);
  applyDispatch(ctx,yield {phase:'dispatch',packet:dispatchInputs(ctx)});
  settle(ctx);
  const {balances,overdrawn}=yield {phase:'traderSettlement',packet:{
    trade:traderSettlementInputs(ctx),
    treasury:ctx.date.monthEnd?Array.from(w.nations.treasury):null
  }};
  applyTraderSettlement(ctx,balances);
  for (const n of overdrawn)
    ctx.alert({kind:'treasury-overdrawn',nation:ctx.tables.nations.rows[n].id,amount:w.nations.treasury[n]});
}
