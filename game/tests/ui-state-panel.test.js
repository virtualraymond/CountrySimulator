// UI rework steps 9 and 10: State panel model (ui/screens/smodel.js), the per-state output ring, the tooltip sparkline,
// the pool gauge, and the composition treemaps on Population and Money.
import test from 'node:test';
import assert from 'node:assert/strict';
import { gdpYear, popOf, professionItems, infraUse, taxWeekOf, poolLeft, yearDelta, eatFromPlots } from '../ui/screens/smodel.js';
import { createHistory } from '../worker/history.js';
import { poolGaugeHtml } from '../ui/kit/peasants.js';
import { tipHtml } from '../ui/kit/tooltip.js';
import { compositionItems, budgetTreemapsHtml, TAX_SLOTS, LINES } from '../ui/screens/money/budget.js';
import { compositionHtml } from '../ui/screens/population.js';

test('state model: gdp, population, professions, tax, pool, year change', () => {
  const A = { sOutput: [100, 200], pHead: [10, 30, 5, 5], taxWeek: [1, 2, 3, 4, 5, 6, 10, 0, 0, 0, 0, 0], treasury: [0, 0], onPlot: [10, 0] };
  assert.equal(gdpYear(A, 1), 200 * 52);
  assert.equal(gdpYear({}, 0), null);
  assert.equal(popOf(A, 0, 2), 40);
  assert.equal(popOf(A, 5, 2), undefined);
  const it = professionItems(A, 0, ['a', 'b'], { a: 'Alpha' });
  assert.deepEqual(it.map((x) => [x.label, x.value]), [['b', 30], ['Alpha', 10]]);
  assert.equal(taxWeekOf(A, 0), 21); assert.equal(taxWeekOf(A, 1), 10);
  assert.equal(poolLeft({ peasants: 3, P0: 8 }), 0.375); assert.equal(poolLeft({ peasants: 3, P0: 0 }), null);
  assert.equal(yearDelta([2, 3, 4]), 1); assert.equal(yearDelta([2]), null);
  assert.equal(eatFromPlots(A, 0, 2), 0.25);
});

test('infraUse: levels-weighted run of the transport works only', () => {
  const store = { snap: { arrays: { bBuilt: [4, 4, 2], bLevels: [4, 4, 2], bRun: [0.5, 1, 0.1] } }, lists: { buildings: [{ state: 0, type: 'rail' }, { state: 0, type: 'rail' }, { state: 0, type: 'farm' }] } };
  const tables = { buildings: { rows: [{ id: 'rail', group: 'Transport' }, { id: 'farm', group: 'Land' }] } };
  const r = infraUse(store, tables, 0);
  assert.equal(r.used, 0.75); assert.equal(r.n, 2);
  assert.equal(infraUse(store, tables, 1), null);
});

test('history ring: sOutput and outputYear are kept 52 weeks', () => {
  const h = createHistory({ dims: { nStates: 2, nGoods: 1, nNations: 1 } });
  for (let w = 0; w < 5; w++) h.push({ week: w, arrays: { sOutput: [w, 10 * w], outputYear: [100 + w] } });
  assert.deepEqual(h.series({ field: 'sOutput', indices: [1], weeks: 52 }).values[0], [0, 10, 20, 30, 40]);
  assert.equal(h.series({ field: 'outputYear', indices: [0], weeks: 52 }).values[0].length, 5);
});

test('pool gauge, tooltip sparkline, composition treemaps', () => {
  assert.match(poolGaugeHtml({ peasants: 3, P0: 8, income: 1, wage: 2 }), /38%/);
  assert.match(poolGaugeHtml(null), /peasant pool/);
  const entry = { id: 'x', title: 'T', unit: 'money', value: 1, sum: true, lines: [], spark: { field: 'f', axis: 'N', index: 0 } };
  assert.match(tipHtml(entry, { values: [[1, 2, 3]] }), /tip-spark/);
  assert.doesNotMatch(tipHtml(entry), /tip-spark/);
  assert.equal(compositionItems(TAX_SLOTS, [5, 0, 1, 0, 0, 0]).length, 2);
  assert.match(budgetTreemapsHtml([5, 1, 0, 0, 0, 0], new Array(LINES.length).fill(1)), /class="tm"/);
  const model = { rows: [{ id: 's1', name: 'One', people: 30, profs: [{ id: 'a', p: 0, name: 'A', heads: 20 }, { id: 'b', p: 1, name: 'B', heads: 10 }] }] };
  const h = compositionHtml(model);
  assert.match(h, /People by profession/); assert.match(h, /People by state/);
});
