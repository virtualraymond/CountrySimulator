// Market panel (V3 nation-panel pattern, 440 px side panel). Tabs: Goods, Trade, Food, Unfilled, Tariffs, Agreements; Goods, Food and Unfilled are drawn here,
// the other three open the Trade screen (trade.js) on that tab. Head plate (GDP, then small tiles), foldable sections, rows of icon + name +
// four number columns (rank, price, balance, sell / buy); a click on a row unfolds the rest (stocks, imports / exports, makers, Build / Import).
// No prose: explanations are hovers. Screens read only snapshots and send orders (R1, R2); missing fields show a dash (R8).
//
// Pure parts (Node-testable): marketModel(store, tables, me), marketHtml(model, filter, selected, collapsed, opts), keep(), unfilledModel, unfilledHtml,
//   FILTERS, marketSummary(model, store, me), summaryHtml, filtersHtml, tabsHtml(on), plateHtml, tileHtml, sectHtml, headHtml, foodHtml.
// Shared with trade.js: the panel parts above and ensurePanelCss().

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { value, chip } from '../kit/chips.js';
import { ok, num, pct, money, qtyText, ARROW, DASH, MINUS } from '../kit/fmt.js';
import { comingChip, priceId, spriceId, goodName, stateName, openLink, stateLink, KIT_CSS, typeName } from '../kit/pricetip.js';
import { priceChip, priceText } from '../kit/pricechip.js';
import { treemap } from '../kit/treemap.js';
import { table } from '../kit/table.js';
import { inputBand, buildingIcon, orderAttrs } from './goodcard.js';
import { worldShare } from './gmodel.js';
import { crossBorder } from './crossborder.js';
import { sortRows, nextSort, sortMark, sortAttrs, SORT_CSS } from '../kit/sort.js';
import { coverWeeks, coverChip, stockSplit } from '../kit/cover.js';
import { knownOf } from '../kit/known.js';
import { rowOpen } from '../../core/research/gates.js';
import { ownStates } from '../kit/own.js';

export const id = 'market';

export const FILTERS = Object.freeze([
  { id: 'all', label: 'All', icon: 'market' },
  { id: 'export', label: 'Exporting', icon: 'ship' },
  { id: 'import', label: 'Importing', icon: 'crate' },
  { id: 'short', label: 'Short: at the price ceiling in a state of yours', icon: 'warning' },
  { id: 'glut', label: 'In glut in a state of yours', icon: 'pallet' },
]);

export { ownStates };   // kit/own.js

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

/** makerSteps(tables) -> methodsteps rows as { building, outputs, inputs, row }: what each step adds over the running method. */
const makerSteps = (tables) => (tables?.methodsteps?.rows ?? []).filter((r) => r.building && r.delta)
  .map((r) => ({ building: r.building, outputs: r.delta.outputs, inputs: r.delta.inputs, row: r }));

