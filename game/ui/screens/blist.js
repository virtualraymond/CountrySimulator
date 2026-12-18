// Buildings side panel and Building Registry (UI rework step 3, docs/ledger/UI-REWORK.md s.3; pictures: reference/ui/mockups/
// buildings-panel.png, building-registry.png). One controller, two layouts:
//   createList('panel')    side panel (440 px, map live): stat tiles, search, filters, a sortable column strip, sector bands that hold
//                          type rows; a type row unfolds into building rows; the footer opens the Registry and Construction.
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
import { stateRow, typeRow, pmPlates, processLine, ownerBar, meter, bindBuildRows } from '../kit/buildrow.js';
import { RATIO_COLS, ratioCells, BALANCE_TITLE } from '../kit/ratios.js';
import { BGROUPS, siteModel, typeModel, totalsOf, processOf, STATUS, STATUS_IDS, SECTORS, methodRows } from './bmodel.js';

/** The filters and sorts, shared by the panel and the Registry for the session. */
export const UI = { q: '', group: 'all', sector: 'all', status: 'all', owner: 'all', sort: { key: 'levels', dir: -1 }, open: new Set(), rowsOpen: new Set(), shut: new Set(), view: 'type', sel: new Set() };   // view: the Registry opens on Victoria 3's rows

const OWNERS = [['all', 'Any owner'], ['private', 'Private'], ['state', 'State'], ['foreign', 'Foreign']];

