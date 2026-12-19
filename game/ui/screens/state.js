// State view (P9 U4; design/ai-and-ui.md): Victoria 3's five tabs: Overview, Buildings, Population, Local Prices,
// Information. Old tab ids (markets, workforce, people, land) still open their new tab. Reads the `state` detail (top goods, sites; re-requested once a week while open) and the C / SV / S /
// SP / B snapshot arrays. Opens on the last tab used. A foreign state is read-only (no action buttons) and shows the
// diplomacy block (P5 relations, "not yet" until P5). Actions (own states only): guarantee supply
// (`override {kind:'guarantee', state, good}`), ban export (`override {kind:'export_ban', good}`), store order
// (`set_store_order {state, good, qtyWeek}`).
//
// args: { state?: id | index (default: the player's capital), tab?: TABS id, good?: good id (Markets row to mark),
//   building?: building id, or 'new:<type>' for one still being built (opens the Buildings tab with its card scrolled to and marked) }
// Pure parts (Node-testable): TABS, pickTab(args, last), stateIndex(store, args, me), stateModel(...), tabHtml(...).

import { buildingCatalogue } from './market.js';
import { turmoilStep, turmoilChip, turmoilEffectsHtml } from '../kit/turmoil.js';
import { stateMood, stateMoodHtml } from './radicals.js';
import { buildingIcon } from './goodcard.js';
import { stapleBuilding } from '../kit/acts.js';
import { directArgs } from '../kit/directbuild.js';
import { orderLabel } from '../orders.js';
import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { value, notYet, lockChip, chip, goodChip, bandChip } from '../kit/chips.js';
import { coverWeeks, coverChip, stockSplit } from '../kit/cover.js';
import { supplyDemand, capacityBar, pctBar } from '../kit/bar.js';
import { pct, num, ok, MINUS } from '../kit/fmt.js';
import { table } from '../kit/table.js';
import { priceCell, flagChip, priceId, spriceId, goodName, stateName, nationName, typeName } from '../kit/pricetip.js';
import { registryModel, buildingArt } from './building.js';
import { siteModel } from './bmodel.js';
import { pmPlates } from '../kit/buildrow.js';
import { bindingChipHtml } from '../kit/peasants.js';
import { money } from '../kit/fmt.js';
import { kHeads } from './topbar.js';
import { shortages } from './workforce.js';
import { relChip } from './diplomacy.js';
import { priceChip } from '../kit/pricechip.js';
import { treemap } from '../kit/treemap.js';
import { histChart, bindHistCharts, seriesOf } from '../kit/histchart.js';
import { poolGaugeHtml } from '../kit/peasants.js';
import { POP } from '../../core/pop/params.js';
import { isArable } from '../../core/map/land.js';
import { gdpYear, popOf, professionItems, infraUse, taxWeekOf, yearDelta, eatFromPlots } from './smodel.js';
import { levelsAt } from '../kit/levels.js';
import { knownOf } from '../kit/known.js';

export const id = 'state';

export const TABS = Object.freeze([
  { id: 'overview', label: 'Overview', short: 'Overview', icon: 'state' },
  { id: 'buildings', label: 'Buildings', short: 'Buildings', icon: 'building' },
  { id: 'population', label: 'Population', short: 'Population', icon: 'people' },
  { id: 'prices', label: 'Local Prices', short: 'Local Prices', icon: 'market' },
  { id: 'info', label: 'Information', short: 'Information', icon: 'terrain' },
]);
const TAB_IDS = TABS.map((t) => t.id);
/** Tab ids from before the V3 five (links and saved views may still carry them). */
export const TAB_ALIAS = Object.freeze({ markets: 'prices', workforce: 'population', people: 'population', land: 'info' });
const tabOf = (t) => TAB_ALIAS[t] ?? t;

let lastTab = 'overview';   // "opens on last tab used" (T3): kept across mounts for the session

/** pickTab(args, last) -> args.tab when valid, else the last tab used, else 'overview'. */
export function pickTab(args, last) {
  if (args?.tab && TAB_IDS.includes(tabOf(args.tab))) return tabOf(args.tab);
  return TAB_IDS.includes(tabOf(last)) ? tabOf(last) : 'overview';
}

/** stateIndex(store, args, me) -> state index from args.state (id or index), else the player's capital. */
export function stateIndex(store, args, me) {
  const ids = store.static?.ids?.states ?? [];
  const a = args?.state;
  if (typeof a === 'number' && a >= 0 && a < ids.length) return a;
  if (typeof a === 'string') { const i = /^\d+$/.test(a) ? Number(a) : ids.indexOf(a); if (i >= 0 && i < ids.length) return i; }
  const c = store.static?.capital?.[me];
  if (c != null && c >= 0) return c;
  const sn = store.static?.stateNation ?? [];
  const own = sn.indexOf(me);
  return own >= 0 ? own : 0;
}

/** stateModel(store, tables, me, s) -> plain facts the tabs draw (no sim maths: R2). */
export function stateModel(store, tables, me, s) {
  const st = store.static ?? {}, ids = st.ids ?? {};
  const n = st.stateNation?.[s] ?? -1;
  const sid = ids.states?.[s];
  return { s, sid, name: stateName(tables, sid), n, nid: n >= 0 ? ids.nations?.[n] : null, nationName: n >= 0 ? nationName(tables, ids.nations?.[n]) : 'unclaimed',
    colour: n >= 0 ? st.nationColour?.[n] : null, own: n === me, isCapital: st.capital?.[n] === s, me, meId: ids.nations?.[me] };
}

const A_ = (store) => store.snap?.arrays ?? {};
/** stockCell(A, i) -> the Stock cell of a state x good: weeks all its stocks last at this week's orders (toned when low), the units
 *  under it, and on hover where they sit, what spoiled and the weekly shipments (design/markets-trade.md "Prices and stocks"). */
function stockCell(A, i) {
  const all = (A.stock?.[i] ?? 0) + (A.inStock?.[i] ?? 0) + (A.store?.[i] ?? 0);
  const tip = `${stockSplit({ shelf: A.stock?.[i], inStock: A.inStock?.[i], store: A.store?.[i], spoiled: A.spoiled?.[i] })}\nShipped in ${num(A.shippedIn?.[i] ?? 0)} / out ${num(A.shippedOut?.[i] ?? 0)} a week`;
  return `<span title="${esc(tip)}">${coverChip(coverWeeks(all, A.demand?.[i]))}<div class="sv-sub">${value(all, 'qty', { icon: 'crate' })}</div></span>`;
}
const kv = (ic, label, html) => `<div class="sv-kv"><span>${icon(ic)}${esc(label)}</span><span>${html}</span></div>`;
/** sect(key, ic, title, body, extra) -> a collapsible section band (V3 style); closed keys kept in `shutSects`. */
const shutSects = new Set();
const sect = (key, ic, title, body, extra = '') => `<div class="sv-sect${shutSects.has(key) ? ' shut' : ''}"><button type="button" class="sect-h br-sh" data-toggle-sect="${esc(key)}" aria-expanded="${!shutSects.has(key)}"><span class="chev">${shutSects.has(key) ? '›' : '⌄'}</span>${icon(ic, { size: 16 })}${esc(title)}${extra}</button><div class="sv-in">${body}</div></div>`;

// ---------------------------------------------------------------- tabs

/**
 * stateLiving(A, s, nP) -> the state's living standard: the head-weighted mean over professions of the living-standard
 * level (pWl, 0..99; worlds without it: pLiving), or undefined. Bible s.4 Overview (night 3).
 */
export function stateLiving(A, s, nP) {
  const lv = A.pWl ?? A.pLiving, hd = A.pHead;
  if (!lv || !hd || !(nP > 0) || lv.length < (s + 1) * nP) return undefined;
  let w = 0, t = 0;
  for (let p = 0; p < nP; p++) { const h = hd[s * nP + p], v = lv[s * nP + p]; if (h > 0 && Number.isFinite(v)) { w += h; t += h * v; } }
  return w > 0 ? t / w : undefined;
}

/** joblessShare(jobless, labour) -> jobless ÷ the whole labour force (plot workers included), the topbar's unemployment (core/fiscal/budget.js unemp), or undefined. */
export const joblessShare = (j, labour) => (ok(j) && ok(labour) && labour > 0 ? j / labour : undefined);

const tile = (ic, big, label, tip) => `<div class="st sv-t" title="${esc(tip)}">${icon(ic, { size: 18 })}<b>${big}</b><span>${label}</span></div>`;
const exn = (id, html) => `<span class="num ex" data-explain="${esc(id)}" tabindex="0">${html}</span>`;

/** poolNeutral(html) -> the pool gauge without green or amber: only overcrowding (above 100%, the code's own trouble line) keeps its red. */
const poolNeutral = (h) => h.replace(/class="st pool (warn|pos)"/, 'class="st pool"').replace(/stroke="var\(--(warn|pos)\)"/, 'stroke="var(--dim)"');

/** statTilesHtml(store, tables, m, x) -> the Overview's six stat tiles (UI rework s.9): GDP, population, standard of living, peasant pool, infrastructure use, taxation. */
export function statTilesHtml(store, tables, m, x = {}) {
  const A = A_(store), s = m.s, ids = store.static.ids, nP = ids.professions?.length ?? 0;
  const gdp = gdpYear(A, s), chg = yearDelta(x.gdp?.values), pop = popOf(A, s, nP), liv = stateLiving(A, s, nP), inf = infraUse(store, tables, s), tax = ok(A.taxState?.[s]) ? A.taxState[s] : null;
  const dash = '<span class="na">—</span>';
  const t = [];
  t.push(tile('gdp', ok(gdp) ? exn(`output:${m.sid}`, esc(money(gdp))) : dash, `GDP /yr${chg == null ? '' : ` <i class="${chg < 0 ? 'pf-neg' : 'pf-pos'}">${chg < 0 ? '▼' : '▲'} ${esc(pct(Math.abs(chg)))}</i>`}`,
    'Output a year: this week\'s building sales times 52. The arrow is the change over the weeks of history held (up to a year).'));
  t.push(tile('people', ok(pop) ? exn(`pop:${m.sid}`, esc(kHeads(pop))) : dash, 'population', 'People living in the state'));
  t.push(tile('level', liv !== undefined ? exn(`needs:${m.sid}`, esc(num(liv, 1))) : dash, 'standard of living', 'Head-weighted mean living-standard level of the professions (0 to 99)'));
  t.push(m.own ? poolNeutral(poolGaugeHtml(x.pool ?? null, { name: m.name })) : tile('plot', dash, 'peasant pool', 'The peasant pool is shown for your own states'));
  t.push(tile('rail', inf ? esc(pct(inf.used)) : dash, 'infrastructure used', inf ? `Transport works here (${num(inf.n)} buildings, ${num(inf.levels, 1)} levels): share of their capacity in use` : 'No railway, port or wagon yard built here'));
  t.push(tile('coin', ok(tax) ? esc(money(tax)) : dash, 'taxes /wk', `Taxes paid in ${m.name} this week (as on the Money screen's State books; upper-band income tax and tariffs are booked to the nation, not to a state)`));
  return `<div class="sv-tiles">${t.join('')}</div>`;
}

/** gdpChartHtml(m, gdp) -> the 52-week GDP chart with the change against a year ago. */
export function gdpChartHtml(m, gdp) {
  if (!gdp?.values) return `<p class="na">${icon('timer')}loading history…</p>`;
  const v = gdp.values.filter((y) => Number.isFinite(y)), d = yearDelta(gdp.values);
  const head = d == null ? '' : `<span class="${d < 0 ? 'pf-neg' : 'pf-pos'}">${d < 0 ? '▼' : '▲'} ${esc(pct(Math.abs(d)))} over ${v.length} weeks</span>`;
  return `<div class="sv-gdp">${head ? `<div class="sv-gh">${head}</div>` : ''}${histChart([{ label: 'GDP a week', values: gdp.values }], { fromWeek: gdp.fromWeek, title: 'GDP per week', width: 420, height: 100 })}</div>`;
}

