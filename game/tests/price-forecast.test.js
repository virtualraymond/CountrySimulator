// The building page's price forecast (core/market/curve.js priceAfter) is the clearing rule itself: once the change has run the
// 13-week sales window, a book holding the forecast shelf, its sellers' normal sales at what sells, and the buyers' whole orders,
// cleared by clearUniform, gives the same price.
// Was: the removed ±75% formula (BACKLOG, 19 Dec 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import { Book, clearUniform } from '../core/market/clearing.js';
import { reserveRatio, taperOf, SERVICE_COVER, priceAfter, shelfPrice, OUTPUT_WINDOW } from '../core/market/curve.js';
import { pow } from '../core/dmath.js';
import { HOLDER } from '../core/money.js';
import { CLS } from '../core/market/rationing.js';

const clearNext = ({ base, price, F, D, dS = 0, dD = 0, cover, eta }) => {
  const ctx = { world: { markets: { price: [price] }, dims: { nGoods: 1, nStates: 1 }, states: { nation: [0] } } };
  const book = new Book();
  book.reset(0, 0, false);
  const F1 = F + dS, D1 = D + dD, kept = cover * F * reserveRatio(price / base, eta, taperOf(eta, cover)), S = Math.min(F1, D1);
  const shelf = Math.max(0, kept + OUTPUT_WINDOW * (F1 - D1));
  // the book before the week's sale: the shelf left plus what the buyers take (they take D1 at the shelf's ask)
  book.addSellAt(HOLDER.BUILDING, 0, shelf + D1, -1, S, base, 0, F1);
  book.addBuyAt(HOLDER.BUILDING, 1, D + dD, 1e9, CLS.BUILDING, -1, -1, -1);
  return clearUniform(ctx, book, { base, cover, eta });
};

test('price forecast: the clearing of next week\'s book, with and without the change', () => {
  for (const c of [
    { base: 10, price: 16, F: 100, D: 100, cover: 6, eta: 4 },
    { base: 10, price: 10, F: 100, D: 100, cover: 6, eta: 4 },
    { base: 10, price: 12, F: 100, D: 120, cover: 6, eta: 4 },
    { base: 10, price: 8, F: 100, D: 80, cover: 13, eta: 4 },
  ]) {
    for (const [dS, dD] of [[0, 0], [20, 0], [-10, 0], [0, 5], [5, 3]]) {
      const x = { ...c, dS, dD };
      const f = priceAfter(x), p = clearNext(x);
      assert.ok(Math.abs(f - p) / p < 1e-6, `${JSON.stringify(x)}: forecast ${f} vs clearing ${p}`);
    }
  }
  // more output lowers the forecast, more buyers raise it; both stay in the Victoria 3 range
  const c = { base: 10, price: 10, F: 100, D: 100, cover: 6, eta: 4 };
  assert.ok(priceAfter({ ...c, dS: 50 }) < priceAfter(c));
  assert.ok(priceAfter({ ...c, dD: 50 }) > priceAfter(c));
  assert.ok(priceAfter({ ...c, dS: 1e6 }) >= 2.5 - 1e-9 && priceAfter({ ...c, dD: 1e6 }) <= 17.5 + 1e-9);
  assert.equal(priceAfter({ ...c, base: 0 }), null);
  assert.ok(Math.abs(shelfPrice(10, 4, 600, 100, 6) - 10) < 1e-9);
});

test('stored shelves release smoothly through the last unit at the ceiling', () => {
  for (const eta of [2, 4, 7]) {
    const t = taperOf(eta, 6), join = 1.75 * eta / (eta + 1);
    const kept = x => reserveRatio(x, eta, t);
    assert.equal(kept(1.75), 0);
    assert.equal(kept(2), 0);
    assert.ok(Math.abs(kept(join) - pow(join, -eta)) < 1e-10);
    const h = 1e-6;
    assert.ok(Math.abs(kept(join - h) + kept(join + h) - 2 * kept(join)) < 1e-9);
    let last = Infinity;
    for (const x of [0.25, 1, join, (join + 1.75) / 2, 1.74999, 1.75]) {
      assert.ok(kept(x) < last);
      last = kept(x);
      for (const scale of [1, 1000]) {
        assert.ok(Math.abs(shelfPrice(10, eta, last * 6 * scale, scale, 6) - 10 * x) < 1e-7);
      }
    }
  }
  assert.equal(shelfPrice(10, 4, 0, 100, SERVICE_COVER), 17.5);
  assert.equal(shelfPrice(10, 4, 2, 100, SERVICE_COVER), 17.5);
});

test('a price cap inside the taper releases only the stock offered there', () => {
  const ctx = { tables: { goods: { rows: [{}] } }, world: { nations: { econ: [1] }, markets: { price: [10] }, dims: { nGoods: 1, nStates: 1 }, states: { nation: [0] } } };
  const book = new Book();
  book.reset(0, 0, false);
  book.addSellAt(HOLDER.BUILDING, 0, 100, -1, 100, 10, 0, 100);
  book.addBuyAt(HOLDER.BUILDING, 1, 100, 100, CLS.BUILDING, -1, -1, -1);
  assert.equal(clearUniform(ctx, book, { base: 10, cap: 16, cover: 6, eta: 4 }), 16);
  const sold = 100 - 600 * pow(1.4, -4) * (1.75 - 1.6) / 0.35;
  assert.ok(Math.abs(book.sGot[0] - sold) < 1e-8);
  assert.equal(book.bGot[0], book.sGot[0]);
});
