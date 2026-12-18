// Phase 3 package B (investors and construction): formula checks against money.md s.6 / capital.md s.3, s.5 and
// the test model's form, on a small hand-built world with the test model's goods and building types.
// Light validation: the maths matches the contract; money paths that need HOLDER.SITE cash (package A's cashCell)
// are skipped until that lands.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createWorld, makeBuilding } from '../core/state.js';
import { Book } from '../core/market/clearing.js';
import { HOLDER, cashCell } from '../core/money.js';
import { CLS } from '../core/market/rationing.js';
import * as inv from '../core/finance/investment.js';
import * as banks from '../core/finance/banks.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const tbl = (rows) => ({ rows, index: new Map(rows.map((r, i) => [r.id, i])) });
const tm = (name) => JSON.parse(readFileSync(new URL(`../maps/testmodel/${name}.json`, import.meta.url))).rows;

function makeTables() {
  return {
    goods: tbl(tm('goods')),
    buildings: tbl(tm('buildings')),
    states: tbl([
      { id: 's0', nation: 'na', pop: 1000, wageWeek: 5, allowed: [] },
      { id: 's1', nation: 'na', pop: 1000, wageWeek: 5, allowed: [] },
    ]),
    nations: tbl([{ id: 'na', ownersCash: 100000 }]),
  };
}

const ctxOf = (tables, world, monthEnd = false) => ({
  tables, world, scratch: {}, date: { monthEnd, month: 0 }, reasons: [],
  reason(r) { this.reasons.push(r); }, alert() {},
});

function world2(tables) {
  const world = createWorld(tables);
  world.buildings.push(makeBuilding(tables, { id: 'm0', type: 'mill', state: 0, capacity: 10 }));
  world.buildings.push(makeBuilding(tables, { id: 'm1', type: 'mill', state: 1, capacity: 30 }));
  inv.init(world, tables);
  return world;
}

const MILL = 2; // buildings row of the test model's mill
// Since 17 Dec 2026 the return of a type that exists is read from today's prices and wages: 52 x the full-week margin
// x the confidence factor. millMargin sets the mill's weekly margin per unit in state s through the price of cloth
// (a mill makes 6/13 cloth and eats 3 x 6/13 cotton a week per unit; cotton 10; wage 5).
const millMargin = (world, tables, s, m) => {
  world.markets.price[s * world.dims.nGoods + tables.goods.index.get('cloth')] = (m + (6 / 13) * 3 * 10 + 5) / (6 / 13); world.markets.pe[s * world.dims.nGoods + tables.goods.index.get('cloth')] = world.markets.price[s * world.dims.nGoods + tables.goods.index.get('cloth')];
};
const M445 = 105 / 13;   // 52 x 105/13 x 1.06 = 445.2 a year per job
// the profit ring now gives only the trend shown to the player
const ring = (world, s, t, older, recent) => {
  const nT = tm('buildings').length, o = (s * nT + t) * inv.INVEST.RING;
  world.invest.profitRing.fill(older, o, o + 24);
  world.invest.profitRing.fill(recent, o + 24, o + 36);
};

test('worked numbers: expected profit, hurdle, tied-up return, build time, shrink (money s.6, capital s.3-5)', () => {
  // Expected profit: 12 x (6 + 0.5 x (6 - 4)) x (0.7 + 0.6 x 0.6) = 12 x 7 x 1.06.
  close(inv.expectedProfit(6, 4, 60), 89.04);
  // Hurdle: loan rate at bank rate 5%, confidence 60 = 8.6%; no premium for any owner group (DEPEASANTING s.8).
  close(inv.hurdle(banks.loanRate(0.05, 60)), 0.086);
  close(inv.hurdle(0.086, 'abroad', true), 0.086);
  close(inv.shortageSignal(0.9), 1);   // 18 Dec 2026: shortage = the order arrived short
  close(inv.shortageSignal(1), 0);
  close(inv.shortageSignal(0), 1);
  close(inv.tiedReturn(0.14, 1, 0.1, 1), 0.14 / 1.1);
  // buildings.md: crew-weeks 25 -> 14 months -> 61 weeks; at least 12 months, at most 24.
  assert.equal(inv.buildWeeks(25), 8);    // three points a week per level, 17 Dec 2026
  assert.equal(inv.buildWeeks(0), 4);
  assert.equal(inv.buildWeeks(1000), 26);
  // Owners short of cash: built smaller in proportion; under half a unit it waits.
  assert.deepEqual(inv.shrinkToCash(2, 400, 300), { size: 1.5, equity: 300 });
  assert.deepEqual(inv.shrinkToCash(2, 400, 50), { size: 0, equity: 0 });
});