/** populationHtml(store, tables, m) -> treemap of people by profession (UI rework s.10). */
export function populationHtml(store, tables, m) {
  const ids = store.static.ids, names = {};
  for (const r of tables?.professions?.rows ?? []) names[r.id] = r.name ?? r.id;
  const items = professionItems(A_(store), m.s, ids.professions ?? [], names);
  const tot = items.reduce((a, i) => a + i.value, 0);
  return `<div class="sv-pop">${treemap(items, { w: 190, h: 150, top: 5, fmt: (v) => kHeads(v), title: '' })}</div>` + (tot > 0 ? '' : '');
}

function foodLandHtml(store, tables, m) {
  const A = A_(store), ids = store.static.ids, nG = ids.goods.length, s = m.s;
  const gid = (tables?.goods?.rows ?? []).find((r) => r.category === 'staple')?.id ?? ids.goods[0];
  const g = ids.goods.indexOf(gid), i = s * nG + g;
  const fed = A.fed?.[s], plots = eatFromPlots(A, s, ids.professions?.length ?? 0);
  const hunger = !ok(fed) ? '' : fed >= 0.95 ? chip('pos', 'no hunger', { icon: 'check' }) : chip(fed < 0.8 ? 'neg' : 'warn', `${pct(1 - fed)} hungry`, { icon: 'warning', explain: `fed:${m.sid}` });
  return `<div class="sv-food">${goodChip(gid, goodName(tables, gid))} ${priceChip(A.price?.[i], A.goodsLocalBase?.[i] ?? store.static?.goodsBase?.[g], { good: gid, name: goodName(tables, gid), explain: priceId(m.sid, gid), open: true, icon: false })} ${hunger}`
    + `${plots == null ? '' : ` <span class="sv-pl" title="share of the people living off their own plots">${icon('plot', { size: 14 })}${esc(pct(plots))} eat from plots</span>`}</div>`;
}

function overview(store, tables, m, detail, x = {}) {
  const A = A_(store), s = m.s, nG = store.static.ids.goods.length;
  const ids = store.static.ids;
  const out = [];
  out.push(kv('coin', 'Pops\' cash', value(A.hhCash?.[s], 'money')));
  out.push(kv('worker', 'Unemployed', value(A.jobless?.[s], 'heads', { icon: 'worker', explain: `jobless:${m.sid}` })));
  if (A.onPlot) out.push(kv('plot', 'In subsistence farming', value(A.onPlot[s], 'heads', { icon: 'plot', explain: `plots:${m.sid}` })));   // P10 owner Q1
  out.push(kv('grain', 'Fed (staple filled)', value(A.fed?.[s], 'pct', { icon: 'grain', explain: `fed:${m.sid}` })));
  if (turmoilStep(A.unrest?.[s]) > 0) out.push(kv('unrest', 'Turmoil', `${turmoilChip(A.unrest[s], m.sid, A.policeRelief?.[s])} ${turmoilEffectsHtml(A.unrest[s], A.policeRelief?.[s])}`));   // V3: a state status, only while its effects apply (kit/turmoil.js)
  // bible s.4 Overview: living standard and literacy (night 3)
  const nP = ids.professions?.length ?? 0, liv = stateLiving(A, s, nP);
  if (liv !== undefined) out.push(kv('level', A.pWl ? 'Standard of living (0–99)' : 'Standard of living', value(liv, 'qty', { icon: 'level', explain: `needs:${m.sid}` })));
  if (A.literacy) out.push(kv('book', 'Literacy', value(A.literacy[s], 'pct', { icon: 'book', explain: `literacy:${m.sid}` })));
  const short = [];
  for (let g = 0; g < nG; g++) if ((A.band?.[s * nG + g] ?? 0) > 0) short.push(ids.goods[g]);
  const bCount = (store.lists?.buildings ?? []).filter((b) => b.state === s && b.into == null).length;
  out.push(kv('building', 'Buildings', `<span class="num count">${num(bCount)}</span>`));
  out.push(kv('crane', 'Building sites', detail ? `<span class="num count">${num(detail.sites?.length ?? 0)}</span>` : `<span class="na">${icon('timer')}loading</span>`));
  out.push(kv('lid', 'Short here', short.length ? short.map((g) => `${goodChip(g, goodName(tables, g))}`).join(' ') : `<span class="num">${icon('check')}none</span>`));
  let top = `<p class="na">${icon('timer')}loading…</p>`;
  if (detail?.topGoods) {
    top = table({ cols: [{ key: 'g', label: 'Good', icon: 'market' }, { key: 'p', label: 'Price', icon: 'coin' }, { key: 'm', label: 'Offered / wanted', icon: null, num: true, title: 'sell orders here a week / buy orders here a week (as on the Markets tab)' }],
      rows: detail.topGoods.map((x) => {
        const g = ids.goods.indexOf(x.good), i = s * nG + g;
        return { key: x.good, cells: { g: goodChip(x.good, goodName(tables, x.good)), p: priceCell(A.price?.[i], A.lastPrice?.[i], { explain: priceId(m.sid, x.good) }),
          m: `<span class="sv-mw">${value(A.supply?.[i] ?? x.made, 'qty', { icon: null })}<small>/</small>${value(x.demand, 'qty', { icon: null })}</span>` } };   // one column: the panel is narrow
      }), empty: 'No trade here yet' });
  }
  let diplo = '';
  if (!m.own) {
    const nN = store.dims?.nNations ?? 0, rel = m.n >= 0 ? A.relations?.[m.me * nN + m.n] : undefined;
    diplo = `<div class="sv-sect"><div class="sect-h">${icon('diplomacy')}Diplomacy with ${esc(m.nationName)}</div><div class="sv-in">`
      + (m.n < 0 ? `<p>${icon('info')}No nation holds this state.</p>`
        : `${kv('diplomacy', 'Relations (−100 to 100)', Number.isFinite(rel) ? relChip(rel, m.meId && m.nid ? `relations:${m.meId}:${m.nid}` : null) : notYet())}`   // night 3: was a raw "0.11"
          + `<p><button type="button" data-open="diplomacy">${icon('diplomacy')}Open Diplomacy</button></p>`) + '</div></div>';
  }
  const pop = popOf(A, s, ids.professions?.length ?? 0);
  return statTilesHtml(store, tables, m, x) + gdpChartHtml(m, x.gdp)
    + sect('pop', 'people', 'Population by profession', populationHtml(store, tables, m), ok(pop) ? `<small>${esc(kHeads(pop))}</small>` : '')
    + sect('food', 'grain', 'Food and land', foodLandHtml(store, tables, m))
    + sect('glance', 'state', 'At a glance', out.join('')) + sect('top', 'market', 'Largest markets here', top) + diplo;
}

/** yearChange(values) -> newest ÷ oldest finite positive − 1, or null (fewer than 2 points). Pure. */
export function yearChange(values) {
  const v = (values ?? []).filter((x) => Number.isFinite(x) && x > 0);
  return v.length >= 2 ? v[v.length - 1] / v[0] - 1 : null;
}

function yearChip(g) {
  const d = yearPx?.chg?.[g];
  if (d == null || Math.abs(d) < 0.005) return '';
  // night 3: "yr" was printed after 5 weeks of history; say the span until a full year is held
  const span = (yearPx.weeks ?? 52) >= 52 ? 'yr' : `${yearPx.weeks} wk`;
  return ` <small class="sv-yr" title="change over the last ${yearPx.weeks} weeks (up to a year)">${d > 0 ? '▲' : '▼'}${esc(pct(Math.abs(d)))} ${span}</small>`;
}

function markets(store, tables, m, sel) {
  const A = A_(store), s = m.s, ids = store.static.ids, nG = ids.goods.length, svc = ids.services ?? [], nK = svc.length;
  const svcSet = new Set(svc);
  const rows = [];
  const cat = buildingCatalogue(tables);
  const here = new Map();   // building type -> [building id] in this state
  for (const b of store.lists?.buildings ?? []) if (b.state === s && b.into == null) { const l = here.get(b.type) ?? []; l.push(b.id); here.set(b.type, l); }
  const bName = (t) => typeName(tables, t);
  const ob = (screen, args, html, title, cls = 'sv-go') => `<button type="button" class="${cls}" data-open="${screen}" data-args="${esc(JSON.stringify(args))}" title="${esc(title)}">${html}</button>`;
  const goCell = (gid) => {
    const makers = (cat.output.get(gid) ?? []).filter((t) => here.has(t));
    return `<span class="sv-gos">${makers.slice(0, 3).map((t) => ob('planner', { type: t, good: gid, role: 'output', state: m.sid }, icon(buildingIcon(t), { size: 22, label: bName(t) }), `${bName(t)}: ${here.get(t).length} here. Open this building`, 'sv-go bi')).join('')}`
      + ob('market', { good: gid }, icon('market', { size: 15 }), `See ${goodName(tables, gid)} in the market`)
      + ob('trade', { tab: 'routes', good: gid }, icon('trade', { size: 15 }), `See ${goodName(tables, gid)} trade routes`)
      + ob('map', { overlay: 'prices', good: gid }, icon('map', { size: 15 }), `See ${goodName(tables, gid)} prices on the map`) + `</span>`;
  };
  for (let g = 0; g < nG; g++) {
    const gid = ids.goods[g];
    if (svcSet.has(gid)) continue;
    const i = s * nG + g;
    if (!((A.supply?.[i] ?? 0) + (A.demand?.[i] ?? 0) > 0) && !((A.stock?.[i] ?? 0) > 0) && gid !== sel) continue;
    // night 3 (bible s.4 Markets: "local price, band word"): the band word otherwise; a short good says how much of what is wanted is offered (rationed)
    const fl = (flagChip(A.band?.[i] ?? 0) + ((A.band?.[i] ?? 0) > 0 && A.demand?.[i] > 0 && ok(A.fill?.[i]) ? ` <small class="num" title="bought ÷ wanted: the share of buy orders filled (rationed: every stock in the state is empty)">${esc(pct(Math.min(1, A.fill[i])))} filled</small>` : ''))
      || bandOf(A.price?.[i], A.goodsLocalBase?.[i] ?? store.static?.goodsBase?.[g]);
    rows.push({ key: gid, cls: gid === sel ? 'sel' : null, cells: {
      g: goodChip(gid, goodName(tables, gid)) + `<div class="sv-sub">${goCell(gid)}</div>`,   // where to see it, under its name: a fifth column ran past the side panel's edge
      p: priceChip(A.price?.[i], A.goodsLocalBase?.[i] ?? store.static?.goodsBase?.[g], { good: gid, name: goodName(tables, gid), explain: priceId(m.sid, gid), open: false, icon: false }) + (yearPx?.s === s ? yearChip(g) : '') + `<div class="sv-sub">${fl}</div>`,
      sd: supplyDemand(A.supply?.[i], A.demand?.[i]),
      st: stockCell(A, i) } });
  }
  for (let k = 0; k < nK; k++) {
    const i = s * nK + k, kid = svc[k];
    rows.push({ key: kid, cells: { g: goodChip(kid, goodName(tables, kid), { cat: 'service' }), p: priceChip(A.sPrice?.[i], A.sBase?.[i], { explain: spriceId(m.sid, kid), open: false, icon: false }) + `<div class="sv-sub">${flagChip(A.sBand?.[i] ?? 0, { service: true })}</div>`,
      sd: supplyDemand(A.sSupply?.[i], A.sDemand?.[i]), st: '' } });
  }
  return table({ cols: [{ key: 'g', label: 'Good', sort: true, title: 'The good; under it, the buildings that make it here, its market, trade routes and price map' }, { key: 'p', label: 'Price', sort: true, title: 'Local price against its base, the change over a year, and the band' },
    { key: 'sd', label: 'Offered / wanted', title: 'Units offered and wanted here this week' }, { key: 'st', label: 'Stock', num: true, sort: true, title: 'Weeks all stocks here last at this week\'s orders, and the units; hover a figure for the state store and the weekly flows' }], rows, empty: 'No market in this state', cls: 'sv-mk', sortId: 'state-markets' });
}

