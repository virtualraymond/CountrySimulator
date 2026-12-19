// Audit (market cluster): mechanism-level property tests. Each test checks ONE mechanism on its own, with direct calls
// to the real functions (price rule, glut rule, offer share, rationing, trader flow rule, carry, overseas price rule) or
// a small hand-built world (planFlows, ports, traders.settle). No warm-up, no multi-year game run.
// Report: specs/AUDIT-market.md. A test marked { skip: 'FINDING ...' } states the INTENDED behaviour and fails on the
// current code: it is a finding (bug or model question), kept so it can be switched on when the rule is fixed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { goodShortage } from '../core/market/shortage.js';
import { Book, clearUniform, shelfPrice, coverOf, etaOf, SERVICE_COVER } from '../core/market/clearing.js';
import * as stocks from '../core/market/stocks.js';
import { allocate, CLS, PLAN_DEFAULT } from '../core/market/rationing.js';
import { ECON, createWorld, at } from '../core/state.js';
import { HOLDER } from '../core/money.js';
import * as production from '../core/production.js';
import * as traders from '../core/trade/traders.js';
import { targetFlow, stepFlow, TRADE } from '../core/trade/traders.js';
import { depthFactor, askFactor, purseFactor, OVERSEAS } from '../core/trade/overseas.js';
import * as overseas from '../core/trade/overseas.js';
import * as legs from '../core/trade/legs.js';
import { MODE } from '../core/trade/legs.js';
import { FREIGHT_FLOOR } from '../core/services.js';

// deterministic pseudo-random numbers for property sweeps (no Math.random in the repo)
function lcg(seed) { let x = seed >>> 0; return () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 4294967296; }; }
const range = (a) => [Math.min(...a), Math.max(...a)];

// ---------- 1. State market clearing (clearing.clearUniform: one price per state x good, 18 Dec 2026) ----------

/** a seller's shelf of h units, normal output F a week, at the local base: the row clearUniform reads */
const shelfSeller = (book, id, h, F, a = 0) => book.addSellAt(HOLDER.BUILDING, id, h, -1, F, a);
const COVER_C = 6, ETA_C = 4;
const clearOnce = (book, base = 10, extra = {}) => {
  const ctx = { world: { states: { nation: [0] }, markets: { price: [base] }, dims: { nGoods: 1 } }, tables: {}, reason() {}, ...extra };
  return clearUniform(ctx, book, { base, cover: COVER_C, eta: ETA_C });
};

test('clearing: one price; cheapest units first (a fuller shelf sells more); every unit changes hands at p*', () => {
  const book = new Book();
  book.reset(0, 0, false);
  shelfSeller(book, 0, 600, 100);        // a shelf of 6 weeks of normal output: asks the normal price (10) for its next unit
  shelfSeller(book, 1, 1200, 100);       // a fatter shelf (12 weeks): asks less
  book.addBuyAt(HOLDER.TREASURY, 0, 900, 1e9, CLS.STORE, -1, -1, -1);
  const p = clearOnce(book);
  assert.ok(book.sGot[1] > book.sGot[0], `fuller shelf sells more: ${book.sGot[0]} vs ${book.sGot[1]}`);
  assert.ok(Math.abs(book.sGot[0] + book.sGot[1] - 900) < 1e-6 && Math.abs(book.bGot[0] - 900) < 1e-6);
  assert.ok(p > 0 && Number.isFinite(p) && book.pStar === p);
  // both sellers end the week asking about p* for their next unit (the law of one price)
  const ask = (h) => 10 * Math.pow(h / (100 * COVER_C), -1 / ETA_C);
  assert.ok(Math.abs(ask(600 - book.sGot[0]) - p) < 1e-6 * p && Math.abs(ask(1200 - book.sGot[1]) - p) < 1e-6 * p);
});

test('clearing: Victoria 3 price range (ceiling 1.75 x base); shortage = every shelf empty, rationed by law; unsold stays on the shelf', () => {
  const book = new Book(), law = rationCtx(ECON.MARKET);
  const ctx = { ...law, world: { ...law.world, markets: { price: [10] }, dims: { nGoods: 1 } } };
  book.reset(0, 0, false);
  shelfSeller(book, 0, 50, 100);
  book.addBuyAt(HOLDER.BUILDING, 0, 80, 30, CLS.BUILDING, -1, 0, 0);   // bids 30, above the ceiling ask (17.5)
  book.addBuyAt(HOLDER.BUILDING, 1, 80, 90, CLS.BUILDING, -1, 0, 0);  // bids 90
  clearUniform(ctx, book, { base: 10, cover: COVER_C, eta: ETA_C });
  assert.ok(book.rationed > 0, 'wanted more than every shelf holds');
  assert.equal(book.shelfLeft, 0); assert.equal(book.sGot[0], 50);
  assert.equal(book.bGot[0] + book.bGot[1], 50);
  assert.ok(book.bGot[1] > book.bGot[0], 'Market law: the higher bid is served first');
  assert.equal(ctx.reasons.length, 1);
  // buyers who want less than the shelf: the rest is unsold and stays
  book.reset(0, 0, false);
  shelfSeller(book, 0, 600, 100);
  book.addBuyAt(HOLDER.TREASURY, 0, 10, 1e9, CLS.STORE, -1, -1, -1);
  clearUniform(ctx, book, { base: 10, cover: COVER_C, eta: ETA_C });
  assert.equal(book.rationed, 0); assert.ok(Math.abs(book.sGot[0] - 10) < 1e-9 && Math.abs(book.shelfLeft - 590) < 1e-9);
  // no sellers, no buyers: the price is left as it was
  book.reset(0, 0, false);
  assert.equal(clearUniform(ctx, book, { base: 10, cover: COVER_C, eta: ETA_C }), 10);
});

