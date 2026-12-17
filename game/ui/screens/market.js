// Market view (P9 U5; specs/P9-screens.md s.8 T5). Rows by category (goods, then services; table order); filters
// short / glut / export / import; the price column is the player's capital price with its `price:capital:g` tooltip;
// the rest are national sums over the player's own states (supply, demand, stock + store, Σ shippedIn / Out, as T5
// "Reads" says); the crane chip shows the worker's nComing ("+x% coming", red ▼ above INVEST.DEMAND_GROWTH).
// Clicking a good opens its card (ui/screens/goodcard.js). Screens read only snapshots and detail replies (R1, R2);
// missing fields show "not yet" (R8).
//
// Pure parts (Node-testable): marketModel(store, tables, me), marketHtml(model, filter, selected, collapsed, opts), keep(),
//   FILTERS, marketSummary(model, store, me), summaryHtml, filtersHtml, tabsHtml(on), TABS_CSS.
//
// Look (V3 market panel, nested): bevelled tabs, a summary strip, a collapsible Filters block (label + square icon
// toggles, search), collapsible category bands with counts, one row per good (icon, name, price, against-base % over a
// gauge, surplus / shortage over a centre bar, sell / buy orders, stocks, imports / exports, round action buttons).
// A row's chevron opens nested sub-rows: its price in each of your states, the buildings that make it and those that use
// it; every state / building / good name opens that panel (shell [data-open], so Back works).

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { value, chip } from '../kit/chips.js';
import { balanceBar } from '../kit/bar.js';
import { ok, num, money } from '../kit/fmt.js';
import { priceCell, flagChip, comingChip, priceId, spriceId, goodName, stateName, vsBase, baseGauge, goodLink, stateLink, buildingLink, KIT_CSS } from '../kit/pricetip.js';
import { inputBand, inputFlag, goodCardHtml, loadGoodCard, goodCardAction, goodFacts, buildingIcon, CARD_CSS } from './goodcard.js';
import { sortRows, nextSort, sortMark, sortAttrs, SORT_CSS } from '../kit/sort.js';
import { spark } from '../kit/spark.js';

export const id = 'market';

export const FILTERS = Object.freeze([
  { id: 'all', label: 'All', icon: 'market' },
  { id: 'short', label: 'Short', icon: 'lid' },
  { id: 'glut', label: 'Glut', icon: 'pallet' },
  { id: 'export', label: 'Exported', icon: 'ship' },
  { id: 'import', label: 'Imported', icon: 'crate' },
]);

/** ownStates(store, me) -> state indices of the player's nation. */
export function ownStates(store, me) {
  const sn = store.static?.stateNation ?? [];
  const out = [];
  for (let s = 0; s < sn.length; s++) if (sn[s] === me) out.push(s);
  return out;
}

/** capitalOf(store, me) -> the capital state index (static.capital), else the first own state, else 0. */
export function capitalOf(store, me) {
  const c = store.static?.capital?.[me];
  if (c != null && c >= 0) return c;
  return ownStates(store, me)[0] ?? 0;
}

const sumOver = (arr, states, width, k) => {
  if (!arr) return undefined;
  let t = 0;
  for (const s of states) t += arr[s * width + k];
  return t;
};
const anyOver = (arr, states, width, k, pred) => !!arr && states.some((s) => pred(arr[s * width + k]));

/** buildingCatalogue(tables) -> { output: Map gid -> [type], input: Map gid -> [type] } from the method table (every type that can make / use it). */
const catCache = new WeakMap();
export function buildingCatalogue(tables) {
  const rows = tables?.methods?.rows;
  if (!rows) return { output: new Map(), input: new Map() };
  if (catCache.has(rows)) return catCache.get(rows);
  const out = { output: new Map(), input: new Map() };
  for (const m of rows) {
    if (!m.building) continue;
    for (const [role, key] of [['output', 'outputs'], ['input', 'inputs']]) for (const x of m[key] ?? []) {
      if (!(x.qty > 0)) continue;
      const list = out[role].get(x.good) ?? [];
      if (!list.includes(m.building)) list.push(m.building);
      out[role].set(x.good, list);
    }
  }
  catCache.set(rows, out);
  return out;
}

/** ownSites(store, me) -> Map building type -> number of your sites of that type. */
export function ownSites(store, me) {
  const n = new Map(), sn = store.static?.stateNation ?? [];
  for (const b of store.lists?.buildings ?? []) if (sn[b.state] === me) n.set(b.type, (n.get(b.type) ?? 0) + 1);
  return n;
}

/**
 * marketModel(store, tables, me) -> { cap, capId, capName, nationId, categories: [{ cat, rows }], services: [rows] }
 *   row: { gid, name, cat, price, last, base, band, supply, demand, stock, imports, exports, coming, short, glut, explain, service? }
 */
