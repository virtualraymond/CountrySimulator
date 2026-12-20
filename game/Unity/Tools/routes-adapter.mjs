import { injectInventory } from './inventory-adapter.mjs';

// The browser still owns route discovery and capacity allocation. Generate a
// resumable desktop variant at packaging time, keeping synchronous callers intact.
export function desktopTraders(source) {
  source=injectInventory(source);
  function marker(text) {
    const start=source.indexOf(text);
    if (start<0 || start!==source.lastIndexOf(text)) throw Error('Unexpected freight source near '+text);
    return start;
  }
  const head=marker('function stepFlows(ctx, inventory) {');
  const plan=marker('const targets = planJointly(');
  const capacity=marker('const changed = legs.allocateCapacity(');
  const end=marker('function isDead(');
  if (!(head<plan && plan<capacity && capacity<end)) throw Error('Freight stage order changed');
  const start=source.slice(head,plan).replace('function stepFlows','function* desktopFlows');
  return source+`
import {flowInputs,applyFlows} from '../../views/flows.mjs';
${start}applyFlows(ctx,routes,yield {phase:'flows',packet:flowInputs(ctx,routes,order,solo,margins,bases,anchors,extras,shelf)});
  ${source.slice(capacity,end)}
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
