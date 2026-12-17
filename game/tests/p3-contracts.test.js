// Phase 3 contract: the pure helpers fixed by core/finance/CONTRACTS.md match money.md / capital.md / overseas.md
// and the test model's form; the finance and investment stages are wired and stay no-ops until initFinance runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as banks from '../core/finance/banks.js';
import * as inv from '../core/finance/investment.js';
import * as firms from '../core/finance/firms.js';
import * as cb from '../core/finance/centralbank.js';
import * as cur from '../core/finance/currency.js';
import * as bonds from '../core/finance/bonds.js';
import { STAGES } from '../core/tick.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

test('banks: loan rate, normal capital, lending room (money s.4)', () => {
  close(banks.loanRate(0.05, 60), 0.086);
  close(banks.loanRate(0.05, 60, true), 0.091);
  close(banks.normalCapital(10, 1000), 80);
  const sheet = { reserves: 300, deposits: 1000, capital: 100, loans: 900, reserveRatio: 0.25, capitalRatio: 0.08 };
  close(banks.lendingRoom({ ...sheet, conf: 100 }), 200);
  close(banks.lendingRoom({ ...sheet, conf: 0 }), 100);
  assert.equal(banks.lendingRoom({ ...sheet, reserveRatio: null, capitalRatio: null, conf: 100 }), 0);
  assert.deepEqual(banks.OWNERS_SHARE, [1, 0.2, 0.35, 0.3]);
  assert.equal(banks.OP_MONEY.length, banks.OP_IDS.length);
});

test('banks: confidence target, slow up / fast down, floor 20, panic yardstick (money s.8-9)', () => {
  const ring = [...Array(33).fill(10), 12, 12, 12];
  close(banks.profitSurprise(ring), 0.2);
  close(banks.confidenceTarget(0.2, 0, 100), 80);
  close(banks.confidenceTarget(0.2, 10, 100), 50);
  close(banks.stepConfidence(50, 80, false), 51.5);
  close(banks.stepConfidence(50, 20, false), 45.5);
  close(banks.stepConfidence(22, 0, false), 20);
  close(banks.stepConfidence(22, 0, true), 18.7);
  assert.equal(banks.panicStep(false, 34, 100), 'enter');
  assert.equal(banks.panicStep(true, 17, 100), null);
  assert.equal(banks.panicStep(true, 16, 100), 'leave');
});

test('banks: one failure cut to 1.6% of deposits, capped at 30%, owners recapitalise the rest (R4 rules 5, 7)', () => {
  let r = banks.failureCut(-50, 1000);
  close(r.share, 0.066); close(r.cut, 66); close(r.recap, 0);
  r = banks.failureCut(-400, 1000);
  close(r.share, 0.30); close(r.cut, 300); close(r.recap, 0.016 * 700 + 100);
  close(banks.dividendDue(200, 1000, 2000), 10);
  close(banks.hoardTarget(0), 0.3); close(banks.hoardTarget(45), 0);
  close(banks.contagionHit(10, 100), 15); close(banks.contagionHit(10, 100, true), 7.5); close(banks.contagionHit(1e9, 1), 50);
  close(banks.overdraftLimit(100, 10), 100);
});

test('investors: expected profit, hurdle, shortage, pipeline, size, shrink (money s.6, capital s.3)', () => {
  close(inv.expectedProfit(10, 8, 50), 132);
  close(inv.hurdle(0.086), 0.086);   // DEPEASANTING s.8: the floor is the loan rate, no premium
  close(inv.hurdle(0.086, 'abroad', true), 0.086);
  close(inv.shortageSignal(1, 1.6, 1), 0);
  close(inv.shortageSignal(0.7, 1, 1), 0);
  close(inv.shortageCut(0.2, 0.2 / 0.35), 0.2 * (1 - 0.1 / 0.35));
  close(inv.pipelineShare({ ownBuilding: 2, ownCapacity: 20, mktBuilding: 6, mktCapacity: 100 }), 0.05);
  assert.equal(inv.buildWeeks(15), 52);
  assert.equal(inv.buildWeeks(25), 61);   // goldmine: 25 crew-weeks -> 14 months (buildings.md)
  assert.equal(inv.buildWeeks(200), 104);
  close(inv.projectSize(100, 0.2, 0.1), 4);
  close(inv.projectSize(100, 0.5, 0.1), 10);
  assert.equal(inv.projectSize(100, 0.1, 0.1), 0);
  assert.deepEqual(inv.shrinkToCash(4, 100, 50), { size: 2, equity: 50 });
  assert.deepEqual(inv.shrinkToCash(4, 100, 10), { size: 0, equity: 0 });
  const m = inv.ringMeans([...Array(24).fill(8), ...Array(12).fill(10)]);
  close(m.recent12, 10); close(m.older24, 8);
});

