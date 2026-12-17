// Building page and buildings registry (P9 U4; specs/P9-screens.md s.8 T4). V3-style look.
//
// Building page (args.building): a hero row card (painted thumbnail with the level count, name, state link, status,
// profit), the production-method tiles, the action medallions, then collapsible sections: profit ledger
// (`bprofit:b`), use (`buse:b`), capacity with the worn part hatched ("−x%"), staff and pay (P10: `bWage`, `bMargin`,
// `bReserve`, `bEmp` / `bNeed`, the `bstaff:b` outlook chip), goods held, method (profit per method needs the owed P1
// helper `methodProfit`: locked), loans, owners, and the same building type in your other states (nested rows).
// Change method / subsidise / guarantee / expand are owed commands (P5 / P6): disabled with a lock + "not yet" (R4).
// Reads the `building` detail and the explain entries once a week while open, plus the B snapshot arrays.
//
// Buildings registry (no args.building): every building of yours grouped by sector (collapsible section bands with
// counts) and by type (row card: thumbnail with total levels, name, profit range, method icons with counts, action
// medallions); a type row's chevron opens nested per-state rows (state tab with the nation colour, output icons,
// profit, level box with a segmented staff bar, owner medallion, menu = open the building page; below: the method
// tiles and two bars, blue = staff employed / needed, gold = cash with the reserve share as fill). Filters block on top.
// The state view's Buildings tab draws the same rows for one state (registryHtml).
//
// args: { building?: id | index }
// Pure parts (Node-testable): buildingIndex(store, args, me), headerHtml(...), ledgerHtml(entry), pageHtml(...), idleChip(...),
//   buildingArt(type), registryModel(store, tables, me, opts), registryHtml(model, ui), itemRowHtml(...).

import { esc, attrs } from '../kit/html.js';
import { icon, iconTier } from '../kit/icons.js';
import { value, notYet, lockChip, chip, goodChip } from '../kit/chips.js';
import { capacityBar } from '../kit/bar.js';
import { pct, num, ok, money, MINUS } from '../kit/fmt.js';
import { table } from '../kit/table.js';
import { entryLines } from '../kit/tooltip.js';
import { goodName, stateName, nationName } from '../kit/pricetip.js';

export const id = 'building';

/** Owed actions (R4): label, icon, who owes the command. */
export const OWED_ACTIONS = Object.freeze([
  { id: 'method', label: 'Change method', icon: 'gear-run', owed: 'P5/P6 setMethod' },
  { id: 'subsidise', label: 'Subsidise', icon: 'coin', owed: 'P5 budget' },
  { id: 'guarantee', label: 'Guarantee', icon: 'shield', owed: 'P5 budget' },
  { id: 'expand', label: 'Expand', icon: 'crane', owed: 'P5/P6 build' },
]);

const OWNER_TYPE = { 1: 'a building', 2: 'households', 3: 'private owners (Gentry and Proprietors)', 4: 'the state', 5: 'traders', 7: 'overseas' };

/** Painted art per building type (art/buildings): exact b-<type> first, else the nearest painting. */
export const BUILDING_ART = Object.freeze({
  farm: 'b-farm', potfarm: 'b-farm', stock: 'b-farm', vineyard: 'b-farm', sugarp: 'b-cotton', tobaccop: 'b-cotton', cottonp: 'b-cotton',
  rubberp: 'b-rubber', timbercamp: 'b-log', fishery: 'b-fish', plots: 'b-farm', grain_elevator: 'b-farm',
  coalmine: 'b-coal', ironmine: 'b-iron', coppermine: 'b-iron', goldmine: 'b-gold', silvermine: 'b-gold', sulfurpit: 'b-sulfur', derrick: 'b-oil',
  brickworks: 'b-tools', cementworks: 'b-chem', textile: 'b-textile', woolmill: 'b-textile', garment: 'b-textile', furniture: 'b-furn',
  pottery: 'b-furn', glasshouse: 'b-chem', brewery: 'b-cannery', cannery: 'b-cannery', steelworks: 'b-steel', toolworks: 'b-tools',
  machineworks: 'b-machine', chemworks: 'b-chem', explosives: 'b-chem', papermill: 'b-log', refinery: 'b-oil', powerstation: 'b-power',
  electrical: 'b-power', motorworks: 'b-autos', shipyard: 'b-port', wagonyard: 'b-rail', railway: 'b-rail', tramway: 'b-rail', port: 'b-port',
  cable_station: 'b-port', shops: 'b-exchange', tenements: 'b-exchange', gasworks: 'b-power', school: 'b-university', trade_school: 'b-university',
  university: 'b-university', research_laboratory: 'b-university', hospital: 'b-hospital', sanitation_works: 'b-levee', tax_offices: 'b-exchange',
  government_offices: 'b-exchange', telegraph_office: 'b-power', telephone_exchange: 'b-power', trade_centre: 'b-exchange', stock_exchange: 'b-exchange',
});

/** buildingArt(type) -> art id with a painting (or 'building' / 'plot' glyph ids when none is loaded). */
export function buildingArt(type) {
  if (iconTier(`b-${type}`) === 'art') return `b-${type}`;
  const a = BUILDING_ART[type];
  if (a && iconTier(a) === 'art') return a;
  return type === 'plots' ? 'plot' : 'building';
}

