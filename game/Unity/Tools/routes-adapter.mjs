import { injectInventory } from './inventory-adapter.mjs';

// The browser still owns route discovery and clearing indexes. Generate a
// resumable desktop variant at packaging time, keeping synchronous callers intact.
export function desktopTraders(source) {
  source=injectInventory(source.replaceAll('\r\n','\n'));
  function marker(text) {
    const start=source.indexOf(text);
    if (start<0 || start!==source.lastIndexOf(text)) throw Error('Unexpected freight source near '+text);
    return start;
  }
  const search=marker('function searchRoutes(ctx) {');
  const review=marker('reviewOffers(ctx, graph, keepRoute, ctx.scratch.offers');
  const cleanup=marker('delete ctx.scratch.offers;');
  const stop=marker('export function quoteTrade(');
  const index=marker('// P10 speed-cold: this loop also builds routeIndex');
  const order=marker('route.order *= share[idx];');
  const fill=marker('// fill: legs with no freight to buy count as full.');
  const reasons=source.indexOf('// Reasons on change only.',fill);
  const cache=source.indexOf('\n  }\n  if (ctx.scratch) {',reasons);
  const end=marker('function isDead(');
  if (!(search<review && review<cleanup && cleanup<stop && stop<index && index<order && order<fill && fill<reasons && reasons<cache && cache<end))
    throw Error('Freight stage order changed');
  const discovery=source.slice(search,review).replace('function searchRoutes','function* desktopSearch');
  return source+`
import {routeOrderInputs,applyRouteOrders} from '../../views/route-orders.mjs';
import {nativeReview} from '../../views/review-offers.mjs';
import {blocksInputs,applyBlocks} from '../../views/blocks.mjs';
import {routeDemandInputs,applyRouteDemand} from '../../views/route-demand.mjs';
import {reprice} from '../../views/reprice.mjs';
import {importInputs,applyImportNeeds} from '../../views/import-needs.mjs';
import {cashInputs,applyCash} from '../../views/cash.mjs';
import {capacityInputs,applyCapacity} from '../../views/capacity.mjs';
import {flowInputs,applyFlows} from '../../views/flows.mjs';
// Native cargo writes bypass creditShelf. Mark the touched seller in
// the same derived index that the next clearing will reuse.
export function markSeller(world,k) {
  const cache=sellerIndex.get(world.trade);
  if(cache) cache.flags[k>>>5]|=1<<(k&31);
}
${discovery}candidateUnits=false;
      yield* nativeReview(ctx,keepRoute,ctx.scratch.offers ?? [legs.relayOffers(offerPacket(ctx))],
        byKey,spareAt,ctx.inventory.makers,TRADE.KEEP);
      candidateUnits=true;
      ${source.slice(cleanup,stop)}
function* desktopFlows(ctx) {
  const inventory=(yield* desktopSearch(ctx)) ?? {...ctx.inventory,inSlice:()=>false};
  if(!ctx.date.monthEnd) yield {phase:'day',label:'routes'};
  inventory.spare=inventory.spare.slice();
  const {world,tables}=ctx, nat=world.nations, trade=world.trade;
  nat.tariffWeek?.fill(0); nat.subsidyWeek?.fill(0); nat.dutyImp?.fill(0); nat.dutyExp?.fill(0);
  world.legs?.used?.fill(0);
  const graph=legGraph(tables), svc=modeServices(tables), P=legs.ports(world,tables);
  const {routes,prevBlocked}=applyBlocks(trade.routes,yield {phase:'blocks',packet:blocksInputs(ctx,trade.routes)});
  trade.routes=routes;
  const mayGuarantee=trade.overrides?.some(o=>o.kind===tariffs.OVERRIDE.GUARANTEE)??false;
  const shelf=inventory.shelf, us=new Array(routes.length);
  yield* reprice(ctx,routes,inventory);
  for(let k=0;k<routes.length;k++) {
    routes[k].bought=0;
    us[k]=unitsOf(tables,graph,P,routes[k]);
  }
  const {pipe,bases,margins,plan,solo,order}=applyRouteDemand(routes,yield {
    phase:'routeDemand',packet:routeDemandInputs(ctx,routes,mayGuarantee)
  });
  if(ctx.date.monthEnd) yield {phase:'day',label:'quotes'};
  const { anchors, extras }=applyImportNeeds(routes,bases,inventory,yield {
    phase:'imports',packet:importInputs(world,routes,plan,solo,bases,pipe,graph,shelf,inventory,order,lagOf)
  });
  applyFlows(ctx,routes,yield {phase:'flows',packet:flowInputs(ctx,routes,order,solo,margins,bases,anchors,extras,shelf)},markSeller);
  if(!ctx.date.monthEnd) yield {phase:'day',label:'plans'};
  const changed=applyCapacity(ctx,routes,yield {phase:'capacity',packet:capacityInputs(ctx,routes)});
  yield* reprice(ctx,routes,null,changed);
  const share=applyCash(ctx,yield {phase:'cash',packet:cashInputs(ctx,routes,margins)});
  applyRouteOrders(ctx,routes,share,yield {phase:'routeOrders',packet:routeOrderInputs(routes,share,prevBlocked)},flowReason);
  ${source.slice(index,order)}${source.slice(fill,reasons)}${source.slice(cache,end)}
export function* desktopRoutes(ctx) {
  // Keep one rate cache for the whole stage, as in runFreight.
  // Detach it while waiting for native work.
  const memo=makeRates(ctx.world);
  let run, reply;
  for (;;) {
    let step;
    rateMemo=memo;
    try {
      run ??= desktopFlows(ctx);
      step=run.next(reply);
    } finally { rateMemo=null; }
    if (step.done) return;
    reply=yield step.value;
  }
}
`;
}
