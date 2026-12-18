// 17 Dec 2026: a stalled building site is never abandoned. With a bank loan owed the bank forecloses on it (cash to the
// bank, site stays live and keeps building on its own loan), holds the finished building for the bank
// (firms.hold) and sells it by the one sale rule (sellHeld) at a month end when investors pay the price. No loan: it waits.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createWorld, makeBuilding } from '../core/state.js';
import { createRng } from '../core/rng.js';
import * as inv from '../core/finance/investment.js';
import * as banks from '../core/finance/banks.js';
import * as firms from '../core/finance/firms.js';
import { HOLDER } from '../core/money.js';

const tbl = (rows) => ({ rows, index: new Map(rows.map((r, i) => [r.id, i])) });
const tm = (name) => JSON.parse(readFileSync(new URL(`../maps/testmodel/${name}.json`, import.meta.url))).rows;
const STUCK = inv.INVEST.STUCK_WEEKS;

function setup({ ownersCash = 0 } = {}) {
  const tables = {
    goods: tbl(tm('goods')), buildings: tbl(tm('buildings')),
    states: tbl([{ id: 's0', nation: 'na', pop: 1000, wageWeek: 5, hhCash: 8000, allowed: [] }]),
    nations: tbl([{ id: 'na', ownersCash, treasury: 0, bankLoans: 1000, banking: 'banking.chartered_banks' }]),
  };
  const world = createWorld(tables);
  world.buildings.push(makeBuilding(tables, { id: 'm0', type: 'mill', state: 0, capacity: 10 }));
  banks.initFinance(world, tables, createRng(1));
  world.nations.ownersCash[0] = ownersCash;
  const ctx = { tables, world, scratch: {}, date: { monthEnd: false, month: 0 }, reasons: [], alerts: [],
    reason(r) { this.reasons.push(r); }, alert(a) { this.alerts.push(a); } };
  return { tables, world, ctx };
}
const loanOf = (world, site) => world.credit.loans.find((l) => l.id === site.loanId);
const owedOf = (l) => l.principal + (l.arrears ?? 0);
/** A site with a loan line of 600, 300 of it drawn and held as site cash; materials never arrive (no work, no delivery). */
function loanedSite(ctx, world) {
  const i = inv.startSite(ctx, { state: 0, type: 'mill', owner: 0, size: 1, cost: 1000, equity: 0, loan: 600, bank: 0 });
  const site = world.sites[i];
  assert.ok(site.loanId >= 0);
  inv.draw(ctx, i, 300);
  assert.ok(site.cash >= 300 - 1e-6);
  return { i, site };
}
const idleWeeks = (ctx, site, n) => { ctx.world.labour.crewFill = Float64Array.of(0); for (let k = 0; k < n; k++) { site.gotWeek.iron = 0; inv.progress(ctx); } };
/** The week's construction points reach the site, paid for on its own loan line as the real clearing does (postSiteServiceBuys -> draw). */
const buyPoints = (ctx, site) => {
  const cp = site.crewWeeks / site.weeks;
  site.cpWk = cp;
  inv.draw(ctx, ctx.world.sites.indexOf(site), cp * 5);
};
const crewFree = (world, site) => { for (const id of Object.keys(site.mat)) { site.got[id] = site.mat[id]; } };

test('a stuck site with a loan owed is foreclosed: cash to the bank, not done, not abandoned, no write-off', () => {
  const { world, ctx } = setup();
  const { i, site } = loanedSite(ctx, world);
  const loan = loanOf(world, site);
  const before = owedOf(loan), cash = site.cash;
  world.labour.crewFill = Float64Array.of(0);   // no construction workers: nothing gets built, idle
  idleWeeks(ctx, site, STUCK + 1);
  assert.equal(site.foreclosed, true);
  assert.equal(site.bank, 0);
  assert.ok(!site.done && !site.abandoned);
  assert.ok(owedOf(loan) < before - cash * 0.9, 'the site cash repaid the loan');
  const rs = ctx.reasons.filter((r) => r.act === 'foreclose');
  assert.equal(rs.length, 1);
  assert.equal(rs[0].kind, 'default'); assert.equal(rs[0].actor.type, 'bank'); assert.equal(rs[0].target.id, i);
  assert.ok(Math.abs(rs[0].amount - before) < 1e-6);
  assert.ok(!ctx.reasons.some((r) => r.act === 'abandon'));
  assert.ok(site.stuck < STUCK, 'stuck restarts: foreclosure happens once');
});

/** Finish a foreclosed site and return the building index. The pool is empty, so the bank holds the building. */
function finishForeclosed(world, ctx, site) {
  idleWeeks(ctx, site, STUCK + 1);
  assert.equal(site.foreclosed, true);
  world.labour.crewFill = Float64Array.of(1);
  const nB = world.buildings.length;
  for (let w = 0; w < 400 && !site.done; w++) { crewFree(world, site); site.gotWeek.iron = 1; buyPoints(ctx, site); inv.progress(ctx); }
  assert.ok(site.done && !site.abandoned, 'finished');
  return site.bOpen;   // one building per type per state (18 Dec 2026): the finished levels join the start mill as a bank-held share
}
const yes = () => ({ ret: 1, need: 0.1 });

