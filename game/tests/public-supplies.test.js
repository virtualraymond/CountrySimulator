// Pricing audit (Raymond, 19 Dec 2026): public buildings buy their materials at the market price, paid by their owner, and a
// shortage cuts their service (Victoria 3's penalty, at most half); a buyer whose bid equals the clearing price is served.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { HOLDER } from '../core/money.js';
import { CLS } from '../core/market/rationing.js';
import { Book, clearUniform } from '../core/market/clearing.js';
import { createSim, runWeek } from '../core/tick.js';
import { inFactorOf } from '../core/progress/public.js';
import { RUN_TAG, RUN_SLOT } from '../core/production.js';

const FULL = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const TEST5 = [new URL('../maps/testmodel/', import.meta.url), new URL('../maps/test5/', import.meta.url)];

test('a building bid exactly at the clearing price is served', async () => {
  const { tables } = await loadTables(TEST5);
  const world = { markets: { price: new Float64Array(1) }, services: null, dims: { nStates: 1 } };
  const ctx = { tables, world, scratch: {} };
  let failed = 0;
  for (let q = 1; q <= 99; q++) {
    // one seller: shelf 100, normal sales 100, cover 6, base 10; it offers q units at p = 10 x (600 / (100 - q))^(1/4)
    const p = 10 * Math.pow(600 / (100 - q), 1 / 4);
    if (p >= 17.5) continue;
    const bk = new Book(); bk.reset(0, 0, false);
    bk.addSellAt(HOLDER.BUILDING, 0, 100, -1, 100, 10);
    bk.addBuyAt(HOLDER.BUILDING, 1, q, p, CLS.BUILDING, -1, 0, 0);
    clearUniform(ctx, bk, { base: 10, cover: 6, eta: 4 });
    if (!(bk.bGot[0] > q * (1 - 1e-6))) failed++;
  }
  assert.equal(failed, 0);
});

test('run tags round-trip and stay clear of -1 and carting (-2)', () => {
  for (let k = 0; k < 5; k++) { assert.ok(RUN_TAG(k) <= -3); assert.equal(RUN_SLOT(RUN_TAG(k)), k); }
});

test('shortage penalty: at most half, none when supplied', () => {
  assert.equal(inFactorOf({}), 1);
  assert.equal(inFactorOf({ runFill: [1, 1] }), 1);
  assert.equal(inFactorOf({ runFill: [0, 1] }), 0.5);
  assert.equal(inFactorOf({ runFill: [0.6] }), 0.8);
  assert.equal(inFactorOf({ inFill: [0.2], runFill: [1] }), 0.6);
});

test('1836 start: public buildings order and buy their materials, paid once by their owners', async () => {
  const { tables, hash } = await loadTables(FULL);
  const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
  runWeek(sim); runWeek(sim);
  const { world } = sim;
  const pub = new Set(tables.buildings.rows.filter((r) => r.public).map((r) => r.id));
  let ordered = 0, filled = 0, paid = 0, trade = 0;
  for (const bd of world.buildings) {
    if (!pub.has(bd.type) || bd.closed || !bd.runFill?.length) continue;
    ordered++;
    if (bd.runFill.some((x) => x > 0)) filled++;
    paid += bd.acct.inputs;
    if (bd.type === 'trade_centre') { trade++; assert.equal(bd.ownerType, HOLDER.OWNERS); }
    for (const x of bd.runFill) assert.ok(x >= 0 && x <= 1);
  }
  assert.ok(ordered > 0, 'public buildings post material orders');
  assert.ok(filled > 0, 'some of them are delivered');
  assert.ok(paid > 0, 'and paid for');
  assert.ok(trade > 0, 'trade centres order too, as the owners\' buildings');
});