test('clearing: a shortage at a bid is shared, never whole or nothing (19 Dec 2026, as Victoria 3 shares a shortage)', () => {
  // a shelf of 600 (6 weeks of normal output 100) releases fewer than 900 units at 12; the trader bids 12 for 900
  const book = new Book(), law = rationCtx(ECON.MARKET);
  const ctx = { ...law, world: { ...law.world, markets: { price: [10] }, dims: { nGoods: 1 } } };
  book.reset(0, 0, false);
  shelfSeller(book, 0, 600, 100);
  book.addBuyAt(HOLDER.TRADER, 0, 900, 12, CLS.TRADER, -1, -1, 0);
  const p = clearUniform(ctx, book, { base: 10, cover: COVER_C, eta: ETA_C });
  assert.ok(Math.abs(p - 12) < 1e-9, `the price is the bid: ${p}`);
  assert.ok(book.bGot[0] > 0, 'the buyer gets what the shelf releases at its bid (it got 0 before)');
  assert.ok(Math.abs(book.bGot[0] - book.sGot[0]) < 1e-9 && book.rationed > 0, 'rationed: wanted more than offered');
  // the units are those the shelf offers at 12 (its ask for the next unit after the sale is the bid)
  const ask = (h) => 10 * Math.pow(h / (100 * COVER_C), -1 / ETA_C);
  assert.ok(Math.abs(ask(600 - book.sGot[0]) - 12) < 1e-6, 'the shelf keeps what it asks more than the bid for');
});

test('clearing: a buyer buys only at or under its bid; households spend a budget (buy less as the price rises)', () => {
  const book = new Book();
  book.reset(0, 0, false);
  shelfSeller(book, 0, 600, 100);
  book.addBuyAt(HOLDER.BUILDING, 0, 200, 1, CLS.BUILDING, -1, 0, 0);       // bids 1: far under any ask on this shelf
  clearOnce(book);
  assert.equal(book.bGot[0], 0); assert.equal(book.sGot[0], 0);
  // a household with a budget of 1000 for up to 500 units: buys more at a lower price
  const bought = (shelf) => {
    book.reset(0, 0, false);
    shelfSeller(book, 0, shelf, 100);
    book.addBuyAt(HOLDER.HOUSEHOLDS, 0, 500, 1000 / 500, CLS.HH, -1, -1, -1);   // bid = budget / qty = 2
    const p = clearOnce(book);
    return { p, q: book.bGot[0] };
  };
  const a = bought(5000), b = bought(2000);
  assert.ok(a.p < b.p && a.q > b.q, `${JSON.stringify(a)} ${JSON.stringify(b)}`);
  assert.ok(Math.abs(a.p * a.q - 1000) < 1e-3 || a.q === 500, 'it spends the budget (or buys its whole order)');
});

test('clearing: for ANY books the sold goods balance, stay within orders and shelves, and p* is finite and positive', () => {
  const rnd = lcg(1), book = new Book();
  for (let k = 0; k < 400; k++) {
    book.reset(0, 0, false);
    const nb = Math.floor(rnd() * 6), ns = Math.floor(rnd() * 4);
    for (let i = 0; i < nb; i++) {
      const hh = rnd() < 0.4;
      book.addBuyAt(hh ? HOLDER.HOUSEHOLDS : HOLDER.BUILDING, i, rnd() * 100, rnd() * 30, hh ? CLS.HH : CLS.BUILDING, -1, -1, -1);
    }
    for (let j = 0; j < ns; j++) shelfSeller(book, j, rnd() * 1000, rnd() < 0.2 ? 0 : rnd() * 200);
    const law = rationCtx(ECON.MARKET);
    const p = clearUniform({ ...law, world: { ...law.world, markets: { price: [10] }, dims: { nGoods: 1 } } }, book, { base: 10, cover: COVER_C, eta: ETA_C });
    assert.ok(p > 0 && Number.isFinite(p), `p ${p}`);
    let b = 0, s = 0;
    for (let i = 0; i < book.nBuy; i++) { assert.ok(book.bGot[i] >= -1e-12 && book.bGot[i] <= book.bQty[i] * (1 + 1e-9) + 1e-12); b += book.bGot[i]; }
    for (let j = 0; j < book.nSell; j++) { assert.ok(book.sGot[j] >= -1e-12 && book.sGot[j] <= book.sQty[j] * (1 + 1e-9) + 1e-12); s += book.sGot[j]; }
    assert.ok(Math.abs(b - s) <= 1e-8 * Math.max(1, b), `bought ${b} sold ${s}`);
  }
});

test('shortage = band 1, set only when rationed at the price ceiling (19 Dec 2026)', () => {
  const world = { dims: { nGoods: 1 }, markets: { base: [10, 2], price: [17.49, 3.5], band: [0, 1] } };
  assert.equal(goodShortage(world, {}, 0, 0), false);
  assert.equal(goodShortage(world, {}, 1, 0), true);
  world.markets.band[1] = 0; world.markets.price[1] = 100;
  assert.equal(goodShortage(world, {}, 1, 0), false);
});

