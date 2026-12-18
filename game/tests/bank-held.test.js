// 17 Dec 2026: a bankrupt building is not fire-sold or scrapped. The bank holds it and keeps it running, its profit goes to the
// loan, and the bank sells it when a buyer pays a fair price; a loss is booked only at that sale. The treasury buys on the
// player's order only (buy_held).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createWorld, makeBuilding } from '../core/state.js';
import { createRng } from '../core/rng.js';
import * as banks from '../core/finance/banks.js';
import * as firms from '../core/finance/firms.js';
import * as inv from '../core/finance/investment.js';
import * as production from '../core/production.js';
import { COMMANDS, initFiscal } from '../core/fiscal/index.js';
import { COMMANDS as ALL } from '../core/commands/index.js';
import { HOLDER } from '../core/money.js';

const tbl = (rows) => ({ rows, index: new Map(rows.map((r, i) => [r.id, i])) });
const tm = (name) => JSON.parse(readFileSync(new URL(`../maps/testmodel/${name}.json`, import.meta.url))).rows;
const owedOf = (l) => l.principal + (l.arrears ?? 0);
const debtOf = (s) => firms.debtOf(s.world, s.world.buildings[s.b]);   // all the building's loans (the start book has one of its own)

function setup({ debt = 500, ownersCash = 1e6, treasury = 1e6 } = {}) {
  const tables = {
    goods: tbl(tm('goods')), buildings: tbl(tm('buildings')),
    states: tbl([{ id: 's0', nation: 'na', pop: 1000, wageWeek: 5, hhCash: 8000, allowed: [] }]),
    nations: tbl([{ id: 'na', ownersCash: 1e6, treasury: 0, bankLoans: 1000, banking: 'banking.chartered_banks' }]),
  };
  const world = createWorld(tables);
  world.buildings.push(makeBuilding(tables, { id: 'm0', type: 'mill', state: 0, capacity: 10 }));
  banks.initFinance(world, tables, createRng(1));
  const ctx = { tables, world, scratch: {}, date: { monthEnd: false, month: 0, weekOfMonth: 0 }, reasons: [], alerts: [],
    reason(r) { this.reasons.push(r); }, alert(a) { this.alerts.push(a); } };
  const b = 0, bd = world.buildings[b];
  const loan = banks.newLoan(ctx, { bank: 0, kind: 'term', bType: HOLDER.BUILDING, bId: b, principal: debt });
  assert.ok(loan, 'loan made');
  bd.cash = 0;
  world.nations.ownersCash[0] = ownersCash;     // set after the loan is made (a lender needs deposits)
  world.nations.treasury[0] = treasury;
  return { tables, world, ctx, b, bd, loan };
}
const held = (s) => { firms.hold(s.ctx, s.b, 0); return s; };
const yes = () => ({ ret: 1, need: 0.1 });
const no = () => ({ ret: 0.05, need: 0.1 });
function withReturn(fn, run) { firms.setHeldReturn(fn); try { return run(); } finally { firms.setHeldReturn(inv.heldReturn); } }

test('held: profit goes to the loan (above the reserve); owners get no dividend', () => {
  const s = held(setup({ debt: 500 }));
  const { world, ctx, b, bd } = s;
  const oc = world.nations.ownersCash[0];
  const owed0 = debtOf(s);
  bd.cash = 310;
  const div = firms.heldSettle(ctx, b, 300, 50);
  assert.equal(div, 0);
  assert.ok(Math.abs(owed0 - debtOf(s) - 250) < 1e-9, 'cash above the reserve repaid the loan');
  assert.equal(world.nations.ownersCash[0], oc);
  assert.equal(bd.ownerType ?? HOLDER.OWNERS, HOLDER.OWNERS);
});