/** marketActionsHtml(store, tables, m, good) -> the action panel (own states) or the read-only note (foreign). */
export function marketActionsHtml(store, tables, m, good) {
  if (!m.own) return `<p class="sv-ro">${lockChip('foreign state: read-only')}</p>`;
  const ids = store.static.ids, svc = new Set(ids.services ?? []);
  const goods = ids.goods.filter((g) => !svc.has(g));
  const g = goods.includes(good) ? good : goods[0];
  const bt = stapleBuilding(tables, g), btName = bt ? typeName(tables, bt) : null;
  return `<div class="sv-acts"><span class="sv-for">${icon(`g-${g}`, { size: 26 })}Trade orders for <b>${esc(goodName(tables, g))}</b> in ${esc(m.name)}</span>
    <label>${icon('market')}Good <select data-field="good">${goods.map((x) => `<option value="${esc(x)}"${x === g ? ' selected' : ''}>${esc(goodName(tables, x))}</option>`).join('')}</select></label>
    <button type="button" data-act="guarantee">${icon('padlocked-crate')}Guarantee supply here</button>
    <button type="button" data-act="ban">${icon('crossed-export')}Ban export from ${esc(m.name)}</button>
    <button type="button" data-open="market" data-args="${esc(JSON.stringify({ good: g }))}">${icon('market')}See ${esc(goodName(tables, g))} in the market</button>
    ${bt ? `<button type="button" data-build-direct="${directArgs(bt, m.sid)}" title="${esc(`Queue one level of ${btName} in ${m.name}: more ${goodName(tables, g)} made here`)}">${icon('crane')}Build ${esc(btName)} in ${esc(m.name)}</button>` : ''}
    <label>${icon('treasury')}Store order a week <input type="number" min="0" step="1" value="0" data-field="qty" aria-label="store order, units a week"></label>
    <button type="button" data-act="store">${icon('check')}Set store order</button>
    <small>${icon('info')}Click a row below to pick its good. Orders last 26 weeks and are confirmed first; cancel them in Trade, under Trade orders. A store order of 0 removes it.</small></div>`;
}

/**
 * mixBar(parts) -> the bible s.12 per-state profession-mix bar: one segment per profession (--pf-N colour), width = share of
 * heads, labelled in its title; a legend line names the three largest. '' when no heads are known.
 */
export function mixBar(parts) {
  const ok = parts.filter((x) => Number.isFinite(x.h) && x.h > 0), tot = ok.reduce((a, x) => a + x.h, 0);
  if (!(tot > 0)) return '';
  const seg = ok.map((x) => `<span style="flex:${(x.h / tot).toFixed(4)};background:var(--pf-${x.p})" title="${esc(x.name)}: ${Math.round(100 * x.h / tot)}%"></span>`).join('');
  const sorted = [...ok].sort((a, b) => b.h - a.h), restPct = Math.round(100 * sorted.slice(3).reduce((t, x) => t + x.h, 0) / tot);
  const top = sorted.slice(0, 3).map((x) => `<span class="pf" style="--pf:var(--pf-${x.p})">■ ${esc(x.name)} ${Math.round(100 * x.h / tot)}%</span>`).join(' · ')
    + (sorted.length > 3 && restPct >= 1 ? ` · <span class="sv-mixo">${sorted.length - 3} others ${restPct}%</span>` : '');
  return `<div class="sv-mix" role="img" aria-label="profession mix">${seg}</div><p class="sv-mixl">${top}</p>`;
}

function workforce(store, tables, m, d = null) {
  const A = A_(store), s = m.s, prof = store.static.ids.professions ?? [], nP = prof.length;
  const fields = ['pHead', 'pJobless', 'pWage', 'pRealWage', 'pOpen', 'pLiteracy'];
  const plots = !!A.pOnPlot, levels = !!A.pWl;   // P10: on family plots beside jobless; living-standard level 0..99
  if (!nP || fields.every((f) => !A[f])) return `<p>${notYet('workforce (P4 labour)')}</p>`;
  const prow = (pid) => tables?.professions?.rows?.find((r) => r.id === pid);
  const sub = (i, pid) => `<div class="sv-sub">${plots ? value(A.pOnPlot?.[i], 'heads', { icon: 'plot', explain: `plots:${m.sid}` }) : ''}${levels ? value(A.pWl?.[i], 'qty', { icon: 'level', explain: `needs:${m.sid}:${pid}` }) : ''}${value(A.pLiteracy?.[i], 'pct', { icon: 'book', explain: `literacy:${m.sid}` })}</div>`;
  const rows = prof.map((pid, p) => {
    const i = s * nP + p;
    return { key: pid, cells: { p: `<span class="pf" style="--pf:var(--pf-${p})">${esc(prow(pid)?.name ?? pid)}</span>${sub(i, pid)}`,
      h: value(A.pHead?.[i], 'heads', { icon: 'people' }), j: value(A.pJobless?.[i], 'heads', { icon: null, explain: `jobless:${m.sid}` }),
      o: value(A.pOpen?.[i], 'heads', { icon: null }),
      w: `${value(A.pWage?.[i], 'money', { explain: `wage:${m.sid}:${pid}` })}<div class="sv-sub" title="real wage">${value(A.pRealWage?.[i], 'money', { explain: `realwage:${m.sid}:${pid}` })}</div>` } };
  });
  // bible s.4 Workforce tab: the "short of" list by the Workforce screen's own rule (shortages(): openings over the
  // unemployed here, peasants on plots counted for jobs that need no schooling), each with what the profession needs,
  // the building that trains it, and the latest noted monthly inflow
  const names = (store.static.ids.states ?? []).map((id, k) => tables?.states?.rows?.[k]?.name ?? id);
  const list = prof.map((pid, p) => ({ p, id: pid, name: prow(pid)?.name ?? pid, education: prow(pid)?.education ?? '', open: A.pOpen?.[s * nP + p] ?? 0, jobless: A.pJobless?.[s * nP + p] ?? 0 }));
  let hireable = 0;
  if (A.pOnPlot) for (let p = 0; p < nP; p++) hireable += A.pOnPlot[s * nP + p] || 0;
  const sh = m.own && A.pOpen && A.pJobless ? shortages(list, A.pOpen, A.pJobless, store.static, [s], names, nP, hireable) : { short: [], covered: [] };
  const mv = (d?.moves ?? []).filter((x) => x.amount >= 0.05 && x.from && x.to);
  const schoolsBtn = (label) => `<button type="button" data-open="money" data-args='${esc(JSON.stringify({ tab: 'budget', highlight: 'schools' }))}'>${icon('book', { size: 13 })}${label}</button>`;   // the Schools institution (core/progress/schools.js) is set in the budget
  const plan = (type, label) => `<button type="button" data-open="planner" data-args='${esc(JSON.stringify({ type, plan: true, state: m.sid }))}'>${icon('crane', { size: 13 })}${label}</button>`;
  const lever = (edu) => (/university/i.test(edu) ? plan('university', 'Build a university') : /apprenticeship|trade school/i.test(edu) ? plan('trade_school', 'Build a trade school') : /literate/i.test(edu) ? schoolsBtn('Raise Schools level') : '');
  const need = (edu) => { const t = String(edu).replace(/^none;?\s*/, ''); return t ? `Needs ${t}` : 'No schooling needed'; };
  const shortRow = (x) => {
    const join = mv.filter((y) => y.to === x.id).reduce((t, y) => t + y.amount, 0);
    return `<li class="sv-sh" style="--pf:var(--pf-${x.p})"><div class="sv-sh-h"><b>${esc(x.name)}</b><span class="tn tn-warn">short of ${esc(kHeads(x.gap))}</span>`
      + `<button type="button" class="lk" data-open="workforce" data-args='${esc(JSON.stringify({ prof: x.id, state: m.sid }))}' title="${esc(`Open Workforce on ${x.name} here`)}">${icon('worker', { size: 13 })}Workers</button></div>`
      + `<div class="sv-sh-f">${esc(kHeads(x.open))} jobs open · ${esc(kHeads(x.jobless ?? 0))} to fill them here${x.peasants ? ' (peasants included)' : ''} · ${x.near ? `nearest unemployed in ${esc(x.near.name)} (${esc(kHeads(x.near.jobless))})` : 'none unemployed in any state'}</div>`
      + `<div class="sv-sh-n"><span>${icon('book', { size: 13 })}${esc(need(x.education))}</span>${join >= 0.05 ? `<span class="sv-sh-j">+${esc(num(join, 1))}k a month joining</span>` : ''}${lever(x.education)}</div></li>`;
  };
  const coveredOpen = sh.covered.reduce((t, x) => t + (x.open ?? 0), 0);
  const shortHtml = (sh.short.length ? `<div class="sect-h">${icon('warning')}Short of workers</div><ul class="sv-short">${sh.short.map(shortRow).join('')}</ul>` : '')
    + (sh.covered.length ? `<p class="sv-key" title="${esc(sh.covered.map((x) => `${x.name}: ${kHeads(x.open)} jobs open`).join('; '))}">${icon('info', { size: 13 })}${esc(kHeads(coveredOpen))} more jobs open; peasants here can fill them</p>` : '');
  const acts = !m.own ? '' : `<p class="sv-wacts">${icon('book')}Train workers: ${schoolsBtn('Schools')}${plan('trade_school', 'Trade school')}<button type="button" data-open="laws">${icon('laws', { size: 13 })}Laws</button></p>`;
  const movesHtml = mv.length ? `<div class="sect-h" title="Thousands a month, as last noted">${icon('migration')}Moves between professions</div><ul class="sv-short">${mv.slice(0, 5).map((x) => `<li><b class="mv">+${esc(num(x.amount, 1))}k</b><span>a month: ${esc(prow(x.from)?.name ?? x.from)} → ${esc(prow(x.to)?.name ?? x.to)} <small>(week ${esc(String(x.week))})</small></span></li>`).join('')}</ul>` : '';
  const key = `<p class="sv-key" title="The figures under each profession name">${plots ? `${icon('plot', { size: 13 })}subsistence farming · ` : ''}${levels ? `${icon('level', { size: 13 })}standard of living · ` : ''}${icon('book', { size: 13 })}literacy</p>`;
  return mixBar(prof.map((pid, p) => ({ p, name: prow(pid)?.name ?? pid, h: A.pHead?.[s * nP + p] })))
    + shortHtml + acts + movesHtml + key + table({ cls: 'sv-wf', cols: [{ key: 'p', label: 'Profession', sort: true }, { key: 'h', label: 'People', num: true, sort: true }, { key: 'j', label: 'Unemployed', num: true, sort: true },
      { key: 'o', label: 'Open jobs', num: true, sort: true }, { key: 'w', label: 'Wage', title: 'Wage a week; the real wage below', num: true, sort: true }], rows, sortId: 'state-workforce' });
}

const PEOPLE = [
  ['fed', 'Fed (staple filled)', 'grain', 'pct', 'fed'], ['jobless', 'Unemployed', 'worker', 'heads', 'jobless'], ['onPlot', 'In subsistence farming', 'plot', 'heads', 'plots'],   // night 3: heads, not bare thousands
  ['literacy', 'Literacy', 'book', 'pct', 'literacy'],
  ['disease', 'Cholera (weeks left)', 'warning', 'weeks', 'disease'], ['births', 'Births last month', 'people', 'heads', null], ['deaths', 'Deaths last month', 'people', 'heads', 'deaths'],
  ['migIn', 'Moved in last month', 'migration', 'heads', 'migration'], ['migOut', 'Moved out last month', 'migration', 'heads', 'migration'],
  ['cityShare', 'Living in towns', 'building', 'pct', null], ['rent', 'Rent (lodging price)', 'coin', 'money', 'rent'], ['housing', 'Housing places', 'state', 'heads', null],
  ['hhCash', 'Pops\' cash', 'coin', 'money', null],
];

