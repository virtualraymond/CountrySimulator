// Market view (P9 U5; specs/P9-screens.md s.8 T5). Rows by category (goods, then services; table order); filters
// export / import. No prices here (Raymond 17 Dec 2026: prices exist only in states; each state's market shows them):
// every column is a national sum over the player's own states (supply, demand, stock + store, Σ shippedIn / Out, as T5
// "Reads" says); the crane chip shows the worker's nComing ("+x% coming", red ▼ above INVEST.DEMAND_GROWTH).
// Clicking a good opens its card (ui/screens/goodcard.js). Screens read only snapshots and detail replies (R1, R2);
// missing fields show "not yet" (R8).
//
// Pure parts (Node-testable): marketModel(store, tables, me), marketHtml(model, filter, selected, collapsed, opts), keep(),
//   FILTERS, marketSummary(model, store, me), summaryHtml, filtersHtml, tabsHtml(on), TABS_CSS.
//
// Look (V3 market panel, nested): bevelled tabs, a thin market-wide line (balance, GDP, shortages, gluts), a shut GDP block, a collapsible Filters block (label + square icon
// toggles, search), collapsible category bands with counts, one row per good (icon, name, makers,
// surplus / shortage over a centre bar, sell / buy orders, stocks, imports / exports, round action buttons).
// Clicking a row (or its chevron) opens nested sub-rows: its orders in each of your states, the buildings that make it and those that use
// it; every state / building / good name opens that panel (shell [data-open], so Back works).

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { value, chip } from '../kit/chips.js';
import { balanceBar } from '../kit/bar.js';
import { ok, num, pct, money, qtyText, ARROW, DASH, MINUS } from '../kit/fmt.js';
import { comingChip, priceId, spriceId, goodName, stateName, KIT_CSS } from '../kit/pricetip.js';
import { priceChip } from '../kit/pricechip.js';
import { treemap } from '../kit/treemap.js';
import { table } from '../kit/table.js';
import { inputBand, buildingIcon } from './goodcard.js';
import { createGoodPane } from './good.js';
import { worldShare } from './gmodel.js';
import { sortRows, nextSort, sortMark, sortAttrs, SORT_CSS } from '../kit/sort.js';

export const id = 'market';

export const FILTERS = Object.freeze([
  { id: 'all', label: 'All', icon: 'market' },
  { id: 'export', label: 'Exporting', icon: 'ship' },
  { id: 'import', label: 'Importing', icon: 'crate' },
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
  // open: you have a method of that building that makes the good (core/research/gates.js methodOpen); true without research data
  const techA = A.tech, techIds = ids.techs ?? [], techAt = new Map(techIds.map((x, i) => [x, i]));
  const knows = (t) => { const i = techAt.get(t); return i != null && techA[me * techIds.length + i] === 1; };
  const canMake = (type, gid) => !techA || !techIds.length || (tables?.methods?.rows ?? []).some((m) => m.building === type && !m.openTech
    && (m.outputs ?? []).some((o) => o.good === gid) && (m.start || (m.needs ?? []).every(knows)));
  const makersOf = (gid) => (catalogue.output.get(gid) ?? []).map((type) => ({ type, name: bName(type), sites: sites.get(type) ?? 0, open: canMake(type, gid) }))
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
    const glutStates = A.band ? own.filter(s => A.band[s * nG + g] < 0).length : 0;
    const unfilled = A.fill && A.demand ? own.reduce((t, s) => {
      const j = s * nG + g;
      return t + A.demand[j] * Math.max(0, 1 - A.fill[j]);
    }, 0) : undefined;
    const nc = A.nComing?.[me * nG + g];
    const valueOf = (arr) => (arr && A.price ? own.reduce((t, s) => t + (arr[s * nG + g] || 0) * (A.price[s * nG + g] || 0), 0) : undefined);
    byCat.get(cat).push({
      gid, name: goodName(tables, gid), cat, makers: makersOf(gid),
      price: A.price?.[i], last: A.lastPrice?.[i], base: baseAt(i), band: bandAt(i), shortStates, glutStates, unfilled,
      supply: sumOver(A.supply, own, nG, g), demand: sumOver(A.demand, own, nG, g),
      stock: A.stock ? sumOver(A.stock, own, nG, g) + (A.store ? sumOver(A.store, own, nG, g) : 0) : undefined,
      imports: sumOver(A.shippedIn, own, nG, g), exports: sumOver(A.shippedOut, own, nG, g),
      wantedV: valueOf(A.demand), supplyV: valueOf(A.supply), madeV: valueOf(A.made ?? A.supply), world: worldShare(store, me, gid), importsV: valueOf(A.shippedIn), exportsV: valueOf(A.shippedOut),
      coming: nc, comingExplain: nationId ? `coming:${nationId}:${gid}` : null,
      short: shortStates > 0, glut: glutStates > 0,
      explain: capId ? priceId(capId, gid) : null,
    });
  }
  const svc = [];
  for (let k = 0; k < nK; k++) {
    const kid = services[k], i = cap * nK + k;
    if (kid === 'construction') continue;   // construction points have no price and no market (Raymond, 17 Dec 2026)
    const serviceBand = j => inputBand(A.sPrice?.[j], A.sBase?.[j], A.sBand?.[j]);
    svc.push({ gid: kid, name: goodName(tables, kid), cat: 'service', service: true,
      price: A.sPrice?.[i], last: A.sLastPrice?.[i], base: A.sBase?.[i], band: serviceBand(i),
      supply: sumOver(A.sSupply, own, nK, k), demand: sumOver(A.sDemand, own, nK, k),
      wantedV: A.sDemand && A.sPrice ? own.reduce((t, s) => t + (A.sDemand[s * nK + k] || 0) * (A.sPrice[s * nK + k] || 0), 0) : undefined,
      supplyV: A.sSupply && A.sPrice ? own.reduce((t, s) => t + (A.sSupply[s * nK + k] || 0) * (A.sPrice[s * nK + k] || 0), 0) : undefined,
      shortStates: own.filter(s => serviceBand(s * nK + k) > 0).length, glutStates: A.sBand ? own.filter(s => A.sBand[s * nK + k] < 0).length : 0,
      short: own.some(s => serviceBand(s * nK + k) > 0), glut: anyOver(A.sBand, own, nK, k, (b) => b < 0),
      explain: capId ? spriceId(capId, kid) : null });
  }
  return { cap, capId, capName: stateName(tables, capId), nationId, categories: cats.map((c) => ({ cat: c, rows: byCat.get(c) })), services: svc };
}

