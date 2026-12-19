// UI rework steps 1-2 (docs/ledger/UI-REWORK.md s.1, s.2): the screen registry's side/full declaration, the shared kit pieces
// (price chip, ratios, building rows, treemap, history chart) and the per-building history rings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCREENS, panelKind, mapModeOf, screenById } from '../ui/screens.js';
import { priceChip, priceText, priceTone } from '../ui/kit/pricechip.js';
import { ratiosOf, ratioCells, RATIO_COLS } from '../ui/kit/ratios.js';
import { buildingRow, typeRow, processLine, ownerBar, meter } from '../ui/kit/buildrow.js';
import { treemapLayout, treemap } from '../ui/kit/treemap.js';
import { histChart, weekLabel } from '../ui/kit/histchart.js';
import { createHistory, WEEKS, BUILDING_FIELDS } from '../worker/history.js';
import { scaleFor, CAPTION_SCALE } from '../ui/kit/scale.js';

const BAD = /\b(NaN|undefined|Infinity|null)\b|\[object/;

test('registry: every main screen is declared side, wide or full; side panels name only map modes that exist', () => {
  for (const d of SCREENS.filter((s) => s.slot === 'main' && s.id !== 'map')) {
    assert.ok(['side', 'wide', 'full'].includes(d.panel), `${d.id}: panel`);
    assert.equal(panelKind(d), d.panel);
  }
  assert.deepEqual(SCREENS.filter((s) => s.panel === 'side').map((s) => s.id), ['state', 'building', 'planner', 'works', 'good', 'market', 'trade', 'freight', 'overseas', 'money', 'workforce', 'population', 'radicals', 'diplomacy', 'paths', 'why', 'log', 'gazette']);
  assert.deepEqual(mapModeOf(screenById('good'), { good: 'grain' }), { overlay: 'prices', good: 'grain', ref: 'capital' });
  assert.deepEqual(SCREENS.filter((s) => s.panel === 'wide').map((s) => s.id).sort(), ['verdict']);
  assert.equal(panelKind(screenById('market')), 'side');
  assert.equal(panelKind(screenById('techtree')), 'full');
  assert.deepEqual(mapModeOf(screenById('market'), {}), { overlay: 'shortages' });
  assert.deepEqual(mapModeOf(screenById('workforce'), {}), { overlay: 'jobless' });
  assert.deepEqual(mapModeOf(screenById('state'), { state: 'x' }), { overlay: 'political' });
  assert.deepEqual(mapModeOf(screenById('state'), { tab: 'markets', good: 'grain' }), { overlay: 'prices', good: 'grain' });
  assert.equal(mapModeOf(screenById('verdict'), {}), null);
  assert.equal(screenById('planner').nav, false);   // Construction and its queue open from the top bar only (Raymond, 17 Dec), not the rail
  assert.equal(screenById('works').nav, false);
});

test('scale: rail captions show from interface scale 1.2', () => {
  assert.equal(CAPTION_SCALE, 1.2);
  assert.ok(scaleFor(819, 1456) < CAPTION_SCALE && scaleFor(1290, 2560) >= CAPTION_SCALE);
});

test('price chip: red up arrow when dear, green down arrow when cheap, base gauge, open link, no NaN', () => {
  assert.equal(priceText(5.2), '£5.20'); assert.equal(priceText(12), '£12.0'); assert.equal(priceText(240), '£240'); assert.equal(priceText(NaN), '—');
  assert.equal(priceTone(21, 12), 'dear'); assert.equal(priceTone(9, 12), 'low'); assert.equal(priceTone(5, 12), 'cheap'); assert.equal(priceTone(12, 12), 'normal'); assert.equal(priceTone(1, 0), null);
  const dear = priceChip(21, 12, { good: 'cotton', name: 'Cotton', explain: 'price:s1:cotton' });
  assert.match(dear, /px-dear/); assert.match(dear, /▲75%/); assert.match(dear, /£21\.0/); assert.match(dear, /data-explain="price:s1:cotton"/); assert.match(dear, /data-open="market"/); assert.match(dear, /pc-bar/);
  assert.match(priceChip(5, 12), /▼58%/); assert.match(priceChip(5, 12), /px-cheap/);
  assert.match(priceChip(12, 12), /±0%/);
  assert.doesNotMatch(priceChip(NaN, NaN, { good: 'x' }), BAD); assert.doesNotMatch(priceChip(NaN, NaN, { good: 'x' }), /pc-go/);
});

test('V3 figures: revenue, balance, productivity a year per 1,000 workers, profitability against type and world averages; null when undefined', () => {
  const p = (1764 - 967) * 52 * 1000 / 150;
  const r = ratiosOf({ profitWeek: 349, revenueWeek: 1764, inputsWeek: 967, staff: 150, typeAvg: p / 1.25, allAvg: p * 2 });
  assert.equal(r.revenue, 1764); assert.equal(r.balance, 349);
  assert.ok(Math.abs(r.productivity - p) < 1e-6);
  assert.ok(Math.abs(r.profitability - 0.25) < 1e-12);
  assert.ok(Math.abs(r.profitabilityAll + 0.5) < 1e-12);
  assert.deepEqual(ratiosOf({ profitWeek: 5, staff: 0 }), { revenue: null, balance: 5, productivity: null, profitability: null, profitabilityAll: null });
  const c = ratioCells(r); assert.match(c.profitability, /\+25/); assert.match(c.profitability, /▲/); assert.match(c.profitabilityAll, /▼/);
  assert.match(c.revenue, /£1\.8k/); assert.doesNotMatch(ratioCells({}).profitability, BAD);
  assert.equal(RATIO_COLS.length, 3); assert.ok(RATIO_COLS.every((x) => !/return/i.test(x.label + x.title)));
});

test('building row and type row: the columns of the design, unfold line, escaped text, hover buttons', () => {
  const b = { id: 'b7', type: 'textile_mill', typeName: 'Textile <mill>', stateName: 'Elelard', stateId: 'elelard', owner: { private: 0.7, state: 0.3 }, levels: 12, cap: 40, queued: 2,
    methods: [{ id: 'loom', name: 'Steam power looms' }], staff: 0.97, cash: 0.4, profitWeek: 349, productivity: 121,
    process: { inputs: [{ good: 'cotton', name: 'Cotton', qty: 150, value: 780 }], outputs: [{ good: 'cloth', name: 'Cloth', qty: 180, value: 1764 }], wages: 386 } };
  const h = buildingRow(b);
  for (const re of [/Elelard/, /12\/40/, /\+2/, /70% private/, /30% state/, /mt-staff/, /mt-cash/, /£349/, /£121/, /br-proc/, /Cotton 150/, /→/, /wages £386/, /Textile &lt;mill&gt;/]) assert.match(h, re);
  assert.doesNotMatch(h, BAD); assert.match(buildingRow(b, { open: true }), /br-open/);
  assert.doesNotMatch(buildingRow({ id: 'x', type: 't', levels: 1 }), BAD);
  assert.match(processLine(null), /^$/); assert.match(ownerBar(null), /—/); assert.match(meter(NaN, 'cash'), /—/);
  const t = typeRow({ id: 'textile_mill', name: 'Textile mill', levels: 43, queued: 2, sites: 9, profitWeek: 5100, prodLo: 90, prodHi: 140, ratios: ratiosOf({ profitWeek: 5100, revenueWeek: 20000, inputsWeek: 9000, staff: 1200, typeAvg: 4e5 }), methods: [{ id: 'loom', name: 'Looms', count: 3 }] });
  for (const re of [/43<small>\/2<\/small>/, /£90<\/span> - <span class="tr-hi">£140/, /Build/, /data-act="show"/, /data-act="pin"/, /data-open="planner"/]) assert.match(t, re);
  assert.doesNotMatch(t, BAD); assert.doesNotMatch(typeRow({ id: 'a', name: 'A', buildable: false, levels: 1 }), /data-open="planner"/);
});

test('treemap: rectangles tile the box exactly, areas follow values, legend has top 5 and "+n more"', () => {
  const items = [50, 30, 10, 5, 3, 1, 1].map((v, i) => ({ label: `g${i}`, value: v }));
  const rs = treemapLayout(items, 240, 170);
  assert.equal(rs.length, 7);
  assert.ok(Math.abs(rs.reduce((a, r) => a + r.w * r.h, 0) - 240 * 170) < 1e-6);
  for (const r of rs) { assert.ok(r.x >= -1e-9 && r.y >= -1e-9 && r.x + r.w <= 240 + 1e-6 && r.y + r.h <= 170 + 1e-6); assert.ok(Math.abs(r.w * r.h / (240 * 170) - r.value / 100) < 1e-6); }
  assert.deepEqual(treemapLayout([{ value: 0 }, { value: NaN }], 100, 100), []);
  const html = treemap(items, { title: 'GDP by good' });
  assert.match(html, /\+2 more/); assert.equal((html.match(/<li>/g) ?? []).length, 5); assert.match(html, /50%/); assert.doesNotMatch(html, BAD);
  assert.match(treemap([], { title: 'Exports' }), /nothing to show/);
  assert.equal(treemapLayout([{ label: 'a', value: 3 }], 100, 50).length, 1);
});

test('history chart: line, base, min and max, hover data with dates; too few weeks says so', () => {
  const vals = Array.from({ length: 52 }, (_, i) => 100 + 20 * Math.sin(i / 5));
  const h = histChart([{ label: 'profit', values: vals }], { fromWeek: 10, base: 100, title: 'Profit per week' });
  for (const re of [/<path/, /hc-base/, /52 weeks/, /min £/, /max £/, /data-hc=/, /Wk 3 Mar 1836/]) assert.match(h, re);
  assert.doesNotMatch(h, BAD);
  const three = histChart([{ label: 'supply', values: vals }, { label: 'demand', values: vals.map((v) => v * 2) }, { label: 'price', values: vals.map((v) => v / 10) }], { fromWeek: 0 });
  assert.equal((three.match(/<path/g) ?? []).length, 3);
  assert.match(histChart([{ label: 'x', values: [1, null, null] }]), /Too few weeks/);
  assert.match(histChart([]), /Too few weeks/);
  assert.equal(weekLabel(0), 'Wk 1 Jan 1836'); assert.equal(weekLabel(52 + 8, 1836), 'Wk 1 Mar 1837'); assert.equal(weekLabel(51), 'Wk 5 Dec 1836');
});

test('history rings: 52 weeks per building and field, late buildings read null before they exist, price rings serve a good', () => {
  const dims = { nStates: 1, nGoods: 2, nNations: 1 };
  const hist = createHistory({ dims });
  const snap = (week, n) => ({ week, arrays: { bProfit: Float64Array.from({ length: n }, (_, i) => 10 * (i + 1) + week), bMade: new Float64Array(n).fill(week), bEmp: new Float64Array(n).fill(NaN),
    price: Float64Array.from([week, 2 * week]), supply: Float64Array.from([1, 2]), demand: Float64Array.from([3, 4]) } });
  for (let w = 0; w < 60; w++) hist.push(snap(w, w < 30 ? 2 : 3));   // a third building appears at week 30
  const p = hist.series({ field: 'bProfit', index: 0, weeks: 52 });
  assert.equal(p.values[0].length, 52); assert.equal(p.fromWeek, 8); assert.equal(p.values[0][0], 18); assert.equal(p.values[0][51], 69);
  const late = hist.series({ field: 'bProfit', index: 2 }).values[0];
  assert.equal(late[0], null); assert.equal(late[21], null); assert.equal(late[22], 30 + 2 * 0 + 30); assert.equal(late[51], 30 + 59);   // week 30 is slot 22
  assert.deepEqual(hist.series({ field: 'bEmp', index: 0, weeks: 3 }).values[0], [null, null, null]);   // staff NaN (family plot) reads null
  assert.equal(hist.series({ field: 'price', index: 1, weeks: 1 }).values[0][0], 118);
  assert.throws(() => hist.series({ field: 'bProfit', index: 3 }), /outside/);
  assert.ok(hist.info().fields.includes('bMade')); assert.deepEqual([...BUILDING_FIELDS], ['bProfit', 'bMade', 'bEmp']); assert.equal(WEEKS, 52);
});

test('price bands: priceTone and vsBase use the one fmt.js band set (0.75 / 0.9 / 1.15 / 1.3), as the map does', async () => {
  const { band } = await import('../ui/kit/fmt.js');
  const { vsBase } = await import('../ui/kit/pricetip.js');
  for (const r of [0.5, 0.75, 0.85, 0.9, 1, 1.1, 1.15, 1.2, 1.3, 2]) {
    assert.equal(priceTone(r * 10, 10), band(r).k, `tone at ${r}`);
    assert.match(vsBase(r * 10, 10), new RegExp(`px-${band(r).k}`), `vsBase at ${r}`);
  }
});