test('held: production.settle routes a held building to the bank (no cover, no dividend), a loss is lent on the same loan', () => {
  const s = held(setup({ debt: 500 }));
  const { world, ctx, bd } = s;
  const oc = world.nations.ownersCash[0];
  // a profitable week: revenue 400 against costs 100
  bd.cash = 1e5; Object.assign(bd.acct, { revenue: 400, wages: 60, inputs: 30, upkeep: 10 });
  const owed0 = debtOf(s);
  production.settle(ctx);
  assert.equal(world.nations.ownersCash[0], oc, 'no dividend');
  assert.ok(debtOf(s) < owed0 - 100, 'profit repaid the loan');
  assert.equal(bd.acct.dividend, 0);
  // a losing week: cash below the loan service -> the bank lends the gap, the owners pay nothing in
  bd.cash = -40; Object.assign(bd.acct, { revenue: 0, wages: 40, inputs: 0, upkeep: 0 });
  const owed1 = debtOf(s);
  production.settle(ctx);
  assert.equal(world.nations.ownersCash[0], oc, 'owners put nothing in');
  assert.ok(bd.cash >= -1e-9, 'the hole is met');
  assert.ok(debtOf(s) > owed1, 'the debt grew: the bank lent on the same loan');
  assert.ok(!ctx.reasons.some((r) => r.act === 'cover'));
});

test('held: it cannot default again (no missed months, no second bankrupt record)', () => {
  const { world, ctx, bd, loan } = held(setup({ debt: 500 }));
  loan.arrears = 20; loan.principal -= 20;
  for (let k = 0; k < 6; k++) {
    world.week = 4 * (k + 1) - 1;
    bd.arrearsWeek = world.week;
    ctx.date = { monthEnd: true, month: k % 12, weekOfMonth: 3 };
    firms.setHeldReturn(no);
    try { firms.weekly(ctx); } finally { firms.setHeldReturn(inv.heldReturn); }
  }
  assert.equal(bd.bankHeld, true);
  assert.equal(bd.missedMonths, 0);
  assert.ok(!ctx.reasons.some((r) => r.act === 'bankrupt' || r.act === 'missed'));
});

test('sale: investors buy only with the full price in cash AND a return above the loan rate', () => {
  const s = held(setup({ debt: 500, ownersCash: 1e6 }));
  const { world, ctx, b, bd } = s;
  const { price } = firms.heldPrice(world, ctx.tables, b);
  assert.ok(price > 0);
  withReturn(no, () => assert.equal(firms.sellHeld(ctx, b), false));        // cash yes, return no
  assert.equal(bd.bankHeld, true);
  world.nations.ownersCash[0] = price - 1;
  withReturn(yes, () => assert.equal(firms.sellHeld(ctx, b), false));       // return yes, cash short
  assert.equal(bd.bankHeld, true);
  world.nations.ownersCash[0] = price;
  withReturn(yes, () => assert.equal(firms.sellHeld(ctx, b), true));
  assert.ok(!bd.bankHeld);
  assert.equal(world.nations.ownersCash[0], 0, 'the pool paid the price');
  assert.deepEqual(bd.loanIds, []);
  assert.equal(bd.ownerType, HOLDER.OWNERS);
  assert.ok(ctx.reasons.some((r) => r.act === 'sold'));
});

test('sale: the real return test (margin at today\'s prices over the price vs the loan rate) is wired', () => {
  const { world, ctx, b } = held(setup({ debt: 500 }));
  const { price } = firms.heldPrice(world, ctx.tables, b);
  const r = inv.heldReturn(ctx, b, price);
  assert.ok(Number.isFinite(r.ret) && r.need > 0, 'a return and the loan-rate hurdle');
  const lr = banks.loanRate(banks.bankRateOf(world, 0), world.banks.conf[0]);
  assert.ok(r.need >= lr - 1e-12, 'the hurdle is the loan rate (plus any law add)');
});