/** keep(row, filter) -> whether a row passes the filter. */
export function keep(row, filter) {
  switch (filter) {
    case 'export': return ok(row.exports) && row.exports > 0;
    case 'import': return ok(row.imports) && row.imports > 0;
    default: return true;
  }
}

/** marketSummary(model, store, me) -> the strip's numbers: weekly value bought / imported / exported, short / glut counts. */
export function marketSummary(model, store, me) {
  const rows = model.categories.flatMap((c) => c.rows);
  const val = (k) => rows.reduce((t, r) => t + (ok(r[k + 'V']) ? r[k + 'V'] : 0), 0);
  return {
    goods: rows.length, short: rows.filter((r) => r.short).length + model.services.filter((r) => r.short).length,
    glut: rows.filter((r) => r.glut).length, sold: val('made'), offered: val('supply'), goodsWanted: val('wanted'), wanted: val('wanted') + model.services.reduce((t, r) => t + (ok(r.wantedV) ? r.wantedV : 0), 0), imports: val('imports'), exports: val('exports'),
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
  { id: 'food', label: 'Food', icon: 'basket' },
  { id: 'overview', label: 'Overview', icon: 'trade', trade: 'overview' },
  { id: 'byGood', label: 'Imports & Exports', icon: 'ship', trade: 'goods', withGood: true },
  { id: 'routes', label: 'Routes', icon: 'trade', trade: 'routes', withGood: true },
  { id: 'tariff', label: 'Tariffs', icon: 'tax', trade: 'tariff' },
  { id: 'overrides', label: 'Trade orders', icon: 'shield', trade: 'overrides', withGood: true },
  { id: 'agreements', label: 'Agreements', icon: 'diplomacy', trade: 'agreements' },
]);
/** The one tab strip of Market and Trade (Trade marks its own tab with the same ids). */
export const tabsHtml = (on = 'goods') => `<nav class="vtabs" role="tablist">${MK_TABS.map((t) => `<button type="button" role="tab" data-mtab="${t.id}"${t.id === on ? ' class="on" aria-selected="true"' : ''}>${esc(t.label)}</button>`).join('')}</nav>`;

const stat = (ic, label, html, title = '', cls = '') => `<span class="mk-stat${cls}" title="${esc(title || label)}">${icon(ic, { size: 14, label })}<small>${esc(label)}</small><b>${html}</b></span>`;

/**
 * summaryHtml(model, sum) -> the thin market-wide line above every tab (V3: Balance · GDP · …). Only figures about the
 * whole market: imports, exports and tariffs belong to the trade tabs, per-good figures to the table.
 */
export function summaryHtml(model, sum) {
  const made = ok(sum.sold) && sum.sold > 0;   // week 0 has no output yet: show a dash, not a false deficit
  // sell orders minus buy orders, as the Balance column: what is made minus every buy order counted goods passing
  // through with traders, and every input order, as a deficit (Raymond's game of 18 Dec read -£14k beside GDP £496)
  const bal = made && ok(sum.offered) && ok(sum.goodsWanted) ? sum.offered - sum.goodsWanted : null;
  const sign = ok(bal) && Math.abs(bal) >= 0.005 ? (bal > 0 ? ' pos' : ' neg') : '';
  return `<div class="mk-sum">`
    + stat('trade', 'Balance', ok(bal) ? `${bal > 0 ? '+' : ''}${esc(money(bal))}` : DASH, 'Sell orders minus buy orders for goods in your states, a week, each state at its own price: the Balance column added up', sign)
    + stat('coin', 'GDP', made ? `${esc(money(sum.sold))}<i>/wk</i>` : DASH, 'What your states make a week, each state at its own price')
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
    <div class="mk-fhrow"><button type="button" class="mk-fh" data-fopen aria-expanded="${open}"><b class="mk-chev">${open ? '▼' : '▶'}</b>Filters</button>
    <label class="mk-search">${icon('why', { size: 16, label: 'search' })}<input type="search" data-search placeholder="Search goods…" value="${esc(search)}"></label><span class="mk-fsum">${esc(summary)}</span></div>
    ${open ? `<div class="mk-frow"><span>Show</span><span class="mk-sq">${FILTERS.map((f) => `<button type="button" class="sqt${f.id === filter ? ' on' : ''}" data-filter="${f.id}" title="${esc(f.label)}" aria-pressed="${f.id === filter}">${icon(f.icon, { size: 16, label: f.label })}</button>`).join('')}</span></div>
    <div class="mk-frow"><span>Category</span><span class="mk-sq"><button type="button" class="sqt${cat === 'all' ? ' on' : ''}" data-fcat="all" title="every category">${icon('market', { size: 16, label: 'all' })}</button>${cats.map((c) => `<button type="button" class="sqt${c === cat ? ' on' : ''}" data-fcat="${esc(c)}" title="${esc(c)}">${icon(catIcon(model, c), { size: 20, label: c })}</button>`).join('')}</span></div>` : ''}
  </div>`;
}

const COLS = [
  ['good', 'Good', 'market', 'Click a row to open the good beside the table'],
  ['made', 'Produced by', 'building', 'Buildings that make it (the number is how many sites you have)'],
  ['rank', 'Rank', 'trend', 'Your rank among the nations by output of the good, and your share of the world\'s output'],
  ['bal', 'Balance /wk', 'trade', 'Sell orders minus buy orders in your states, a week: plus is surplus, minus is shortage; the small figure is the gap as a share of the larger side; sorts by the gap\'s value'],
  ['sell', 'Sell /wk', 'pallet', 'Offered for sale a week in your states'],
  ['buy', 'Buy /wk', 'demand', 'Wanted a week in your states'],
  ['stock', 'Stocks', 'crate', 'Stocks and state stores in your states'],
  ['trade', 'Imp / Exp /wk', 'ship', 'Imports (▼) and exports (▲) a week'],
];
// a last column takes the spare width, so the data columns stay packed to the left; a short good's row puts its actions there
const PAD = '<td class="c-pad" aria-hidden="true"></td>';
const NC = COLS.length + 1;
const NUMCOL = new Set(['sell', 'buy', 'stock', 'trade']);

/** gapValue(r) -> sell orders minus buy orders a week in money, each state at its own price (null when the row has no values). */
export const gapValue = (r) => (ok(r.supplyV) && ok(r.wantedV) ? r.supplyV - r.wantedV : null);

/** Sort keys of the market table (header click). */
export const MK_SORT = Object.freeze({
  rank: (r) => (ok(r.world?.rank) && r.world.share > 0 ? r.world.rank : null),
  good: (r) => r.name,
  made: (r) => (r.makers ? r.makers.reduce((t, m) => t + m.sites, 0) : null),
  bal: (r) => (ok(r.supply) && ok(r.demand) ? (gapValue(r) ?? r.supply - r.demand) : null),   // by value, so costly gaps come first
  sell: (r) => r.supply,
  buy: (r) => r.demand,
  stock: (r) => r.stock,
  trade: (r) => (ok(r.imports) || ok(r.exports) ? (r.imports ?? 0) - (r.exports ?? 0) : null),
});

/** makersHtml(row) -> the producer building icons of a good (up to 3); the row opens the good, the icons open that building type. */
function makersHtml(r) {
  if (r.service || !r.makers?.length) return '';
  const shown = r.makers.slice(0, 3);
  const more = r.makers.length - shown.length;
  return `<div class="mk-mk">${shown.map((m) => `<button type="button" class="mk-bt${m.sites ? '' : ' none'}" data-open="planner" data-args="${esc(JSON.stringify({ type: m.type, good: r.gid, role: 'output' }))}" title="${esc(`${m.name}: ${m.sites ? `${m.sites} of yours` : 'none built'}`)}">${icon(buildingIcon(m.type), { size: 26, label: m.name })}${m.sites ? `<b>${m.sites}</b>` : ''}</button>`).join('')}${more > 0 ? `<span class="mk-more" title="${more} more building types">+${more}</span>` : ''}</div>`;
}

/** noMarket(r) -> true when nobody in the nation makes, buys, stocks or trades the good (shown as "no market"). */
export const noMarket = (r) => !r.service && ![r.supply, r.demand, r.stock, r.imports, r.exports].some((v) => Number.isFinite(v) && v > 1e-9);

/** shown(v) -> a quantity as the table prints it (whole numbers from 10 up), so the balance agrees with the orders. */
const shown = (v) => (ok(v) && Math.abs(v) >= 10 ? Math.round(v) : v);
const q = (v) => `<span class="num">${esc(qtyText(v))}</span>`;

/** rankHtml(r) -> '#2 · 13%': your rank among the nations by output, and your share of the world's output (nothing when you make none). */
export function rankHtml(r) {
  const w = r.world;
  if (r.service || !ok(w?.rank) || !(w.share > 0)) return '<span class="mk-z" title="You make none of it">—</span>';
  return `<span class="mk-rk" title="Rank among the nations by output, and your share of the world's output"><b>#${esc(num(w.rank))}</b> · ${esc(pct(w.share))}</span>`;
}

