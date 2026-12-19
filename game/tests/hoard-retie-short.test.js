// 17 Dec 2026: an empty vault could not give its hoard the metal a silver-price move asked for, so hoard x par drifted from the
// hoard's metal and the bank's books ('hoard' and 'bank-balance' breaks, Raymond's Yorsevholm game, week 407). The rest now
// comes from overseas as gold owed (currency.revalue, as shipMetal for a short vault).
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { dateOf } from '../core/state.js';
import * as currency from '../core/finance/currency.js';
import { bankBalanceCheck, hoardCheck, bullionCheck } from '../core/finance/checks.js';

test('a vault with no metal re-ties its hoard with gold owed overseas; the ledger holds', async () => {
  const { tables, hash } = await loadTables([new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)]);
  const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
  const w = sim.world, B = w.banks, bu = w.continent.bullion, par = w.nations.par, n = 0;
  for (let i = 0; i < 2; i++) runWeek(sim);
  // bank n: an empty vault and 1000 of coin in the hoard, all silver; its capital set so 'bank-balance' holds
  const H = 1000;
  B.gold[n] = 0; B.silver[n] = 0; B.hoardGold[n] = 0;
  B.hoard[n] = H; B.hoardSilver[n] = H * par[n] / bu.silverPrice;
  B.capital[n] = (B.issued?.[n] ?? 0) + B.loans[n] + B.foreign[n] + B.bondsHeld[n] + B.foreignBonds[n] - B.deposits[n] - B.cbDebt[n];
  // silver 1% dear, every hoard tied at it and every bank's capital following its silver: the week's step pulls the price back
  const sp1 = bu.silverPrice * 1.01;
  for (let m = 0; m < w.dims.nNations; m++) {
    B.capital[m] += B.silver[m] * (sp1 - bu.silverPrice) / par[m];
    B.hoardSilver[m] *= bu.silverPrice / sp1;
    B.hoardSilver[m] += (B.hoard[m] * par[m] - B.hoardGold[m] - B.hoardSilver[m] * sp1) / sp1;
  }
  bu.silverPrice = sp1;
  const ctx = { world: w, tables, date: dateOf(w.week, w.startYear), reason() {}, alert() {} };
  for (const a of Object.values(w.flows)) if (ArrayBuffer.isView(a)) a.fill(0);   // as runWeek does before its stages
  const metal0 = bullionCheck.begin(w, tables), owed0 = bu.owed[n];
  currency.weekly(ctx);
  assert.ok(bu.silverPrice < sp1, 'the silver price fell back, so the hoard needs more metal');
  assert.deepEqual(hoardCheck.end(w, tables), []);
  assert.deepEqual(bankBalanceCheck.end(w, tables), []);
  assert.deepEqual(bullionCheck.end(w, tables, metal0), []);
  assert.ok(bu.owed[n] > owed0, 'the metal the vault lacked is owed overseas');
});