test('shelf price: the ask rises as the shelf runs down, a x (shelf / (F c))^(-1/eta), a shelf of at least 0.05 normal cover, no upper clamp (18 Dec 2026), the ask in 0.25..1.75 x a', () => {
  assert.ok(Math.abs(shelfPrice(10, 4, 600, 100, 6) - 10) < 1e-9);                // a normal shelf asks the normal price
  assert.ok(Math.abs(shelfPrice(10, 4, 300, 100, 6) - 10 * Math.pow(0.5, -0.25)) < 1e-9);
  assert.ok(shelfPrice(10, 4, 0, 100, 6) > shelfPrice(10, 4, 100, 100, 6));
  assert.ok(Math.abs(shelfPrice(10, 4, 0, 100, 6) - 17.5) < 1e-9);   // an empty shelf: the top ask, the range's ceiling (0.05^-0.25 = 2.1 is above it)
  assert.ok(Math.abs(shelfPrice(10, 4, 600 * 100, 100, 6) - 10 * Math.pow(100, -0.25)) < 1e-9);   // 100 x cover: past the old 20 x cap
  assert.ok(Math.abs(shelfPrice(10, 4, 1e9, 100, 6) - 2.5) < 1e-9);   // a huge shelf: the floor
  assert.ok(Math.abs(shelfPrice(10, 0.5, 1e9, 100, 6) - 2.5) < 1e-9);   // a glutted shelf: the floor, 0.25 x a
});


// ---------- 2. Rationing at the ceiling (rationing.allocate) ----------

function rationCtx(law, planOrder = null, decrees = []) {
  const reasons = [];
  return {
    reasons, reason: (r) => reasons.push(r),
    world: { nations: { econ: Int8Array.from([law]), planOrder: [planOrder], decrees }, states: { nation: [0] } },
    tables: {
      goods: { rows: [{ id: 'grain' }, { id: 'iron' }] }, nations: { rows: [{ id: 'n' }] }, states: { rows: [{ id: 's' }] },
      buildings: { index: new Map([['mill', 0], ['forge', 1]]) },
    },
  };
}

test('rationing (every law): sum got = min(offered, eligible orders), 0 <= got <= order, one reason per call', () => {
  const rnd = lcg(3), book = new Book();
  const classes = [CLS.STORE, CLS.ELITE, CLS.HH, CLS.BUILDING, CLS.TRADER, CLS.SITE];
  for (const law of [ECON.TRADITIONAL, ECON.MARKET, ECON.MIXED, ECON.PLANNED]) {
    for (let k = 0; k < 200; k++) {
      const ctx = rationCtx(law);
      book.reset(0, rnd() < 0.5 ? 0 : 1, false);
      const nb = 1 + Math.floor(rnd() * 8);
      for (let i = 0; i < nb; i++) {
        const cls = classes[Math.floor(rnd() * classes.length)];
        const type = cls === CLS.STORE ? HOLDER.TREASURY : cls === CLS.BUILDING ? HOLDER.BUILDING : HOLDER.HOUSEHOLDS;
        book.addBuyAt(type, i, 1 + rnd() * 50, Math.floor(rnd() * 4), cls, -1, cls === CLS.BUILDING ? 0 : -1, -1);
      }
      book.addSellAt(HOLDER.BUILDING, 0, rnd() * book.buyTotal, -1);   // sell < buy: the ceiling case
      const r = allocate(ctx, book, 0);
      let got = 0;
      for (let i = 0; i < book.nBuy; i++) { assert.ok(book.bGot[i] >= 0 && book.bGot[i] <= book.bQty[i] * (1 + 1e-12)); got += book.bGot[i]; }
      assert.ok(Math.abs(got - Math.min(book.sellTotal, book.buyTotal)) <= 1e-9 * Math.max(1, got));
      assert.ok(Math.abs(r.sold - got) <= 1e-9 * Math.max(1, got));
      assert.equal(ctx.reasons.length, 1);
    }
  }
});

test('rationing order: Traditional stores > elite > rest; Market highest bid first; Planned by planOrder; decree gets 0', () => {
  const book = new Book();
  const post = () => {
    book.reset(0, 0, false);
    book.addBuyAt(HOLDER.HOUSEHOLDS, 0, 40, 1, CLS.HH, -1, -1, -1);       // 0 households, bid 1
    book.addBuyAt(HOLDER.BUILDING, 1, 40, 3, CLS.BUILDING, -1, 0, 0);     // 1 mill, bid 3
    book.addBuyAt(HOLDER.TREASURY, 0, 40, 2, CLS.STORE, -1, -1, -1);      // 2 stores, bid 2
    book.addBuyAt(HOLDER.HOUSEHOLDS, 1, 40, 0.5, CLS.ELITE, -1, -1, -1);  // 3 elite, bid 0.5
    book.addSellAt(HOLDER.BUILDING, 0, 60, -1);
  };
  post(); allocate(rationCtx(ECON.TRADITIONAL), book, 0);
  assert.deepEqual([...book.bGot.subarray(0, 4)], [0, 0, 40, 20]);
  post(); allocate(rationCtx(ECON.MARKET), book, 0);
  assert.deepEqual([...book.bGot.subarray(0, 4)], [0, 40, 20, 0]);
  post(); allocate(rationCtx(ECON.PLANNED), book, 0);             // grain is a staple: hh_staple (0 and 3) first
  assert.deepEqual([...book.bGot.subarray(0, 4)], [30, 0, 0, 30]);
  assert.deepEqual(PLAN_DEFAULT, ['hh_staple', 'state', 'industry', 'other']);
  post(); allocate(rationCtx(ECON.TRADITIONAL, null, [{ nation: 'n', good: 'grain', buildingType: 'mill' }]), book, 0);
  assert.equal(book.bGot[1], 0);
  assert.equal(book.bGot[2], 40);
});

// ---------- 3. Unsold goods stay on the shelf (18 Dec 2026; replaces the 16 Dec reference rule that destroyed them) ----------
// A building keeps what it made and did not sell; its ask falls as the shelf fills; goods are only lost to spoilage.

