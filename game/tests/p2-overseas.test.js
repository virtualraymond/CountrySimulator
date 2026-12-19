// Phase 2 package D: overseas regions (core/trade/overseas.js) against core/trade/CONTRACTS.md and markets.md s.8.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as ov from '../core/trade/overseas.js';
import { cashCell, HOLDER } from '../core/money.js';
import { createRng } from '../core/rng.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} != ${b}`);

// Small hand-made tables: 3 goods (grain, cloth, shipping service), 2 states, 1 nation, 1 region.
function setup() {
  const rows = (arr) => ({ rows: arr, index: new Map(arr.map((r, i) => [r.id, i])) });
  const tables = {
    goods: rows([
      { id: 'grain', basePrice: 2 }, { id: 'cloth', basePrice: 5 }, { id: 'shipping', kind: 'freight', basePrice: 1 },
    ]),
    nations: rows([{ id: 'n0' }]),
    states: rows([{ id: 's0', nation: 'n0', seaZone: 'west' }, { id: 's1', nation: 'n0', seaZone: null }]),
    buildings: rows([{ id: 'port', output: 'shipping', outPerJobWeek: 40 }]),
    overseas_regions: rows([{ id: 'old', sailWeeks: { west: 4 }, trade: [
      { good: 'grain', side: 'buys', refPrice: 1.2, volume: '6%' },
      { good: 'cloth', side: 'sells', refPrice: 0.9, volume: '10%' },
    ] }]),
  };
  const world = {
    week: 0, dims: { nStates: 2, nNations: 1, nGoods: 3 }, continent: {}, buildings: [],
    nations: { par: Float64Array.of(1), goldNet: new Float64Array(1), ownersCash: Float64Array.of(1000), treasury: new Float64Array(1) },
    trade: { cash: Float64Array.of(1000) },
    flows: {},
  };
  ov.initOverseas(world, tables, Float64Array.of(1000, 200, 0));
  const o0 = world.continent.overseas;
  const start = { shipped: Float64Array.from(o0.shipped), bought: Float64Array.from(o0.bought) };
  o0.shipped.fill(0); o0.bought.fill(0);             // the hand checks below start from an empty 52-week window
  const reasons = [];
  const ctx = { world, tables, rng: createRng(7), reason: (r) => reasons.push(r) };
  return { world, tables, ctx, reasons, o: world.continent.overseas, start };
}

test('initOverseas: sides, reference prices, normal volumes, pools and purse', () => {
  const { o, start } = setup();
  assert.deepEqual([...o.side], [1, -1, 0]);
  // the 52-week window starts full at the normal pace (integration): grain shipped 60/52 a week, cloth bought 20/52
  for (let w = 0; w < 52; w++) { close(start.shipped[w], 60 / 52); close(start.bought[52 + w], 20 / 52); }
  assert.equal(start.shipped[52], 0); assert.equal(start.bought[0], 0);
  close(o.ref[0], 2.4); close(o.ref[1], 4.5);       // refPrice x goods base
  close(o.normal[0], 60); close(o.normal[1], 20);   // 6% of 1000, 10% of 200
  close(o.pool[1], 5); assert.equal(o.pool[0], 0);  // sellers start at normal / 4
  close(o.purse[0], 2 * 60 * 2.4); close(o.normalPurse[0], 288);
  assert.equal(o.shipped.length, 3 * 52);
});

test('weekly: worked example 7 (1.5x normal -> 2.04; 3x -> floor 0.4), slow step 1/13', () => {
  const { world, ctx, o, reasons } = setup();
  o.cycleOn = 0;
  o.shipped[0 * 52 + 10] = 90;                       // 1.5 x normal 60, in a slot that is not this week's head
  ov.weekly(ctx);
  close(o.price[0], 2.4 + (2.04 - 2.4) / 13);
  assert.equal(reasons.at(-1).act, 'glut');         // depthFactor 0.85 < 0.9
  assert.equal(reasons.at(-1).actor.id, 'old');
  close(reasons.at(-1).because[0].value, 1.5);
  o.shipped[0 * 52 + 11] = 90;                       // now 3x normal: target 2.4 x 0.4 = 0.96
  const p = o.price[0];
  world.week = 1; ov.weekly(ctx);
  close(o.price[0], p + (0.96 - p) / 13);
  close(ov.bidPrice(world, 0, 0), o.price[0]);
  assert.equal(ov.askPrice(world, 0, 0), Infinity);
});