/** balHtml(r) -> the balance as a readable signed number, the gap ÷ the larger side (never over 100%), and a centre bar of the same length. */
export function balHtml(r) {
  const s = shown(r.supply), d = shown(r.demand);
  if (!ok(s) || !ok(d)) return `<span class="mk-z">${DASH}</span>`;
  const gap = s - d, top = Math.max(s, d, 1e-9), even = num(Math.abs(gap)) === num(0);
  const k = even ? 'even' : gap > 0 ? 'sur' : 'sho', sign = gap > 0 ? '+' : MINUS;
  const w = Math.min(50, Math.abs(gap) / top * 50);
  const share = !even ? `${sign}${pct(Math.abs(gap) / top)}` : '';
  const gv = gapValue(r), worth = !even && ok(gv) ? ` · gap worth ${money(Math.abs(gv))} a week, each state at its own price` : '';
  return `<div class="mk-bal" title="${esc(`offered ${num(s)} · wanted ${num(d)} a week${worth}`)}"><span class="mk-bn ${k}">${even ? '±0' : `${sign}${esc(num(Math.abs(gap)))}`}${share ? `<small>${esc(share)}</small>` : ''}</span>`
    + `<span class="bal-bar">${even ? '' : `<i class="${k}" style="width:${w.toFixed(1)}%"></i>`}<s></s></span></div>`;
}

/** actHtml(r) -> what the player can do about a good his states are short of: build a maker, or open its trade orders. */
export function actHtml(r) {
  const s = shown(r.supply), d = shown(r.demand);
  if (r.service || !ok(s) || !ok(d) || !(d > s) || num(d - s) === num(0)) return '';
  const m = r.makers?.find((x) => x.open !== false);   // a building you have the method for; none: only trade can fill the gap
  return `<span class="mk-do">${m ? `<button type="button" class="mk-act" data-open="planner" data-args="${esc(JSON.stringify({ type: m.type, good: r.gid, role: 'output' }))}" title="${esc(`Build a ${m.name} to make ${r.name}`)}">${icon('building', { size: 13 })}Build</button>` : ''}`
    + `<button type="button" class="mk-act" data-open="trade" data-args="${esc(JSON.stringify({ tab: 'overrides', good: r.gid }))}" title="${esc(`Trade orders for ${r.name}: guarantee supply or ban exports`)}">${icon('ship', { size: 13 })}Import</button></span>`;
}

function goodRow(r, sel) {
  const dead = noMarket(r);
  const chips = [r.service || r.coming === undefined ? '' : comingChip(r.coming, { explain: r.comingExplain })].filter(Boolean).join('');
  const cells = {
    rank: rankHtml(r),
    good: `<div class="mk-g1">${icon(r.service ? 'wagon' : `g-${r.gid}`, { size: 28, label: r.name })}<span class="mk-nm"><b class="mk-nmt">${esc(r.name)}</b>${chips ? `<span class="mk-chips">${chips}</span>` : ''}</span></div>`,
    made: makersHtml(r),
    bal: dead ? '<span class="mk-none" title="Nobody in your nation makes, buys or trades it yet">— not traded</span>' : balHtml(r),
    sell: dead ? '' : q(r.supply), buy: dead ? '' : q(r.demand),
    stock: r.service || dead ? '' : q(r.stock),
    trade: r.service || dead ? '' : !(r.imports > 5e-4) && !(r.exports > 5e-4) ? '<span class="mk-z" title="no imports or exports">—</span>'
      : `<div class="mk-io">${r.imports > 5e-4 ? `<span class="mk-in" title="imports a week">${ARROW.down} ${q(r.imports)}</span>` : ''}${r.exports > 5e-4 ? `<span class="mk-out" title="exports a week">${ARROW.up} ${q(r.exports)}</span>` : ''}</div>`,
  };
  return `<tr class="mk-row${r.service ? ' mk-svc' : ''}${dead ? ' mk-dead' : ''}${r.gid === sel ? ' sel' : ''}" data-key="${esc(r.gid)}" style="--gc:var(--gc-${esc(r.cat)})">${COLS.map(([k]) => `<td class="c-${k}${NUMCOL.has(k) ? ' n' : ''}">${cells[k]}</td>`).join('')}${dead ? PAD : `<td class="c-pad">${actHtml(r)}</td>`}</tr>`;
}

