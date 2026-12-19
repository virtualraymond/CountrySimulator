// Buildings side panel and Building Registry (UI rework step 3, docs/ledger/UI-REWORK.md s.3; pictures: reference/ui/mockups/
// buildings-panel.png, building-registry.png). One controller, two layouts:
//   createList('panel')    side panel (440 px, map live), in Victoria 3's order: the under-construction line, search, the Filters block
//                          (icon rows), a sortable column strip, one flat list of type rows (a type row unfolds into building rows);
//                          only the list scrolls; the footer opens the Registry.
//   createList('registry') full screen: the same tiles and filters over one flat table (every site, every column sorts, rows unfold
//                          to the process line, rows tick for the bulk actions: switch method, subsidise, show on map) or, grouped
//                          by type, the panel's bands at full width.
// Data: ui/screens/bmodel.js (siteModel / typeModel / totalsOf). Rows: ui/kit/buildrow.js. Filters and sorts are kept for the session.
//
// Pure parts (Node-testable): filterSites, sortSites, sortTypes, tilesHtml, controlsHtml, listHtml, bandHtml, registryRows, registryBodyHtml.

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { money, num, ok, DASH, ARROW, kHeads } from '../kit/fmt.js';
import { sortRows, nextSort, sortAttrs, sortMark } from '../kit/sort.js';
import { table } from '../kit/table.js';
import { saleButton, stateRow, typeRow, pmPlates, processLine, ownerBar, meter, bindBuildRows } from '../kit/buildrow.js';
import { RATIO_COLS, ratioCells, BALANCE_TITLE, balanceTip } from '../kit/ratios.js';
import { orderSale, BGROUPS, siteModel, typeModel, totalsOf, processOf, STATUS, STATUS_IDS, SECTORS, methodRows, pmOptions, pmTarget, pmEffect, knownOf, sectorOfType } from './bmodel.js';
import { effectHtml } from './bpage.js';
import { typeName } from '../kit/pricetip.js';

/** The filters and sorts, shared by the panel and the Registry for the session. */
export const UI = { type: null, q: '', group: 'all', status: 'all', owner: 'all', sort: { key: 'levels', dir: -1 }, open: new Set(), rowsOpen: new Set(), shut: new Set(), view: 'type', sel: new Set(), filters: true };   // view: the Registry opens on Victoria 3's rows

