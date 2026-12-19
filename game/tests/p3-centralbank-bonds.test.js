// Phase 3 package D: central bank (bank rate, lender of last resort, lending limit) and government
// bonds (issue, buyers, coupons, redemption, premium, tax crisis, default). Worked numbers from money.md s.10, s.12
// and capital.md s.3.4, s.6.4. Bank-holder paths go through banks.bankOp (package A); these tests use owners' pools
// and No banking where a bank op would be needed, so they hold before and after package A lands.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as cb from '../core/finance/centralbank.js';
import * as bonds from '../core/finance/bonds.js';
import { BANKING } from '../core/finance/banks.js';
import { dateOf } from '../core/state.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);
const TECHS = ['T-29', 'T-34', 'T-38', 'T-39', 'T-43', 'T-44'];

function setup({ banking = [BANKING.CENTRAL, BANKING.CHARTERED], techs = [[], []] } = {}) {
  const nN = 2;
  const tables = {
    nations: { rows: [{ id: 'aa' }, { id: 'bb' }], index: new Map([['aa', 0], ['bb', 1]]) },
    techs: { rows: TECHS.map((id) => ({ id })), index: new Map(TECHS.map((id, i) => [id, i])) },
  };
  const tech = new Uint8Array(nN * TECHS.length);
  techs.forEach((list, n) => list.forEach((id) => { tech[n * TECHS.length + TECHS.indexOf(id)] = 1; }));
  const f = (v) => new Float64Array(nN).fill(v);
  const world = {
    week: 0, startYear: 1836, dims: { nNations: nN, nStates: 2, nGoods: 1 }, alerts: [],
    states: { nation: [0, 1] }, buildings: [],
    households: { cash: f(0) },
    nations: { treasury: f(0), ownersCash: f(0), par: f(1), banking: Int8Array.from(banking),
      standard: Int8Array.from([2, 2]), tech },
    banks: { gold: f(1000), silver: f(0), deposits: f(1000), loans: f(100), capital: f(100), cbDebt: f(0),
      conf: f(60), panic: new Uint8Array(nN), foreign: f(0), foreignBonds: f(0), bondsHeld: f(0),
      room: f(0), freezeUntil: new Int32Array(nN), lossRing: new Float64Array(nN * 12) },
    flows: { bankOp: new Float64Array(14 * nN) },
    credit: { foreignLimit: f(0.2), controls: new Uint8Array(nN), nextId: 1 },
    continent: { rate: 0.05, bullion: { silverPrice: 1 / 15.5 } },
  };
  const reasons = [];
  const ctx = { world, tables, date: dateOf(0), reason: (r) => reasons.push(r), alert: (a) => world.alerts.push(a) };
  return { world, tables, ctx, reasons };
}
const at = (ctx, week) => { ctx.world.week = week; ctx.date = dateOf(week); };
const balance = (w, n) => w.banks.gold[n] / w.nations.par[n] + w.banks.loans[n] - w.banks.deposits[n] - w.banks.cbDebt[n];
const cashTotal = (w) => [...w.nations.treasury, ...w.nations.ownersCash].reduce((a, b) => a + b, 0);

test('central bank: init takes 20% of the vault, bank balance kept, continent rate = mean of rates in force (money s.4, s.10)', () => {
  const { world, tables } = setup();
  const before = [balance(world, 0), balance(world, 1)];
  cb.init(world, tables);
  close(world.central.gold[0], 200); close(world.banks.gold[0], 800); close(world.banks.cbDebt[0], -200);
  close(world.central.gold[1], 0); close(world.banks.gold[1], 1000);
  close(balance(world, 0), before[0]); close(balance(world, 1), before[1]);
  assert.deepEqual([...world.central.on], [1, 0]);
  close(world.continent.rate, cb.CB.RATE_START);
});

test('central bank: rate moves at most 0.5 point every 4 weeks toward the target, clamped 2-10% (money s.10)', () => {
  const { world, tables, ctx, reasons } = setup();
  cb.init(world, tables);
  cb.COMMANDS.setBankRate(ctx, { kind: 'setBankRate', nation: 'aa', args: { rate: 0.05 } });   // start 2%: four steps of 0.5 point in 16 weeks
  cb.COMMANDS.setBankRate(ctx, { kind: 'setBankRate', nation: 'aa', args: { rate: 0.12 } }); // out of range
  assert.equal(world.alerts.at(-1).code, 'bad_rate');
  const seen = [];
  for (let w = 0; w < 16; w++) { at(ctx, w); cb.weekly(ctx); seen.push(world.central.rate[0]); }
  close(seen[0], 0.025); close(seen[3], 0.025); close(seen[4], 0.03); close(seen[8], 0.035); close(seen[15], 0.04);
  assert.equal(reasons.filter((r) => r.act === 'rate').length, 4);
  close(world.continent.rate, 0.04);
  cb.COMMANDS.setBankRate(ctx, { kind: 'setBankRate', nation: 'bb', args: { rate: 0.03 } });
  assert.equal(world.alerts.at(-1).code, 'no_central_bank');
});

