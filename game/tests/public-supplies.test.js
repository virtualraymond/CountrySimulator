import { economyFixture } from './economy-fixture.js';
// Pricing audit (Raymond, 19 Dec 2026): public buildings buy their materials at the market price, paid by their owner, and a
// shortage cuts their service (Victoria 3's penalty, at most half); a buyer whose bid equals the clearing price is served.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { HOLDER } from '../core/money.js';
import { shelfPrice } from '../core/market/curve.js';
import { CLS } from '../core/market/rationing.js';
import { Book, clearUniform } from '../core/market/clearing.js';
import { createSim, runWeek } from '../core/tick.js';
import { inFactorOf } from '../core/progress/public.js';
import { RUN_TAG, RUN_SLOT } from '../core/production.js';

const FULL = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const CHAIN = [new URL('../maps/testmodel/', import.meta.url), economyFixture('chain')];

test('a building bid exactly at the clearing price is served', async () => {
  const { tables } = await loadTables(CHAIN);
  const world = { markets: { price: new Float64Array(1) }, services: null, dims: { nStates: 1 } };
  const ctx = { tables, world, scratch: {} };
  let failed = 0;
  for (let q = 1; q <= 99; q++) {
    // The bid is exactly the ask for the last of q units, including the taper.
    const p = shelfPrice(10, 4, 100 - q, 100, 6);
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
  runWeek(sim);
  const { world } = sim, charges = new Map();
  runWeek(sim, { observe: { book(ctx, bk) {
    for (let i = 0; i < bk.nBuy; i++) {
      if (bk.bType[i] !== HOLDER.BUILDING || bk.bTag[i] > RUN_TAG(0)) continue;
      const bd = world.buildings[bk.bId[i]];
      charges.set(bd, (charges.get(bd) ?? 0) + bk.bGot[i] * bk.pStar);
    }
  } } });
  const pub = new Set(tables.buildings.rows.filter((r) => r.public).map((r) => r.id));
  for (const bd of world.buildings) {
    if (bd.type === 'government_offices' && !bd.method) assert.equal(bd.runFill?.length ?? 0, 0);
  }
  let ordered = 0, filled = 0, paid = 0, trade = 0;
  for (const bd of world.buildings) {
    if (!pub.has(bd.type) || bd.closed || !charges.has(bd)) continue;
    assert.ok(Math.abs(bd.acct.inputs - charges.get(bd)) < 1e-8, bd.id + ' pays for delivered materials once');
    ordered++;
    if (charges.get(bd) > 0) filled++;
    paid += bd.acct.inputs;
    if (bd.type === 'trade_centre') { trade++; assert.equal(bd.ownerType, HOLDER.OWNERS); }
    for (const x of bd.runFill) assert.ok(x >= 0 && x <= 1);
  }
  assert.ok(ordered > 0, 'public buildings post material orders');
  assert.ok(filled > 0, 'some of them are delivered');
  assert.ok(paid > 0, 'and paid for');
  assert.ok(trade > 0, 'trade centres order too, as the owners\' buildings');
});