/** filterSites(sites, f) -> the sites that match the search words, sector, status and owner. */
export function filterSites(sites, f = UI) {
  const words = String(f.q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  return sites.filter((s) => {
    if (f.group && f.group !== 'all' && s.group !== f.group) return false;
    if (f.sector !== 'all' && s.sector !== f.sector) return false;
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
  productivity: (t) => t.ratios?.productivity ?? t.prodHi, sector: (t) => SECTORS.findIndex((x) => x.id === t.sector),
};
export const sortSites = (sites, sort) => sortRows(sites, sort, SITE_GET);
export const sortTypes = (types, sort) => sortRows(types, sort, TYPE_GET);

const profitText = (v) => (ok(v) ? `<b class="ar ${v > 0 ? 'rt-up' : v < 0 ? 'rt-down' : ''}">${v > 0 ? ARROW.up : v < 0 ? ARROW.down : ARROW.flat}</b>${esc(money(v))}` : DASH);

/** tilesHtml(t) -> the five stat tiles: levels, under construction, staff, profit a week, unfunded projects. */
export function tilesHtml(t) {
  const tile = (cls, big, small, title) => `<div class="st ${cls}" title="${esc(title)}"><b>${big}</b><span>${small}</span></div>`;
  return `<div class="bl-tiles">`
    + tile('', num(t.levels), 'levels', 'Levels built in your nation')
    + tile('gold', num(t.building), `building ${icon('crane', { size: 12, label: 'under construction' })}`, 'Levels under construction, private and government')
    + tile('', esc(kHeads(t.staff / 1000)), `staff ${icon('worker', { size: 12, label: 'workers' })}`, 'Workers employed in your buildings')
    + tile(t.profit >= 0 ? 'pos' : 'neg', `${t.profit >= 0 ? ARROW.up : ARROW.down} ${esc(money(t.profit))}`, 'balance/wk', 'Balance of all your buildings last week: revenue − inputs − wages − upkeep')
    + tile(t.unfunded > 0 ? 'warn' : '', num(t.unfunded), `unfunded ${icon('warning', { size: 12, label: 'warning' })}`, 'Construction projects stalled for want of money')
    + `</div>`;
}

const sel = (key, value, opts, label) => `<label class="bl-sel" title="${esc(label)}"><select data-bl="${key}" aria-label="${esc(label)}">${opts.map(([v, t]) => `<option value="${esc(v)}"${v === value ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;

/** groupTabsHtml(all, ui) -> Victoria 3's group tabs over the list: All, Government, Rural, Industrial, each with its count of building
 *  types (all = every site of the nation, before the other filters). */
export function groupTabsHtml(all, f = UI) {
  const n = (g) => new Set(all.filter((s) => g === 'all' || s.group === g).map((s) => s.type)).size;
  const tab = (id, name, ic) => `<button type="button" role="tab" class="bl-gtab${(f.group ?? 'all') === id ? ' on' : ''}" data-bl-group="${id}" aria-selected="${(f.group ?? 'all') === id}">${icon(ic, { size: 16 })}${esc(name)}<small>${num(n(id))}</small></button>`;
  return `<div class="bl-gtabs" role="tablist" aria-label="building group">${tab('all', 'All', 'building')}${BGROUPS.map((g) => tab(g.id, g.name, g.icon)).join('')}</div>`;
}

/** controlsHtml(sectors, ui, { registry }) -> search box and the three filters (and the Registry's view switch). */
export function controlsHtml(present, f = UI, { registry = false } = {}) {
  const sectors = [['all', 'All sectors'], ...SECTORS.filter((s) => present.has(s.id)).map((s) => [s.id, s.name])];
  const status = [['all', 'Any status'], ...STATUS_IDS.map((k) => [k, STATUS[k]])];
  return `<div class="bl-tools"><label class="bl-search">${icon('search', { size: 14 })}<input type="search" data-bl="q" placeholder="Search type, state, owner…" value="${esc(f.q)}" aria-label="search buildings"></label>`
    + (registry ? `<span class="bl-seg" role="group" aria-label="layout"><button type="button" data-bl-view="type" class="${f.view === 'type' ? 'on' : ''}">${icon('building', { size: 14 })}By type</button><button type="button" data-bl-view="flat" class="${f.view === 'flat' ? 'on' : ''}">${icon('list', { size: 14 })}Table</button></span>` : '')
    + `</div><div class="bl-filters">${sel('sector', f.sector, sectors, 'Sector')}${sel('status', f.status, status, 'Status')}${sel('owner', f.owner, OWNERS, 'Owner')}`
    + `${registry ? '<span class="bl-legend">Owner bar: <i class="ob-priv"></i>private <i class="ob-state"></i>state <i class="ob-for"></i>foreign · staff <i class="mt-staff"></i> · cash <i class="mt-cash"></i></span>' : ''}</div>`;
}

const strip = (sort, cols) => `<div class="bl-strip" role="row">${cols.map(([k, label, cls, tip]) => (k
  ? `<span class="${cls}" role="columnheader" ${sortAttrs('bl', k, sort, tip ?? label)}>${esc(label)}${sortMark(sort, k)}</span>`
  : `<span class="${cls}" role="columnheader">${esc(label)}</span>`)).join('')}</div>`;

// Victoria 3's column strip: Name, Size, Building Type, Productivity (Balance stays a sort, at the end)
const PANEL_COLS = [['name', 'Name', 'c-name', 'Name'], ['levels', 'Size', 'c-lv', 'Levels built'], ['sector', 'Building Type', 'c-n', 'Sector'],
  ['productivity', 'Productivity', 'c-n', RATIO_COLS[2].title], ['profit', 'Balance', 'c-n', BALANCE_TITLE]];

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
  { key: 'rev', label: 'Revenue/wk', sort: true, num: true, title: 'Sales a week' },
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
        staff: s.staff, cash: s.cash, rev: s.revenue ?? null, profit: s.profitWeek, ret: s.ratios?.profitability ?? null, pw: s.ratios?.profitabilityAll ?? null, prod: s.productivity, status: STATUS_IDS.indexOf(s.statusId) },
      cells: {
        sel: `<input type="checkbox" data-sel="${esc(s.id)}"${f.sel?.has(s.id) ? ' checked' : ''} aria-label="select ${esc(s.typeName)} in ${esc(s.stateName)}">`,
        type: `<span class="rg-ty" data-bid="${esc(s.id)}">${icon(`b-${s.type}`, { size: 28, label: s.typeName })}<b>${esc(s.typeName)}</b><button type="button" class="rb rg-page" data-open="building" data-args="${esc(JSON.stringify({ building: s.id }))}" title="Open the building page" aria-label="Open the building page">${icon('book', { size: 14 })}</button></span>`,
        state: `<button type="button" class="lnk" data-open="state" data-args="${esc(JSON.stringify({ state: s.stateId, tab: 'buildings' }))}">${esc(s.stateName)}</button>`,
        owner: `<span class="rg-o">${ownerBar(s.owner)}<small>${esc(ownerWords(s.owner))}</small></span>`,
        levels: `${num(s.levels)}${s.building > 0 ? ` <small class="br-bld" title="levels under construction">+${num(s.building)} ${icon('crane', { size: 11, label: 'building' })}</small>` : ''}`,
        methods: s.pms?.length ? pmPlates(s.pms, { size: 22, count: false }) : `<span class="br-ms">${s.methods.map((m) => `<span class="br-m" title="${esc(m.name)}">${icon(m.icon, { size: 22, label: m.name })}</span>`).join('')}</span>`,
        staff: meter(s.staff, 'staff', 'staff filled'), cash: meter(s.cash, 'cash', 'cash held'),
        profit: ok(s.profitWeek) ? `<span class="${s.profitWeek >= 0 ? 'rt-up' : 'rt-down'}">${profitText(s.profitWeek)}</span>` : DASH,
        rev: c.revenue, ret: c.profitability, pw: c.profitabilityAll, prod: c.productivity,
        status: `<span class="rg-st rg-${esc(s.statusId)}">${icon(s.statusId === 'running' ? 'gear-run' : s.statusId === 'losing' ? 'cracked-coin' : s.statusId === 'mothballed' ? 'gear-idle' : 'warning', { size: 13 })}${esc(s.status)}</span>`,
      },
    };
  });
}