/** filterSites(sites, f) -> the sites that match the search words, building group, status and owner. */
export function filterSites(sites, f = UI) {
  const words = String(f.q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  return sites.filter((s) => {
    if (f.type && s.type !== f.type) return false;   // a building-type link: that type only, each state's building
    if (f.group && f.group !== 'all' && s.group !== f.group) return false;
    if (f.status !== 'all' && s.statusId !== f.status) return false;
    if (f.owner !== 'all' && s.ownerKind !== f.owner) return false;
    if (!words.length) return true;
    const hay = `${s.typeName} ${s.stateName} ${s.ownerKind} ${STATUS[s.statusId] ?? ''} ${s.methods.map((m) => m.name).join(' ')}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

const SITE_GET = {
  name: (s) => s.stateName, levels: (s) => s.levels, profit: (s) => s.profitWeek, profitability: (s) => s.ratios?.profitability, profitabilityAll: (s) => s.ratios?.profitabilityAll,
  productivity: (s) => s.productivity,
};
const TYPE_GET = {
  name: (t) => t.name, levels: (t) => t.levels, profit: (t) => t.profitWeek, profitability: (t) => t.ratios?.profitability, profitabilityAll: (t) => t.ratios?.profitabilityAll,
  productivity: (t) => t.ratios?.productivity ?? t.prodHi, sector: (t) => BGROUPS.findIndex((g) => g.id === t.group) * 10 + SECTORS.findIndex((x) => x.id === t.sector),
};
export const sortSites = (sites, sort) => sortRows(sites, sort, SITE_GET);
export const sortTypes = (types, sort) => sortRows(types, sort, TYPE_GET);

const profitText = (v) => (ok(v) ? `<b class="ar ${v > 0 ? 'rt-up' : v < 0 ? 'rt-down' : ''}">${v > 0 ? ARROW.up : v < 0 ? ARROW.down : ARROW.flat}</b>${esc(money(v))}` : DASH);

/** tilesHtml(t) -> one thin line: levels, under construction, staff, balance a week, and unfunded projects only when there are some. */
export function tilesHtml(t) {
  const up = t.profit >= 0;
  const bit = (html, title) => `<span title="${esc(title)}">${html}</span>`;
  return `<div class="bl-line">`
    + bit(`<b>${num(t.levels)}</b> levels`, 'Levels built in your nation')
    + bit(`<b>${num(t.queued)}</b> ${icon('crane', { size: 12, label: 'under construction' })} building`, 'Levels under construction, private and government')
    + bit(`<b>${esc(kHeads(t.staff / 1000))}</b> ${icon('worker', { size: 12, label: 'workers' })} staff`, 'Workers employed in your buildings')
    + bit(`<b class="${up ? 'rt-up' : 'rt-down'}">${up ? ARROW.up : ARROW.down} ${esc(money(t.profit))}</b>/wk`, 'Balance of all your buildings last week: revenue − inputs − wages, plus subsidies received and minus licence fees')
    + (t.unfunded > 0 ? bit(`<b class="bl-warn">${icon('warning', { size: 12, label: 'warning' })} ${num(t.unfunded)} unfunded</b>`, 'Construction projects stalled for want of money') : '')
    + `</div>`;
}

/** conHtml(t) -> Victoria 3's line under the title: levels under construction (and stalled projects), opening the construction queue. */
export function conHtml(t) {
  return `<button type="button" class="bl-con" data-open="works" title="Open the construction queue"><b>${num(t.queued)}</b> level${t.queued === 1 ? '' : 's'} under construction`
    + (t.unfunded > 0 ? `<span class="bl-warn" title="Construction projects stalled for want of money">${icon('warning', { size: 12, label: 'warning' })}${num(t.unfunded)} unfunded</span>` : '')
    + `<span class="bl-go" aria-hidden="true">${ARROW.right ?? '→'}</span></button>`;
}

// Victoria 3's Filters block: a row of icon buttons per filter; the first button of a row clears it.
// Victoria 3's rows: Building group (development, rural, urban) and Ownership; Status gathers its shortage and hiring filters.
export const STATUS_ICON = { running: 'ui-ic-st-running', 'short-inputs': 'ui-ic-st-short-inputs', 'short-staff': 'ui-ic-st-short-staff', losing: 'ui-ic-st-losing', mothballed: 'ui-ic-st-mothballed' };
const FILTERS = [
  { key: 'group', label: 'Group', all: 'All building groups', get: (s) => s.group, opts: () => BGROUPS.map((g) => [g.id, `${g.name}: ${g.tip}`, g.icon, g.name]) },
  { key: 'owner', label: 'Owners', all: 'Any owner', get: (s) => s.ownerKind, opts: () => [['state', 'Government owned', 'ui-ic-own-state'], ['private', 'Privately owned', 'ui-ic-own-private'], ['foreign', 'Foreign owned', 'ui-ic-own-foreign']] },
  { key: 'status', label: 'Status', all: 'Any status', get: (s) => s.statusId, opts: () => STATUS_IDS.map((k) => [k, STATUS[k], STATUS_ICON[k]]) },
];
const cap = (w) => String(w).charAt(0).toUpperCase() + String(w).slice(1);

/** filtersHtml(all, ui) -> the foldable Filters block: Group, Sector, Owners, Status, each a row of icon buttons whose tooltip gives
 *  the name and its count of building types (all = every site of the nation, before the filters). The head names what is set. */
export function filtersHtml(all, f = UI) {
  const present = new Set(all.map((s) => s.sector)), set = [];
  const rows = FILTERS.map((F) => {
    const cur = f[F.key] ?? 'all', opts = F.opts(present);
    const btn = (id, name, ic) => {
      const k = new Set(all.filter((s) => id === 'all' || F.get(s) === id).map((s) => s.type)).size;
      return `<button type="button" class="bl-fb${cur === id ? ' on' : ''}" data-bl-f="${F.key}" data-v="${esc(id)}" aria-pressed="${cur === id}" title="${esc(`${name} · ${num(k)} building type${k === 1 ? '' : 's'}`)}" aria-label="${esc(name)}">${icon(ic, { size: 17 })}</button>`;
    };
    const on = opts.find(([id]) => id === cur); if (on) set.push(cap(on[3] ?? on[1]));
    return `<div class="bl-fr" role="group" aria-label="${F.label}"><span class="bl-fl">${F.label}</span>${btn('all', F.all, 'ui-ic-filter-all')}${opts.map(([id, name, ic]) => btn(id, cap(name), ic)).join('')}</div>`;
  });
  const open = f.filters !== false;
  return `<div class="bl-filt${open ? '' : ' shut'}"><button type="button" class="bl-fh" data-bl-fold aria-expanded="${open}"><span class="chev">${open ? '⌄' : '›'}</span>Filters<small>${esc(set.length ? set.join(' · ') : 'All buildings')}</small></button>${open ? `<div class="bl-frows">${rows.join('')}</div>` : ''}</div>`;
}

/** searchHtml(ui, { registry }) -> the search box (and the Registry's view switch). */
export function searchHtml(f = UI, { registry = false } = {}) {
  return `<div class="bl-tools"><label class="bl-search">${icon('search', { size: 14 })}<input type="search" data-bl="q" placeholder="Search…" value="${esc(f.q)}" aria-label="search buildings by type, state, owner or method"></label>`
    + (registry ? `<span class="bl-seg" role="group" aria-label="layout"><button type="button" data-bl-view="type" class="${f.view === 'type' ? 'on' : ''}">${icon('building', { size: 14 })}By type</button><button type="button" data-bl-view="flat" class="${f.view === 'flat' ? 'on' : ''}">${icon('list', { size: 14 })}Table</button></span>` : '')
    + `</div>`;
}

/** typeChipHtml(tables, ui) -> when a building-type link narrowed the panel to one type: its name, with a button back to every type. */
export function typeChipHtml(tables, f = UI) {
  if (!f.type) return '';
  const name = typeName(tables, f.type);
  return `<div class="bl-typechip">${icon(`b-${f.type}`, { size: 22, label: name })}<b>${esc(name)}</b><span>in every state</span><button type="button" class="rbtn" data-bl-type-clear title="Show every building type">Show all ✕</button></div>`;
}

/** controlsHtml(all, ui, { registry }) -> search, the Filters block and, in the Registry, the bar legend. */
export function controlsHtml(all, f = UI, { registry = false } = {}) {
  return searchHtml(f, { registry }) + filtersHtml(all, f)
    + (registry ? '<div class="bl-filters"><span class="bl-legend">Owner bar: <i class="ob-priv"></i>private <i class="ob-state"></i>state <i class="ob-for"></i>foreign · staff <i class="mt-staff"></i> · cash <i class="mt-cash"></i></span></div>' : '');
}

const strip = (sort, cols) => `<div class="bl-strip" role="row">${cols.map(([k, label, cls, tip]) => (k
  ? `<span class="${cls}" role="columnheader" ${sortAttrs('bl', k, sort, tip ?? label)}>${esc(label)}${sortMark(sort, k)}</span>`
  : `<span class="${cls}" role="columnheader">${esc(label)}</span>`)).join('')}</div>`;

// Victoria 3's column strip: Name, Size, Building Type, Productivity
const PANEL_COLS = [['name', 'Name', 'c-name', 'Name'], ['levels', 'Size', 'c-lv', 'Levels built'], ['sector', 'Building Type', 'c-n', 'Building group (Development, Rural, Urban), then sector'],
  ['productivity', 'Productivity', 'c-n', RATIO_COLS[2].title]];

/** typeGroupHtml(t, ui) -> a type row; unfolded, its per-state rows (Victoria 3: state, productivity, levels, owner, menu; then the
 *  production-method plates, staff and cash). */
export function typeGroupHtml(t, f = UI) {
  const open = f.open.has(t.id);
  const prods = t.items.map((s) => s.productivity).filter(ok), avgP = prods.length ? prods.reduce((a, x) => a + x, 0) / prods.length : null;
  const sites = open ? sortSites(t.items, f.sort.key === 'sector' ? { key: 'levels', dir: -1 } : f.sort).map((s) => stateRow(s, { hi: ok(avgP) && ok(s.productivity) && t.items.length > 1 && s.productivity > avgP * 1.05 })).join('') : '';
  return `<div class="tg${open ? ' tg-open' : ''}" data-tg="${esc(t.id)}" aria-expanded="${open}">${typeRow(t)}${open ? `<div class="tg-sites">${sites}</div>` : ''}</div>`;
}

/** bandHtml(sector, types, ui) -> one sector band (kept for callers; the panel itself is one flat list, as in Victoria 3). */
export function bandHtml(sec, types, f = UI) {
  const shut = f.shut.has(sec.id), levels = types.reduce((a, t) => a + t.levels, 0), profit = types.reduce((a, t) => a + (t.profitWeek ?? 0), 0);
  const rows = shut ? '' : types.map((t) => typeGroupHtml(t, f)).join('');
  return `<section class="bl-band${shut ? ' shut' : ''}"><button type="button" class="bl-bh" data-bl-band="${esc(sec.id)}" aria-expanded="${!shut}"><span class="chev">${shut ? '›' : '⌄'}</span>${icon(sec.icon, { size: 18 })}<b>${esc(sec.name)}</b>`
    + `<small>${num(types.length)} type${types.length === 1 ? '' : 's'} · ${num(levels)} levels · <span class="${profit >= 0 ? 'rt-up' : 'rt-down'}">${profitText(profit)}/wk</span></small></button>${rows}</section>`;
}

/** listHtml(types, ui) -> one flat sortable list of type rows, as Victoria 3's Buildings panel (no sector headers), or an empty note. */
export function listHtml(types, f = UI) {
  if (!types.length) return `<p class="bl-empty">${icon('info', { size: 14 })}No building matches. Clear the search or a filter.</p>`;
  return sortTypes(types, f.sort).map((t) => typeGroupHtml(t, f)).join('');
}

// ---- the Registry's flat table

const REG_COLS = [
  { key: 'sel', label: '' },
  { key: 'type', label: 'Type', sort: true }, { key: 'state', label: 'State', sort: true }, { key: 'owner', label: 'Owner', sort: true },
  { key: 'levels', label: 'Levels', sort: true, num: true, title: 'Levels built (+ levels being built)' }, { key: 'methods', label: 'Methods', sort: true },
  { key: 'staff', label: 'Staff', sort: true, title: 'Share of the jobs it wants that are filled' }, { key: 'cash', label: 'Cash', sort: true, title: 'Cash held, against the reserve it wants (four weeks of costs)' },
  { key: 'profit', label: 'Balance/wk', sort: true, num: true, title: BALANCE_TITLE }, { key: 'ret', label: RATIO_COLS[0].label, sort: true, num: true, title: RATIO_COLS[0].title },
  { key: 'pw', label: 'Prof. vs all', sort: true, num: true, title: RATIO_COLS[1].title }, { key: 'prod', label: RATIO_COLS[2].label, sort: true, num: true, title: RATIO_COLS[2].title },
  { key: 'status', label: 'Status', sort: true },
];

const ownerWords = (o) => (o.state ? 'state' : o.foreign ? 'foreign' : 'private');

/** registryRows(sites, ui) -> table() rows; every column has a sort value. */
export function registryRows(sites, f = UI) {
  return sites.map((s) => {
    const c = ratioCells(s.ratios ?? {});
    return {
      key: s.id, cls: f.sel?.has(s.id) ? 'rg-sel' : '',
      sv: { type: s.typeName.toLowerCase(), state: String(s.stateName).toLowerCase(), owner: s.owner.state * 2 + s.owner.foreign, levels: s.levels, methods: s.methods.map((m) => m.name).join(' ').toLowerCase(),
        staff: s.staff, cash: s.cash, profit: s.profitWeek, ret: s.ratios?.profitability ?? null, pw: s.ratios?.profitabilityAll ?? null, prod: s.productivity, status: STATUS_IDS.indexOf(s.statusId) },
      cells: {
        sel: `<input type="checkbox" data-sel="${esc(s.id)}"${f.sel?.has(s.id) ? ' checked' : ''} aria-label="select ${esc(s.typeName)} in ${esc(s.stateName)}">`,
        type: `<span class="rg-ty" data-bid="${esc(s.id)}">${icon(`b-${s.type}`, { size: 28, label: s.typeName })}<b>${esc(s.typeName)}</b><button type="button" class="rb rg-page" data-open="building" data-args="${esc(JSON.stringify({ building: s.id }))}" title="Open the building page" aria-label="Open the building page">${icon('book', { size: 14 })}</button></span>`,
        state: `<button type="button" class="lnk" data-open="state" data-args="${esc(JSON.stringify({ state: s.stateId, tab: 'buildings' }))}">${esc(s.stateName)}</button>`,
        owner: `<span class="rg-ty">${saleButton(s)}<span class="rg-o">${ownerBar(s.owner)}<small>${esc(ownerWords(s.owner))}</small></span></span>`,
        levels: `${num(s.levels)}${s.queued > 0 ? ` <small class="br-bld" title="levels under construction">+${num(s.queued)} ${icon('crane', { size: 11, label: 'building' })}</small>` : ''}`,
        methods: s.pms?.length ? pmPlates(s.pms, { size: 22, count: false }) : `<span class="br-ms">${s.methods.map((m) => `<span class="br-m" title="${esc(m.name)}">${icon(m.icon, { size: 22, label: m.name })}</span>`).join('')}</span>`,
        staff: meter(s.staff, 'staff', 'staff filled'), cash: meter(s.cash, 'cash', 'cash held'),
        profit: ok(s.profitWeek) ? `<span class="${s.profitWeek >= 0 ? 'rt-up' : 'rt-down'}" title="${esc(balanceTip(s.revenue))}">${profitText(s.profitWeek)}</span>` : DASH,
        ret: c.profitability, pw: c.profitabilityAll, prod: c.productivity,
        status: `<span class="rg-st rg-${esc(s.statusId)}">${icon(s.statusId === 'running' ? 'gear-run' : s.statusId === 'losing' ? 'cracked-coin' : s.statusId === 'mothballed' ? 'gear-idle' : 'warning', { size: 13 })}${esc(s.status)}</span>`,
      },
    };
  });
}

/** registryBodyHtml({ all, sites, types, totals }, ui) -> tiles, controls and the flat table (or the grouped bands). */
export function registryBodyHtml({ all, sites, types, totals }, f = UI) {
  const head = tilesHtml(totals) + controlsHtml(all ?? sites, f, { registry: true });
  if (f.view === 'type') return `${head}${strip(f.sort, PANEL_COLS)}<div class="bl-list">${listHtml(types, f)}</div>`;
  const rows = registryRows(sortSites(sites, { key: 'profit', dir: -1 }), f);
  return `${head}<div class="rg-scroll">${table({ cols: REG_COLS.map((c) => (c.key === 'sel' ? { ...c, label: '' } : c)), rows, sortId: 'registry', cls: 'rg-t', empty: 'No building matches. Clear the search or a filter.' })}</div>${bulkHtml(f, all ?? sites)}`;
}

/** withSubsidy(t, list) -> the type with subsidised true when every one of its buildings is subsidised (each building carries its own order;
 *  the type's coin acts on all of them), false otherwise; the nation's default list answers while the buildings do not say. null for a type
 *  with no building of the player's. Pure. */
export function withSubsidy(t, list) {
  const items = (t.items ?? []).filter((s) => s.sub !== undefined);
  if (!(t.items?.length)) return { ...t, subsidised: null };
  if (items.length === t.items.length) return { ...t, subsidised: items.every((s) => s.sub === 1) };
  return { ...t, subsidised: Array.isArray(list) ? list.includes(t.id) : null };
}

export function bulkHtml(f, sites) {
  const forced = sites.some((s) => s.sale?.forced);
  const canChange = sites.some((s) => f.sel.has(s.id) && s.sale && !s.sale.blocked && !s.sale.forced);
  const n = f.sel.size;
  return `<div class="rg-bulk${n ? ' on' : ''}" role="toolbar" aria-label="bulk actions"><b>${n ? `${num(n)} selected` : 'Tick rows for bulk actions'}</b>`
    + `<button type="button" data-bulk="method"${n ? '' : ' disabled'}>${icon('gear-run', { size: 14 })}Switch method…</button>`
    + `<button type="button" data-bulk="subsidy"${n ? '' : ' disabled'}>${icon('coin', { size: 14 })}Subsidise…</button>`
    + (forced ? `<button type="button" class="on" data-bulk="privatize" disabled title="Laissez-Faire requires privatization of eligible buildings">${icon('lock', { size: 14 })}Privatization ON · Laissez-Faire</button>`
      : `<button type="button" data-bulk="privatize"${canChange ? '' : ' disabled'}>${icon('trade', { size: 14 })}Privatize…</button>`)
    + `<button type="button" data-bulk="map"${n ? '' : ' disabled'}>${icon('map', { size: 14 })}Show on map</button>`
    + `<span class="bl-hint">Every column sorts · click a row to open its building page</span></div>`;
}

// ---- Victoria 3's Buildings panel rows (typeRow 'tr-v3'): a picture card, name and figures, then methods and round buttons.
// Scoped here (not theme.css) and stronger than theme.css's older '.bl .tr' grid, which it replaces.
const CSS = `
.bl-pmdd { position: absolute; z-index: 30; min-width: 230px; max-width: 320px; border: 1px solid var(--gold); border-radius: 4px; background: linear-gradient(180deg, #2b3a45, #1b252c); box-shadow: 0 8px 20px #000d; }
.bl-pmdd .pd-h { display: flex; align-items: baseline; gap: 8px; padding: 5px 8px; font: 700 13px var(--title); font-variant: small-caps; color: var(--gold-hi); border-bottom: 1px solid #6f603866; }
.bl-pmdd .pd-h small { margin-left: auto; font: 11px var(--serif); font-variant: normal; color: var(--dim); }
.bl-pmdd .pd-r { width: 100%; display: flex; gap: 8px; align-items: center; justify-content: flex-start; text-align: left; padding: 4px 8px; border: none; border-radius: 0; background: none; box-shadow: none; border-bottom: 1px solid #ffffff0d; }
.bl-pmdd .pd-r:hover:not([disabled]) { background: #f6e3a61a; } .bl-pmdd .pd-r.on { background: #f6e3a612; } .bl-pmdd .pd-r.lk { opacity: .6; } .bl-pmdd .pd-r[disabled] { cursor: default; }
.bl-pmdd .pd-r > span { display: grid; line-height: 1.2; } .bl-pmdd .pd-r b { font-size: 13px; } .bl-pmdd .pd-r small { font-size: 11px; color: var(--dim); display: inline-flex; gap: 3px; align-items: center; }
.bl-pmdd .pd-r.on small { color: var(--pos); }
.bl-pmdd .pd-r small.pd-io { display: flex; flex-wrap: wrap; gap: 2px 8px; margin-top: 2px; color: var(--dim); } .bl-pmdd .pd-io .cp-io i { font-style: normal; color: var(--gold-lo); }
.pm[data-group] { cursor: pointer; } .pm[data-group]:hover { filter: brightness(1.25); outline: 1px solid var(--gold-hi); outline-offset: 1px; }

.bl .tr.tr-v3 { display: grid; grid-template-columns: 60px minmax(0, 1fr) auto; grid-template-areas: "t n f" "t m a"; align-items: center; gap: 2px 8px;
  min-height: 64px; padding: 4px 6px 4px 4px; margin: 0 0 3px; border: 1px solid #3f5465; border-left: 1px solid #3f5465; border-radius: 3px;
  background: linear-gradient(180deg, #2f4252, #223240 60%, #1c2934); box-shadow: inset 0 1px 0 #ffffff14; cursor: pointer }
.bl .tr.tr-v3:hover { background: linear-gradient(180deg, #3a5062, #2a3d4d 60%, #213140) }
.bl .tg-open > .tr.tr-v3 { border-color: var(--gold-lo); box-shadow: inset 0 1px 0 #ffffff14, 0 0 0 1px var(--gold-lo) }
.bl .tr.tr-v3 .tr-tile { grid-area: t; position: relative; display: block; width: 58px; height: 58px; border: 1px solid #8a7440; border-radius: 3px; overflow: hidden;
  background: radial-gradient(circle at 50% 40%, #4a6070, #1d2a33); box-shadow: 0 1px 3px #000a }
.bl .tr.tr-v3 .tr-tile .ic { display: block; width: 100% !important; height: 100% !important; object-fit: cover }
.bl .tr.tr-v3 .tr-lv { position: absolute; left: 0; right: 0; bottom: 0; padding: 0 4px; text-align: left; font: 700 13px var(--serif); color: #fff;
  background: linear-gradient(0deg, #000c, #0000); border-radius: 0; text-shadow: 0 1px 2px #000 } .bl .tr.tr-v3 .tr-lv small { font-size: 11px; color: #c4ccd2 }
.bl .tr.tr-v3 .tr-name { grid-area: n; display: flex; align-items: baseline; gap: 6px; min-width: 0; white-space: nowrap }
.bl .tr.tr-v3 .tr-name b { font: 600 15px var(--title); color: #f1e6c8; white-space: normal; overflow-wrap: anywhere; }
.bl .tr.tr-v3 .tr-name small { color: var(--dim); font-size: 11px }
.bl .tr.tr-v3 .tr-bg { align-self: center; display: inline-flex; opacity: .85 }
.bl .tr.tr-v3 .tr-chev { color: var(--gold); font-size: 15px; transition: transform .15s; display: inline-block }
.bl .tg-open > .tr.tr-v3 .tr-chev { transform: rotate(90deg) }
.bl .tr.tr-v3 .tr-figs { grid-area: f; display: flex; gap: 8px; justify-content: flex-end }
.bl .tr.tr-v3 .tr-f { display: block; font-size: 12.5px; font-variant-numeric: tabular-nums; white-space: nowrap; text-align: right }
.bl .tr.tr-v3 .tr-f small { font: 600 9.5px var(--title); font-variant: small-caps; letter-spacing: .03em; color: #9aa6b0 }
.bl .tr.tr-v3 .tr-rt:nth-of-type(3), .bl .tr.tr-v3 .tr-rt:nth-of-type(4) { display: none }   /* vs all and the productivity ratio: the range shows it */
.bl .tr.tr-v3 > .br-ms { grid-area: m; display: flex; gap: 3px; flex-wrap: wrap; min-width: 0 }
.bl .tg-sites { margin: -2px 0 6px 18px; padding-left: 6px; border-left: 2px solid var(--gold-lo) }
.bl .bl-strip { display: grid; grid-template-columns: 1.05fr .85fr 1.35fr 1.2fr; gap: 3px; padding: 3px 0 4px; border-bottom: 0; background: none }
.bl .bl-strip > span { padding: 2px 6px; text-align: left !important; white-space: normal; overflow-wrap: anywhere; border: 1px solid #4b5864; border-radius: 3px; background: linear-gradient(180deg, #2a333c, #1b2128); cursor: pointer }
.bl .bl-line { display: flex; flex-wrap: wrap; gap: 2px 12px; padding: 3px 8px; font-size: 12.5px; color: var(--dim) } .bl .bl-line b { color: var(--fg, #e6dfc8); font-weight: 600 }
.bl .bl-line .bl-warn, .bl .bl-con .bl-warn { color: var(--warn) }
/* the panel: head, search, filters and column strip stay put; only the list scrolls; the Registry button sits under it */
.bl:not(.rg) { display: flex; flex-direction: column; height: 100%; min-height: 0 }
.bl:not(.rg) .bl-top { flex: none } .bl:not(.rg) .bl-listwrap { flex: 1 1 0; min-height: 140px; overflow: auto; padding: 0 2px 0 0 }
.bl:not(.rg) .bl-foot { position: static; flex: none; display: flex; padding: 6px 0 0; background: none; border-top: 1px solid var(--gold-lo) }
.bl .bl-foot button { flex: 1; justify-content: center; min-height: 34px; font: 600 15px var(--title); letter-spacing: .02em; color: #e9dfc2; border: 1px solid var(--gold-lo); border-radius: 4px; background: linear-gradient(180deg, #3c536a, #26384a) }
.bl .bl-foot button:hover { border-color: var(--gold-hi); filter: brightness(1.12) }
.bl .bl-con { display: flex; width: 100%; justify-content: center; align-items: center; gap: 6px; min-height: 0; margin: -2px 0 6px; padding: 2px 8px; border: 0; border-radius: 0; background: none; box-shadow: none; font: 14px var(--serif); color: var(--gold); cursor: pointer }
.bl .bl-con b { color: #fff; font-weight: 700 } .bl .bl-con:hover { color: var(--gold-hi) } .bl .bl-con .bl-warn { display: inline-flex; align-items: center; gap: 3px }
.bl .bl-go { display: inline-grid; place-items: center; width: 18px; height: 18px; border-radius: 50%; border: 1px solid var(--gold); background: radial-gradient(circle at 35% 30%, #5d7a96, #2b4258 70%); color: #fff; font-size: 12px; line-height: 1 }
.bl:not(.rg) .bl-tools { justify-content: center } .bl:not(.rg) .bl-search { flex: 0 1 72% } .bl-typechip { display: flex; align-items: center; gap: 8px; margin: 6px 0; padding: 6px 10px; border: 1px solid var(--gold, #c9a24a); border-radius: 6px } .bl-typechip span { opacity: .75 } .bl-typechip button { margin-left: auto; white-space: nowrap }
.bl-filt { margin: 0 0 6px; border: 1px solid #3f4a55; border-radius: 3px; background: #0004 }
.bl-fh { display: flex; width: 100%; align-items: center; justify-content: flex-start; gap: 6px; min-height: 0; padding: 3px 8px; border: 0; border-radius: 0; background: none; box-shadow: none; font: 13px var(--serif); color: var(--dim); cursor: pointer }
.bl-fh .chev { width: 12px; color: var(--gold) } .bl-fh small { margin-left: auto; font: 600 12.5px var(--serif); color: #e6dfc8 } .bl-fh:hover { color: var(--gold-hi) }
.bl-frows { display: grid; gap: 3px; padding: 1px 8px 6px }
.bl-fr { display: flex; align-items: center; gap: 4px } .bl-fl { flex: 0 0 60px; font-size: 12px; color: var(--dim) }
.bl-fb { flex: 1 1 0; display: inline-grid; place-items: center; min-width: 0; min-height: 0; height: 23px; padding: 0; border: 1px solid #4b5864; border-radius: 3px; background: linear-gradient(180deg, #33465a, #1f2c3a); box-shadow: inset 0 1px 0 #ffffff14; cursor: pointer }
.bl-fb:hover { filter: brightness(1.2) } .bl-fb.on { border-color: var(--gold-hi); background: linear-gradient(180deg, #5a4a22, #33290f); box-shadow: 0 0 0 1px var(--gold-lo) }
.rg .bl-frows { display: flex; flex-wrap: wrap; gap: 4px 22px } .rg .bl-fl { flex: none } .rg .bl-fb { flex: 0 0 36px }
`;
export function injectListCss() { injectCss(); }   // the State › Buildings tab reuses the Filters block
function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('css-blist')) return;
  const st = document.createElement('style'); st.id = 'css-blist'; st.textContent = CSS; document.head.append(st);
}

// ---- the controller (browser)

/** createList(kind) -> { mount, update, unmount } for the 'panel' or 'registry' layout. */
export function createList(kind) {
  let el = null, ctx = null, unbindRows = null, procTimer = 0, focus = null;   // focus: a type to unfold and scroll to (args.type, e.g. a good's right-click)
  const registry = kind === 'registry';

  const model = () => {
    const all = siteModel(ctx.store, ctx.tables, ctx.me);
    const sites = filterSites(all, registry ? { ...UI, type: null } : UI);
    return { all, sites, types: typeModel(sites, ctx.tables).map((t) => withSubsidy(t, ctx.store.lists?.subsidies?.[ctx.me])), totals: totalsOf(all, ctx.store, ctx.me) };
  };

  const skeleton = () => {
    el.innerHTML = registry
      ? `<section class="bl rg kr" data-screen="registry"><div class="bl-top"></div><div class="rg-body"></div></section>`
      : `<section class="bl kr" data-screen="building"><div class="bl-top"></div><div class="bl-listwrap"><div class="bl-list"></div></div>`
        + `<div class="bl-foot"><button type="button" data-open="registry" title="Every building in the nation in one table">Building Registry</button></div></section>`;
  };

  const paint = () => {
    if (!el || !ctx.store.snap) return;
    const m = model();
    if (registry) {
      const body = el.querySelector('.rg-body'), scroll = body.querySelector('.rg-scroll')?.scrollTop ?? 0, focus = document.activeElement?.dataset?.bl;
      const caret = focus === 'q' ? document.activeElement.selectionStart : null;
      body.innerHTML = registryBodyHtml(m, UI);
      const sc = body.querySelector('.rg-scroll'); if (sc) sc.scrollTop = scroll;
      if (focus === 'q') { const q = body.querySelector('[data-bl="q"]'); q.focus(); q.setSelectionRange(caret, caret); }
      placeProc();
      return;
    }
    if (focus) {   // show the type: unfold it, open its band, and clear the filters only when they hide it
      const ty = focus;
      if (!m.types.some((t) => t.id === ty)) { Object.assign(UI, { q: '', group: 'all', status: 'all', owner: 'all' }); Object.assign(m, model()); }
      UI.open.add(ty); UI.shut.delete(sectorOfType(ctx.tables, ty));
    }
    const top = el.querySelector('.bl-top');
    if (!top.querySelector('[data-bl="q"]')) top.innerHTML = `<div class="bl-conbox"></div>${searchHtml(UI)}<div class="bl-filtbox"></div><div class="bl-stripbox"></div>`;
    top.querySelector('.bl-conbox').innerHTML = conHtml(m.totals);
    top.querySelector('.bl-filtbox').innerHTML = typeChipHtml(ctx.tables, UI) + filtersHtml(m.all, UI);
    top.querySelector('.bl-stripbox').innerHTML = strip(UI.sort, PANEL_COLS);
    el.querySelector('.bl-list').innerHTML = listHtml(m.types, UI);
    if (focus) el.querySelector('.bl-listwrap')?.scrollTo?.({ top: 0 });
  };

  /** placeProc(): the Registry's unfolded process rows sit under their data row (put back after a redraw or a re-sort). */
  const placeProc = () => {
    const tbl = el?.querySelector('table.rg-t'); if (!tbl) return;
    tbl.querySelectorAll('tr.rg-proc').forEach((r) => r.remove());
    for (const id of UI.rowsOpen) {
      const row = tbl.querySelector(`tr[data-key="${CSS.escape(id)}"]`); if (!row) continue;
      const i = ctx.store.lists.buildings.findIndex((b) => b.id === id);
      const tr = document.createElement('tr'); tr.className = 'rg-proc';
      tr.innerHTML = `<td colspan="${REG_COLS.length}">${processLine(processOf(ctx.store, ctx.tables, i)) || '<span class="na">nothing made here</span>'}</td>`;
      row.after(tr); row.classList.add('rg-open');
    }
  };

  const openPage = (id) => ctx.open('building', { building: id });

  // ---- V3 production-method dropdown in place: a plate on a type row changes every building of the type, on a state row that building
  let dd = null;
  const closeDd = () => { dd?.remove(); dd = null; };
  function openDd(plate) {
    closeDd();
    const group = plate.dataset.group, br = plate.closest('.br[data-bid]'), tg = plate.closest('[data-tg]');
    const all = siteModel(ctx.store, ctx.tables, ctx.me);
    const sites = br ? all.filter((s) => String(s.id) === br.dataset.bid) : all.filter((s) => s.type === tg?.dataset.tg);
    if (!sites.length) return;
    const type = sites[0].type, tn = sites[0].typeName, known = knownOf(ctx.store, ctx.me);
    const opts = pmOptions(ctx.tables, type, group, known, sites.length === 1 ? sites[0].stateIdx : null);
    // gates between groups (a technique that needs a power step): each building switches to the legal mix that reaches it
    const tgt = (s, id) => pmTarget(ctx.tables, s.methodId, id, group, known, s.stateIdx);
    const can = (s, id) => !tgt(s, id).lockText;
    for (const o of opts) if (o.open) {
      const ts = sites.filter((s) => s.pms?.find((x) => x.group === group)?.id !== o.id).map((s) => tgt(s, o.id));
      if (ts.length && ts.every((t) => t.lockText)) { o.open = false; o.lockText = ts[0].lockText; }
      o.with = [...new Set(ts.filter((t) => !t.lockText).flatMap((t) => t.with))];
    }
    const using = (id) => sites.filter((s) => s.pms?.find((x) => x.group === group)?.id === id).length;
    // a switch already ordered and waiting for its equipment: the building keeps its old method until it is all delivered
    const going = (id) => sites.filter((s) => s.pms?.find((x) => x.group === group)?.to?.id === id);
    const busy = (s) => !!s.switching;
    // each option's profit change per level a week against the method in use, at each building's own local prices and going wages
    // (averaged over the buildings the plate changes), as the building page's dropdown shows it (design/ai-and-ui.md)
    const A = ctx.store.snap?.arrays ?? {}, gids = ctx.store.static?.ids?.goods ?? [], pids = ctx.store.static?.ids?.professions ?? [];
    const levelProfit = (s, e) => {
      const px = (g) => A.price?.[s.stateIdx * gids.length + gids.indexOf(g)] ?? 0, wg = (p) => A.pWage?.[s.stateIdx * pids.length + pids.indexOf(p)] ?? 0;
      return e.outputs.reduce((a, x) => a + x.qty * px(x.good), 0) - e.inputs.reduce((a, x) => a + x.qty * px(x.good), 0) - e.staff.reduce((a, x) => a + x.qty * wg(x.prof), 0);
    };
    const curOf = (s) => s.pms?.find((x) => x.group === group)?.id;
    const dProfit = (id) => sites.reduce((a, s) => a + levelProfit(s, pmEffect(ctx.tables, s.methodId, id, group)) - levelProfit(s, pmEffect(ctx.tables, s.methodId, curOf(s), group)), 0) / sites.length;
    const dHtml = (o, n) => { if (n === sites.length) return ''; const d = dProfit(o.id), z = Math.abs(d) < 0.005;
      return `<small class="pd-d num ${z ? '' : d > 0 ? 'rt-up' : 'rt-down'}" title="Change in weekly profit per level at today's local prices and wages${sites.length > 1 ? `, average of ${num(sites.length)} buildings` : ''}">${z ? '·' : d > 0 ? ARROW.up : ARROW.down} ${z ? '±0' : `${d > 0 ? '+' : '−'}${money(Math.abs(d))}`}/wk a level</small>`; };
    const label = sites[0].pms?.find((x) => x.group === group)?.label ?? group;
    dd = document.createElement('div');
    dd.className = 'bl-pmdd'; dd.setAttribute('role', 'listbox');
    dd.innerHTML = `<div class="pd-h">${esc(label)}<small>${sites.length === 1 ? esc(sites[0].stateName ?? tn) : `all ${num(sites.length)} ${esc(tn)}`}</small></div>`
      + opts.map((o) => { const n = using(o.id), g = going(o.id), free = sites.filter((s) => !busy(s) && s.pms?.find((x) => x.group === group)?.id !== o.id && can(s, o.id)).length;
        const gotPct = g.length ? Math.round(g.reduce((a, s) => a + (s.switching?.got ?? 0), 0) / g.length * 100) : 0;
        const sw = g.length ? `<small class="pd-sw">${icon('wrench', { size: 11 })}switching${sites.length > 1 ? ` ${num(g.length)} of ${num(sites.length)}` : ''} · ${num(gotPct)}% of equipment in</small>` : '';
        return `<button type="button" class="pd-r${n ? ' on' : ''}${o.open ? '' : ' lk'}" data-pick="${esc(o.id)}"${o.open && free > 0 ? '' : ' disabled'} title="${esc(o.open ? (free === 0 ? (g.length ? `Switching to ${o.name}: each building keeps its old method until all its equipment is delivered` : n === sites.length ? 'In use' : 'Every building is already switching') : `Switch to ${o.name}: free, and it takes effect at once`) : o.lockText)}">`
          + `${icon(o.icon, { size: 26, label: o.name })}<span><b>${esc(o.name)}</b>${dHtml(o, n)}<small>${n ? `${icon('check', { size: 11 })}${sites.length > 1 ? `${num(n)} of ${num(sites.length)}` : 'active'}` : o.open ? (g.length ? '' : `click to switch${o.with?.length ? ` + ${esc(o.with.join(', '))}` : ''}`) : `${icon('lock', { size: 11 })}${esc(o.lockText)}`}</small><small class="pd-io">${effectHtml(ctx.tables, pmEffect(ctx.tables, sites[0].methodId, o.id, group), group !== 'technique')}</small>${sw}</span></button>`; }).join('');
    dd._pick = (id) => {
      const o = opts.find((x) => x.id === id); if (!o) return;
      for (const s of sites) if (!busy(s) && s.pms?.find((x) => x.group === group)?.id !== id) { const t = tgt(s, id); if (!t.lockText) ctx.send({ kind: 'set_method', args: { building: s.id, method: t.mix, methodName: o.name, buildingName: tn } }); }
      closeDd();
    };
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
    el.append(dd);
    // place it under the plate, in the offset parent's own (unscaled) pixels: the panel may be CSS-zoomed
    const par = dd.offsetParent ?? el, pr = par.getBoundingClientRect(), k = pr.width / (par.offsetWidth || pr.width) || 1;
    const r = plate.getBoundingClientRect();
    dd.style.left = `${Math.max(4, Math.min((r.left - pr.left) / k + par.scrollLeft, par.clientWidth - dd.offsetWidth - 4))}px`;
    // below the plate when it fits in the window, else above when there is more room there; a list taller than either scrolls
    const below = window.innerHeight - r.bottom - 8, above = r.top - 8, h = dd.offsetHeight * k, up = h > below && above > below;
    if (h > Math.max(below, above)) { dd.style.maxHeight = `${Math.max(below, above) / k}px`; dd.style.overflowY = 'auto'; }
    dd.style.top = up ? `${(r.top - pr.top) / k + par.scrollTop - dd.offsetHeight - 4}px` : `${(r.bottom - pr.top) / k + par.scrollTop + 4}px`;
  }
  const showOnMap = (type) => ctx.open('map', type ? { overlay: 'room', type } : { overlay: 'industry' });

  const click = (e) => {
    const t = e.target;
    if (t.closest('[data-bl-type-clear]')) { UI.type = null; paint(); return; }
    const pick = t.closest('.bl-pmdd [data-pick]'); if (pick) { if (!pick.disabled) dd?._pick(pick.dataset.pick); return; }
    if (t.closest('.bl-pmdd')) return;
    const plate = t.closest('.pm[data-group]'); if (plate && el.contains(plate)) { e.stopPropagation(); openDd(plate); return; }
    if (dd) { closeDd(); }
    const so = t.closest('[data-sort-scope="bl"]');
    if (so) { UI.sort = nextSort(UI.sort, so.dataset.sort, so.dataset.sort !== 'name'); paint(); return; }
    if (t.closest('th[data-sort-scope^="auto:"]')) { clearTimeout(procTimer); procTimer = setTimeout(placeProc, 0); return; }
    const band = t.closest('[data-bl-band]');
    if (band) { const k = band.dataset.blBand; if (UI.shut.has(k)) UI.shut.delete(k); else UI.shut.add(k); paint(); return; }
    const fb = t.closest('[data-bl-f]');
    if (fb) { UI[fb.dataset.blF] = fb.dataset.v; paint(); return; }
    if (t.closest('[data-bl-fold]')) { UI.filters = UI.filters === false; paint(); return; }
    const v = t.closest('[data-bl-view]');
    if (v) { UI.view = v.dataset.blView; paint(); return; }
    const sale = t.closest('[data-sale]');
    if (sale) {
      const site = siteModel(ctx.store, ctx.tables, ctx.me).find((s) => String(s.id) === sale.dataset.sale);
      if (site?.sale) { orderSale(ctx, site, !site.sale.on); paint(); }
      return;
    }
    const act = t.closest('[data-act]');
    if (act && act.dataset.type) {
      if (act.dataset.act === 'show') showOnMap(act.dataset.type);
      else if (act.dataset.act === 'privatize') {
        const on = act.getAttribute('aria-pressed') !== 'true';
        for (const site of model().sites) if (site.type === act.dataset.type) orderSale(ctx, site, on);
        paint();
      }
      else if (act.dataset.act === 'subsidy') subsidyDialog(act.dataset.type, act.getAttribute('aria-pressed') === 'true');
      else if (act.dataset.act === 'pin') {   // the Outliner pins one building: the type's most profitable site
        const best = siteModel(ctx.store, ctx.tables, ctx.me).filter((s) => s.type === act.dataset.type).sort((a, b) => (b.profitWeek ?? -Infinity) - (a.profitWeek ?? -Infinity))[0];
        if (best) { const b = document.createElement('button'); b.dataset.watch = JSON.stringify({ kind: 'building', building: best.id }); el.append(b); b.click(); b.remove(); }
      }
      return;
    }
    const bulk = t.closest('[data-bulk]');
    if (bulk && !bulk.disabled) { bulkAction(bulk.dataset.bulk); return; }
    if (t.closest('input, select, button, a, [data-open], [data-explain]')) return;
    // rows: a type unfolds to its sites; a site opens its building page (the kit's bindBuildRows does that, as Victoria 3 does)
    if (t.closest('.br')) return;
    const tr = t.closest('.tr');
    if (tr && el.contains(tr)) { const k = tr.dataset.type; if (UI.open.has(k)) UI.open.delete(k); else UI.open.add(k); paint(); return; }
    const reg = t.closest('table.rg-t tbody tr[data-key]');
    if (reg) openPage(reg.dataset.key);
  };
  const change = (e) => {
    const c = e.target.closest('[data-bl]');
    if (c && c.dataset.bl !== 'q') { UI[c.dataset.bl] = c.value; paint(); return; }
    const box = e.target.closest('[data-sel]');
    if (box) { if (box.checked) UI.sel.add(box.dataset.sel); else UI.sel.delete(box.dataset.sel); box.closest('tr')?.classList.toggle('rg-sel', box.checked); el.querySelector('.rg-bulk')?.replaceWith(Object.assign(document.createElement('div'), { innerHTML: bulkHtml(UI, siteModel(ctx.store, ctx.tables, ctx.me)) }).firstChild); }
  };
  const input = (e) => { if (e.target.dataset?.bl === 'q') { UI.q = e.target.value; paint(); } };
  const key = (e) => { if (e.key === 'Escape' && dd) { closeDd(); return; } const th = e.target.closest?.('[data-sort-scope="bl"]'); if (th && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); th.click(); } };

  // ---- the type row's coin: start or stop the subsidy of every building of that type (the building page's button acts on one building)
  function subsidyDialog(type, on) {
    const name = siteModel(ctx.store, ctx.tables, ctx.me).find((s) => s.type === type)?.typeName ?? type;
    ctx.send({ kind: 'nudge', args: { kind: 'subsidy', type, on: !on, buildingName: name } });
  }

  // ---- bulk actions on the ticked rows (Registry)
  function bulkAction(what) {
    const all = siteModel(ctx.store, ctx.tables, ctx.me), picked = all.filter((s) => UI.sel.has(s.id));
    if (!picked.length) return;
    const types = [...new Set(picked.map((s) => s.type))];
    if (what === 'map') { showOnMap(types.length === 1 ? types[0] : null); return; }
    import('../kit/dialog.js').then(({ openDialog }) => {
      if (what === 'privatize') {
        const eligible = picked.filter((s) => s.sale && !s.sale.blocked && !s.sale.forced);
        const actions = [true, false].filter((on) => eligible.some((s) => s.sale.on !== on)).map((on) => ({
          label: on ? 'Offer for sale' : 'Withdraw from sale', icon: on ? 'trade' : 'cross',
          onClick: () => { eligible.forEach((s) => orderSale(ctx, s, on)); paint(); },
        }));
        openDialog({ title: 'Privatize state levels', icon: 'trade',
          body: `<p>${eligible.length} of ${picked.length} selected buildings can change. This applies to current and future state levels in these buildings. The investment pool buys profitable levels at month-end as funds allow. Withdrawing keeps unsold levels in state hands.</p>`,
          actions: [...actions, { label: 'Cancel', icon: 'cross' }] });
        return;
      }
      if (what === 'subsidy') {
        const names = types.map((t) => picked.find((s) => s.type === t).typeName);
        const bulk = (on) => picked.forEach((s) => ctx.send({ kind: 'nudge', args: { kind: 'subsidy', building: s.id, on, buildingName: s.typeName } }));   // one order a ticked building
        openDialog({ title: `Subsidy for ${num(picked.length)} building${picked.length === 1 ? '' : 's'}`, icon: 'coin',
          body: `<p>${icon('coin')}The treasury covers the loss of each ticked building (${esc(names.join(', '))}), whoever owns it, each week, so it keeps its staff and wages. Booked on the Subsidies spending line. Wagon yards, railways and ports start subsidised.</p><p>${icon('info')}Only the ticked buildings change: each building has its own subsidy. The coin on a type row acts on every building of that type.</p>`,
          actions: [{ label: 'Start subsidy', icon: 'check', kind: 'info', onClick: () => bulk(true) }, { label: 'Stop subsidy', icon: 'cross', onClick: () => bulk(false) }, { label: 'Cancel', icon: 'cross' }] });
        return;
      }
      // switch method: one type at a time; any of your buildings (Raymond 17 Dec 2026: V3), the owners pay for private ones
      if (types.length > 1) { openDialog({ title: 'Switch method', icon: 'gear-run', body: `<p>${icon('info')}The ticked rows are of ${num(types.length)} building types. Tick rows of one type to switch their method together.</p>`, actions: [{ label: 'OK', icon: 'check' }] }); return; }
      const type = types[0], ms = methodRows(ctx.tables, type), can = picked.filter((s) => !s.switching), tn = picked[0].typeName;   // a building already switching waits for its equipment
      openDialog({ title: `Switch the method of ${num(picked.length)} ${tn}?`, icon: 'gear-run',
        body: `<p><label>New method <select id="bulk-method">${ms.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('')}</select></label></p>`
          + `<p>${icon('gear-run')}Each building changes method at once, at no cost.</p>`
          + `<p>${icon('info')}The state pays for its own buildings; private owners pay for theirs.</p>`,
        actions: [{ label: 'Switch method', icon: 'check', kind: 'info', disabled: !can.length, onClick: () => {
          const id = document.querySelector('.dlg #bulk-method')?.value ?? ms[0]?.id, m = ms.find((x) => x.id === id);
          if (m) { const known = knownOf(ctx.store, ctx.me); for (const s of can) { const t = pmTarget(ctx.tables, s.methodId, m.id, 'technique', known, s.stateIdx); if (!t.lockText && t.mix !== s.methodId) ctx.send({ kind: 'set_method', args: { building: s.id, method: t.mix, methodName: m.name, buildingName: tn } }); } }
        } }, { label: 'Cancel', icon: 'cross' }] });
    }).catch(() => {});
  }

  return {
    mount(target, context) {
      injectCss();
      el = target; ctx = context; focus = registry ? null : ctx.args?.type ?? null; if (!registry) UI.type = focus; skeleton(); UI.sel = new Set(registry ? UI.sel : []);
      el.addEventListener('click', click); el.addEventListener('change', change); el.addEventListener('input', input); el.addEventListener('keydown', key);
      el.dataset.pmdd = '1'; unbindRows = bindBuildRows(el, openPage);
      if (ctx.store.snap) paint();
    },
    update(snap, context) { if (!el) return; ctx = { ...ctx, ...context }; paint(); focus = null; },   // the focus outlives mount's paint: a restored visit comes between
    unmount() {
      if (!el) return;
      for (const [ev, fn] of [['click', click], ['change', change], ['input', input], ['keydown', key]]) el.removeEventListener(ev, fn);
      unbindRows?.(); clearTimeout(procTimer); el = null;
    },
    captureVisit() { return { type: UI.type, q: UI.q, group: UI.group, status: UI.status, owner: UI.owner, sort: UI.sort, open: [...UI.open], rowsOpen: [...UI.rowsOpen], shut: [...UI.shut], view: UI.view, filters: UI.filters }; },
    restoreVisit(d) { if (!d) return; Object.assign(UI, { type: d.type ?? null, q: d.q, group: BGROUPS.some((g) => g.id === d.group) ? d.group : 'all', status: d.status, owner: d.owner, sort: d.sort, view: d.view, filters: d.filters !== false, open: new Set(d.open), rowsOpen: new Set(d.rowsOpen), shut: new Set(d.shut) }); },
  };
}
