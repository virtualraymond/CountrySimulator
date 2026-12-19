// Phase 3 package A: banks and confidence. Light checks (owner's rule): the maths matches money.md / capital.md
// worked numbers, and money and metal are conserved (the finance ledger checks hold around every operation).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../core/state.js';
import { HOLDER, pay } from '../core/money.js';
import { createRng } from '../core/rng.js';
import * as banks from '../core/finance/banks.js';
import { EXPLAIN } from '../worker/explain/money.js';
import { alertInfo } from '../ui/screens/alerts.js';
import { FINANCE_CHECKS } from '../core/finance/checks.js';

const { OP, BANK, PHASE } = banks;
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const tbl = (rows) => ({ rows, index: new Map(rows.map((r, i) => [r.id, i])) });

/** Two nations, one state each; nation A has 2 buildings and a start loan book of 1000. */
function setup({ bankLoans = 1000, banking = 'banking.chartered_banks' } = {}) {
  const tables = {
    goods: tbl([{ id: 'grain', kind: 'good', basePrice: 10, bulk: 1, bulkClass: 'bulk', spoilWeek: 0 }]),
    states: tbl([{ id: 'a0', nation: 'na', hhCash: 8000 }, { id: 'b0', nation: 'nb', hhCash: 5000 }]),
    nations: tbl([{ id: 'na', ownersCash: 1000, treasury: 500, bankLoans, banking }, { id: 'nb', ownersCash: 500 }]),
  };
  const world = createWorld(tables);
  const acct = { wages: 30, inputs: 20 };
  world.buildings.push({ state: 0, cash: 300, capacity: 3, acct: { ...acct } }, { state: 0, cash: 200, capacity: 1, acct: { ...acct } });
  banks.initFinance(world, tables, createRng(1));
  const ctx = { tables, world, date: { monthEnd: false }, reasons: [], alerts: [],
    reason(r) { this.reasons.push(r); }, alert(a) { this.alerts.push(a); } };
  return { tables, world, ctx };
}

/** Runs fn inside one checked "week": flows zeroed, finance checks begin / end, no breaks allowed. */
function checked({ world, tables }, fn) {
  for (const a of Object.values(world.flows)) if (ArrayBuffer.isView(a)) a.fill(0);
  const memos = FINANCE_CHECKS.map((c) => c.begin(world, tables));
  fn();
  const breaks = FINANCE_CHECKS.flatMap((c, i) => c.end(world, tables, memos[i]));
  assert.deepEqual(breaks, []);
}

for (const [owners, treasury, bailout] of [[30, 500, false], [30, 500, true], [30, 10, true], [1000, 500, true]]) {
  test(`bank failure: owners ${owners}, treasury ${treasury}, bailout ${bailout}`, () => {
    const s = setup(), { world: w, ctx } = s, B = w.banks, a = w.nations;
    w.households.cash[0] += a.ownersCash[0] - owners + a.treasury[0] - treasury;
    a.ownersCash[0] = owners; a.treasury[0] = treasury;
    checked(s, () => banks.writeOff(ctx, w.credit.loans[0], B.capital[0] + 50, 'test'));
    const need = (50 + 0.016 * B.deposits[0]) / 1.016;
    const preview = EXPLAIN.crisis({ sim: s }, ['na', bailout ? 'bailout' : 'fail'], 'test');
    checked(s, () => banks.fail(ctx, 0, { bailout }));
    const event = ctx.alerts.at(-1), paid = Math.min(need, owners);
    close(owners - a.ownersCash[0], paid);
    close(event.rescued, bailout ? Math.min(need - paid, treasury) : 0);
    close(w.flows.treasuryOut[0], event.rescued);
    close(treasury - a.treasury[0], preview.value);
    close(event.treasuryLoss, w.flows.treasuryDepositLoss?.[0] ?? 0);
    close(event.households + event.businesses + event.treasuryLoss + paid + event.rescued, need);
    close(B.capital[0], 0.016 * B.deposits[0]);
    assert.ok(a.treasury[0] >= 0);
    if (need > paid + event.rescued) {
      assert.deepEqual(event.professions, [0]);
      assert.ok(event.businesses > 0);
      assert.match(alertInfo(event).text, /Treasury lost/);
      if (!bailout) close(event.treasuryLoss, treasury * (need - paid) / (10000 - paid));
    } else close(event.cut_share, 0);
  });
}

