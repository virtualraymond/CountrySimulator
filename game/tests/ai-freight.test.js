// AI freight carriers (17 Dec 2026): an AI nation whose ports turn goods away orders port levels (ai/gaps.js worksFreight),
// tagged freight so the private-return recheck at start does not drop them (investment.queuedCheck).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { queuedCheck } from '../core/finance/investment.js';

const G = (p) => new URL(`../${p}`, import.meta.url);

test('AI nations start port sites where full ports turn goods away; freight items skip the private recheck', async () => {
  const { tables, hash } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
  const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
  for (let w = 0; w < 26; w++) runWeek(sim);
  const ports = sim.world.sites.filter((x) => x.type === 'port' && !x.abandoned);
  assert.ok(ports.length > 0, 'at least one port site started by week 26');
  assert.ok(ports.every((x) => x.size <= 3), 'ordered in steps of at most 3 levels');
  const ctx = { world: sim.world, tables, reason: () => {} };
  assert.deepEqual(queuedCheck(ctx, 0, { state: 0, type: 'port', size: 2, freight: 1 }), { size: 2 });
});
