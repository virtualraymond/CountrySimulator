// GDP growth a year (core/stats/gdp.js): quarterly records, real growth takes the price level out, readable after a quarter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recordGdp, gdpGrowth, priceLevel } from '../core/stats/gdp.js';

const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);
function mk() {
  const tables = { states: { index: new Map([['s0', 0]]), rows: [{ id: 's0' }] }, nations: { rows: [{ id: 'a', capital: 's0' }] }, services: { rows: [] }, goods: { rows: [{ id: 'grain' }] } };
  const world = { week: 0, dims: { nNations: 1, nStates: 1, nGoods: 1 }, states: { nation: [0] }, nations: { outputYear: new Float64Array([1000]) },
    markets: { base: new Float64Array([1]), price: new Float64Array([1]), demand: new Float64Array([10]) } };
  return { world, tables, ctx: { world, tables } };
}

test('gdp growth: none before a quarter; a year later output +10% with prices +10% is 0% real, +10% in money', () => {
  const { world, tables, ctx } = mk();
  recordGdp(ctx);
  near(priceLevel(world, tables, 0), 1);
  world.week = 5; recordGdp(ctx);
  assert.equal(gdpGrowth(world, 0, 1), null, 'no figure before a quarter of records');
  for (let w = 1; w <= 52; w++) { world.week = w; world.nations.outputYear[0] = 1000 * (1 + 0.1 * w / 52); world.markets.price[0] = 1 + 0.1 * w / 52; recordGdp(ctx); }
  const g = gdpGrowth(world, 0, priceLevel(world, tables, 0));
  assert.equal(g.weeks, 52);
  near(g.nominal, 0.1, 1e-6); near(g.prices, 0.1, 1e-6); near(g.real, 0, 1e-6);
});

test('gdp growth: after half a year the change is put at a year\'s pace; the ring survives a copy (saved typed arrays)', () => {
  const { world, tables, ctx } = mk();
  for (let w = 0; w <= 26; w++) { world.week = w; world.nations.outputYear[0] = 1000 * 1.05 ** (w / 26); recordGdp(ctx); }
  const copy = { ...world, nations: { outputYear: world.nations.outputYear, gdpQ: Float64Array.from(world.nations.gdpQ), pxQ: Float64Array.from(world.nations.pxQ), wkQ: Int32Array.from(world.nations.wkQ) } };
  const g = gdpGrowth(copy, 0, 1);
  assert.equal(g.weeks, 26); near(g.nominal, 1.05 ** 2 - 1, 1e-9); near(g.real, g.nominal, 1e-9);
});