/** One building with a normal output F = 100 a week and a fixed demand D that does not react to price. */
function shelfWorld(frac, weeks = 60, H0 = 600) {
  const F = 100, D = frac * F, base = 10;
  let H = H0, made = 0, sold = 0, p = base;
  const rows = [];
  const book = new Book(), law = rationCtx(ECON.MARKET), ctx = { ...law, world: { ...law.world, markets: { price: [base] }, dims: { nGoods: 1 } } };
  for (let t = 0; t < weeks; t++) {
    H += F; made += F;                                                     // this week's output goes onto the shelf
    book.reset(0, 0, false);
    book.addSellAt(HOLDER.BUILDING, 0, H, -1, F, 0);
    book.addBuyAt(HOLDER.TREASURY, 0, D, 1e9, CLS.STORE, -1, -1, -1);
    p = clearUniform(ctx, book, { base, cover: COVER_C, eta: ETA_C });
    H -= book.sGot[0]; sold += book.sGot[0];
    rows.push({ H, p });
  }
  return { rows, made, sold, H, H0 };
}

test('unsold goods stay held: made = sold + the change of the shelf (nothing is lost), the shelf fills while demand is under output', () => {
  assert.equal(production.loseUnsold, undefined);                          // the lost-goods rule is gone
  assert.equal(stocks.offerShare, undefined);                              // so is the offer-back share
  for (const frac of [0.3, 0.6, 0.95]) {
    const r = shelfWorld(frac);
    assert.ok(Math.abs(r.H0 + r.made - r.sold - r.H) < 1e-6 * r.made, 'goods conserved');
    assert.ok(r.rows.every((x, k) => k === 0 || x.H >= r.rows[k - 1].H - 1e-9), `shelf grows: ${frac}`);
  }
});

test('the price falls as the shelf fills (more spare output, lower price) and rises when the shelf runs down', () => {
  const ps = [0.4, 0.6, 0.8, 0.95].map((f) => shelfWorld(f).rows.at(-1).p);
  for (let k = 1; k < ps.length; k++) assert.ok(ps[k] > ps[k - 1], `p ${ps.join(', ')}`);
  const short = shelfWorld(1.4, 30, 600);                                  // demand over output: the shelf runs down, the price climbs
  assert.ok(short.rows.at(-1).H < 600 && short.rows.at(-1).p > short.rows[0].p);
});

// ---------- 4. Services under the stock rule: this week's capacity is the shelf, normal cover 0.5 weeks ----------

/** Carriers with capacity 100 a week, demand with +-noise; the freight floor is the lowest price. */
function svcWorld(noise, weeks = 200) {
  const full = 100, base = 1, floor = FREIGHT_FLOOR, rnd = lcg(11), book = new Book();
  const law = rationCtx(ECON.MARKET), ctx = { ...law, world: { ...law.world, markets: { price: [base] }, dims: { nGoods: 1 } } };
  const rows = [];
  for (let t = 0; t < weeks; t++) {
    const D = 60 * (1 + noise * (2 * rnd() - 1));
    book.reset(0, 0, true);
    book.addSellAt(HOLDER.BUILDING, 0, full, -1, full, 0);                 // the shelf is this week's capacity
    book.addBuyAt(HOLDER.HOUSEHOLDS, 0, D, 1e9, CLS.HH, -1, -1, -1);
    const p = clearUniform(ctx, book, { base, floor: floor * base, cover: SERVICE_COVER, eta: ETA_C });
    rows.push({ p, D, sold: book.bGot[0] });
  }
  return rows;
}

test('services: a bounded, finite price whatever the demand, never under the carrier running cost (the floor)', () => {
  for (const noise of [0, 0.5]) {
    const rows = svcWorld(noise);
    assert.ok(rows.every((r) => Number.isFinite(r.p) && r.p >= FREIGHT_FLOOR - 1e-12 && r.sold <= r.D + 1e-9));
  }
});

test('services: spare capacity asks under the normal price, full use asks over it; with +-5% demand noise the price holds', () => {
  const rows = svcWorld(0.05).slice(100);
  const [lo, hi] = range(rows.map((r) => r.p));
  assert.ok(hi - lo <= 0.05, `price ${lo}..${hi}`);
  const spare = svcWorld(0).at(-1).p, over = (() => { const b = new Book(); b.reset(0, 0, true); b.addSellAt(HOLDER.BUILDING, 0, 100, -1, 100, 0);
    b.addBuyAt(HOLDER.HOUSEHOLDS, 0, 100, 1e9, CLS.HH, -1, -1, -1);
    const law = rationCtx(ECON.MARKET);
    return clearUniform({ ...law, world: { ...law.world, markets: { price: [1] }, dims: { nGoods: 1 } } }, b, { base: 1, floor: 0.7, cover: SERVICE_COVER, eta: ETA_C }); })();
  assert.ok(spare < 1.1 && over > 1, `spare ${spare}, full ${over}`);
  assert.equal(production.svcRun, undefined);
});


// ---------- 5. Trader flow rule between two state markets (the stock-market transfer, posted.js routeFlows) ----------

/** setShelf(world, tables, s, shelf, F): a state market with `shelf` units held by traders and normal sales F a week, its expected price at the shelf's ask. */
function setShelf(world, tables, s, shelf, F) {
  const i = at(world, s, GRAIN), m = world.markets;
  world.trade.held[(0 * world.dims.nStates + s) * world.dims.nGoods + GRAIN] = 0;
  traders.addTraderHeld(world, 0, s, GRAIN, shelf);
  m.flowAvg[i] = F;
  m.pe[i] = m.price[i] = shelfPrice(m.base[i], etaOf(tables, GRAIN), shelf, F, coverOf(tables, GRAIN));
  return m.pe[i];
}