const catHead = (cat, ic, rows, shut) => {
  return `<tr class="mk-cat${shut ? ' shut' : ''}"><th colspan="${NC}" scope="rowgroup"><button type="button" class="mk-tog" data-cat="${esc(cat)}" aria-expanded="${!shut}">`
    + `<span class="mk-cl"><b class="mk-chev">${shut ? '▶' : '▼'}</b>${icon(ic, { size: 22, label: cat })}<span class="mk-cn">${esc(CAT_NAMES[cat] ?? cat)}</span></span>`
    + `<span class="mk-cnt" title="goods shown">${num(rows.length)}</span></button></th></tr>`;
};
const CAT_NAMES = Object.freeze({ staple: 'Staple goods', raw: 'Raw materials', energy: 'Energy', industrial: 'Industrial goods', consumer: 'Consumer goods', luxury: 'Luxury goods', military: 'Military goods', service: 'Services' });

/**
 * marketHtml(model, filter, selected, collapsed, { cat, search, sort }) -> the table (one tbody per category, then services; a header click
 * sorts and flattens the bands). A row opens the good beside the table (market.js), so there are no sub-rows.
 */
export function marketHtml(model, filter = 'all', selected = null, collapsed = new Set(), { cat = 'all', search = '', sort = null, deadOpen = new Set() } = {}) {
  const head = `<thead><tr>${COLS.map(([k, label, ic, title]) => `<th scope="col" class="c-${k}${NUMCOL.has(k) ? ' n' : ''}" ${sortAttrs('market', k, sort, title)}>${icon(ic, { size: 16, label: label || title })}<span class="mk-hl">${esc(label)}</span>${sortMark(sort, k)}</th>`).join('')}<th class="c-pad" aria-hidden="true"></th></tr></thead>`;
  const text = String(search ?? '').trim().toLowerCase();
  let body = '', count = 0;
  // goods nobody makes, buys or trades fold into one line at the end of their band (a search shows them unfolded)
  const rowsHtml = (key, rows) => {
    const live = rows.filter((r) => !noMarket(r)), dead = rows.filter(noMarket);
    if (!dead.length) return live.map((r) => goodRow(r, selected)).join('');
    const open = !!text || deadOpen.has(key);
    const names = dead.map((r) => r.name).join(', ');
    return live.map((r) => goodRow(r, selected)).join('')
      + `<tr class="mk-deadh"><td colspan="${NC}"><button type="button" class="mk-dt" data-dead="${esc(key)}" aria-expanded="${open}"><b class="mk-chev">${open ? '▼' : '▶'}</b>Not traded (${num(dead.length)})<small>${esc(names)}</small></button></td></tr>`
      + (open ? dead.map((r) => goodRow(r, selected)).join('') : '');
  };
  const block = (c, ic, rows) => {
    if (cat !== 'all' && cat !== c) return;
    const kept = rows.filter((r) => keep(r, filter) && (!text || r.name.toLowerCase().includes(text) || r.gid.includes(text)));
    if (!kept.length) return;
    count += kept.length;
    const shut = collapsed.has(c);
    body += `<tbody class="mk-g${shut ? ' shut' : ''}">${catHead(c, ic, kept, shut)}${shut ? '' : rowsHtml(c, kept)}</tbody>`;
  };
  if (sort?.key) {
    const pass = (r) => (cat === 'all' || r.cat === cat) && keep(r, filter) && (!text || r.name.toLowerCase().includes(text) || r.gid.includes(text));
    const all = model.categories.flatMap((c) => c.rows).filter(pass), svc = model.services.filter(pass);
    const label = COLS.find(([k]) => k === sort.key)?.[1] ?? sort.key;
    count = all.length + svc.length;
    // services are capacity, not goods on a shelf: they keep their own band, sorted the same way
    if (count) body = `<tbody class="mk-g"><tr class="mk-cat"><th colspan="${NC}" scope="rowgroup"><span class="mk-tog mk-sorted"><span class="mk-cl">${icon('trend', { size: 18 })}<span class="mk-cn">Sorted by ${esc(label.toLowerCase())}</span><button type="button" class="mk-unsort" data-sort-clear>${icon('cross', { size: 12 })}Show categories</button></span><span class="mk-cnt">${num(all.length)}</span></span></th></tr>`
      + rowsHtml('_sorted', sortRows(all, sort, MK_SORT)) + `</tbody>`
      + (svc.length ? `<tbody class="mk-g${collapsed.has('service') ? ' shut' : ''}">${catHead('service', 'wagon', svc, collapsed.has('service'))}${collapsed.has('service') ? '' : rowsHtml('service', sortRows(svc, sort, MK_SORT))}</tbody>` : '');
  } else {
    for (const { cat: c, rows } of model.categories) block(c, catIcon(model, c), rows);
    block('service', 'wagon', model.services);
  }
  if (!count) body = `<tbody><tr><td colspan="${NC}" class="empty-row">${icon('info')}Nothing matches. Clear the filter or search.</td></tr></tbody>`;
  return `<table class="kt mk">${head}${body}</table>`;
}

// ---------------------------------------------------------------- GDP by good (treemap) and the Food tab

const CAT_COLOURS = Object.freeze({ staple: '#d9a66e', raw: '#9fc27c', energy: '#8c9aa8', industrial: '#7ea6cf', consumer: '#d98fb0', luxury: '#b79be0', military: '#c97f6a' });

/** gdpItems(model) -> treemap items: the weekly value made of each good in your states (made × price), coloured by category. */
export function gdpItems(model) {
  return model.categories.flatMap((c) => c.rows).filter((r) => ok(r.madeV) && r.madeV > 0)
    .map((r) => ({ label: r.name, value: r.madeV, icon: `g-${r.gid}`, color: CAT_COLOURS[r.cat], href: { open: 'market', args: { good: r.gid } } }));
}

/** gdpHtml(model, open) -> the collapsible GDP-composition block (V3: shut by default; nothing while no good is made). */
export function gdpHtml(model, open = false) {
  const items = gdpItems(model);
  if (!items.length) return '';
  return `<section class="mk-gdp"><button type="button" class="mk-gh" data-gdp aria-expanded="${open}"><b class="mk-chev">${open ? '▼' : '▶'}</b><span>GDP composition</span><small>each good's share of what your states make</small></button>`
    + (open ? treemap(items, { w: 520, h: 130, top: 5, fmt: money, title: '' }) : '') + `</section>`;
}

