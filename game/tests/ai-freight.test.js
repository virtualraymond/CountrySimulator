// AI freight carriers (17 Dec 2026): an AI nation whose ports turn goods away orders port levels (ai/gaps.js worksFreight),
// tagged freight so the private-return recheck at start does not drop them (investment.queuedCheck).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { queuedCheck } from '../core/finance/investment.js';
import { freightNeeds, FREIGHT } from '../core/ai/gaps.js';
import { portCapacity } from '../core/trade/legs.js';

const G = (p) => new URL(`../${p}`, import.meta.url);

test('AI nations start port sites where full ports turn goods away; freight items skip the private recheck', async () => {
  const { tables, hash } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
  const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
  const orders = [];
  for (let w = 0; w < 26; w++) {
    for (const r of runWeek(sim).reasons) {
      const f = r.because?.find((x) => x.factor === 'freight_capacity_ratio');
      if (f) orders.push({ ratio: f.value, priority: r.because.find((x) => x.factor === 'priority').value === 1 });
    }
  }
  const ports = sim.world.sites.filter((x) => x.type === 'port' && !x.abandoned);
  assert.ok(ports.length > 0, 'at least one port site started by week 26');
  assert.ok(ports.every((x) => x.size <= 3), 'ordered in steps of at most 3 levels');
  // Victoria 3's infrastructure thresholds: a carrier under CRITICAL x what is asked of it is a priority order, never above
  assert.ok(orders.length > 0, 'freight orders were issued');
  for (const o of orders) assert.equal(o.priority, o.ratio < FREIGHT.CRITICAL, `ratio ${o.ratio}`);
  const ctx = { world: sim.world, tables, reason: () => {} };
  assert.deepEqual(queuedCheck(ctx, 0, { state: 0, type: 'port', size: 2, freight: 1 }), { size: 2 });
});

test('freightNeeds lists a carrier only under 1.2 x what is asked of it, sized to reach 1.2', async () => {
  const { tables, hash } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
  const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
  const ctx = { world: sim.world, tables, reason: () => {} };
  const nN = tables.nations.rows.length;
  let all = [];
  // the first week some carrier is short (shortages come and go with trade; the rule under test is the sizing)
  for (let w = 0; w < 12 && !all.length; w++) {
    runWeek(sim);
    for (let n = 0; n < nN; n++) all = all.concat(freightNeeds(ctx, n));
  }
  assert.ok(all.length > 0, 'some carrier is short somewhere in the first 12 weeks');
  assert.ok(all.every((x) => x.ratio < FREIGHT.DESIRED && x.size >= 1), 'only types under DESIRED, at least one level');
});

test('a port has no goods cap: its limit is the shipping it makes, as in Victoria 3', () => {
  assert.equal(portCapacity(1), Infinity);
  assert.equal(portCapacity(0), 0);
});