test('candidates: return at today\'s prices, cost with materials and crews, hurdle, size (test-model form)', () => {
  const tables = makeTables();
  const world = world2(tables);
  millMargin(world, tables, 0, M445); millMargin(world, tables, 1, M445);
  ring(world, 0, MILL, 20, 30); ring(world, 1, MILL, 20, 30); // past profits: only the trend shown to the player
  const ctx = ctxOf(tables, world);
  const c = inv.candidates(ctx, 0).find((x) => x.state === 0 && x.type === 'mill');
  const E = 52 * M445 * 1.06;                                // 445.2 a year per job: today's full-week margin x confidence factor
  close(c.perUnit.trend, 10);                                // recent 30 - older 20, shown not used
  const cost = (86.66666666666666 * 5 + 20 * 50) * 1.1;      // crews at wage 5 + 20 iron at 50, x 1.1
  close(c.perUnit.exp, E);
  close(c.perUnit.cost, cost);
  close(c.perUnit.T, 26 / 52);                                 // 86.7 crew-weeks: a 26-week build (6-month cap, three points a week), materials all arriving
  close(c.perUnit.ret, E / (cost * (1 + 0.086 * 0.5)));       // the money is tied up half a year at the hurdle (collapse B2)
  close(c.perUnit.hurdle, 0.086);                             // the loan rate alone: no premium (DEPEASANTING s.8)
  assert.equal(c.perUnit.signal, 0);
  assert.equal(c.scale, 10);                                  // a present line: its own capacity (investment audit M2 (a), 16 Dec 2026; was max(10, 5, 3% of 1000))
  close(inv.projectSize(c.scale, c.perUnit.ret, c.perUnit.hurdle), 10 * 0.02 * Math.min(5, (E / (cost * 1.043) - 0.086) / 0.05));
  // Sorted best first by return per pound.
  const list = inv.candidates(ctx, 0);
  for (let i = 1; i < list.length; i++) {
    assert.ok(list[i - 1].perUnit.ret - list[i - 1].perUnit.hurdle >= list[i].perUnit.ret - list[i].perUnit.hurdle);
  }
  // Restricted types (plantation, ironworks) need the state's `allowed`; railway waits for 1840.
  assert.ok(!list.some((x) => x.type === 'plantation' || x.type === 'ironworks' || x.type === 'railway'));
});

test('candidates: an iron shortage lengthens the build (T) but not the cost (collapse B2)', () => {
  const tables = makeTables();
  const world = world2(tables);
  millMargin(world, tables, 0, M445); millMargin(world, tables, 1, M445);
  const iron = tables.goods.index.get('iron');
  world.invest.fillLast[0 * world.dims.nGoods + iron] = 0.9;
  world.invest.priceLast[0 * world.dims.nGoods + iron] = 87.5;
  const c = inv.candidates(ctxOf(tables, world), 0).find((x) => x.state === 0 && x.type === 'mill');
  const cost = (86.66666666666666 * 5 + 20 * 50) * 1.1;
  const T = 0.5 / 0.9;
  close(c.perUnit.signal, 1);
  close(c.perUnit.cost, cost);
  close(c.perUnit.T, T);
  close(c.perUnit.ret, 445.2 / (cost * (1 + 0.086 * T)));
});

