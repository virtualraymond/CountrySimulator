// Budget panel, Victoria 3's States and Assets tabs (18 Dec 2026): the per-state books (core/fiscal stateBook, bookSpend s)
// add up to the nation's taxes and stay within its spending; the States tab offers tax offices only where collection is
// short of its highest; the Assets block shows the credit left.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { TAX, N_TAX, N_TAX_SLOTS, N_LINE } from '../core/fiscal/consts.js';
import { modelOf, TABS } from '../ui/screens/money/index.js';
import { stateBooks, html as statesHtml, unrealizedSection } from '../ui/screens/money/states.js';
import { assetsHtml } from '../ui/screens/money/debt.js';

const ROOT = new URL('../', import.meta.url);
const SRC = [new URL('data/tables/', ROOT), new URL('data/aurelith/', ROOT)];

test('state books: taxes by state add up to the nation\'s state-paid taxes; spending by state stays within the budget', async () => {
  const { tables, hash } = await loadTables(SRC);
  const sim = createSim({ tables, tablesHash: hash, seed: 1 }), W = sim.world, F = W.fiscal;
  for (let k = 0; k < 5; k++) runWeek(sim);              // past a month end: land and profit taxes are paid too
  const nN = W.dims.nNations, nS = W.dims.nStates, fl = W.flows;
  assert.equal(fl.taxState?.length, nS, 'taxes by state recorded');
  let checked = 0;
  for (let n = 0; n < nN; n++) {
    if (F.on[n * N_TAX + TAX.INCOME]) continue;           // the upper income band is nation-wide: compare where it is off
    let byState = 0, spendBy = 0;
    for (let s = 0; s < nS; s++) if (W.states.nation[s] === n) { byState += fl.taxState[s]; spendBy += fl.spendState?.[s] ?? 0; }
    let slots = 0, spend = 0;
    for (let k = 0; k < N_TAX_SLOTS - 1; k++) slots += fl.taxWeek[n * N_TAX_SLOTS + k];   // the last slot is tariffs
    for (let l = 0; l < N_LINE; l++) spend += fl.spendWeek[n * N_LINE + l];
    assert.ok(Math.abs(byState - slots) <= 1e-6 * Math.max(1, slots), `nation ${n}: states ${byState} vs taxes ${slots}`);
    assert.ok(spendBy <= spend + 1e-6, `nation ${n}: spending by state ${spendBy} within ${spend}`);
    if (slots > 0) checked++;
  }
  assert.ok(checked > 0, 'a nation paid taxes');
  for (let s = 0; s < nS; s++) assert.ok(fl.wasteState[s] >= 0 && fl.owedState[s] >= 0, `state ${s}: losses are not negative`);
  assert.ok(fl.wasteState.some((x) => x > 0), 'some tax is lost to collection below full');
});

function fakeModel() {
  const nS = 3;
  const arrays = {
    taxState: Float64Array.from([10, 4, 7]), wasteState: Float64Array.from([2, 0, 1]), owedState: Float64Array.from([0.5, 0, 0]),
    spendState: Float64Array.from([3, 1, 9]), collect: Float64Array.from([0.8, 0.95, 0.7]),
    collectCap: Float64Array.from([2, 5, 0]), collectNeed: Float64Array.from([5, 5, 5]),
    taxWeek: Float64Array.from([10, 4, 0, 0, 0, 6]), spendWeek: Float64Array.from([5, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
    treasury: Float64Array.from([500]), debt: Float64Array.from([300]), creditLimit: Float64Array.from([1000]),
    bankRate: Float64Array.from([0.04]), premium: Float64Array.from([0.01]), ownersCash: Float64Array.from([120]),
  };
  return modelOf({ snap: { arrays, week: 10 }, stat: { ids: { nations: ['me', 'them'], states: ['a', 'b', 'c', 'd'] }, stateNation: [0, 0, 1, 0].slice(0, nS + 1) }, me: 0 });
}

test('States tab: a row per own state, the nation-wide rest, tax offices offered only where collection is short', () => {
  const m = fakeModel(), b = stateBooks(m);
  assert.deepEqual(b.rows.map((r) => r.id), ['a', 'b', 'd'], 'own states only');
  assert.equal(b.rest.tax, 20 - 14, 'nation-wide taxes = all taxes less those paid by a state');
  assert.equal(b.rest.spend, 7 - 4, 'nation-wide spending = all spending less that spent in a state');
  const h = statesHtml(m) + unrealizedSection(m);
  assert.ok(TABS.some((t) => t.id === 'states' && t.name === 'States'), 'States tab listed');
  assert.ok(h.includes('class="v3list big"') && h.includes('data-sec="TaxWaste"'), 'the States list and the Unrealized Taxes section');
  const offices = h.match(/tax_offices/g) ?? [];
  assert.equal(offices.length, 2, 'state a (2 of 5 points) offers tax offices in both lists; b is full; d sends no collection data');
  assert.ok(h.includes('&quot;state&quot;:&quot;a&quot;') && !h.includes('&quot;state&quot;:&quot;b&quot;,&quot;type&quot;'), 'the offer names the state');
});

test('Assets block: reserves, investment pool, loans with the credit left', () => {
  const h = assetsHtml(fakeModel());
  for (const w of ['Reserves', 'Investment Pool', 'Interest Rate', 'Principal', 'Remaining Credit']) assert.ok(h.includes(w), w);
  assert.ok(h.includes('£700') || h.includes('700'), 'credit left = limit less debt');
});