// Route planner (18 Dec 2026, markets-trade.md): a route plans from its anchor, which moves a quarter of the way a week to its
// share of the destination's import need N = normal sales - own output - stock above normal cover / 8 (cheapest sources first, each up to its source's
// spare), and the destination's shelf counts the goods to come beyond its use: extra = pipe - anchor x (transit weeks - 1).
// Never from the route's own flow (that fed back on itself).
test('trader flow: the planned flow moves the shelves by the transfer D that closes the gap between the two ends (flow = anchor + D/8)', () => {
  const tables = makeTables(), world = createWorld(tables), ctx = ctxOf(tables, world);
  world.week = 5;
  const r = routeA0A2({ flow: 0, age: 3 });
  r.shipped = 0;
  world.trade.routes.push(r);
  const cov = coverOf(tables, GRAIN), eta = etaOf(tables, GRAIN), F = 100;
  setShelf(world, tables, 0, 1400, F);                     // the source is long (shelf 14 weeks of sales: cheap)
  setShelf(world, tables, 2, 150, F);                      // the destination is short (shelf 1.5 weeks: dear)
  traders.planFlows(ctx);
  assert.ok(r.margin > 0 && r.target > 0, `a rise: ${r.target}`);
  const spare = (1400 - cov * F) / 8;                     // the source's stock above its normal cover, over the horizon
  assert.ok(spare < F && Math.abs(r.anchor - 0.25 * spare) < 1e-9, `a new route moves a quarter of the way to what its source can spare: ${r.anchor}`);
  const D = 8 * (r.target - r.anchor), S = 150 - r.anchor * (legs.transitWeeks(r.modes) - 1);   // the shelf when this week's shipment lands
  const a = world.markets.base[at(world, 0, GRAIN)];
  const drop = shelfPrice(a, eta, 150, F, cov) - shelfPrice(a, eta, Math.max(0, S + D), F, cov);   // read from today's shelf
  const rise = shelfPrice(a, eta, 1400 - D, F, cov) - shelfPrice(a, eta, 1400, F, cov);
  assert.ok(Math.abs(r.margin - drop - r.conv * rise) < 1e-6 * r.margin, `gap left ${r.margin - drop - r.conv * rise} of ${r.margin}`);
});

test('trader flow: the sole importer plans from the market\'s whole need; a dearer destination pulls more, a cheaper one less, a glut stops it; flows are never negative', () => {
  const run = (dstShelf, weeks) => {
    const tables = makeTables(), world = createWorld(tables), ctx = ctxOf(tables, world);
    world.week = 5;
    const r = routeA0A2({ flow: 30, avg: 30 });
    r.shipped = 30;
    world.trade.routes.push(r);
    setShelf(world, tables, 0, 3000, 100); setShelf(world, tables, 2, dstShelf, 100);   // the source can spare the whole need
    for (let t = 0; t < weeks; t++) { traders.planFlows(ctx); r.shipped = r.flow; }
    return r;
  };
  const dear = run(150, 1), cheap = run(6000, 1);
  assert.equal(dear.anchor, 25, 'the only route into the market moves toward all of its normal sales (100), not its own 30');
  assert.ok(dear.margin > 0 && dear.target > dear.anchor, `dear: target ${dear.target}`);
  // 60 weeks of sales on the shelf: its stock above normal cover covers the need, so no anchor and no import (19 Dec 2026)
  assert.ok(cheap.margin < 0 && cheap.anchor === 0 && cheap.target === 0, `cheap: anchor ${cheap.anchor}, target ${cheap.target}`);
  const steady = run(150, 30);
  assert.ok(Math.abs(steady.anchor - 100) < 0.1, `in weeks the anchor is the whole need: ${steady.anchor}`);
  const glut = run(20000, 60);                                // 200 weeks of sales: the transfer back passes N x H
  assert.ok(glut.margin < 0);
  assert.equal(glut.flow, 0);
});


// ---------- 6. Freight carry (traders.nextCarry) on a full leg ----------


// FIXED (market audit T3, 16 Dec 2026): the carry grows only while the route's freight markets have spare offer

// Raymond, 17 Dec 2026: no carry cap. A cap left by an old save is cleared whatever the freight market did.
test('carry (traders.dispatch): a route never keeps a carry cap', () => {
  for (const [supply, want] of [[1e9, null], [0, null]]) {
    const tables = makeTables(), world = createWorld(tables), ctx = ctxOf(tables, world);
    world.week = 5;
    const r = routeA0A2({ waiting: 8, carry: 8, legs: [0], dir: [1], modes: [MODE.ROAD], fill: [1], dst: 1, key: 'na:a0>a1:grain' });
    world.trade.routes.push(r);
    world.stocks.qty[at(world, 0, GRAIN)] = 8;
    world.services.supply.fill(supply);
    traders.dispatch(ctx);
    assert.equal(r.carry, want, `supply ${supply}`);
  }
});

// ---------- 7. Overseas region price and the export flow to it ----------

test('overseas factors: depth falls with volume and stops at FLOOR; ask rises with volume, uncapped; purse cuts bids, 0 at barter', () => {
  let prev = Infinity;
  for (let k = 0; k <= 60; k++) {
    const d = depthFactor(k * 100, 1000);
    assert.ok(d <= prev + 1e-12 && d >= OVERSEAS.FLOOR && d <= 1); prev = d;
    const a = askFactor(k * 100, 1000);
    assert.ok(Math.abs(a - Math.max(1, 1 + OVERSEAS.ASK_RISE * (k / 10 - 1))) < 1e-12);   // no cap since 17 Dec 2026 (night)
  }
  assert.equal(purseFactor(0.1, 1), 0);
  assert.equal(purseFactor(0.3, 1), 0.8);
  assert.equal(purseFactor(2, 1), 1);
});

/**
 * One export route to a region: region bid by overseas.weekly's rule (52-week ring, 1/13 step), source price fixed.
 * Traders as planFlows after market audit T4 (16 Dec 2026): margin and slope on the PLANNED bid (overseas.planBid: ref x
 * depthFactor(ring + goods at sea)), base = the route's 52-week average flow (route.avg52); losing on the actual bid.
 */