export function marketModel(store, tables, me) {
  const ids = store.static?.ids ?? {};
  const goods = ids.goods ?? [], services = ids.services ?? [];
  const nG = goods.length, nK = services.length;
  const own = ownStates(store, me);
  const cap = capitalOf(store, me), capId = ids.states?.[cap];
  const nationId = ids.nations?.[me];
  const A = store.snap?.arrays ?? {};
  const svcSet = new Set(services);
  const rowsById = new Map((tables?.goods?.rows ?? []).map((r) => [r.id, r]));
  const cats = [];
  const byCat = new Map();
  const catalogue = buildingCatalogue(tables), sites = ownSites(store, me);
  const bName = (t) => tables?.buildings?.rows?.find((b) => b.id === t)?.name ?? t;
  const makersOf = (gid) => (catalogue.output.get(gid) ?? []).map((type) => ({ type, name: bName(type), sites: sites.get(type) ?? 0 }))
    .sort((a, b) => b.sites - a.sites);
  for (let g = 0; g < nG; g++) {
    const gid = goods[g];
    if (svcSet.has(gid)) continue;   // test maps keep the freight services in the goods table: shown under services
    const row = rowsById.get(gid);
    const cat = row?.category ?? 'goods';
    if (!byCat.has(cat)) { byCat.set(cat, []); cats.push(cat); }
    const i = cap * nG + g;
    const baseAt = j => A.goodsLocalBase?.[j] ?? store.static?.goodsBase?.[g] ?? row?.basePrice;
    const bandAt = j => inputBand(A.price?.[j], baseAt(j), A.band?.[j]);
    const shortStates = own.filter(s => bandAt(s * nG + g) > 0).length;
    const unfilled = A.fill && A.demand ? own.reduce((t, s) => {
      const j = s * nG + g;
      return t + A.demand[j] * Math.max(0, 1 - A.fill[j]);
    }, 0) : undefined;
    const nc = A.nComing?.[me * nG + g];
    byCat.get(cat).push({
      gid, name: goodName(tables, gid), cat, makers: makersOf(gid),
      price: A.price?.[i], last: A.lastPrice?.[i], base: baseAt(i), band: bandAt(i), shortStates, unfilled,
      supply: sumOver(A.supply, own, nG, g), demand: sumOver(A.demand, own, nG, g),
      stock: A.stock ? sumOver(A.stock, own, nG, g) + (A.store ? sumOver(A.store, own, nG, g) : 0) : undefined,
      imports: sumOver(A.shippedIn, own, nG, g), exports: sumOver(A.shippedOut, own, nG, g),
      coming: nc, comingExplain: nationId ? `coming:${nationId}:${gid}` : null,
      short: shortStates > 0, glut: anyOver(A.band, own, nG, g, (b) => b < 0),
      explain: capId ? priceId(capId, gid) : null,
    });
  }
  const svc = [];
  for (let k = 0; k < nK; k++) {
    const kid = services[k], i = cap * nK + k;
    const serviceBand = j => inputBand(A.sPrice?.[j], A.sBase?.[j], A.sBand?.[j]);
    svc.push({ gid: kid, name: goodName(tables, kid), cat: 'service', service: true,
      price: A.sPrice?.[i], last: A.sLastPrice?.[i], base: A.sBase?.[i], band: serviceBand(i),
      supply: sumOver(A.sSupply, own, nK, k), demand: sumOver(A.sDemand, own, nK, k),
      short: own.some(s => serviceBand(s * nK + k) > 0), glut: anyOver(A.sBand, own, nK, k, (b) => b < 0),
      explain: capId ? spriceId(capId, kid) : null });
  }
  return { cap, capId, capName: stateName(tables, capId), nationId, categories: cats.map((c) => ({ cat: c, rows: byCat.get(c) })), services: svc };
}

/** keep(row, filter) -> whether a row passes the filter. */
export function keep(row, filter) {
  switch (filter) {
    case 'short': return row.short;
    case 'glut': return row.glut;
    case 'export': return ok(row.exports) && row.exports > 0;
    case 'import': return ok(row.imports) && row.imports > 0;
    default: return true;
  }
}

/** marketSummary(model, store, me) -> the strip's numbers: weekly value bought / imported / exported, short / glut counts. */
export function marketSummary(model, store, me) {
  const rows = model.categories.flatMap((c) => c.rows);
  const val = (k) => rows.reduce((t, r) => t + (ok(r[k]) && ok(r.price) ? r[k] * r.price : 0), 0);
  return {
    goods: rows.length, short: rows.filter((r) => r.short).length + model.services.filter((r) => r.short).length,
    glut: rows.filter((r) => r.glut).length, wanted: val('demand'), imports: val('imports'), exports: val('exports'),
    tariff: store?.snap?.arrays?.tariffWeek?.[me],
    level: priceLevel(rows),
  };
}

/** priceLevel(rows) -> national price level (bible s.6.1): Σ capital price × wanted ÷ Σ base × wanted, 1 = normal 1836 prices. */
export function priceLevel(rows) {
  let a = 0, b = 0;
  for (const r of rows) if (ok(r.price) && ok(r.base) && r.base > 0 && ok(r.demand) && r.demand > 0) { a += r.price * r.demand; b += r.base * r.demand; }
  return b > 0 ? a / b : null;
}

/** Tabs across the top of the market panel (V3: Goods / Trade / …). 'goods' is this screen; the rest open Trade tabs. */
export const MK_TABS = Object.freeze([
  { id: 'goods', label: 'Goods', icon: 'market' },
  { id: 'byGood', label: 'Imports & Exports', icon: 'ship', open: ['trade', { tab: 'goods' }] },
  { id: 'routes', label: 'Routes', icon: 'trade', open: ['trade', { tab: 'routes' }] },
  { id: 'tariff', label: 'Tariffs', icon: 'tax', open: ['trade', { tab: 'tariff' }] },
  { id: 'overrides', label: 'Overrides', icon: 'shield', open: ['trade', { tab: 'overrides' }] },
]);
export const tabsHtml = (on = 'goods') => `<nav class="vtabs" role="tablist">${MK_TABS.map((t) => `<button type="button" role="tab" data-mtab="${t.id}"${t.id === on ? ' class="on" aria-selected="true"' : ''}>${esc(t.label)}</button>`).join('')}</nav>`;

const stat = (ic, label, html, title = '') => `<span class="mk-stat" title="${esc(title || label)}">${icon(ic, { size: 16, label })}<small>${esc(label)}</small><b>${html}</b></span>`;

/** summaryHtml(model, sum) -> the one-line strip under the tabs (V3: Balance · GDP · …). */
export function summaryHtml(model, sum) {
  return `<div class="mk-sum">`
    + stat('state', 'Prices at', esc(model.capName || '—'), 'prices shown are at your capital; the other columns are sums over your states')
    + stat('scales', 'Price level', ok(sum.level) ? `<span class="vb ${sum.level > 1.1 ? 'px-high' : sum.level < 0.9 ? 'px-low' : 'px-normal'}${model.nationId ? ' ex" data-explain="plevel:' + esc(model.nationId) + '" tabindex="0' : ''}">${esc(num(sum.level, 2))}×</span> <span class="count">${sum.level > 1.005 ? '▲' : sum.level < 0.995 ? '▼' : '·'}${esc(num(Math.abs(sum.level - 1) * 100, 0))}% vs 1836</span>` : '—', 'Prices at your capital against normal 1836 prices, weighted by what your states buy (1.00× = normal)')
    + stat('basket', 'Bought', `${esc(money(sum.wanted))}<i>/wk</i>`, 'Σ wanted × capital price, your states, a week')
    + stat('crate', 'Imports', `${esc(money(sum.imports))}<i>/wk</i>`, 'Σ imports × capital price, a week')
    + stat('ship', 'Exports', `${esc(money(sum.exports))}<i>/wk</i>`, 'Σ exports × capital price, a week')
    + stat('coin', 'Tariffs', ok(sum.tariff) ? esc(money(sum.tariff)) : '—', 'tariff revenue this week')
    + stat('lid', 'Short', `<span class="${sum.short ? 'tn tn-neg' : ''}">${sum.short ? '▲' : ''}${esc(num(sum.short))}</span>`, 'Goods and services at 175% of local base price in at least one state')
    + stat('pallet', 'Glut', `<span class="${sum.glut ? 'tn tn-info' : ''}">${sum.glut ? '▼' : ''}${esc(num(sum.glut))}</span>`, 'goods at the price floor')
    + `</div>`;
}