test('central bank: capital ratio by Banking law; T-44 lending-limit factor', () => {
  const { world, tables } = setup({ techs: [['T-29'], []] });
  cb.init(world, tables);
  close(cb.capitalRatio(world, tables, 0), 0.08);
  close(cb.capitalRatio(world, tables, 1), 0.08);
  world.nations.banking[1] = BANKING.FREE;
  close(cb.capitalRatio(world, tables, 1), 0.05);
  world.nations.banking[1] = BANKING.NONE;
  assert.equal(cb.capitalRatio(world, tables, 1), null);
  world.central.limitFactor[0] = 1.5;
  close(cb.capitalRatio(world, tables, 0), 0.08);            // no T-44: the factor does not apply
  world.nations.tech[0 * TECHS.length + TECHS.indexOf('T-44')] = 1;
  close(cb.capitalRatio(world, tables, 0), 0.12);
  assert.equal(cb.ownersShare, undefined, 'no owners share');
});

test('central bank: AI desk at month end in a slump: factor -0.03; player value held (money s.10)', () => {
  const { world, tables, ctx, reasons } = setup({ techs: [['T-44'], []] });
  cb.init(world, tables);
  world.banks.conf[0] = 25;                                    // cold: confidence under 30
  const me = 3;                                                // week 3 is January's last week
  assert.ok(dateOf(me).monthEnd);
  at(ctx, me); cb.weekly(ctx);
  close(world.central.limitFactor[0], 0.97);
  assert.ok(reasons.some((r) => r.act === 'limit') && !reasons.some((r) => r.act === 'owners_share'));
  assert.equal(world.central.ownersShare, undefined, 'the owners share is gone');
  assert.equal(cb.COMMANDS.setOwnersShare, undefined, 'its command is unknown');
  cb.COMMANDS.setLendingLimit(ctx, { kind: 'setLendingLimit', nation: 'aa', args: { factor: 1.2 } });
  at(ctx, 7); cb.weekly(ctx);
  assert.ok(dateOf(7).monthEnd);
  close(world.central.limitFactor[0], 1.2);
});

test('central bank: lender of last resort to solvent banks up to 1.2 x the reserve requirement, repaid 5% a month (money s.10)', () => {
  const { world, tables, ctx } = setup({ techs: [['T-38'], []] });
  cb.init(world, tables);                                      // vault 800, reserve 200
  world.banks.gold[0] = 100; world.banks.cbDebt[0] = 0; world.central.gold[0] = 300;
  world.banks.panic[0] = 1; world.banks.conf[0] = 20;
  const b0 = balance(world, 0);
  world.banks.capital[0] = -1;                                 // insolvent: nothing
  at(ctx, 1); cb.weekly(ctx);
  close(world.central.lent[0], 0);
  world.banks.capital[0] = 50;                                 // need = 1.2 x 0.25 x 1000 - 100 = 200
  cb.weekly(ctx);
  close(world.central.lent[0], 200); close(world.banks.gold[0], 300); close(world.central.gold[0], 100);
  close(world.banks.cbDebt[0], 200); close(balance(world, 0), b0);
  close(world.banks.gold[0] + world.central.gold[0], 400);    // metal only moves
  world.banks.panic[0] = 0; world.banks.conf[0] = 50;
  at(ctx, 3); cb.weekly(ctx);                                  // month end, conf > 40: 5% back
  close(world.central.lent[0], 190); close(world.banks.gold[0], 290); close(world.banks.cbDebt[0], 190);
});

function bondWorld() {
  // nation aa: No banking (no bank buyers whatever package A's room says), gold standard; bb has no T-39.
  const s = setup({ banking: [BANKING.NONE, BANKING.CHARTERED] });
  bonds.init(s.world, s.tables);
  return s;
}

test('debt service triggers once per crisis and can relapse within a year', () => {
  const { world, ctx } = bondWorld(), nat = world.nations;
  world.buildings.push({ state: 0, cash: 0, acct: { revenue: 10, inputs: 0 } });
  nat.treasury[0] = -100;
  nat.ownersCash[0] = 2000;
  at(ctx, 1); bonds.weekly(ctx);
  assert.equal(nat.debt[0], 100);
  nat.treasury[0] = 100;
  nat.tariffWeek = new Float64Array(2);
  function check(week, revenue) {
    at(ctx, week);
    assert.equal(ctx.date.monthEnd, true);
    nat.tariffWeek[0] = nat.revAvg[0] = revenue;
    bonds.weekly(ctx);
    return world.credit.defaults.length;
  }
  assert.equal(check(3, 0.1), 1);
  assert.equal(check(7, 0.1), 1);
  assert.equal(check(12, 5), 1);
  assert.equal(check(16, 0.1), 2);
});