test('bank failure: a severe loss leaves a shortfall, with no second cut during protection', () => {
  const s = setup({ bankLoans: 8000 }), { world: w, ctx } = s;
  const B = w.banks, loan = w.credit.loans[0];
  checked(s, () => banks.writeOff(ctx, loan, loan.principal, 'test'));
  checked(s, () => banks.fail(ctx, 0));
  const event = ctx.alerts.at(-1);
  close(event.recap, 1000);
  close(event.cut_share, 0.30);
  close(event.treasuryLoss, 150);
  close(event.shortfall, 0.016 * B.deposits[0] - B.capital[0]);
  assert.ok(B.capital[0] < 0);
  w.week += 103;
  close(banks.failureQuote(w, 0, true).need, 0);
  checked(s, () => banks.fail(ctx, 0, { bailout: true }));
  close(w.nations.treasury[0], 350);
  close(w.flows.treasuryDepositLoss[0], 0);
  assert.equal(B.failures[0], 1);
});

test('banks: start balance sheet (contract s.6): deposits = cash, capital = max(1.6% D, 8% L), vault = D + K - L', () => {
  const s = setup();
  const B = s.world.banks;
  const D = 8000 + 1000 + 500 + 300 + 200;                      // households, owners (+ trade sector), treasury, buildings
  close(B.deposits[0], D);
  close(B.loans[0], 1000);
  close(B.capital[0], Math.max(0.016 * D, 80));
  close(B.gold[0], D + B.capital[0] - 1000);
  assert.equal(s.world.credit.loans.length, 2);
  close(s.world.credit.loans[0].principal, 750);                 // spread by capacity 3 : 1
  close(s.world.credit.loans[0].rate, 0.05 + 0.02 + 0.04 * 0.4); // continent rate 5%, conf 60
  close(B.capital[1], 0.016 * 5500);
  checked(s, () => {});
});

test('banks: a loan creates deposits, interest and repayment destroy them (money s.4, contract s.4 rule 1)', () => {
  const s = setup();
  const B = s.world.banks, b1 = s.world.buildings[1];
  const D0 = B.deposits[0], L0 = B.loans[0], K0 = B.capital[0];
  let rec;
  checked(s, () => { rec = banks.newLoan(s.ctx, { bank: 0, kind: 'term', bType: HOLDER.BUILDING, bId: 1, principal: 520 }); });
  assert.ok(rec);
  close(B.deposits[0], D0 + 520); close(B.loans[0], L0 + 520); close(b1.cash, 720);
  close(s.world.flows.bankOp[OP.LEND * 2 + 0], 520);
  assert.equal(s.ctx.reasons.at(-1).act, 'loan');
  // one week of service on every loan: interest = rate / 52 x principal, instalment = principal / 520
  const cashBefore = s.world.buildings.map((b) => b.cash);
  checked(s, () => banks.service(s.ctx));
  const r = rec.rate;
  close(b1.cash, cashBefore[1] - (r / 52 * 520 + 1) - (r / 52 * 250 + 250 / 520));
  close(rec.principal, 519);
  close(B.capital[0], K0 + r / 52 * (750 + 250 + 520));
  // a borrower with no cash: instalment moves to arrears, flag set, no money moves
  pay(s.world, HOLDER.BUILDING, 0, HOLDER.OWNERS, 0, s.world.buildings[0].cash); // a plain payment: deposits unchanged
  const loan0 = s.world.credit.loans[0], p0 = loan0.principal;
  checked(s, () => banks.service(s.ctx));
  close(loan0.arrears, p0 / 520);                 // still week 0: 520 weeks left close(loan0.principal + loan0.arrears, p0);
  assert.equal(s.world.buildings[0].arrearsWeek, s.world.week);
});

test('banks: lending room limits loans; No banking lends nothing (money s.4)', () => {
  const s = setup();
  const B = s.world.banks;
  const room = banks.roomOf(s.world, 0);
  const want = banks.lendingRoom({ reserves: banks.reservesValue(s.world, 0), deposits: B.deposits[0], capital: B.capital[0],
    loans: B.loans[0], reserveRatio: 0.25, capitalRatio: 0.08, conf: 60 });
  close(room, want);
  assert.equal(banks.newLoan(s.ctx, { bank: 0, kind: 'term', bType: HOLDER.BUILDING, bId: 0, principal: room + 1 }), null);
  const none = setup({ banking: 'banking.no_banking', bankLoans: 0 });
  assert.equal(banks.roomOf(none.world, 0), 0);
  assert.equal(banks.newLoan(none.ctx, { bank: 0, kind: 'term', bType: HOLDER.BUILDING, bId: 0, principal: 1 }), null);
});