/** buildingCatalogue(tables) -> { output: Map gid -> [type], input: Map gid -> [type] } from the method table (every type that can make / use it). */
const catCache = new WeakMap();
export function buildingCatalogue(tables) {
  const rows = tables?.methods?.rows;
  if (!rows) return { output: new Map(), input: new Map() };
  if (catCache.has(rows)) return catCache.get(rows);
  const out = { output: new Map(), input: new Map() };
  // a step (methodsteps: an optional slot such as luxury production) adds what its delta adds: luxury goods are made only that way
  for (const m of [...rows, ...makerSteps(tables)]) {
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
  // shortAt(list, price, base): the row's price is the capital's; a good short only elsewhere shows the short state's price (the +75% ceiling)
  const shortAt = (list, price, base, at) => (list.length === 0 || list.includes(cap) ? null
    : { name: stateName(tables, ids.states?.[list[0]]), price: price?.[at(list[0])], base: base(at(list[0])), n: list.length });
  const rowsById = new Map((tables?.goods?.rows ?? []).map((r) => [r.id, r]));
  const cats = [];
  const byCat = new Map();
  const catalogue = buildingCatalogue(tables), sites = ownSites(store, me);
  const bName = (t) => typeName(tables, t);
  // open: you have a method of that building that makes the good (core/research/gates.js methodOpen); true without research data
  const known = knownOf(store, me);
  const canMake = (type, gid) => !known || [...(tables?.methods?.rows ?? []), ...makerSteps(tables).map((x) => ({ ...x.row, outputs: x.outputs }))]
    .some((m) => m.building === type && (m.outputs ?? []).some((o) => o.good === gid && o.qty > 0) && rowOpen(m, known));
  const makersOf = (gid) => (catalogue.output.get(gid) ?? []).map((type) => ({ type, name: bName(type), sites: sites.get(type) ?? 0, open: canMake(type, gid) }))
    .sort((a, b) => b.sites - a.sites);
  // nation row Imports / Exports: shipments that cross your border only (trade.js crossBorder); a route between two of your states is neither
  const border = [];
  for (const c of crossBorder(store, me)) { const b = border[c.g] ??= { inQ: 0, inV: 0, outQ: 0, outV: 0 }; if (c.dir === 'in') { b.inQ += c.qty; b.inV += c.value; } else { b.outQ += c.qty; b.outV += c.value; } }
  for (let g = 0; g < nG; g++) {
    const gid = goods[g];
    if (svcSet.has(gid)) continue;   // test maps keep the freight services in the goods table: shown under services
    const row = rowsById.get(gid);
    const cat = row?.category ?? 'goods';
    if (!byCat.has(cat)) { byCat.set(cat, []); cats.push(cat); }
    const i = cap * nG + g;
    const baseAt = j => A.goodsLocalBase?.[j] ?? store.static?.goodsBase?.[g] ?? row?.basePrice;
    const bandAt = j => inputBand(A.price?.[j], baseAt(j), A.band?.[j]);
    const shortList = own.filter(s => bandAt(s * nG + g) > 0), shortStates = shortList.length;
    const glutStates = A.band ? own.filter(s => A.band[s * nG + g] < 0).length : 0;
    const unfilled = A.fill && A.demand ? own.reduce((t, s) => {
      const j = s * nG + g;
      return t + A.demand[j] * Math.max(0, 1 - A.fill[j]);
    }, 0) : undefined;
    const nc = A.nComing?.[me * nG + g], xb = border[g];
    const shelf = A.stock ? sumOver(A.stock, own, nG, g) : undefined, inStock = A.inStock ? sumOver(A.inStock, own, nG, g) : undefined;
    const storeQ = A.store ? sumOver(A.store, own, nG, g) : undefined, demandQ = sumOver(A.demand, own, nG, g);
    const stockAll = shelf === undefined ? undefined : shelf + (inStock ?? 0) + (storeQ ?? 0);
    const valueOf = (arr) => (arr && A.price ? own.reduce((t, s) => t + (arr[s * nG + g] || 0) * (A.price[s * nG + g] || 0), 0) : undefined);
    byCat.get(cat).push({
      gid, name: goodName(tables, gid), cat, makers: makersOf(gid),
      price: A.price?.[i], last: A.lastPrice?.[i], base: baseAt(i), band: bandAt(i), shortStates, glutStates, unfilled,
      supply: sumOver(A.supply, own, nG, g), demand: sumOver(A.demand, own, nG, g),
      stock: stockAll, shelf, inStock, store: storeQ, spoiled: A.spoiled ? sumOver(A.spoiled, own, nG, g) : undefined,
      cover: coverWeeks(stockAll, demandQ),   // weeks all stocks last at this week's orders
      imports: xb?.inQ ?? 0, exports: xb?.outQ ?? 0,   // border-crossing shipments only (as Trade); per-state rows keep every route
      wantedV: valueOf(A.demand), supplyV: valueOf(A.supply), madeV: valueOf(A.made ?? A.supply), world: worldShare(store, me, gid), importsV: xb?.inV ?? 0, exportsV: xb?.outV ?? 0,
      coming: nc, comingExplain: nationId ? `coming:${nationId}:${gid}` : null,
      short: shortStates > 0, glut: glutStates > 0, shortAt: shortAt(shortList, A.price, baseAt, (s) => s * nG + g),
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
      shortStates: own.filter(s => serviceBand(s * nK + k) > 0).length,
      shortAt: shortAt(own.filter(s => serviceBand(s * nK + k) > 0), A.sPrice, (j) => A.sBase?.[j], (s) => s * nK + k), glutStates: A.sBand ? own.filter(s => A.sBand[s * nK + k] < 0).length : 0,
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
    case 'short': return !!row.short;   // the head plate's "goods short" tile counts exactly these rows (marketSummary)
    case 'glut': return !!row.glut;
    default: return true;
  }
}

/** marketSummary(model, store, me) -> the strip's numbers: weekly value bought / imported / exported, short / glut counts. */
export function marketSummary(model, store, me) {
  const rows = model.categories.flatMap((c) => c.rows);
  const val = (k) => rows.reduce((t, r) => t + (ok(r[k + 'V']) ? r[k + 'V'] : 0), 0);
  return {
    goods: rows.length, short: rows.filter((r) => r.short).length + model.services.filter((r) => r.short).length,
    glut: rows.filter((r) => r.glut).length, sold: val('made'), gdp: (store ? ownStates(store, me) : []).reduce((t, s) => t + (store?.snap?.arrays?.sOutput?.[s] || 0), 0), gdp: (store ? ownStates(store, me) : []).reduce((t, s) => t + (store?.snap?.arrays?.sOutput?.[s] || 0), 0), offered: val('supply'), goodsWanted: val('wanted'), wanted: val('wanted') + model.services.reduce((t, r) => t + (ok(r.wantedV) ? r.wantedV : 0), 0), imports: val('imports'), exports: val('exports'),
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

/** Tabs across the top of the market panel (V3: Goods / Trade / Food / ...). Goods and Food are drawn here; the others open the Trade screen's tab of that name. */
export const MK_TABS = Object.freeze([
  { id: 'goods', label: 'Goods', icon: 'market' },
  { id: 'trade', label: 'Trade', icon: 'trade', trade: 'trade' },
  { id: 'food', label: 'Food', icon: 'basket' },
  { id: 'unfilled', label: 'Unfilled', icon: 'warning' },
  { id: 'tariff', label: 'Tariffs', icon: 'tax', trade: 'tariff' },
  { id: 'agreements', label: 'Agreements', icon: 'diplomacy', trade: 'agreements' },
]);
/** The one tab strip of Market and Trade (Trade marks its own tab with the same ids). */
export const tabsHtml = (on = 'goods') => `<nav class="vtabs" role="tablist">${MK_TABS.map((t) => `<button type="button" role="tab" data-mtab="${t.id}"${t.id === on ? ' class="on" aria-selected="true"' : ''}>${esc(t.label)}</button>`).join('')}</nav>`;

// ---------------------------------------------------------------- shared panel parts (Trade uses them too)

/** tileHtml(icon, big, label, tip, cls) -> one small stat tile (the State panel's look: icon, figure, label). */
export const tileHtml = (ic, big, label, tip = '', cls = '', attrs = '') => `<div class="st${cls ? ` ${cls}` : ''}" title="${esc(tip || label)}"${attrs ? ` ${attrs}` : ''}>${icon(ic, { size: 16, label })}<b>${big}</b><span>${esc(label)}</span></div>`;

/** plateHtml({ icon, big, label, tip }, tiles[]) -> the head plate: one big figure, then at most four small tiles. */
export const plateHtml = ({ icon: ic = 'coin', big, label, tip = '', cls = '' }, tiles = []) => `<div class="pn-plate"><div class="pn-big${cls ? ` ${cls}` : ''}" title="${esc(tip || label)}">${icon(ic, { size: 26, label })}<b>${big}</b><span>${esc(label)}</span></div>`
  + (tiles.length ? `<div class="pn-tiles">${tiles.slice(0, 4).join('')}</div>` : '') + `</div>`;

/** sectHtml(key, ic, title, body, { shut, extra, tip }) -> a foldable section: a chevron header, then the body (hidden by CSS when shut, so a form inside keeps what was typed). */
export const sectHtml = (key, ic, title, body, { shut = false, extra = '', tip = '' } = {}) => `<div class="pn-sect${shut ? ' shut' : ''}" data-sectbox="${esc(key)}"><button type="button" class="sect-h br-sh pn-sh" data-sect="${esc(key)}" aria-expanded="${!shut}"${tip ? ` title="${esc(tip)}"` : ''}><span class="chev">${shut ? '›' : '⌄'}</span>${icon(ic, { size: 16 })}<span class="pn-st">${esc(title)}</span>${extra}</button><div class="pn-in">${body}</div></div>`;

/** headHtml(cols, sort, scope) -> a sortable column strip: cols [{ key, label, title, num }]; the first column is the name. */
export const headHtml = (cols, sort, scope, cls = '') => `<div class="pn-hd ${cls}">${cols.map((c) => `<div class="c-${c.key}${c.num ? ' n' : ''}" ${sortAttrs(scope, c.key, sort, c.title ?? c.label)}><span class="pn-hl">${esc(c.label)}</span>${sortMark(sort, c.key)}</div>`).join('')}</div>`;

export const PANEL_CSS = () => `
.vtabs { display: flex; gap: 2px; padding: 0 1px; border-bottom: 2px solid #6f6038; margin: 0 0 8px; }
.vtabs button { flex: 1 1 auto; min-width: 0; justify-content: center; position: relative; border-radius: 3px 3px 0 0; border: 1px solid #5c4f2c; border-bottom: none; padding: 5px 4px; gap: 4px; white-space: nowrap;
  font: 600 13px var(--title); font-variant: small-caps; color: #b7ad94; text-shadow: 0 1px 2px #000;
  background: var(--noise), linear-gradient(180deg, #34424a, #39444a 70%, #1c252b); box-shadow: inset 0 1px 0 #ffffff1a, inset 0 -6px 10px #0005; }
.vtabs button.on { color: #fff4d6; border-color: var(--gold); top: 2px; padding-bottom: 8px; z-index: 1;
  background: var(--noise), linear-gradient(180deg, #4a5a63, #45525a 55%, #3c464e); box-shadow: inset 0 1px 0 #f6e3a655, inset 0 0 0 1px #00000060; }
.vtabs button:not(.on):hover:not([disabled]) { color: var(--gold-hi); background: var(--noise), linear-gradient(180deg, #3e4d56, #3f4b52); }
.pn-plate { margin: 0 0 6px; } .pn-plate .pn-tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(88px, 1fr)); gap: 6px; margin-top: 6px; }
.pn-big { display: flex; align-items: baseline; gap: 8px; padding: 3px 10px; border-radius: 4px; border-left: 3px solid var(--gold); background: linear-gradient(180deg, #3b4a55, #28323a); }
.pn-big .ic { align-self: center; color: var(--gold); } .pn-big b { font: 700 19px var(--serif); color: #f6e9c4; white-space: nowrap; } .pn-big b i { font: 400 13px var(--serif); color: var(--dim); } .pn-big span { color: var(--dim); font-size: 12.5px; }
.pn-big.pos b { color: var(--pos); } .pn-big.neg b { color: var(--neg); }
.pn-plate .st .ic { color: var(--gold); }
.pn-plate .st { grid-template-columns: auto auto; justify-content: center; align-items: center; column-gap: 5px; padding: 3px 4px; } .pn-plate .st > span { grid-column: 1 / -1; }   /* icon beside the number: one line less per tile */
.pn-sect { margin-bottom: 4px; min-width: 0; } .pn-sect .sect-h { width: 100%; margin: 6px 0 4px; font-size: 14px; } .pn-sect.shut > .pn-in { display: none; }
.pn-sh .pn-st { flex: 1; text-align: left; } .pn-sh .chev { width: 12px; } .pn-sh small { color: var(--dim); font: 12px var(--serif); font-variant: normal; letter-spacing: 0; }
.pn-in { min-width: 0; }
.pn-cnt { margin-left: auto; min-width: 24px; padding: 0 7px; border-radius: 9px; text-align: center; font: 600 12px var(--serif); color: #1c1407; background: radial-gradient(circle at 50% 30%, #f6e3a6, #c49a40 70%, #7d6128); box-shadow: 0 0 0 1px #000; }
.pn-hd, .pn-r1 { display: grid; grid-template-columns: var(--cols, minmax(0, 1fr)); gap: 4px; align-items: center; }
.pn-hd { padding: 3px 6px 3px 10px; margin-bottom: 3px; border-bottom: 1px solid #6f6038; background: linear-gradient(180deg, #404c53, #1b252b); box-shadow: inset 0 1px 0 #ffffff14; }
.pn-hd > div { font: 11px var(--serif); color: var(--dim); white-space: nowrap; min-width: 0; overflow: hidden; } .pn-hd > .n { text-align: right; }
.pn-row { margin: 0 0 2px; background: linear-gradient(90deg, color-mix(in srgb, var(--gc, #6f6038) 28%, transparent) 0%, transparent 55%), var(--row); border-left: 4px solid var(--gc, #6f6038); box-shadow: inset 0 1px 0 #ffffff26, inset 0 -1px 0 #0008, 0 1px 2px #000a; cursor: pointer; }
.pn-row:hover { background: linear-gradient(90deg, color-mix(in srgb, var(--gc, #6f6038) 34%, transparent) 0%, transparent 55%), var(--row-hi); }
.pn-row.open { box-shadow: inset 0 0 0 1px var(--gold), 0 1px 3px #000c; }
.pn-r1 { min-height: 32px; padding: 2px 6px 2px 4px; } .pn-r1 > div { min-width: 0; } .pn-r1 > .n { text-align: right; justify-self: end; }
.pn-nm { display: flex; align-items: center; gap: 5px; min-width: 0; } .pn-nm > .ic { flex: none; filter: drop-shadow(0 2px 2px #000c); }
.pn-nm .pn-t { display: flex; flex-direction: column; min-width: 0; line-height: 1.15; } .pn-nm .pn-t > a.lk, .pn-nm .pn-t > b { font-size: 14px; font-weight: 600; text-shadow: 0 1px 2px #000; white-space: normal; overflow-wrap: anywhere; display: block; }
.pn-nm .pn-t small { font-size: 11px; color: var(--dim); white-space: normal; overflow-wrap: anywhere; }
.pn-chev { display: inline-block; width: 10px; flex: none; font-size: 9px; color: var(--gold); text-align: center; } .pn-chev::before { content: '▶'; } .pn-row.open .pn-chev::before { content: '▼'; }
.pn-r1 .num { font-size: 13px; font-weight: 600; color: #f1e6c8; font-variant-numeric: tabular-nums; text-shadow: 0 1px 2px #000; }
.pn-det { display: none; padding: 6px 10px 8px 24px; background: #00000040; border-top: 1px solid #ffffff14; cursor: default; } .pn-row.open > .pn-det { display: block; }
.pn-kvs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 3px 14px; margin-bottom: 6px; }
.pn-kv { display: flex; gap: 6px; justify-content: space-between; align-items: baseline; font-size: 12.5px; min-width: 0; } .pn-kv > span { color: var(--dim); white-space: nowrap; } .pn-kv > b { font-weight: 600; text-align: right; min-width: 0; }
.pn-acts { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; margin-top: 4px; } .pn-acts button, .pn-acts .pn-b { padding: 2px 8px; gap: 4px; font: 12.5px var(--serif); border-radius: 2px; white-space: nowrap; }
.pn-help { margin: 2px 2px 6px; color: var(--dim); font-size: 12px; display: flex; gap: 5px; align-items: center; }
.pn-empty { padding: 8px 10px; color: var(--dim); display: flex; gap: 6px; align-items: center; }
.pn-note { color: var(--dim); display: flex; gap: 5px; align-items: center; margin: 4px 0; font-style: italic; }
.pn-form { display: grid; gap: 6px; } .pn-form label { display: grid; grid-template-columns: 78px minmax(0, 1fr); gap: 6px; align-items: center; color: var(--dim); } .pn-form label > span { display: inline-flex; gap: 4px; align-items: center; }
.pn-form select, .pn-form input { font: 13.5px var(--serif); background: #0c1317; color: var(--ink); border: 1px solid #4c4126; border-radius: 2px; padding: 3px 5px; box-shadow: inset 0 2px 4px #000a; min-width: 0; width: 100%; }
.pn-tm { overflow: hidden; } .pn-tm .tm { display: flex; flex-direction: column; gap: 6px; align-items: stretch; padding: 4px 2px; } .pn-tm .tm-svg { width: 100%; height: auto; display: block; } .pn-tm .tm-lg { min-width: 0; }
`;

/** ensurePanelCss() -> injects the shared panel styles once (Market and Trade each call it from mount). */
export function ensurePanelCss() { injectCss('css-panel', PANEL_CSS() + SORT_CSS + KIT_CSS); }

/** Kept for the screens that still import it (the shared tab strip style now comes with ensurePanelCss). */
export const TABS_CSS = '';

const stat = (ic, label, html, title = '', cls = '', attrs = '') => tileHtml(ic, html, label, title, cls, attrs);

/**
 * summaryHtml(model, sum) -> the head plate above every tab: GDP as the big figure, then Balance, short goods and the price level.
 * Imports, exports and tariffs belong to the Trade tabs, per-good figures to the rows.
 */
export function summaryHtml(model, sum) {
  const made = ok(sum.sold) && sum.sold > 0;   // week 0 has no output yet: say so, not a dash or a false deficit
  const first = '<small class="mk-wait">after week 1</small>', firstTip = 'No week has run yet: this fills in when the first week ends';
  const pick = (id, n) => (n > 0 ? `data-filter="${id}"` : '');
  // sell orders minus buy orders, as the Balance column: what is made minus every buy order counted goods passing
  // through with traders, and every input order, as a deficit (Raymond's game of 18 Dec read -£14k beside GDP £496)
  const bal = made && ok(sum.offered) && ok(sum.goodsWanted) ? sum.offered - sum.goodsWanted : null;
  const dir = ok(bal) && Math.abs(bal) >= 0.005 ? (bal > 0 ? 1 : -1) : 0;
  const lv = ok(sum.level) ? sum.level - 1 : null;
  return plateHtml({ icon: 'coin', big: made ? `${esc(money(sum.gdp))}<i>/wk</i>` : first, label: 'GDP', tip: made ? 'GDP this week, as Victoria 3: what your buildings sold less the goods they used up (the State screens added up; the top bar averages 13 weeks)' : firstTip }, [
    stat('trade', 'Balance', ok(bal) ? `${dir > 0 ? ARROW.up : dir < 0 ? ARROW.down : ARROW.flat} ${esc(money(Math.abs(bal)))}<i>/wk</i>` : made ? DASH : first, made ? 'Sell orders minus buy orders for goods in your states, a week, each state at its own price. The gap of each good (offered minus wanted, in units) valued at the price of each state and summed' : firstTip, dir > 0 ? 'pos' : dir < 0 ? 'neg' : ''),
    stat('warning', 'goods short', ok(sum.short) ? esc(num(sum.short)) : DASH, `Goods and services short in at least one of your states: the price is at its +75% ceiling and buyers still go without. The rows marked \u26a0${sum.short > 0 ? '. Click to show only them' : ''}`, sum.short > 0 ? 'warn mk-pick' : '', pick('short', sum.short)),
    stat('pallet', 'goods in glut', ok(sum.glut) ? esc(num(sum.glut)) : DASH, `Goods whose unsold stocks in at least one of your states exceed twice their normal cover${sum.glut > 0 ? '. Click to show only them' : ''}`, sum.glut > 0 ? 'mk-pick' : '', pick('glut', sum.glut)),
    stat('scales', 'price level', lv == null ? DASH : `${Math.abs(lv) < 0.0005 ? ARROW.flat : lv > 0 ? ARROW.up : ARROW.down} ${esc(pct(Math.abs(lv)))}`, 'What your people pay against normal 1836 prices (weighted by what they buy)'),
  ]);
}

/** A category's icon: the painted art of its first good (services: the wagon). */
const catIcon = (model, c) => (c === 'service' ? 'wagon' : `g-${model.categories.find((x) => x.cat === c)?.rows?.[0]?.gid ?? c}`);

/** filtersHtml(model, { filter, cat, search, open }) -> the Filters fold: header (chevron, title, search), then label + square icon toggles. */
export function filtersHtml(model, { filter = 'all', cat = 'all', search = '', open = true } = {}) {
  const cats = [...model.categories.map((c) => c.cat), 'service'];
  const fl = FILTERS.find((f) => f.id === filter)?.label ?? 'All';
  const on = [filter !== 'all' ? fl : '', cat !== 'all' ? (CAT_NAMES[cat] ?? cat) : ''].filter(Boolean).join(', ');
  return `<div class="mk-flt${open ? ' open' : ''}">
    <div class="mk-fhrow"><button type="button" class="sect-h br-sh mk-fh" data-fopen aria-expanded="${open}"><span class="chev">${open ? '⌄' : '›'}</span>${icon('market', { size: 16 })}Filters${on ? `<small>${esc(on)}</small>` : ''}</button>
    <label class="mk-search">${icon('why', { size: 16, label: 'search' })}<input type="search" data-search placeholder="Search goods" value="${esc(search)}"></label></div>
    ${open ? `<div class="mk-frow"><span>Show</span><span class="mk-sq">${FILTERS.map((f) => `<button type="button" class="sqt${f.id === filter ? ' on' : ''}" data-filter="${f.id}" title="${esc(f.label)}" aria-pressed="${f.id === filter}">${icon(f.icon, { size: 16, label: f.label })}</button>`).join('')}</span></div>
    <div class="mk-frow"><span>Category</span><span class="mk-sq"><button type="button" class="sqt${cat === 'all' ? ' on' : ''}" data-fcat="all" title="every category">${icon('market', { size: 16, label: 'all' })}</button>${cats.map((c) => `<button type="button" class="sqt${c === cat ? ' on' : ''}" data-fcat="${esc(c)}" title="${esc(CAT_NAMES[c] ?? c)}">${icon(catIcon(model, c), { size: 20, label: c })}</button>`).join('')}</span></div>` : ''}
  </div>`;
}

// Columns, V3 order: the good, price (£ with its % from base and small bar), unfilled, balance, sell orders, buy orders.
// At most five numbers a row (design/ai-and-ui.md, nation side panels): rank and the rest unfold.
const COLS = [
  { key: 'good', label: 'Good', title: 'Click a row to open it; the name opens the good' },
  { key: 'price', label: 'Price', num: true, title: 'Price at your capital, its change from the base price and a small bar against base' },
  { key: 'uf', label: 'Unfilled', num: true, title: 'Units a week of buy orders in your states that got no goods this week, after imports. \u26a0 marks a shortage: rationed, every stock empty in a state. Without it the goods were there and these buyers bid below the price (the Unfilled tab says why)' },
  { key: 'bal', label: 'Balance', num: true, title: "Sell orders minus buy orders in your states, units a week: plus is surplus, minus is shortage; sorts by the gap's value" },
  { key: 'sell', label: 'Sell /wk', num: true, title: 'Sell orders: units offered for sale a week in your states' },
  { key: 'buy', label: 'Buy /wk', num: true, title: 'Buy orders: units wanted a week in your states' },
];
const COLS_CSS = 'minmax(0, 1fr) 88px 50px 56px 44px 44px';

/** gapValue(r) -> sell orders minus buy orders a week in money, each state at its own price (null when the row has no values). */
export const gapValue = (r) => (ok(r.supplyV) && ok(r.wantedV) ? r.supplyV - r.wantedV : null);

/** Sort keys of the market table (header click). */
export const MK_SORT = Object.freeze({
  rank: (r) => (ok(r.world?.rank) && r.world.share > 0 ? r.world.rank : null),
  good: (r) => r.name,
  price: (r) => (ok(r.price) && ok(r.base) && r.base > 0 ? r.price / r.base : r.price),
  made: (r) => (r.makers ? r.makers.reduce((t, m) => t + m.sites, 0) : null),
  bal: (r) => (ok(r.supply) && ok(r.demand) ? (gapValue(r) ?? r.supply - r.demand) : null),   // by value, so costly gaps come first
  uf: (r) => (ok(r.unfilled) ? r.unfilled : null),
  sb: (r) => r.supply,
  sell: (r) => r.supply,
  buy: (r) => r.demand,
  stock: (r) => r.stock,
  trade: (r) => (ok(r.imports) || ok(r.exports) ? (r.imports ?? 0) - (r.exports ?? 0) : null),
});

/** makersHtml(row) -> the producer building icons of a good (up to 4); the icons open that building type. */
function makersHtml(r) {
  if (r.service || !r.makers?.length) return '';
  const shown = r.makers.slice(0, 4);
  const more = r.makers.length - shown.length;
  return `<div class="mk-mk">${shown.map((m) => `<button type="button" class="mk-bt${m.sites ? '' : ' none'}" data-open="planner" data-args="${esc(JSON.stringify({ type: m.type, good: r.gid, role: 'output' }))}" title="${esc(`${m.name}: ${m.sites ? `${m.sites} of yours` : 'none built'}`)}">${icon(buildingIcon(m.type), { size: 24, label: m.name })}${m.sites ? `<b>${m.sites}</b>` : ''}</button>`).join('')}${more > 0 ? `<span class="mk-more" title="${more} more building types">+${more}</span>` : ''}</div>`;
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
  const gap = s - d, top = Math.max(s, d, 1e-9), even = Math.abs(gap) < 0.05;   // qtyText shows under 0.05 as '<0.1': call it even
  const k = even ? 'even' : gap > 0 ? 'sur' : 'sho', sign = gap > 0 ? '+' : MINUS;
  const w = Math.min(50, Math.abs(gap) / top * 50);
  const share = !even ? `${sign}${pct(Math.abs(gap) / top)}` : '';
  const gv = gapValue(r), worth = !even && ok(gv) ? ` · gap worth ${money(Math.abs(gv))} a week, each state at its own price` : '';
  return `<div class="mk-bal" title="${esc(`offered ${num(s)} · wanted ${num(d)} a week${worth}`)}"><span class="mk-bn ${k}">${even ? '±0' : `${sign}${esc(qtyText(Math.abs(gap)))}`}${share ? `<small>${esc(share)}</small>` : ''}</span>`
    + `<span class="bal-bar">${even ? '' : `<i class="${k}" style="width:${w.toFixed(1)}%"></i>`}<s></s></span></div>`;
}
/** The row's balance: the signed gap over its centre bar (the share of the larger side is in the title). */
function balCell(r) {
  const s = shown(r.supply), d = shown(r.demand);
  if (!ok(s) || !ok(d)) return `<span class="mk-z">${DASH}</span>`;
  const gap = s - d, top = Math.max(s, d, 1e-9), even = Math.abs(gap) < 0.05;   // qtyText shows under 0.05 as '<0.1': call it even
  const k = even ? 'even' : gap > 0 ? 'sur' : 'sho', sign = gap > 0 ? '+' : MINUS;
  const w = Math.min(50, Math.abs(gap) / top * 50), gv = gapValue(r);
  const tip = `offered ${num(s)} · wanted ${num(d)} a week${even ? '' : ` · ${sign}${pct(Math.abs(gap) / top)} of the larger side`}${!even && ok(gv) ? ` · gap worth ${money(Math.abs(gv))} a week` : ''}`;
  return `<div class="mk-bal" title="${esc(tip)}"><span class="mk-bn ${k}">${even ? '±0' : `${sign}${esc(qtyText(Math.abs(gap)))}`}</span><span class="bal-bar">${even ? '' : `<i class="${k}" style="width:${w.toFixed(1)}%"></i>`}<s></s></span></div>`;
}

/** unfilledOf(r) -> { u, tip } for buy orders left unfilled a week, or null (service, no values, or under half a percent of what is wanted). */
function unfilledOf(r) {
  if (r.service || !ok(r.unfilled) || !ok(r.demand)) return null;
  const u = shown(r.unfilled), d = shown(r.demand);
  if (!(u > 0) || u < d * 0.005) return null;
  const gap = Math.max(0, d - shown(r.supply)), covered = Math.max(0, gap - u);
  const tip = `${num(u)} of ${num(d)} wanted went unfilled a week (${pct(Math.max(0, 1 - u / d))} filled)${gap > 0 ? ` · Balance shows ${num(gap)} more wanted than offered; ${num(covered)} of that was still bought from stocks beyond the sell orders` : ''}`;
  return { u, tip };
}
/** ufCell(r) -> units of buy orders left unfilled a week behind a warning mark (a dash when all were filled); the hover sets it against the balance's shortage. */
// The warning mark means a shortage as design/markets-trade.md defines it (price at the ceiling and buyers rationed in a state):
// the rows the head plate's "goods short" counts. Other unfilled orders get a plain number: the price can still rise and correct them.
function ufCell(r) {
  const x = unfilledOf(r);
  const where = r.shortStates > 1 ? `in ${r.shortStates} of your states` : 'in a state of yours';
  const mark = r.short ? `<span class="mk-ufm">${icon('warning', { size: 12, label: 'short' })}</span>` : '';
  if (!x) return r.short ? `<span class="mk-bn sho" title="${esc(`Short ${where}: the price is at its +75% ceiling and buyers still go without`)}">${mark}${DASH}</span>` : `<span class="mk-z" title="Every buy order was filled">${DASH}</span>`;
  const tip = r.short ? `Short ${where}: the price is at its +75% ceiling and buyers still go without. ${x.tip}` : `Not short: the price is below its ceiling and can still rise to draw supply or cut demand. ${x.tip}`;
  return `<span class="mk-bn${r.short ? ' sho' : ' mk-po'}" title="${esc(tip)}">${mark}${esc(qtyText(x.u))}</span>`;
}

/** actHtml(r) -> what the player can do about a good his states are short of: build a maker, or open its trade orders. */
export function actHtml(r) {
  const s = shown(r.supply), d = shown(r.demand);
  if (r.service || !ok(s) || !ok(d) || !(d > s) || num(d - s) === num(0)) return '';
  const m = r.makers?.find((x) => x.open !== false);   // a building you have the method for; none: only trade can fill the gap
  return `<span class="mk-do">${m ? `<button type="button" class="mk-act" data-open="planner" data-args="${esc(JSON.stringify({ type: m.type, good: r.gid, role: 'output' }))}" title="${esc(`Build a ${m.name} to make ${r.name}`)}">${icon('building', { size: 13 })}Build</button>` : ''}`
    + `<button type="button" class="mk-act" data-open="trade" data-args="${esc(JSON.stringify({ tab: 'overrides', good: r.gid }))}" title="${esc(`Trade orders for ${r.name}: guarantee supply or ban exports`)}">${icon('ship', { size: 13 })}Import</button></span>`;
}

/** goodDetail(r) -> what unfolds under a row: the rest of its numbers, who makes it, and the buttons. */
function goodDetail(r) {
  const kv = (l, h, t = '') => `<div class="pn-kv"${t ? ` title="${esc(t)}"` : ''}><span>${esc(l)}</span><b>${h}</b></div>`;
  const kvs = [];   // sell, buy, unfilled and balance are the row's own columns
  if (r.service) kvs.push(kv('Sell /wk', q(r.supply), 'Offered for sale a week in your states'), kv('Buy /wk', q(r.demand), 'Wanted a week in your states'));
  if (!r.service) {
    const split = stockSplit(r);
    kvs.push(kv('Stocks', q(r.stock), `All stocks in your states\n${split}`), kv('Cover', coverChip(r.cover), `Weeks all stocks last at this week's orders\n${split}`),
      ...(ok(r.inStock) ? [kv('In input stocks', q(r.inStock), "Held by the buildings that use it: about four weeks of their need; output falls when it runs out")] : []),
      ...(ok(r.spoiled) && r.spoiled > 5e-4 ? [kv('Spoiled /wk', q(r.spoiled), 'Lost from stocks this week: the one sink for goods')] : []),
      kv('Imports /wk', r.imports > 5e-4 ? `${ARROW.down} ${q(r.imports)}` : '<span class="mk-z">—</span>'), kv('Exports /wk', r.exports > 5e-4 ? `${ARROW.up} ${q(r.exports)}` : '<span class="mk-z">—</span>'), kv('Output rank', rankHtml(r)));
    const gv = gapValue(r); if (ok(gv) && Math.abs(gv) >= 0.005) kvs.push(kv(gv > 0 ? 'Surplus worth' : 'Shortage worth', `${gv > 0 ? ARROW.up : ARROW.down} ${esc(money(Math.abs(gv)))}/wk`, 'Sell orders minus buy orders, each state at its own price'));
    if (ok(r.coming) && r.coming !== 0) kvs.push(kv('Being built', comingChip(r.coming, { explain: r.comingExplain })));
  }
  const mk = makersHtml(r);
  const act = actHtml(r);
  const gid = esc(JSON.stringify({ good: r.gid }));
  const btns = r.service ? '' : `<div class="pn-acts"><button type="button" data-open="good" data-args="${gid}" title="Open ${esc(r.name)}: its market, prices and uses">${icon('market', { size: 13 })}Open</button>`
    + `${act || `<button type="button" data-open="trade" data-args="${esc(JSON.stringify({ tab: 'overrides', good: r.gid }))}" title="Trade orders for ${esc(r.name)}: guarantee supply or ban exports">${icon('shield', { size: 13 })}Trade orders</button>`}`
    + `<button type="button" data-open="trade" data-args="${esc(JSON.stringify({ tab: 'routes', good: r.gid }))}" title="Routes carrying ${esc(r.name)}">${icon('trade', { size: 13 })}Routes</button></div>`;
  return `<div class="pn-det"><div class="pn-kvs">${kvs.join('')}</div>${mk ? `<div class="pn-kv"><span>Made by</span>${mk}</div>` : ''}${btns}</div>`;
}

/** priceCell(r) -> the capital's price, or for a good short only outside the capital the short state's price at its ceiling. */
function priceCell(r) {
  const x = r.shortAt;
  if (x && ok(x.price)) {
    const more = x.n > 1 ? ` and ${x.n - 1} other state${x.n > 2 ? 's' : ''} of yours` : '';
    const title = `Short in ${x.name}${more}: the price there is at its +75% ceiling and buyers still go without. In your capital it is ${ok(r.price) ? priceText(r.price) : DASH}`;
    return priceChip(x.price, x.base, { good: r.gid, name: r.name, open: false, icon: false, title });
  }
  return ok(r.price) ? priceChip(r.price, r.base, { good: r.gid, name: r.name, explain: r.explain, open: false, icon: false }) : DASH;
}

function goodRow(r, sel, opened) {
  const dead = noMarket(r), open = opened?.has(r.gid);
  const chips = r.service || !ok(r.coming) || r.coming === 0 ? '' : comingChip(r.coming, { explain: r.comingExplain });
  const nm = r.service ? `<b>${esc(r.name)}</b>` : openLink('good', { good: r.gid }, esc(r.name), { title: `Open ${r.name}` });
  const cells = `<div class="c-good pn-nm"><b class="pn-chev"></b>${icon(r.service ? 'wagon' : `g-${r.gid}`, { size: 26, label: r.name })}<span class="pn-t">${nm}${chips ? `<small>${chips}</small>` : ''}</span></div>`
    + `<div class="c-price n">${priceCell(r)}</div>`
    + (dead ? `<div class="c-bal mk-none" style="grid-column: span 4" title="Nobody in your nation makes, buys or trades it yet">not traded</div>`
      : `<div class="c-uf n">${r.service && !r.short ? '' : ufCell(r)}</div><div class="c-bal n">${balCell(r)}</div><div class="c-sell n mk-sbs" ${orderAttrs(r.gid, 'sell')}>${q(r.supply)}</div><div class="c-buy n mk-sbb" ${orderAttrs(r.gid, 'buy')}>${q(r.demand)}</div>`);
  return `<div class="pn-row mk-row${r.service ? ' mk-svc' : ''}${dead ? ' mk-dead' : ''}${open ? ' open' : ''}${r.gid === sel ? ' sel' : ''}" data-key="${esc(r.gid)}"${r.service ? '' : ` data-good="${esc(r.gid)}"`} style="--gc:var(--gc-${esc(r.cat)})"><div class="pn-r1">${cells}</div>${goodDetail(r)}</div>`;
}

export const CAT_NAMES = Object.freeze({ staple: 'Staple goods', raw: 'Raw materials', energy: 'Energy', industrial: 'Industrial goods', consumer: 'Consumer goods', luxury: 'Luxury goods', military: 'Military goods', service: 'Services' });
const catHead = (cat, ic, rows, shut) => `<button type="button" class="sect-h br-sh pn-sh mk-cat" data-cat="${esc(cat)}" aria-expanded="${!shut}"><span class="chev">${shut ? '›' : '⌄'}</span>${icon(ic, { size: 20, label: cat })}<span class="pn-st mk-cn">${esc(CAT_NAMES[cat] ?? cat)}</span><span class="pn-cnt" title="goods shown">${num(rows.length)}</span></button>`;

/**
 * marketHtml(model, filter, selected, collapsed, { cat, search, sort, deadOpen, opened }) -> the goods list: one sortable column strip, then one
 * foldable section per category and services; a header click sorts and flattens the sections. A row unfolds on a click.
 */
export function marketHtml(model, filter = 'all', selected = null, collapsed = new Set(), { cat = 'all', search = '', sort = null, deadOpen = new Set(), opened = new Set() } = {}) {
  const text = String(search ?? '').trim().toLowerCase();
  let body = '', count = 0;
  // goods nobody makes, buys or trades fold into one line at the end of their section (a search shows them unfolded)
  const rowsHtml = (key, rows) => {
    const live = rows.filter((r) => !noMarket(r)), dead = rows.filter(noMarket);
    if (!dead.length) return live.map((r) => goodRow(r, selected, opened)).join('');
    const open = !!text || deadOpen.has(key);
    const names = dead.map((r) => r.name).join(', ');
    return live.map((r) => goodRow(r, selected, opened)).join('')
      + `<button type="button" class="mk-dt" data-dead="${esc(key)}" aria-expanded="${open}" title="${esc(names)}"><span class="chev">${open ? '⌄' : '›'}</span>Not traded<span class="pn-cnt">${num(dead.length)}</span></button>`
      + (open ? dead.map((r) => goodRow(r, selected, opened)).join('') : '');
  };
  const block = (c, ic, rows) => {
    if (cat !== 'all' && cat !== c) return;
    const kept = rows.filter((r) => keep(r, filter) && (!text || r.name.toLowerCase().includes(text) || r.gid.includes(text)));
    if (!kept.length) return;
    count += kept.length;
    const shut = collapsed.has(c);
    body += `<div class="pn-sect${shut ? ' shut' : ''} mk-g">${catHead(c, ic, kept, shut)}${shut ? '' : `<div class="pn-in">${rowsHtml(c, kept)}</div>`}</div>`;
  };
  if (sort?.key) {
    const pass = (r) => (cat === 'all' || r.cat === cat) && keep(r, filter) && (!text || r.name.toLowerCase().includes(text) || r.gid.includes(text));
    const all = model.categories.flatMap((c) => c.rows).filter(pass), svc = model.services.filter(pass);
    const label = COLS.find((c) => c.key === sort.key)?.label ?? sort.key;
    count = all.length + svc.length;
    // services are capacity, not goods on a shelf: they keep their own section, sorted the same way
    if (count) body = `<div class="pn-sect mk-g"><div class="sect-h mk-cat mk-sorted"><span class="pn-st">${icon('trend', { size: 16 })}<span class="mk-cn">Sorted by ${esc(label.toLowerCase())}</span></span><button type="button" class="mk-unsort" data-sort-clear>${icon('cross', { size: 12 })}Show categories</button><span class="pn-cnt">${num(all.length)}</span></div>`
      + `<div class="pn-in">${rowsHtml('_sorted', sortRows(all, sort, MK_SORT))}</div></div>`
      + (svc.length ? `<div class="pn-sect mk-g${collapsed.has('service') ? ' shut' : ''}">${catHead('service', 'wagon', svc, collapsed.has('service'))}${collapsed.has('service') ? '' : `<div class="pn-in">${rowsHtml('service', sortRows(svc, sort, MK_SORT))}</div>`}</div>` : '');
  } else {
    for (const { cat: c, rows } of model.categories) block(c, catIcon(model, c), rows);
    block('service', 'wagon', model.services);
  }
  if (!count) body = `<div class="pn-empty">${icon('info')}Nothing matches. Clear the filter or search.</div>`;
  return `<div class="mk" style="--cols:${COLS_CSS}">${headHtml(COLS, sort, 'market')}${body}</div>`;
}

// ---------------------------------------------------------------- GDP by good (treemap) and the Food tab

const CAT_COLOURS = Object.freeze({ staple: '#d9a66e', raw: '#9fc27c', energy: '#8c9aa8', industrial: '#7ea6cf', consumer: '#d98fb0', luxury: '#b79be0', military: '#c97f6a' });

/** gdpItems(model) -> treemap items: the weekly value made of each good in your states (made × price), coloured by category. */
export function gdpItems(model) {
  return model.categories.flatMap((c) => c.rows).filter((r) => ok(r.madeV) && r.madeV > 0)
    .map((r) => ({ label: r.name, value: r.madeV, icon: `g-${r.gid}`, color: CAT_COLOURS[r.cat], href: { open: 'market', args: { good: r.gid } } }));
}

/** gdpHtml(model, open) -> the foldable GDP-composition section (shut by default; nothing while no good is made). */
export function gdpHtml(model, open = false) {
  const items = gdpItems(model);
  if (!items.length) return '';
  return sectHtml('gdp', 'gdp', 'Output by good', `<div class="pn-tm">${treemap(items, { w: 400, h: 130, top: 5, fmt: money, title: '' })}</div>`, { shut: !open, tip: "Each good's share of what your states make a week" });
}

/** foodModel(store, tables, me, model) -> { staples: [row], states: [{ sid, name, fed, famine (share starving), inFamine (0/1) }], hunger } (pure). */
export function foodModel(store, tables, me, model) {
  const A = store?.snap?.arrays ?? {}, ids = store?.static?.ids ?? {};
  const staples = model.categories.find((c) => c.cat === 'staple')?.rows ?? [];
  const own = ownStates(store, me);
  // weight each state by its people (pHead summed over professions), as Population's Fed, so unmet = 1 - Fed
  const nP = ids.professions?.length ?? 0, nS = ids.states?.length ?? 0, ph = A.pHead && nP > 0 && A.pHead.length === nS * nP ? A.pHead : null;
  const heads = (s) => { if (!ph) return 1; let t = 0; for (let p = 0; p < nP; p++) t += ph[s * nP + p] || 0; return t; };
  const states = own.map((s) => ({ sid: ids.states?.[s], name: stateName(tables, ids.states?.[s]), fed: A.fed?.[s], famine: A.starveS?.[s], inFamine: A.famineS?.[s], w: heads(s) }));
  const wt = states.reduce((a, x) => a + (ok(x.fed) ? x.w : 0), 0);
  const hunger = wt > 0 ? states.reduce((a, x) => a + (ok(x.fed) ? x.w * Math.max(0, 1 - x.fed) : 0), 0) / wt : null;
  return { staples, states, hunger };
}

/** foodPlateHtml(f) -> the Food tab's head plate: how much of the staple need is unmet, states in famine, staples short. */
export function foodPlateHtml(f) {
  const fam = f.states.filter((x) => x.inFamine > 0).length, short = f.staples.filter((r) => r.short).length;
  return plateHtml({ icon: 'basket', big: ok(f.hunger) ? esc(pct(f.hunger)) : DASH, label: 'of the staple need unmet', tip: 'Peasants eat first from their own plots and buy only the rest, so an expensive staple hurts the towns more than the countryside' }, [
    tileHtml('warning', esc(num(fam)), 'states in famine', 'States in famine: 35% of the people starving (under 40% food security) and 15% severely (under 20%)', fam > 0 ? 'neg' : ''),
    tileHtml('crate', esc(num(short)), 'staples short', 'Staple goods at least one of your states cannot get enough of', short > 0 ? 'warn' : ''),
  ]);
}

/** foodHtml(f, { sort, opened, shut }) -> the Food tab: staples as goods rows, then how well each state is fed. */
export function foodHtml(f, { sort = null, opened = new Set(), shut = new Set() } = {}) {
  const rows = sortRows(f.staples, sort, MK_SORT);
  const srows = f.states.map((x) => ({ key: x.sid, sv: { state: x.name.toLowerCase(), fed: x.fed ?? null, hungry: ok(x.fed) ? 1 - x.fed : null, famine: x.famine ?? null },
    cells: { state: stateLink(x.sid, x.name), fed: ok(x.fed) ? esc(pct(Math.min(1, x.fed))) : DASH, hungry: ok(x.fed) ? esc(pct(Math.max(0, 1 - x.fed))) : DASH,
      famine: ok(x.famine) && x.famine > 0 ? `<span class="tn ${x.inFamine > 0 ? 'tn-neg' : 'tn-warn'}" title="${x.inFamine > 0 ? 'Famine: ' : ''}${esc(pct(x.famine))} of the people are starving (food security under 40%)">${icon('warning', { size: 13 })}${esc(pct(x.famine))}</span>` : `<span class="mk-z">none</span>` } }));
  const sc = [{ key: 'state', label: 'State', sort: true }, { key: 'fed', label: 'Fed', num: true, sort: true, title: 'Share of the staple need met: plot food plus what is bought' }, { key: 'hungry', label: 'Hungry', num: true, sort: true, title: 'Share of the staple need not met' }, { key: 'famine', label: 'Famine', num: true, sort: true, title: 'Share of people in famine' }];
  return `<div class="mk-food">`
    + sectHtml('f-staples', 'market', 'Staple goods', `<div class="mk" style="--cols:${COLS_CSS}">${headHtml(COLS, sort, 'market')}${rows.map((r) => goodRow(r, null, opened)).join('') || `<div class="pn-empty">${icon('info')}No staple goods.</div>`}</div>`, { shut: shut.has('f-staples') })
    + sectHtml('f-states', 'state', 'How well each state eats', table({ cols: sc, rows: srows, sortId: 'mk-food-states', cls: 'mk-ft', empty: 'No states.' }), { shut: shut.has('f-states') })
    + `</div>`;
}

// ---------------------------------------------------------------- the Unfilled tab: buy orders your states could not fill, and why trade did not

/** Why imports did not fill a state's orders, read from the trade routes into it (core/trade/traders.js planFlows). */
export const UF_CAUSE = Object.freeze({
  blocked: { label: 'Blocked', ic: 'cross', tip: 'Routes that would bring it are blocked' },
  none: { label: 'No import route', ic: 'trade', tip: 'No trader finds a source that lands it here cheaper than the price you pay, after freight and duty' },
  // (a route's order is already cut to its freight and its traders' cash before it is posted, traders.js planFlows; so
  // an order the source fills only in part means the source market itself sold out: more freight will not help)
  short: { label: 'Sources sold out', ic: 'lid', tip: 'Traders could not buy all they ordered: the states they import from are sold out themselves. More freight will not help; more output will' },
  ramp: { label: 'Imports growing', ic: 'trend', tip: 'Imports move a quarter of the way to their target each week, so they are still catching up' },
  full: { label: 'Imports at full flow', ic: 'coin', tip: 'Every route already carries all that pays; the orders left are bids below what imports cost' },
});
const BLOCK_TEXT = Object.freeze({ embargo: 'embargo', embargo_good: 'embargo on this good', export_ban: 'export ban', closed_leg: 'road or river closed' });
const UF_ORDER = ['blocked', 'none', 'short', 'ramp', 'full'];

/** ufCause(routes) -> { cause, block?, flow, target } for the import routes into one state of one good (snapshot routes). */
export function ufCause(routes) {
  const live = routes.filter((r) => !r.blocked && (r.flow > 0.01 || r.target > 0.01 || r.order > 0.01));
  const sum = (k) => live.reduce((t, r) => t + (r[k] || 0), 0);
  const flow = sum('flow'), target = sum('target'), order = sum('order'), bought = sum('bought');
  const bl = routes.find((r) => r.blocked);
  if (bl && flow < 0.01) return { cause: 'blocked', block: bl.blocked, flow, target };
  if (!live.length) return { cause: 'none', flow, target };
  if (order > 0.01 && bought < order * 0.95) return { cause: 'short', flow, target };
  if (target > 0.01 && flow < target * 0.9) return { cause: 'ramp', flow, target };
  return { cause: 'full', flow, target };
}

/**
 * unfilledModel(store, tables, me, model) -> { rows, value, blocked, none } (pure).
 *   row: the goods row plus { lost (units a week), lostV (worth at each state's price), filled (share), cause, block, states: [{ sid, name, lost, filled, rationed, cause, block, flow, target }] }
 *   Only goods with unfilled orders (at least 0.5% of what is wanted); worst worth first.
 */
export function unfilledModel(store, tables, me, model) {
  const A = store?.snap?.arrays ?? {}, ids = store?.static?.ids ?? {};
  const goods = ids.goods ?? [], nG = goods.length, own = ownStates(store, me);
  const routes = store?.snap?.trade?.routes ?? [];
  const into = new Map();   // dst * nG + good -> routes
  for (const r of routes) { if (r.dst < 0) continue; const k = r.dst * nG + r.good; if (!into.has(k)) into.set(k, []); into.get(k).push(r); }
  const rows = [];
  if (!A.fill || !A.demand) return { rows, value: null, blocked: 0, none: 0 };
  for (const r of model.categories.flatMap((c) => c.rows)) {
    const g = goods.indexOf(r.gid);
    if (g < 0 || !(r.demand > 0) || !(r.unfilled > 0) || r.unfilled < r.demand * 0.005) continue;
    const states = [];
    for (const s of own) {
      const j = s * nG + g, d = A.demand[j] || 0, lost = d * Math.max(0, 1 - (A.fill[j] ?? 1));
      if (!(lost > 0) || lost < d * 0.005) continue;
      const c = ufCause(into.get(j) ?? []);
      states.push({ sid: ids.states?.[s], name: stateName(tables, ids.states?.[s]), lost, lostV: lost * (A.price?.[j] || 0), filled: d > 0 ? 1 - lost / d : null,
        rationed: (A.band?.[j] ?? 0) > 0, ...c });
    }
    if (!states.length) continue;
    states.sort((a, b) => b.lost - a.lost);
    const lostV = states.reduce((t, x) => t + x.lostV, 0);
    rows.push({ ...r, lost: r.unfilled, lostV, filled: 1 - r.unfilled / r.demand, cause: states[0].cause, block: states[0].block ?? null, states });
  }
  rows.sort((a, b) => b.lostV - a.lostV || b.lost - a.lost);
  return { rows, value: rows.reduce((t, r) => t + r.lostV, 0),
    blocked: rows.filter((r) => r.states.some((x) => x.cause === 'blocked')).length, none: rows.filter((r) => r.states.some((x) => x.cause === 'none')).length };
}

/** ufChip(cause, block) -> the cause as a small chip with its hover. */
export function ufChip(cause, block = null) {
  const c = UF_CAUSE[cause] ?? UF_CAUSE.full;
  const label = cause === 'blocked' && block ? `Blocked: ${BLOCK_TEXT[block] ?? block}` : c.label;
  const cls = cause === 'blocked' || cause === 'none' ? 'neg' : cause === 'full' ? 'neu' : 'warn';
  return `<span class="uf-c ${cls}" title="${esc(c.tip)}">${icon(c.ic, { size: 12 })}${esc(label)}</span>`;
}

/** ufPlateHtml(u) -> the Unfilled tab's head plate: worth of orders not filled a week, goods affected, blocked, no route. */
export function ufPlateHtml(u) {
  return plateHtml({ icon: 'warning', big: ok(u.value) ? esc(money(u.value)) : DASH, label: 'of orders unfilled a week', tip: 'Buy orders in your states that found no goods this week, each at its state price', cls: u.value > 0 ? 'neg' : '' }, [
    tileHtml('crate', esc(num(u.rows.length)), 'goods unfilled', 'Goods with buy orders left unfilled in at least one of your states', u.rows.length ? 'warn' : ''),
    tileHtml('cross', esc(num(u.blocked)), 'blocked', 'Goods whose imports are blocked by an embargo, an export ban or a closed road or river', u.blocked ? 'neg' : ''),
    tileHtml('trade', esc(num(u.none)), 'no import route', 'Goods no trader brings in: no source lands them cheaper than your price', u.none ? 'neg' : ''),
  ]);
}

/** ufRow(r, opened) -> one good: how much went unfilled, the main cause; unfolds to each state and the buttons. */
function ufRow(r, opened) {
  const open = opened?.has(r.gid);
  const sc = [{ key: 'state', label: 'State' }, { key: 'lost', label: 'Unmet', num: true, title: 'Units of buy orders unfilled a week' }, { key: 'filled', label: 'Filled', num: true }, { key: 'cause', label: 'Why' }];
  const srows = r.states.map((x) => ({ key: x.sid, cells: { state: stateLink(x.sid, x.name), lost: q(x.lost), filled: ok(x.filled) ? esc(pct(x.filled)) : DASH,
    cause: ufChip(x.cause, x.block) + (x.rationed ? ` <span class="uf-c warn" title="Sellers here ran out: buyers were rationed">rationed</span>` : '') } }));
  const m = r.makers?.find((x) => x.open !== false);
  const btns = `<div class="pn-acts">${m ? `<button type="button" data-open="planner" data-args="${esc(JSON.stringify({ type: m.type, good: r.gid, role: 'output' }))}" title="${esc(`Build a ${m.name} to make ${r.name}`)}">${icon('building', { size: 13 })}Build</button>` : ''}`
    + `<button type="button" data-open="trade" data-args="${esc(JSON.stringify({ tab: 'overrides', good: r.gid }))}" title="${esc(`Trade orders for ${r.name}: guarantee supply or lift a ban`)}">${icon('shield', { size: 13 })}Trade orders</button>`
    + `<button type="button" data-open="trade" data-args="${esc(JSON.stringify({ tab: 'routes', good: r.gid }))}" title="Routes carrying ${esc(r.name)}">${icon('trade', { size: 13 })}Routes</button>`
    + `<button type="button" data-open="good" data-args="${esc(JSON.stringify({ good: r.gid }))}" title="Open ${esc(r.name)}: its market, prices and uses">${icon('market', { size: 13 })}Open</button></div>`;
  const cells = `<div class="c-good pn-nm"><b class="pn-chev"></b>${icon(`g-${r.gid}`, { size: 26, label: r.name })}<span class="pn-t">${openLink('good', { good: r.gid }, esc(r.name), { title: `Open ${r.name}` })}<small>${ufChip(r.cause, r.block)}</small></span></div>`
    + `<div class="n" title="Units of buy orders unfilled a week">${q(r.lost)}</div>`
    + `<div class="n" title="Share of buy orders filled">${esc(pct(r.filled))}</div>`
    + `<div class="n" title="Worth of the unfilled orders a week, each state at its price">${esc(money(r.lostV))}</div>`;
  return `<div class="pn-row mk-row uf-row${open ? ' open' : ''}" data-key="${esc(r.gid)}"${r.service ? '' : ` data-good="${esc(r.gid)}"`} style="--gc:var(--gc-${esc(r.cat)})"><div class="pn-r1">${cells}</div>`
    + `<div class="pn-det">${table({ cols: sc, rows: srows, cls: 'mk-ft uf-st' })}${btns}</div></div>`;
}

/** unfilledHtml(u, { opened }) -> the Unfilled tab: goods whose buy orders went unfilled, worst first. */
export function unfilledHtml(u, { opened = new Set() } = {}) {
  const head = headHtml(UF_HEAD, null, 'uf');
  return `<div class="mk uf" style="--cols:${UF_COLS}">${head}${u.rows.map((r) => ufRow(r, opened)).join('') || `<div class="pn-empty">${icon('info')}Every buy order in your states was filled this week.</div>`}</div>`;
}
const UF_COLS = 'minmax(0, 1fr) 58px 46px 64px';
const UF_HEAD = [{ key: 'good', label: 'Good' }, { key: 'lost', label: 'Unfilled', num: true, title: 'Units of buy orders unfilled a week' }, { key: 'filled', label: 'Filled', num: true, title: 'Share of buy orders filled' }, { key: 'worth', label: 'Worth', num: true, title: 'Worth of the unfilled orders a week' }];

// ---------------------------------------------------------------- browser part

const CSS = () => `
.mk-flt { margin-bottom: 4px; }
.mk-fhrow { display: flex; align-items: center; gap: 8px; } .mk-fhrow .mk-fh { flex: none; width: auto; margin: 6px 0 4px; } .mk-fh small { color: var(--gold-hi); font: 12px var(--serif); font-variant: normal; letter-spacing: 0; }
.mk-search { display: flex; align-items: center; gap: 6px; flex: 1; min-width: 0; } .mk-search .ic { color: var(--gold); flex: none; }
.mk-search input { flex: 1; min-width: 0; font: 14px var(--serif); color: var(--ink); background: #0c1317; border: 1px solid #4c4126; border-radius: 2px; padding: 4px 8px; box-shadow: inset 0 2px 4px #000a; }
.mk-frow { display: flex; align-items: center; gap: 8px; padding: 2px 6px; } .mk-frow > span:first-child { width: 62px; flex: none; color: var(--dim); font-size: 12.5px; }
.mk-sq { display: flex; gap: 4px; flex-wrap: wrap; min-width: 0; }
.mk-gdpbox:empty, .mk-fbox:empty { display: none; }
.mk-cat .chev { width: 12px; }
.mk-cat { margin-top: 6px; } .mk-cat .mk-cn { text-transform: none; font-variant: normal; letter-spacing: 0; font-size: 13.5px; }
.mk-sorted { justify-content: flex-start; cursor: default; } .mk-unsort { padding: 1px 7px; font: 12px var(--serif); gap: 4px; margin-left: 6px; }
.mk-mk { display: flex; gap: 3px; align-items: center; flex-wrap: wrap; justify-content: flex-end; }
.mk-bt { position: relative; width: 28px; height: 28px; padding: 0; justify-content: center; border-radius: 50%; border: 1px solid #6f6038; background: radial-gradient(circle at 50% 35%, #3b4a52, #1a242a); box-shadow: 0 1px 2px #000a; }
.mk-bt:hover:not([disabled]) { border-color: var(--gold-hi); box-shadow: 0 0 6px #f6e3a688; } .mk-bt.none { opacity: .5; filter: grayscale(.6); } .mk-bt.none:hover { opacity: 1; filter: none; }
.mk-bt b { position: absolute; right: -4px; bottom: -3px; min-width: 15px; padding: 0 3px; border-radius: 8px; font: 600 10px var(--serif); line-height: 14px; color: #1c1407; background: radial-gradient(circle at 50% 30%, #f6e3a6, #c49a40 70%, #7d6128); box-shadow: 0 0 0 1px #000; }
.mk-more { padding: 1px 5px; font-size: 11px; color: var(--gold-hi); }
.mk-rk b, b.mk-rk { color: var(--gold-hi); } .mk-rk { white-space: nowrap; font-size: 12.5px; }
.mk .pc { font-size: 11px; padding: 0 3px; gap: 3px; height: 22px; } .mk .pn-r1 > .c-price { justify-self: stretch; } .mk .c-price .pc { display: flex; width: 100%; justify-content: space-between; box-sizing: border-box; }
.mk > .pn-hd { position: sticky; top: -8px; z-index: 3; } .mk-ufm { display: inline-flex; align-self: center; color: var(--warn, #e0a040); }
.mk-bal { display: inline-grid; justify-items: end; gap: 2px; width: 100%; } .mk-bal .bal-bar { width: 100%; height: 6px; }
.mk-bn { font: 600 13px var(--serif); font-variant-numeric: tabular-nums; text-shadow: 0 1px 2px #000; display: inline-flex; gap: 5px; align-items: baseline; } .mk-bn small { font-size: 11px; font-weight: 400; opacity: .85; }
.mk-bn.mk-po { color: var(--dim); } .mk-wait { font-size: 12px; font-weight: 400; color: var(--dim); font-style: italic; }
.st.mk-pick { cursor: pointer; } .st.mk-pick:hover, .st.mk-pick:focus-visible { outline: 1px solid var(--gold); outline-offset: -1px; }
.mk-bn.sur { color: var(--pos); } .mk-bn.sho { color: var(--neg); } .mk-bn.even { color: var(--neutral); }
.mk-sbs, .mk-sbb { display: block; line-height: 1.15; } .mk-sbb .num { font-weight: 400; color: #cfc6ad; } .mk-sbs .num, .mk-sbb .num { font-size: 12px; text-decoration: underline dotted; text-underline-offset: 3px; }
.mk-do { display: inline-flex; gap: 6px; } .mk-act { padding: 2px 8px; gap: 4px; font: 12.5px var(--serif); border-radius: 2px; white-space: nowrap; }
.mk-none { color: var(--dim); font-style: italic; font-size: 12px; text-align: right; } .mk-z { color: var(--dim); opacity: .6; }
.mk-dead .pn-r1 > div:not(.c-good) { opacity: .6; }
.mk-dt { width: 100%; justify-content: flex-start; gap: 8px; margin: 2px 0; padding: 3px 10px; border: 1px dashed #6f603866; border-radius: 2px; background: #00000030; box-shadow: none; font: 13px var(--serif); color: var(--dim); } .mk-dt:hover:not([disabled]) { color: var(--gold-hi); border-color: var(--gold-lo); }
.mk-dt .chev { width: 12px; color: var(--gold); } .mk-dt .pn-cnt { margin-left: auto; }
.mk-food { display: grid; gap: 4px; } table.mk-ft { width: 100%; border-spacing: 0 2px; table-layout: fixed; } table.mk-ft th, table.mk-ft td { padding: 3px 5px; white-space: normal; overflow-wrap: anywhere; } table.mk-ft td.n, table.mk-ft th.n { text-align: right; }
.pn-row .pn-det .pn-kv > .mk-mk { flex: 1; }
/* the goods row carries six columns: the market panel is wider than the 440px side default */
#panel[data-kind="side"][data-screen="market"] { width: 520px }
#app:has(#panel[data-kind="side"][data-screen="market"]:not([hidden])) #world .mp-bar, #app:has(#panel[data-kind="side"][data-screen="market"]:not([hidden])) #world .mp-sub { left: calc(var(--nav-w) + 520px + 12px); max-width: calc(var(--uiw) - var(--nav-w) - 520px - 500px) }
#app:has(#panel[data-kind="side"][data-screen="market"]:not([hidden])) #outliner { max-width: calc(var(--uiw) - var(--nav-w) - 520px - 40px) }
.mk .c-uf .mk-bn { gap: 2px; align-items: center; }
.uf-c { display: inline-flex; align-items: center; gap: 3px; padding: 0 5px; border: 1px solid currentColor; border-radius: 2px; font: 11.5px var(--serif); white-space: nowrap; }
.uf-c.neg { color: var(--neg); } .uf-c.warn { color: var(--warn, #e0b050); } .uf-c.neu { color: var(--dim); }
.uf .pn-det { display: grid; gap: 6px; }
table.uf-st th:nth-child(1) { width: 25%; } table.uf-st th:nth-child(2) { width: 16%; } table.uf-st th:nth-child(3) { width: 17%; } table.uf-st th:nth-child(4) { width: 42%; }
`;
function injectCss(key, css) {
  if (typeof document === 'undefined' || document.getElementById(key)) return;
  const st = document.createElement('style'); st.id = key; st.textContent = css; document.head.append(st);
}

const VIEWS = ['goods', 'food', 'unfilled'];   // tabs drawn here; the rest open the Trade screen
let el = null, ctxR = null, filter = 'all', view = 'goods', gdpOpen = false;
let fCat = 'all', search = '', fOpen = false, sort = { key: null, dir: -1 }, lastArgGood = null;
const collapsed = new Set(), deadOpen = new Set(), opened = new Set(), shutSect = new Set();

export function captureVisit() {
  return { filter, fCat, search, fOpen, sort, view, gdpOpen, collapsed: [...collapsed], opened: [...opened], shut: [...shutSect], scroll: el?.closest?.('#screen')?.scrollTop ?? 0 };
}
export function restoreVisit(v) {
  ({ filter, fCat, search, fOpen } = v);
  view = VIEWS.includes(v.view) ? v.view : 'goods'; gdpOpen = !!v.gdpOpen;
  if (v.sort) sort = v.sort?.key && !(v.sort.key in MK_SORT) ? { key: null, dir: -1 } : v.sort;
  collapsed.clear(); (v.collapsed ?? []).forEach((k) => collapsed.add(k));
  opened.clear(); (v.opened ?? []).forEach((k) => opened.add(k));
  shutSect.clear(); (v.shut ?? []).forEach((k) => shutSect.add(k));
  if (!el) return;
  drawFrame(); draw();
  const sc = el.closest?.('#screen'); if (sc) sc.scrollTop = v.scroll ?? 0;
}

function onClick(e) {
  if (e.target.closest('[data-open], [data-build-direct], [data-act]')) return;   // the shell opens linked panels (Back works)
  if (e.target.closest('[data-sort-clear]')) { sort = { key: null, dir: -1 }; draw(); return; }
  const so = e.target.closest('[data-sort-scope="market"]');
  if (so) { sort = nextSort(sort, so.dataset.sort, so.dataset.sort !== 'good'); draw(); return; }
  const t = e.target.closest('[data-mtab]');
  if (t) {
    const tab = MK_TABS.find((x) => x.id === t.dataset.mtab);
    if (tab?.trade) ctxR.open('trade', { tab: tab.trade });
    else { view = VIEWS.includes(tab?.id) ? tab.id : 'goods'; drawFrame(); draw(); }
    return;
  }
  const sb = e.target.closest('[data-sect]');
  if (sb) {
    const k = sb.dataset.sect;
    if (k === 'gdp') gdpOpen = !gdpOpen; else if (shutSect.has(k)) shutSect.delete(k); else shutSect.add(k);
    draw(); return;
  }
  if (e.target.closest('[data-fopen]')) { fOpen = !fOpen; drawFilters(); return; }
  const fc = e.target.closest('[data-fcat]');
  if (fc) { fCat = fc.dataset.fcat; drawFilters(); draw(); return; }
  const dd = e.target.closest('[data-dead]');
  if (dd) { const k = dd.dataset.dead; if (deadOpen.has(k)) deadOpen.delete(k); else deadOpen.add(k); draw(); return; }
  const c = e.target.closest('[data-cat]');
  if (c) { const k = c.dataset.cat; if (collapsed.has(k)) collapsed.delete(k); else collapsed.add(k); draw(); return; }
  const f = e.target.closest('[data-filter]');
  if (f) { filter = f.dataset.filter; if (view !== 'goods') { view = 'goods'; drawFrame(); } drawFilters(); draw(); return; }   // a head tile filters the goods list
  const row = e.target.closest('.mk-row');   // a click anywhere on a row unfolds it
  if (row && !e.target.closest('button, a, input, select, [data-explain], .pn-det')) {
    const k = row.dataset.key;
    if (opened.has(k)) opened.delete(k); else opened.add(k);
    row.classList.toggle('open', opened.has(k));
  }
}

function onInput(e) {
  if (!e.target.matches?.('[data-search]')) return;
  search = e.target.value; draw();
}

function drawFilters() {
  if (!el || !ctxR.store.snap) return;
  const model = marketModel(ctxR.store, ctxR.tables, ctxR.me);
  const box = el.querySelector('.mk-fbox'), had = box.querySelector('[data-search]');
  const focus = had && document.activeElement === had;
  box.innerHTML = filtersHtml(model, { filter, cat: fCat, search, open: fOpen });
  if (focus) { const i = box.querySelector('[data-search]'); i?.focus(); i?.setSelectionRange?.(search.length, search.length); }
}

/** The tab strip and the parts that differ between Goods and Food. */
function drawFrame() {
  el.querySelector('.mk-tabs').innerHTML = tabsHtml(view);
  el.querySelector('.mk-list').hidden = view !== 'goods';
  el.querySelector('.mk-gdpbox').hidden = view !== 'goods';
  el.querySelector('.mk-foodbox').hidden = view !== 'food';
  el.querySelector('.mk-ufbox').hidden = view !== 'unfilled';
  drawFilters();
  el.querySelector('.mk-fbox').hidden = view !== 'goods';
}

function draw() {
  if (!el || !ctxR.store.snap) return;
  const model = marketModel(ctxR.store, ctxR.tables, ctxR.me);
  if (view === 'food') {
    const f = foodModel(ctxR.store, ctxR.tables, ctxR.me, model);
    el.querySelector('.mk-sumbox').innerHTML = foodPlateHtml(f);
    el.querySelector('.mk-foodbox').innerHTML = foodHtml(f, { sort, opened, shut: shutSect });
    return;
  }
  if (view === 'unfilled') {
    const u = unfilledModel(ctxR.store, ctxR.tables, ctxR.me, model);
    el.querySelector('.mk-sumbox').innerHTML = ufPlateHtml(u);
    el.querySelector('.mk-ufbox').innerHTML = unfilledHtml(u, { opened });
    return;
  }
  el.querySelector('.mk-sumbox').innerHTML = summaryHtml(model, marketSummary(model, ctxR.store, ctxR.me));
  el.querySelector('.mk-gdpbox').innerHTML = gdpHtml(model, gdpOpen);
  if (!el.querySelector('.mk-fbox').innerHTML) drawFilters();
  el.querySelector('.mk-scroll').innerHTML = marketHtml(model, filter, null, collapsed, { cat: fCat, search, sort, deadOpen, opened });
}

/** unfoldGood(gid) -> opens that good's row (from a link such as the GDP legend) and brings it into view. */
function unfoldGood(gid) {
  if (!gid) return;
  opened.add(gid); collapsed.clear();
  if (view !== 'goods') { view = 'goods'; drawFrame(); }
  draw();
  el.querySelector(`.mk-row[data-key="${String(gid).replace(/["\\]/g, '\\$&')}"]`)?.scrollIntoView?.({ block: 'center' });
}

export function mount(target, ctx) {
  ensurePanelCss(); injectCss('css-market', CSS());
  el = target; ctxR = ctx;
  view = VIEWS.includes(ctx.args?.view) ? ctx.args.view : 'goods';
  if (ctx.args?.filter && FILTERS.some((f) => f.id === ctx.args.filter)) filter = ctx.args.filter;
  el.innerHTML = `<section class="mk-screen" data-screen="market"><div class="mk-tabs"></div><div class="mk-sumbox"></div><div class="mk-gdpbox"></div>
    <div class="mk-fbox"></div><div class="mk-list"><div class="mk-scroll"></div></div><div class="mk-foodbox" hidden></div><div class="mk-ufbox" hidden></div></section>`;
  el.addEventListener('click', onClick);
  el.addEventListener('input', onInput);
  lastArgGood = ctx.args?.good ?? null;
  drawFrame(); draw();
  if (lastArgGood) unfoldGood(lastArgGood);
}

export function update(snap, ctx) {
  if (!el) return;
  ctxR = { ...ctxR, ...ctx };
  const g = ctx?.args?.good ?? null;
  if (g && g !== lastArgGood) { lastArgGood = g; unfoldGood(g); return; }
  draw();
}

export function unmount() {
  el?.removeEventListener('click', onClick);
  el?.removeEventListener('input', onInput);
  el = null;
}