test('bonds: a deficit is sold to the owners pool (15% of its cash) at bank rate + premium; money conserved (money s.12)', () => {
  const { world, ctx, reasons } = bondWorld();
  // owner answer K (a), 16 Dec 2026: the credit limit is hard (0.5 x output); value added 10 a week gives it room (260)
  world.buildings.push({ state: 0, cash: 0, acct: { revenue: 10, inputs: 0 } });
  world.nations.treasury[0] = -100; world.nations.ownersCash[0] = 2000;
  const total = cashTotal(world);
  at(ctx, 1); bonds.weekly(ctx);
  close(world.nations.treasury[0], 0); close(world.nations.ownersCash[0], 1900); close(world.nations.debt[0], 100);
  const b = world.credit.bonds[0];
  assert.equal(b.holderType, 'owners'); assert.equal(b.term, 520);
  close(b.rate, 0.05);                                         // continent 5% + 0.5% base - 0.5% gold standard
  close(cashTotal(world), total);
  assert.equal(reasons.at(-1).act, 'issue');
  at(ctx, 2); bonds.weekly(ctx);                               // coupon 0.05/52 x 100 to the owners, refinanced
  close(world.nations.ownersCash[0], 1900 + 0.05 / 52 * 100 - 0.05 / 52 * 100);
  close(world.nations.debt[0], 100 + 0.05 / 52 * 100);
  close(cashTotal(world), total);
  world.nations.ownersCash[0] = 0;
  const t2 = cashTotal(world);
  at(ctx, 1 + 520); bonds.weekly(ctx);                         // redeemed at term: 100 back to the owners, who
  const coupons = 0.05 / 52 * (100 + 0.05 / 52 * 100);         // buy 15% of it; the rest of the deficit is unsold
  const back = 100 + coupons;
  close(world.nations.ownersCash[0], back * 0.85, 1e-9);
  close(world.nations.treasury[0], -back * 0.85, 1e-9);
  close(cashTotal(world), t2);
  // re-expected for the owner answer to fiscal N3 (16 Dec 2026): the debt (0) is under the limit, so the week unsold for
  // want of a buyer is carried to the next issue; only an unsold week AT the limit starts a default spell (was: spell 1)
  assert.equal(world.nations.spell[0], 0);
});

test('bonds: premium from state, tax-crisis alert past 0.8 x output, reschedule cuts 20% and adds 3% (money s.12, capital s.6.4)', () => {
  // Re-expected for owner answer K (a), 16 Dec 2026 (hard credit limit): a debt of 600 on an output of 520 can only
  // come from a bond sold before the limit is known (the start); the first deficit week over the limit (week 1's
  // coupon) then starts a default spell with ONE reschedule, and no second default follows inside the spell.
  const { world, ctx, reasons } = bondWorld();
  world.buildings.push({ state: 0, cash: 0, acct: { revenue: 10, inputs: 0 } }); // value added 10 a week -> 520 a year
  world.nations.treasury[0] = -600; world.nations.ownersCash[0] = 1e6;
  at(ctx, 0); bonds.issue(ctx, 0, { face: 600 });             // the deficit, sold (treasury back to 0)
  close(world.nations.debt[0], 600);
  for (let w = 0; w <= 3; w++) { at(ctx, w); bonds.weekly(ctx); }
  close(world.nations.outputYear[0], 520);
  assert.equal(world.nations.spell[0], 1);
  const d = reasons.find((r) => r.act === 'reschedule');
  assert.ok(d);
  assert.equal(world.credit.defaults.length, 1);
  const debt = world.nations.debt[0];
  close(debt, 480);
  // debt / output ~0.92: base 0.5% - 0.5% gold + 3% past default + step 1% x (0.92 - 0.5) / 0.1
  close(world.nations.premium[0], 0.03 + 0.01 * (debt / 520 - 0.5) / 0.1);
  const alert = world.alerts.find((a) => a.kind === 'tax-crisis');
  assert.ok(alert && alert.nation === 'aa');
  // weeks whose service cannot be paid inside the spell: no second default (one per spell)
  world.nations.ownersCash[0] = 0;
  for (let w = 4; w <= 7; w++) { at(ctx, w); bonds.weekly(ctx); }
  assert.equal(world.credit.defaults.length, 1);
  assert.equal(bonds.defaults30(world, 0), 1);
  const owed = world.credit.bonds.reduce((a, b) => a + b.face, 0);
  close(world.nations.debt[0], owed, 1e-6);
  const p = bonds.premiumOf(world, 0);
  close(p.parts.past_default, 0.03);
  assert.ok(world.alerts.filter((a) => a.kind === 'tax-crisis').length === 1);   // on change only
});

test('bonds: full default bans foreign buyers for 15 years; partial cuts 50% (money s.12)', () => {
  const { world, ctx } = bondWorld();
  world.buildings.push({ state: 0, cash: 0, acct: { revenue: 10, inputs: 0 } }); // credit limit 260 (owner answer K (a))
  world.nations.treasury[0] = -100; world.nations.ownersCash[0] = 1e4;
  at(ctx, 1); bonds.weekly(ctx);
  const lost = bonds.defaultOn(ctx, 0, 'partial');
  close(lost, 50); close(world.nations.debt[0], 50);
  bonds.defaultOn(ctx, 0, 'full');
  close(world.nations.debt[0], 0); assert.equal(world.credit.bonds.length, 0);
  assert.equal(world.nations.bondBanUntil[0], 1 + 15 * 52);
  assert.equal(bonds.defaults30(world, 0), 2);
});
