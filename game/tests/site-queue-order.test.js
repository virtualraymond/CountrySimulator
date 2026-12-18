// Raymond, 17 Dec 2026: a short construction sector serves sites in queue order (priority first, then oldest), not pro rata.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HOLDER } from '../core/money.js';
import { queueSiteService } from '../core/finance/investment.js';

const book = (rows) => ({
  nBuy: rows.length,
  bType: Int8Array.from(rows.map((r) => r.type ?? HOLDER.SITE)),
  bId: Int32Array.from(rows.map((r) => r.id)),
  bQty: Float64Array.from(rows.map((r) => r.qty)),
  bGot: Float64Array.from(rows.map((r) => r.got)),
});

test('a short sector fills the oldest site first, priority sites before it; the total is kept', () => {
  const world = { sites: [{ priority: false }, { priority: false }, { priority: true }] };
  // pro rata gave each site half of its 6-point order: 9 points in all
  const b = book([{ id: 0, qty: 6, got: 3 }, { id: 1, qty: 6, got: 3 }, { id: 2, qty: 6, got: 3 }]);
  queueSiteService(world, b);
  assert.deepEqual([...b.bGot], [3, 0, 6], 'priority site full, then the oldest, the newest waits');
});

test('other buyers keep what they got, and a sector with room changes nothing', () => {
  const world = { sites: [{}, {}] };
  const b = book([{ id: 7, qty: 4, got: 2, type: HOLDER.HOUSEHOLDS }, { id: 1, qty: 6, got: 3 }, { id: 0, qty: 6, got: 3 }]);
  queueSiteService(world, b);
  assert.deepEqual([...b.bGot], [2, 0, 6]);
  const full = book([{ id: 0, qty: 6, got: 6 }, { id: 1, qty: 6, got: 6 }]);
  queueSiteService(world, full);
  assert.deepEqual([...full.bGot], [6, 6]);
});

test('the law share: government sites get the state share in their own order, private the rest; unused points cross over', () => {
  const G = { ownerType: HOLDER.TREASURY, purpose: 'state' }, P = { ownerType: HOLDER.OWNERS };
  // private sites 0, 1 are older than government sites 2, 3; 8 points in all, every site wants 6
  const world = { sites: [{ ...P }, { ...P }, { ...G }, { ...G }] };
  const b = book([{ id: 0, qty: 6, got: 2 }, { id: 1, qty: 6, got: 2 }, { id: 2, qty: 6, got: 2 }, { id: 3, qty: 6, got: 2 }]);
  queueSiteService(world, b, 0.25);
  assert.deepEqual([...b.bGot], [6, 0, 2, 0], 'Laissez-faire 25%: the top government site gets 2, the oldest private site 6');
  const c = book([{ id: 0, qty: 6, got: 2 }, { id: 1, qty: 6, got: 2 }, { id: 2, qty: 6, got: 2 }, { id: 3, qty: 6, got: 2 }]);
  queueSiteService(world, c, 0.75);
  assert.deepEqual([...c.bGot], [2, 0, 6, 0], '75%: the top government site full, private the rest');
  const d = book([{ id: 0, qty: 1, got: 2 }, { id: 2, qty: 6, got: 2 }, { id: 3, qty: 6, got: 2 }]);
  queueSiteService(world, d, 0.25);
  assert.deepEqual([...d.bGot], [1, 5, 0], 'private wants only 1: the rest of its share goes to the government queue');
});

// Raymond, 18 Dec 2026: scarce points go by the Economic system law, like every other shortage. Under the market law private
// sites bid with what a point earns them (pointReturn), so the industry a shortage makes profitable is built first.
test('market law: the site whose point earns most is served first; traditional law keeps the oldest first', async () => {
  const { loadTables } = await import('../data/load.js');
  const { createSim, runWeek } = await import('../core/tick.js');
  const { pointReturn } = await import('../core/finance/investment.js');
  const { ECON } = await import('../core/state.js');
  const G = (p) => new URL(`../${p}`, import.meta.url);
  const { tables, hash } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
  const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
  runWeek(sim);
  const w = sim.world, s = 0, n = w.states.nation[s];
  const types = tables.buildings.rows.map((r) => r.id).filter((id) => !tables.buildings.rows[tables.buildings.index.get(id)].public && id !== 'construction')
    .map((id) => ({ id, v: pointReturn(w, tables, s, id) })).filter((x) => Number.isFinite(x.v) && x.v !== 0).sort((a, b) => a.v - b.v);
  const low = types[0], high = types[types.length - 1];
  assert.ok(high.v > low.v, `two building types earn different amounts a point (${low.id} ${low.v}, ${high.id} ${high.v})`);
  const P = { ownerType: HOLDER.OWNERS, nation: n, state: s };
  w.sites = [{ ...P, type: low.id }, { ...P, type: high.id }];   // the less profitable site is the older one
  const run = (econ) => {
    w.nations.econ[n] = econ;
    const b = book([{ id: 0, qty: 6, got: 3 }, { id: 1, qty: 6, got: 3 }]);
    queueSiteService(w, b, null, tables);
    return [...b.bGot];
  };
  assert.deepEqual(run(ECON.MARKET), [0, 6], 'market: the newer site that earns more a point is filled first');
  assert.deepEqual(run(ECON.TRADITIONAL), [6, 0], 'traditional: the oldest first');
  assert.deepEqual(run(ECON.MIXED), [0, 6], 'mixed: as the market');
});