test('candidates: building under way counted half own state, half whole market, less 3% (R4 rule 1, mild)', () => {
  const tables = makeTables();
  const world = world2(tables);
  millMargin(world, tables, 0, M445); millMargin(world, tables, 1, M445);
  world.sites.push({ id: 0, type: 'mill', state: 0, nation: 0, owner: 0, size: 1, cost: 0, crewWeeks: 86.67, workDone: 0,
    mat: { iron: 20 }, got: { iron: 5 }, want: { iron: 0 }, gotWeek: { iron: 0 }, weeks: 104, age: 0, stall: 0,
    stuck: 0, cash: 0, loanId: -1, credit: 0, priority: false, done: false, abandoned: false });
  const c = inv.candidates(ctxOf(tables, world), 0).find((x) => x.state === 0 && x.type === 'mill');
  const x = 0.5 * (1 / 10) + 0.5 * (1 / 40) - 0.03;          // 0.0325
  close(c.perUnit.coming, x);
  close(c.perUnit.exp, 445.2 - x * 52 * (6 / 13) * world.markets.price[0 * world.dims.nGoods + tables.goods.index.get('cloth')]);       // expected price falls 1:1 with the share added
  // "Being built" figure and materials owed.
  inv.updatePipeline(ctxOf(tables, world));
  const cloth = tables.goods.index.get('cloth'), iron = tables.goods.index.get('iron');
  close(world.invest.pipeline[cloth], 6 / 13);
  close(world.invest.coming[cloth], 0.1);
  close(world.invest.owed[iron], 15);
});

test('candidates: owner rule 1 (17 Dec 2026): each state is judged by its own return at today\'s prices, whatever its past profits or the nation\'s', () => {
  const tables = makeTables();
  const world = world2(tables);
  ring(world, 0, MILL, 20, 30);                               // s0 earned 30 a month per unit lately ...
  ring(world, 1, MILL, -10, -6);                              // ... s1 lost 6 on 30 units
  millMargin(world, tables, 0, -2);                           // but today cloth is cheap in s0
  millMargin(world, tables, 1, M445);                         // and dear in s1
  const c = inv.candidates(ctxOf(tables, world), 0).filter((x) => x.type === 'mill');
  assert.equal(c.length, 2);
  const e = (s) => c.find((x) => x.state === s).perUnit;
  close(e(0).exp, 52 * -2 * 1.06); close(e(1).exp, 52 * M445 * 1.06);   // 52 x today's margin x confidence factor
  assert.ok(e(0).ret < 0 && e(1).ret > e(1).hurdle);
  close(e(0).trend, 5.5); close(e(1).trend, 5.5);              // the nation's ring gives only the trend shown: (10 x 10 + 30 x 4) / 40
});

test('candidates / plan: owner rule 2: a new line only where the state bought more of the good than it made', () => {
  const tables = makeTables();
  const world = world2(tables);
  const farm = tables.buildings.index.get('farm'), nT = tables.buildings.rows.length, nG = world.dims.nGoods;
  const grain = tables.goods.index.get('grain'), nI = world.invest.buyLast.length / 2;
  // no farm anywhere: a new line in both states; s0 bought 50 grain and made 20 last month, s1 bought 10 and made 30
  world.invest.buyLast[0 * nI + grain] = 50; world.invest.makeLast[0 * nI + grain] = 20;
  world.invest.buyLast[1 * nI + grain] = 10; world.invest.makeLast[1 * nI + grain] = 30;
  const c = inv.candidates(ctxOf(tables, world), 0).filter((x) => x.type === 'farm');
  assert.equal(c.length, 2);
  const by = (s) => c.find((x) => x.state === s).place;
  assert.equal(by(0).newLine, true); assert.equal(by(0).imports, true);
  assert.equal(by(1).newLine, true); assert.equal(by(1).imports, false);
  assert.ok(farm >= 0 && nT > 0 && nG > 0);
});

test('recordProfits: per-unit month profit into the 36-month ring and the nation profit ring', () => {
  const tables = makeTables();
  const world = world2(tables);
  world.banks = { profitRing: new Float64Array(36) };
  for (let w = 0; w < 4; w++) {
    world.buildings[0].acct.profit = 25;
    world.buildings[1].acct.profit = 30;
    inv.recordProfits(ctxOf(tables, world, w === 3));
  }
  const R = inv.INVEST.RING, nT = tables.buildings.rows.length;
  close(world.invest.profitRing[(0 * nT + MILL) * R + R - 1], 100 / 10);
  close(world.invest.profitRing[(1 * nT + MILL) * R + R - 1], 120 / 30);
  close(world.banks.profitRing[35], 220);
  assert.equal(world.invest.profitCell[0 * nT + MILL], 0);
});