/** ratesHtml(A, s, nP, sid) -> bible s.4 People and city "births, deaths, migration per thousand (3 bars)": last month's
 *  counts x 12 over the people, in per mille a year; bars scaled to 60 per mille. '' before the first month. Night 3. */
export function ratesHtml(A, s, nP, sid) {
  let pop = 0;
  if (A.pHead && nP) for (let p = 0; p < nP; p++) pop += A.pHead[s * nP + p] || 0;
  if (!(pop > 0) || !ok(A.births?.[s]) || !ok(A.deaths?.[s])) return '';
  if (!(A.births[s] > 0) && !(A.deaths[s] > 0)) return '';   // no month counted yet (week 1): not a real zero
  const r = (x) => (1000 * 12 * x) / pop;
  const mig = ok(A.migIn?.[s]) && ok(A.migOut?.[s]) ? r(A.migIn[s] - A.migOut[s]) : null;
  const bar = (label, ic, v, tone, ex) => {
    const w = Math.min(100, (Math.abs(v) / 60) * 100);
    return `<div class="sv-rate"><span>${icon(ic, { size: 14 })}${esc(label)}</span><i class="sv-rbar ${tone}"><b style="width:${w.toFixed(1)}%"></b></i>`
      + `<span class="num${ex ? ' ex' : ''}"${ex ? ` data-explain="${esc(ex)}" tabindex="0"` : ''}>${v > 0 && label === 'Net migration' ? '+' : v < 0 ? '−' : ''}${esc(num(Math.abs(v), 1))}‰</span></div>`;
  };
  return `<div class="sv-rates" title="a year, per 1,000 people, from last month">${bar('Births', 'people', r(A.births[s]), 'pos', null)}${bar('Deaths', 'people', r(A.deaths[s]), 'neg', `deaths:${sid}`)}`
    + `${mig == null ? '' : bar('Net migration', 'migration', mig, mig >= 0 ? 'pos' : 'neg', `migration:${sid}`)}</div>`;
}

function people(store, tables, m) {
  const A = A_(store), s = m.s;
  return ratesHtml(A, s, store.static?.ids?.professions?.length ?? 0, m.sid) + `<div class="sv-in">${PEOPLE.map(([f, label, ic, unit, ex]) => kv(ic, label, value(A[f]?.[s], unit, { icon: unit === 'money' ? 'coin' : ic, explain: ex ? `${ex}:${m.sid}` : null }))).join('')}</div>`;
}

/** statusChips(i, A) -> closed / mothballed / idle (warn + timer, use explain) / short of inputs (B arrays). */
/** bandOf(price, base) -> the price band chip (cheap … dear) from price ÷ base; '' when either is missing. Night 3. */
const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
export const bandOf = (price, base) => (ok(price) && ok(base) && base > 0 ? bandChip(price / base) : '');

export function statusChips(A, i, bid) {
  if (A.bClosed?.[i]) return chip('neg', 'closed', { icon: 'cross' });
  const out = [];
  if (A.bMothballed?.[i]) out.push(chip('info', 'mothballed', { icon: 'gear-idle' }));
  const run = A.bRun?.[i];
  if (ok(run) && run < 1 && (A.bBuilt?.[i] ?? 0) > 0) out.push(chip('warn', `idle ${pct(1 - run)}`, { icon: 'timer', explain: `buse:${bid}` }));
  if (A.bShort?.[i]) out.push(chip('warn', 'short of inputs', { icon: 'gear-short', explain: `buse:${bid}` }));
  return out.join(' ') || chip('pos', 'running', { icon: 'gear-run' });
}

/** buildingsUi: the Buildings tab's filters (the Buildings panel's Group, Sector, Owners, Status rows; V3 has none on this tab, Raymond
 *  asked for them, 18 Dec 2026), its fold, the sort and the shut groups (kept for the session). */
export const buildingsUi = { open: new Set(), shut: new Set(), group: 'all', sector: 'all', owner: 'all', status: 'all', filters: true, sort: null };   // sort: { key, dir } | null = sector order
const B_FILTERS = ['group', 'sector', 'owner', 'status'];   // sort: { key, dir } | null = sector order
const B_SORTS = [['name', 'Name', (x) => x.t.name], ['levels', 'Levels', (x) => x.it.levels], ['profit', 'Profit', (x) => x.it.profit],
  ['perw', '£ / worker', (x) => (ok(x.it.profit) && ok(x.it.emp) && x.it.emp > 0 ? x.it.profit / x.it.emp : null)], ['staff', 'Staff', (x) => x.it.emp]];
/** sortPairs(pairs, sort) -> [{t, it}] ordered by the chosen key (dir 1 high to low for numbers, A to Z for names; -1 reverses); missing values last. */
export function sortPairs(pairs, sort) {
  const d = B_SORTS.find((x) => x[0] === sort?.key);
  if (!d) return pairs;
  const f = d[2], sg = sort.dir === -1 ? -1 : 1;
  return [...pairs].sort((a, b) => {
    const x = f(a), y = f(b), nx = x == null || (typeof x === 'number' && !Number.isFinite(x)), ny = y == null || (typeof y === 'number' && !Number.isFinite(y));
    if (nx || ny) return nx === ny ? 0 : nx ? 1 : -1;
    return sg * (typeof x === 'string' ? x.localeCompare(y) : y - x);
  });
}

// ---- V3-style Buildings tab: urban strip, grid of building cards, "+" card, footer strip
const BG_ORDER = [['land', 'Agriculture and land'], ['mines', 'Mines, quarries and kilns'], ['works', 'Works and factories'], ['transport', 'Transport'], ['public', 'Public and state buildings']];
const plannerBtn = (cls, html, title, args, off) => `<button type="button" class="${cls}"${off ? ' disabled' : ` data-open="planner" data-args="${esc(JSON.stringify(args))}"`} title="${esc(title)}">${html}</button>`;
const arrowMoney = (v, ex) => (ok(v) ? `<span class="num ex ${v < 0 ? 'pf-neg' : 'pf-pos'}"${ex ? ` data-explain="${esc(ex)}" tabindex="0"` : ''}>${v < 0 ? '▼' : '▲'}${esc(money(Math.abs(v)))}</span>` : `<span class="na">—</span>`);