/** foodModel(store, tables, me, model) -> { staples: [row], states: [{ sid, name, fed, famine }], hunger } (pure). */
export function foodModel(store, tables, me, model) {
  const A = store?.snap?.arrays ?? {}, ids = store?.static?.ids ?? {};
  const staples = model.categories.find((c) => c.cat === 'staple')?.rows ?? [];
  const own = ownStates(store, me);
  const heads = store?.static?.statePop ?? null;
  const states = own.map((s) => ({ sid: ids.states?.[s], name: stateName(tables, ids.states?.[s]), fed: A.fed?.[s], famine: A.famineS?.[s], w: heads?.[s] ?? 1 }));
  const wt = states.reduce((a, x) => a + (ok(x.fed) ? x.w : 0), 0);
  const hunger = wt > 0 ? states.reduce((a, x) => a + (ok(x.fed) ? x.w * Math.max(0, 1 - x.fed) : 0), 0) / wt : null;
  return { staples, states, hunger };
}

/** foodHtml(f, sort) -> the Food tab: staples with price chip and balance, then how well each state is fed. */
export function foodHtml(f) {
  const cols = [{ key: 'good', label: 'Staple' }, { key: 'price', label: 'Price' }, { key: 'bal', label: 'Balance' }];
  const rows = f.staples.map((r) => ({ key: r.gid, cls: 'mk-frow2', sv: { good: r.name.toLowerCase(), price: r.price ?? null, bal: ok(r.supply) && ok(r.demand) ? r.supply - r.demand : null },
    cells: { good: `<div class="mk-g1">${icon(`g-${r.gid}`, { size: 24, label: r.name })}<b class="mk-nmt">${esc(r.name)}</b></div>`,
      price: ok(r.price) ? priceChip(r.price, r.base, { good: r.gid, name: r.name, explain: r.explain, open: false, icon: false }) : DASH,
      bal: balanceBar(shown(r.supply), shown(r.demand), { width: 84 }) } }));
  const srows = f.states.map((x) => ({ key: x.sid, sv: { state: x.name.toLowerCase(), fed: x.fed ?? null, hungry: ok(x.fed) ? 1 - x.fed : null, famine: x.famine ?? null },
    cells: { state: `<b>${esc(x.name)}</b>`, fed: ok(x.fed) ? esc(pct(Math.min(1, x.fed))) : DASH, hungry: ok(x.fed) ? esc(pct(Math.max(0, 1 - x.fed))) : DASH,
      famine: ok(x.famine) && x.famine > 0 ? `<span class="tn tn-neg">${icon('warning', { size: 13 })}${esc(pct(x.famine))} in famine</span>` : `<span class="mk-z">none</span>` } }));
  const sc = [{ key: 'state', label: 'State', sort: true }, { key: 'fed', label: 'Fed', num: true, sort: true, title: 'Share of the staple need met: plot food plus what is bought' }, { key: 'hungry', label: 'Hungry', num: true, sort: true, title: 'Share of the staple need not met' }, { key: 'famine', label: 'Famine', sort: true }];
  return `<div class="mk-food"><p class="mk-fnote">${icon('basket', { size: 15 })}Peasants eat first from their own plots and buy only the rest, so a dear staple hurts the towns more than the countryside.${ok(f.hunger) ? ` Hunger across your states: <b>${esc(pct(f.hunger))}</b> of the staple need is unmet.` : ''}</p>`
    + `<h3 class="mk-fh3">${icon('market', { size: 16 })}Staple goods</h3>${table({ cols, rows, sortId: 'mk-food', cls: 'mk-ft', empty: 'No staple goods.' })}`
    + `<h3 class="mk-fh3">${icon('state', { size: 16 })}How well each state eats</h3>${table({ cols: sc, rows: srows, sortId: 'mk-food-states', cls: 'mk-ft', empty: 'No states.' })}</div>`;
}

// ---------------------------------------------------------------- browser part

/** Shared V3 tab strip style (Trade uses it too). */
export const TABS_CSS = `
.vtabs { display: flex; flex-wrap: wrap; gap: 3px; padding: 0 2px; border-bottom: 2px solid #6f6038; margin: -2px 0 8px; }
.vtabs button { flex: 1 1 auto; justify-content: center; position: relative; border-radius: 3px 3px 0 0; border: 1px solid #5c4f2c; border-bottom: none; padding: 5px 8px; gap: 6px;
  font: 14px var(--serif); color: #b7ad94; text-shadow: 0 1px 2px #000;
  background: var(--noise), linear-gradient(180deg, #34424a, #39444a 70%, #1c252b); box-shadow: inset 0 1px 0 #ffffff1a, inset 0 -6px 10px #0005; }
.vtabs button.on { color: #fff4d6; font-weight: 700; border-color: var(--gold); top: 2px; padding-bottom: 8px; z-index: 1;
  background: var(--noise), linear-gradient(180deg, #4a5a63, #45525a 55%, #3c464e); box-shadow: inset 0 1px 0 #f6e3a655, inset 0 0 0 1px #00000060; }
.vtabs button:not(.on):hover:not([disabled]) { color: var(--gold-hi); background: var(--noise), linear-gradient(180deg, #3e4d56, #3f4b52); }
`;

