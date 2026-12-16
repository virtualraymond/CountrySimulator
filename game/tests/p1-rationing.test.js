// Phase 1 package C: rationing at the price ceiling by the Economic system law (CONTRACTS.md s.7, markets.md s.2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocate, isStapleOrFuel, planRank, CLS, ECON, PLAN_DEFAULT } from '../core/market/rationing.js';
import { Book } from '../core/market/clearing.js';
import { HOLDER } from '../core/money.js';

const rows = (ids) => { const r = ids.map((id) => ({ id })); return { rows: r, index: new Map(ids.map((id, i) => [id, i])) }; };
const TABLES = {
  goods: rows(['grain', 'cloth']),
  nations: rows(['rosrosmark', 'other']),
  states: rows(['jorholm']),
  buildings: rows(['distillery', 'mill']),
};
const GRAIN = 0, CLOTH = 1, DISTILLERY = 0, MILL = 1;

function makeCtx(econ, { decrees = [], planOrder = null, tables = TABLES } = {}) {
  const reasons = [];
  const world = { nations: { econ: Int8Array.of(econ, ECON.MARKET), decrees, planOrder: [planOrder, null] } };
  return { ctx: { tables, world, reason: (r) => reasons.push(r) }, reasons };
}

// Worked example 2 (markets.md s.2): grain at the ceiling in Jorholm, supply 600, orders 1,000.
function example2(item = GRAIN, { opsBid = 5, handsBid = 5 } = {}) {
  const b = new Book(4);
  b.reset(0, item, false);
  b.addSell({ type: HOLDER.BUILDING, id: 7, qty: 600 });
  const e = {
    store: b.addBuy({ type: HOLDER.TREASURY, id: 0, qty: 60, bid: 1e300, cls: CLS.STORE }),
    gentry: b.addBuy({ type: HOLDER.OWNERS, id: 0, qty: 40, bid: 3.5 * 1.75, cls: CLS.ELITE }),
    merchants: b.addBuy({ type: HOLDER.HOUSEHOLDS, id: 0, qty: 120, bid: 6, cls: CLS.HH, prof: 2 }),
    operatives: b.addBuy({ type: HOLDER.HOUSEHOLDS, id: 0, qty: 380, bid: opsBid, cls: CLS.HH, prof: 3 }),
    hands: b.addBuy({ type: HOLDER.HOUSEHOLDS, id: 0, qty: 300, bid: handsBid, cls: CLS.HH, prof: 4 }),
    distillery: b.addBuy({ type: HOLDER.BUILDING, id: 3, qty: 100, bid: 8, cls: CLS.BUILDING, build: DISTILLERY, tag: 0 }),
  };
  return { b, e };
}
const got = (b, e) => Object.fromEntries(Object.entries(e).map(([k, i]) => [k, b.bGot[i]]));
const close = (a, x, msg) => assert.ok(Math.abs(a - x) < 1e-9, `${msg}: ${a} vs ${x}`);
function invariants(b, sold) {
  let sum = 0;
  for (let i = 0; i < b.nBuy; i++) {
    assert.ok(b.bGot[i] >= 0 && b.bGot[i] <= b.bQty[i] + 1e-12, `entry ${i} got ${b.bGot[i]} of ${b.bQty[i]}`);
    sum += b.bGot[i];
  }
  close(sum, sold, 'sum of bGot = sold');
}

test('Traditional order: stores, then gentry in full, the rest pro rata; decree bars the distillery (example 2)', () => {
  const { ctx, reasons } = makeCtx(ECON.TRADITIONAL, { decrees: [{ nation: 'rosrosmark', good: 'grain', buildingType: 'distillery' }] });
  const { b, e } = example2();
  const r = allocate(ctx, b, 0);
  const g = got(b, e);
  close(g.store, 60, 'store'); close(g.gentry, 40, 'gentry');
  close(g.merchants, 75, 'merchants'); close(g.operatives, 237.5, 'operatives'); close(g.hands, 187.5, 'hands');
  assert.equal(g.distillery, 0);
  close(r.sold, 600, 'sold'); invariants(b, 600);
  assert.equal(r.law, ECON.TRADITIONAL);
  assert.equal(reasons.length, 1);
});

test('Traditional order: without a decree (or a decree of another nation / good) the distillery shares equally', () => {
  for (const decrees of [[], [{ nation: 'other', good: 'grain', buildingType: 'distillery' }],
    [{ nation: 'rosrosmark', good: 'cloth', buildingType: 'distillery' }], [{ nation: 'rosrosmark', good: 'grain', buildingType: 'mill' }]]) {
    const { ctx } = makeCtx(ECON.TRADITIONAL, { decrees });
    const { b, e } = example2();
    const r = allocate(ctx, b, 0);
    const g = got(b, e);
    close(g.store, 60, 'store'); close(g.gentry, 40, 'gentry');
    close(g.distillery, 100 * 500 / 900, 'distillery'); close(g.hands, 300 * 500 / 900, 'hands');
    invariants(b, r.sold); close(r.sold, 600, 'sold');
  }
});

