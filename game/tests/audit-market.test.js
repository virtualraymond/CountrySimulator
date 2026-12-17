// Audit (market cluster): mechanism-level property tests. Each test checks ONE mechanism on its own, with direct calls
// to the real functions (price rule, glut rule, offer share, rationing, trader flow rule, carry, overseas price rule) or
// a small hand-built world (planFlows, ports, traders.settle). No warm-up, no multi-year game run.
// Report: specs/AUDIT-market.md. A test marked { skip: 'FINDING ...' } states the INTENDED behaviour and fails on the
// current code: it is a finding (bug or model question), kept so it can be switched on when the rule is fixed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PRICE, targetPrice, nextPrice, Book, clearBook } from '../core/market/clearing.js';
import { offerQty, offerShare } from '../core/market/stocks.js';
import { allocate, CLS, PLAN_DEFAULT } from '../core/market/rationing.js';
import { ECON, createWorld, at } from '../core/state.js';
import { HOLDER } from '../core/money.js';
import * as production from '../core/production.js';
import * as traders from '../core/trade/traders.js';
import { targetFlow, stepFlow, marketSlope, nextCarry, TRADE } from '../core/trade/traders.js';
import { depthFactor, askFactor, purseFactor, OVERSEAS } from '../core/trade/overseas.js';
import * as overseas from '../core/trade/overseas.js';
import * as legs from '../core/trade/legs.js';
import { MODE } from '../core/trade/legs.js';
import { FREIGHT_FLOOR } from '../core/services.js';

// deterministic pseudo-random numbers for property sweeps (no Math.random in the repo)
function lcg(seed) { let x = seed >>> 0; return () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 4294967296; }; }
const range = (a) => [Math.min(...a), Math.max(...a)];

// ---------- 1. State price rule (clearing.targetPrice / nextPrice) ----------

test('price rule: for ANY buy/sell sequence the price stays inside [floor, ceiling] x base', () => {
  const rnd = lcg(1), base = 10;
  for (const floor of [PRICE.FLOOR, 0.7]) {
    let p = base;
    for (let t = 0; t < 5000; t++) {
      const kind = rnd();
      const buy = kind < 0.1 ? 0 : rnd() * 1e4, sell = kind > 0.9 ? 0 : rnd() * 1e4;
      p = nextPrice(p, targetPrice(base, buy, sell, floor, PRICE.CEIL, p), base, floor, PRICE.CEIL);
      assert.ok(p >= base * floor - 1e-12 && p <= base * PRICE.CEIL + 1e-12 && Number.isFinite(p), `week ${t}: ${p}`);
    }
  }
});

test('price rule: fixed buy and sell -> monotone convergence to the target, no overshoot, within 1% of base in 7 weeks', () => {
  const base = 10;
  for (const [buy, sell] of [[1200, 1000], [1000, 1200], [500, 1000], [1000, 900]]) {
    const T = targetPrice(base, buy, sell);
    let p = base, prevGap = Math.abs(T - p);
    for (let t = 1; t <= 30; t++) {
      const q = nextPrice(p, targetPrice(base, buy, sell, PRICE.FLOOR, PRICE.CEIL, p), base);
      assert.ok(Math.sign(T - q) === Math.sign(T - p) || q === T || Math.abs(T - q) < 1e-9, 'no overshoot');
      assert.ok(Math.abs(T - q) <= prevGap + 1e-12, 'gap never grows');
      prevGap = Math.abs(T - q); p = q;
      if (t === 7) assert.ok(Math.abs(T - p) <= 0.01 * base, `week 7 gap ${Math.abs(T - p)}`);
    }
  }
  // design worked example 1 (markets.md s.1.1): 2.00 -> 2.15 -> 2.225 -> 2.2625 at buy 1200, sell 1000
  let p = 2; const seen = [];
  for (let t = 0; t < 3; t++) { p = nextPrice(p, targetPrice(2, 1200, 1000, PRICE.FLOOR, PRICE.CEIL, p), 2); seen.push(p); }
  assert.deepEqual(seen.map((x) => +x.toFixed(4)), [2.15, 2.225, 2.2625]);
});