/** A category's icon: the painted art of its first good (services: the wagon). */
const catIcon = (model, c) => (c === 'service' ? 'wagon' : `g-${model.categories.find((x) => x.cat === c)?.rows?.[0]?.gid ?? c}`);

/** filtersHtml(model, { filter, cat, search, open }) -> the V3 Filters block: header line, then label + square icon toggles. */
export function filtersHtml(model, { filter = 'all', cat = 'all', search = '', open = true } = {}) {
  const cats = [...model.categories.map((c) => c.cat), 'service'];
  const fl = FILTERS.find((f) => f.id === filter)?.label ?? 'All';
  const summary = `${filter === 'all' ? 'All goods' : fl}${cat !== 'all' ? `, ${cat}` : ''}${search ? `, “${search}”` : ''}`;
  return `<div class="mk-flt${open ? ' open' : ''}">
    <button type="button" class="mk-fh" data-fopen aria-expanded="${open}"><b class="mk-chev">${open ? '▼' : '▶'}</b>Filters<span>${esc(summary)}</span></button>
    ${open ? `<div class="mk-frow"><span>Show</span><span class="mk-sq">${FILTERS.map((f) => `<button type="button" class="sqt${f.id === filter ? ' on' : ''}" data-filter="${f.id}" title="${esc(f.label)}" aria-pressed="${f.id === filter}">${icon(f.icon, { size: 16, label: f.label })}</button>`).join('')}</span></div>
    <div class="mk-frow"><span>Category</span><span class="mk-sq"><button type="button" class="sqt${cat === 'all' ? ' on' : ''}" data-fcat="all" title="every category">${icon('market', { size: 16, label: 'all' })}</button>${cats.map((c) => `<button type="button" class="sqt${c === cat ? ' on' : ''}" data-fcat="${esc(c)}" title="${esc(c)}">${icon(catIcon(model, c), { size: 20, label: c })}</button>`).join('')}</span></div>` : ''}
    <label class="mk-search">${icon('why', { size: 16, label: 'search' })}<input type="search" data-search placeholder="Search…" value="${esc(search)}"></label>
  </div>`;
}

const COLS = [
  ['good', 'Good', 'market', 'Good: ▶ opens its rows, the name opens its panel'],
  ['made', 'Made by', 'building', 'Buildings that make it: click one to open that building type (number = your sites)'],
  ['price', 'Market price', 'coin', 'Price at the capital, and its change this week'],
  ['base', 'Against base', 'scales', 'Price against the base price: ▼ green cheaper, ▲ red dearer (gauge: ½× … 2×)'],
  ['trend', '26 weeks', 'trend', 'Price at the capital over the last 26 weeks, and its change over 13 weeks'],
  ['bal', 'Balance', 'trade', 'Sell orders − buy orders (your states, a week): + surplus, − excess demand'],
  ['sell', 'Sell orders', 'supply', 'Sell orders: offered a week (your states)'],
  ['buy', 'Buy orders', 'demand', 'Buy orders: wanted a week (your states)'],
  ['stock', 'Stocks', 'crate', 'Stocks + stores (your states)'],
  ['trade', 'Imports / exports', 'ship', 'Imports (crate) and exports (ship) a week'],
  ['act', '', 'setup', 'Actions'],
];
const NC = COLS.length;
const NUMCOL = new Set(['sell', 'buy', 'stock', 'trade']);

/** Sort keys of the market table (header click). */
export const MK_SORT = Object.freeze({
  good: (r) => r.name,
  made: (r) => (r.makers ? r.makers.reduce((t, m) => t + m.sites, 0) : null),
  price: (r) => r.price,
  base: (r) => (ok(r.price) && ok(r.base) && r.base > 0 ? r.price / r.base : null),
  bal: (r) => (ok(r.supply) && ok(r.demand) ? r.supply - r.demand : null),
  sell: (r) => r.supply,
  buy: (r) => r.demand,
  stock: (r) => r.stock,
  trade: (r) => (ok(r.imports) || ok(r.exports) ? (r.imports ?? 0) - (r.exports ?? 0) : null),
  trend: (r) => change13(trendOf(r.gid)),
});

// bible s.6.1: 26-week price line and 13-week change at the capital, from the worker's history ring (one series call
// for every good). Host memory only: after a load the line restarts.
let trends = new Map(), trendWeek = -1, trendBusy = false;
const trendOf = (gid) => trends.get(gid) ?? null;
/** change13(values) -> price change over the last 13 weeks (fraction), null with fewer than 2 weeks. */
export function change13(v) {
  const have = (v ?? []).filter((x) => Number.isFinite(x));
  if (have.length < 2) return null;
  const a = have[Math.max(0, have.length - 14)], b = have[have.length - 1];
  return a > 0 ? b / a - 1 : null;
}
function trendHtml(gid) {
  const v = trendOf(gid);
  if (!v) return '<small class="mk-dim">…</small>';
  const c = change13(v);
  // night 3: say the span (13 weeks, or fewer early on) on the change itself
  const span = Math.min(13, Math.max(1, (v ?? []).filter((x) => Number.isFinite(x)).length - 1));
  const word = c == null ? '' : `<small class="mk-chg ${c > 0.005 ? 'up' : c < -0.005 ? 'dn' : ''}" title="price change over the last ${span} week${span === 1 ? '' : 's'}">${c > 0.005 ? '▲' : c < -0.005 ? '▼' : '■'}${Math.abs(c * 100).toFixed(Math.abs(c) < 0.1 ? 1 : 0)}%</small>`;
  return `<div class="mk-trend">${spark(v, { width: 70, height: 18, label: '26-week price' })}${word}</div>`;
}
async function refreshTrends() {
  const store = ctxR?.store, ids = store?.static?.ids;
  if (!el || trendBusy || !ids?.goods || store.week === trendWeek || !ctxR.detail) return;
  const cap = capitalOf(store, ctxR.me), nG = ids.goods.length;
  if (!(cap >= 0)) return;
  trendBusy = true;
  try {
    const r = await ctxR.detail('series', null, { field: 'price', indices: ids.goods.map((_, g) => cap * nG + g), weeks: 26 });
    trends = new Map(ids.goods.map((gid, g) => [gid, r?.values?.[g] ?? null]));
    trendWeek = store.week;
    if (el && !selected) { const sc = el.querySelector('.mk-scroll'); sc?.querySelectorAll('td.c-trend[data-g]').forEach((td) => { td.innerHTML = trendHtml(td.dataset.g); }); }
  } catch { /* no history yet */ } finally { trendBusy = false; }
}

