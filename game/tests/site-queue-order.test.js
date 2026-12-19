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

test('latest front order takes scarce points ahead of priority work', () => {
  const world = { sites: [{ priority: true }, { front: 1 }, { front: 2 }, { front: 2 }] };
  const b = book(world.sites.map((_, id) => ({ id, qty: 6, got: 2 })));
  queueSiteService(world, b);
  assert.deepEqual([...b.bGot], [0, 0, 6, 2]);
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
