import { economyFixture } from './economy-fixture.js';
// Raymond, 18 Dec 2026: owners pay a new private project from their investment pool as far as it reaches and borrow only the
// shortfall (no owners' share by law). Rich owners (pool >= cost) take no loan; a short pool borrows the difference; with no
// bank room the project shrinks to the pool or waits unfunded. Light: chain, one seed, plan() only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { dateOf } from '../core/state.js';
import { createSim } from '../core/tick.js';
import { plan, INVEST } from '../core/finance/investment.js';
import { isStateSite } from '../core/fiscal/statebuild.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);

function setup(cash) {
  const sim = createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836 });
  const ctx = { world: sim.world, tables: sim.tables, rng: sim.rng, date: dateOf(3, sim.world.startYear), scratch: {},
    alerts: [], reasons: [], issue() {}, reason() {}, alert() {} };
  const w = sim.world;
  w.nations.ownersCash.fill(cash);
  w.banks.room.fill(1e12);   // banks could lend for any project
  w.sites ??= [];
  return { ctx, w, start: w.sites.length };
}
const newPriv = (S) => S.w.sites.slice(S.start).filter((s) => !isStateSite(s) && !s.retool);

// the cheapest private project rich owners start, per nation
const rich = setup(1e9);
const cash0 = Array.from(rich.w.nations.ownersCash);
plan(rich.ctx);
const cheapest = new Map(), spent = new Map();
for (const s of newPriv(rich)) {
  cheapest.set(s.owner, Math.min(cheapest.get(s.owner) ?? Infinity, s.cost));
  spent.set(s.owner, (spent.get(s.owner) ?? 0) + s.cost);
}

test('rich owners: every private site has loan 0 and equity = cost; the pool pays the whole cost', () => {
  assert.ok(cheapest.size > 0, 'rich owners start sites');
  for (const s of newPriv(rich)) {
    assert.equal(s.loanId, -1, 'no loan opened');
    assert.equal(s.credit, 0, 'no credit line');
    assert.ok(Math.abs(s.cash - s.cost) <= 1e-6 * s.cost, 'equity paid in = cost');
  }
  for (const [n, cost] of spent) {
    assert.ok(Math.abs((cash0[n] - rich.w.nations.ownersCash[n]) - cost) <= 1e-6 * cost, 'the pool fell by the whole cost');
    assert.ok(cost <= 1e9 * (1 + 1e-9), 'never more than the pool held');
  }
});

test('a pool holding 40% of the cheapest project, a bank with room: owners pay what they hold, the bank lends the rest', () => {
  const [n, c] = [...cheapest][0];
  const S = setup(0.4 * c);
  plan(S.ctx);
  const mine = newPriv(S).filter((s) => s.owner === n);
  assert.ok(mine.length >= 1, 'a site starts');
  const cost = mine.reduce((t, s) => t + s.cost, 0), cash = mine.reduce((t, s) => t + s.cash, 0), credit = mine.reduce((t, s) => t + s.credit, 0);
  assert.ok(Math.abs(cash - 0.4 * c) <= 1e-6 * c, 'equity = the pool');
  assert.ok(Math.abs(credit - (cost - 0.4 * c)) <= 1e-6 * c, 'loan = the shortfall');
  assert.ok(mine.some((s) => s.loanId >= 0), 'the shortfall is a bank loan');
});

test('a pool holding 40% of the cheapest project, no bank with room: the project shrinks to the pool or waits unfunded', () => {
  const [n, c] = [...cheapest][0];
  const S = setup(0.4 * c);
  S.w.banks.room.fill(0);
  plan(S.ctx);
  const mine = newPriv(S).filter((s) => s.owner === n);
  for (const s of mine) { assert.equal(s.loanId, -1, 'no loan'); assert.ok(s.cost <= 0.4 * c * (1 + 1e-6), 'no more than the pool covers'); }
  if (!mine.length) assert.ok(S.w.invest.unfunded[n] >= 1, 'it shows in the unfunded queue');
});