test('banks: month end dividend, confidence target and slow-up / fast-down step (money s.4, s.8)', () => {
  const s = setup();
  const B = s.world.banks;
  B.gold[1] += 100; B.capital[1] += 100;    // owners' extra capital in the vault (balance sheet still holds)
  const due = banks.dividendDue(B.capital[1], 0, B.deposits[1]);   // no loans: 10% x (capital - 10% x 0.2 x deposits)
  close(due, 0.1 * (0.016 * 5500 + 100 - 0.1 * 0.2 * 5500));
  // nation A: profits 3 months above trend -> surprise 0.2 -> target 80 -> conf 60 + 5% x 20 = 61
  B.profitRing.fill(10, 0, 33); B.profitRing.fill(12, 33, 36);
  s.ctx.date.monthEnd = true;
  const owners1 = s.world.nations.ownersCash[1];
  checked(s, () => banks.weekly(s.ctx));
  close(s.world.nations.ownersCash[1], owners1 + due);
  close(B.confTarget[0], 80);
  close(B.conf[0], 61);
  close(B.conf[1], 60);
});

test('banks: write-off past 1/3 of normal capital -> Panic, conf <= 10; capital < 0 -> one cut, recap, freeze (money s.9)', () => {
  const s = setup({ bankLoans: 3000 });
  const B = s.world.banks, n = 0;
  s.ctx.date.monthEnd = true;
  // loss of 100 against normal capital max(K, 8% x 3000 = 240): 100 > 80 -> Panic
  checked(s, () => {
    banks.writeOff(s.ctx, s.world.credit.loans[0], 100, 'test');
    banks.weekly(s.ctx);
  });
  assert.equal(B.panic[n], 1);
  assert.ok(B.conf[n] <= 10);
  assert.ok(s.ctx.alerts.some((a) => a.kind === 'panic'));
  close(B.loss12[n], 100);
  s.world.week = 10;
  const K = B.capital[n];
  checked(s, () => banks.writeOff(s.ctx, s.world.credit.loans[0], K + 50, 'test'));
  const D = B.deposits[n], { ownersCash, treasury } = s.world.nations;
  const owner0 = ownersCash[n], t0 = treasury[n], need = (50 + 0.016 * D) / 1.016;
  checked(s, () => banks.fail(s.ctx, n));
  close(owner0 - ownersCash[n], need);
  close(treasury[n], t0);
  close(B.deposits[n], D - need);
  close(B.capital[n], 0.016 * B.deposits[n]);
  close(s.ctx.alerts.at(-1).cut_share, 0);
  assert.equal(B.failures[n], 1);
  assert.equal(B.panic[n], 0);
  assert.equal(B.freezeUntil[n], 10 + 26); assert.equal(B.noFailUntil[n], 10 + 104);
  assert.ok(B.conf[n] >= BANK.CONF_AFTER_FAIL);  // at least 10 (month end then floors it at 20: panic over)
  assert.equal(banks.roomOf(s.world, n), 0);      // frozen: no new loans
  // no second failure within 24 months
  s.world.week = 50;
  checked(s, () => banks.writeOff(s.ctx, s.world.credit.loans[0], B.capital[n] + 10, 'test'));
  checked(s, () => banks.weekly(s.ctx));
  assert.equal(B.failures[n], 1);
  assert.ok(B.capital[n] < 0);
});

test('banks: a run moves coin vault -> hoard, money unchanged; it comes back as trust returns (money s.5)', () => {
  const s = setup();
  const B = s.world.banks;
  B.conf[0] = 0;
  const D = B.deposits[0], G = B.gold[0];
  checked(s, () => banks.weekly(s.ctx));
  const out = BANK.HOARD_OUT * 0.3 * D * 12 / 52;            // 30% of the gap a month, spread over the weeks
  close(B.hoard[0], out); close(B.deposits[0], D - out); close(B.gold[0], G - out); close(B.hoardGold[0], out);
  assert.ok(s.ctx.reasons.some((r) => r.act === 'run'));
  B.conf[0] = 80;
  checked(s, () => banks.weekly(s.ctx));
  close(B.hoard[0], out * (1 - BANK.HOARD_BACK * 12 / 52));
  assert.ok(s.ctx.reasons.some((r) => r.act === 'return'));
});

test('banks: phase entry tests and continent-wide crisis at 40% of deposits in Panic (money s.9)', () => {
  assert.equal(banks.phaseOf({ prev: PHASE.EXPANSION, conf: 60, confRising: true, lendGrowth: 0.2, panic: false }), PHASE.OVERHEATING);
  const s = setup({ bankLoans: 3000 });
  s.ctx.date.monthEnd = true;
  checked(s, () => { banks.writeOff(s.ctx, s.world.credit.loans[0], 100, 'test'); banks.weekly(s.ctx); });
  assert.equal(s.world.banks.phase[0], PHASE.PANIC);
  // nation A holds well over 40% of the continent's deposits
  assert.equal(s.world.continent.crisis.count, 1);
  assert.ok(s.ctx.alerts.some((a) => a.kind === 'continent-crisis'));
});