const CSS = TABS_CSS + `
.mk-flt { margin-bottom: 6px; }
.mk-fhrow { display: flex; align-items: center; gap: 14px; padding-right: 10px; background: linear-gradient(90deg, #ffffff10, #ffffff06 60%, #ffffff00); border-bottom: 1px solid #ffffff12; }
.mk-fh { justify-content: flex-start; gap: 10px; padding: 5px 10px; border: none; border-radius: 0; box-shadow: none; background: none; font: 17px var(--serif); color: #c9bfa5; }
.mk-fh:hover:not([disabled]) { background: #ffffff10; }
.mk-fsum { margin-left: auto; color: #f1e6c8; font-size: 14px; font-weight: 600; white-space: nowrap; }
.mk-frow { display: flex; align-items: center; gap: 10px; padding: 3px 10px 3px 32px; }
.mk-frow > span:first-child { width: 80px; color: var(--dim); font-size: 13px; }
.mk-sq { display: flex; gap: 4px; flex-wrap: wrap; }
.mk-search { display: flex; align-items: center; gap: 6px; flex: 1; max-width: 420px; }
.mk-search .ic { color: var(--gold); }
.mk-search input { flex: 1; font: 14px var(--serif); color: var(--ink); background: #0c1317; border: 1px solid #4c4126; border-radius: 2px; padding: 4px 8px; box-shadow: inset 0 2px 4px #000a; }
.mk-chev { display: inline-block; width: 12px; font-size: 10px; color: var(--gold); text-align: center; }
#panel[data-screen="market"] #screen { display: flex; flex-direction: column; overflow: hidden; }
.mk-screen { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.mk-screen.carded { overflow: auto; }
.mk-list { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.mk-sumbox, .mk-list { width: 100%; max-width: 1280px; margin-inline: auto; }
.mk-scroll { flex: 1; min-height: 160px; overflow: auto; padding-right: 2px; }
table.mk thead th { position: sticky; z-index: 2; }
.mk-hl { display: block; font: 11px var(--serif); color: var(--dim); white-space: nowrap; }
table.mk thead th[aria-sort="ascending"] .mk-hl, table.mk thead th[aria-sort="descending"] .mk-hl { color: var(--gold-hi); }
.mk-mk { display: flex; gap: 3px; align-items: center; }
.mk-bt { position: relative; width: 38px; height: 38px; padding: 0; justify-content: center; border-radius: 50%; border: 1px solid #6f6038;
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
.mk-cl { position: sticky; left: 8px; display: inline-flex; align-items: center; gap: 8px; }   /* band title stays in view when the table scrolls sideways */
.mk-tog small { font: 12px var(--serif); font-variant: normal; letter-spacing: 0; display: inline-flex; gap: 3px; align-items: center; }
.mk-cnt { margin-left: auto; min-width: 26px; padding: 0 7px; border-radius: 9px; text-align: center; font: 600 12px var(--serif); color: #1c1407; text-shadow: none;
  background: radial-gradient(circle at 50% 30%, #f6e3a6, #c49a40 70%, #7d6128); box-shadow: 0 0 0 1px #000, inset 0 1px 0 #fff8; }
table.mk tr.mk-row { background: linear-gradient(90deg, color-mix(in srgb, var(--gc, #6f6038) 30%, transparent) 0%, color-mix(in srgb, var(--gc, #6f6038) 14%, transparent) 38%, transparent 55%), var(--row); box-shadow: inset 0 1px 0 #ffffff26, inset 0 -1px 0 #0008, 0 1px 2px #000a; }
table.mk tr.mk-row:hover { background: linear-gradient(90deg, color-mix(in srgb, var(--gc, #6f6038) 34%, transparent) 0%, transparent 55%), var(--row-hi); }
table.mk tr.mk-row { cursor: pointer; }
table.mk tr.mk-row td { padding: 2px 6px; vertical-align: middle; height: 40px; }
table.mk tr.mk-row.mk-dead td:not(.c-act) { opacity: .45; }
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
table.mk td.n .num { font-size: 14px; font-weight: 600; color: #f1e6c8; text-underline-offset: 3px; text-shadow: 0 1px 2px #000; }
table.mk tr.mk-row:hover td.n .num, table.mk tr.mk-row:hover .mk-nm a.lk { text-decoration: underline; text-decoration-color: #ffffff50; }
table.mk tr.mk-row .mk-nm a.lk { text-decoration: none; }
.mk-z { color: var(--dim); opacity: .6; }
/* columns fit their content (1%); the empty last column (c-pad) takes the spare width. Good stays pinned on the left when the table scrolls sideways. */
table.mk th:not(.c-pad), table.mk td:not(.c-pad) { width: 1%; }
table.mk .c-pad { width: auto; padding: 0; }
table.mk th.c-made, table.mk td.c-made { text-align: left; padding-left: 10px; padding-right: 10px; }
table.mk th.c-good, table.mk td.c-good { position: sticky; left: 0; }
table.mk thead th.c-good { z-index: 4; }
table.mk td.c-good { z-index: 1; padding-right: 10px;
  background: linear-gradient(90deg, color-mix(in srgb, var(--gc, #6f6038) 30%, transparent), color-mix(in srgb, var(--gc, #6f6038) 18%, transparent)), var(--row);
  box-shadow: inset 0 1px 0 #ffffff26, inset 0 -1px 0 #0008, 6px 0 6px -4px #000c; }
table.mk tr.mk-row:hover td.c-good { background: linear-gradient(90deg, color-mix(in srgb, var(--gc, #6f6038) 34%, transparent), color-mix(in srgb, var(--gc, #6f6038) 20%, transparent)), var(--row-hi); }
table.mk tr.mk-row.sel td.c-good { box-shadow: inset 1px 0 0 var(--gold), inset 0 1px 0 var(--gold), inset 0 -1px 0 var(--gold), 6px 0 6px -4px #000c; }
.mk-io { display: flex; flex-direction: column; align-items: flex-end; gap: 0; } .mk-io .num { font-size: 12.5px !important; text-decoration: none !important; }
table.mk tr.mk-subh { background: none; box-shadow: none; }
table.mk tr.mk-subh td { padding: 4px 6px 0 46px; border-left: none !important; color: var(--gold); font-size: 12.5px; font-style: italic; }
table.mk tr.mk-subh td span { display: inline-flex; gap: 5px; align-items: center; } table.mk tr.mk-subh small { color: var(--dim); margin-left: 8px; }
table.mk tr.mk-sub { background: linear-gradient(180deg, #4b6273, #3a5061 60%, #30454f); box-shadow: inset 0 1px 0 #ffffff22, 0 1px 2px #0009; }
table.mk tr.mk-sub td { padding: 2px 6px; height: 32px; font-size: 13px; }
table.mk tr.mk-sub td:first-child { border-left: none; padding-left: 40px; box-shadow: inset 34px 0 0 #1a242b; }
table.mk tr.mk-sub.none td { color: var(--dim); font-style: italic; }
table.mk tr.mk-sub .mk-p .num { font-size: 13px; }
.mk-lp { display: flex; gap: 8px; align-items: center; justify-content: center; white-space: nowrap; }
.mk-g2 { display: flex; gap: 6px; align-items: center; } .mk-g2 small { color: var(--dim); } .mk-g2 .chip { font-size: 10.5px; }
.mk-cardbox:empty { display: none; }
.mk-screen.carded .mk-list, .mk-screen.carded .mk-sumbox { display: none; }
` + KIT_CSS + SORT_CSS;
const CSS_EXTRA = `
.mk-split { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; }
.mk-split.has-good { grid-template-columns: 440px minmax(0, 1fr); }
.mk-gside { display: none; min-height: 0; flex-direction: column; border: 1px solid var(--gold-lo); border-radius: 4px; background: #1b2229; overflow: hidden; }
.mk-split.has-good .mk-gside { display: flex; }
.mk-ghead { display: flex; align-items: center; gap: 8px; min-height: 40px; padding: 4px 10px; background: var(--noise), linear-gradient(180deg, #46627d, #2e465c); border-bottom: 2px solid var(--gold-lo); font: 700 18px var(--title); font-variant: small-caps; letter-spacing: .05em; color: #f6e9c4; }
.mk-ghead span { flex: 1; text-align: center; } .mk-ghead button { width: 30px; height: 30px; padding: 0; justify-content: center; border-radius: 50%; }
.mk-gbody { flex: 1; min-height: 0; overflow: auto; padding: 8px 10px 12px; font-size: 13px; }
.mk-main { min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.mk-main .mk-sumbox, .mk-main .mk-list { max-width: none; }
.mk-sum { display: flex; align-items: center; gap: 4px 18px; flex-wrap: wrap; margin: 0 0 6px; padding: 3px 10px; border-radius: 3px; background: #0005; border: 1px solid #6f603844; }
.mk-stat { display: inline-flex; align-items: baseline; gap: 5px; white-space: nowrap; }
.mk-stat .ic { align-self: center; color: var(--gold); } .mk-stat small { color: var(--dim); font-size: 12px; }
.mk-stat b { color: #f1e6c8; font: 600 13.5px var(--serif); } .mk-stat b i { color: var(--dim); font: 400 11px var(--serif); }
.mk-stat.pos b { color: var(--pos); } .mk-stat.neg b { color: var(--neg, #e07a6a); }
.mk-gdp { margin: 0 0 8px; border: 1px solid #6f603866; border-radius: 4px; background: #0003; }
.mk-gh { width: 100%; justify-content: flex-start; gap: 8px; border: none; border-radius: 0; background: linear-gradient(90deg, #ffffff10, #ffffff06 60%, #ffffff00); font: 700 14px var(--title); font-variant: small-caps; color: var(--gold-hi); }
.mk-gh small { color: var(--dim); font: 12px var(--serif); font-variant: normal; }
.mk-gdp .tm { display: flex; gap: 14px; align-items: flex-start; padding: 6px 10px 8px; } .mk-gdp .tm-lg { min-width: 220px; }
.mk-rk b { color: var(--gold-hi); } .mk-rk { white-space: nowrap; }
table.mk td.c-rank { text-align: left; padding-left: 6px; }
table.mk th.c-good { padding-left: 8px; } table.mk td.c-price { text-align: left; white-space: nowrap; }
table.mk th.c-bal, table.mk td.c-bal { min-width: 120px; } table.mk th.c-sell, table.mk th.c-buy, table.mk th.c-stock, table.mk th.c-trade { min-width: 56px; }
.mk-bal { display: inline-grid; justify-items: center; gap: 2px; } .mk-bal .bal-bar { width: 110px; height: 8px; }
.mk-bn { font: 600 15px var(--serif); font-variant-numeric: tabular-nums; text-shadow: 0 1px 2px #000; display: inline-flex; gap: 5px; align-items: baseline; }
.mk-bn small { font-size: 11px; font-weight: 400; opacity: .85; }
.mk-bn.sur { color: var(--pos); } .mk-bn.sho { color: var(--neg); } .mk-bn.even { color: var(--neutral); }
.mk-do { display: inline-flex; gap: 6px; padding-left: 10px; } .mk-act { padding: 2px 8px; gap: 4px; font: 12.5px var(--serif); border-radius: 2px; white-space: nowrap; }
table.mk td.c-pad { text-align: left; }
table.mk tr.mk-deadh td { padding: 0 0 0 4px; border: none; background: none; }
.mk-dt { width: 100%; justify-content: flex-start; gap: 8px; padding: 3px 10px; border: 1px dashed #6f603866; border-radius: 2px; background: #00000030; box-shadow: none; font: 13px var(--serif); color: var(--dim); }
.mk-dt small { margin-left: 6px; font-size: 12px; opacity: .7; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.mk-dt:hover:not([disabled]) { color: var(--gold-hi); border-color: var(--gold-lo); }
table.mk tr.mk-row td { height: 34px; }
.mk-split.has-good table.mk .mk-do, .mk-split.has-good table.mk th.c-rank, .mk-split.has-good table.mk td.c-rank, .mk-split.has-good table.mk th.c-stock, .mk-split.has-good table.mk td.c-stock { display: none; }
.mk-in { color: var(--info, #78b4e6); } .mk-out { color: var(--pos); } .mk-io { align-items: flex-end; }
table.mk tr.mk-row.sel { box-shadow: inset 0 0 0 1px var(--gold), 0 1px 3px #000c; }
.mk-food { display: grid; gap: 8px; overflow: auto; } .mk-fnote { margin: 0; padding: 6px 10px; border-left: 3px solid var(--gold-lo); background: #ffffff0a; color: #d8cfb6; }
.mk-fh3 { margin: 4px 0 0; display: flex; gap: 6px; align-items: center; font: 700 14px var(--title); font-variant: small-caps; color: var(--gold-hi); }
table.mk-ft { width: 100%; border-spacing: 0 2px; } table.mk-ft th { text-align: left; padding: 3px 8px; color: var(--dim); font: 600 12px var(--serif); border-bottom: 1px solid var(--gold-lo); cursor: pointer; } table.mk-ft td { padding: 4px 8px; background: var(--row, #2a343b); } table.mk-ft .n { text-align: right; }
/* wide panel (about 690 px at 1024): no sideways scroll. Fewer columns; an open good takes the whole panel instead of squeezing the table. */
.mk-screen { container: mk / inline-size; }
@container mk (max-width: 820px) {
  .mk-split.has-good { grid-template-columns: minmax(0, 1fr); }
  .mk-split.has-good .mk-main { display: none; }
  table.mk th.c-rank, table.mk td.c-rank, table.mk th.c-stock, table.mk td.c-stock { display: none; }
  table.mk th.c-bal, table.mk td.c-bal { min-width: 96px; } .mk-nm { min-width: 96px; }
  .mk-bal .bal-bar { width: 80px; }
}
`;
function injectCss(key, css) {
  if (typeof document === 'undefined' || document.getElementById(key)) return;
  const st = document.createElement('style'); st.id = key; st.textContent = css; document.head.append(st);
}