/** makersHtml(row) -> the producer building icons of a good (up to 4); each opens that building type. */
function makersHtml(r) {
  if (r.service || !r.makers?.length) return '';
  const shown = r.makers.slice(0, 4);
  const more = r.makers.length - shown.length;
  return `<div class="mk-mk">${shown.map((m) => `<button type="button" class="mk-bt${m.sites ? '' : ' none'}" data-open="planner" data-args="${esc(JSON.stringify({ type: m.type, good: r.gid, role: 'output' }))}" title="${esc(`${m.name}: ${m.sites ? `${m.sites} of your sites` : 'none built'}. Open this building type`)}">${icon(buildingIcon(m.type), { size: 26, label: m.name })}${m.sites ? `<b>${m.sites}</b>` : ''}</button>`).join('')}${more > 0 ? `<button type="button" class="mk-more" data-exp="${esc(r.gid)}" title="${more} more: open the good's rows">+${more}</button>` : ''}</div>`;
}

const rbtn = (ic, title, attrsHtml) => `<button type="button" class="rbtn" title="${esc(title)}" ${attrsHtml}>${icon(ic, { size: 15, label: title })}</button>`;

/** noMarket(r) -> true when nobody in the nation makes, buys, stocks or trades the good (night 3: such rows read
 * "± 0 · ±0% ■0.0% ⚖ ±0 0 0 0 📦 0 ⛵ 0"; the bible's "no market" dash, as on the Prices lens). */
export const noMarket = (r) => !r.service && ![r.supply, r.demand, r.stock, r.imports, r.exports].some((v) => Number.isFinite(v) && v > 1e-9);

function goodRow(r, sel, opened) {
  const dead = noMarket(r);
  const chips = [r.short && r.band <= 0 ? chip('neg', 'local shortage', { icon: 'lid', title: 'At 175% of base outside the capital' }) :
    r.service ? flagChip(r.band, { service: true }) : inputFlag(r.band), r.service || r.coming === undefined ? '' : comingChip(r.coming, { explain: r.comingExplain })].filter(Boolean).join('');
  const chev = r.service ? '<span class="mk-chev sp"></span>' : `<button type="button" class="mk-exp" data-exp="${esc(r.gid)}" aria-expanded="${opened}" title="${opened ? 'fold' : 'show'} its states and buildings"><b class="mk-chev">${opened ? '▼' : '▶'}</b></button>`;
  const nm = r.service ? `<b class="mk-nmt">${esc(r.name)}</b>` : goodLink(r.gid, r.name);
  const cells = {
    good: `<div class="mk-g1">${chev}${icon(`g-${r.gid}`, { size: 30, label: r.name })}<span class="mk-nm">${nm}${chips ? `<span class="mk-chips">${chips}</span>` : ''}</span></div>`,
    made: makersHtml(r),
    price: `<div class="mk-p">${priceCell(r.price, r.last, { explain: r.explain })}</div>`,
    base: `<div class="mk-stack">${vsBase(r.price, r.base) || '<span class="vb px-normal">—</span>'}${baseGauge(r.price, r.base, { width: 64 })}</div>`,
    trend: r.service ? '' : trendHtml(r.gid),
    bal: dead ? '<span class="mk-none" title="Nobody in your nation makes, buys or trades it yet">— no market</span>' : balanceBar(r.supply, r.demand, { width: 84 }),
    sell: dead ? '' : value(r.supply, 'qty', { icon: null }),
    buy: dead ? '' : value(r.demand, 'qty', { icon: null }),
    stock: r.service || dead ? '' : value(r.stock, 'qty', { icon: null }),
    trade: r.service || dead ? '' : `<div class="mk-io">${value(r.imports, 'qty', { icon: 'crate' })}${value(r.exports, 'qty', { icon: 'ship' })}</div>`,
    act: r.service ? '' : `<div class="mk-acts">${rbtn('info', `open the ${r.name} panel`, `data-open="market" data-args="${esc(JSON.stringify({ good: r.gid }))}"`)}${rbtn('map', 'prices on the map', `data-act="map" data-gid="${esc(r.gid)}"`)}${rbtn('tax', 'tariff exception…', `data-act="trade" data-gid="${esc(r.gid)}"`)}</div>`,
  };
  return `<tr class="mk-row${dead ? ' mk-dead' : ''}${r.gid === sel ? ' sel' : ''}${opened ? ' opened' : ''}" data-key="${esc(r.gid)}" style="--gc:var(--gc-${esc(r.cat)})">${COLS.map(([k]) => `<td class="c-${k}${NUMCOL.has(k) ? ' n' : ''}"${k === 'trend' && !r.service ? ` data-g="${esc(r.gid)}"` : ''}>${cells[k]}</td>`).join('')}</tr>`;
}

