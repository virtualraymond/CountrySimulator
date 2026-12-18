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

test('missed months: 3 in a row default, a paid month resets; scrap only idle and under 40% of built', () => {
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
test('cover (P10 owner Q2, floor Q4 (b)): the owners pay the loss in up to their cash; short -> no mothball, coverShortWk set (17 Dec 2026 closure rule)', async () => {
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
  assert.ok(!(bd.moth > 0));                              // no mothballing: the closure rule replaced answer E
  assert.equal(bd.coverShortWk, world.week);              // labour decide() lays off next week
  assert.equal(reasons.filter((r) => r.act === 'mothball').length, 0);
  assert.notEqual(bd.arrearsWeek, world.week);          // arrears come from the loan service at stage 6.3, not here
  close(moneyTotal(world), m0, 1e-12);                  // no bank money: a plain transfer
  world.nations.banking[n] = 0;                         // No banking: the same rule
  close(firms.cover(ctx, b, 50), 0);
  close(world.nations.ownersCash[n], 0);
});

test('weekly: 26 loss weeks no longer mothball (closure rule); idle under 40% of built -> scrap', async () => {
  const { world, ctx, reasons, bi } = await setup();
  const b = bi('t5_a0:mill'), bd = world.buildings[b], K = bd.capacity;
  assert.ok(K > 1);
  for (let w = 0; w < 26; w++) {
    world.week = w; ctx.date = { ...dateOf(w), monthEnd: false };
    bd.run = 1; bd.revE = 1; bd.costE = 2;
    firms.weekly(ctx);
  }
  assert.equal(bd.mothballed, false);
  assert.ok(!(bd.moth > 0));
  assert.equal(bd.run, 1);
  assert.equal(bd.lossWeeks, 26);
  assert.equal(reasons.filter((r) => r.act === 'mothball' && r.target.id === bd.id).length, 0);
  bd.run = 0; bd.capacity = 0.39 * bd.built;
  world.week = MONTH_ENDS[6]; ctx.date = dateOf(world.week);
  firms.weekly(ctx);
  assert.equal(bd.closed, true);
  assert.equal(bd.capacity, 0);
  assert.equal(reasons.filter((r) => r.act === 'scrap').length, 1);
});

test('bankruptcy: 3 missed months -> the bank holds the building (nothing written off, capacity unchanged, no sale, no scrap)', async () => {
  const { world, ctx, reasons, bi } = await setup();
  const b = bi('t5_a0:mill'), bd = world.buildings[b], n = world.states.nation[bd.state];
  const debt = 0.8 * bd.book;
  world.credit.loans.push({ id: world.credit.nextId++, bank: n, kind: 'term', bType: HOLDER.BUILDING, bId: b, cur: n,
    principal: debt, arrears: 1, rate: 0.086, weekly: debt / 520, start: -1, missedMonths: 0, foreign: false });
  bd.loanIds.push(1);
  bd.cash = 0;
  const cap0 = bd.capacity, built0 = bd.built, oc0 = world.nations.ownersCash[n];
  for (let k = 0; k < 3; k++) {
    world.week = MONTH_ENDS[k]; ctx.date = dateOf(world.week);
    bd.arrearsWeek = world.week;
    firms.weekly(ctx);
    if (k < 2) assert.equal(bd.missedMonths, k + 1);
  }
  assert.equal(bd.bankHeld, true);
  assert.equal(bd.capacity, cap0); assert.equal(bd.built, built0);       // no closure
  assert.ok(!bd.closed);
  close(world.nations.ownersCash[n], oc0);                               // no sale: nobody paid
  assert.equal(bd.ownerType, HOLDER.OWNERS);
  assert.equal(bd.loanIds.length, 1);                                    // the loan stays, nothing written off
  close(debt + 1, world.credit.loans.find((l) => l.id === 1).principal + world.credit.loans.find((l) => l.id === 1).arrears);
  const bk = reasons.filter((r) => r.act === 'bankrupt');
  assert.equal(bk.length, 1);
  assert.equal(bk[0].actor.type, 'bank'); close(bk[0].amount, debt + 1);
  assert.ok(bk[0].because.some((x) => x.factor === 'bank_holds'));
  assert.equal(reasons.filter((r) => r.act === 'missed').length, 3);
  assert.ok(!reasons.some((r) => r.act === 'sold' || r.act === 'scrap'));
});