test('price rule: the edge snap is sticky, not oscillating (target 1.745 x base ends at the ceiling and stays)', () => {
  const base = 10; let p = base; const tail = [];
  for (let t = 0; t < 40; t++) { p = nextPrice(p, 1.745 * base, base); if (t >= 30) tail.push(p); }
  assert.ok(tail.every((x) => x === PRICE.CEIL * base));
  // and a target just outside the snap zone converges to the target, not the edge
  p = base; for (let t = 0; t < 60; t++) p = nextPrice(p, 1.735 * base, base);
  assert.ok(Math.abs(p - 1.735 * base) < 1e-6);
});

test('clearBook below the ceiling: sum got (buyers) = sum got (sellers) = min(buy, sell), each within its order', () => {
  const rnd = lcg(2), book = new Book();
  const ctx = { world: { states: { nation: [0] } } };
  for (let k = 0; k < 300; k++) {
    book.reset(0, 0, false);
    const nb = 1 + Math.floor(rnd() * 6), ns = 1 + Math.floor(rnd() * 4);
    for (let i = 0; i < nb; i++) book.addBuyAt(HOLDER.HOUSEHOLDS, i, rnd() * 100, 1, CLS.HH, -1, -1, -1);
    for (let j = 0; j < ns; j++) book.addSellAt(HOLDER.BUILDING, j, rnd() * 100, -1);
    clearBook(ctx, book, { price: 10, base: 10 });   // below the ceiling: no rationing
    let b = 0, s = 0;
    for (let i = 0; i < book.nBuy; i++) { assert.ok(book.bGot[i] >= 0 && book.bGot[i] <= book.bQty[i] * (1 + 1e-12)); b += book.bGot[i]; }
    for (let j = 0; j < book.nSell; j++) { assert.ok(book.sGot[j] >= 0 && book.sGot[j] <= book.sQty[j] * (1 + 1e-12)); s += book.sGot[j]; }
    const m = Math.min(book.buyTotal, book.sellTotal);
    assert.ok(Math.abs(b - m) <= 1e-9 * Math.max(1, m) && Math.abs(s - m) <= 1e-9 * Math.max(1, m));
  }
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

// ---------- 3. Oversupply: the reference rule (owner answer of 16 Dec 2026; replaces the glut rule and answer F) ----------
// Every building plans run 1 and offers all it makes (plus the offer-back share of older held stock); what it offered and
// did not sell is lost the same week (production.loseUnsold); the price falls with the over-capacity instead.

/** One building, fixed inelastic demand D below its full output F: run 1, offer-back, unsold lost, price rule. */
function refWorld(frac, weeks = 400, H0 = 0) {
  const F = 100, D = frac * F, base = 10;
  let H = H0, p = base, made = 0, sold = 0, lost = 0;
  const rows = [];
  for (let t = 0; t < weeks; t++) {
    const run = 1, mk = run * F;                                      // production.plan: run 1 (no glut cut)
    const offer = offerQty(H, mk, p / base), got = Math.min(offer, D);
    const gone = Math.min(offer - got, H + mk - got);                 // production.loseUnsold
    H = H + mk - got - gone;
    made += mk; sold += got; lost += gone;
    p = nextPrice(p, targetPrice(base, D, offer, PRICE.FLOOR, PRICE.CEIL, p), base);
    rows.push({ run, H, p: p / base, offer });
  }
  return { rows, D, F, made, sold, lost, H, H0 };
}

test('reference oversupply rule: run 1, held stock -> 0, price settles at the target of demand vs full output; goods conserved', () => {
  for (const frac of [0.3, 0.6, 0.95, 1.2]) {
    const r = refWorld(frac, 400, 50), end = r.rows.at(-1);
    assert.ok(r.rows.every((x) => x.run === 1 && x.H >= -1e-9));
    assert.ok(end.H < 1e-6, `held ${end.H}`);
    const want = targetPrice(10, r.D, r.F, PRICE.FLOOR, PRICE.CEIL, 10 * end.p) / 10;
    assert.ok(Math.abs(end.p - want) < 1e-9, `p ${end.p} vs ${want}`);
    assert.ok(Math.abs(r.H0 + r.made - r.sold - r.lost - r.H) < 1e-9 * r.made, 'made = sold + lost + held change');
  }
});

test('reference oversupply rule: the settled price is graded by the over-capacity (more spare capacity, lower price)', () => {
  const ps = [0.4, 0.6, 0.8, 0.9, 0.95, 1].map((f) => refWorld(f).rows.at(-1).p);
  for (let k = 1; k < ps.length; k++) assert.ok(ps[k] > ps[k - 1], `p ${ps.join(', ')}`);
  assert.ok(Math.abs(ps.at(-1) - 1) < 1e-9);                         // demand = full output: base
  assert.ok(Math.abs(ps[0] - PRICE.FLOOR) < 1e-9);                    // 60% spare: at the floor
});

test('reference oversupply rule and ANSWER Q1 (a) (16 Dec 2026: lost the same week, as coded) (production.loseUnsold): a building\'s offered-and-unsold goods leave its stock as spoiled', () => {
  const tables = makeTables(), world = createWorld(tables), ctx = ctxOf(tables, world);
  world.buildings.push({ id: 'a0:farm', type: 'farm', state: 0, held: { grain: 30 }, acct: {} });
  world.stocks.qty[at(world, 0, GRAIN)] += 30;
  const q0 = world.stocks.qty[at(world, 0, GRAIN)];
  const book = new Book(); book.reset(0, GRAIN, false);
  book.addSellAt(HOLDER.BUILDING, world.buildings.length - 1, 25, 0);
  book.addSellAt(HOLDER.TRADER, 0, 10, 0);
  book.sGot[0] = 10; book.sGot[1] = 0;                                 // the building sold 10 of 25 offered
  production.loseUnsold(ctx, book);
  const i = at(world, 0, GRAIN), bd = world.buildings.at(-1);
  assert.equal(bd.held.grain, 15); assert.equal(bd.acct.unsold, 15);
  assert.equal(world.stocks.qty[i], q0 - 15);
  assert.equal(world.flows.used[i], 15); assert.equal(world.flows.spoiled[i], 15);
});

// ---------- 4. Services under the reference rule (replaces the service glut rule, answer F, and finding S2) ----------

/** Carriers at run 1 offer full output each week; demand with +-noise; nothing is stored. */
function svcWorld(noise, weeks = 400) {
  const full = 100, base = 1, floor = FREIGHT_FLOOR, rnd = lcg(11);
  let p = base;
  const rows = [];
  for (let t = 0; t < weeks; t++) {
    const D = 60 * (1 + noise * (2 * rnd() - 1));
    const run = 1, off = run * full;
    p = nextPrice(p, targetPrice(base, D, off, floor, PRICE.CEIL, p), base, floor);
    rows.push({ run, p, D });
  }
  return rows;
}

test('services (reference rule): run 1 and a bounded, finite price whatever the demand', () => {
  const rows = svcWorld(0);
  assert.ok(rows.every((r) => r.run === 1 && Number.isFinite(r.p) && r.p >= FREIGHT_FLOOR - 1e-12 && r.p <= PRICE.CEIL));
});

test('services (reference rule, was FINDING S2): with +-5% demand noise the price holds near the over-capacity target', () => {
  const rows = svcWorld(0.05).slice(200);
  const [lo, hi] = range(rows.map((r) => r.p));
  const want = targetPrice(1, 60, 100, FREIGHT_FLOOR, PRICE.CEIL, 1);
  assert.ok(hi - lo <= 0.05, `price ${lo}..${hi}`);
  assert.ok(lo <= want + 0.03 && hi >= want - 0.03, `price ${lo}..${hi} around ${want}`);
  assert.equal(production.svcRun, undefined);                          // the service glut rule is gone
});

// ---------- 5. Trader flow rule (targetFlow / stepFlow / marketSlope) between two state markets ----------

/**
 * Two state markets with fixed local supply and demand (dst short, src long), one route, freight 1 a unit, transit L
 * weeks. Each week, as traders.runFreight: arrive (landed = the flow of L weeks ago, route.arrived), then planFlows:
 * margin = p_dst - (1.03 p_src + freight); target = the flow F that closes the margin on both ends' price rules
 * (traders.planTarget / solveFlow: destination supply moved from what landed to F, source orders from the flow to F;
 * market audit T1 and T2 of 16 Dec 2026); losing = p_dst < p_src + freight; flow = stepFlow(...). The order clears in
 * the source book the same week; the landed goods are sold in the destination book.
 */
function twoMarkets(L, weeks = 300) {
  const base = 10, F = 1, Sd = 100, Dd = 200, Ss = 300, Ds = 100;
  let pd = base, ps = base, flow = 0, age = 0;
  let lastD = [Dd, Sd], lastS = [Ds, Ss];
  const pipe = new Array(L).fill(0), rows = [];
  for (let t = 0; t < weeks; t++) {
    const landed = pipe.shift();                                      // traders.arrive: route.arrived
    const margin = pd - (ps * (1 + TRADE.MIN_MARGIN) + F);
    const [bd, sd] = lastD, [bs, ss] = lastS, T = (b, x) => targetPrice(base, b, x, PRICE.FLOOR, PRICE.CEIL);
    const drop = (F) => T(bd, sd) - T(bd, Math.max(0, sd - landed + F));
    const rise = (F) => T(Math.max(0, bs - flow + F), ss) - T(bs, ss);
    const target = traders.solveFlow((F) => margin - drop(F) - (1 + TRADE.MIN_MARGIN) * rise(F), landed);
    flow = stepFlow(flow, target, { isNew: age === 0 && margin > 0, losing: pd < ps + F });
    age++;
    ps = nextPrice(ps, targetPrice(base, Ds + flow, Ss, PRICE.FLOOR, PRICE.CEIL, ps), base); lastS = [Ds + flow, Ss];
    pipe.push(flow);
    pd = nextPrice(pd, targetPrice(base, Dd, Sd + landed, PRICE.FLOOR, PRICE.CEIL, pd), base); lastD = [Dd, Sd + landed];
    rows.push({ flow, pd, ps });
  }
  return rows;
}
/** Equilibrium flow of twoMarkets: p_dst(f) = 1.03 p_src(f) + 1 at the static targets. */
function twoMarketsEq() {
  let lo = 0, hi = 200;
  for (let i = 0; i < 200; i++) {
    const f = (lo + hi) / 2;
    if (targetPrice(10, 200, 100 + f) - (1.03 * targetPrice(10, 100 + f, 300) + 1) > 0) lo = f; else hi = f;
  }
  return lo;
}

test('trader flow: with 1 week transit the flow settles at the equilibrium (dst price = landed cost), flows >= 0', () => {
  const rows = twoMarkets(1), eq = twoMarketsEq();
  assert.ok(Math.abs(rows.at(-1).flow - eq) < 0.01 * eq, `flow ${rows.at(-1).flow} eq ${eq}`);
  assert.ok(rows.every((r) => r.flow >= 0));
});

// FIXED (market audit T1, 16 Dec 2026): the target is built on what the route landed this week (route.arrived)
test('trader flow: with 2-8 weeks transit the flow still settles (no lasting cycle) and overshoots by under 25%',
  () => {
    const eq = twoMarketsEq();
    for (const L of [2, 4, 8]) {
      const rows = twoMarkets(L);
      const [lo, hi] = range(rows.slice(-50).map((r) => r.flow));
      assert.ok(hi - lo < 0.01 * eq, `L=${L}: last 50 weeks ${lo}..${hi}`);
      assert.ok(Math.max(...rows.map((r) => r.flow)) <= 1.25 * eq, `L=${L}: overshoot`);
    }
  });

// FIXED (market audit T2, 16 Dec 2026): marketSlope(base, buy, sell, toBuy) is the derivative on the side the route adds to
test('trader flow: marketSlope equals the slope of the price rule\'s target at the route ends',
  () => {
    const base = 10, e = 1e-4;
    for (const [buy, sell] of [[200, 100], [100, 300], [150, 150], [120, 80], [80, 120]]) {
      const T = (b, x) => targetPrice(base, b, x, -Infinity, Infinity);      // the rule's target without the band
      const dSell = (T(buy, sell) - T(buy, sell + e)) / e;            // more landed goods
      assert.ok(Math.abs(dSell - marketSlope(base, buy, sell)) < 1e-3 * dSell, `buy ${buy} sell ${sell}: ${dSell} vs ${marketSlope(base, buy, sell)}`);
      const dBuy = (T(buy + e, sell) - T(buy, sell)) / e;             // more orders at the source
      assert.ok(Math.abs(dBuy - marketSlope(base, buy, sell, true)) < 1e-3 * dBuy, `buy ${buy} sell ${sell}: ${dBuy} vs ${marketSlope(base, buy, sell, true)}`);
    }
  });

// ---------- 6. Freight carry (traders.nextCarry) on a full leg ----------

test('carry: bounded (>= CARRY_MIN, finite) and shrinks to what the tightest leg took', () => {
  assert.equal(nextCarry(null, 100, 0.5), 50);
  assert.equal(nextCarry(null, 2, 0.5), TRADE.CARRY_MIN);
  assert.equal(nextCarry(50, 50, 1, true), 62.5);                     // spare freight offer: try for more
  assert.equal(nextCarry(50, 50, 1), 50);                             // a full freight market: hold (audit T3)
  assert.equal(nextCarry(50, 30, 1), null);
});

// FIXED (market audit T3, 16 Dec 2026): the carry grows only while the route's freight markets have spare offer
test('carry: one route on a leg that carries 50 a week, 200 waiting -> the freight asked settles at 50',
  () => {
    let carry = null; const asked = [];
    for (let t = 0; t < 30; t++) {
      const basis = Math.min(200, carry ?? Infinity);
      asked.push(basis);
      const spare = basis < 50;                                        // the leg's freight market: offer 50 a week
      carry = nextCarry(carry, basis, Math.min(1, 50 / basis), spare);
    }
    const [lo, hi] = range(asked.slice(-10));
    assert.ok(hi - lo < 1, `asked ${lo}..${hi}`);
    assert.ok(Math.abs(asked.at(-1) - 50) < 1, `asked ${asked.at(-1)}`);
  });

test('carry (traders.dispatch): a route held at its carry grows it only when its freight market had spare offer', () => {
  for (const [supply, want] of [[1e9, 10], [0, 8]]) {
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

test('overseas factors: depth falls with volume and stops at FLOOR; ask rises to ASK_CAP; purse cuts bids, 0 at barter', () => {
  let prev = Infinity;
  for (let k = 0; k <= 60; k++) {
    const d = depthFactor(k * 100, 1000);
    assert.ok(d <= prev + 1e-12 && d >= OVERSEAS.FLOOR && d <= 1); prev = d;
    const a = askFactor(k * 100, 1000);
    assert.ok(a >= 1 && a <= OVERSEAS.ASK_CAP);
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
      traders.planFlows(ctx);
      landed = r.flow;
    }
    assert.ok(Math.abs(r.flow - 100) < 2, `guaranteed flow ${r.flow}`);
  });

// FIXED (market audit T6, 16 Dec 2026): endSlope reads markets.base (and T2: the side the route adds to)
test('target flow uses the LOCAL base price (markets.base, P8 s.8.4) in a nation with par0 0.5',
  () => {
    const tables = makeTables(0.5), world = createWorld(tables), ctx = ctxOf(tables, world);
    world.week = 5;
    const r = routeA0A2();
    world.trade.routes.push(r);
    const src = at(world, 0, GRAIN), dst = at(world, 2, GRAIN), m = world.markets;
    assert.equal(m.base[dst], 20);                                   // 10 / par0 0.5
    m.price[src] = 16; m.price[dst] = 30;
    m.demand[src] = 100; m.supply[src] = 300; m.demand[dst] = 200; m.supply[dst] = 100;
    traders.planFlows(ctx);
    // the target closes the margin on both ends' price rules at the LOCAL base 20 (traders.planTarget; base = flow 10)
    const gapAt = (bp, F) => {
      const T = (b, x) => targetPrice(bp, b, x, PRICE.FLOOR, PRICE.CEIL);
      return r.margin - (T(200, 100) - T(200, 100 - 10 + F)) - (1 + TRADE.MIN_MARGIN) * (T(100 - 10 + F, 300) - T(100, 300));
    };
    assert.ok(r.margin > 0 && r.target > 10);
    assert.ok(Math.abs(gapAt(20, r.target)) < 1e-6 * r.margin, `target ${r.target}, margin ${r.margin}`);
    assert.ok(Math.abs(gapAt(10, r.target)) > 0.01 * r.margin, 'the gold base would give another target');
  });

// Found while fixing T1 / T2 (16 Dec 2026): a slope at the current point cannot see through the price band (at the
// ceiling the rule's slope on the short side is huge, the clamped one 0), so a new route into a market with no supply
// planned ~0 and never started (p2_no_cash, p2_embargo). planTarget solves on the clamped rule instead.
test('target flow sees through the ceiling: a route into a market at its ceiling plans enough to bring the price down', () => {
  const tables = makeTables(), world = createWorld(tables), ctx = ctxOf(tables, world);
  world.week = 5;
  const r = routeA0A2({ flow: 0, age: 3 });
  world.trade.routes.push(r);
  const src = at(world, 0, GRAIN), dst = at(world, 2, GRAIN), m = world.markets;
  m.price[src] = 5; m.price[dst] = 17.5;
  m.demand[src] = 100; m.supply[src] = 400; m.demand[dst] = 200; m.supply[dst] = 0;
  traders.planFlows(ctx);
  assert.ok(r.margin > 5);
  assert.ok(r.target > 100, `target ${r.target}: the price leaves the ceiling only past sell = buy / 2 = 100`);
  assert.ok(r.target < 400, `target ${r.target}`);
});

// FIXED (market audit T7, 16 Dec 2026): traders.settle tops a trade sector below its start cash back up from its owners
test('trader cash: a trade sector that has spent its cash and holds no goods gets working capital back from its owners',
  () => {
    const tables = makeTables(), world = createWorld(tables), ctx = ctxOf(tables, world);
    world.week = 5;
    world.nations.ownersCash[0] += world.trade.cash[0]; world.trade.cash[0] = 0;
    const r = routeA0A2();
    world.trade.routes.push(r);
    world.markets.price[at(world, 0, GRAIN)] = 8; world.markets.price[at(world, 2, GRAIN)] = 15;   // a good margin
    for (let t = 0; t < 8; t++) { traders.planFlows(ctx); traders.settle(ctx); ctx.scratch = {}; world.week++; }
    assert.ok(world.trade.cash[0] > 0, 'trade cash refilled');
  });

test('trader cash (traders.topUp): up to the start cash, at most what the owners have; money conserved in settle', () => {
  assert.equal(traders.topUp(20, 100, 1000), 80);
  assert.equal(traders.topUp(20, 100, 30), 30);
  assert.equal(traders.topUp(20, 100, -5), 0);
  assert.equal(traders.topUp(120, 100, 1000), 0);
  const tables = makeTables(), world = createWorld(tables), ctx = ctxOf(tables, world);
  world.week = 5;
  const start = world.trade.startCash[0];
  world.nations.ownersCash[0] += world.trade.cash[0] - 1; world.trade.cash[0] = 1;
  const sum0 = world.nations.ownersCash[0] + world.trade.cash[0];
  traders.settle(ctx);
  assert.ok(Math.abs(world.trade.cash[0] - start) < 1e-9 * start, `cash ${world.trade.cash[0]} start ${start}`);
  assert.ok(Math.abs(world.nations.ownersCash[0] + world.trade.cash[0] - sum0) < 1e-9 * sum0);
});

test('trader cash: never paid out below max(start cash, 8 weeks of purchases)', () => {
  for (const [cash, start, week, out] of [[100, 50, 5, 50], [100, 120, 5, 0], [100, 0, 20, 0], [500, 10, 20, 340]]) {
    assert.equal(traders.excessCash(cash, start, week), out);
  }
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
  assert.match(src, /out\[b\.state\] \+= open \* railOut\(tables, b\);/);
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

// FIXED (market audit B10, 16 Dec 2026): the P5 cap is the ceiling inside stepPrice (band, reason) and clearBook (law)
test('price cap: the price never passes the cap, the band reads the capped ceiling, and clearBook rations at it', async () => {
  const { stepPrice, capCeil } = await import('../core/market/clearing.js');
  assert.equal(capCeil(10, 12), 1.2); assert.equal(capCeil(10, Infinity), PRICE.CEIL); assert.equal(capCeil(10, 30), PRICE.CEIL);
  const reasons = [], ctx = { tables: { states: { rows: [{ id: 's' }] } }, reason: (r) => reasons.push(r) };
  const arr = { price: Float64Array.of(10), lastPrice: new Float64Array(1), band: new Int8Array(1) };
  for (let t = 0; t < 6; t++) stepPrice(ctx, arr, 0, 10, 300, 100, PRICE.FLOOR, { type: 'good', id: 'g' }, 0, 12);
  assert.equal(arr.price[0], 12); assert.equal(arr.band[0], 1);
  assert.deepEqual(reasons.map((r) => r.act), ['ceiling']);
  const src = await import('node:fs').then((fs) => fs.readFileSync(new URL('../core/market/clearing.js', import.meta.url), 'utf8'));
  assert.match(src, /ceilMult: capCeil\(base, HOOKS\.priceCap\(world, s, g\)\)/);   // clearGood: rationing at the cap
});

// FIXED (owner answer of 16 Dec 2026 to market audit Q4): a market with no buyers and no sellers drifts half-way to base
test('empty market: no buy and no sell -> the price moves half-way back to base each week (from the ceiling or the floor)', () => {
  for (const p0 of [10 * PRICE.CEIL, 10 * PRICE.FLOOR]) {
    let p = p0;
    for (let t = 0; t < 3; t++) {
      const want = p + PRICE.STEP * (10 - p);
      p = nextPrice(p, targetPrice(10, 0, 0, PRICE.FLOOR, PRICE.CEIL, p), 10);
      assert.ok(Math.abs(p - want) < 1e-12, `${p} vs ${want}`);
    }
    assert.ok(Math.abs(p - 10) < Math.abs(p0 - 10) / 4);
  }
});

// Owner answer to the market fix's question 2 (16 Dec 2026, option (b)): the monthly route search keeps an existing route
// unless the flow rule's own test says it loses money (destination price below its cost, the minimum margin left out).
test('ANSWER Q2 (b): the route search keeps a live route whose margin dips under 0 (and one exactly at cost); it drops it only once it loses money', () => {
  const tables = makeTables(), world = createWorld(tables), ctx = ctxOf(tables, world);
  const r = routeA0A2({ flow: 50 });
  world.trade.routes.push(r);
  const src = at(world, 0, GRAIN), dst = at(world, 2, GRAIN), m = world.markets;
  m.price[src] = 10; m.price[dst] = 16; m.price[at(world, 1, GRAIN)] = 17.5;   // a1 dear: a0 is the only source
  world.week = 4; traders.findRoutes(ctx);                           // a search week (test maps: every 4 weeks, all states)
  const live = () => world.trade.routes.find((x) => x.key === r.key);
  assert.equal(live()?.kept, 1);
  const cost = live().costUnit, landed = live().landed;
  assert.ok(landed > cost && cost > 10, `cost ${cost}, landed ${landed}`);
  // settled: price between the cost and landed (margin < 0, the flow rule's equilibrium band): kept
  m.price[dst] = (cost + landed) / 2;
  world.week = 8; traders.findRoutes(ctx);
  assert.equal(live()?.kept, 1, 'a margin just under 0 does not drop a live route');
  assert.ok(live().margin < 0);
  m.price[dst] = cost;                                               // exactly at cost: not losing (stepFlows: price < cost)
  world.week = 12; traders.findRoutes(ctx);
  assert.equal(live()?.kept, 1, 'at cost: kept');
  // losing money: dropped (target 0 from the next planFlows)
  m.price[dst] = 0.99 * cost;
  world.week = 16; traders.findRoutes(ctx);
  assert.notEqual(live()?.kept, 1, 'a losing route is dropped by the search');
  // a NEW route still needs landed (minimum margin in) under the price
  world.trade.routes.length = 0;
  m.price[dst] = (cost + landed) / 2;
  world.week = 20; traders.findRoutes(ctx);
  assert.ok(!world.trade.routes.some((x) => x.kept && x.dst === 2), 'no new route inside the minimum margin');
});
