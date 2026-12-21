import { economyFixture } from './economy-fixture.js';
// Debug toggle (17 Dec 2026): set_private_ban stops new private construction in every nation (investment.js plan);
// turning it off lets investors start again. Light: chain, one seed, plan() only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { dateOf } from '../core/state.js';
import { createSim } from '../core/tick.js';
import { COMMANDS } from '../core/commands/index.js';
import { plan } from '../core/finance/investment.js';
import { isStateSite } from '../core/fiscal/statebuild.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);

function setup() {
  const sim = createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836 });
  const ctx = { world: sim.world, tables: sim.tables, rng: sim.rng, date: dateOf(3, sim.world.startYear), scratch: {},
    alerts: [], reasons: [], issue() {}, reason() {}, alert() {} };
  const w = sim.world;
  w.nations.ownersCash.fill(1e9);                // every nation's owners can afford to build
  return { ctx, w };
}
const privSites = (w) => (w.sites ?? []).filter((s) => !isStateSite(s)).length;
const cmd = (ctx, on) => COMMANDS.set_private_ban(ctx, { kind: 'set_private_ban', nation: 't5_a', args: { on } });

test('banned: plan starts no private site; lifted: investors start again', () => {
  const a = setup();
  cmd(a.ctx, true);
  assert.equal(a.w.invest.banPrivate, 1);
  const before = privSites(a.w);
  plan(a.ctx);
  assert.equal(privSites(a.w), before);

  const b = setup();
  cmd(b.ctx, true);
  cmd(b.ctx, false);
  const before2 = privSites(b.w);
  plan(b.ctx);
  assert.ok(privSites(b.w) > before2, 'with the ban off, rich owners start at least one private site');
});
