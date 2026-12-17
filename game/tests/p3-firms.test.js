// Package C (Phase 3): firms by vintage - cover, missed months, bankruptcy, mothball, scrap.
// Contract: core/finance/CONTRACTS.md s.2, s.5; spec money.md s.6, capital.md s.2.3-2.4; test model model3.py default().
// Runs with the banks stubs or the real banks module: assertions only read what firms itself moves (money.pay)
// and the building record, never bank totals.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createWorld, dateOf } from '../core/state.js';
import { HOLDER, moneyTotal } from '../core/money.js';
import * as firms from '../core/finance/firms.js';
const { FIRM } = firms;
import { initFinance } from '../core/finance/banks.js';
import { createRng } from '../core/rng.js';

const MAPS = new URL('../maps/', import.meta.url);
const TEST5 = [new URL('testmodel/', MAPS), new URL('test5/', MAPS)];
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b)), `${a} != ${b}`);

async function setup() {
  const { tables } = await loadTables(TEST5);
  const world = createWorld(tables);
  const nN = world.dims.nNations;
  // The real finance start (contract s.6): banks, credit, sites, firm fields (initFirm); bank totals not asserted here.
  initFinance(world, tables, createRng('p3-firms'));
  assert.equal(world.dims.nNations, nN);
  const reasons = [];
  const ctx = { tables, world, date: dateOf(0), scratch: {}, reason: (r) => reasons.push(r), alert: () => {} };
  const bi = (id) => world.buildings.findIndex((b) => b.id === id);
  return { tables, world, ctx, reasons, bi };
}

/** Month-end weeks of the first year (dateOf), for stepping the month-end tests. */
const MONTH_ENDS = Array.from({ length: 52 }, (_, w) => w).filter((w) => dateOf(w).monthEnd);

test('firesale: at most 50% off book, test-model value when higher, capped by debt and half the buyer cash (money s.6)', () => {
  // book 1000, replacement 900, conf 60: value = max(500, 0.6 x 900 x 0.9 = 486) = 500 (exactly 50% off book)
  close(firms.firesalePrice({ debt: 800, book: 1000, replacement: 900, conf: 60, buyerCash: 2000 }), 500);
  // replacement 2000, conf 60: 0.6 x 2000 x 0.9 = 1080 > 500 -> the test model's market value, capped by debt 800
  close(firms.firesalePrice({ debt: 800, book: 1000, replacement: 2000, conf: 60, buyerCash: 5000 }), 800);
  // buyer pays at most half its cash
  close(firms.firesalePrice({ debt: 800, book: 1000, replacement: 900, conf: 60, buyerCash: 600 }), 300);
  assert.equal(firms.firesalePrice({ debt: 800, book: 1000, replacement: 900, conf: 60, buyerCash: -5 }), 0);
  // 3 missed months -> default; a paid month resets the count
  assert.equal(firms.missedStep(firms.missedStep(firms.missedStep(0, true), true), true), 3);
  assert.equal(firms.isDefault(3), true);
  assert.equal(firms.isDefault(2), false);
  assert.equal(firms.missedStep(2, false), 0);
  // scrap below 40% of built, only while idle
  assert.equal(firms.shouldScrap(39, 100, 0), true);
  assert.equal(firms.shouldScrap(39, 100, 0.5), false);
  assert.equal(firms.shouldScrap(40, 100, 0), false);
});

test('initFirm: vintage -1, book = capacity x unit build cost at base prices (test model: iron + labour)', async () => {
  const { tables, world, bi } = await setup();
  const b = world.buildings[bi('t5_a0:mill')];
  const row = tables.buildings.rows[tables.buildings.index.get('mill')];
  const unit = row.buildIron * 50 + row.buildLabourWeeks * tables.states.rows[b.state].wageWeek; // iron base 50
  close(firms.unitBuildCost(world, tables, 'mill', b.state, { base: true }), unit);
  close(b.book, b.capacity * unit);
  assert.equal(b.vintage, -1);
  assert.equal(b.ownerNation, world.states.nation[b.state]);
  assert.deepEqual([b.loanIds, b.arrearsWeek, b.missedMonths, b.lossWeeks, b.mothballed, b.closed], [[], -1, 0, 0, false, false]);
});

