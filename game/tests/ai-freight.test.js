// AI freight carriers (17 Dec 2026): an AI nation whose ports turn goods away orders port levels (ai/gaps.js worksFreight),
// tagged freight so the private-return recheck at start does not drop them (investment.queuedCheck).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { queuedCheck } from '../core/finance/investment.js';
import { freightNeeds, worksFreight, FREIGHT } from '../core/ai/gaps.js';
import { portCapacity, ports } from '../core/trade/legs.js';
import { COMMAND_HANDLERS } from '../core/tick.js';
import { isStateSite } from '../core/fiscal/statebuild.js';
import { BAND } from '../core/ai/score.js';
import { atS } from '../core/services.js';
import { listServices } from '../core/state.js';

const G = (p) => new URL(`../${p}`, import.meta.url);

test('AI nations start port sites where full ports turn goods away; freight items skip the private recheck', async () => {
  // Deterministic (19 Dec 2026): a shipping shortfall is forced in one port state of an AI nation and the works desk is
  // called that week, rather than waiting for one to arise on the real start (it hung on one marginal order there).
  const { tables, hash } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
  const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
  for (let w = 0; w < 3; w++) runWeek(sim);
  const world = sim.world, kS = listServices(tables).findIndex((r) => r.id === 'shipping');
  const P = ports(world, tables);
  const s = P.levels.findIndex((lv, i) => lv > 0 && world.states.nation[i] > 0);
  assert.ok(s >= 0 && kS >= 0, 'an AI nation has a port');
  const n = world.states.nation[s];
  world.fiscal.queue = world.fiscal.queue.filter((q) => q.nation !== n);
  world.sites = world.sites.filter((x) => !(isStateSite(x) && world.states.nation[x.state] === n));   // the settled start carries state sites under way: free the desk's room and the port
  world.ai.band[n] = BAND.IN;
  world.nations.treasury[n] = Math.max(world.nations.treasury[n], 1e7);
  world.services.demand[atS(world, s, kS)] = 1e6;            // ships asked for far beyond what the port makes
  const need = freightNeeds({ world, tables }, n).find((x) => x.s === s && x.type === 'port');
  assert.ok(need && need.ratio < FREIGHT.DESIRED, 'the forced shortfall lists the port');
  const reasons = [];
  const ctx = { world, tables, rng: sim.rng, scratch: {}, handlers: COMMAND_HANDLERS, reason: (r) => reasons.push(r), alert() {},
    issue: (cmd) => sim.inbox.push({ ...cmd, src: 'ai' }) };
  assert.equal(worksFreight(ctx, n), true, 'the works desk orders the port');
  const cmd = sim.inbox.at(-1);
  assert.equal(cmd.kind, 'state_build'); assert.equal(cmd.args.type, 'port'); assert.equal(cmd.args.freight, true);
  assert.ok(cmd.args.size >= 1 && cmd.args.size <= 3, 'ordered in steps of at most 3 levels');
  // Victoria 3's infrastructure thresholds: under CRITICAL x what is asked of it is a priority order
  const r = reasons.find((x) => x.because?.some((b) => b.factor === 'freight_capacity_ratio'));
  assert.equal(cmd.args.priority, r.because.find((b) => b.factor === 'freight_capacity_ratio').value < FREIGHT.CRITICAL);
  // the order lands in the queue next week and starts as a site
  for (let w = 0; w < 4 && !world.sites.some((x) => x.type === 'port' && x.state === s && !x.abandoned); w++) runWeek(sim);
  assert.ok(world.sites.some((x) => x.type === 'port' && x.state === s && !x.abandoned), 'the port site started');
  const qctx = { world, tables, reason: () => {} };
  assert.deepEqual(queuedCheck(qctx, 0, { state: 0, type: 'port', size: 2, freight: 1 }), { size: 2 });
});

test('Aurelith ships goods to multiple destinations throughout the first twelve weeks', async () => {
  const { tables, hash } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
  const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
  for (let week = 1; week <= 12; week++) {
    runWeek(sim);
    const routes = sim.world.trade.routes.filter(r => r.shipped > 0 && r.dst >= 0);
    assert.ok(new Set(routes.map(r => r.dst)).size > 1, 'multiple destinations in week ' + week);
    for (const route of routes) assert.ok(route.arrived >= route.shipped, 'shipment received this week');
  }
});

test('freightNeeds sizes an installed carrier against a controlled 1.2 capacity threshold', async () => {
  const { tables, hash } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
  const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
  runWeek(sim);
  const world = sim.world, ctx = { world, tables, reason() {} };
  const s = ports(world, tables).levels.findIndex(lv => lv > 0);
  const k = listServices(tables).findIndex(row => row.id === 'shipping');
  assert.ok(s >= 0 && k >= 0);
  const i = atS(world, s, k), n = world.states.nation[s];
  const need = () => freightNeeds(ctx, n).find(x => x.type === 'port' && x.s === s);
  // Installed output can exceed staffed supply. Measure it before bracketing the threshold.
  world.services.demand[i] = 1e6;
  const capacity = need().ratio * world.services.demand[i];
  assert.ok(capacity > 0);
  world.services.demand[i] = capacity / (FREIGHT.DESIRED + 0.01);
  assert.equal(need(), undefined);
  world.services.demand[i] = capacity / (FREIGHT.DESIRED - 0.01);
  const shortage = need();
  assert.ok(shortage.ratio < FREIGHT.DESIRED && shortage.size >= 1);
  world.services.demand[i] = capacity * 3;
  assert.ok(need().size > shortage.size);
});

test('a port has no goods cap: its limit is the shipping it makes, as in Victoria 3', () => {
  assert.equal(portCapacity(1), Infinity);
  assert.equal(portCapacity(0), 0);
});