test('firms: fire sale at most 50% off, 3 missed months, scrap below 40% (money s.6, capital s.2.4)', () => {
  close(firms.firesalePrice({ debt: 1000, book: 800, replacement: 1000, conf: 50, buyerCash: 10000 }), 480);
  close(firms.firesalePrice({ debt: 1000, book: 800, replacement: 100, conf: 50, buyerCash: 10000 }), 400);
  close(firms.firesalePrice({ debt: 1000, book: 800, replacement: 1000, conf: 50, buyerCash: 600 }), 300);
  assert.equal(firms.missedStep(2, true), 3); assert.equal(firms.missedStep(2, false), 0);
  assert.ok(firms.isDefault(3) && !firms.isDefault(2));
  assert.ok(firms.shouldScrap(39, 100, 0) && !firms.shouldScrap(39, 100, 1) && !firms.shouldScrap(41, 100, 0));
});

test('central bank: rate 2-10% by 0.5 point, AI rules, LOLR to solvent banks only (money s.10)', () => {
  close(cb.stepRate(0.04, 0.10), 0.045);
  close(cb.stepRate(0.098, 0.2), 0.10);
  close(cb.stepRate(0.021, 0), 0.02);
  assert.equal(cb.climate({ lendGrowth: 0.12, unemployment: 0.05, conf: 60 }), 'hot');
  assert.equal(cb.climate({ lendGrowth: 0.02, conf: 25 }), 'cold');
  assert.equal(cb.climate({ lendGrowth: 0.12, conf: 25 }), 'hot');   // test model order: hot is tested first
  close(cb.stepLimitFactor(1, 'hot'), 1.03); close(cb.stepLimitFactor(1.75, 'hot'), 1.75); close(cb.stepLimitFactor(1.01, 'normal'), 1);
  close(cb.stepOwnersShare(0.55, 'hot'), 0.55); close(cb.stepOwnersShare(0.30, 'cold'), 0.29);
  close(cb.lolrNeed({ reserves: 200, deposits: 1000, reserveRatio: 0.25, capital: 10 }), 100);
  assert.equal(cb.lolrNeed({ reserves: 200, deposits: 1000, reserveRatio: 0.25, capital: -1 }), 0);
  close(cb.continentRate([]), 0.05); close(cb.continentRate([0.04, 0.06]), 0.05);
});

test('currency: bullion eras average ~2.6%/yr (x5.2), par by standard, paper floats 1/26 (overseas.md s.5, money s.3)', () => {
  const plan = { rushStart: 1848, newFields: 1896 };
  assert.deepEqual([1847, 1848, 1866, 1867, 1872, 1873, 1895, 1896].map((y) => cur.eraOf(y, plan)), [0, 1, 1, 2, 2, 3, 3, 4]);
  let stock = 100;
  for (let w = 0; w < 65 * 52; w++) stock += cur.worldGoldWeek(stock, 1836 + Math.floor(w / 52), plan);
  assert.ok(Math.abs(stock / 100 - 5.2) < 0.2, `x${stock / 100}`);
  close(cur.parOf(cur.STANDARD.SILVER, 15.5, 1 / 15.5, 9), 1);
  close(cur.parOf(cur.STANDARD.PAPER, 1, 1 / 15.5, 0.8), 0.8);
  close(cur.floatStep(1, 0.74, false), 0.99);
  close(cur.floatStep(1, 0.76, true), 0.97);
  close(cur.targetRatio(0.5), 15.5 * 1.6);
  assert.ok(cur.drainAlert(89, 100) && !cur.drainAlert(91, 100));
});

test('bonds: risk premium parts, soft ceiling 0.5, tax crisis 0.8, default test (money s.12)', () => {
  close(bonds.debtStep(0.65), 0.015);
  assert.equal(bonds.debtStep(0.5), 0);
  const p = bonds.riskPremium({ debt: 200, revenue: 100, output: 2000 / 7, defaults30: 1, conf: 25, standard: 3 });
  close(p.parts.debt_level, 0.02); close(p.parts.debt_step, 0.02);
  close(p.total, 0.005 + 0.02 + 0.03 + 0.02 + 0.015 + 0.02);
  close(bonds.riskPremium({ debt: 0, revenue: 100, output: 1000, standard: 2 }).total, 0);
  assert.ok(bonds.taxCrisis(81, 100) && !bonds.taxCrisis(79, 100));
  assert.ok(bonds.mustDefault({ serviceYear: 41, revenueYear: 100 }) && bonds.mustDefault({ serviceYear: 0, revenueYear: 100, paidWeek: false }));
});

test('stages: finance and investment wired in order and inert until initFinance', () => {
  const ids = STAGES.map((s) => s.id);
  assert.ok(ids.indexOf('finance') === ids.indexOf('households') + 1 && ids.indexOf('investment') === ids.indexOf('finance') + 1);
  const ctx = { world: {}, date: { monthEnd: true, month: 11 } };
  for (const s of STAGES.filter((x) => x.phase === 3)) assert.equal(s.run(ctx), undefined);
});