/** thumb(type, size, label, badge) -> gold-edged painted thumbnail (96 px art for a crisp 64 px tile) with a level badge. */
function thumb(type, size, label, badge = null) {
  const a = buildingArt(type);
  let h = icon(a, { size, label });
  if (a.startsWith('b-')) h = h.replace(/ srcset="[^"]*"/, '').replace(/src="([^"]*)-48\.webp"/, 'src="$1-96.webp"');
  return `<span class="bthumb" style="width:${size}px;height:${size}px">${h}${badge != null ? `<b>${esc(badge)}</b>` : ''}</span>`;
}

const typeName = (tables, type) => tables?.buildings?.rows?.find((r) => r.id === type)?.name ?? (type === 'plots' ? 'Family plots' : type);

/** Sectors (section bands): from the building table's group, in this order. */
export const SECTORS = Object.freeze([
  { id: 'land', name: 'Agriculture and land', icon: 'grain', match: /^Land/ },
  { id: 'mines', name: 'Mines, quarries and kilns', icon: 'g-raw', match: /^Mines/ },
  { id: 'works', name: 'Works and factories', icon: 'gear-run', match: /^Works/ },
  { id: 'transport', name: 'Transport', icon: 'rail', match: /^Transport/ },
  { id: 'town', name: 'Town services', icon: 'building', match: /^Town/ },
  { id: 'public', name: 'Public and state buildings', icon: 'treasury', match: /^Public/ },
]);
export function sectorOf(tables, type) {
  if (type === 'plots') return 'land';
  const g = tables?.buildings?.rows?.find((r) => r.id === type)?.group ?? '';
  return SECTORS.find((s) => s.match.test(g))?.id ?? 'works';
}

export const STATUS_FILTERS = Object.freeze([
  { id: 'all', label: 'All', icon: 'building' },
  { id: 'losing', label: 'Losing money', icon: 'coin' },
  { id: 'idle', label: 'Idle capacity', icon: 'timer' },
  { id: 'short', label: 'Short of inputs', icon: 'gear-short' },
]);

/** methodArt(m) -> art id for a production method: its first output good with art, else first input, else a gear. */
function methodArt(m) {
  for (const x of [...(m?.outputs ?? []), ...(m?.inputs ?? [])]) if (iconTier(`g-${x.good}`) === 'art') return `g-${x.good}`;
  return 'gear-run';
}

/**
 * registryModel(store, tables, me, { state, sector, status }) -> { sectors: [{ id, name, icon, n, types: [...] }], total, sectorIds }
 *   type: { type, name, sector, levels, n, pMin, pMax, methods: [{ id, name, art, count }], items: [item] }
 *   item: { i, id, state, sid, stateName, colour, levels, profit, emp, need, cash, reserve, method, run, closed, mothballed, short, isPublic }
 */
export function registryModel(store, tables, me, { state = null, sector = 'all', status = 'all' } = {}) {
  const A = store.snap?.arrays ?? {}, st = store.static ?? {}, list = store.lists?.buildings ?? [];
  const sids = st.ids?.states ?? [];
  const methods = tables?.methods?.rows ?? [];
  const types = new Map(), present = new Set();
  list.forEach((b, i) => {
    if (state != null ? b.state !== state : st.stateNation?.[b.state] !== me) return;
    const sec = sectorOf(tables, b.type);
    present.add(sec);
    const it = { i, id: b.id, type: b.type, state: b.state, sid: sids[b.state], stateName: stateName(tables, sids[b.state]),
      colour: st.nationColour?.[st.stateNation?.[b.state]] ?? null, levels: A.bBuilt?.[i], cap: A.bCap?.[i], profit: A.bProfit?.[i],
      emp: A.bEmp?.[i], need: A.bNeed?.[i], cash: A.bCash?.[i], reserve: A.bReserve?.[i], method: b.method ?? null, run: A.bRun?.[i],
      closed: !!A.bClosed?.[i], mothballed: !!A.bMothballed?.[i], short: !!A.bShort?.[i], plot: !!b.plot || b.type === 'plots',
      isPublic: !!tables?.buildings?.rows?.find((r) => r.id === b.type)?.public };
    if (sector !== 'all' && sec !== sector) return;
    if (status === 'losing' && !(ok(it.profit) && it.profit < 0)) return;
    if (status === 'idle' && !(ok(it.run) && it.run < 1 && (it.levels ?? 0) > 0)) return;
    if (status === 'short' && !it.short) return;
    if (!types.has(b.type)) types.set(b.type, { type: b.type, name: typeName(tables, b.type), sector: sec, items: [] });
    types.get(b.type).items.push(it);
  });
  const out = SECTORS.map((s) => ({ id: s.id, name: s.name, icon: s.icon, types: [] }));
  for (const t of types.values()) {
    const ps = t.items.map((x) => x.profit).filter(ok);
    t.pMin = ps.length ? Math.min(...ps) : null; t.pMax = ps.length ? Math.max(...ps) : null;
    t.levels = t.items.reduce((a, x) => a + (ok(x.levels) ? x.levels : 0), 0);
    t.n = t.items.length;
    const all = methods.filter((m) => m.building === t.type).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    t.all = all.map((m) => ({ id: m.id, name: m.name ?? m.id, art: methodArt(m), needs: m.needs ?? [], needsText: m.needsText ?? '', order: m.order }));
    const counts = new Map();
    for (const x of t.items) if (x.method) counts.set(x.method, (counts.get(x.method) ?? 0) + 1);
    t.methods = [...counts].map(([mid, count]) => { const m = t.all.find((q) => q.id === mid); return { id: mid, name: m?.name ?? mid, art: m?.art ?? 'gear-run', count }; });
    out.find((s) => s.id === t.sector).types.push(t);
  }
  for (const s of out) { s.types.sort((a, b) => b.levels - a.levels); s.n = s.types.reduce((a, t) => a + t.n, 0); }
  return { sectors: out.filter((s) => s.types.length), present: SECTORS.filter((s) => present.has(s.id)).map((s) => s.id), total: [...types.values()].reduce((a, t) => a + t.n, 0) };
}

const lv = (v) => (ok(v) ? num(v, v < 10 && v !== Math.trunc(v) ? 1 : 0) : '—');
const pfSpan = (v, explain = null) => {
  if (!ok(v)) return explain ? `<span class="na" data-explain="${esc(explain)}">—</span>` : `<span class="na">—</span>`;
  return `<span${attrs({ class: `num br-pf ${v < 0 ? 'pf-neg' : 'pf-pos'}${explain ? ' ex' : ''}`, 'data-explain': explain, tabindex: explain ? 0 : null })}>${v < 0 ? '<b class="ar">▼</b>' : ''}${esc(money(v))}</span>`;
};

/** methodTiles(t, item, known) -> square tiles of every method of the type, the one in use lit, locked ones dimmed. */
function methodTiles(t, item, known) {
  if (!t.all?.length) return `<span class="br-nomethod">${icon('info')}one way of working</span>`;
  return t.all.map((m) => {
    const on = item?.method === m.id;
    const locked = !on && known && m.needs.length && !m.needs.every((x) => known(x));
    const title = `${m.name}${on ? ' (in use)' : locked ? ` (needs ${m.needsText || m.needs.join(', ')})` : ''}: changing method is not yet (P5/P6 setMethod)`;
    return `<span class="br-tile${on ? ' on' : ''}${locked ? ' lk' : ''}" title="${esc(title)}">${icon(m.art, { size: 30, label: m.name })}${locked ? `<i>${icon('lock', { size: 11, label: 'locked' })}</i>` : ''}${on ? `<i class="ck">${icon('check', { size: 10, label: 'in use' })}</i>` : ''}</span>`;
  }).join('');
}

function statusMark(it) {
  if (it.closed) return chip('neg', 'closed', { icon: 'cross' });
  const out = [];
  if (it.mothballed) out.push(chip('info', 'mothballed', { icon: 'gear-idle' }));
  if (ok(it.run) && it.run < 1 && (it.levels ?? 0) > 0) out.push(chip('warn', `idle ${pct(1 - it.run)}`, { icon: 'timer', explain: `decay:${it.id}` }));
  if (it.short) out.push(chip('warn', 'short', { icon: 'gear-short', explain: `buse:${it.id}` }));
  return out.join('');
}

/** itemRowHtml(t, it, { showState, known }) -> one nested row: state tab, outputs, profit, level box, owner, menu; tiles and bars below. */
export function itemRowHtml(t, it, { showState = true, known = null } = {}) {
  const segs = Math.max(1, Math.min(10, Math.ceil(ok(it.levels) ? it.levels : 1)));
  const fill = ok(it.emp) && ok(it.need) && it.need > 0 ? Math.max(0, Math.min(1, it.emp / it.need)) : ok(it.run) ? it.run : 0;
  const seg = Array.from({ length: segs }, (_, k) => `<i style="--f:${Math.max(0, Math.min(1, fill * segs - k)).toFixed(2)}"></i>`).join('');
  const m = t.all?.find((q) => q.id === it.method);
  const outs = m ? (m.art !== 'gear-run' ? `<span class="br-res">${icon(m.art, { size: 22, label: 'output' })}</span>` : '') : '';
  const owner = it.isPublic ? icon('treasury', { size: 16, label: 'owned by the state' }) : it.plot ? icon('plot', { size: 16, label: 'households (family plots)' }) : icon('ig', { size: 16, label: 'private owners' });
  const empTxt = ok(it.emp) && ok(it.need) ? `${num(it.emp, 0)} / ${num(it.need, 0)} staff` : 'staff: —';
  const reserve = ok(it.reserve) ? Math.max(0, Math.min(1, it.reserve)) : 0;
  const head = `<div class="br-it-h">`
    + (showState ? `<button type="button" class="br-st" data-open="state" data-args='${esc(JSON.stringify({ state: it.sid, tab: 'buildings' }))}' title="open ${esc(it.stateName)}"><i class="flag" style="background:${esc(it.colour ?? 'var(--line)')}"></i>${esc(it.stateName)}</button>`
      : `<button type="button" class="br-st" data-open-building="${esc(it.id)}" title="open the building page">${icon('building', { size: 14 })}${esc(t.name)}</button>`)
    + `${outs}<span class="br-sm">${statusMark(it)}</span>${pfSpan(it.profit, `bprofit:${it.id}`)}`
    + `<span class="br-lv" data-explain="buse:${esc(it.id)}" title="levels built; staff filled"><b>${esc(lv(it.levels))}</b><span class="seg">${seg}</span></span>`
    + `<span class="br-own" title="owners">${owner}</span>`
    + `<button type="button" class="md sm" data-open-building="${esc(it.id)}" title="open the building page">${icon('menu', { size: 14, label: 'open' })}</button></div>`;
  const body = `<div class="br-it-b"><div class="br-tiles">${methodTiles(t, it, known)}</div><div class="br-bars">`
    + `<div class="bb blue" data-explain="bstaff:${esc(it.id)}" title="staff employed / needed"><i style="width:${(fill * 100).toFixed(1)}%"></i><b>${icon('worker', { size: 13 })}${esc(empTxt)}</b></div>`
    + `<div class="bb gold" data-explain="breserve:${esc(it.id)}" title="cash; the fill is the reserve share of 4 weeks of costs"><i style="width:${(reserve * 100).toFixed(1)}%"></i><b>${esc(ok(it.cash) ? money(it.cash) : '£ —')}${ok(it.reserve) ? ` <small>reserve ${esc(pct(it.reserve))}</small>` : ''}</b></div>`
    + `</div></div>`;
  return `<div class="br-it" data-b="${esc(it.id)}">${head}${body}</div>`;
}

/** typeRowHtml(t, ui) -> the type row card plus its nested item rows (shown when the type is open). */
function typeRowHtml(t, { open = new Set(), state = null, known = null } = {}) {
  const isOpen = open.has(t.type);
  const range = t.pMin == null ? '<span class="na">—</span>' : t.pMin === t.pMax || t.n === 1 ? pfSpan(t.pMin) : `${pfSpan(t.pMin)}<span class="br-dash">–</span>${pfSpan(t.pMax)}`;
  const ms = t.methods.map((m) => `<span class="br-mi" title="${esc(m.name)}: ${m.count} in use">${icon(m.art, { size: 24, label: m.name })}<b>${m.count}</b></span>`).join('');
  const first = t.items[0];
  const acts = `<button type="button" class="md" data-open-building="${esc(first.id)}" title="open the building page">${icon('building', { size: 16, label: 'open' })}</button>`
    + OWED_ACTIONS.filter((a) => a.id !== 'method').map((a) => `<button type="button" class="md" disabled title="not yet: ${esc(a.owed)}">${icon(a.icon, { size: 16, label: a.label })}</button>`).join('');
  return `<div class="br-type${isOpen ? ' open' : ''}" data-type="${esc(t.type)}">`
    + `<div class="br-card">${thumb(t.type, 64, t.name, lv(t.levels))}<div class="br-mid">`
    + `<div class="br-top"><button type="button" class="br-chev" data-toggle-type="${esc(t.type)}" aria-expanded="${isOpen}" title="${isOpen ? 'close' : 'show each'} ${state == null ? 'state' : 'building'}">${isOpen ? '⌄' : '›'}</button>`
    + `<span class="br-name">${esc(t.name)}</span>${t.n > 1 ? `<small class="br-n">×${t.n}</small>` : ''}<span class="br-range">${range}</span></div>`
    + `<div class="br-row2"><span class="br-ms">${ms || `<span class="br-nomethod">${icon('info')}one way of working</span>`}</span><span class="br-acts">${acts}</span></div></div></div>`
    + `<div class="br-sub">${t.items.map((it) => itemRowHtml(t, it, { showState: state == null, known })).join('')}</div></div>`;
}

/** registryHtml(model, ui) -> filters block, sector bands (collapsible, with counts) and type rows. */
export function registryHtml(model, { open = new Set(), shut = new Set(), sector = 'all', status = 'all', state = null, known = null, filters = true } = {}) {
  const f = !filters ? '' : `<div class="br-filters"><div class="br-fh">${icon('menu', { size: 14 })}Filters<small>${esc(sector === 'all' ? 'all sectors' : SECTORS.find((s) => s.id === sector)?.name ?? sector)}, ${esc(STATUS_FILTERS.find((s) => s.id === status)?.label.toLowerCase() ?? status)}</small></div>`
    + `<div class="br-fr"><span>Sector</span><div>${[{ id: 'all', name: 'All sectors', icon: 'screens' }, ...SECTORS.filter((s) => model.present.includes(s.id))].map((s) => `<button type="button" class="sq${sector === s.id ? ' on' : ''}" data-f-sector="${s.id}" title="${esc(s.name)}">${icon(s.icon, { size: 18, label: s.name })}</button>`).join('')}</div></div>`
    + `<div class="br-fr"><span>Status</span><div>${STATUS_FILTERS.map((s) => `<button type="button" class="sq${status === s.id ? ' on' : ''}" data-f-status="${s.id}" title="${esc(s.label)}">${icon(s.icon, { size: 18, label: s.label })}</button>`).join('')}</div></div></div>`;
  const head = `<div class="br-cols"><span>Name</span><span>Levels · methods</span><span>Profit a week</span></div>`;
  if (!model.sectors.length) return `${f}<div class="empty">${icon('building', { size: 28 })}No buildings ${status !== 'all' || sector !== 'all' ? 'match these filters' : state != null ? 'in this state' : 'yet'}</div>`;
  return f + head + model.sectors.map((s) => {
    const closed = shut.has(s.id);
    return `<div class="br-sect${closed ? ' shut' : ''}"><button type="button" class="sect-h br-sh" data-toggle-sect="${s.id}" aria-expanded="${!closed}"><span class="chev">${closed ? '›' : '⌄'}</span>${icon(s.icon, { size: 16 })}${esc(s.name)}<small>${s.types.length} ${s.types.length === 1 ? 'type' : 'types'} · ${s.n}</small></button>`
      + `<div class="br-list">${s.types.map((t) => typeRowHtml(t, { open, state, known })).join('')}</div></div>`;
  }).join('');
}

/** knownFn(store, me) -> (techId) => known by me, or null without research data. */
export function knownFn(store, me) {
  const tech = store.snap?.arrays?.tech, ids = store.static?.ids?.techs ?? [];
  if (!tech || !ids.length) return null;
  const at = new Map(ids.map((x, i) => [x, i]));
  return (t) => { const i = at.get(t); return i != null && tech[me * ids.length + i] === 1; };
}

/** buildingIndex(store, args, me) -> index in lists.buildings (B axis); default: first building in an own state. */
export function buildingIndex(store, args, me) {
  const list = store.lists?.buildings ?? [];
  const a = args?.building;
  if (typeof a === 'number' && a >= 0 && a < list.length) return a;
  if (typeof a === 'string') {
    if (/^\d+$/.test(a) && Number(a) < list.length) return Number(a);
    const i = list.findIndex((b) => b.id === a);
    if (i >= 0) return i;
  }
  const sn = store.static?.stateNation ?? [];
  const own = list.findIndex((b) => sn[b.state] === me);
  return own >= 0 ? own : list.length ? 0 : -1;
}

/** idleChip(A, i, bid) -> idle share > 0 ⇒ --warn "idle" + timer (decay explain); closed / mothballed words. */
export function idleChip(A, i, bid) {
  if (A.bClosed?.[i]) return chip('neg', 'closed', { icon: 'cross' });
  const run = A.bRun?.[i];
  const parts = [];
  if (A.bMothballed?.[i]) parts.push(chip('info', 'mothballed', { icon: 'gear-idle' }));
  if (ok(run) && run < 1 && (A.bBuilt?.[i] ?? 0) > 0) parts.push(chip('warn', `idle ${pct(1 - run)}`, { icon: 'timer', explain: `decay:${bid}`, title: 'idle capacity wears out: see the decay ledger' }));
  return parts.join(' ') || chip('pos', 'running', { icon: 'gear-run' });
}

/** Staff outlook chip tones and icons by outlook id (worker/explain/staff.js STAFF_OUTLOOK; unknown ids: neutral). */
export const OUTLOOK_TONE = Object.freeze({
  idle: ['neutral', 'gear-idle'], plot: ['neutral', 'plot'], public: ['info', 'treasury'], new: ['info', 'hire'], cut: ['neg', 'layoff'],
  layoff: ['neg', 'layoff'], losing: ['warn', 'reserve'], ride: ['warn', 'reserve'], trim: ['warn', 'layoff'], raise: ['pos', 'hire'],
  hiring: ['pos', 'hire'], paused: ['warn', 'timer'], staffed: ['pos', 'check'], holding: ['neutral', 'gauge'],
});

/** outlookChip(entry, bid) -> the bstaff entry as a chip (word in its tone + icon, explain bstaff:b), or loading / not yet. */
export function outlookChip(entry, bid) {
  if (!entry) return `<span class="na">${icon('timer')}loading</span>`;
  if (entry.error || entry.value == null) return notYet();
  const [k, ic] = OUTLOOK_TONE[entry.outlook] ?? ['neutral', 'hard-hat'];
  const text = entry.wait > 0 ? `${entry.value} (next step in ${entry.wait} wk)` : String(entry.value);
  return chip(k, text, { icon: ic, explain: `bstaff:${bid}` });
}

/** ledgerHtml(entry) -> an Explain entry as rows (exact-sum display from the kit), or "not yet". */
export function ledgerHtml(entry) {
  if (!entry) return `<p class="na">${icon('timer')}loading…</p>`;
  if (entry.error) return `<p>${notYet()} <small>${esc(entry.error)}</small></p>`;
  if (entry.pending) return `<p>${notYet()}</p>`;
  const { rows, total } = entryLines(entry);
  return `<div class="bd-ledger" data-explain-id="${esc(entry.id)}">${rows.map((r) => `<div class="bd-row${r.info ? ' info' : ''}">${icon(r.icon ?? 'info')}<span>${esc(r.label)}</span><b class="num">${esc(r.text)}</b></div>`).join('')}`
    + `<div class="bd-row tot"><span>${icon(entry.icon?.startsWith('b-') ? 'coin' : entry.icon ?? 'info')}${esc(entry.title)}</span><b class="num ex" data-explain="${esc(entry.id)}" tabindex="0">${esc(total)}</b></div>`
    + (entry.hint ? `<div class="bd-hint">${icon('info')}${esc(entry.hint)}</div>` : '') + '</div>';
}

/** headerHtml(store, tables, i) -> hero row card: thumbnail with levels, name, state link, owner nation, status, profit. */
export function headerHtml(store, tables, i) {
  const b = store.lists.buildings[i], A = store.snap?.arrays ?? {};
  const name = typeName(tables, b.type);
  const sid = store.static.ids.states[b.state];
  const n = store.static.stateNation?.[b.state];
  const colour = store.static.nationColour?.[n];
  const p = A.bProfit?.[i];
  return `<div class="bd-hero">${thumb(b.type, 96, name, lv(A.bBuilt?.[i]))}<div class="bd-hero-b">`
    + `<h2>${esc(name)} <small>${esc(b.id)}</small></h2>`
    + `<div class="bd-hero-r"><button type="button" class="br-st" data-open="state" data-args='${esc(JSON.stringify({ state: sid, tab: 'buildings' }))}'><i class="flag" style="background:${esc(colour ?? 'var(--line)')}"></i>${esc(stateName(tables, sid))}</button>`
    + `${idleChip(A, i, b.id)}</div>`
    + `<div class="bd-hero-r"><span class="bd-big">${pfSpan(p, `bprofit:${b.id}`)}<small>profit a week</small></span>`
    + `<span class="bd-big"><span class="num">${esc(lv(A.bBuilt?.[i]))}</span><small>levels built</small></span>`
    + `<span class="bd-big"><span class="num">${esc(ok(A.bCash?.[i]) ? money(A.bCash[i]) : '—')}</span><small>cash</small></span></div></div></div>`;
}

/** pageHtml(store, tables, me, i, d) -> the page body. d = { rec, bprofit, buse, decay, bstaff } (detail replies; any may be null). */
export function pageHtml(store, tables, me, i, d = {}, ui = {}) {
  const b = store.lists.buildings[i], A = store.snap?.arrays ?? {}, bid = b.id;
  const shut = ui.shut ?? new Set();
  const rec = d.rec && !d.rec.error ? d.rec : null;
  const built = A.bBuilt?.[i], cap = A.bCap?.[i];
  const lost = ok(built) && built > 0 && ok(cap) ? Math.max(0, built - cap) / built : null;
  const sect = (key, ic, title, body, extra = '') => `<div class="bd-sect${shut.has(key) ? ' shut' : ''}"><button type="button" class="sect-h br-sh" data-toggle-sect="${key}"><span class="chev">${shut.has(key) ? '›' : '⌄'}</span>${icon(ic, { size: 16 })}${esc(title)}${extra}</button><div class="bd-in">${body}</div></div>`;
  // the method strip: tiles of every method of the type + the owed actions as medallions
  const model = registryModel(store, tables, me, { state: b.state });
  const t = model.sectors.flatMap((s) => s.types).find((x) => x.type === b.type) ?? { all: [], items: [] };
  const it = t.items.find((x) => x.id === bid) ?? { method: b.method };
  const known = knownFn(store, me);
  const acts = `<div class="bd-acts">${OWED_ACTIONS.map((x) => `<button type="button" disabled title="not yet: ${esc(x.owed)}">${icon(x.icon, { size: 18 })}<span class="sr">${esc(x.label)} ${lockChip('not yet')}</span></button>`).join('')}</div>`;
  const strip = `<div class="bd-strip"><div class="br-tiles">${methodTiles(t, it, known)}</div>${acts}</div>`;
  const kv = (ic, label, html) => `<div class="bd-kv">${icon(ic)}<span>${esc(label)}</span>${html}</div>`;
  const capBlock = `${capacityBar(cap, built)}`
    + kv('gear-run', 'Built', value(built, 'qty', { icon: 'gear-run' }))
    + kv('wrench', 'Lost to wear', lost == null ? notYet() : lost > 0 ? `<span class="num tn tn-warn">${icon('wrench')}${MINUS}${esc(pct(lost))}</span>` : `<span class="num">±0</span>`)
    + kv('timer', 'Wear while idle', idleChip(A, i, bid))
    + kv('wrench', 'Lost this month', value(A.bDecay?.[i], 'qty', { icon: 'wrench', explain: `decay:${bid}` }));
  // staff: the P1 staff fill; P10 per-building wage, margin, reserve, employed / needed and the hiring / lay-off outlook
  const p10 = !!A.bWage && !b.plot;
  const fill = ok(A.bEmp?.[i]) && ok(A.bNeed?.[i]) && A.bNeed[i] > 0 ? Math.min(1, A.bEmp[i] / A.bNeed[i]) : null;
  const reserve = ok(A.bReserve?.[i]) ? Math.max(0, Math.min(1, A.bReserve[i])) : null;
  const bars = `<div class="br-bars wide"><div class="bb blue" data-explain="bstaff:${esc(bid)}"><i style="width:${((fill ?? 0) * 100).toFixed(1)}%"></i><b>${icon('worker', { size: 13 })}${ok(A.bEmp?.[i]) ? `${esc(num(A.bEmp[i], 0))} / ${esc(num(A.bNeed?.[i], 0))} staff` : 'staff —'}</b></div>`
    + `<div class="bb gold" data-explain="breserve:${esc(bid)}"><i style="width:${((reserve ?? 0) * 100).toFixed(1)}%"></i><b>${esc(ok(A.bCash?.[i]) ? money(A.bCash[i]) : '£ —')}${reserve != null ? ` <small>reserve ${esc(pct(A.bReserve[i]))}</small>` : ''}</b></div></div>`;
  const staff = (p10 ? bars + kv('hire', 'Hiring and lay-offs', outlookChip(d.bstaff, bid))
      + kv('coin', 'Wage a week (per Farmhand-equivalent)', value(A.bWage?.[i], 'money', { explain: `bwage:${bid}` }))
      + kv('margin', 'Margin', value(A.bMargin?.[i], 'pct', { icon: 'margin', explain: `bmargin:${bid}` }))
      + kv('reserve', 'Reserve (share of 4 weeks of costs)', value(A.bReserve?.[i], 'pct', { icon: 'reserve', explain: `breserve:${bid}` }))
      + `<div class="bd-kv">${icon('worker')}<span>Employed / needed (staff units)</span><span>${value(A.bEmp?.[i], 'qty', { icon: 'worker', explain: `bstaff:${bid}` })} / ${value(A.bNeed?.[i], 'qty', { icon: 'hard-hat' })}</span></div>` : '')
    + kv('worker', 'Jobs filled', rec ? value(rec.staffFill, 'pct', { icon: 'worker' }) : `<span class="na">${icon('timer')}loading</span>`)
    + kv('people', 'By profession', A.pHead ? lockChip('not yet: building staff list (P4)') : notYet('staff by profession (P4)'));
  let held = `<p class="na">${icon('timer')}loading…</p>`;
  if (rec) {
    const ids = store.static.ids.goods;
    const goods = (rec.heldByGood ?? []).map((q, g) => [ids[g], q]).filter(([, q]) => q > 0);
    held = goods.length ? goods.map(([g, q]) => goodChip(g, goodName(tables, g), { amount: q })).join(' ') : `<span>${icon('info')}nothing held</span>`;
  }
  const method = kv('gear-run', 'Now', `<span>${esc(t.all?.find((m) => m.id === b.method)?.name ?? b.method ?? 'standard')}</span>`)
    + kv('coin', 'Profit per method at local prices', lockChip('not yet: methodProfit (P1)'));
  let loans = `<p class="na">${icon('timer')}loading…</p>`;
  if (rec) {
    loans = table({ cols: [{ key: 'k', label: 'Loan', icon: 'bank' }, { key: 'p', label: 'Owed', icon: 'coin', num: true }, { key: 'r', label: 'Rate', icon: 'trend', num: true },
      { key: 'w', label: 'A week', icon: 'coin', num: true }, { key: 'a', label: 'Arrears', icon: 'warning', num: true }],
    rows: (rec.loans ?? []).map((Ln) => ({ key: String(Ln.id), cells: {
      k: `${icon('bank')}${esc(Ln.kind ?? 'loan')}${Ln.foreign ? ` ${chip('info', 'foreign', { icon: 'flag' })}` : ''}`,
      p: value(Ln.principal, 'money'), r: value(Ln.rate, 'pct', { icon: 'trend' }), w: value(Ln.weekly, 'money'),
      a: Ln.arrears > 0 || Ln.missedMonths > 0 ? `<span class="num tn tn-warn">${icon('warning')}${esc(num(Ln.arrears, 2))}${Ln.missedMonths ? ` · ${esc(num(Ln.missedMonths))} months missed` : ''}</span>` : `<span class="num">±0</span>` } })),
    empty: 'No loans' });
  }
  const debt = kv('coin', 'Debt (loans + arrears)', value(A.bDebt?.[i], 'money'));
  let owners = `<p class="na">${icon('timer')}loading…</p>`;
  if (rec?.owners) {
    const nid = store.static.ids.nations[rec.owners.nation];
    owners = kv('flag', 'Nation', `<span>${esc(nationName(tables, nid))}</span>`)
      + kv('ig', 'Owned by', `<span>${esc(OWNER_TYPE[rec.owners.type] ?? String(rec.owners.type ?? 'owners'))}</span>`);
  }
  const cash = kv('coin', 'Cash', value(A.bCash?.[i], 'money'));
  // the same type in your other states (nested rows, V3 style)
  const all = registryModel(store, tables, me, {}).sectors.flatMap((s) => s.types).find((x) => x.type === b.type);
  const others = all ? all.items.filter((x) => x.id !== bid) : [];
  const elsewhere = others.length ? `<div class="br-sub on">${others.map((x) => itemRowHtml(all, x, { showState: true, known })).join('')}</div>` : `<p class="na">${icon('info')}No other ${esc(typeName(tables, b.type))} in your states.</p>`;
  return `${strip}`
    + `<div class="bd-grid">${sect('profit', 'coin', 'Profit this week', ledgerHtml(d.bprofit))}${sect('use', 'gear-run', 'In use', ledgerHtml(d.buse))}</div>`
    + sect('staff', 'worker', 'Staff and pay', staff)
    + `<div class="bd-grid">${sect('cap', 'gear-run', 'Capacity', capBlock)}${sect('method', 'gear-run', 'Method', method)}</div>`
    + sect('held', 'crate', 'Goods held', held)
    + `<div class="bd-grid">${sect('loans', 'bank', 'Loans', debt + loans)}${sect('owners', 'ig', 'Owners', owners + cash)}</div>`
    + sect('elsewhere', 'state', `${typeName(tables, b.type)} in your other states`, elsewhere, `<small>${others.length}</small>`);
}

// ---------------------------------------------------------------- browser part

/** Shared row-card styles (also used by the state view's Buildings tab). */
export const ROW_CSS = `
.bthumb { position: relative; flex: none; display: block; border-radius: 3px; overflow: hidden; background: radial-gradient(circle at 50% 30%, #4a5a64, #1d2830);
  border: 2px solid var(--gold); box-shadow: 0 0 0 1px #000, inset 0 0 10px #000a, 0 2px 5px #000c; }
.bthumb > .ic { width: 100% !important; height: 100% !important; object-fit: cover; display: block; font-size: 30px !important; line-height: 60px; }
.bthumb b { position: absolute; left: 4px; bottom: 1px; font: 700 16px var(--serif); color: #fff; text-shadow: 0 0 3px #000, 0 1px 2px #000, 0 0 6px #000; }
.br-filters { margin: 0 0 8px; padding: 6px 10px 8px; background: var(--noise), linear-gradient(180deg, #22323d, #1a252d); border: 1px solid #6f603888; box-shadow: inset 0 1px 0 #ffffff10; }
.br-fh { display: flex; gap: 6px; align-items: center; font: 600 14px var(--title); font-variant: small-caps; color: var(--gold-hi); margin-bottom: 4px; }
.br-fh small { margin-left: auto; font: italic 12px var(--serif); color: var(--ink); }
.br-fr { display: flex; gap: 10px; align-items: center; margin-top: 3px; }
.br-fr > span { width: 64px; color: var(--dim); font-size: 12.5px; }
.br-fr > div { display: flex; gap: 4px; flex-wrap: wrap; }
button.sq { width: 46px; height: 28px; padding: 0; justify-content: center; border-radius: 2px; background: linear-gradient(180deg, #2c4a68, #1c3148 60%, #15263a); border-color: #4c6a88; }
button.sq.on { border-color: var(--gold-hi); background: linear-gradient(180deg, #4b6d90, #2b4c6c); box-shadow: 0 0 8px #e6c66f55, inset 0 1px 0 #fff4; }
.br-cols { display: grid; grid-template-columns: 1fr 1fr 120px; padding: 3px 10px; font: 600 12.5px var(--title); font-variant: small-caps; color: var(--gold);
  background: linear-gradient(180deg, #00000000, #0000004d); border-bottom: 1px solid var(--gold-lo); }
.br-cols span:last-child { text-align: right; }
.br-sh { width: 100%; justify-content: flex-start; border-radius: 0; border-left: none; border-right: none; box-shadow: none; padding: 4px 10px; }
.br-sh .chev, .br-chev { font-size: 18px; width: 14px; color: var(--gold); text-align: center; line-height: 1; }
.br-sh small { margin-left: auto; font: 12px var(--serif); color: var(--dim); }
.br-sect.shut > .br-list, .bd-sect.shut > .bd-in { display: none; }
.br-type { margin: 0 0 4px; }
.br-card { display: flex; gap: 10px; padding: 5px 8px 5px 5px; background: var(--noise), var(--row); border: 1px solid #6f603866; box-shadow: inset 0 1px 0 #ffffff14, 0 2px 4px #0009; }
.br-type.open > .br-card { border-color: var(--gold-lo); background: var(--noise), var(--row-hi); }
.br-mid { flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: space-between; gap: 4px; }
.br-top { display: flex; gap: 6px; align-items: center; padding: 2px 6px; background: linear-gradient(90deg, #00000055, #0000002a); border-radius: 2px; }
.br-chev { background: none; border: none; box-shadow: none; padding: 0 4px; }
.br-name { font: 600 16px var(--serif); color: #f4ecd6; text-shadow: 0 1px 2px #000; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.br-n { color: var(--dim); }
.br-range { margin-left: auto; display: inline-flex; gap: 4px; align-items: center; font-size: 14.5px; }
.br-dash { color: var(--dim); }
.br-pf { font-weight: 600; }
.pf-pos { color: var(--pos); } .pf-neg { color: var(--neg); }
.br-row2 { display: flex; gap: 8px; align-items: center; }
.br-ms { display: flex; gap: 4px; flex-wrap: wrap; }
.br-mi { position: relative; display: grid; place-items: center; width: 36px; height: 34px; border-radius: 3px; background: linear-gradient(180deg, #3a3426, #24201a); border: 1px solid #6f6038; box-shadow: inset 0 1px 0 #fff2; }
.br-mi b { position: absolute; right: -4px; top: -5px; min-width: 15px; height: 15px; border-radius: 8px; display: grid; place-items: center; font: 700 10px var(--serif); color: #fff; background: #3b3b3b; border: 1px solid #000; }
.br-acts { margin-left: auto; display: flex; gap: 4px; }
button.md { width: 32px; height: 32px; padding: 0; border-radius: 50%; justify-content: center; color: #dfe9ef;
  background: radial-gradient(circle at 50% 35%, var(--enamel-hi), var(--enamel) 50%, var(--enamel-dk)); border: 2px solid #9aa7b0; box-shadow: 0 0 0 1px #000, inset 0 2px 3px #fff4, inset 0 -3px 6px #0009; }
button.md:hover:not([disabled]) { border-color: var(--gold-hi); }
button.md.sm { width: 26px; height: 26px; }
.br-nomethod { color: var(--dim); font-size: 12px; display: inline-flex; gap: 4px; align-items: center; }
.br-sub { display: none; flex-direction: column; gap: 4px; padding: 4px 0 6px 18px; border-left: 2px solid var(--gold-lo); margin-left: 34px; }
.br-type.open > .br-sub, .br-sub.on { display: flex; }
.br-it { background: var(--noise), linear-gradient(180deg, #1f2a31, #172027); border: 1px solid #00000080; box-shadow: inset 0 1px 0 #ffffff0d, 0 1px 3px #0009; padding: 5px 6px; display: flex; flex-direction: column; gap: 5px; }
.br-it-h { display: flex; gap: 8px; align-items: center; }
.br-st { flex: 1; min-width: 0; justify-content: flex-start; border-radius: 3px; padding: 2px 10px 2px 4px; font-size: 14px; color: #e9e0c9;
  background: linear-gradient(180deg, #33455a, #223142); border: 1px solid #0008; box-shadow: inset 0 1px 0 #fff2; white-space: nowrap; overflow: hidden; }
.br-st .flag { display: inline-block; width: 20px; height: 13px; border: 1px solid #000; box-shadow: inset 0 0 0 1px #fff3; flex: none; }
.br-res .ic { border-radius: 50%; border: 1px solid var(--gold-lo); background: #0005; }
.br-sm { display: inline-flex; gap: 3px; } .br-sm:empty { display: none; }
.br-sm .chip { font-size: 11px; padding: 0 5px 0 3px; }
.br-lv { display: inline-flex; flex-direction: column; align-items: center; gap: 1px; min-width: 64px; padding: 1px 6px 3px; background: #0006; border: 1px solid #6f603866; border-radius: 3px; text-decoration: none; }
.br-lv b { font: 700 13px var(--serif); line-height: 1.1; }
.br-lv .seg { display: flex; gap: 2px; }
.br-lv .seg i { width: 9px; height: 5px; border-radius: 1px; background: linear-gradient(90deg, #6fb6de calc(var(--f) * 100%), #e08c5c calc(var(--f) * 100%)); box-shadow: inset 0 0 0 1px #0006; }
.br-own { display: grid; place-items: center; width: 26px; height: 26px; border-radius: 50%; background: radial-gradient(circle at 50% 35%, #6a5a34, #2c2412); border: 1px solid var(--gold); color: var(--gold-hi); }
.br-it-b { display: flex; gap: 10px; align-items: center; }
.br-tiles { display: flex; gap: 5px; flex-wrap: wrap; }
.br-tile { position: relative; display: grid; place-items: center; width: 44px; height: 44px; border-radius: 3px; background: linear-gradient(180deg, #3a3426, #211d17); border: 1px solid #5a4e30; box-shadow: inset 0 1px 0 #fff2, 0 1px 2px #000a; opacity: .7; }
.br-tile.on { opacity: 1; border-color: var(--gold-hi); box-shadow: 0 0 0 1px #000, 0 0 8px #e6c66f66, inset 0 1px 0 #fff4; }
.br-tile.lk { opacity: .4; filter: grayscale(.8); }
.br-tile i { position: absolute; right: 1px; bottom: 0; color: var(--dim); } .br-tile i.ck { color: var(--gold-hi); right: 1px; top: 0; bottom: auto; }
.br-bars { flex: 1; min-width: 180px; display: flex; flex-direction: column; gap: 4px; }
.bb { position: relative; height: 20px; border-radius: 3px; background: #0a0f13; border: 1px solid #000; box-shadow: inset 0 2px 4px #000; overflow: hidden; text-decoration: none; }
.bb i { position: absolute; left: 0; top: 0; bottom: 0; }
.bb.blue i { background: linear-gradient(180deg, #4d9bb8, #2c6a84 60%, #1f5068); }
.bb.gold i { background: linear-gradient(180deg, #d6a25a, #a8742e 60%, #7c5420); box-shadow: 0 0 6px #e6c66f55; }
.bb b { position: relative; display: flex; gap: 5px; align-items: center; height: 100%; padding: 0 8px; font: 600 12.5px var(--serif); color: #fff; text-shadow: 0 1px 2px #000; }
.bb b small { color: #f6e3a6; font-weight: 400; }
.br-bars.wide { margin-bottom: 6px; }
`;

const CSS = `
.bd-hero { display: flex; gap: 14px; align-items: center; padding: 8px; margin-bottom: 8px; background: var(--noise), var(--damask), linear-gradient(180deg, #2f4352, #1c2b36);
  border: 1px solid var(--gold-lo); box-shadow: inset 0 1px 0 #f6e3a633, 0 2px 6px #000a; }
.bd-hero-b { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.bd-hero h2 { margin: 0; font-size: 21px; color: #f4ecd6; text-shadow: 0 2px 2px #000; }
.bd-hero h2 small { color: var(--dim); font: 400 12px var(--serif); }
.bd-hero-r { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.bd-hero-r .br-st { flex: none; }
.bd-big { display: inline-flex; flex-direction: column; padding: 2px 12px 2px 0; margin-right: 6px; border-right: 1px solid #f6e3a622; }
.bd-big > .num, .bd-big > .br-pf, .bd-big > .na { font: 600 18px var(--serif); }
.bd-big small { color: var(--dim); font-size: 11.5px; }
.bd-strip { display: flex; gap: 10px; align-items: center; justify-content: space-between; padding: 6px 8px; margin-bottom: 6px; background: var(--row); border: 1px solid #6f603866; }
.bd-acts { display: flex; gap: 6px; }
.bd-acts button { width: 38px; height: 38px; padding: 0; border-radius: 50%; justify-content: center;
  background: radial-gradient(circle at 50% 35%, var(--enamel-hi), var(--enamel) 50%, var(--enamel-dk)); border: 2px solid #9aa7b0; box-shadow: 0 0 0 1px #000, inset 0 2px 3px #fff4, inset 0 -3px 6px #0009; }
.bd-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0 12px; }
.bd-sect { margin-bottom: 4px; min-width: 0; }
.bd-sect .sect-h { margin: 8px 0 4px; }
.bd-in { padding: 2px 6px; overflow-x: auto; }
.bd-row, .bd-kv { display: flex; gap: 6px; align-items: center; padding: 3px 6px; flex-wrap: wrap; background: linear-gradient(90deg, #ffffff08, transparent); border-bottom: 1px solid #ffffff0a; }
.bd-row > span:not(.ic), .bd-kv > .ic + span { flex: 1; }
.bd-row > .ic, .bd-kv > .ic { width: 18px !important; text-align: center; }
.bd-row.info { color: var(--dim); }
.bd-row.tot { border-top: 1px solid var(--gold-lo); margin-top: 3px; padding-top: 4px; font-weight: 700; background: #0003; }
.bd-row.tot span { display: inline-flex; gap: 5px; align-items: center; }
.bd-hint { color: var(--dim); display: flex; gap: 5px; align-items: center; font-size: 12px; margin-top: 3px; }
.bd-sect .br-sub { margin-left: 0; }
@media (max-width: 700px) { .bd-grid { grid-template-columns: 1fr; } }
`;
export function injectCss(key, css) {
  if (typeof document === 'undefined') return;
  let st = document.getElementById(key);
  if (!st) { st = document.createElement('style'); st.id = key; document.head.append(st); }
  st.textContent = css;
}

let el = null, ctxR = null, bi = -1, d = {}, dWeek = -1, busy = false, mode = 'page';
const ui = { open: new Set(), shut: new Set(), sector: 'all', status: 'all' };
const pageShut = new Set();

async function fetchAll(force = false) {
  if (!el || busy || bi < 0 || mode !== 'page') return;
  const store = ctxR.store;
  if (!force && dWeek === store.week) return;
  busy = true;
  const want = bi, bid = store.lists.buildings[want].id;
  const get = (what, x) => ctxR.detail(what, x).catch((e) => ({ error: e.message }));
  try {
    const [rec, bprofit, buse, decay, bstaff] = await Promise.all([get('building', String(want)), get('explain', `bprofit:${bid}`), get('explain', `buse:${bid}`),
      get('explain', `decay:${bid}`), get('explain', `bstaff:${bid}`)]);
    if (want === bi) { d = { rec, bprofit, buse, decay, bstaff }; dWeek = store.week; }
  } finally { busy = false; }
  draw();
}

function draw() {
  if (!el || !ctxR.store.snap) return;
  const head = el.querySelector('.bd-head'), body = el.querySelector('.bd-body');
  if (mode === 'registry') {
    head.innerHTML = '';
    const m = registryModel(ctxR.store, ctxR.tables, ctxR.me, { sector: ui.sector, status: ui.status });
    body.innerHTML = registryHtml(m, { ...ui, known: knownFn(ctxR.store, ctxR.me) });
    return;
  }
  if (bi < 0) { head.innerHTML = ''; body.innerHTML = `<p>${icon('info')}No buildings on this map yet.</p>`; return; }
  head.innerHTML = headerHtml(ctxR.store, ctxR.tables, bi);
  body.innerHTML = pageHtml(ctxR.store, ctxR.tables, ctxR.me, bi, d, { shut: pageShut });
}

function onClick(e) {
  const ob = e.target.closest('[data-open-building]');
  if (ob && el.contains(ob)) { ctxR.open('building', { building: ob.dataset.openBuilding }); return; }
  const tt = e.target.closest('[data-toggle-type]');
  if (tt) { const k = tt.dataset.toggleType; if (ui.open.has(k)) ui.open.delete(k); else ui.open.add(k); draw(); return; }
  const ts = e.target.closest('[data-toggle-sect]');
  if (ts) { const set = mode === 'page' ? pageShut : ui.shut, k = ts.dataset.toggleSect; if (set.has(k)) set.delete(k); else set.add(k); draw(); return; }
  const fs = e.target.closest('[data-f-sector]');
  if (fs) { ui.sector = fs.dataset.fSector; draw(); return; }
  const fst = e.target.closest('[data-f-status]');
  if (fst) { ui.status = fst.dataset.fStatus; draw(); }
}

export function mount(target, ctx) {
  injectCss('css-brow', ROW_CSS);
  injectCss('css-building', CSS);
  el = target; ctxR = ctx; d = {}; dWeek = -1;
  mode = ctx.args?.building == null ? 'registry' : 'page';
  bi = buildingIndex(ctx.store, ctx.args, ctx.me);
  el.innerHTML = `<section class="bd" data-screen="building"><div class="bd-head"></div><div class="bd-body"></div></section>`;
  el.addEventListener('click', onClick);
  if (mode === 'page' && bi >= 0) ctx.bus.emit('select', { type: 'building', id: ctx.store.lists.buildings[bi].id });
  if (ctx.store.snap) { draw(); fetchAll(true); }
}

export function update(snap, ctx) {
  if (!el) return;
  ctxR = { ...ctxR, ...ctx };
  draw();
  fetchAll(false);
}

export function unmount() { el?.removeEventListener('click', onClick); el = null; d = {}; }
