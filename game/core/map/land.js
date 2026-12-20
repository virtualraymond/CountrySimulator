// Arable land, as in Victoria 3 (design/buildings-construction.md "Arable land, as in V3"; Raymond, 18 Dec 2026).
// One arable pool per state (states row slots.arable, in building levels) is shared by farms, plantations, vineyards and
// livestock; the state's crops list (from climate, tools/slot-rules.js) says which of them may grow there. Every arable
// level that no agricultural building holds (built, mothballed or under construction) is peasant plot land: a plot
// level holds half a farm level's staff as peasant jobs, so a new farm level takes plot land under every Land Reform law.
// Timber and fishing keep their own caps; rubber and mines use deposits.
import { recipeOf } from '../production.js';

/**
 * Building type -> its level limit: ['slot', key, crop?] a states slots key (arable needs `crop` in the state's crops list
 * when given) or ['dep', good] a deposit. A type with no entry is unlimited; ports and shipyards need a harbour.
 */
export const LIMIT = Object.freeze({
  farm: ['slot', 'arable'],
  opiump: ['slot', 'arable'], orchard: ['slot', 'arable'], cottonp: ['slot', 'arable', 'cotton'], sugarp: ['slot', 'arable', 'sugar'], tobaccop: ['slot', 'arable', 'tobacco'],
  teap: ['slot', 'arable', 'tea'], coffeep: ['slot', 'arable', 'coffee'], silkp: ['slot', 'arable', 'silk'],
  vineyard: ['slot', 'arable', 'vine'], stock: ['slot', 'arable', 'pasture'],
  timbercamp: ['slot', 'forest'], fishery: ['slot', 'fish'],
  rubberp: ['dep', 'rubber'], coalmine: ['dep', 'coal'], ironmine: ['dep', 'iron'], goldmine: ['dep', 'gold'],
  silvermine: ['dep', 'silver'], sulfurpit: ['dep', 'sulphur'], derrick: ['dep', 'oil'], coppermine: ['dep', 'copper'],
});

/** isArable(type): the type stands on the state's arable land. */
export const isArable = (type) => LIMIT[type]?.[0] === 'slot' && LIMIT[type][1] === 'arable';

/** hasArable(tables, s): the states row sizes arable land (full map); test maps without it keep their own plot land. */
export const hasArable = (tables, s) => typeof tables.states.rows[s]?.slots?.arable === 'number';

/** arableUsed(world, s) -> levels of state s's arable land held by agricultural buildings and live new-level sites. */
export function arableUsed(world, s) {
  let n = 0;
  for (const b of world.buildings) if (b.state === s && !b.plot && !b.closed && b.capacity > 0 && isArable(b.type)) n += b.capacity;
  for (const site of world.sites ?? []) {
    if (site.state === s && !site.done && !site.abandoned && !site.retool && isArable(site.type)) n += site.size;
  }
  return n;
}

const plotStaffMemo = new WeakMap();
/**
 * plotLevelStaff(tables) -> peasant jobs (su) a plot level holds: a farm level's staff (its start method), as Victoria 3's
 * subsistence farm holds 5,000 peasants a level (common/production_methods/12_subsistence.txt building_employment_peasants_add
 * 5000), the size of a farm level.
 */
export function plotLevelStaff(tables) {
  if (plotStaffMemo.has(tables)) return plotStaffMemo.get(tables);
  let v = 0;
  if (tables.buildings?.index?.has('farm')) for (const x of recipeOf(tables, { type: 'farm' }).staff ?? []) v += x.perCap;
  plotStaffMemo.set(tables, v);
  return v;
}

/** freeArable(world, tables, s) -> arable levels of state s left to the peasants' plots (0 without arable land). */
export function freeArable(world, tables, s) {
  return hasArable(tables, s) ? Math.max(0, tables.states.rows[s].slots.arable - arableUsed(world, s)) : 0;
}
