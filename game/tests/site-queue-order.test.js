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
