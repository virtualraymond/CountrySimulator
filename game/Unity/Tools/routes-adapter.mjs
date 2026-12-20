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
  const imports=marker('const { anchors, extras } = importNeeds(');
  const plan=marker('const targets = planJointly(');
  const capacity=marker('const changed = legs.allocateCapacity(');
  const cash=marker('const needed = new Float64Array(nN), need = new Float64Array(routes.length);');
  const index=marker('// P10 speed-cold: this loop also builds routeIndex');
  const end=marker('function isDead(');
  if (!(head<imports && imports<plan && plan<capacity && capacity<cash && cash<index && index<end)) throw Error('Freight stage order changed');
  const start=source.slice(head,imports).replace('function stepFlows','function* desktopFlows');
  return source+`
import {importInputs,applyImportNeeds} from '../../views/import-needs.mjs';
import {cashInputs,applyCash} from '../../views/cash.mjs';
import {capacityInputs,applyCapacity} from '../../views/capacity.mjs';
import {flowInputs,applyFlows} from '../../views/flows.mjs';
${start}const { anchors, extras }=applyImportNeeds(routes,bases,inventory,yield {
    phase:'imports',packet:importInputs(world,routes,plan,solo,bases,pipe,graph,shelf,inventory,order,lagOf)
  });
  applyFlows(ctx,routes,yield {phase:'flows',packet:flowInputs(ctx,routes,order,solo,margins,bases,anchors,extras,shelf)});
  const changed=applyCapacity(ctx,routes,yield {phase:'capacity',packet:capacityInputs(ctx,routes)});
  for(let k=0;k<routes.length;k++) {
    const route=routes[k];
    if(route.legMode && changed[k]) storeCosts(world,route,routeCosts(ctx,route,graph,us[k],cOut));
  }
  const share=applyCash(ctx,yield {phase:'cash',packet:cashInputs(ctx,routes,margins)});
  ${source.slice(index,end)}
export function* desktopRoutes(ctx) {
  const iterator=withRates(ctx.world,()=>{
    const run=desktopFlows(ctx,searchRoutes(ctx));
    return {run,step:run.next()};
  });
  while (!iterator.step.done) {
    const reply=yield iterator.step.value;
    iterator.step=withRates(ctx.world,()=>iterator.run.next(reply));
  }
}
`;
}
