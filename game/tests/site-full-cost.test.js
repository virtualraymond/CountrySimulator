// Raymond, 18 Dec 2026: private sites follow Victoria 3. The investment pool starts a project only when it holds the full cost
// (PRODUCTION_BUILDING_AUTONOMOUS_INVESTMENT_WANTED_COST_COVERAGE = 1): credit never covers what cash lacks. Owners still pay
// their share and may borrow the rest; a project the pool cannot cover joins the unfunded queue ("capital is binding").
// Light: test5, one seed, plan() only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { dateOf } from '../core/state.js';
import { createSim } from '../core/tick.js';
import { plan, INVEST } from '../core/finance/investment.js';
import { isStateSite } from '../core/fiscal/statebuild.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), new URL('test5/', MAPS)]);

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
plan(rich.ctx);
const cheapest = new Map();
for (const s of newPriv(rich)) cheapest.set(s.owner, Math.min(cheapest.get(s.owner) ?? Infinity, s.cost));

test('rich owners: every site started costs no more than the pool held, and credit pays only the part above their share', () => {
  assert.ok(cheapest.size > 0, 'rich owners start sites');
  const budget = INVEST.POOL_MONTH * 1e9;
  const byNation = new Map();
  for (const s of newPriv(rich)) byNation.set(s.owner, (byNation.get(s.owner) ?? 0) + s.cost);
  for (const [n, cost] of byNation) assert.ok(cost <= budget * (1 + 1e-9), `nation ${n} started ${cost} on a pool of ${budget}`);
  assert.ok(newPriv(rich).some((s) => s.loanId >= 0 && s.credit > 0 && s.credit < s.cost), 'banks lend: owners pay their share and borrow the rest');
});

test('little cash, banks with room: no private site starts on credit for what cash lacks; it waits unfunded', () => {
  const [n, c] = [...cheapest][0];
  const S = setup(0.6 * c / INVEST.POOL_MONTH);   // the pool holds 60% of the cheapest project: its owners' share fits, the cost does not
  plan(S.ctx);
  assert.equal(newPriv(S).filter((s) => s.owner === n).length, 0, 'no site starts');
  assert.ok(S.w.invest.unfunded[n] >= 1, 'the profitable projects show in the unfunded queue');
});

test('the same project starts once its owners hold its full cost', () => {
  const [n, c] = [...cheapest][0];
  const S = setup(1.05 * c / INVEST.POOL_MONTH);
  plan(S.ctx);
  const got = newPriv(S).filter((s) => s.owner === n);
  assert.ok(got.length >= 1, 'a site starts');
  for (const s of got) assert.ok(s.cost <= 1.05 * c * (1 + 1e-9));
});