let el = null, ctxR = null, filter = 'all', selected = null, view = 'goods', gdpOpen = false, gpane = null, gpaneOn = false;
let fCat = 'all', search = '', fOpen = false, sort = { key: null, dir: -1 };
const collapsed = new Set(), deadOpen = new Set();

/** Show or hide the good beside the table (a second Good page instance in the left pane; the table shrinks). */
function drawGood() {
  if (!el) return;
  const split = el.querySelector('.mk-split'), body = el.querySelector('.mk-gbody');
  split.classList.toggle('has-good', !!selected && view === 'goods');
  if (!selected || view !== 'goods') { if (gpaneOn) { gpane?.unmount(); gpaneOn = false; } return; }
  const gctx = { ...ctxR, args: { good: selected } };
  if (!gpaneOn) { gpane = createGoodPane(); gpane.mount(body, gctx); gpaneOn = true; } else gpane.setGood(selected);
  el.querySelector('.mk-gname').textContent = 'Good';
}

function select(gid) {
  selected = gid === selected ? null : gid;
  draw(); drawGood();
}

export function captureVisit() {
  return { filter, selected, fCat, search, fOpen, sort, view, collapsed: [...collapsed], scroll: el?.querySelector('.mk-scroll')?.scrollTop ?? 0 };
}
export function restoreVisit(v) {
  ({ filter, selected, fCat, search, fOpen } = v);
  view = v.view ?? 'goods';
  if (v.sort) sort = v.sort?.key && !(v.sort.key in MK_SORT) ? { key: null, dir: -1 } : v.sort;
  collapsed.clear(); (v.collapsed ?? []).forEach((k) => collapsed.add(k));
  drawFilters(); draw(); drawGood();
  const sc = el?.querySelector('.mk-scroll'); if (sc) sc.scrollTop = v.scroll;
}

