// Debug switch "free transport" (17 Dec 2026, Raymond: test the price system with transport free and unlimited):
// command debug_free_freight sets world.trade.freeFreight; routes then pay no freight and no leg or port is full.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { COMMANDS } from '../core/trade/tariffs.js';
import { legCapacity, MODE } from '../core/trade/legs.js';
import { debugHtml } from '../ui/screens/freight.js';

const G = (p) => new URL(`../${p}`, import.meta.url);

test('free transport: no freight paid on any route, no capacity limit; off again restores freight costs', async () => {
  const { tables, hash } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
  const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
  const w = sim.world;
  for (let k = 0; k < 2; k++) runWeek(sim);
  const paid = () => w.trade.routes.filter((r) => r.freightUnit > 0 || r.seaUnits > 0).length;
  assert.ok(paid() > 0, 'routes pay freight before the switch');
  const ctx = { world: w, tables, alert: () => {} };
  COMMANDS.debug_free_freight(ctx, { kind: 'debug_free_freight', args: { on: true } });
  assert.equal(w.trade.freeFreight, true);
  for (let k = 0; k < 2; k++) runWeek(sim);
  assert.equal(paid(), 0, 'no route pays freight');
  assert.ok(w.legs.over.every((x) => x === 0), 'no river, canal or rail leg over capacity');
  assert.ok(w.legs.portFull.every((x) => x === 0), 'no port full');
  assert.equal(legCapacity(w, tables, 0, MODE.ROAD), Infinity);
  COMMANDS.debug_free_freight(ctx, { kind: 'debug_free_freight', args: { on: false } });
  for (let k = 0; k < 2; k++) runWeek(sim);
  assert.ok(paid() > 0, 'freight is paid again once off');
});

test('free transport switch on the Freight screen shows its state', () => {
  assert.match(debugHtml(false), /data-free-freight>/);
  assert.match(debugHtml(true), /checked/);
  assert.match(debugHtml(false, true), /turns on next week/);
});