/** registryBodyHtml({ sites, types, totals, present }, ui) -> tiles, controls and the flat table (or the grouped bands). */
export function registryBodyHtml({ all, sites, types, totals, present }, f = UI) {
  const head = tilesHtml(totals) + groupTabsHtml(all ?? sites, f) + controlsHtml(present, f, { registry: true });
  if (f.view === 'type') return `${head}${strip(f.sort, PANEL_COLS)}<div class="bl-list">${listHtml(types, f)}</div>`;
  const rows = registryRows(sortSites(sites, { key: 'profit', dir: -1 }), f);
  return `${head}<div class="rg-scroll">${table({ cols: REG_COLS.map((c) => (c.key === 'sel' ? { ...c, label: '' } : c)), rows, sortId: 'registry', cls: 'rg-t', empty: 'No building matches. Clear the search or a filter.' })}</div>${bulkHtml(f)}`;
}

/** withSubsidy(t, list) -> the type with subsidised true/false (in the player's full-subsidy list), or null when none of its
 *  buildings is privately owned (a subsidy pays only private ones) or the list has not arrived. Pure. */
export function withSubsidy(t, list) {
  const priv = t.items?.some((s) => s.ownerKind === 'private');
  return { ...t, subsidised: priv && Array.isArray(list) ? list.includes(t.id) : null };
}

function bulkHtml(f) {
  const n = f.sel.size;
  return `<div class="rg-bulk${n ? ' on' : ''}" role="toolbar" aria-label="bulk actions"><b>${n ? `${num(n)} selected` : 'Tick rows for bulk actions'}</b>`
    + `<button type="button" data-bulk="method"${n ? '' : ' disabled'}>${icon('gear-run', { size: 14 })}Switch method…</button>`
    + `<button type="button" data-bulk="subsidy"${n ? '' : ' disabled'}>${icon('coin', { size: 14 })}Subsidise…</button>`
    + `<button type="button" data-bulk="map"${n ? '' : ' disabled'}>${icon('map', { size: 14 })}Show on map</button>`
    + `<span class="bl-hint">Every column sorts · click a row to open its building page</span></div>`;
}

// ---- the controller (browser)