test('loss is booked only at the sale, and only when price < debt', () => {
  // debt far above the replacement cost: the price is the replacement, the rest is written off at the sale
  const a = held(setup({ debt: 500, ownersCash: 1e9 }));
  a.loan.principal = 5e6;                                   // a book far above the replacement cost (set directly: the lender's room is small)
  const cap0 = a.world.banks.capital[0], owed0 = debtOf(a);
  for (let k = 0; k < 3; k++) { a.ctx.date = { monthEnd: true, month: k, weekOfMonth: 3 }; withReturn(no, () => firms.weekly(a.ctx)); }
  assert.equal(a.world.banks.capital[0], cap0, 'nothing written off while held');
  assert.ok(debtOf(a) >= owed0 - 1e-6);
  const { debt, price, replacement } = firms.heldPrice(a.world, a.ctx.tables, a.b);
  assert.ok(price === replacement && price < debt);
  withReturn(yes, () => assert.equal(firms.sellHeld(a.ctx, a.b), true));
  assert.ok(a.world.banks.capital[0] < cap0 - 1, 'the loss lands on the bank at the sale');
  const sold = a.ctx.reasons.find((r) => r.act === 'sold');
  assert.ok(Math.abs(sold.because.find((x) => x.factor === 'written_off').value - (debt - price)) < 1e-6);
  assert.ok(debtOf(a) < 1e-6 && owedOf(a.loan) < 1e-6);
  // debt below the replacement cost: the price is the debt, nothing is lost
  const c = held(setup({ debt: 500, ownersCash: 1e9 }));
  const capC = c.world.banks.capital[0];
  withReturn(yes, () => assert.equal(firms.sellHeld(c.ctx, c.b), true));
  assert.ok(c.world.banks.capital[0] >= capC - 1e-9, 'no write-off');
  const soldC = c.ctx.reasons.find((r) => r.act === 'sold');
  assert.equal(soldC.because.find((x) => x.factor === 'written_off').value, 0);
});

test('a bank failure or recapitalisation leaves the building bank-held', () => {
  const { world, ctx, b, bd } = held(setup({ debt: 500 }));
  banks.bankOp(ctx, 0, banks.OP.RECAP, HOLDER.OWNERS, 0, 0);
  assert.equal(bd.bankHeld, true);
  try { banks.fail(ctx, 0); } catch { /* the failure needs the whole banking tables */ }
  assert.equal(bd.bankHeld, true);
  assert.ok(b >= 0 && world.buildings[b] === bd);
});

test('buy_held: the treasury buys at the same price; refused without the cash; AI nations get no automatic buyer', () => {
  const s = held(setup({ debt: 500, ownersCash: 0, treasury: 0 }));
  const { world, ctx, b, bd } = s;
  initFiscal(world, ctx.tables);   // the treasury commands need the fiscal book
  const { price } = firms.heldPrice(world, ctx.tables, b);
  const cmd = { kind: 'buy_held', nation: 'na', args: { building: 'm0' } };
  // no cash: refused, still held
  COMMANDS.buy_held(ctx, cmd);
  assert.ok(ctx.alerts.some((a) => a.command === "buy_held" && a.code === "no_funds"), JSON.stringify(ctx.alerts));
  assert.equal(bd.bankHeld, true);
  // month end with an empty pool: the treasury never buys on its own
  ctx.date = { monthEnd: true, month: 0, weekOfMonth: 3 };
  withReturn(yes, () => firms.weekly(ctx));
  assert.equal(bd.bankHeld, true);
  // with the cash: bought
  world.nations.treasury[0] = price + 10;
  ctx.alerts.length = 0;
  ALL.buy_held(ctx, cmd);
  assert.equal(ctx.alerts.length, 0, JSON.stringify(ctx.alerts));
  assert.ok(!bd.bankHeld);
  assert.equal(bd.ownerType, HOLDER.TREASURY);
  assert.ok(Math.abs(world.nations.treasury[0] - 10) < 1e-6, 'the treasury paid the price');
  assert.deepEqual(bd.loanIds, []);
  // not held (any more): refused
  ctx.alerts.length = 0;
  COMMANDS.buy_held(ctx, cmd);
  assert.ok(ctx.alerts.some((a) => a.code === 'not_for_sale'));
});

test('a held building cannot be retooled by its owners (set_method refused, bank_holds)', () => {
  const { ctx } = held(setup({ debt: 500 }));
  ALL.set_method(ctx, { kind: 'set_method', nation: 'na', args: { building: 'm0', method: 'x' } });
  assert.ok(ctx.alerts.some((a) => a.code === 'bank_holds'));
});
