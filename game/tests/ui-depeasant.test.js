// Depeasanting views (DEPEASANTING s.9): the worker's 'depeasant' detail and method extras read a real world without
// changing it, and the pure HTML builders show icon-paired colour, hover text and no stale "50% for 4 weeks".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { hashWorld } from '../core/state.js';
import { depeasant, hiresOf, methodExtras } from '../worker/depeasant.js';
import { peasantGaugeHtml, bindingChipHtml, hiresHtml, methodCostHtml, rampNote } from '../ui/kit/peasants.js';
import { methodCardsHtml } from '../ui/screens/building.js';

const ROOT = new URL('../', import.meta.url);
const SRC = [new URL('data/tables/', ROOT), new URL('data/aurelith/', ROOT)];

test('depeasant detail: pool per state, threshold = 1.1 x income, one binding factor; the world is untouched', async () => {
  const { tables, hash } = await loadTables(SRC);
  const sim = createSim({ tables, tablesHash: hash, seed: 1 });
  for (let i = 0; i < 6; i++) runWeek(sim);
  const env = { sim, me: 0 };
  const before = hashWorld(sim.world);
  const d = depeasant(env);
  assert.equal(hashWorld(sim.world), before);
  assert.ok(d.states.length > 0);
  for (const s of d.states) { assert.ok(s.peasants >= 0); assert.ok(Math.abs(s.threshold - 1.1 * s.income) < 1e-9); }
  assert.ok(['capital', 'labour', 'resources'].includes(d.binding.kind));
  const html = peasantGaugeHtml(JSON.parse(JSON.stringify(d)));
  assert.match(html, /Peasant pool/); assert.match(html, /title="/);
  const bd = sim.world.buildings.findIndex((b) => !b.plot && b.capacity > 0 && (b.emp?.length ?? 0) > 0);
  if (bd >= 0) { const h = hiresOf(env, sim.world.buildings[bd]); if (h) assert.ok(h.demand >= 0); }
});

test('builders: binding chip carries icon and hover; hires and method cost lines; the stale text is gone', () => {
  const b = { kind: 'capital', capital: { count: 3, cost: 120 }, labour: { count: 0, quotaStates: 0 }, resources: { short: 1, loss: 0 } };
  const chip = bindingChipHtml(b);
  assert.match(chip, /Capital/); assert.match(chip, /data-ic="coin"/); assert.match(chip, /Labour: no building/);
  assert.match(hiresHtml({ staff: 2, wage: 3, peasantSpend: 0.5, demand: 5 }), /Demand from hires/);
  const card = { current: false, rampMonths: 12, knowHow: 0, equipCost: 40, equip: [], breakEven: { factor: 1.4, wage: 4.2, wageNow: 3, pays: false } };
  const c = methodCostHtml(card);
  assert.doesNotMatch(c, /Equipment bill|ramp/i, 'switches are free and instant (17 Dec 2026)'); assert.match(c, /Break-even wage/);
  const mc = methodCardsHtml({ cards: [{ id: 'a', name: 'A', current: true, open: true, inputs: [], outputs: [], staff: {}, staffDelta: {}, profit: 1, revenue: 1, inputCost: 0, wages: 0, rampMonths: 3 }], canSwitch: false, lockLeft: 0 }, { goods: { rows: [] }, professions: { rows: [] } }, {});
  assert.doesNotMatch(mc, /for 4 weeks/); assert.match(rampNote, /free/);
});