test('a foreclosed site keeps building when its materials arrive, the bank funding it; the finished building is held by the bank (not sold, not scrapped)', () => {
  const { world, ctx } = setup({ ownersCash: 0 });
  const { site } = loanedSite(ctx, world);
  const nB = finishForeclosed(world, ctx, site);
  const bd = world.buildings[nB];
  assert.ok(firms.heldShares(bd).length === 1, 'the levels are a bank-held share');
  assert.ok(!bd.closed && bd.capacity > 0, 'kept, not scrapped');
  assert.ok(!ctx.reasons.some((r) => r.act === 'sold' || r.act === 'scrap' || r.act === 'abandon'));
  assert.ok(owedOf(loanOf(world, site)) > 0, 'nothing written off');
});

test('the sale of a held building (one path): pool with the full price and a return above the loan rate buys; the unpaid rest is written off only then', () => {
  const { world, ctx } = setup({ ownersCash: 0 });
  const { site } = loanedSite(ctx, world);
  const loan = loanOf(world, site);
  const nB = finishForeclosed(world, ctx, site);
  const bd = world.buildings[nB];
  const { debt, price } = firms.heldPrice(world, ctx.tables, nB);
  assert.ok(price > 0 && price <= debt);
  firms.setHeldReturn(yes);
  try {
    world.nations.ownersCash[0] = price * 0.99;            // not the full price: no sale
    assert.equal(firms.sellHeld(ctx, nB), false);
    assert.ok(firms.heldShares(bd).length === 1, 'the levels are a bank-held share');
    world.nations.ownersCash[0] = price + 5;
    assert.equal(firms.sellHeld(ctx, nB), true);
  } finally { firms.setHeldReturn(inv.heldReturn); }
  assert.ok(firms.heldShares(bd).length === 0);
  const sold = ctx.reasons.find((r) => r.act === 'sold');
  assert.ok(sold && Math.abs(sold.amount - price) < 1e-9);
  assert.ok(owedOf(loan) < 1e-6, 'the loan is cleared: repaid by the price, the rest written off');
  const wo = sold.because.find((x) => x.factor === 'written_off').value;
  assert.ok(Math.abs(wo - Math.max(0, debt - price)) < 1e-6, 'a loss only when price < debt');
  assert.equal(bd.ownerType, HOLDER.OWNERS);
  assert.ok(!bd.loanIds.includes(loan.id), 'the site loan left the building');
});

test('month end retries the sale of every held building', () => {
  const { world, ctx } = setup({ ownersCash: 0 });
  const { site } = loanedSite(ctx, world);
  const nB = finishForeclosed(world, ctx, site);
  const bd = world.buildings[nB];
  assert.ok(firms.heldShares(bd).length === 1, 'the levels are a bank-held share');
  world.nations.ownersCash[0] = 1e6;
  firms.setHeldReturn(yes);
  try {
    ctx.date = { monthEnd: true, month: 0, weekOfMonth: 3 };
    firms.weekly(ctx);
  } finally { firms.setHeldReturn(inv.heldReturn); }
  assert.ok(firms.heldShares(bd).length === 0, 'sold at the month end');
});

test('a stuck site with no loan owed just waits: never abandoned, never foreclosed', () => {
  const { world, ctx } = setup();
  const i = inv.startSite(ctx, { state: 0, type: 'mill', owner: 0, size: 1, cost: 1000, equity: 0, loan: 0, bank: -1 });
  const site = world.sites[i];
  idleWeeks(ctx, site, STUCK * 2 + 3);
  assert.ok(!site.abandoned && !site.done && !site.foreclosed);
  assert.ok(!ctx.reasons.some((r) => r.act === 'abandon' || r.act === 'foreclose'));
});

test('a stuck method switch keeps waiting: cash to the bank, building stays with its owners, lock not restarted', () => {
  const { world, ctx } = setup();
  const bd = world.buildings[0];
  const i = inv.startRetool(ctx, { b: 0, method: 'x', owner: 0, mats: { iron: 5 }, cost: 1000, equity: 0, loan: 600, bank: 0 });
  const site = world.sites[i];
  inv.draw(ctx, i, 300);
  const loan = loanOf(world, site), before = owedOf(loan);
  const lock = bd.methodWeek;
  world.week += 40;
  idleWeeks(ctx, site, STUCK + 1);
  assert.ok(!site.abandoned && !site.done && !site.foreclosed);
  assert.equal(bd.methodWeek, lock);
  assert.ok(owedOf(loan) < before - 250, 'the cash went to the bank against the loan');
  assert.equal(bd.ownerType ?? HOLDER.OWNERS, HOLDER.OWNERS);
  assert.ok(ctx.reasons.some((r) => r.act === 'foreclose'));
  assert.ok(!ctx.reasons.some((r) => r.act === 'abandon'));
});