function onClick(e) {
  if (e.target.closest('[data-mk-close]')) { selected = null; draw(); drawGood(); return; }
  if (e.target.closest('[data-open], [data-build-direct], [data-act]')) return;   // the shell opens linked panels (Back works); the good pane has its own handlers
  if (e.target.closest('.mk-gside')) return;
  if (e.target.closest('[data-sort-clear]')) { sort = { key: null, dir: -1 }; draw(); return; }
  const so = e.target.closest('[data-sort-scope="market"]');
  if (so) { sort = nextSort(sort, so.dataset.sort, !['good'].includes(so.dataset.sort)); draw(); return; }
  const t = e.target.closest('[data-mtab]');
  if (t) {
    const tab = MK_TABS.find((x) => x.id === t.dataset.mtab);
    if (tab?.trade) ctxR.open('trade', { tab: tab.trade, ...(tab.withGood && selected ? { good: selected } : {}) });   // the open good goes along
    else { view = tab?.id === 'food' ? 'food' : 'goods'; drawFrame(); draw(); drawGood(); }
    return;
  }
  if (e.target.closest('[data-gdp]')) { gdpOpen = !gdpOpen; draw(); return; }
  if (e.target.closest('[data-fopen]')) { fOpen = !fOpen; drawFilters(); draw(); return; }
  const fc = e.target.closest('[data-fcat]');
  if (fc) { fCat = fc.dataset.fcat; drawFilters(); draw(); return; }
  const dd = e.target.closest('[data-dead]');
  if (dd) { const k = dd.dataset.dead; if (deadOpen.has(k)) deadOpen.delete(k); else deadOpen.add(k); draw(); return; }
  const c = e.target.closest('[data-cat]');
  if (c) { const k = c.dataset.cat; if (collapsed.has(k)) collapsed.delete(k); else collapsed.add(k); draw(); return; }
  const f = e.target.closest('[data-filter]');
  if (f) { filter = f.dataset.filter; drawFilters(); draw(); return; }
  const row = e.target.closest('tr.mk-row:not(.mk-svc)');   // click anywhere on a row: the good opens beside the table
  if (row && !e.target.closest('button, a, input, select, [data-explain]')) select(row.dataset.key);
}

function onInput(e) {
  if (!e.target.matches?.('[data-search]')) return;
  search = e.target.value; draw();
  const sum = el.querySelector('.mk-fsum');
  if (sum) sum.textContent = search ? `“${search}”` : 'All goods';
}

function drawFilters() {
  if (!el || !ctxR.store.snap) return;
  const model = marketModel(ctxR.store, ctxR.tables, ctxR.me);
  el.querySelector('.mk-fbox').innerHTML = filtersHtml(model, { filter, cat: fCat, search, open: fOpen });
}

/** The tab strip and the parts that differ between Goods and Food. */
function drawFrame() {
  el.querySelector('.mk-tabs').innerHTML = tabsHtml(view);
  el.querySelector('.mk-list').hidden = view !== 'goods';
  el.querySelector('.mk-gdpbox').hidden = view !== 'goods';
  el.querySelector('.mk-foodbox').hidden = view !== 'food';
  drawFilters();
}

function draw() {
  if (!el || !ctxR.store.snap) return;
  const model = marketModel(ctxR.store, ctxR.tables, ctxR.me);
  el.querySelector('.mk-sumbox').innerHTML = summaryHtml(model, marketSummary(model, ctxR.store, ctxR.me));
  if (view === 'food') { el.querySelector('.mk-foodbox').innerHTML = foodHtml(foodModel(ctxR.store, ctxR.tables, ctxR.me, model)); return; }
  el.querySelector('.mk-gdpbox').innerHTML = gdpHtml(model, gdpOpen);
  if (!el.querySelector('.mk-fbox').innerHTML) drawFilters();
  const sc = el.querySelector('.mk-scroll'), top = sc.scrollTop;
  sc.innerHTML = marketHtml(model, filter, selected, collapsed, { cat: fCat, search, sort, deadOpen });
  sc.scrollTop = top;
}

export function mount(target, ctx) {
  injectCss('css-market', CSS + CSS_EXTRA);
  el = target; ctxR = ctx; gpane = null; gpaneOn = false;
  selected = ctx.args?.good ?? null; view = ctx.args?.view === 'food' ? 'food' : 'goods';
  if (ctx.args?.filter && FILTERS.some((f) => f.id === ctx.args.filter)) filter = ctx.args.filter;
  el.innerHTML = `<section class="mk-screen" data-screen="market"><div class="mk-split">
    <aside class="mk-gside"><div class="mk-ghead"><span class="mk-gname">Good</span><button type="button" data-mk-close title="Close the good" aria-label="Close the good">${icon('close', { size: 16 })}</button></div><div class="mk-gbody"></div></aside>
    <div class="mk-main"><div class="mk-tabs"></div><div class="mk-sumbox"></div><div class="mk-gdpbox"></div>
    <div class="mk-list"><div class="mk-fbox"></div><div class="mk-scroll"></div></div><div class="mk-foodbox" hidden></div></div></div></section>`;
  el.addEventListener('click', onClick);
  el.addEventListener('input', onInput);
  drawFrame(); draw(); drawGood();
}

export function update(snap, ctx) {
  if (!el) return;
  ctxR = { ...ctxR, ...ctx };
  draw();
  if (gpaneOn && selected && view === 'goods') gpane.update(snap, { ...ctxR, args: { good: selected } });
}

export function unmount() {
  el?.removeEventListener('click', onClick);
  el?.removeEventListener('input', onInput);
  if (gpaneOn) gpane?.unmount();
  el = null; gpane = null; gpaneOn = false;
}
