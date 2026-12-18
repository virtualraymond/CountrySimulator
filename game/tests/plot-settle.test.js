// Who works a family plot is a Peasant (Raymond 18 Dec 2026, design/pops-wages-needs.md): wage workers who reach the plot
// become Cottagers with their families at once (toPlot); any left parked from an old save settle at the month end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import { labourParams } from '../core/labour/params.js';
import { settle, toPlot, plotWorkers } from '../core/labour/plots.js';
import { workers } from '../core/labour/market.js';
import { moneyTotal } from '../core/money.js';

const ROOT = new URL('../', import.meta.url);
const SRC = [new URL('data/tables/', ROOT), new URL('data/aurelith/', ROOT)];

test('settle: wage workers left on the plot all become Peasants, plot workers unchanged, money conserved', async () => {
  const { tables, hash } = await loadTables(SRC);
  const sim = createSim({ tables, tablesHash: hash, seed: 1 });
  const world = sim.world, LP = labourParams(tables), H = world.households, nP = LP.nP;
  let s = -1;
  for (let t = 0; t < world.dims.nStates; t++) if (H.rural[t] && workers(world, LP, t, LP.fa) > 10) { s = t; break; }
  assert.ok(s >= 0, 'a rural state with Farm laborers');
  for (let i = 0; i < H.onPlot.length; i++) H.onPlot[i] = 0;
  const g = s * nP + LP.fa, park = 0.5 * workers(world, LP, s, LP.fa);
  H.onPlot[g] = park;
  const co0 = workers(world, LP, s, LP.co), fa0 = workers(world, LP, s, LP.fa);
  const P0 = plotWorkers(world, tables, s, world.labour.coOwnS?.[s] ?? 0), m0 = moneyTotal(world);
  const ctx = { world, tables, alert() {}, reason() {} };
  const moved = settle(ctx);
  const x = park;
  assert.ok(Math.abs(moved - x) < 1e-6 * park, `moved ${moved} vs ${x}`);
  assert.ok(Math.abs(H.onPlot[g] - (park - x)) < 1e-6 * park);
  assert.ok(Math.abs(workers(world, LP, s, LP.co) - (co0 + x)) < 1e-6 * park, 'Cottagers gain the settlers');
  assert.ok(Math.abs(workers(world, LP, s, LP.fa) - (fa0 - x)) < 1e-6 * park, 'Farm laborers lose them');
  const P1 = plotWorkers(world, tables, s, world.labour.coOwnS?.[s] ?? 0);
  assert.ok(Math.abs(P1 - P0) < 1e-6 * Math.max(1, P0), `plot workers ${P0} -> ${P1}`);
  assert.ok(Math.abs(moneyTotal(world) - m0) < 1e-6 * Math.max(1, Math.abs(m0)), 'money conserved');
});

test('toPlot: jobless Farm laborers reaching the plot are Peasants at once; plot workers rise by them, money conserved', async () => {
  const { tables, hash } = await loadTables(SRC);
  const sim = createSim({ tables, tablesHash: hash, seed: 1 });
  const world = sim.world, LP = labourParams(tables), H = world.households, nP = LP.nP;
  let s = -1;
  for (let t = 0; t < world.dims.nStates; t++) if (H.rural[t] && workers(world, LP, t, LP.fa) > 10) { s = t; break; }
  assert.ok(s >= 0, 'a rural state with Farm laborers');
  const co0 = workers(world, LP, s, LP.co), fa0 = workers(world, LP, s, LP.fa), on0 = H.onPlot[s * nP + LP.fa];
  const P0 = plotWorkers(world, tables, s, world.labour.coOwnS?.[s] ?? 0), m0 = moneyTotal(world), x = 0.1 * fa0;
  const moved = toPlot({ world, tables, alert() {}, reason() {} }, s, LP.fa, x);
  assert.ok(Math.abs(moved - x) < 1e-6 * x, `moved ${moved} vs ${x}`);
  assert.equal(H.onPlot[s * nP + LP.fa], on0, 'nobody is parked on the plot in their old profession');
  assert.ok(Math.abs(workers(world, LP, s, LP.co) - (co0 + x)) < 1e-6 * x, 'Peasants gain them');
  assert.ok(Math.abs(workers(world, LP, s, LP.fa) - (fa0 - x)) < 1e-6 * x, 'Farm laborers lose them');
  const P1 = plotWorkers(world, tables, s, world.labour.coOwnS?.[s] ?? 0);
  assert.ok(Math.abs(P1 - (P0 + x)) < 1e-6 * Math.max(1, P0), `plot workers ${P0} -> ${P1}`);
  assert.ok(Math.abs(moneyTotal(world) - m0) < 1e-6 * Math.max(1, Math.abs(m0)), 'money conserved');
});
