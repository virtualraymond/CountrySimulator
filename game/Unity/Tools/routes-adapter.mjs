import { injectInventory } from './inventory-adapter.mjs';

// The browser still owns route discovery and clearing indexes. Generate a
// resumable desktop variant at packaging time, keeping synchronous callers intact.
export function desktopTraders(source) {
  source=injectInventory(source);
  function marker(text) {
    const start=source.indexOf(text);
    if (start<0 || start!==source.lastIndexOf(text)) throw Error('Unexpected freight source near '+text);
    return start;
  }
  const head=marker('function stepFlows(ctx, inventory) {');
  const pipe=marker(', pipe = new Float64Array(shelf.length)');
  const bases=marker('const bases = new Float64Array(routes.length), margins');
  const loop=source.indexOf('for (let k = 0; k < routes.length; k++) {',bases);
  const quoted=marker('const quoted = route.kept && inventory?.inSlice(route.dst);');
  const store=marker('if (!quoted) storeCosts(world, route, routeCosts(ctx, route, graph, u, cOut));');
  const imports=marker('const { anchors, extras } = importNeeds(');
  const plan=marker('const targets = planJointly(');
  const capacity=marker('const changed = legs.allocateCapacity(');
  const cash=marker('const needed = new Float64Array(nN), need = new Float64Array(routes.length);');
  const index=marker('// P10 speed-cold: this loop also builds routeIndex');
  const end=marker('function isDead(');
  if (!(head<pipe && pipe<bases && bases<loop && loop<quoted && quoted<store && store<imports && imports<plan && plan<capacity && capacity<cash && cash<index && index<end)) throw Error('Freight stage order changed');
  const start=source.slice(head,pipe).replace('function stepFlows','function* desktopFlows')+
    ';\n  yield* reprice(ctx,routes,inventory);\n  '+source.slice(loop,quoted)+'}\n  ';
  return source+`
import {routeDemandInputs,applyRouteDemand} from '../../views/route-demand.mjs';
import {reprice} from '../../views/reprice.mjs';
import {importInputs,applyImportNeeds} from '../../views/import-needs.mjs';
import {cashInputs,applyCash} from '../../views/cash.mjs';
import {capacityInputs,applyCapacity} from '../../views/capacity.mjs';
import {flowInputs,applyFlows} from '../../views/flows.mjs';
${start}const {pipe,bases,margins,plan,solo,order}=applyRouteDemand(routes,yield {
    phase:'routeDemand',packet:routeDemandInputs(ctx,routes,mayGuarantee)
  });
  const { anchors, extras }=applyImportNeeds(routes,bases,inventory,yield {
    phase:'imports',packet:importInputs(world,routes,plan,solo,bases,pipe,graph,shelf,inventory,order,lagOf)
  });
  applyFlows(ctx,routes,yield {phase:'flows',packet:flowInputs(ctx,routes,order,solo,margins,bases,anchors,extras,shelf)});
  const changed=applyCapacity(ctx,routes,yield {phase:'capacity',packet:capacityInputs(ctx,routes)});
  yield* reprice(ctx,routes,null,changed);
  const share=applyCash(ctx,yield {phase:'cash',packet:cashInputs(ctx,routes,margins)});
  ${source.slice(index,end)}
export function* desktopRoutes(ctx) {
  // Keep one rate cache for the whole stage, as in runFreight.
  // Detach it while waiting for native work.
  const memo=withRates(ctx.world,()=>rateMemo);
  let run, reply;
  for (;;) {
    let step;
    rateMemo=memo;
    try {
      run ??= desktopFlows(ctx,searchRoutes(ctx));
      step=run.next(reply);
    } finally { rateMemo=null; }
    if (step.done) return;
    reply=yield step.value;
  }
}
`;
}