/** createList(kind) -> { mount, update, unmount } for the 'panel' or 'registry' layout. */
export function createList(kind) {
  let el = null, ctx = null, unbindRows = null, procTimer = 0;
  const registry = kind === 'registry';

  const model = () => {
    const all = siteModel(ctx.store, ctx.tables, ctx.me);
    const sites = filterSites(all, UI);
    const present = new Set(all.map((s) => s.sector));
    return { all, sites, types: typeModel(sites, ctx.tables).map((t) => withSubsidy(t, ctx.store.lists?.subsidies?.[ctx.me])), totals: totalsOf(all, ctx.store, ctx.me), present };
  };

  const skeleton = () => {
    el.innerHTML = registry
      ? `<section class="bl rg kr" data-screen="registry"><div class="bl-top"></div><div class="rg-body"></div></section>`
      : `<section class="bl kr" data-screen="building"><div class="bl-top"></div><div class="bl-listwrap"><div class="bl-list"></div></div>`
        + `<div class="bl-foot"><button type="button" data-open="registry" title="Every building in the nation in one table">${icon('building', { size: 15 })}Open Building Registry</button><button type="button" data-open="planner">${icon('crane', { size: 15 })}Open Construction</button></div></section>`;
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
      el.querySelector('.rg-bulk')?.replaceWith(Object.assign(document.createElement('div'), { innerHTML: bulkHtml(UI) }).firstChild);
      return;
    }
    const top = el.querySelector('.bl-top');
    if (!top.querySelector('[data-bl="q"]')) top.innerHTML = `<div class="bl-tilebox"></div><div class="bl-gtabbox"></div>${controlsHtml(m.present, UI)}<div class="bl-stripbox"></div>`;
    top.querySelector('.bl-tilebox').innerHTML = tilesHtml(m.totals);
    top.querySelector('.bl-gtabbox').innerHTML = groupTabsHtml(m.all, UI);
    top.querySelector('.bl-stripbox').innerHTML = strip(UI.sort, PANEL_COLS);
    el.querySelector('.bl-list').innerHTML = listHtml(m.types, UI);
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
  const showOnMap = (type) => ctx.open('map', type ? { overlay: 'room', type } : { overlay: 'industry' });

  const click = (e) => {
    const t = e.target;
    const so = t.closest('[data-sort-scope="bl"]');
    if (so) { UI.sort = nextSort(UI.sort, so.dataset.sort, so.dataset.sort !== 'name'); paint(); return; }
    if (t.closest('th[data-sort-scope^="auto:"]')) { clearTimeout(procTimer); procTimer = setTimeout(placeProc, 0); return; }
    const band = t.closest('[data-bl-band]');
    if (band) { const k = band.dataset.blBand; if (UI.shut.has(k)) UI.shut.delete(k); else UI.shut.add(k); paint(); return; }
    const gt = t.closest('[data-bl-group]');
    if (gt) { UI.group = gt.dataset.blGroup; paint(); return; }
    const v = t.closest('[data-bl-view]');
    if (v) { UI.view = v.dataset.blView; paint(); return; }
    const act = t.closest('[data-act]');
    if (act && act.dataset.type) {
      if (act.dataset.act === 'show') showOnMap(act.dataset.type);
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
    if (box) { if (box.checked) UI.sel.add(box.dataset.sel); else UI.sel.delete(box.dataset.sel); box.closest('tr')?.classList.toggle('rg-sel', box.checked); el.querySelector('.rg-bulk')?.replaceWith(Object.assign(document.createElement('div'), { innerHTML: bulkHtml(UI) }).firstChild); }
  };
  const input = (e) => { if (e.target.dataset?.bl === 'q') { UI.q = e.target.value; paint(); } };
  const key = (e) => { const th = e.target.closest?.('[data-sort-scope="bl"]'); if (th && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); th.click(); } };

  // ---- the type row's coin: start or stop the full subsidy for that type (same order as the building page's button)
  function subsidyDialog(type, on) {
    const name = siteModel(ctx.store, ctx.tables, ctx.me).find((s) => s.type === type)?.typeName ?? type;
    import('../kit/dialog.js').then(({ openDialog }) => openDialog({ title: on ? `Stop subsidising every ${name}?` : `Subsidise every ${name}?`, icon: 'coin',
      body: on ? `<p>${icon('coin')}The treasury covers their weekly losses now. Without it they cut wages or lay off when they lose money.</p>`
        : `<p>${icon('coin')}The treasury covers the losses of every private ${esc(name)} in your nation each week, so they keep their staff and wages. Booked on the Subsidies spending line.</p><p>${icon('info')}It builds nothing itself. There is no limit on the number of types; stop it any time.</p>`,
      actions: [{ label: on ? 'Stop subsidy' : 'Start subsidy', icon: on ? 'cross' : 'check', kind: 'info', onClick: () => ctx.send({ kind: 'nudge', args: { kind: 'subsidy', type, on: !on, buildingName: name } }) }, { label: 'Cancel', icon: 'cross' }] })).catch(() => {});
  }

  // ---- bulk actions on the ticked rows (Registry)
  function bulkAction(what) {
    const all = siteModel(ctx.store, ctx.tables, ctx.me), picked = all.filter((s) => UI.sel.has(s.id));
    if (!picked.length) return;
    const types = [...new Set(picked.map((s) => s.type))];
    if (what === 'map') { showOnMap(types.length === 1 ? types[0] : null); return; }
    import('../kit/dialog.js').then(({ openDialog }) => {
      if (what === 'subsidy') {
        const names = types.map((t) => picked.find((s) => s.type === t).typeName);
        openDialog({ title: `Subsidise ${names.length === 1 ? `every ${names[0]}` : `${names.length} building types`}?`, icon: 'coin',
          body: `<p>${icon('coin')}Each week the treasury pays every private building of ${esc(names.join(', '))} in your nation 5% of its sales (the Subsidies budget line). Investors then expect a better return and build sooner.</p><p>${icon('info')}It is one policy for the whole type, not for the ticked rows only. At most two types can be subsidised at once.</p>`,
          actions: [{ label: 'Start subsidy', icon: 'check', kind: 'info', onClick: () => types.forEach((t) => ctx.send({ kind: 'nudge', args: { kind: 'subsidy', type: t, rate: 0.05, buildingName: picked.find((s) => s.type === t).typeName } })) }, { label: 'Cancel', icon: 'cross' }] });
        return;
      }
      // switch method: one type at a time; only state-owned buildings (or any under a Command Economy) can be switched by order
      if (types.length > 1) { openDialog({ title: 'Switch method', icon: 'gear-run', body: `<p>${icon('info')}The ticked rows are of ${num(types.length)} building types. Tick rows of one type to switch their method together.</p>`, actions: [{ label: 'OK', icon: 'check' }] }); return; }
      const type = types[0], ms = methodRows(ctx.tables, type), can = picked.filter((s) => s.ownerKind === 'state'), tn = picked[0].typeName;
      openDialog({ title: `Switch the method of ${num(picked.length)} ${tn}?`, icon: 'gear-run',
        body: `<p><label>New method <select id="bulk-method">${ms.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('')}</select></label></p>`
          + `<p>${icon('wrench')}Each building retools: it buys its equipment bill, then output starts at 50% and climbs to full over a few months.</p>`
          + `<p>${icon('info')}${num(can.length)} of the ${num(picked.length)} are state-owned and can be switched by order${can.length < picked.length ? '; private owners choose for themselves, so those are skipped' : ''}.</p>`,
        actions: [{ label: 'Switch method', icon: 'check', kind: 'info', disabled: !can.length, onClick: () => {
          const id = document.querySelector('.dlg #bulk-method')?.value ?? ms[0]?.id, m = ms.find((x) => x.id === id);
          if (m) for (const s of can) ctx.send({ kind: 'set_method', args: { building: s.id, method: m.id, methodName: m.name, buildingName: tn } });
        } }, { label: 'Cancel', icon: 'cross' }] });
    }).catch(() => {});
  }

  return {
    mount(target, context) {
      el = target; ctx = context; skeleton(); UI.sel = new Set(registry ? UI.sel : []);
      el.addEventListener('click', click); el.addEventListener('change', change); el.addEventListener('input', input); el.addEventListener('keydown', key);
      unbindRows = bindBuildRows(el, openPage);
      if (ctx.store.snap) paint();
    },
    update(snap, context) { if (!el) return; ctx = { ...ctx, ...context }; paint(); },
    unmount() {
      if (!el) return;
      for (const [ev, fn] of [['click', click], ['change', change], ['input', input], ['keydown', key]]) el.removeEventListener(ev, fn);
      unbindRows?.(); clearTimeout(procTimer); el = null;
    },
    captureVisit() { return { q: UI.q, group: UI.group, sector: UI.sector, status: UI.status, owner: UI.owner, sort: UI.sort, open: [...UI.open], rowsOpen: [...UI.rowsOpen], shut: [...UI.shut], view: UI.view }; },
    restoreVisit(d) { if (!d) return; Object.assign(UI, { q: d.q, group: d.group ?? 'all', sector: d.sector, status: d.status, owner: d.owner, sort: d.sort, view: d.view, open: new Set(d.open), rowsOpen: new Set(d.rowsOpen), shut: new Set(d.shut) }); },
  };
}