/** subRows(row, facts) -> nested rows under an opened good: price in each own state, makers, users (≤ 6 each). */
function subRows(r, f) {
  if (!f) return '';
  const out = [];
  const head = (ic, text, extra = '') => out.push(`<tr class="mk-subh"><td colspan="${NC}"><span>${icon(ic, { size: 14 })}${esc(text)}</span>${extra}</td></tr>`);
  const sub = (cells) => out.push(`<tr class="mk-sub">${COLS.map(([k]) => `<td class="c-${k}${NUMCOL.has(k) ? ' n' : ''}">${cells[k] ?? ''}</td>`).join('')}</tr>`);
  head('state', 'Price in your states');
  for (const s of f.states.slice().sort((a, b) => (b.price ?? 0) - (a.price ?? 0))) sub({
    good: `<div class="mk-g2">${icon('state', { size: 18 })}${stateLink(s.sid, s.name, { good: r.gid })}${inputFlag(s.band)}</div>`,
    price: `<div class="mk-p">${priceCell(s.price, s.last, { explain: s.explain })}</div>`,
    base: `<div class="mk-stack">${vsBase(s.price, s.base ?? r.base)}${baseGauge(s.price, s.base ?? r.base, { width: 64 })}</div>`,
    bal: balanceBar(s.supply, s.demand, { width: 84 }), sell: value(s.supply, 'qty', { icon: null }), buy: value(s.demand, 'qty', { icon: null }),
  });
  const groups = (role, col) => {
    const list = f[role] ?? [];
    if (!list.length) { out.push(`<tr class="mk-sub none"><td colspan="${NC}">${icon('info')}No building ${role === 'output' ? 'makes' : 'uses'} it.</td></tr>`); return; }
    for (const g of list) {
      const args = { type: g.type, good: r.gid, role };
      const using = g.sites.filter((x) => x.matches).length;
      const label = !g.sites.length ? 'none built' : using === g.sites.length ? `${g.sites.length} ${g.sites.length === 1 ? 'site' : 'sites'}` : `${using} of ${g.sites.length} sites on this production method`;
      sub({
        good: `<div class="mk-g2 mk-bt2">${icon(buildingIcon(g.type), { size: 26, label: g.name })}<button type="button" class="lk" data-open="planner" data-args="${esc(JSON.stringify(args))}" title="open the ${esc(g.name)} building type">${esc(g.name)}</button><small>${esc(label)}</small></div>`,
        made: g.sites.length ? '' : `<button type="button" class="mk-plan" data-open="planner" data-args="${esc(JSON.stringify({ ...args, plan: true }))}">${icon('crane', { size: 14 })}Plan</button>`,
        [col]: using && !f.opening ? `<span class="num">≈${esc(num(g.amount))}</span>` : '',
      });
      for (const x of g.sites) out.push(`<tr class="mk-sub mk-site">${COLS.map(([k]) => `<td class="c-${k}${NUMCOL.has(k) ? ' n' : ''}">${
        k === 'good' ? `<div class="mk-g2">${buildingLink(x.id, g.name)}<small>in</small>${stateLink(x.sid, x.state, { tab: 'buildings' })}${x.matches ? '' : '<small>· other production method</small>'}</div>`
        : k === col && x.matches && !f.opening ? `<span class="num">≈${esc(num(x.amount))}</span>` : ''}</td>`).join('')}</tr>`);
    }
  };
  head('building', 'Production options', `<button type="button" data-open="market" data-args="${esc(JSON.stringify({ good: r.gid }))}">View producers and plans</button>`);
  head('supply', 'Made by', `<small>every building that can make it; ≈ a week from running production methods; click a name to open that building</small>`);
  groups('output', 'sell');
  if (ok(f.other) && f.other > 0.005 && !f.opening) out.push(`<tr class="mk-sub none"><td colspan="${NC}">${icon('plot')}≈${esc(num(f.other))} from subsistence farming and other</td></tr>`);
  head('demand', 'Used by', `<small>every building that can use it; pops not listed</small>`);
  groups('input', 'buy');
  return out.join('');
}

const catHead = (cat, ic, rows, shut) => {
  const short = rows.filter((r) => r.short).length, glut = rows.filter((r) => r.glut).length;
  return `<tr class="mk-cat${shut ? ' shut' : ''}"><th colspan="${NC}" scope="rowgroup"><button type="button" class="mk-tog" data-cat="${esc(cat)}" aria-expanded="${!shut}">`
    + `<b class="mk-chev">${shut ? '▶' : '▼'}</b>${icon(ic, { size: 22, label: cat })}<span class="mk-cn">${esc(cat)}</span>`
    + (short ? `<small class="tn tn-neg">${icon('lid', { size: 12 })}${num(short)} short</small>` : '')
    + (glut ? `<small class="tn tn-info">${icon('pallet', { size: 12 })}${num(glut)} glut</small>` : '')
    + `<span class="mk-cnt" title="goods shown">${num(rows.length)}</span></button></th></tr>`;
};

/**
 * marketHtml(model, filter, selected, collapsed, { expanded, facts, cat, search }) -> the table (one tbody per category,
 * then services). expanded: Set of good ids with their sub-rows open; facts: Map gid -> goodFacts(...) for those.
 */
export function marketHtml(model, filter = 'all', selected = null, collapsed = new Set(), { expanded = new Set(), facts = new Map(), cat = 'all', search = '', sort = null } = {}) {
  const head = `<thead><tr>${COLS.map(([k, label, ic, title]) => k === 'act' ? `<th scope="col" class="c-act"></th>`
    : `<th scope="col" class="c-${k}${NUMCOL.has(k) ? ' n' : ''}" ${sortAttrs('market', k, sort, title)}>${icon(ic, { size: 18, label: label || title })}<span class="mk-hl">${esc(label)}</span>${sortMark(sort, k)}</th>`).join('')}</tr></thead>`;
  const q = String(search ?? '').trim().toLowerCase();
  let body = '', shown = 0;
  const block = (c, ic, rows) => {
    if (cat !== 'all' && cat !== c) return;
    const kept = rows.filter((r) => keep(r, filter) && (!q || r.name.toLowerCase().includes(q) || r.gid.includes(q)));
    if (!kept.length) return;
    shown += kept.length;
    const shut = collapsed.has(c);
    body += `<tbody class="mk-g${shut ? ' shut' : ''}">${catHead(c, ic, kept, shut)}${shut ? '' : kept.map((r) => goodRow(r, selected, expanded.has(r.gid)) + (expanded.has(r.gid) ? subRows(r, facts.get(r.gid)) : '')).join('')}</tbody>`;
  };
  if (sort?.key) {
    const all = [...model.categories.flatMap((c) => c.rows), ...model.services]
      .filter((r) => (cat === 'all' || r.cat === cat) && keep(r, filter) && (!q || r.name.toLowerCase().includes(q) || r.gid.includes(q)));
    const label = COLS.find(([k]) => k === sort.key)?.[1] ?? sort.key;
    if (all.length) {
      shown = all.length;
      body = `<tbody class="mk-g"><tr class="mk-cat"><th colspan="${NC}" scope="rowgroup"><span class="mk-tog mk-sorted">${icon('trend', { size: 18 })}<span class="mk-cn">Sorted by ${esc(label.toLowerCase())}</span><button type="button" class="mk-unsort" data-sort-clear>${icon('cross', { size: 12 })}back to categories</button><span class="mk-cnt">${num(all.length)}</span></span></th></tr>`
        + sortRows(all, sort, MK_SORT).map((r) => goodRow(r, selected, expanded.has(r.gid)) + (expanded.has(r.gid) ? subRows(r, facts.get(r.gid)) : '')).join('') + `</tbody>`;
    }
  } else {
    for (const { cat: c, rows } of model.categories) block(c, catIcon(model, c), rows);
    block('service', 'wagon', model.services);
  }
  if (!shown) body = `<tbody><tr><td colspan="${NC}" class="empty-row">${icon('info')}Nothing matches this filter.</td></tr></tbody>`;
  return `<table class="kt mk">${head}${body}</table>`;
}

// ---------------------------------------------------------------- browser part