test('Traditional order: a decree can leave supply unsold (others ordered less than supply)', () => {
  const { ctx } = makeCtx(ECON.TRADITIONAL, { decrees: [{ nation: 'rosrosmark', good: 'grain', buildingType: 'distillery' }] });
  const b = new Book(); b.reset(0, GRAIN, false);
  b.addSell({ type: HOLDER.BUILDING, id: 1, qty: 100 });
  const hh = b.addBuy({ type: HOLDER.HOUSEHOLDS, id: 0, qty: 30, bid: 1, cls: CLS.HH });
  const d = b.addBuy({ type: HOLDER.BUILDING, id: 2, qty: 200, bid: 1, cls: CLS.BUILDING, build: DISTILLERY });
  const r = allocate(ctx, b, 0);
  assert.equal(b.bGot[hh], 30); assert.equal(b.bGot[d], 0); assert.equal(r.sold, 30); invariants(b, 30);
});

test('Traditional order: stores alone above supply share pro rata; nobody else served', () => {
  const { ctx } = makeCtx(ECON.TRADITIONAL);
  const b = new Book(); b.reset(0, GRAIN, false);
  b.addSell({ type: HOLDER.BUILDING, id: 1, qty: 50 });
  const s1 = b.addBuy({ type: HOLDER.TREASURY, id: 0, qty: 60, bid: 1e300, cls: CLS.STORE });
  const s2 = b.addBuy({ type: HOLDER.TREASURY, id: 0, qty: 40, bid: 1e300, cls: CLS.STORE });
  const el = b.addBuy({ type: HOLDER.OWNERS, id: 0, qty: 40, bid: 9, cls: CLS.ELITE });
  allocate(ctx, b, 0);
  close(b.bGot[s1], 30, 's1'); close(b.bGot[s2], 20, 's2'); assert.equal(b.bGot[el], 0); invariants(b, 50);
});

for (const law of [ECON.MARKET, ECON.MIXED]) {
  test(`${law === ECON.MARKET ? 'Market' : 'Mixed'} economy: highest bid first, equal bids pro rata`, () => {
    const { ctx, reasons } = makeCtx(law);
    const { b, e } = example2();
    const r = allocate(ctx, b, 0);
    const g = got(b, e);
    // store (1e300) 60, distillery (8) 100, gentry (6.125) 40, merchants (6) 120 -> 320; 280 left for ops + hands (bid 5).
    close(g.store, 60, 'store'); close(g.distillery, 100, 'distillery'); close(g.gentry, 40, 'gentry'); close(g.merchants, 120, 'merchants');
    close(g.operatives, 280 * 380 / 680, 'operatives'); close(g.hands, 280 * 300 / 680, 'hands');
    invariants(b, 600); close(r.sold, 600, 'sold');
    assert.equal(reasons.length, 1); assert.equal(reasons[0].because[0].value, law);
  });
}

test('Market economy: a lower bid gets nothing while a higher bid is short (poor go hungry first)', () => {
  const { ctx } = makeCtx(ECON.MARKET);
  const { b, e } = example2(GRAIN, { opsBid: 5, handsBid: 4 });
  allocate(ctx, b, 0);
  const g = got(b, e);
  close(g.operatives, 280, 'operatives'); assert.equal(g.hands, 0); invariants(b, 600);
});

test('Market economy: a non-finite bid ranks last', () => {
  const { ctx } = makeCtx(ECON.MARKET);
  const b = new Book(); b.reset(0, GRAIN, false);
  b.addSell({ type: HOLDER.BUILDING, id: 1, qty: 10 });
  const x = b.addBuy({ type: HOLDER.HOUSEHOLDS, id: 0, qty: 10, bid: NaN, cls: CLS.HH });
  const y = b.addBuy({ type: HOLDER.HOUSEHOLDS, id: 0, qty: 10, bid: 0.01, cls: CLS.HH });
  allocate(ctx, b, 0);
  assert.equal(b.bGot[x], 0); assert.equal(b.bGot[y], 10);
});

test('Planned economy, default list: households\' staple food first (71% each), stores and distillery 0 (example 2)', () => {
  const { ctx } = makeCtx(ECON.PLANNED);
  const { b, e } = example2();
  const r = allocate(ctx, b, 0);
  const g = got(b, e);
  const f = 600 / 840;
  assert.equal(g.store, 0); assert.equal(g.distillery, 0);
  close(g.gentry, 40 * f, 'gentry'); close(g.merchants, 120 * f, 'merchants');
  close(g.operatives, 380 * f, 'operatives'); close(g.hands, 300 * f, 'hands');
  assert.equal(Math.round(g.gentry), 29); assert.equal(Math.round(g.operatives), 271); assert.equal(Math.round(g.hands), 214);
  invariants(b, 600); close(r.sold, 600, 'sold');
});

