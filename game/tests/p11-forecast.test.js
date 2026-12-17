// Forecast alerts (worker/forecast.js; bible Screens s.17): edge-triggered, stamped with the week, worded by the bar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createForecast } from '../worker/forecast.js';
import { alertInfo } from '../ui/screens/alerts.js';

function fakeSim({ price, debt = 0, out = 100 }) {
  return {
    world: { week: 10, dims: { nGoods: 1, nStates: 2 }, states: { nation: [0, 0] }, markets: { price: [price, price], base: [1, 1] },
      nations: { debt: [debt], outputYear: [out], revenueYear: [100], serviceYear: [0] }, households: { staple: 0 } },
    tables: { nations: { rows: [{ id: 'n0' }] }, states: { rows: [{ id: 's0' }, { id: 's1' }] }, goods: { rows: [{ id: 'grain', basePrice: 1 }] } },
  };
}
const rising = { series: () => ({ values: [[1.2, 1.25, 1.3, 1.35, 1.4]] }) };

test('forecast: shortage, debt and bread raise once, with the week, and re-arm when false', () => {
  const fc = createForecast();
  const a1 = fc.next(fakeSim({ price: 1.4, debt: 70 }), rising, 0);
  const kinds = a1.map((a) => a.kind).sort();
  assert.deepEqual(kinds, ['bread-dear', 'debt-nearing', 'shortage-forecast', 'shortage-forecast']);
  assert.ok(a1.every((a) => a.week === 10));
  assert.equal(a1.find((a) => a.kind === 'shortage-forecast').weeks, 7);   // (1.75 - 1.4) / 0.05
  assert.deepEqual(fc.next(fakeSim({ price: 1.4, debt: 70 }), rising, 0).filter((a) => a.kind !== 'shortage-forecast'), []);   // no repeat
  assert.deepEqual(fc.next(fakeSim({ price: 1.0, debt: 10 }), rising, 0), []);   // all false: re-armed
  assert.deepEqual(fc.next(fakeSim({ price: 1.0, debt: 70 }), rising, 0).map((a) => a.kind), ['debt-nearing']);
});

test('forecast: the bar words every forecast kind', () => {
  for (const kind of ['shortage-forecast', 'debt-nearing', 'service-nearing', 'bread-dear', 'overheat-nearing', 'rent-squeeze']) {
    const info = alertInfo({ kind, good: 'grain', state: 's0', nation: 'n0', weeks: 3, debt_output: 0.7, service_share: 0.35, count: 2, growth: 0.13, ratio: 1.3 });
    assert.equal(info.known, true, kind);
    assert.equal(info.sev, 'amber', kind);
  }
});

test('forecast: rent squeeze when lodging is 1.2x its memory (1 state enough when you hold 2), re-armed below', () => {
  const sim = (p1, p2) => { const s = fakeSim({ price: 1.0 });
    s.tables.services = { rows: [{ id: 'haulage' }, { id: 'lodging' }] };
    s.world.pop = { on: true, rentAvg: [1, 1] }; s.world.services = { price: [1, p1, 1, p2] }; return s; };
  assert.deepEqual(createForecast().next(sim(2, 2), rising, 0).filter((x) => x.kind === 'rent-squeeze'), [], 'off by default');
  const fc = createForecast({ rent: true }), rent = (a) => a.filter((x) => x.kind === 'rent-squeeze');
  assert.deepEqual(rent(fc.next(sim(1.1, 1.15), rising, 0)), []);                         // under 1.2 everywhere
  const a = rent(fc.next(sim(1.3, 1.1), rising, 0));
  assert.equal(a.length, 1); assert.equal(a[0].count, 1); assert.ok(Math.abs(a[0].ratio - 1.3) < 1e-9);
  assert.deepEqual(rent(fc.next(sim(1.3, 1.25), rising, 0)), []);                         // no repeat
  assert.deepEqual(rent(fc.next(sim(1.0, 1.0), rising, 0)), []);                          // re-armed
  assert.equal(rent(fc.next(sim(1.25, 1.0), rising, 0)).length, 1);
});

test('forecast: overheating forming when lending is up 11-15% on the year and still rising', () => {
  const ring = (g, last) => { const r = new Float64Array(13); r[0] = 100; for (let k = 1; k < 12; k++) r[k] = 100 + k; r[11] = 100 + 100 * g - last; r[12] = 100 + 100 * g; return r; };
  const sim = (g, last = 1, phase = 1) => { const s = fakeSim({ price: 1.0 }); s.world.banks = { loansRing: ring(g, last), phase: [phase], panic: [0] }; return s; };
  const fc = createForecast();
  assert.deepEqual(fc.next(sim(0.08), rising, 0), []);                                    // 8%: too early
  const a = fc.next(sim(0.13), rising, 0);
  assert.deepEqual(a.map((x) => x.kind), ['overheat-nearing']);
  assert.ok(Math.abs(a[0].growth - 0.13) < 1e-9);
  assert.deepEqual(fc.next(sim(0.13), rising, 0), []);                                    // no repeat
  assert.deepEqual(fc.next(sim(0.13, -1), rising, 0), []);                                // fell last month: re-armed
  assert.deepEqual(fc.next(sim(0.14, 1, 2), rising, 0), []);                              // already Overheating: nothing to forecast
});
