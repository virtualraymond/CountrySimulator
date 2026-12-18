// Phase 2 contract: the pure helpers fixed by core/trade/CONTRACTS.md match the spec's worked examples.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import * as legs from '../core/trade/legs.js';
import * as traders from '../core/trade/traders.js';
import * as tariffs from '../core/trade/tariffs.js';
import * as overseas from '../core/trade/overseas.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

test('freight units: markets worked example 3 (grain, Highlands + Hills + Plains)', () => {
  const T = legs.TERRAIN, { ROAD, RAIL } = legs.MODE, B = legs.CLS.BULK;
  const route = [T.Highlands, T.Hills, T.Plains];
  const road = route.reduce((a, t) => a + legs.freightUnits(1.0, B, ROAD, { terrain: t }), 0);
  const rail = route.reduce((a, t) => a + legs.freightUnits(1.0, B, RAIL, { terrain: t }), 0);
  close(road, 0.5);
  close(rail, 0.07125);
  close(1 - rail / road, 0.8575);                                         // "86%"
  close(legs.freightUnits(1, B, RAIL, { terrain: T.Plains }) / legs.freightUnits(1, B, ROAD, { terrain: T.Plains }), 0.125);
  assert.equal(legs.freightUnits(1, B, RAIL, { terrain: T.MountainNoPass }), Infinity);
  assert.equal(legs.freightUnits(1, legs.CLS.LOCAL, ROAD), Infinity);
  // worked example 7: Jorholm -> Old Realms by sail, handling both ends + 4 sail weeks = 0.54
  close(2 * legs.freightUnits(1, B, legs.MODE.COAST) + legs.freightUnits(1, B, legs.MODE.SEA, { sailWeeks: 4 }), 0.054);
});

test('bulk classes and transit weeks', () => {
  assert.equal(legs.bulkClassOf({ id: 'coal', bulk: 1.2 }), legs.CLS.BULK);
  assert.equal(legs.bulkClassOf({ id: 'cloth', bulk: 0.2 }), legs.CLS.GENERAL);
  assert.equal(legs.bulkClassOf({ id: 'silk', bulk: 0.05 }), legs.CLS.FINE);
  assert.equal(legs.bulkClassOf({ id: 'haulage', kind: 'freight', bulk: null }), legs.CLS.LOCAL);
  assert.equal(legs.bulkClassOf({ id: 'grain', bulk: 1, bulkClass: 'bulk' }), legs.CLS.BULK);
  const { ROAD, RAIL, RIVER } = legs.MODE;
  assert.equal(legs.transitWeeks([ROAD, ROAD, ROAD]), 3);
  assert.equal(legs.transitWeeks([RAIL, RAIL, RAIL]), 1);
  assert.equal(legs.transitWeeks([RIVER, RIVER, RAIL]), 2);
  assert.equal(legs.transitWeeks([], 18, true), 9);
});

test('flows close a quarter of the gap a week; no cash, no orders', () => {
  let f = 0.0001; const T = 100, seen = [];
  for (let w = 0; w < 4; w++) { f = traders.stepFlow(f, T); seen.push(f / T); }
  [0.25, 0.4375, 0.578125, 0.68359375].forEach((v, i) => close(seen[i], v, 1e-5));
  assert.equal(traders.stepFlow(50, 80, { blocked: true }), 0);
  assert.equal(traders.stepFlow(0, 80, { isNew: true }), traders.TRADE.NEW_FLOW);
  close(traders.stepFlow(40, 80, { losing: true }), 30);
  assert.equal(traders.cashScale(0, 100), 0);
  assert.equal(traders.cashScale(50, 100), 0.5);
  assert.equal(traders.cashScale(500, 100), 1);
  close(traders.targetFlow(0, 0.37, 0.002, 0.0026), 80.43478260869566, 1e-6);
});

test('landed cost: markets worked example 5 (cloth, Corosay -> Elelard, Moderate 10%)', () => {
  const rate = 1 / 1.33;
  const r = tariffs.landedCost({ srcPrice: 7.0, freight: { before: 0.26 * 0.6, after: 0 }, rateSrcToDst: rate, tariff: 0.10 });
  close(r.border, (7.0 + 0.156) * rate / 0.995);
  close(r.landed, r.border * 1.1 + 0.03 * 7.0 * rate);
  assert.ok(Math.abs(r.landed - 6.11) < 0.05, `landed ${r.landed}`);
  const p = tariffs.landedCost({ srcPrice: 7.0, freight: { before: 0.156, after: 0 }, rateSrcToDst: rate, tariff: 0.35 });
  assert.ok(Math.abs(p.landed - 7.46) < 0.06, `protect ${p.landed}`);
  const world = { nations: { par: Float64Array.from([1, 0.75]) } };
  close(tariffs.fxRate(world, 1, 0) * tariffs.fxRate(world, 0, 1), 1);
  close(tariffs.fxRate(world, tariffs.GOLD, 1), 1 / 0.75);
});

test('overseas depth: markets worked example 7', () => {
  close(2.40 * overseas.depthFactor(7800, 5200), 2.04);
  close(overseas.depthFactor(3 * 5200, 5200), 0.4);
  assert.equal(overseas.depthFactor(4000, 5200), 1);
  assert.equal(overseas.purseFactor(0.1, 1), 0);
  close(overseas.purseFactor(0.3, 1), 0.8);
  close(overseas.parseVolume('6%'), 0.06);
  assert.equal(overseas.parseVolume('0 → 10%'), 0);
});

test('core/trade has no Math.random and no DOM', async () => {
  const dir = new URL('../core/trade/', import.meta.url);
  for (const f of await readdir(dir)) {
    if (!f.endsWith('.js')) continue;
    assert.doesNotMatch(await readFile(new URL(f, dir), 'utf8'), /Math\.random|\bdocument\.|\bwindow\./, f);
  }
});