/** Shared V3 tab strip style (Trade uses it too). */
export const TABS_CSS = `
.vtabs { display: flex; gap: 3px; padding: 0 2px; border-bottom: 2px solid #6f6038; margin: -2px 0 8px; }
.vtabs button { flex: 1; justify-content: center; position: relative; border-radius: 3px 3px 0 0; border: 1px solid #5c4f2c; border-bottom: none; padding: 6px 10px; gap: 6px;
  font: 15px var(--serif); color: #b7ad94; text-shadow: 0 1px 2px #000;
  background: var(--noise), linear-gradient(180deg, #34424a, #39444a 70%, #1c252b); box-shadow: inset 0 1px 0 #ffffff1a, inset 0 -6px 10px #0005; }
.vtabs button.on { color: #fff4d6; font-weight: 700; border-color: var(--gold); top: 2px; padding-bottom: 8px; z-index: 1;
  background: var(--noise), linear-gradient(180deg, #4a5a63, #45525a 55%, #3c464e); box-shadow: inset 0 1px 0 #f6e3a655, inset 0 0 0 1px #00000060; }
.vtabs button:not(.on):hover:not([disabled]) { color: var(--gold-hi); background: var(--noise), linear-gradient(180deg, #3e4d56, #3f4b52); }
`;

const CSS = TABS_CSS + `
.mk-sum { display: flex; flex-wrap: wrap; row-gap: 3px; gap: 0; justify-content: flex-start; padding: 4px 6px; margin-bottom: 6px; font-size: 13px;
  background: linear-gradient(180deg, #0f171c, #18232a); border: 1px solid #4c4126; border-radius: 3px; box-shadow: inset 0 2px 5px #000b; }
.mk-stat { display: inline-flex; gap: 5px; align-items: center; padding: 0 8px; border-right: 1px solid #ffffff14; white-space: nowrap; }
.mk-stat:last-child { border-right: none; } .mk-stat .ic { color: var(--gold); }
.mk-stat small { color: var(--dim); font-size: 12px; } .mk-stat b { color: #f1e6c8; font-weight: 600; } .mk-stat b i { color: var(--dim); font-weight: 400; font-size: 11px; }
.mk-flt { margin-bottom: 6px; }
.mk-fh { width: 100%; justify-content: flex-start; gap: 10px; padding: 5px 10px; border: none; border-radius: 0; box-shadow: none; font: 17px var(--serif); color: #c9bfa5;
  background: linear-gradient(90deg, #ffffff10, #ffffff06 60%, #ffffff00); border-bottom: 1px solid #ffffff12; }
.mk-fh span { margin-left: auto; color: #f1e6c8; font-size: 14px; font-weight: 600; }
.mk-fh:hover:not([disabled]) { background: linear-gradient(90deg, #ffffff18, #ffffff08 60%, #ffffff00); border-color: #ffffff12; }
.mk-frow { display: flex; align-items: center; gap: 10px; padding: 3px 10px 3px 32px; }
.mk-frow > span:first-child { width: 80px; color: var(--dim); font-size: 13px; }
.mk-sq { display: flex; gap: 4px; flex-wrap: wrap; }
.mk-search { display: flex; align-items: center; gap: 6px; margin: 5px auto 0; width: 60%; }
.mk-search .ic { color: var(--gold); }
.mk-search input { flex: 1; font: 14px var(--serif); color: var(--ink); background: #0c1317; border: 1px solid #4c4126; border-radius: 2px; padding: 4px 8px; box-shadow: inset 0 2px 4px #000a; }
.mk-chev { display: inline-block; width: 12px; font-size: 10px; color: var(--gold); text-align: center; }
#panel[data-screen="market"] #screen { display: flex; flex-direction: column; overflow: hidden; }
.mk-screen { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.mk-screen.carded { overflow: auto; }
.mk-list { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.mk-scroll { flex: 1; min-height: 160px; overflow: auto; padding-right: 2px; }
table.mk thead th { position: sticky; z-index: 2; }
.mk-hl { display: block; font: 11px var(--serif); color: var(--dim); white-space: nowrap; }
table.mk thead th[aria-sort="ascending"] .mk-hl, table.mk thead th[aria-sort="descending"] .mk-hl { color: var(--gold-hi); }
.mk-mk { display: flex; gap: 3px; align-items: center; }
.mk-bt { position: relative; width: 34px; height: 34px; padding: 0; justify-content: center; border-radius: 50%; border: 1px solid #6f6038;
  background: radial-gradient(circle at 50% 35%, #3b4a52, #1a242a); box-shadow: 0 1px 2px #000a; }
.mk-bt:hover:not([disabled]) { border-color: var(--gold-hi); box-shadow: 0 0 6px #f6e3a688; }
.mk-bt.none { opacity: .5; filter: grayscale(.6); } .mk-bt.none:hover { opacity: 1; filter: none; }
.mk-bt b { position: absolute; right: -4px; bottom: -3px; min-width: 15px; padding: 0 3px; border-radius: 8px; font: 600 10px var(--serif); line-height: 14px; color: #1c1407;
  background: radial-gradient(circle at 50% 30%, #f6e3a6, #c49a40 70%, #7d6128); box-shadow: 0 0 0 1px #000; }
.mk-more { padding: 1px 5px; font-size: 11px; background: none; border-color: #6f6038; box-shadow: none; color: var(--gold-hi); }
.mk-bt2 .lk { font-weight: 600; }
table.mk tr.mk-site { background: linear-gradient(180deg, #33485a, #2b3e4c); }
table.mk tr.mk-site td:first-child { padding-left: 74px; }
.mk-plan { padding: 1px 7px; font-size: 12px; gap: 4px; }
.mk-sorted { cursor: default; } .mk-unsort { margin-left: 10px; padding: 1px 7px; font: 12px var(--serif); font-variant: normal; letter-spacing: 0; gap: 4px; }
table.mk { border-spacing: 0 3px; font-size: 13.5px; }
table.mk thead th { top: 0; padding: 3px 6px 4px; text-align: center; border-bottom: 1px solid #6f6038;
  background: linear-gradient(180deg, #404c53, #1b252b); box-shadow: inset 0 1px 0 #ffffff14; }
table.mk thead th .ic { color: var(--gold-hi); filter: drop-shadow(0 1px 1px #000); }
table.mk thead th.c-good { text-align: left; padding-left: 40px; }
table.mk tbody tr.mk-cat { background: none; box-shadow: none; }
table.mk tr.mk-cat th { position: static; padding: 6px 0 1px; background: none; border: none; }
.mk-tog { width: 100%; justify-content: flex-start; border-radius: 2px; padding: 3px 10px 3px 6px; gap: 8px; font: 600 15px var(--title); font-variant: small-caps; letter-spacing: .05em; color: var(--gold-hi);
  background: linear-gradient(180deg, #2b2a22, #1d1c16); border: 1px solid #6f6038; box-shadow: inset 0 1px 0 #ffffff14, 0 1px 2px #000a; }
.mk-tog:hover:not([disabled]) { border-color: var(--gold); background: linear-gradient(180deg, #38362b, #24221a); }
.mk-tog .mk-cn { text-transform: capitalize; }
.mk-tog small { font: 12px var(--serif); font-variant: normal; letter-spacing: 0; display: inline-flex; gap: 3px; align-items: center; }
.mk-cnt { margin-left: auto; min-width: 26px; padding: 0 7px; border-radius: 9px; text-align: center; font: 600 12px var(--serif); color: #1c1407; text-shadow: none;
  background: radial-gradient(circle at 50% 30%, #f6e3a6, #c49a40 70%, #7d6128); box-shadow: 0 0 0 1px #000, inset 0 1px 0 #fff8; }
table.mk tr.mk-row { background: linear-gradient(90deg, color-mix(in srgb, var(--gc, #6f6038) 30%, transparent) 0%, color-mix(in srgb, var(--gc, #6f6038) 14%, transparent) 38%, transparent 55%), var(--row); box-shadow: inset 0 1px 0 #ffffff26, inset 0 -1px 0 #0008, 0 1px 2px #000a; }
table.mk tr.mk-row:hover { background: linear-gradient(90deg, color-mix(in srgb, var(--gc, #6f6038) 34%, transparent) 0%, transparent 55%), var(--row-hi); }
table.mk tr.mk-row td { padding: 3px 6px; vertical-align: middle; height: 44px; }
table.mk tr.mk-row.mk-dead td:not(.c-good):not(.c-act) { opacity: .55; }
table.mk tr.mk-row.mk-dead .mk-none { color: var(--dim); font-style: italic; }
table.mk tr.mk-row td:first-child { border-left: 4px solid var(--gc, #6f6038); border-radius: 2px 0 0 2px; padding-left: 2px; }
table.mk tr.mk-row td:last-child { border-radius: 0 2px 2px 0; }
table.mk tr.mk-row.sel, table.mk tr.mk-row.opened { box-shadow: inset 0 0 0 1px var(--gold), 0 1px 3px #000c; }
.mk-g1 { display: flex; gap: 7px; align-items: center; } .mk-g1 > .ic { filter: drop-shadow(0 2px 2px #000c); }
.mk-exp { width: 20px; height: 26px; padding: 0; justify-content: center; background: none; border: none; box-shadow: none; }
.mk-exp:hover:not([disabled]) { background: #ffffff12; } .mk-chev.sp { width: 20px; }
.mk-nm { display: flex; flex-direction: column; gap: 1px; min-width: 128px; } .mk-nm a.lk, .mk-nmt { font-size: 15px; font-weight: 600; text-shadow: 0 1px 2px #000; }
.mk-chips { display: flex; gap: 3px; flex-wrap: wrap; } .mk-chips .chip { font-size: 10.5px; padding: 0 4px 0 2px; line-height: 15px; }
.mk-p { display: flex; gap: 6px; align-items: center; justify-content: center; } .mk-p .num { font-size: 15px; font-weight: 600; color: #fff2cf; text-shadow: 0 1px 2px #000; } .mk-p .dl { font-size: 11px; }
.mk-trend { display: inline-flex; flex-direction: column; align-items: center; gap: 1px; } .mk-trend svg { display: block; }
.mk-chg { font-size: 11.5px; color: var(--muted, #b9b29a); }   /* neutral (bible s.6.1) */
.mk-stack { display: inline-flex; flex-direction: column; align-items: center; gap: 2px; }
td.c-base, td.c-bal, td.c-price { text-align: center; }
table.mk td.n .num { font-size: 14px; font-weight: 600; color: #f1e6c8; text-decoration: underline; text-decoration-color: #ffffff40; text-underline-offset: 3px; text-shadow: 0 1px 2px #000; }
.mk-io { display: flex; flex-direction: column; align-items: flex-end; gap: 0; } .mk-io .num { font-size: 12.5px !important; text-decoration: none !important; }
.mk-acts { display: flex; gap: 3px; justify-content: flex-end; }
table.mk tr.mk-subh { background: none; box-shadow: none; }
table.mk tr.mk-subh td { padding: 4px 6px 0 46px; border-left: none !important; color: var(--gold); font-size: 12.5px; font-style: italic; }
table.mk tr.mk-subh td span { display: inline-flex; gap: 5px; align-items: center; } table.mk tr.mk-subh small { color: var(--dim); margin-left: 8px; }
table.mk tr.mk-sub { background: linear-gradient(180deg, #4b6273, #3a5061 60%, #30454f); box-shadow: inset 0 1px 0 #ffffff22, 0 1px 2px #0009; }
table.mk tr.mk-sub td { padding: 2px 6px; height: 32px; font-size: 13px; }
table.mk tr.mk-sub td:first-child { border-left: none; padding-left: 40px; box-shadow: inset 34px 0 0 #1a242b; }
table.mk tr.mk-sub.none td { color: var(--dim); font-style: italic; }
table.mk tr.mk-sub .mk-p .num { font-size: 13px; }
.mk-g2 { display: flex; gap: 6px; align-items: center; } .mk-g2 small { color: var(--dim); } .mk-g2 .chip { font-size: 10.5px; }
.mk-cardbox:empty { display: none; }
.mk-screen.carded .mk-list, .mk-screen.carded .mk-sumbox { display: none; }
` + KIT_CSS + CARD_CSS + SORT_CSS;
function injectCss(key, css) {
  if (typeof document === 'undefined' || document.getElementById(key)) return;
  const st = document.createElement('style'); st.id = key; st.textContent = css; document.head.append(st);
}