test('weekly: pool refill, ask rises with buying, ring head cleared', () => {
  const { ctx, o, world } = setup();
  o.cycleOn = 0;
  o.bought[1 * 52 + 5] = 40;                         // 2x normal 20: ask target 4.5 x 1.3
  o.shipped[0 * 52 + 0] = 999;                       // this week's head slot: zeroed by weekly
  ov.weekly(ctx);
  // 17 Dec 2026 (night): the normal volume follows the purchases: 20 + (40 - 20) / 52
  const n1 = 20 + 20 / 52;
  close(o.normal[1], n1);
  close(o.wkRefill[1], n1 / 52); close(o.pool[1], 5 + n1 / 52);
  close(o.price[1], 4.5 + (4.5 * (1 + 0.3 * (40 / n1 - 1)) - 4.5) / 13);
  assert.equal(o.shipped[0], 0);
  close(o.price[0], 2.4);                            // nothing shipped: normal price, no reason
  o.pool[1] = 10.3;                                  // refill stops at normal / 2
  world.week = 1; ov.weekly(ctx);
  close(o.pool[1], o.normal[1] / 2); close(o.wkRefill[1], o.normal[1] / 2 - 10.3);
});

test('weekly: thin purse lowers bids, barter stops buying', () => {
  const { world, ctx, o, reasons } = setup();
  o.cycleOn = 0;
  o.purse[0] = 0.3 * o.normalPurse[0];               // thin: bids x 0.8
  ov.weekly(ctx);
  close(o.price[0], 2.4 + (2.4 * 0.8 - 2.4) / 13);
  assert.equal(reasons.at(-1).act, 'thin_purse');
  o.purse[0] = 0.1 * o.normalPurse[0];               // under 20%: barter
  world.week = 1; ov.weekly(ctx);
  assert.equal(reasons.at(-1).act, 'barter');
  assert.equal(ov.bidPrice(world, 0, 0), 0);
  const n = reasons.length;
  world.week = 2; ov.weekly(ctx);                    // no change -> no new record
  assert.equal(reasons.length, n);
});

test('weekly: own cycle is seeded and repeatable; off means 1', () => {
  const a = setup(), b = setup();
  for (let w = 0; w < 3; w++) { a.world.week = b.world.week = w; ov.weekly(a.ctx); ov.weekly(b.ctx); }
  assert.deepEqual([...a.o.cycle], [...b.o.cycle]);
  assert.ok(a.o.cycle.some((c) => c !== 1));
  const c = setup(); c.o.cycleOn = 0; ov.weekly(c.ctx);
  assert.deepEqual([...c.o.cycle], [1, 1, 1]);
});

test('seaRoute: port-only access', () => {
  const { world, tables } = setup();
  assert.equal(ov.seaRoute(world, tables, 0, 0), null);              // no port building yet
  world.buildings.push({ id: 'p', type: 'port', state: 0, capacity: 2, method: null });
  assert.deepEqual(ov.seaRoute(world, tables, 0, 0), { sailWeeks: 4, steam: false, portLevels: 2 });
  world.buildings.push({ id: 'q', type: 'port', state: 1, capacity: 1, method: null });
  assert.equal(ov.seaRoute(world, tables, 1, 0), null);              // no sea zone
});

let moneyReady = true;
try { cashCell({ trade: { cash: [0] }, continent: { overseas: { purse: [0] } } }, HOLDER.TRADER, 0); cashCell({ continent: { overseas: { purse: [0] } } }, ov.OVERSEAS_HOLDER, 0); } catch { moneyReady = false; }

test('sellTo / buyFrom: goods, rings, gold and the overseas-goods check',
  { skip: !moneyReady && 'needs package C (money.cashCell learns TRADER and OVERSEAS)' }, () => {
    const { world, tables, ctx, o, reasons } = setup();
    o.cycleOn = 0;
    const memo = ov.overseasGoodsCheck.begin(world);
    ov.weekly(ctx);
    o.inbound[0] = 10; o.wkSent[0] = 10;              // as traders.dispatch would
    const purse0 = o.purse[0], cash0 = world.nations.ownersCash[0];
    const paid = ov.sellTo(ctx, 0, 0, 10, 0);
    close(paid, 24); close(o.purse[0], purse0 - 24);
    close(world.nations.ownersCash[0], cash0 + 24 * 0.995);   // merchants pay into the owners' cash; fee 0.5%
    assert.equal(o.shipped[0], 10); assert.equal(o.wkSold[0], 10);
    assert.equal(reasons.at(-1).act, 'sell_overseas');
    const got = ov.buyFrom(ctx, 0, 1, 100, 0);       // the pool held 5 + refill; the rest is refilled on the spot (17 Dec 2026 night)
    close(got, 100); close(o.pool[1], 0);
    close(o.purse[0], purse0 - 24 + got * 4.5 * 0.995);
    assert.deepEqual(ov.overseasGoodsCheck.end(world, tables, memo), []);
  });
