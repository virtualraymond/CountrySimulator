// Producers make only what sells (design/buildings-construction.md, Raymond 18 Dec 2026): unsold goods stay on the shelf and
// earn nothing, so a building staffs to its own sales plus refilling its shelf to normal cover, output follows staff, and the
// plot families spin only the homespun that sells.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { dateOf } from '../core/state.js';
import { salesPlan, salesShare, SHELF_REFILL } from '../core/production.js';
import { coverOf } from '../core/market/clearing.js';
import * as LM from '../core/labour/market.js';
import { cottageOf, cottageRate, freePeasants } from '../core/labour/plots.js';

const { tables, hash } = await loadTables([new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)]);
const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
runWeek(sim); runWeek(sim);
const coal = tables.goods.index.get('coal');
const ctxOf = (world) => ({ tables, world, rng: sim.rng, date: dateOf(world.week), scratch: {}, reason() {}, alert() {} });
const mineIdx = sim.world.buildings.findIndex((b) => b.type === 'coalmine' && !b.closed && b.capacity > 0);

test('the plan is its sales plus refilling the shelf to normal cover over SHELF_REFILL weeks, between 0 and full', () => {
  const bd = { soldAvg: { coal: 10 }, held: { coal: 0 } }, c = coverOf(tables, coal);
  assert.equal(salesPlan(sim.world, tables, bd, coal, 1000), 10 + c * 10 / SHELF_REFILL);
  bd.held.coal = c * 10;
  assert.equal(salesPlan(sim.world, tables, bd, coal, 1000), 10, 'a shelf at normal cover: make what sells');
  bd.held.coal = 100 * 10;
  assert.equal(salesPlan(sim.world, tables, bd, coal, 1000), 0, 'an overfull shelf: make nothing until it drains');
  bd.held.coal = 0;
  assert.equal(salesPlan(sim.world, tables, bd, coal, 12), 12, 'never past full output');
  assert.equal(salesPlan(sim.world, tables, { held: {} }, coal, 50), 50, 'no sales record yet: full');
});

test('a profitable building with a glutted shelf lays off; with an empty shelf and selling all it makes it does not', () => {
  const world = structuredClone(sim.world), bd = world.buildings[mineIdx];
  bd.soldAvg = { ...(bd.soldAvg ?? {}), coal: 1 };
  bd.held = { ...(bd.held ?? {}), coal: 1e6 };
  assert.equal(salesShare(world, tables, bd), 0);
  const ctx = ctxOf(world);
  LM.needs(ctx); LM.decide(ctx);
  const cut = ctx.scratch.emp.cut[mineIdx];
  assert.ok(cut && cut.some((x) => x > 0), 'it lays off');
  assert.ok(bd.idleSales >= 0, 'the share of staff it idles for lack of buyers is recorded (traders count it as spare)');
  const w2 = structuredClone(sim.world), b2 = w2.buildings[mineIdx];
  b2.held = { ...(b2.held ?? {}), coal: 0 };
  b2.soldAvg = { ...(b2.soldAvg ?? {}), coal: 1e6 };
  assert.equal(salesShare(w2, tables, b2), 1, 'sells all it can make: no cap');
});

test('output follows staff: run is the staff over full staff', () => {
  const world = structuredClone(sim.world), bd = world.buildings[mineIdx];
  const ctx = ctxOf(world);
  LM.needs(ctx);
  const full = ctx.scratch.emp.full[mineIdx];
  for (let l = 0; l < bd.emp.length; l++) bd.emp[l] = full[l] * 0.5;
  bd.runPlan = bd.run = 1; // isolate staffing from the settled sales plan
  LM.settleGroups(ctx);
  assert.ok(Math.abs(bd.run - 0.5) < 1e-9, `run ${bd.run}`);
});

test('the plot families spin only what sells: an overfull fabric shelf stops the homespun, a sold-out one makes the full rate', () => {
  const world = structuredClone(sim.world), fabric = tables.goods.index.get('fabric');
  const s = world.buildings.find((b) => b.plot && freePeasants(world, tables, b.state) > 0).state;
  const plot = world.buildings.find((b) => b.plot && b.state === s);
  const full = cottageRate(tables) * freePeasants(world, tables, s);
  plot.soldAvg = { ...(plot.soldAvg ?? {}), fabric: full };
  plot.held = { ...(plot.held ?? {}), fabric: 0 };
  assert.ok(Math.abs(cottageOf(world, tables, s).made - full) < 1e-9 * full, 'sold out: the V3 rate');
  plot.held.fabric = 1000 * full;
  const c = cottageOf(world, tables, s);
  assert.equal(c.made, 0);
  assert.equal(c.cash, 0, 'the leave rule values the plot at what sells');
  assert.ok(fabric !== undefined);
});
