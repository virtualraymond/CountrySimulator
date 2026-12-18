// 17 Dec 2026: a vault with no metal made every payment abroad a new interbank loan (Cascoren, week ~163 of the 1836 start:
// 4,000 records a week, and full-book scans slowed a week from 60 to 280 ms by week 230). Shortfalls in one week to one
// lender at one rate now add to that week's record; the foreign claims move exactly as before.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { dateOf } from '../core/state.js';
import * as currency from '../core/finance/currency.js';

test('payments short on metal in one week add to one interbank loan per lender; foreign claims are unchanged', async () => {
  const { tables, hash } = await loadTables([new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)]);
  const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
  const w = sim.world, B = w.banks, C = w.credit, n = 5, m = 0, m2 = 1;
  for (let i = 0; i < 2; i++) runWeek(sim);
  B.gold[n] = 0; B.silver[n] = 0;
  const ctx = { world: w, tables, date: dateOf(w.week, w.startYear), reason() {}, alert() {} };
  const n0 = C.loans.length, fN = B.foreign[n], fM = B.foreign[m];
  for (let i = 0; i < 50; i++) currency.shipMetal(ctx, n, m, 1);
  currency.shipMetal(ctx, n, m2, 1);
  const fresh = C.loans.slice(n0);
  assert.equal(fresh.length, 2, 'one record per lender, not one per payment');
  const lm = fresh.find((l) => l.bank === m);
  assert.ok(Math.abs(lm.principal - 50 / w.nations.par[m]) < 1e-9);
  assert.ok(Math.abs((B.foreign[m] - fM) - lm.principal) < 1e-9, 'the lender holds the whole claim');
  assert.ok(B.foreign[n] < fN, 'the borrower owes it');
  runWeek(sim);
  B.gold[n] = 0; B.silver[n] = 0;
  const n1 = C.loans.length;
  currency.shipMetal({ ...ctx, date: dateOf(w.week, w.startYear) }, n, m, 1);
  assert.equal(C.loans.length, n1 + 1, 'a new week starts a new record');
});