function exportRoute(L, weeks = 520) {
  const ref = 10, normal = 2600, ps = 6, F = 1;
  const ring = new Array(OVERSEAS.RING).fill(normal / OVERSEAS.RING), pipe = new Array(L).fill(0), rows = [];
  let price = ref, flow = 0, age = 0, avg = 0;
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  for (let t = 0; t < weeks; t++) {
    const head = t % OVERSEAS.RING; ring[head] = 0;
    price += OVERSEAS.STEP * (ref * depthFactor(sum(ring), normal) - price);
    const plan = ref * depthFactor(sum(ring) + sum(pipe), normal);      // overseas.planBid (inbound = goods at sea)
    const landedCost = ps * (1 + TRADE.MIN_MARGIN) + F;
    const slope = plan * OVERSEAS.DEPTH * 52 / normal;                  // traders.endSlope for a region end
    flow = stepFlow(flow, targetFlow(avg, plan - landedCost, slope, 0), { isNew: age === 0 && price > landedCost, losing: price < ps + F });
    avg += (flow - avg) / 52;
    age++;
    pipe.push(flow); ring[head] += pipe.shift();
    rows.push({ flow, price });
  }
  return rows;
}

test('overseas export flow: bounded and never negative; region bid stays in [FLOOR, 1] x ref', () => {
  const rows = exportRoute(4);
  assert.ok(rows.every((r) => r.flow >= 0 && Number.isFinite(r.flow) && r.price >= 10 * OVERSEAS.FLOOR - 1e-9 && r.price <= 10 + 1e-9));
});

// FIXED (market audit T4, 16 Dec 2026): planned bid + 52-week average base
test('overseas export flow: settles near the equilibrium (bid = landed, 97 a week) by year 5',
  () => {
    for (const L of [1, 4, 8]) {
      const rows = exportRoute(L).slice(52 * 5);
      const [lo, hi] = range(rows.map((r) => r.flow));
      assert.ok(lo > 0.8 * 97 && hi < 1.2 * 97, `L=${L}: flow ${lo}..${hi}`);
    }
  });

test('overseas.planBid: the region bid with the year\'s window and the goods at sea counted; 0 at barter', () => {
  const tables = makeTables(), world = createWorld(tables);
  const nG = world.dims.nGoods, i = GRAIN;                             // region 0: cell = good
  const o = {
    side: Int8Array.of(0, 1), ref: Float64Array.of(0, 10), cycle: Float64Array.of(1, 1), normal: Float64Array.of(0, 2600),
    inbound: Float64Array.of(0, 260), purse: Float64Array.of(1000), normalPurse: Float64Array.of(1000),
    shipped: new Float64Array(OVERSEAS.RING * nG),
  };
  for (let k = 0; k < OVERSEAS.RING; k++) o.shipped[i * OVERSEAS.RING + k] = 2600 / OVERSEAS.RING;   // cell x RING + week
  world.continent = { overseas: o };
  const want = 10 * depthFactor(2600 + 260, 2600);
  assert.ok(Math.abs(overseas.planBid(world, 0, GRAIN) - want) < 1e-9, `${overseas.planBid(world, 0, GRAIN)} vs ${want}`);
  o.purse[0] = 0;
  assert.equal(overseas.planBid(world, 0, GRAIN), 0);
});

// ---------- 8. Hand-built world: planFlows rules (guaranteed supply, local base), trader cash, port capacity ----------

const tbl = (rows) => ({ rows, index: new Map(rows.map((r, i) => [r.id, i])) });
function makeTables(par0 = undefined) {
  return {
    goods: tbl([
      { id: 'haulage', kind: 'freight', basePrice: 2, bulk: null, bulkClass: 'local', spoilWeek: 1 },
      { id: 'grain', kind: 'good', basePrice: 10, bulk: 1, bulkClass: 'bulk', spoilWeek: 0 },
    ]),
    states: tbl([{ id: 'a0', nation: 'na' }, { id: 'a1', nation: 'na' }, { id: 'a2', nation: 'na' }]),
    nations: tbl([{ id: 'na', ownersCash: 1000, ...(par0 ? { par0 } : {}) }]),
    legs: tbl([
      { id: 'a0-a1', from: 'a0', to: 'a1', length: 1, terrain: 1, modes: ['road'] },
      { id: 'a1-a2', from: 'a1', to: 'a2', length: 1, terrain: 1, modes: ['road'] },
    ]),
  };
}
const GRAIN = 1;
const ctxOf = (tables, world) => ({ tables, world, scratch: {}, reasons: [], reason(r) { this.reasons.push(r); }, alert() {} });
const routeA0A2 = (extra = {}) => ({
  key: 'na:a0>a2:grain', nation: 0, good: GRAIN, src: 0, dst: 2, legs: [0, 1], dir: [1, 1], modes: [MODE.ROAD, MODE.ROAD],
  sea: null, flow: 10, target: 10, order: 0, waiting: 0, bought: 0, fill: [1, 1], guaranteed: -1, age: 3, blocked: null,
  kept: 1, noted: 10, tariff: 0, subsidy: 0, border: 0, costUnit: 0, srcPrice: 0, seaUnits: 0, carry: null, ...extra,
});