test('postSiteBuys: order capped by cash / price, bid at price (x 1.2 priority), CLS.SITE', () => {
  const tables = makeTables();
  const world = world2(tables);
  const iron = tables.goods.index.get('iron');
  const mk = (priority) => ({ id: world.sites.length, type: 'mill', state: 0, nation: 0, owner: 0, size: 1, cost: 0,
    crewWeeks: 1, workDone: 0, mat: { iron: 20 }, got: { iron: 0 }, want: { iron: 10 }, gotWeek: { iron: 0 },
    weeks: 52, age: 0, stall: 0, stuck: 0, cash: 300, loanId: -1, credit: 0, priority, done: false, abandoned: false });
  world.sites.push(mk(false), mk(true));
  const book = new Book();
  book.reset(0, iron, false);
  inv.postSiteBuys(ctxOf(tables, world), book, 0, iron);
  assert.equal(book.nBuy, 2);
  assert.equal(book.bType[0], HOLDER.SITE);
  assert.equal(book.bCls[0], CLS.SITE);
  close(book.bQty[0], 6);
  close(book.bBid[0], 50);
  close(book.bBid[1], 60);
});

let siteCash = true;
try { const w = { sites: [{ cash: 0 }] }; cashCell(w, HOLDER.SITE, 0); } catch { siteCash = false; }

test('plan -> startSite -> progress: owners pay, start limit, shrink, crews paid weekly (money conserved)',
  { skip: siteCash ? false : 'needs HOLDER.SITE in money.cashCell (package A)' }, () => {
    const tables = makeTables();
    const world = world2(tables);
    millMargin(world, tables, 0, 180 / 13); millMargin(world, tables, 1, 180 / 13); // 52 x 180/13 x 1.06 = 763 a year per job: the mill ranks first (return ~56%)
    world.nations.banking = Int8Array.of(banks.BANKING.NONE); // No banking: owners pay 100%, no loans
    world.nations.ownersCash[0] = 10000;                     // budget 1500: the project is built smaller
    const ctx = ctxOf(tables, world, true);
    const before = world.nations.ownersCash[0] + world.households.cash[0];
    inv.plan(ctx);                                            // no start limit: the site opens though no iron is made yet
    assert.ok(world.sites.length >= 1);
    const site = world.sites[0];
    assert.equal(site.type, 'mill');
    // Owners' share 100% (No banking); size 30 x 0.02 x 5 = 3 jobs, cut to the 1500 budget.
    const unit = (86.66666666666666 * 5 + 20 * 50) * 1.1;
    close(site.size, 1500 / unit);
    close(site.cash, 1500);
    assert.equal(site.weeks, 26);                             // 86.7 crew-weeks, capped at 6 months (three points a week)
    assert.ok(ctx.reasons.some((r) => r.act === 'build' && r.target.id === 'mill'));
    assert.ok(ctx.reasons.some((r) => r.act === 'shrink' && r.target.id === 'mill'));
    for (let w = 0; w < 10; w++) {
      site.gotWeek.iron = site.want.iron; site.got.iron += site.want.iron; // materials arrive as wanted
      site.cpWk = site.crewWeeks / site.weeks;   // the nation's points reach it (no own crews)
      inv.progress(ctxOf(tables, world));
    }
    assert.ok(site.workDone > 0);
    const after = world.nations.ownersCash[0] + world.households.cash[0] + world.sites.reduce((a, x) => a + x.cash, 0);
    close(after, before);
  });

test('a ceiling price no longer halves a funded shift; short materials slow the site, never stop it (50% rule)', () => {
  const tables = makeTables(), world = world2(tables), ctx = ctxOf(tables, world);
  const i = inv.startSite(ctx, { state: 0, type: 'mill', owner: 0, size: 1, cost: 5000, equity: 5000, loan: 0, bank: -1 });
  const site = world.sites[i], shift = site.crewWeeks / site.weeks;
  const iron = tables.goods.index.get('iron');
  world.markets.base = new Float64Array(world.markets.price.length).fill(10);
  world.markets.price[iron] = 17.5; world.markets.pe[iron] = world.markets.price[iron];
  site.cpWk = shift; inv.progress(ctx);
  close(site.workDone, shift);                              // no iron yet: the points it bought are worked
  close(inv.sitePace(site), 0.5);                           // ordered iron, none came: it asks for half a shift next week
  site.cpWk = shift; inv.progress(ctx);
  close(site.workDone, shift * 2);                          // it does not wait, whatever the price
});