/** bThumb(type, size, label) -> the painted building tile (96 px art for a crisp tile) or the plain glyph. */
function bThumb(type, size, label) {
  const a = buildingArt(type);
  let h = icon(a, { size, label });
  if (a.startsWith('b-')) h = h.replace(/ srcset="[^"]*"/, '').replace(/src="([^"]*)-48\.webp"/, 'src="$1-96.webp"');
  return h;
}

/** lvBadge(built, queued) -> Victoria 3's level count on a building picture: levels built, then "/ levels queued or under construction" (dim). */
const lvBadge = (built, q) => `${esc(built)}${q > 0 ? `<small>/${esc(num(q, q < 10 && q !== Math.trunc(q) ? 1 : 0))}</small>` : ''}`;

/** v3Money(v, ex) -> Victoria 3's card figure: "£ 30.9", green when positive, red when negative, no arrow. */
const v3Money = (v, ex) => (ok(v) ? `<span class="num ${v < 0 ? 'pf-neg' : 'pf-pos'}"${ex ? ` data-explain="${esc(ex)}" tabindex="0"` : ''}>£ ${esc(money(Math.abs(v)).replace(/^£/, ''))}</span>` : `<span class="na">—</span>`);

/** siteCard(t, it, ctx) -> one Victoria 3 state-panel card: name tab; square picture with levels top-left, profit top-right, round
 *  method plates down the right edge and a status pill at its foot; an inset box with income and expenses and a round "+"; the staff bar. */
function siteCard(t, it, { A, own, under, known, site }) {
  const lvl = ok(it.levels) ? num(it.levels, it.levels < 10 && it.levels !== Math.trunc(it.levels) ? 1 : 0) : '—';
  const badge = lvBadge(lvl, under);
  const emp = it.emp, need = it.need, hasStaff = ok(emp) && ok(need) && need > 0;
  const fill = hasStaff ? Math.max(0, Math.min(1, emp / need)) : ok(it.run) ? it.run : 0;
  const perW = ok(it.profit) && ok(emp) && emp > 0 ? it.profit / (emp * 1000) : null;
  const inc = A.bRevenue?.[it.i], exp = ok(A.bWages?.[it.i]) ? (A.bWages[it.i] ?? 0) + (A.bInputs?.[it.i] ?? 0) : null;
  const m = t.all?.find((q) => q.id === it.technique);
  const ms = site?.pms?.length ? pmPlates(site.pms, { size: 18, count: false })   // V3: one plate per method group
    : m ? `<span class="pms"><span class="pm" title="${esc(m.name)} (production method in use)">${icon(m.pm ?? m.art, { size: 18, label: m.name })}</span></span>` : '';
  const empTxt = hasStaff ? (emp >= need * 0.995 ? kHeads(emp) : `${kHeads(emp)} / ${kHeads(need)}`) : it.plot ? 'family plots' : '—';
  const off = !own || t.type === 'plots' || !t.domestic;
  const why = !own ? 'foreign state: you cannot build here' : t.type === 'plots' ? 'subsistence farming grows by itself' : `Build one more ${t.name} level in ${it.stateName}`;
  const mark = it.closed ? 'closed' : it.mothballed ? 'mothballed' : it.strike ? 'on strike' : it.short ? 'short of inputs' : '';
  const plus = off ? plannerBtn('bc-plus', '+', why, { type: t.type, state: it.sid, plan: true }, off)
    : `<button type="button" class="bc-plus" data-build-direct="${esc(JSON.stringify({ type: t.type, state: it.sid }))}" title="Build one more level here">+</button>`;
  return `<div class="bc${it.closed ? ' closed' : ''}" data-b="${esc(it.id)}">`
    + `<span class="bc-h" title="${esc(t.name)}">${esc(t.name)}</span>`
    + `<button type="button" class="bc-card" data-open-building="${esc(it.id)}" title="open the ${esc(t.name)} page${mark ? ` (${mark})` : ''}">`
    + `<span class="bc-art">${bThumb(t.type, 96, t.name)}<b class="bc-lv" data-explain="buse:${esc(it.id)}">${badge}</b>`
    + `<span class="bc-pf" title="profit this week${perW == null ? '' : `; ${money(perW)} a worker`}">${v3Money(it.profit, `bprofit:${it.id}`)}</span>`
    + `<span class="bc-ms">${ms}</span>${mark ? `<i class="bc-st">${esc(mark)}</i>` : ''}</span></button>`
    + `<div class="bc-ie"><span class="bc-iev"><span class="pf-pos" title="income this week">£ +${esc(ok(inc) ? money(inc).replace(/^£/, '') : '—')}</span>`
    + `<span class="pf-neg" title="expenses this week: wages and inputs">£ ${MINUS}${esc(exp == null ? '—' : money(exp).replace(/^£/, ''))}</span></span>${plus}</div>`
    + `<span class="bc-bar" data-explain="bstaff:${esc(it.id)}" title="staff employed / needed"><i style="width:${(fill * 100).toFixed(1)}%"></i><b>${esc(empTxt)}</b></span></div>`;
}

/** newCard(type, name, x) -> a card for a building not yet open in this state (its first levels under way or queued): V3 shows it greyed with
 *  its progress. x: { size, frac?, weeks?, stall?, place? }. Its id is 'new:<type>' (args.building of a link to it, kit/buildlink.js). */
function newCard(type, name, x, sid) {
  const f = ok(x.frac) ? Math.max(0, Math.min(1, x.frac)) : 0;
  const txt = x.place != null && !ok(x.frac) ? 'waiting in the construction queue' : x.stall > 0 ? `stalled ${num(x.stall)} wk` : `${pct(f)} built${ok(x.weeks) ? ` · ${num(x.weeks)} wk` : ''}`;
  return `<div class="bc bc-new" data-b="new:${esc(type)}">`
    + `<span class="bc-h" title="${esc(name)}">${esc(name)}</span>`
    + `<button type="button" class="bc-card" data-open="building" data-args="${esc(JSON.stringify({ building: `new:${type}@${sid}` }))}" title="${esc(name)}: being built here. Open its page">`
    + `<span class="bc-art">${bThumb(type, 96, name)}<b class="bc-lv" title="0 levels built / ${esc(num(x.size))} queued or under construction">${lvBadge('0', x.size)}</b>`
    + `<span class="bc-ms"></span><i class="bc-st">${icon('crane', { size: 12 })}being built</i></span></button>`
    + `<span class="bc-bar bc-bar-new" title="work done on its first levels"><i style="width:${(f * 100).toFixed(1)}%"></i><b>${esc(txt)}</b></span></div>`;
}

/** urbanRow(t, it, ctx) -> one compact line of the Urban strip: icon, name, level, profit, staff. */
function urbanRow(t, it, { under }) {
  const lvl = ok(it.levels) ? num(it.levels, it.levels < 10 && it.levels !== Math.trunc(it.levels) ? 1 : 0) : '—';
  return `<button type="button" class="ub" data-open-building="${esc(it.id)}" title="open the ${esc(t.name)} page">${icon(`b-${t.type}`, { size: 26, label: t.name })}<span class="ub-n">${esc(t.name)} <small>size:</small> <b class="ub-l" title="levels built${under > 0 ? ` / ${num(under)} queued or under construction` : ''}">${lvBadge(lvl, under)}</b></span>`
    + `<span></span>${v3Money(it.profit, `bprofit:${it.id}`)}`
    + `<span class="ub-s" title="staff employed / needed">${icon('worker', { size: 13 })}${esc(ok(it.emp) && ok(it.need) && it.need > 0 ? `${kHeads(it.emp)} / ${kHeads(it.need)}` : '—')}</span></button>`;
}

/** arableRow(tables, m, A, it) -> V3's Agriculture head row: undeveloped arable land (free levels), peasants' income, plot jobs worked. */
function arableRow(tables, m, A, it) {
  const N = tables?.states?.rows?.find((r) => r.id === m.sid)?.slots?.arable, used = A.arableUsed?.[m.s];
  const free = Number.isFinite(N) && ok(used) ? Math.max(0, N - used) : null;
  return `<button type="button" class="ub ub-arable" data-open-building="${esc(it.id)}" title="peasant plots on the arable land no farm, plantation or ranch holds">${icon('b-plots', { size: 26, label: 'Undeveloped arable land' })}`
    + `<span class="ub-n">Undeveloped arable land: <b class="num">${free == null ? '—' : esc(num(free, free < 10 ? 1 : 0))}</b></span>`
    + arrowMoney(it.profit, `bprofit:${it.id}`)
    + `<span class="ub-s" title="peasants working the plots">${icon('worker', { size: 13 })}${value(A.onPlot?.[m.s], 'heads', { icon: null, explain: `plots:${m.sid}` })}</span><span></span></button>`;
}

function buildings(store, tables, m) {
  const A = A_(store), model = registryModel(store, tables, m.me, { state: m.s });
  const known = knownOf(store, m.me);
  const sites = detail?.index === m.s ? detail.sites ?? [] : [];
  const underBy = new Map();   // type -> levels queued or under construction here, method switches left out (shown on its first card)
  for (const x of [...sites.filter((y) => !y.retool), ...(detail?.index === m.s ? detail.queued ?? [] : [])]) underBy.set(x.type, (underBy.get(x.type) ?? 0) + (ok(x.size) ? x.size : 0));
  const taken = new Set(), take = (type) => { if (taken.has(type)) return 0; taken.add(type); return underBy.get(type) ?? 0; };
  const types = model.sectors.flatMap((s) => s.types);
  let emp = 0, any = false;
  for (const t of types) for (const it of t.items) if (ok(it.emp)) { emp += it.emp; any = true; }
  const ctx = { A, own: m.own, known };
  // Victoria 3's sections (gui/states_panel_buildings.gui): Urban Buildings (town services as rows, then works), Resource
  // (capped rural: mines, timber, fish), Agriculture (undeveloped arable land row, then buildings on arable land), Development.
  const sec = (id) => model.sectors.find((x) => x.id === id)?.types ?? [];
  const pairsOf = (ts) => ts.flatMap((t) => t.items.map((it) => ({ t, it, under: take(t.type) })));
  const card = (x) => siteCard(x.t, x.it, { ...ctx, under: x.under, site: byId.get(String(x.it.id)) });
  const all = siteModel(store, tables, m.me, { state: m.s, any: true }), byId = new Map(all.map((x) => [String(x.id), x]));
  const town = sec('town'), land = sec('land');
  const plots = land.filter((t) => t.type === 'plots'), farms = land.filter((t) => t.type !== 'plots' && isArable(t.type));
  const res = [...sec('mines'), ...land.filter((t) => t.type !== 'plots' && !isArable(t.type))];
  const grid = (ps) => (ps.length ? `<div class="bgrid">${ps.map(card).join('')}</div>` : '');
  const count = (ts) => `<small>${esc(num(ts.reduce((a, t) => a + t.n, 0)))}</small>`;
  const vsect = (key, ic, title, ts, head = '') => { const ps = pairsOf(ts); return ps.length || head ? sect(`b-${key}`, ic, title, head + grid(ps), count(ts)) : ''; };
  const urbanTs = [...town, ...sec('works')];
  const urbanHtml = urbanTs.length ? sect('b-urban', 'building', 'Urban Buildings', pairsOf(town).map((x) => urbanRow(x.t, x.it, { under: x.under })).join('') + grid(pairsOf(sec('works'))), count(urbanTs)) : '';
  const groups = urbanHtml + vsect('res', 'g-raw', 'Resource', res)
    + vsect('agri', 'grain', 'Agriculture', farms, pairsOf(plots).map((x) => arableRow(tables, m, A, x.it)).join(''))
    + vsect('dev', 'rail', 'Development', [...sec('transport'), ...sec('public')]);
  // buildings not yet open here: their first levels under way or queued (no building record until a level is finished)
  const have = new Set(types.map((t) => t.type)), fresh = new Map();
  for (const x of [...sites, ...(detail?.index === m.s ? detail.queued ?? [] : [])]) {
    if (have.has(x.type)) continue;
    const c = fresh.get(x.type);
    if (!c) fresh.set(x.type, { ...x }); else { c.size += x.size ?? 0; if (ok(x.frac)) c.frac = Math.max(c.frac ?? 0, x.frac); }
  }
  const nm = (t) => typeName(tables, t);
  const freshHtml = fresh.size ? `<div class="bg-cap">Being built</div>` + [...fresh].map(([t, x]) => newCard(t, nm(t), x, m.sid)).join('') : '';
  // "+" card: how many building types can be built here
  const rows = tables?.buildings?.rows ?? [];
  const buildable = rows.filter((r) => r.id !== 'plots' && !r.public && !/^Public/.test(r.group ?? '')).length;
  const addCard = m.own ? `<div class="bc bc-add">${plannerBtn('bc-addb', `<span class="plus">+</span><b>${esc(num(buildable))}</b><small>building types</small>`, `Open the planner for ${m.name}: ${buildable} building types can be built here`, { state: m.sid, plan: true }, false)}</div>` : '';
  const more = freshHtml || addCard ? `<div class="bgrid">${freshHtml}${addCard}</div>` : '';
  const body = groups || more ? groups + more : `<div class="empty">${icon('building', { size: 28 })}No buildings in this state</div>`;
  // footer: V3's bottom strip
  const jl = A.jobless?.[m.s], sh = joblessShare(jl, A.labour?.[m.s]), inf = infraUse(store, tables, m.s);
  const fcell = (ic, label, html) => `<span class="bf-c" title="${esc(label)}">${icon(ic, { size: 16 })}<small>${esc(label)}</small>${html}</span>`;
  const foot = `<div class="bfoot">`
    + fcell('worker', 'Jobseekers', ok(jl) ? `<span class="num ex" data-explain="jobless:${esc(m.sid)}" tabindex="0">${esc(kHeads(jl))}</span>` : notYet())
    + fcell('plot', 'Peasants', value(A.onPlot?.[m.s], 'heads', { icon: null, explain: `plots:${m.sid}` }))
    + fcell('rail', 'Infrastructure', inf ? `<span class="num" title="Transport works here (${esc(num(inf.n))} buildings, ${esc(num(inf.levels, 1))} levels): share of their capacity in use">${esc(pct(inf.used))}</span>` : `<span class="na" title="No railway, port or wagon yard built here">—</span>`)
    + fcell('hard-hat', 'Unemployed', sh !== undefined ? `<span class="num ex" data-explain="jobless:${esc(m.sid)}" tabindex="0">${esc(pct(sh))}</span>` : notYet())
    + (binding && m.own ? bindingChipHtml(binding) : '') + `</div>`;
  return body + foot;
}

function land(store, tables, m, detail) {
  const A = A_(store);
  const row = tables?.states?.rows?.find((r) => r.id === m.sid) ?? {};
  const allowed = Array.isArray(row.allowed) ? row.allowed : [];
  // night 3: deposits are [{ good, known, total, kind, reserve }] (the map rows); the old object read printed "0". Only the
  // known levels show: a deposit with known 0 is hidden until surveyed (bible s.3.1 Resources "where hidden").
  const depList = Array.isArray(row.deposits) ? row.deposits.filter((d) => d && d.known > 0)
    : row.deposits && typeof row.deposits === 'object' ? Object.keys(row.deposits).filter((k) => row.deposits[k]).map((k) => ({ good: k, known: null })) : [];
  let sites = `<p class="na">${icon('timer')}loading…</p>`;
  if (detail?.sites) {
    sites = table({ cols: [{ key: 't', label: 'Project', icon: 'crane' }, { key: 'z', label: 'Size', icon: 'gear-run', num: true }, { key: 'f', label: 'Work done', icon: 'hard-hat' },
      { key: 'w', label: 'Build time', icon: 'timer', num: true }, { key: 's', label: 'Status', icon: 'info' }],
    rows: [...detail.sites.map((x) => ({ key: String(x.id), cells: {
      t: `${icon(`b-${x.type}`, { label: x.type })}${esc(typeName(tables, x.type))}`,
      z: value(x.size, 'qty', { icon: 'gear-run' }), f: `${pctBar(x.frac)} ${value(x.frac, 'pct', { icon: 'hard-hat' })}`,
      w: value(x.weeks, 'weeks'), s: x.stall > 0 ? chip('warn', `stalled ${num(x.stall)} wk`, { icon: 'timer' }) : chip('pos', 'building', { icon: 'crane' }) } })),
    // night 3: projects still waiting in the State works queue (no site yet)
    ...(detail.queued ?? []).map((x) => ({ key: String(x.id), cells: {
      t: `${icon(`b-${x.type}`, { label: x.type })}${esc(typeName(tables, x.type))}`,
      z: value(x.size, 'qty', { icon: 'gear-run' }), f: '', w: '',
      s: chip('warn', `queued, ${ordinal(x.place)} for government construction money`, { icon: 'timer' }) } }))],
    empty: 'Nothing being built here' });
  }
  const nW = A.works ? A.works[m.n] : undefined;
  const works = m.n < 0 ? '' : nW === undefined ? notYet('government construction') : nW ? chip('info', 'Government construction on', { icon: 'shovel-rail' }) : `<span class="num">${icon('shovel-rail')}off</span>`;
  return `<div class="sv-cols"><div class="sv-sect"><div class="sect-h">${icon('terrain')}Land</div><div class="sv-in">`
    + kv('terrain', 'Terrain', row.terrain ? `<span>${esc(row.terrain)}</span>` : notYet())
    + landFactsHtml(row, detail?.harvest ?? null)
    + kv('g-raw', 'Deposits', depList.length ? depList.map((d) => `${goodChip(d.good, goodName(tables, d.good))}${d.known != null ? ` <small>${esc(num(d.known, 0))} level${d.known === 1 ? '' : 's'} known</small>` : ''}`).join(' ') : `<span>${icon('info')}none known</span>`)
    + kv('building', 'Can only be built here', allowed.length ? allowed.map((b) => `${icon(`b-${b}`, { label: b })}${esc(b)}`).join(', ') : `<span>${icon('info')}none</span>`)
    + kv('shovel-rail', 'Government construction', works)
    + landLevelsHtml(store, tables, m, A)
    + `</div></div>${sect('mood', 'unrest', 'Radicals and Loyalists', stateMoodHtml(stateMood(A, store.static?.ids?.states?.indexOf(m.sid) ?? -1, store.static?.ids?.professions?.length ?? 0), m.sid))}${sect('sites', 'crane', 'Being built', sites, detail?.sites ? `<small>${num(detail.sites.length + (detail.queued?.length ?? 0))}</small>` : '')}</div>`;
}

// night 3: bible s.4 Land tab "fertility 0.7–1.3×, climate, harvest ×": the map row's climate, fertility and risks, and
// this year's harvest from the state detail. Pure.
const OUTLOOK = { '-1': ['neg', 'poor outlook', 'down-arrow'], 0: ['neutral', 'fair outlook', 'info'], 1: ['pos', 'good outlook', 'up-arrow'] };
const DISASTER = ['', 'flood', 'drought', 'frost'];
const RISK_WORD = ['', 'some', 'high'];
/**
 * landLevelsHtml(store, tables, m, A) -> bible s.4 Land and works: the arable land (arableHtml) and the transport works built here (railway, port, wagon yard levels). Levees,
 * irrigation and canals are not building types in this build, so they are not listed.
 */
export function landLevelsHtml(store, tables, m, A) {
  const s = store.static?.ids?.states?.indexOf(m.sid) ?? -1, list = store.lists?.buildings ?? [];
  if (s < 0 || !A.bBuilt) return '';
  const rows = tables?.buildings?.rows ?? [], rowOf = (t) => rows.find((r) => r.id === t);
  const transport = [];
  list.forEach((b, i) => {
    if (b.state !== s || b.into != null) return;
    const lv = levelsAt(A, b, i), r = rowOf(b.type);
    if (b.type === 'plots' || b.plot) return;
    if (r?.group === 'Transport' && lv > 0) transport.push({ type: b.type, name: r.name ?? b.type, lv, run: A.bRun?.[i] });
  });
  return arableHtml(tables, m, A, s)
    + kv('rail', 'Transport', transport.length ? transport.map((x) => `${icon(`b-${x.type}`, { label: x.name })}${esc(x.name)} <b>${esc(num(x.lv, x.lv < 0.1 ? 2 : 1))}</b>${ok(x.run) && x.run < 0.995 ? ` <small class="tn tn-warn">${esc(pct(1 - x.run))} idle</small>` : ''}`).join(' · ') : `<span>${icon('info')}none built</span>`);
}

/**
 * arableHtml(tables, m, A, s) -> arable land as in Victoria 3 (core/map/land.js): levels held by farms, plantations and
 * livestock (sites included) out of the state's pool, the free levels as peasant plot jobs and how many are worked (the
 * peasants past them are unemployed), and the crops the climate grows. Every number opens the plot explanation.
 */
export function arableHtml(tables, m, A, s) {
  const row = tables?.states?.rows?.find((r) => r.id === m.sid) ?? {}, N = row.slots?.arable;
  if (!Number.isFinite(N)) return '';
  const used = A.arableUsed?.[s], jobs = A.plotJobs?.[s], work = A.plotWork?.[s], ex = `plots:${m.sid}`;
  const full = ok(used) && used >= N - 1e-6;
  const usedTxt = ok(used) ? exn(ex, `${esc(num(used, used < 10 ? 1 : 0))} of ${esc(num(N, 0))} levels`) : notYet();
  const free = ok(used) ? Math.max(0, N - used) : null;
  const plotTxt = ok(jobs) ? `${exn(ex, esc(kHeads(jobs)))} peasant plot jobs${ok(work) && jobs > 0 ? `, ${esc(pct(Math.min(1, work / jobs)))} worked` : ''}` : '';
  const crops = Array.isArray(row.crops) ? row.crops : [];
  return kv('plot', 'Arable land', `<span title="one pool shared by farms, plantations, vineyards and livestock; every level they leave is peasant plot land, so a new farm level takes plot jobs">${usedTxt} farmed${full ? ` ${chip('warn', 'full', { icon: 'lock' })}` : ''}</span>`)
    + kv('plot', 'Free for peasants', free == null ? notYet() : `<span>${esc(num(free, free < 10 ? 1 : 0))} levels · ${plotTxt}</span>`)
    + kv('grain', 'Crops', `<span>grain${crops.length ? `, ${crops.map(esc).join(', ')}` : ''}</span>`);
}

export function landFactsHtml(row = {}, harvest = null) {
  const x = (v) => `×${num(v, 2)}`;
  const toned = (v, lo = 0.95, hi = 1.05) => (v < lo ? chip('neg', x(v), { icon: 'down-arrow' }) : v > hi ? chip('pos', x(v), { icon: 'up-arrow' }) : `<span class="num">${esc(x(v))}</span>`);
  const risks = row.risks && typeof row.risks === 'object' ? Object.entries(row.risks).filter(([, k]) => k > 0) : [];
  let hv;
  if (!harvest) hv = notYet('harvest');
  else if (!(harvest.year >= 0)) hv = `<span>${icon('calendar')}first drawn in April</span>`;
  else {
    const o = OUTLOOK[harvest.outlook] ?? OUTLOOK[0];
    hv = `${toned(harvest.q)} ${chip(o[0], o[1], { icon: o[2] })}${harvest.disaster > 0 ? ` ${chip('neg', DISASTER[harvest.disaster] ?? 'disaster', { icon: 'warning' })}` : ''}`;
  }
  return kv('sun', 'Climate', row.climate ? `<span>${esc(row.climate)}</span>` : notYet())
    + kv('grain', 'Fertility (farm output)', Number.isFinite(row.fertility) ? toned(row.fertility) : notYet())
    + kv('grain', `Harvest${harvest?.year >= 0 ? ` ${harvest.year}` : ''}`, hv)
    + kv('warning', 'Weather risks', risks.length ? risks.map(([k, v]) => chip(v > 1 ? 'warn' : 'neutral', `${k}: ${RISK_WORD[v] ?? v}`, { icon: 'warning' })).join(' ') : `<span>${icon('check')}none</span>`);
}

/** tabHtml(tab, store, tables, m, detail, good) -> the body of one tab. */
export function tabHtml(tab, store, tables, m, detail = null, good = null, extra = {}) {
  switch (tabOf(tab)) {
    case 'prices': return markets(store, tables, m, good);
    case 'population': return people(store, tables, m) + workforce(store, tables, m, detail);
    case 'buildings': return buildings(store, tables, m);
    case 'info': return land(store, tables, m, detail);
    default: return overview(store, tables, m, detail, extra);
  }
}

/** headHtml(m, store) -> state banner (name, capital crown, owner nation swatch + flag, own / foreign chip) and, with
 *  the store, the summary strip: people, employed, jobless, output a week (Σ building revenue), building profit, fed, unrest. */
const CLAIM_NO = { capital: 'their capital cannot be claimed', last_state: 'their last state cannot be claimed', pending: 'you already have a claim pending',
  cooldown: 'one claim a year', politics: 'diplomacy is not running' };
/**
 * foreignDiploHtml(m, ci) -> bible s.4 foreign-state diplomacy block: claim strength (your power ÷ theirs, bar 2×) with a
 * Press button, or "Must border your nation" behind a lock. ci = { d: claims detail, row: this state's row | null }. Pure.
 */
export function foreignDiploHtml(m, ci) {
  if (!ci) return '';
  const head = `<div class="sv-dip">${icon('flag')}<b>Claim</b> `;
  if (!ci.row) return `${head}${lockChip('Must border your nation')}</div>`;
  const r = ci.row, ok2 = Number.isFinite(r.ratio) && r.ratio >= ci.d.bar;
  const strength = `<span class="tn ${ok2 ? 'tn-pos' : 'tn-neg'}" title="your claim power ÷ theirs (with allies and guarantors); ${esc(String(ci.d.bar))}× or more takes it">strength ${Number.isFinite(r.ratio) ? esc(num(r.ratio, 2)) + '×' : '—'}</span>`;
  return `${head}${strength} ${r.code ? lockChip(CLAIM_NO[r.code] ?? r.code) : `<button type="button" data-claim="${esc(r.state)}" title="Judged at the month end: it passes only if your power is at least ${esc(String(claimInfo?.d?.bar ?? 2))}× theirs. Either way relations with them fall by 25 for 5 years, and you cannot claim again for a year.">${icon('flag')}Press claim${ok2 ? '' : ' (will fail)'}</button>`}</div>`;
}

export function headHtml(m, store = null) {
  const top = `<div class="sv-ban"><span class="sv-crest" style="--nc:${esc(m.colour ?? 'var(--line)')}">${icon(m.isCapital ? 'crown' : 'state', { size: 26, label: m.isCapital ? 'capital' : 'state' })}</span>`
    + `<div class="sv-bt"><h2>${esc(m.name)}${m.isCapital ? ` ${icon('crown', { label: 'capital' })}` : ''}</h2>`
    + `<span class="sv-nat"><i class="sw" style="background:${esc(m.colour ?? 'var(--line)')}"></i>State in ${m.nid ? `<button type="button" class="lk" data-open="diplomacy" data-args='${esc(JSON.stringify({ nation: m.nid }))}' title="open ${esc(m.nationName)} in Diplomacy">${esc(m.nationName)}</button>` : esc(m.nationName)}</span></div>`
    + (m.own ? `<span class="chip tn tn-neutral">${icon('check')}your state</span>` : lockChip('foreign: read-only')) + '</div>';
  return top;   // UI rework s.9: the Overview's stat tiles replace the old figure strip (summaryHtml stays exported)
}

/** summaryHtml(store, m) -> the strip of round-medal figures under the banner. */
export function summaryHtml(store, m) {
  const A = A_(store), s = m.s, nP = store.static?.ids?.professions?.length ?? 0;
  let people;
  if (A.pHead && nP && A.pHead.length >= (s + 1) * nP) { people = 0; for (let p = 0; p < nP; p++) people += A.pHead[s * nP + p]; }
  let emp = 0, rev = 0, prof = 0, nb = 0, any = false;
  (store.lists?.buildings ?? []).forEach((b, i) => {
    if (b.state !== s || b.into != null) return;
    nb++;
    if (ok(A.bEmp?.[i])) { emp += A.bEmp[i]; any = true; }
    if (ok(A.bRevenue?.[i])) rev += A.bRevenue[i];
    if (ok(A.bProfit?.[i])) prof += A.bProfit[i];
  });
  // night 3: the two danger figures carry a tone and a word (they were plain even at "unrest 100", "fed 61%")
  // night 3: "15% hungry / fed" read oddly; a state in famine (snapshot famineS flag; starveS the share starving) says so
  const famS = A.famineS?.[s];
  const fedTone = (f) => (!ok(f) ? {} : f < 0.8 ? { tone: 'neg', word: famS > 0 ? `famine (${pct(A.starveS?.[s] ?? 0)} starving)` : f < POP.STARVE ? 'starving' : 'hungry' } : f < 0.95 ? { tone: 'warn', word: 'short' } : {});
  const cell = (ic, label, html) => `<div class="sv-fig"><span class="medal">${icon(ic, { size: 20 })}</span><div><b>${html}</b><small>${esc(label)}</small></div></div>`;
  return `<div class="sv-sum">`
    + cell('people', 'people', ok(people) ? `<span class="num ex" data-explain="pop:${esc(m.sid)}" tabindex="0">${esc(num(people, people < 10 ? 1 : 0))}k</span>` : notYet())
    + cell('worker', 'staff in buildings', any ? `<span class="num" data-explain="jobless:${esc(m.sid)}">${esc(kHeads(emp))}</span>` : notYet())
    + cell('hard-hat', (() => { const sh = joblessShare(A.jobless?.[s], A.labour?.[s]); return sh !== undefined ? `unemployed (${pct(sh)} of the labour force)` : 'unemployed'; })(),
      ok(A.jobless?.[s]) ? `<span class="num ex" data-explain="jobless:${esc(m.sid)}" tabindex="0">${esc(kHeads(A.jobless[s]))}</span>` : notYet())   // night 3: was a bare "0.70"
    + cell('gdp', 'output a week', `<span class="num ex" data-explain="output:${esc(m.sid)}" tabindex="0">${esc(money(rev))}</span>`)
    + cell('coin', `profit of ${nb} buildings`, `<span class="num ex ${prof < 0 ? 'pf-neg' : 'pf-pos'}" data-explain="sprofit:${esc(m.sid)}" tabindex="0">${prof < 0 ? '▼' : ''}${esc(money(prof))}</span>`)
    + cell('grain', 'fed', value(A.fed?.[s], 'pct', { icon: null, explain: `fed:${m.sid}`, ...fedTone(A.fed?.[s]) }))
    + (turmoilStep(A.unrest?.[s]) > 0 ? cell('unrest', 'turmoil: radical share of the people', turmoilChip(A.unrest[s], m.sid, A.policeRelief?.[s])) : '')
    + `</div>`;
}

// ---------------------------------------------------------------- browser part

const CSS = `
.sv-yr { display: block; opacity: .75; font-size: 11px; }
.sv-dip { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin: 6px 10px; padding: 6px 10px; border: 1px solid var(--line); border-radius: 6px; background: #0003; }
.sv-ban { display: flex; gap: 12px; align-items: center; padding: 8px 10px; background: var(--noise), var(--damask), linear-gradient(180deg, #34506a, #3d464f);
  border: 1px solid var(--gold-lo); box-shadow: inset 0 1px 0 #f6e3a633, inset 0 -8px 14px #0006; }
.sv-crest { display: grid; place-items: center; width: 46px; height: 46px; border-radius: 50%; color: #f6e3a6;
  background: radial-gradient(circle at 50% 35%, color-mix(in srgb, var(--nc) 70%, #fff 10%), color-mix(in srgb, var(--nc) 55%, #000)); border: 2px solid var(--gold); box-shadow: 0 0 0 1px #000, inset 0 2px 3px #fff4; }
.sv-bt { flex: 1; min-width: 0; }
.sv-bt h2 { margin: 0; font-size: 22px; display: flex; gap: 8px; align-items: center; color: #f4ecd6; text-shadow: 0 2px 2px #000; }
.sv-nat { display: inline-flex; gap: 5px; align-items: center; color: var(--dim); }
.sv-nat .sw { width: 14px; height: 10px; border-radius: 1px; display: inline-block; border: 1px solid #000; }
.sv-sum { display: grid; grid-template-columns: repeat(auto-fit, minmax(118px, 1fr)); gap: 0; background: var(--row); border: 1px solid #6f603866; border-top: none; box-shadow: 0 2px 4px #0009; }
.sv-fig { display: flex; gap: 7px; align-items: center; padding: 6px 8px; border-right: 1px solid #00000066; }
.sv-fig .medal { width: 32px; height: 32px; color: var(--gold-hi); }
.sv-fig b { display: block; font: 600 15px var(--serif); }
.sv-fig small { color: var(--dim); font-size: 11px; }
.sv-tiles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; margin: 8px 0; }
.sv-t { min-height: 62px; align-content: center; } .sv-t .ic { color: var(--gold); } .sv-t i { font-style: normal; font-size: 11px; }
.sv-t.pool svg { display: block; }
.sv-gdp { margin: 4px 0 8px; } .sv-gh { font-size: 12.5px; text-align: right; }
.sv-pop .tm { display: flex; flex-wrap: wrap; gap: 10px; align-items: flex-start; } .sv-pop .tm-lg { flex: 1; min-width: 215px; }   /* too narrow beside the treemap -> the legend drops below it instead of being cut off */
.sv-food { display: flex; flex-wrap: wrap; gap: 6px 10px; align-items: center; padding: 4px 8px; } .sv-pl { display: inline-flex; gap: 4px; align-items: center; color: var(--dim); }
.sv-sub { font-size: 11.5px; color: var(--dim); display: flex; gap: 6px; flex-wrap: wrap; }
.sv-tabs { display: flex; gap: 3px; margin: 10px 0 8px; border-bottom: 2px solid var(--gold-lo); }
.sv-tabs .ic { display: none; } /* V3 names every tab; no icons */
.sv-tabs button { flex: 1 1 auto; min-width: 0; justify-content: center; border-radius: 4px 4px 0 0; border-bottom: none; padding: 6px 3px; font: 600 12px var(--title); font-variant: small-caps; letter-spacing: 0; white-space: nowrap;
  background: linear-gradient(180deg, #45515a, #343d43); color: var(--dim); }
.sv-tabs button.on { background: linear-gradient(180deg, #4a5f70, #47535c); color: var(--gold-hi); border-color: var(--gold); box-shadow: inset 0 1px 0 #fff3, 0 -2px 8px #e6c66f33; }
.sv-cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 0 12px; align-items: start; }
.sv-cols .kt th { white-space: normal; } .sv-cols .kt th, .sv-cols .kt td { padding-left: 5px; padding-right: 5px; } .sv-cols .kt .dl { display: block; font-size: 11.5px; }
.sv-mw { white-space: nowrap; } .sv-mw small { margin: 0 3px; opacity: .6; }
.sv-rates { display: grid; gap: 4px; margin: 0 0 10px; }
.sv-rate { display: grid; grid-template-columns: 150px 1fr 70px; gap: 8px; align-items: center; }
.sv-rate > span:first-child { display: flex; gap: 6px; align-items: center; }
.sv-rbar { display: block; height: 8px; border-radius: 4px; background: var(--line); overflow: hidden; }
.sv-rbar b { display: block; height: 100%; } .sv-rbar.pos b { background: var(--pos); } .sv-rbar.neg b { background: var(--neg); }
.sv-rate .num { text-align: right; }
.sv-sect { margin-bottom: 4px; min-width: 0; }
.sv-sect .sect-h { margin: 6px 0 4px; }
.sv-sect .sect-h[data-toggle-sect^="b-"] { display: flex; width: 100%; justify-content: center; gap: 6px; font-size: 15px; } /* V3's Buildings tab section banners */
.sv-sect.shut > .sv-in { display: none; }
.sv-in { padding: 0 2px; overflow-x: auto; }
.sv-kv { display: flex; gap: 10px; justify-content: space-between; align-items: center; padding: 4px 8px; margin-bottom: 2px; flex-wrap: wrap; background: var(--row); box-shadow: inset 0 1px 0 #ffffff10, 0 1px 2px #0007; }
.sv-kv > span:first-child { color: var(--dim); display: inline-flex; gap: 5px; align-items: center; }
/* figures as stat tiles, not spreadsheet rows */
.sv-in:has(> .sv-kv) { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 6px; padding: 2px 2px 8px; }
.sv-in:has(> .sv-kv) > :not(.sv-kv) { grid-column: 1 / -1; }
.sv-in > .sv-kv { flex-direction: column; align-items: flex-start; justify-content: flex-start; gap: 2px; margin: 0; padding: 6px 10px; border-radius: 4px; border-left: 3px solid var(--gold-lo); background: linear-gradient(180deg, #34424c, #252f37); }
.sv-in > .sv-kv:hover { border-left-color: var(--gold-hi); }
.sv-in > .sv-kv > span:first-child { font-size: 12px; line-height: 1.2; }
.sv-in > .sv-kv > span:last-child { font-size: 16px; font-weight: 700; }
.sv-acts { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin: 6px 0 10px; padding: 8px 10px; background: var(--row); border: 1px solid #6f603866; }
.sv-acts label { display: inline-flex; gap: 5px; align-items: center; }
table.sv-mk tbody tr[data-key] { cursor: pointer; }
/* night 3: at 1280 px this table ran 177 px past its scroller; headers and the link cell wrap, the links in two rows */
table.sv-mk th { white-space: normal; } table.sv-mk .sv-gos { flex-wrap: wrap; }
table.sv-mk td, table.sv-mk th { padding-left: 4px; padding-right: 4px; }
table.sv-mk .sd-bar { width: 44px; } table.sv-mk td { vertical-align: middle; } table.sv-mk .pc-d { white-space: nowrap; }
.sv-mix { display: flex; height: 12px; margin: 4px 0 2px; border-radius: 2px; overflow: hidden; border: 1px solid #00000055; } .sv-mix span { min-width: 1px; }
.sv-mixl { margin: 0 0 6px; font-size: 12px; } .sv-mixl .pf { color: var(--pf); } .sv-mixo { color: var(--dim); }
.sv-short { list-style: none; padding: 0; margin: 2px 0 6px; display: grid; gap: 4px; font-size: 12.5px; } .sv-short li { display: flex; gap: 6px; align-items: baseline; } .sv-short b.mv { color: var(--gold-hi); white-space: nowrap; }
/* a shortage: name, gap and the Workforce link on one line; the figures; then what the profession needs with the building that trains it */
.sv-short li.sv-sh { display: block; padding: 5px 8px; background: var(--row); border-left: 3px solid var(--pf); box-shadow: inset 0 1px 0 #ffffff10, 0 1px 2px #0007; }
.sv-sh-h { display: flex; gap: 8px; align-items: baseline; } .sv-sh-h b { font-size: 13.5px; color: #f1e6c8; } .sv-sh-h .tn { white-space: nowrap; font-weight: 700; } .sv-sh-h .lk { margin-left: auto; flex: none; white-space: nowrap; }
.sv-sh-f { margin-top: 1px; color: var(--dim); }
.sv-sh-n { display: flex; gap: 4px 8px; align-items: center; flex-wrap: wrap; margin-top: 4px; } .sv-sh-n > span:first-child { display: inline-flex; gap: 4px; align-items: center; flex: 1 1 150px; min-width: 0; } .sv-sh-j { color: var(--gold-hi); white-space: nowrap; } .sv-sh-n button { flex: none; white-space: nowrap; font-size: 12px; padding: 2px 7px; }
.sv-key { display: flex; gap: 4px; align-items: center; flex-wrap: wrap; margin: 2px 0 4px; font-size: 12px; color: var(--dim); }
.sv-wacts { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; font-size: 12.5px; } .sv-wacts button { white-space: nowrap; }
/* five columns in the 440-px side panel: tight padding, headers may wrap, the figures under a name stay on one line so every row is the same height */
table.sv-wf th, table.sv-wf td { padding-left: 5px; padding-right: 5px; } table.sv-wf th { white-space: normal; line-height: 1.15; } table.sv-wf .sv-sub { flex-wrap: nowrap; white-space: nowrap; gap: 5px; }
.sv-gos { display: inline-flex; gap: 3px; align-items: center; } .sv-go { padding: 1px 4px; min-height: 0; background: none; box-shadow: none; border-color: #6f603866; } .sv-go:hover:not([disabled]) { border-color: var(--gold-hi); background: #ffffff10; } .sv-go.bi { padding: 0 2px; border-radius: 50%; } table.sv-mk tbody tr.sel { box-shadow: inset 0 0 0 1px var(--gold); background: var(--row-hi); }
.sv-for { display: inline-flex; gap: 6px; align-items: center; margin-right: 8px; } .sv-for b { color: var(--gold-hi); }
.sv-acts input { width: 80px; } .sv-acts select, .sv-acts input { background: #101a21; color: var(--ink); border: 1px solid var(--gold-lo); border-radius: 3px; padding: 3px 5px; }
.sv-acts small { color: var(--dim); display: inline-flex; gap: 4px; align-items: center; }
.sv-sent { color: var(--dim); display: inline-flex; gap: 4px; align-items: center; }
.sv-body { overflow-x: auto; }
table.kt tr.sel td { background: #e2c27c14; }
.bc-new .bc-card { opacity: .8; filter: saturate(.6); }
.bc.bfocus > .bc-card, .ub.bfocus { outline: 2px solid var(--gold-hi); outline-offset: 1px; box-shadow: 0 0 10px #e2c27c66; }
.pf { display: inline-flex; gap: 4px; align-items: center; border-left: 3px solid var(--pf); padding-left: 4px; }
`;
function injectCss(key, css) {
  if (typeof document === 'undefined' || document.getElementById(key)) return;
  const st = document.createElement('style'); st.id = key; st.textContent = css; document.head.append(st);
}

let el = null, ctxR = null, tab = 'overview', s = 0, good = null, detail = null, detailWeek = -1, busy = false, sent = '';
let claimInfo = null, binding = null, gdpSer = null, poolRow = null, unHc = null;
let focusB = null, focusScrolled = false;   // args.building: the building card to mark on the Buildings tab (scrolled to once)
/** Price change over the weeks held (up to 52) per good of the state shown: { s, weeks, chg: [] } (bible s.4 Markets "▲▼ % a year"). */
let yearPx = null;   // foreign state: the claims detail row for it ({ d, row }) — bible s.4 diplomacy block

async function fetchDetail(force = false) {
  if (!el || busy) return;
  const store = ctxR.store;
  if (!force && detail?.index === s && detailWeek === store.week) return;
  busy = true;
  const want = s;
  try {
    const d = await ctxR.detail('state', store.static.ids.states[want]);
    if (want === s) { detail = d; detailWeek = store.week; }
    const nG = store.static.ids.goods.length;
    const ser = await ctxR.detail('series', null, { field: 'price', indices: Array.from({ length: nG }, (_, g) => want * nG + g), weeks: 52 }).catch(() => null);
    if (want === s) yearPx = ser?.values ? { s: want, weeks: ser.values[0]?.length ?? 0, chg: ser.values.map((v) => yearChange(v)) } : null;
    const m = stateModel(store, ctxR.tables, ctxR.me, want);
    const dp = m.own ? await ctxR.detail('depeasant', null, {}).catch(() => null) : null;
    binding = dp?.binding ?? null;
    if (want === s) poolRow = dp?.states?.find((x) => x.id === m.sid) ?? null;
    const gs = await seriesOf(ctxR, 'sOutput', [want], 52).catch(() => null);
    if (want === s) gdpSer = gs?.values ? { s: want, fromWeek: gs.fromWeek, values: gs.values[0].map((v) => (v > 0 ? v : null)) } : null;   // week 0 has no sales yet: a gap, not a zero
    if (!m.own && m.nid) {
      const c = await ctxR.detail('claims', null, { holder: m.nid }).catch(() => null);
      if (want === s) claimInfo = c ? { s: want, d: c, row: (c.states ?? []).find((x) => x.state === m.sid) ?? null } : null;
    } else claimInfo = null;
  } catch (e) {
    if (want === s) detail = { index: s, error: e.message, sites: [], topGoods: [] };
  } finally { busy = false; }
  drawBody();
}

function model() { return stateModel(ctxR.store, ctxR.tables, ctxR.me, s); }

function drawBody() {
  if (!el || !ctxR.store.snap) return;
  const m = model();
  el.querySelector('.sv-head').innerHTML = headHtml(m, ctxR.store) + (m.own ? '' : foreignDiploHtml(m, claimInfo?.s === s ? claimInfo : null));
  el.querySelector('.sv-body').innerHTML = tabHtml(tab, ctxR.store, ctxR.tables, m, detail?.index === s ? detail : null, good, { gdp: gdpSer?.s === s ? gdpSer : null, pool: poolRow });
  markFocus();
}

/** markFocus(): mark the building card named by args.building on the Buildings tab; scroll it into view the first time it is drawn. */
function markFocus() {
  if (focusB == null || tab !== 'buildings') return;
  const card = [...el.querySelectorAll('.sv-body [data-b], .sv-body [data-open-building]')].find((b) => (b.dataset.b ?? b.dataset.openBuilding) === focusB);
  if (!card) return;
  card.classList.add('bfocus');
  if (!focusScrolled) { focusScrolled = true; card.scrollIntoView({ block: 'center' }); }
}

function drawTab() {
  for (const b of el.querySelectorAll('[data-tab]')) b.classList.toggle('on', b.dataset.tab === tab);
  const m = model();
  if (tab === 'markets' && !good) { const svc = new Set(ctxR.store.static.ids.services ?? []); good = ctxR.store.static.ids.goods.find((x) => !svc.has(x)) ?? null; }   // row mark and actions agree from the start
  el.querySelector('.sv-acts-box').innerHTML = tab === 'markets' ? marketActionsHtml(ctxR.store, ctxR.tables, m, good) + (sent ? `<p class="sv-sent">${icon('check')}${esc(sent)}</p>` : '') : '';
  drawBody();
}

function onChange(e) {
  if (!e.target.matches?.('[data-field="good"]')) return;
  good = e.target.value; sent = ''; drawTab();   // every control and the marked row follow the chosen good
}

function onClick(e) {
  const row = tab === 'markets' && e.target.closest('table.sv-mk tr[data-key]');
  if (row && !e.target.closest('[data-open], [data-explain], a, button')) {
    const g = row.dataset.key, svc = new Set(ctxR.store.static.ids.services ?? []);
    if (!svc.has(g)) { good = g; sent = ''; drawTab(); }
    return;
  }
  const t = e.target.closest('[data-tab]');
  if (t) { tab = lastTab = t.dataset.tab; sent = ''; focusB = null; ctxR.bus.emit('open', { screen: 'state', tab }); drawTab(); return; }
  const ob = e.target.closest('[data-open-building]');
  if (ob) { ctxR.open('building', { building: ob.dataset.openBuilding }); return; }
  const tt = e.target.closest('[data-toggle-type]');
  if (tt) { const k = tt.dataset.toggleType, o = buildingsUi.open; if (o.has(k)) o.delete(k); else o.add(k); drawBody(); return; }
  const ts = e.target.closest('[data-toggle-sect]');
  if (ts) { const k = ts.dataset.toggleSect, set = shutSects; if (set.has(k)) set.delete(k); else set.add(k); drawBody(); return; }
  const bf = e.target.closest('[data-bl-f]');
  if (bf && B_FILTERS.includes(bf.dataset.blF)) { buildingsUi[bf.dataset.blF] = bf.dataset.v; drawBody(); return; }
  if (e.target.closest('[data-bl-fold]')) { buildingsUi.filters = buildingsUi.filters === false; drawBody(); return; }
  const bs = e.target.closest('[data-bsort]');
  if (bs) { const k = bs.dataset.bsort, c = buildingsUi.sort; buildingsUi.sort = c?.key !== k ? { key: k, dir: 1 } : c.dir === 1 ? { key: k, dir: -1 } : null; drawBody(); return; }
  const cl = e.target.closest('[data-claim]');
  if (cl) {
    const st = cl.dataset.claim, mm = model();
    ctxR.send({ kind: 'press_claim', args: { state: st } }); setTimeout(() => fetchDetail(true), 300);
    return;
  }
  const a = e.target.closest('[data-act]');
  if (!a) return;
  const m = model();
  if (!m.own) return;   // foreign: read-only (buttons are not drawn; guard anyway)
  const g = el.querySelector('[data-field="good"]')?.value;
  if (!g) return;
  good = g;
  if (a.dataset.act === 'guarantee' || a.dataset.act === 'ban') {
    const args = a.dataset.act === 'guarantee' ? { kind: 'guarantee', state: m.sid, good: g, weeks: 26 } : { kind: 'export_ban', state: m.sid, good: g, weeks: 26 };
    ctxR.send({ kind: 'override', args });
    sent = `Submitted: ${orderLabel({ kind: 'override', args }, ctxR.tables)} for 26 weeks. It takes effect when the next week runs.`;
    drawTab();
    return;
  }
  if (a.dataset.act === 'store') {
    const q = Number(el.querySelector('[data-field="qty"]')?.value);
    if (!(q >= 0) || !Number.isFinite(q)) return;
    ctxR.send({ kind: 'set_store_order', args: { state: m.sid, good: g, qtyWeek: q } });
    sent = q > 0 ? `Submitted: store ${num(q)} ${goodName(ctxR.tables, g)} a week in ${m.name}.` : `Submitted: remove the store order for ${goodName(ctxR.tables, g)} in ${m.name}.`;
  }
  drawTab();
}

export function captureVisit() {
  return { tab, good, s, bOpen: [...buildingsUi.open], bShut: [...buildingsUi.shut], sort: buildingsUi.sort, bf: Object.fromEntries(B_FILTERS.map((k) => [k, buildingsUi[k]])), bFold: buildingsUi.filters, shut: [...shutSects] };
}
export function restoreVisit(v) {
  if (!v) return;
  tab = lastTab = v.tab ?? tab; good = v.good ?? good;
  buildingsUi.open = new Set(v.bOpen ?? []); buildingsUi.shut = new Set(v.bShut ?? []);
  buildingsUi.sort = v.sort ?? null;
  for (const k of B_FILTERS) buildingsUi[k] = v.bf?.[k] ?? 'all';
  buildingsUi.filters = v.bFold ?? true;
  shutSects.clear(); for (const k of v.shut ?? []) shutSects.add(k);
  if (el && ctxR?.store?.snap) drawTab();
}

export function mount(target, ctx) {
  injectCss('css-state', CSS);
  el = target; ctxR = ctx; detail = null; detailWeek = -1; sent = ''; gdpSer = null; poolRow = null;
  s = stateIndex(ctx.store, ctx.args, ctx.me);
  focusB = ctx.args?.building != null ? String(ctx.args.building) : null; focusScrolled = false;
  tab = lastTab = pickTab(focusB != null && !ctx.args?.tab ? { ...ctx.args, tab: 'buildings' } : ctx.args, lastTab);
  good = ctx.args?.good ?? null;
  el.innerHTML = `<section class="sv" data-screen="state"><div class="sv-head"></div>
    <div class="sv-tabs" role="tablist">${TABS.map((t) => `<button type="button" role="tab" data-tab="${t.id}" title="${esc(t.label)}" aria-label="${esc(t.label)}">${icon(t.icon, { size: 18 })}<span class="tl">${esc(t.short)}</span></button>`).join('')}</div>
    <div class="sv-acts-box"></div><div class="sv-body"></div></section>`;
  el.addEventListener('click', onClick);
  el.addEventListener('change', onChange);
  unHc = bindHistCharts(el);
  ctx.bus.emit('select', { type: 'state', id: ctx.store.static?.ids?.states?.[s] });
  if (ctx.store.snap) { drawTab(); fetchDetail(true); }
}

export function update(snap, ctx) {
  if (!el) return;
  ctxR = { ...ctxR, ...ctx };
  if (!el.querySelector('.sv-head').innerHTML) drawTab(); else drawBody();
  fetchDetail(false);
}

export function unmount() {
  el?.removeEventListener('click', onClick);
  el?.removeEventListener('change', onChange);
  unHc?.(); unHc = null;
  el = null; detail = null; gdpSer = null; poolRow = null;
}