// FIXED (market audit T5, 16 Dec 2026): target = what the route landed + the order still unfilled
test('guaranteed supply: a state short by 100 a week is served up to its full order (flow -> 100)',
  () => {
    const tables = makeTables(), world = createWorld(tables), ctx = ctxOf(tables, world);
    world.week = 5;
    world.trade.overrides = [{ kind: 'guarantee', nation: 'na', good: 'grain', state: 'a2', from: 0, until: 999 }];
    const r = routeA0A2({ flow: 0 });
    world.trade.routes.push(r);
    const dst = at(world, 2, GRAIN);
    let landed = 0;
    for (let t = 0; t < 80; t++) {
      world.markets.demand[dst] = 200;                               // local supply 100 + what the route landed
      world.markets.fill[dst] = Math.min(1, (100 + landed) / 200);
      r.arrived = landed;                                            // traders.arrive (1-week transit)
      r.shipped = landed;                                            // traders.dispatch: what the route really sent
      traders.planFlows(ctx);
      landed = r.flow;
    }
    assert.ok(Math.abs(r.flow - 100) < 2, `guaranteed flow ${r.flow}`);
  });

// FIXED (market audit T6, 16 Dec 2026): the local base (markets.base) anchors every ask, not the gold base
test('target flow uses the LOCAL base price (markets.base, P8 s.8.4) in a nation with par0 0.5',
  () => {
    const tables = makeTables(0.5), world = createWorld(tables), ctx = ctxOf(tables, world);
    world.week = 5;
    const r = routeA0A2({ flow: 0, age: 3 });
    r.shipped = 0;
    world.trade.routes.push(r);
    const dst = at(world, 2, GRAIN);
    assert.equal(world.markets.base[dst], 20);                       // 10 / par0 0.5
    setShelf(world, tables, 0, 1400, 100); setShelf(world, tables, 2, 150, 100);
    traders.planFlows(ctx);
    const cov = coverOf(tables, GRAIN), eta = etaOf(tables, GRAIN), D = 8 * (r.target - r.anchor);
    const S = 150 - r.anchor * (legs.transitWeeks(r.modes) - 1);
    const gapAt = (bp) => r.margin - (shelfPrice(bp, eta, 150, 100, cov) - shelfPrice(bp, eta, Math.max(0, S + D), 100, cov))
      - r.conv * (shelfPrice(bp, eta, 1400 - D, 100, cov) - shelfPrice(bp, eta, 1400, 100, cov));
    assert.ok(r.margin > 0 && r.target > 0);
    assert.ok(Math.abs(gapAt(20)) < 1e-6 * r.margin, `target ${r.target}, margin ${r.margin}`);
    assert.ok(Math.abs(gapAt(10)) > 0.01 * r.margin, 'the gold base would give another target');
  });

// FIXED (price swing, 18 Dec 2026): goods already on the way count in the destination's shelf, so a route with a big
// pipeline plans a smaller rise than one with none (and the routes into one market count each other's pipeline).
test('the shelf plan counts goods already in the pipe: a lot on the way cuts the planned flow', () => {
  const plan = (lot) => {
    const tables = makeTables(), world = createWorld(tables), ctx = ctxOf(tables, world);
    world.week = 5;
    const r = routeA0A2({ flow: 0, age: 3 });
    r.shipped = 0;
    world.trade.routes.push(r);
    setShelf(world, tables, 0, 1400, 100); setShelf(world, tables, 2, 150, 100);
    if (lot) world.trade.lots.push({ route: r.key, dst: 2, qty: lot, age: 0, arrive: 99 });
    traders.planFlows(ctx);
    return r.target;
  };
  const none = plan(0), some = plan(60), lots = plan(400);
  assert.ok(none > some && some > lots && lots >= 0, `${none} ${some} ${lots}`);
});

// At a destination that has run dry the ask is at its top (20^... : the clamp), but a transfer still plans a finite flow
test('target flow into an empty shelf: the plan is finite and bounded by what the source can spare', () => {
  const tables = makeTables(), world = createWorld(tables), ctx = ctxOf(tables, world);
  world.week = 5;
  const r = routeA0A2({ flow: 0, age: 3 });
  world.trade.routes.push(r);
  setShelf(world, tables, 0, 1400, 100); setShelf(world, tables, 2, 0, 100);
  traders.planFlows(ctx);
  assert.ok(r.margin > 5);
  assert.ok(r.target > 0 && r.target < 1400 / 8 + 1, `target ${r.target}`);
});


// FIXED (market audit T8, 16 Dec 2026): legs.ports and rail.railNet count open levels of working buildings only
test('port capacity counts only OPEN port levels (mothballed levels carry nothing)',
  () => {
    const world = { dims: { nStates: 1 }, buildings: [{ type: 'port', capacity: 3, moth: 2, state: 0, method: undefined },
      { type: 'port', capacity: 2, mothballed: true, state: 0, method: undefined },
      { type: 'port', capacity: 4, closed: true, state: 0, method: undefined }] };
    assert.equal(legs.ports(world, {}).levels[0], 1);
    world.buildings[0].moth = 1;                                       // a level reopens: seen on the next call
    assert.equal(legs.ports(world, {}).levels[0], 2);
  });

test('railway capacity (rail.railNet) counts only OPEN levels of a working railway', async () => {
  const src = await import('node:fs').then((fs) => fs.readFileSync(new URL('../core/trade/rail.js', import.meta.url), 'utf8'));
  assert.match(src, /const open = b\.closed \? 0 : openCap\(b\);/);   // the open-capacity read (whole-map path, no small fixture)
  assert.match(src, /out\[b\.state\] \+= open \* railOut\(tables, b\)/);   // (times the Trade League infrastructure principle, if any)
});

// ---------- 9. Overseas purses refill from the world's mines (O1), the price cap (B10), an empty market (Q4) ----------