let el = null, ctxR = null, filter = 'all', selected = null, card = null, cardWeek = -1, cardBusy = false, sent = null;
let fCat = 'all', search = '', fOpen = false, cardTab = 'mine', sort = { key: null, dir: -1 };
const collapsed = new Set(), expanded = new Set();

async function refreshCard(force = false) {
  if (!el || !selected) return;
  const store = ctxR.store;
  if ((!force && cardBusy) || (!force && card?.gid === selected && store.week - cardWeek < 4)) { drawCard(); return; }
  const ticket = cardBusy = {};
  const gid = selected;
  drawCard();
  try {
    const data = await loadGoodCard(ctxR, gid);
    if (cardBusy === ticket && gid === selected) { card = data; cardWeek = store.week; }
  } catch (e) {
    if (cardBusy === ticket && gid === selected) card = { gid, error: e.message };
  } finally { if (cardBusy === ticket) cardBusy = false; }
  drawCard();
}

function drawCard() {
  const box = el?.querySelector('.mk-cardbox');
  if (!box) return;
  el.querySelector('.mk-screen')?.classList.toggle('carded', !!selected);
  if (!selected) { box.innerHTML = ''; return; }
  const model = marketModel(ctxR.store, ctxR.tables, ctxR.me);
  const rows = model.categories.flatMap((c) => c.rows);
  const at = rows.findIndex((r) => r.gid === selected);
  const row = rows[at];
  const nav = { prev: rows[at - 1]?.gid ?? null, next: rows[at + 1]?.gid ?? null };
  const facts = goodFacts(ctxR.store, ctxR.tables, ctxR.me, selected);
  const opened = expandedDetails();
  box.innerHTML = goodCardHtml({ row, model, tables: ctxR.tables, facts, nav, tab: cardTab,
    card: card?.gid === selected ? card : null, sent: sent?.gid === selected ? sent.text : null });
  restoreDetails(opened);
}