// firms audit Q4 (b), owner answer of 16 Dec 2026: the owners' pool has a floor at 0 (was: it went below 0)
test('cover (P10 owner Q2, floor Q4 (b)): the owners pay the loss in up to their cash; short -> a level mothballs at once', async () => {
  const { world, ctx, reasons, bi } = await setup();
  const b = bi('t5_a0:mill'), bd = world.buildings[b], n = world.states.nation[bd.state];
  world.nations.ownersCash[n] = 400;
  bd.cash = -250;
  let m0 = moneyTotal(world);
  close(firms.cover(ctx, b, 250), 250);                 // enough: the whole loss, as before
  close(bd.cash, 0);
  close(world.nations.ownersCash[n], 150);
  assert.ok(!(bd.moth > 0));
  close(moneyTotal(world), m0, 1e-12);
  bd.cash = -250;
  m0 = moneyTotal(world);
  close(firms.cover(ctx, b, 250), 150);                 // short: what they have, the pool stops at 0
  close(bd.cash, -100);
  close(world.nations.ownersCash[n], 0);
  assert.equal(bd.moth, firms.levelOf(ctx.tables, bd));   // and one level mothballs at once
  assert.equal(reasons.filter((r) => r.act === 'mothball').length, 1);
  assert.notEqual(bd.arrearsWeek, world.week);          // arrears come from the loan service at stage 6.3, not here
  close(moneyTotal(world), m0, 1e-12);                  // no bank money: a plain transfer
  world.nations.banking[n] = 0;                         // No banking: the same rule
  close(firms.cover(ctx, b, 50), 0);
  close(world.nations.ownersCash[n], 0);
});

test('weekly: 26 loss weeks -> one level mothballed (owner answer E: run 0 on it); idle under 40% of built -> scrap', async () => {
  const { world, ctx, reasons, bi } = await setup();
  const b = bi('t5_a0:mill'), bd = world.buildings[b], K = bd.capacity;
  assert.ok(K > 1);
  // firms audit (16 Dec 2026): a loss week is a margin EMA below 0 (Q3 (a)); a test-model level is 10% of built (Q5 (a))
  const L = firms.levelOf(ctx.tables, bd);
  for (let w = 0; w < 26; w++) {
    world.week = w; ctx.date = { ...dateOf(w), monthEnd: false };
    bd.run = bd.mothballed ? 0 : 1; bd.revE = 1; bd.costE = 2;
    firms.weekly(ctx);
    if (w < 25) assert.equal(bd.moth ?? 0, 0);
  }
  assert.equal(bd.mothballed, false);
  assert.equal(bd.moth, L);
  assert.equal(bd.run, (K - L) / K);
  assert.equal(bd.lossWeeks, 0);
  // (other start buildings whose margin EMA is below 0 count too in this firms-only loop: only the mill's are checked)
  const mr = reasons.filter((r) => r.act === 'mothball' && r.target.id === bd.id);
  assert.equal(mr.length, 1);
  assert.equal(mr[0].amount, L);
  bd.run = 0; bd.capacity = 0.39 * bd.built;
  world.week = MONTH_ENDS[6]; ctx.date = dateOf(world.week);
  firms.weekly(ctx);
  assert.equal(bd.closed, true);
  assert.equal(bd.capacity, 0);
  assert.equal(reasons.filter((r) => r.act === 'scrap').length, 1);
});

test('bankruptcy: 3 missed months -> sale to the owners at up to 50% off book, 10% closed for good (capital s.2.4)', async () => {
  const { tables, world, ctx, reasons, bi } = await setup();
  const b = bi('t5_a0:mill'), bd = world.buildings[b], n = world.states.nation[bd.state];
  const debt = 0.8 * bd.book;
  world.credit.loans.push({ id: world.credit.nextId++, bank: n, kind: 'term', bType: HOLDER.BUILDING, bId: b, cur: n,
    principal: debt, arrears: 1, rate: 0.086, weekly: debt / 520, start: -1, missedMonths: 0, foreign: false });
  bd.loanIds.push(1);
  bd.cash = 0;
  const cap0 = bd.capacity, built0 = bd.built, book0 = bd.book, oc0 = world.nations.ownersCash[n];
  for (let k = 0; k < 3; k++) {
    world.week = MONTH_ENDS[k]; ctx.date = dateOf(world.week);
    bd.arrearsWeek = world.week;
    firms.weekly(ctx);
    if (k < 2) assert.equal(bd.missedMonths, k + 1);
  }
  const replacement = cap0 * firms.unitBuildCost(world, tables, 'mill', bd.state);
  const price = firms.firesalePrice({ debt: debt + 1, book: book0, replacement, conf: 60, buyerCash: oc0 });
  assert.ok(price >= 0.5 * book0 - 1e-9);                // at most 50% off book
  close(world.nations.ownersCash[n], oc0 - price);       // the owners' pool paid the price (money.pay)
  close(bd.capacity, 0.9 * cap0);
  close(bd.built, 0.9 * built0);
  assert.deepEqual([bd.missedMonths, bd.arrearsWeek, bd.loanIds.length, bd.ownerType], [0, -1, 0, HOLDER.OWNERS]);
  close(bd.book, price);
  const bk = reasons.find((r) => r.act === 'bankrupt'), sold = reasons.find((r) => r.act === 'sold');
  assert.equal(reasons.filter((r) => r.act === 'missed').length, 3);
  close(bk.amount, Math.max(0, debt + 1 - price));       // written off = debt - proceeds
  close(sold.amount, price);
});
