import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Book, clearUniform, SERVICE_COVER, ETA } from '../core/market/clearing.js';
import { arrive, precreditDelivery } from '../core/trade/traders.js';
import { decodeValue, encodeValue } from '../saves/codec.js';
import { openFreightRates } from '../core/services.js';

test('freight promotes once across a fork, leaving lodging alone', () => {
  const tables = { services: { rows: [{ id: 'shipping' }, { id: 'lodging' }] } };
  const services = { price: [9, 4], base: [10, 10], lastPrice: [8, 3], pe: [8, 3], band: [0, 0] };
  const world = { week: 6, dims: { nStates: 1 }, services };
  openFreightRates({ world, tables });
  assert.deepEqual(services.price, [9, 4]);
  services.nextFreightPrice = new Float64Array([22, 8]);
  services.freightDueWeek = 7;
  const fork = structuredClone(world);
  fork.week++;
  openFreightRates({ world: fork, tables });
  openFreightRates({ world: fork, tables });
  assert.deepEqual(fork.services.price, [17.5, 4]);
  assert.deepEqual(fork.services.lastPrice, [9, 3]);
  assert.deepEqual(fork.services.pe, [17.5, 3]);
  assert.equal(fork.services.freightDueWeek, undefined);
  assert.equal(services.freightDueWeek, 7);
});

test('an empty carrier cell responds only to supported unmet demand', () => {
  const ctx = { world: { dims: { nStates: 1 }, services: { price: [10], band: [0] } } };
  const book = new Book();
  for (const [freightExtras, expected] of [[[], 10], [[{ qty: 4, limit: 10.5 }], 10.5], [[{ qty: 4, limit: 14 }], 11]]) {
    book.reset(0, 0, true);
    clearUniform(ctx, book, { base: 10, bookedPrice: 10, floor: 7, cover: SERVICE_COVER, eta: ETA, freightExtras });
    assert.equal(book.pStar, 10);
    assert.ok(Math.abs(book.nextFreightPrice - expected) < 1e-10);
  }
});

test('a current receipt and a delayed legacy lot land exactly once across reload', () => {
  const route = { key: 'a', nation: 0, src: 0, dst: 1, good: 0, seedWeeks: 3, seed: 11 };
  const world = { week: 6, dims: { nStates: 2, nGoods: 1 }, stocks: { inTransit: [0, 7], qty: [0, 0] },
    trade: { held: [0, 0], landed: [0, 0], routes: [route],
      lots: [{ route: 'a', nation: 0, src: 0, dst: 1, good: 0, qty: 7, arrive: 7 }] } };
  const ctx = { world, scratch: {} };
  arrive(ctx);
  assert.equal(route.arrived, 0);
  precreditDelivery(ctx, 0, 4);
  assert.throws(() => precreditDelivery(ctx, 0, 4), /Duplicate/);
  assert.equal(world.stocks.qty[1], 4);
  assert.equal(world.stocks.inTransit[1], 7);
  const save = decodeValue(JSON.parse(JSON.stringify(encodeValue(world))));
  save.week++;
  arrive({ world: save });
  assert.equal(save.trade.routes[0].arrived, 7);
  assert.equal(save.trade.held[1], 11);
  assert.equal(save.stocks.inTransit[1], 0);
  save.week++;
  arrive({ world: save });
  assert.equal(save.stocks.qty[1], 11);
  assert.equal(save.trade.lots.length, 0);
});