function expandedDetails() {
  return [...el.querySelectorAll('details[data-visit-key][open]')].map(d => d.dataset.visitKey);
}
function restoreDetails(keys) {
  for (const d of el.querySelectorAll('details[data-visit-key]')) if (keys.includes(d.dataset.visitKey)) d.open = true;
}
export function captureVisit() {
  return { filter, selected, fCat, search, fOpen, cardTab, sort, expanded: [...expanded], collapsed: [...collapsed],
    opened: expandedDetails(), scroll: el.querySelector('.mk-scroll').scrollTop };
}
export function restoreVisit(v) {
  ({ filter, selected, fCat, search, fOpen, cardTab } = v);
  if (v.sort) sort = v.sort;
  expanded.clear(); collapsed.clear();
  v.expanded.forEach(g => expanded.add(g)); v.collapsed.forEach(k => collapsed.add(k));
  drawFilters(); draw(); drawCard(); restoreDetails(v.opened);
  el.querySelector('.mk-scroll').scrollTop = v.scroll;
}


function onClick(e) {
  if (e.target.closest('[data-open]')) return;   // the shell opens linked panels (Back works)
  if (e.target.closest('[data-sort-clear]')) { sort = { key: null, dir: -1 }; draw(); return; }
  const so = e.target.closest('[data-sort-scope="market"]');
  if (so) { sort = nextSort(sort, so.dataset.sort, so.dataset.sort !== 'good'); draw(); return; }
  const t = e.target.closest('[data-mtab]');
  if (t) {
    const tab = MK_TABS.find((x) => x.id === t.dataset.mtab);
    if (tab?.open) ctxR.open(tab.open[0], { ...tab.open[1], ...(selected ? { good: selected } : {}) });   // the open good goes along
    else if (selected) ctxR.returnToMarketList();
    return;
  }
  const gt = e.target.closest('[data-gtab]');
  if (gt) { cardTab = gt.dataset.gtab; drawCard(); return; }
  if (e.target.closest('[data-fopen]')) { fOpen = !fOpen; drawFilters(); draw(); return; }
  const fc = e.target.closest('[data-fcat]');
  if (fc) { fCat = fc.dataset.fcat; drawFilters(); draw(); return; }
  const x = e.target.closest('[data-exp]');
  if (x) { const g = x.dataset.exp; if (expanded.has(g)) expanded.delete(g); else expanded.add(g); draw(); return; }
  const c = e.target.closest('[data-cat]');
  if (c) { const k = c.dataset.cat; if (collapsed.has(k)) collapsed.delete(k); else collapsed.add(k); draw(); return; }
  const f = e.target.closest('[data-filter]');
  if (f) { filter = f.dataset.filter; drawFilters(); draw(); return; }
  const a = e.target.closest('[data-act]');
  if (a) {
    goodCardAction(ctxR, a.dataset.act, { gid: a.dataset.gid, capId: a.dataset.cap }, (msg) => {
      if (msg === 'close') return ctxR.returnToMarketList();
      sent = { gid: a.dataset.gid, text: msg };
      draw(); drawCard();
    });
    return;
  }
  const g = e.target.closest('[data-good]');
  if (g && !e.target.closest('[data-explain]')) ctxR.open('market', { good: g.dataset.good });
}

function onInput(e) {
  if (!e.target.matches?.('[data-search]')) return;
  search = e.target.value; draw();
  const sum = el.querySelector('.mk-fh span');
  if (sum) sum.textContent = search ? `“${search}”` : 'All goods';
}

function drawFilters() {
  if (!el || !ctxR.store.snap) return;
  const model = marketModel(ctxR.store, ctxR.tables, ctxR.me);
  el.querySelector('.mk-fbox').innerHTML = filtersHtml(model, { filter, cat: fCat, search, open: fOpen });
}

function draw() {
  if (!el || !ctxR.store.snap) return;
  const model = marketModel(ctxR.store, ctxR.tables, ctxR.me);
  el.querySelector('.mk-sumbox').innerHTML = summaryHtml(model, marketSummary(model, ctxR.store, ctxR.me));
  if (!el.querySelector('.mk-fbox').innerHTML) drawFilters();
  if (!selected) {
    const facts = new Map([...expanded].map((g) => [g, goodFacts(ctxR.store, ctxR.tables, ctxR.me, g)]));
    const sc = el.querySelector('.mk-scroll'), top = sc.scrollTop;
    sc.innerHTML = marketHtml(model, filter, selected, collapsed, { expanded, facts, cat: fCat, search, sort });
    sc.scrollTop = top;
  }
}

export function mount(target, ctx) {
  injectCss('css-market', CSS);
  el = target; ctxR = ctx;
  selected = ctx.args?.good ?? null; card = null; cardWeek = -1; sent = null; cardTab = ctx.args?.cardTab ?? 'mine';
  if (ctx.args?.filter && FILTERS.some((f) => f.id === ctx.args.filter)) filter = ctx.args.filter;
  el.innerHTML = `<section class="mk-screen" data-screen="market">
    ${tabsHtml('goods')}
    <div class="mk-sumbox"></div>
    <div class="mk-list"><div class="mk-fbox"></div><div class="mk-scroll"></div></div>
    <div class="mk-cardbox"></div></section>`;
  el.addEventListener('click', onClick);
  el.addEventListener('input', onInput);
  trendWeek = -1;
  draw();
  refreshTrends();
  if (selected) refreshCard(true);
}

export function update(snap, ctx) {
  if (!el) return;
  ctxR = { ...ctxR, ...ctx };
  draw();
  refreshTrends();
  if (selected) refreshCard(false);
}

export function unmount() {
  el?.removeEventListener('click', onClick);
  el?.removeEventListener('input', onInput);
  el = null; card = null; cardBusy = false;
}