test('Planned economy: the player\'s order moves stores up; each rank in full before the next', () => {
  const { ctx } = makeCtx(ECON.PLANNED, { planOrder: ['state', 'industry', 'hh_staple', 'other'] });
  const { b, e } = example2();
  allocate(ctx, b, 0);
  const g = got(b, e);
  close(g.store, 60, 'store'); close(g.distillery, 100, 'distillery');
  close(g.hands, 300 * 440 / 840, 'hands'); invariants(b, 600);
});

test('Planned economy: a non-staple good puts households under "other", after industry', () => {
  const { ctx } = makeCtx(ECON.PLANNED);
  const { b, e } = example2(CLOTH);
  allocate(ctx, b, 0);
  const g = got(b, e);
  close(g.store, 60, 'store'); close(g.distillery, 100, 'distillery');
  close(g.merchants, 120 * 440 / 840, 'merchants'); invariants(b, 600);
});

test('planRank: tokens, a missing token falls to "other" or after the list', () => {
  const staple = isStapleOrFuel(TABLES);
  const { b, e } = example2();
  assert.equal(planRank(PLAN_DEFAULT, b, e.hands, staple), 0);
  assert.equal(planRank(PLAN_DEFAULT, b, e.gentry, staple), 0);
  assert.equal(planRank(PLAN_DEFAULT, b, e.store, staple), 1);
  assert.equal(planRank(PLAN_DEFAULT, b, e.distillery, staple), 2);
  assert.equal(planRank(['hh_staple', 'other'], b, e.distillery, staple), 1);
  assert.equal(planRank(['hh_staple'], b, e.distillery, staple), 1);
  const c = example2(CLOTH);
  assert.equal(planRank(PLAN_DEFAULT, c.b, c.e.hands, staple), 3);
});

test('isStapleOrFuel: needs table (staple food + heat and light) or grain in the test model; cached', () => {
  const t = { goods: rows(['grain', 'coal', 'cloth', 'fish']),
    needs: { rows: [{ id: 'staple_food', goods: [{ good: 'grain' }, { good: 'fish' }, { good: 'potatoes' }] },
      { id: 'heat_and_light', goods: [{ good: 'coal' }] }, { id: 'clothing', goods: [{ good: 'cloth' }] }] } };
  assert.deepEqual([...isStapleOrFuel(t)], [1, 1, 0, 1]);
  assert.equal(isStapleOrFuel(t), isStapleOrFuel(t));
  assert.deepEqual([...isStapleOrFuel(TABLES)], [1, 0]);
});

test('reason record: one per call, codes only, amount = buy - sell, fill_min / fill_max', () => {
  const { ctx, reasons } = makeCtx(ECON.TRADITIONAL, { decrees: [{ nation: 'rosrosmark', good: 'grain', buildingType: 'distillery' }] });
  const { b } = example2();
  allocate(ctx, b, 0);
  assert.equal(reasons.length, 1);
  const r = reasons[0];
  assert.equal(r.kind, 'ration'); assert.equal(r.act, 'ration');
  assert.deepEqual(r.actor, { type: 'state', id: 'jorholm' });
  assert.deepEqual(r.target, { type: 'good', id: 'grain' });
  assert.equal(r.amount, 400);
  assert.deepEqual(r.because.map((x) => x.factor), ['law', 'fill_min', 'fill_max']);
  assert.equal(r.because[0].value, ECON.TRADITIONAL); assert.equal(r.because[1].value, 0); assert.equal(r.because[2].value, 1);
});

test('services books: target type service with the service id', () => {
  const t = { ...TABLES, goods: { rows: [{ id: 'haulage', kind: 'freight' }, { id: 'grain', kind: 'good' }], index: new Map() } };
  const { ctx, reasons } = makeCtx(ECON.MARKET, { tables: t });
  const b = new Book(); b.reset(0, 0, true);
  b.addSell({ type: HOLDER.BUILDING, id: 1, qty: 5 });
  b.addBuy({ type: HOLDER.BUILDING, id: 2, qty: 10, bid: 1, cls: CLS.BUILDING, tag: -2 });
  const r = allocate(ctx, b, 0);
  close(r.sold, 5, 'sold');
  assert.deepEqual(reasons[0].target, { type: 'service', id: 'haulage' });
});

test('deterministic: same book, same result regardless of posting order of equal-bid entries', () => {
  const run = (rev) => {
    const { ctx } = makeCtx(ECON.MARKET);
    const b = new Book(); b.reset(0, GRAIN, false);
    b.addSell({ type: HOLDER.BUILDING, id: 1, qty: 7 });
    const q = rev ? [5, 3, 1] : [1, 3, 5];
    const ids = q.map((qty) => b.addBuy({ type: HOLDER.HOUSEHOLDS, id: 0, qty, bid: 2, cls: CLS.HH }));
    allocate(ctx, b, 0);
    invariants(b, 7);
    return Object.fromEntries(q.map((qty, k) => [qty, b.bGot[ids[k]]]));
  };
  const a = run(false), z = run(true);
  for (const k of [1, 3, 5]) close(a[k], z[k], `qty ${k}`), close(a[k], 7 * k / 9, `share ${k}`);
});