// ALREADY CODED (market audit O1, 16 Dec 2026): with finance on, currency.worldOutput (stage 6.1) puts the timeline's
// gold less Aurelith's own mined gold into the purses every week (finance off: no bullion, no refill; see the report).
test('overseas purses refill from the world mines on the bullion timeline (currency.worldOutput, finance on)', async () => {
  const { worldOutput } = await import('../core/finance/currency.js');
  const world = { continent: { bullion: { timelineWeek: 10, minedWeek: 2, goldStock: 100, outputWeek: 0 },
    overseas: { purse: Float64Array.of(5, 7) } }, flows: { metalMade: Float64Array.of(0, 0) } };
  const got = worldOutput({ world, tables: { overseas_regions: { rows: [{ id: 'x' }, { id: 'y' }] } } });
  assert.equal(got, 8);
  assert.deepEqual([...world.continent.overseas.purse], [9, 11]);      // equal shares on a test map
  assert.equal(world.continent.bullion.goldStock, 108); assert.equal(world.flows.metalMade[0], 8);
});

// 19 Dec 2026: the purses take the overseas output in proportion to their share of the overseas stock, so mines alone
// grow a purse as fast as its yardstick (goldStock ÷ goldStock0) and leave its bid factor where it was
test('overseas purses grow from the mines as fast as their yardstick (currency.worldOutput, purseShare)', async () => {
  const { worldOutput } = await import('../core/finance/currency.js');
  const { yardstick } = await import('../core/trade/overseas.js');
  const bu = { timelineWeek: 1000, minedWeek: 150, goldStock: 100000, goldStock0: 100000, outputWeek: 0 };
  const world = { continent: { bullion: bu, overseas: { purse: Float64Array.of(1700), normalPurse: Float64Array.of(1700) } },
    flows: { metalMade: Float64Array.of(0, 0) } };
  const got = worldOutput({ world, tables: { overseas_regions: { rows: [{ id: 'x' }] } } });
  assert.ok(Math.abs(got - 850 * 1700 / 85000) < 1e-9);                 // 2% of the overseas stock: 2% of the output
  assert.ok(Math.abs(world.continent.overseas.purse[0] / yardstick(world, 0) - 1) < 2e-3);
  assert.equal(world.flows.metalMade[0], got);
});

// the P5 price cap: clearUniform never sets p* above it
test('price cap: p* never passes the cap; a market whose shelves are empty is rationed at the cap', () => {
  const book = new Book(), law = rationCtx(ECON.MARKET);
  const ctx = { ...law, world: { ...law.world, markets: { price: [10] }, dims: { nGoods: 1 } } };
  book.reset(0, 0, false);
  book.addSellAt(HOLDER.BUILDING, 0, 1000, -1, 100, 0);
  book.addBuyAt(HOLDER.BUILDING, 0, 1500, 1e9, CLS.BUILDING, -1, 0, 0);
  const free = clearUniform(ctx, book, { base: 10, cover: COVER_C, eta: ETA_C });
  book.reset(0, 0, false);
  book.addSellAt(HOLDER.BUILDING, 0, 1000, -1, 100, 0);
  book.addBuyAt(HOLDER.BUILDING, 0, 1500, 1e9, CLS.BUILDING, -1, 0, 0);
  const p = clearUniform(ctx, book, { base: 10, cap: 12, cover: COVER_C, eta: ETA_C });
  assert.ok(free > 12 && p <= 12 + 1e-9, `free ${free} capped ${p}`);
  assert.ok(book.bGot[0] > 0 && book.bGot[0] < 1000, `sold ${book.bGot[0]}: only the units asking under the cap`);
});

test('empty market: no buy and no sell leaves the price where it was', () => {
  const book = new Book(); book.reset(0, 0, false);
  assert.equal(clearOnce(book, 10), 10);
});


// Owner answer to the market fix's question 2 (16 Dec 2026, option (b)): the monthly route search keeps an existing route
// unless the flow rule's own test says it loses money (destination price below its cost, the minimum margin left out).
test('ANSWER Q2 (b): the route search keeps a live route whose margin dips under 0 (and one exactly at cost); it drops it only once it loses money', () => {
  const tables = makeTables(), world = createWorld(tables), ctx = ctxOf(tables, world);
  const r = routeA0A2({ flow: 50 });
  world.trade.routes.push(r);
  const src = at(world, 0, GRAIN), dst = at(world, 2, GRAIN), m = world.markets;
  m.pe[src] = 10; m.pe[dst] = 16; m.pe[at(world, 1, GRAIN)] = 17.5;   // a1 dear: a0 is the only source
  world.week = 4; traders.findRoutes(ctx);                           // a search week (test maps: every 4 weeks, all states)
  const live = () => world.trade.routes.find((x) => x.key === r.key);
  assert.equal(live()?.kept, 1);
  const cost = live().costUnit, landed = live().landed;
  assert.ok(landed > cost && cost > 10, `cost ${cost}, landed ${landed}`);
  // settled: price between the cost and landed (margin < 0, the flow rule's equilibrium band): kept
  m.pe[dst] = (cost + landed) / 2;
  world.week = 8; traders.findRoutes(ctx);
  assert.equal(live()?.kept, 1, 'a margin just under 0 does not drop a live route');
  assert.ok(live().margin < 0);
  m.pe[dst] = cost;                                               // exactly at cost: not losing (stepFlows: price < cost)
  world.week = 12; traders.findRoutes(ctx);
  assert.equal(live()?.kept, 1, 'at cost: kept');
  // losing money: dropped (target 0 from the next planFlows)
  m.pe[dst] = 0.99 * cost;
  world.week = 16; traders.findRoutes(ctx);
  assert.notEqual(live()?.kept, 1, 'a losing route is dropped by the search');
  // a NEW route still needs landed (minimum margin in) under the price
  world.trade.routes.length = 0;
  m.pe[dst] = (cost + landed) / 2;
  world.week = 20; traders.findRoutes(ctx);
  assert.ok(!world.trade.routes.some((x) => x.kept && x.dst === 2), 'no new route inside the minimum margin');
});
