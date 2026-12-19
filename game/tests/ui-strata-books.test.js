// Population Overview as Victoria 3's strata columns: each strata's income, taxes, needs and the goods it buys
// (worker/snapshot.js strataBooks, ui/screens/population.js booksOf / strataHtml). Light: one seed, four weeks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { buildSnapshot, staticOf } from '../worker/snapshot.js';
import { TAX, N_TAX_SLOTS } from '../core/fiscal/consts.js';
import * as population from '../ui/screens/population.js';

const G = (p) => new URL(`../${p}`, import.meta.url);

test('strata books: taxes per group add up to the treasury books; the columns show income, needs and goods that open their page', async () => {
  const { tables, hash } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
  const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
  for (let w = 0; w < 4; w++) runWeek(sim);
  const snap = buildSnapshot(sim), statik = staticOf(sim), A = snap.arrays;
  const nN = sim.world.dims.nNations, nP = statik.ids.professions.length;
  assert.ok(A.npInc && A.npBuy && A.npTax, 'snapshot carries the strata books');

  // every pound of household tax (head, duties, income) the treasury booked this week is in some group's books (and the owners' upper band)
  const tw = sim.world.flows.taxWeek;
  for (let n = 0; n < nN; n++) {
    for (const k of [TAX.HEAD, TAX.LAND, TAX.DUTY, TAX.INCOME]) {
      let sum = 0;
      for (let p = 0; p < nP; p++) sum += A.npTax[(n * nP + p) * 5 + k];
      if (k === TAX.INCOME) sum += A.ownTax?.[n] ?? 0;
      const booked = tw[n * N_TAX_SLOTS + k];
      // land tax is also paid by farms from their own cash (taxes.buildingTax), not by any household: groups hold only their part
      if (k === TAX.LAND) assert.ok(sum <= booked + 1e-6, `nation ${n} land tax: groups ${sum} over booked ${booked}`);
      else assert.ok(Math.abs(sum - booked) <= 1e-6 * Math.max(1, booked), `nation ${n} tax ${k}: groups ${sum} vs booked ${booked}`);
    }
  }

  // a nation's people buy goods at known prices
  let me = -1;
  for (let n = 0; n < nN && me < 0; n++) for (let i = n * nP * statik.ids.goods.length; i < (n + 1) * nP * statik.ids.goods.length; i++) if (A.npBuy[i] > 0) { me = n; break; }
  assert.ok(me >= 0, 'someone bought goods this week');
  const strata = population.strataModel(tables, snap, statik, me);
  const lower = strata.find((s) => s.id === 'lower');
  assert.ok(lower.books.income > 0 && lower.books.spend > 0, 'Lower strata has income and spending');
  assert.ok(lower.books.goods.every((x, i, a) => i === 0 || a[i - 1].cost >= x.cost), 'goods sorted by spending');
  assert.ok(lower.books.goods.some((x) => Number.isFinite(x.px)), 'prices against base known');

  const html = population.strataHtml(strata);
  assert.equal((html.match(/class="pp-sc( open)?"/g) ?? []).length, 3, 'three strata columns');
  assert.match(html, /data-open="good"/, 'a good opens its page');
  assert.match(html, /data-open="budget"/, 'taxes open the budget');
  assert.match(html, /Needs<\/span>/);
  assert.match(html, /Excess<\/span>/);
});

test('standard of living names follow Victoria 3 bands', () => {
  assert.equal(population.solName(10.6), 'Impoverished');
  assert.equal(population.solName(17.7), 'Middling');
  assert.equal(population.solName(39), 'Affluent');
  assert.equal(population.solName(3), 'Destitute');
  assert.equal(population.solName(72), 'Opulent');
  assert.match(population.priceMark(1.47), /class="pp-px up"[^>]*>\+47%/);
  assert.match(population.priceMark(0.84), /class="pp-px dn"[^>]*>−16%/);
});

test('Overview as V3: summary boxes, strata columns, Census Data; births and deaths moved to Charts', () => {
  const strata = [{ id: 'lower', name: 'Lower', icon: 'worker', people: 1000, living: 10.6, fed: 1, profs: [], books: null },
    { id: 'upper', name: 'Upper', icon: 'crown', people: 10, living: 39, fed: 1, profs: [], books: null }];
  const model = { rows: [], strata, nat: null, profList: [] };
  assert.match(population.headHtml(model), /Impoverished<\/span><b>\(10\.9\)<\/b>/, 'national standard of living, people-weighted');
  const ov = population.populationHtml(model);
  assert.match(ov, /data-pp-tab="states"[^>]*>Census Data/);
  assert.doesNotMatch(ov, /Births and deaths/);
  assert.match(population.chartsHtml(model), /Births and deaths/);
});
