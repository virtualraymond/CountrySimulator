// Trade (P9 U6; specs/P9-screens.md s.8 T6), the second half of the Market panel (V3 nation-panel pattern, 440 px side panel).
// Tabs (shared strip with Market): Goods, Trade, Food, Tariffs, Agreements; Goods and Food open the Market, the rest are drawn here.
//   Trade      head plate (trade balance, exports, imports, partners, tariff revenue), then the desk (tradedesk.js: Best moves, Short goods, Surplus goods,
//              Blocked trade with Railway savings, each route quote with its lever), then V3's Trade tab sections, folded by default:
//              Charts (six cards two by two: exports | imports, supply surplus | deficit, export | import partners), Goods (filters, then
//              exports and imports by good; a good unfolds to its partner markets), Trade routes (20 largest, from the worker's Flows overlay,
//              plus Railway savings), Trade orders (your overrides and the new-order form). Exports and imports are border-crossing route
//              shipments (snapshot route.shipped), never the flow traders ask for and never trade between your own states.
//   Tariffs    every good's import and export level (7 steps: Maximum Subventions .. Maximum Tariffs, as in Victoria 3), the Trade Policy
//              caps in force, tariff income and subvention cost; embargoes in force. Each good is set on its own (no bulk action).
//   Agreements treaties, tariff wars (truce button), retaliation risk.
// Commands: `setTariffLevel {good, dir, level}` (design/markets-trade.md), `tariffException {good, kind: 'embargo'|null}`, `override {...}` / `{cancel}`.
// The Trade Policy step itself is a law (Laws screen); levels live in store.lists.tariffs, weekly net duties in snap.arrays dutyImp / dutyExp.
// Each route row's text comes from its latest `trade` reason record (C2 s.6), never made up here.
//
// args: { tab?: 'trade' | 'tariff' | 'agreements' | a legacy id (overview, goods, routes, overrides, savings: opens that section), good?, state?, kind? }
// Pure parts (Node-testable): TABS, EXC, exceptionFlow, byGoodModel, byGoodHtml, routesHtml, routeReasonMap, overridesHtml, tariffHtml,
//   LEVEL_STEPS, tariffModel, levelControlHtml, crossBorder, overviewModel, overviewHtml, chartCard, goodsFilterHtml, agreementsHtml, savingsHtml, tradePlateHtml.
//
// Rows: icon + name + at most three number columns; a click anywhere on a row unfolds the rest (and its buttons); every good, state,
// region and nation name opens that panel (shell [data-open]; Back works).

import { orderLabel } from '../orders.js';
import { sortRows, nextSort } from '../kit/sort.js';
import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { value, notYet, chip } from '../kit/chips.js';
import { pct, num, ok, money, ARROW, DASH } from '../kit/fmt.js';
import { treemapLayout, TM_COLORS } from '../kit/treemap.js';
import { reasonText, reasonNamer } from '../kit/reasons.js';
import { priceId, goodName, stateName, nationName, goodLink, stateLink, openLink, typeName } from '../kit/pricetip.js';
import { MK_TABS, CAT_NAMES, tabsHtml, buildingCatalogue, ownSites, plateHtml, tileHtml, sectHtml, headHtml, ensurePanelCss, marketModel } from './market.js';
import { deskModel, deskListHtml, blockedHtml, wantedGoods, bestMoves, movesHtml, DESK_CSS } from './tradedesk.js';
import { buildingIcon } from './goodcard.js';

export const id = 'trade';

/** The Trade screen's own tabs (the strip also shows Goods and Food, which open the Market). */
export const TABS = Object.freeze([
  { id: 'trade', label: 'Trade', icon: 'trade' },
  { id: 'tariff', label: 'Tariffs', icon: 'tax' },
  { id: 'agreements', label: 'Agreements', icon: 'diplomacy' },
]);
/** Older tab ids other screens still open: the tab and the section they land on. */
export const LEGACY_TABS = Object.freeze({ overview: { tab: 'trade', sect: 'ov' }, goods: { tab: 'trade', sect: 'io' }, routes: { tab: 'trade', sect: 'routes' },
  savings: { tab: 'trade', sect: 'block' }, overrides: { tab: 'trade', sect: 'orders' } });

/** Exception kinds (core/trade/tariffs.js EXCEPTION): only the embargo is left (protect / subsidise became per-good levels). */
export const EXC = Object.freeze([
  { kind: 'embargo', label: 'Embargo', icon: 'barred-gate' },
]);
const EXC_ICON = Object.fromEntries(EXC.map((e) => [e.kind, e.icon]));

/** Trade Policy steps (core/trade/tariffs.js LAW_CAPS / TARIFF_LAW_IDS order): name and the four caps. */
export const LEVELS = Object.freeze([
  { level: 0, label: 'Free Trade', caps: { impT: 0, expT: 0, expS: 0.5, impS: 0.5 } },
  { level: 1, label: 'Mercantilism', caps: { impT: 0.5, expT: 0.2, expS: 0.5, impS: 0.2 } },
  { level: 2, label: 'Protectionism', caps: { impT: 0.5, expT: 0.5, expS: 0.5, impS: 0.5 } },
]);
/** The seven steps of a good's import or export level (Victoria 3 tariff / subvention levels): fraction of the law's cap 0.25 / 0.5 / 1. */
export const LEVEL_STEPS = Object.freeze([
  { level: -3, name: 'Maximum Subventions', icon: 'push-arrow', tone: 'pos', frac: 1 },
  { level: -2, name: 'High Subventions', icon: 'push-arrow', tone: 'pos', frac: 0.5 },
  { level: -1, name: 'Low Subventions', icon: 'push-arrow', tone: 'pos', frac: 0.25 },
  { level: 0, name: 'No Tariffs or Subventions', icon: 'cross', tone: 'neutral', frac: 0 },
  { level: 1, name: 'Low Tariffs', icon: 'tax', tone: 'warn', frac: 0.25 },
  { level: 2, name: 'High Tariffs', icon: 'tax', tone: 'warn', frac: 0.5 },
  { level: 3, name: 'Maximum Tariffs', icon: 'tax', tone: 'neg', frac: 1 },
]);
const STEP = Object.fromEntries(LEVEL_STEPS.map((s) => [s.level, s]));
const COOL = LEVEL_COOLDOWN_WEEKS, GRACE = LEVEL_GRACE_WEEKS, NEVER = -1e5;   // core/trade/consts.js; NEVER: below any real week (tariffs.js NEVER_CHANGED)
export const OVERRIDE_WEEKS = 26;
const ROUTES_SHOWN = 20;

const signed = (v) => (v > 0 ? `+${v}` : v < 0 ? `\u2212${-v}` : '0');

/**
 * rateOf(caps, dir, level) -> { rate, field } the share of the border value (imports) or export value a level costs (tariff) or pays (subvention) under
 * the law's caps. rate 0 for level 0 or a zero cap; field names the cap ('impT' ...).
 */
export function rateOf(caps, dir, level) {
  const field = (dir === 'import' ? 'imp' : 'exp') + (level > 0 ? 'T' : 'S');
  return { rate: level === 0 ? 0 : (caps?.[field] ?? 0) * STEP[level].frac, field, cap: caps?.[field] ?? 0 };
}

/**
 * lockOf(wk, week) -> { locked, until, undoUntil } for a level whose cooldown cycle began at week wk (core/trade/tariffs.js levelLock): free
 * for the first week after the change (undo), locked until 13 weeks after it.
 */
export function lockOf(wk, week) {
  const age = week - (wk ?? NEVER);
  if (!(wk > NEVER) || age >= COOL) return { locked: false, until: null, undoUntil: null };
  if (age <= GRACE) return { locked: false, until: wk + COOL, undoUntil: wk + GRACE };
  return { locked: true, until: wk + COOL, undoUntil: null };
}

/**
 * tariffModel(store, tables, me) -> null (levels not sent yet) or { law, lawName, caps, week, goods: [{ gid, name, i, imp, exp, impLock, expLock, impNet, expNet, traded, exception }] }
 * imp / exp are the levels (-3..+3), impLock / expLock lockOf(), impNet / expNet this week's tariff income (+) or subvention cost (-) on the good (A.dutyImp / dutyExp).
 */
export function tariffModel(store, tables, me) {
  const L = store.lists?.tariffs, A = store.snap?.arrays ?? {}, ids = store.static?.ids ?? {}, nid = ids.nations?.[me];
  if (!L || !ids.goods) return null;
  const nG = L.nG ?? ids.goods.length, svc = new Set(ids.services ?? []), week = store.week ?? 0;
  const law = Math.min(2, Math.max(0, A.tariffLaw?.[me] ?? 0));
  const exc = new Map((store.lists?.exceptions ?? []).filter((e) => e.nation === nid).map((e) => [e.good, e.kind]));
  const traded = new Set(crossBorder(store, me).map((c) => c.g));
  const goods = [];
  ids.goods.forEach((gid, i) => {
    if (svc.has(gid)) return;
    const k = me * nG + i;
    goods.push({ gid, i, name: goodName(tables, gid), imp: L.imp?.[k] ?? 1, exp: L.exp?.[k] ?? 1, impLock: lockOf(L.impWk?.[k], week), expLock: lockOf(L.expWk?.[k], week),
      impNet: A.dutyImp?.[k] ?? 0, expNet: A.dutyExp?.[k] ?? 0, traded: traded.has(i), exception: exc.get(gid) ?? null });
  });
  return { law, lawName: LEVELS[law]?.label ?? '', caps: L.caps?.[law] ?? LEVELS[law]?.caps, week, goods };
}

/**
 * levelControlHtml(m, row, dir) -> the seven-step control of one good and direction: three subvention steps (green), None, three tariff steps (amber / red).
 * The current step is pressed; a step titled with its name and its rate under the law in force; a cap of 0 greys the step with the law's reason; a level
 * in its cooldown greys all of them, with a lock and the weeks left (or "undo until week N" inside the first week).
 */
export function levelControlHtml(m, row, dir) {
  const cur = dir === 'import' ? row.imp : row.exp, lock = dir === 'import' ? row.impLock : row.expLock;
  const word = (lv) => `${dir} ${lv > 0 ? 'tariffs' : 'subventions'}`;
  const btns = LEVEL_STEPS.map((s) => {
    const { rate, cap } = rateOf(m.caps, dir, s.level), pressed = s.level === cur;
    let why = '', off = false;
    if (s.level !== 0 && !(cap > 0)) { off = true; why = `${m.lawName} allows no ${word(s.level)}`; }
    if (lock.locked && !pressed) { off = true; why = `Locked: can change again in ${Math.max(1, lock.until - m.week)} weeks (week ${lock.until})`; }
    const title = s.level === 0 ? s.name : `${s.name}: ${pct(rate)} (${m.lawName} cap ${pct(cap)})`;
    return `<button type="button" class="tl-st tn-${s.tone}${pressed ? ' on' : ''}" data-lvl="${s.level}" data-good="${esc(row.gid)}" data-dir="${dir}" aria-pressed="${pressed}"`
      + `${off && !pressed ? ' disabled' : ''} title="${esc(why && !pressed ? `${s.name}. ${why}` : title)}">${icon(s.icon, { size: 13, label: s.name })}${s.level ? `<i>${Math.abs(s.level)}</i>` : ''}</button>`;
  }).join('');
  const lk = lock.locked ? `<span class="tl-lk" title="Can change again in ${Math.max(1, lock.until - m.week)} weeks (week ${lock.until})">${icon('lock', { size: 13, label: 'locked' })}${Math.max(1, lock.until - m.week)}w</span>`
    : lock.undoUntil != null ? `<span class="tl-lk undo" title="Undo until week ${lock.undoUntil}: after that it is locked until week ${lock.until}">${icon('timer', { size: 13, label: 'undo' })}</span>` : '';
  const net = dir === 'import' ? row.impNet : row.expNet;
  const flow = Math.abs(net) > 5e-4 ? `<span class="tl-net tn-${net > 0 ? 'pos' : 'neg'}" title="${net > 0 ? 'Tariff income' : 'Subvention cost'} on this good this week">${net > 0 ? '+' : '\u2212'}${esc(money(Math.abs(net)))}</span>` : '';
  return `<div class="tl-ctl" role="group" aria-label="${dir} level of ${esc(row.name)}: ${esc(STEP[cur]?.name ?? '')}">${btns}${lk}${flow}</div>`;
}

/**
 * exceptionFlow(ctx, { good, kind }) -> true. Sends `tariffException` at once (kind null lifts the embargo).
 */
export function exceptionFlow(ctx, { good, kind }) {
  ctx.send({ kind: 'tariffException', args: { good, kind } });
  return true;
}

/** levelFlow(ctx, { good, dir, level }) -> true. Sends `setTariffLevel` at once (the core refuses a locked level; the toast says why). */
export function levelFlow(ctx, { good, dir, level }) {
  ctx.send({ kind: 'setTariffLevel', args: { good, dir, level } });
  return true;
}


import { crossBorder } from './crossborder.js';
import { knownOf } from '../kit/known.js';
import { ownStates } from '../kit/own.js';
import { LEVEL_COOLDOWN_WEEKS, LEVEL_GRACE_WEEKS } from '../../core/trade/consts.js';
export { crossBorder };  // lives in crossborder.js so market.js can use it without an import cycle

/** partnerOf(store, tables, x) -> { key, label, href } for a route's far end: its nation, or the overseas region. */
function partnerOf(store, tables, x) {
  const st = store.static, ids = st?.ids ?? {};
  if (x < 0) { const label = endName(st, tables, x); return { key: `r:${label}`, label, href: { open: 'overseas', args: { region: st?.regions?.[-1 - x] } } }; }
  const nid = ids.nations?.[st?.stateNation?.[x]];
  return { key: `n:${nid}`, label: nationName(tables, nid), href: { open: 'diplomacy', args: { nation: nid } } };
}

/**
 * byGoodModel(store, tables, me) -> [{ gid, name, cat, exports, imports, expV, impV, partners: [{ key, label, href, out, in, value }], explainTariff, exception }]
 * Exports and imports are border-crossing shipments a week (crossBorder); rows come biggest trade first.
 */
export function byGoodModel(store, tables, me) {
  const ids = store.static?.ids ?? {}, goods = ids.goods ?? [], svc = new Set(ids.services ?? []), nid = ids.nations?.[me];
  const exc = new Map((store.lists?.exceptions ?? []).filter((e) => e.nation === nid).map((e) => [e.good, e.kind]));
  const rows = goods.map((gid) => (svc.has(gid) ? null : { gid, name: goodName(tables, gid), cat: tables?.goods?.rows?.find((r) => r.id === gid)?.category ?? null,
    exports: 0, imports: 0, expV: 0, impV: 0, partners: new Map(), explainTariff: nid ? `tariff:${nid}:${gid}` : null, exception: exc.get(gid) ?? null }));
  const tm = tariffModel(store, tables, me), lv = new Map((tm?.goods ?? []).map((x) => [x.gid, x]));
  for (const r of rows) if (r) { const x = lv.get(r.gid); if (x) { r.imp = x.imp; r.exp = x.exp; r.tm = tm; r.trow = x; } }
  for (const c of crossBorder(store, me)) {
    const row = rows[c.g];
    if (!row) continue;
    const p = partnerOf(store, tables, c.other), x = row.partners.get(p.key) ?? { ...p, out: 0, in: 0, value: 0 };
    if (c.dir === 'out') { row.exports += c.qty; row.expV += c.value; x.out += c.qty; } else { row.imports += c.qty; row.impV += c.value; x.in += c.qty; }
    x.value += c.value; row.partners.set(p.key, x);
  }
  return rows.filter(Boolean).map((r) => ({ ...r, partners: [...r.partners.values()].sort((a, b) => b.value - a.value) }))
    .sort((a, b) => (b.expV + b.impV) - (a.expV + a.impV) || a.name.localeCompare(b.name));
}

const gName = (gid, name) => `<span class="tr-g">${icon(`g-${gid}`, { size: 26, label: name })}${goodLink(gid, name)}</span>`;
const kv = (l, h, t = '') => `<div class="pn-kv"${t ? ` title="${esc(t)}"` : ''}><span>${esc(l)}</span><b>${h}</b></div>`;
const flowQ = (v, arrow) => (ok(v) && v > 5e-4 ? `<span class="num"><b class="ar">${arrow}</b> ${esc(num(v))}</span>` : `<span class="mk-z" title="none">${DASH}</span>`);
const pLink = (p) => (p.href ? openLink(p.href.open, p.href.args, esc(p.label), { title: `open ${p.label}` }) : esc(p.label));

const IO_COLS = [{ key: 'g', label: 'Good', title: 'Click a row to open it' }, { key: 'e', label: 'Exports', num: true, title: 'Shipped across your border a week' }, { key: 'i', label: 'Imports', num: true, title: 'Shipped in across your border a week' }, { key: 'x', label: 'Level', num: true, title: 'Import and export level on the good (+ tariffs, \u2212 subventions), or the embargo' }];
const IO_CSS = 'minmax(0, 1fr) 58px 58px 76px';

/** goodsFilterHtml(rows, cat, search) -> V3's Filters strip above the goods list: category toggles and a search box. */
export function goodsFilterHtml(rows, cat = 'all', search = '') {
  const cats = [...new Set(rows.map((r) => r.cat).filter(Boolean))];
  const first = (c) => rows.find((r) => r.cat === c)?.gid;
  return `<div class="tr-flt"><span class="tr-sq"><button type="button" class="tr-sqt${cat === 'all' ? ' on' : ''}" data-tcat="all" title="every category">${icon('market', { size: 16, label: 'all' })}</button>`
    + cats.map((c) => `<button type="button" class="tr-sqt${c === cat ? ' on' : ''}" data-tcat="${esc(c)}" title="${esc(CAT_NAMES[c] ?? c)}">${icon(`g-${first(c)}`, { size: 20, label: c })}</button>`).join('')
    + `</span><label class="tr-srch">${icon('why', { size: 15, label: 'search' })}<input type="search" data-tsearch placeholder="Search goods" value="${esc(search)}"></label></div>`;
}

/**
 * byGoodHtml(rows, selected, { expanded, store, tables, sort, cat, search }) -> one row per good (icon + link and its main partners, exports,
 * imports, tariff); a row unfolds to its partners (V3's World Market tab of a good), the buildings that make it, and Tariff…, Routes, Orders.
 */
export const TR_SORT = Object.freeze({ g: (r) => r.name, i: (r) => r.imports, e: (r) => r.exports, x: (r) => (r.exception ? 9 : (r.imp ?? 1) * 10 + (r.exp ?? 1)) });
export function byGoodHtml(rows, selected = null, { expanded = new Set(), store = null, tables = null, sort = null, cat = 'all', search = '' } = {}) {
  const q = String(search ?? '').trim().toLowerCase();
  rows = sortRows(rows.filter((r) => (cat === 'all' || r.cat === cat) && (!q || r.name.toLowerCase().includes(q))), sort, TR_SORT);
  const bCat = buildingCatalogue(tables), mine = store ? ownSites(store, store.me ?? 0) : new Map();
  const bName = (t) => typeName(tables, t);
  const out = rows.map((r) => {
    const open = expanded.has(r.gid), traded = r.exports > 5e-4 || r.imports > 5e-4;
    const to = r.partners.find((p) => p.out > 5e-4), from = r.partners.find((p) => p.in > 5e-4);
    const sub = [to ? `<span title="biggest buyer">${ARROW.up} ${esc(to.label)}</span>` : '', from ? `<span title="biggest seller">${ARROW.down} ${esc(from.label)}</span>` : ''].filter(Boolean).join(' · ');
    let det = '';
    if (open) {
      const makers = (bCat.output.get(r.gid) ?? []).slice(0, 4).map((t) => `<button type="button" class="tr-bt${mine.get(t) ? '' : ' none'}" data-open="planner" data-args="${esc(JSON.stringify({ type: t, good: r.gid, role: 'output' }))}" title="${esc(`${bName(t)}: ${mine.get(t) ?? 0} of your sites. Open it to build more.`)}">${icon(buildingIcon(t), { size: 22, label: bName(t) })}${mine.get(t) ? `<b>${mine.get(t)}</b>` : ''}</button>`).join('');
      const partners = r.partners.length
        ? `<div class="tr-sub">${icon('flag', { size: 14 })}Markets</div><div class="tr-pt"><div class="tr-pth"><span>Partner</span><span title="your exports to it a week">Exports</span><span title="your imports from it a week">Imports</span></div>`
          + r.partners.slice(0, 6).map((p) => `<div class="tr-ptr"><span>${pLink(p)}</span>${flowQ(p.out, ARROW.up)}${flowQ(p.in, ARROW.down)}</div>`).join('') + '</div>'
        : `<div class="tr-dim">${icon('info')}No route carries ${esc(r.name)} across your border.</div>`;
      det = `${partners}${makers ? `<div class="pn-kv"><span>Made at home by</span><span class="tr-mk">${makers}</span></div>` : ''}`;
    }
    return `<div class="pn-row tr-row${r.gid === selected ? ' sel' : ''}${open ? ' open' : ''}${traded ? '' : ' tr-none'}" data-key="${esc(r.gid)}" data-good="${esc(r.gid)}"><div class="pn-r1">`
      + `<div class="pn-nm"><b class="pn-chev"></b><span class="pn-t">${gName(r.gid, r.name)}${sub ? `<small class="tr-ps">${sub}</small>` : ''}</span></div><div class="n">${flowQ(r.exports, ARROW.up)}</div><div class="n">${flowQ(r.imports, ARROW.down)}</div>`
      + `<div class="n">${r.exception ? `<span class="chip tn tn-info" data-explain="${esc(r.explainTariff ?? '')}" tabindex="0">${icon(EXC_ICON[r.exception] ?? 'shield', { size: 13 })}${esc(r.exception)}</span>` : r.tm ? `<span class="tl-sum${r.imp === 1 && r.exp === 1 ? ' mk-z' : ''}" data-explain="${esc(r.explainTariff ?? '')}" tabindex="0" title="Import: ${esc(STEP[r.imp]?.name ?? '')}. Export: ${esc(STEP[r.exp]?.name ?? '')}">${ARROW.down}${signed(r.imp)} ${ARROW.up}${signed(r.exp)}</span>` : DASH}</div></div>`
      + `<div class="pn-det">${det}${open && r.tm ? `<div class="tl-pair"><div><span class="tl-lb">${ARROW.down} Import</span>${levelControlHtml(r.tm, r.trow, 'import')}</div><div><span class="tl-lb">${ARROW.up} Export</span>${levelControlHtml(r.tm, r.trow, 'export')}</div></div>` : ''}`
      + `<div class="pn-acts"><button type="button" data-exc="${r.exception ? '' : 'embargo'}" data-good="${esc(r.gid)}" title="${r.exception ? 'Lift the embargo on' : 'Embargo'} ${esc(r.name)}: every route of it across your border ${r.exception ? 'may open again' : 'stops'}">${icon('barred-gate', { size: 13 })}${r.exception ? 'Lift embargo' : 'Embargo'}</button>`
      + `<button type="button" data-open="trade" data-args="${esc(JSON.stringify({ tab: 'routes', good: r.gid }))}" title="See routes carrying ${esc(r.name)}">${icon('trade', { size: 13 })}Routes</button>`
      + `<button type="button" data-open="trade" data-args="${esc(JSON.stringify({ tab: 'overrides', good: r.gid }))}" title="Trade orders for ${esc(r.name)}">${icon('shield', { size: 13 })}Orders</button></div></div></div>`;
  });
  const body = out.length ? out.join('') : `<p class="pn-empty">${icon('info')}No good matches the filter.</p>`;
  return `<div class="tr-list" style="--cols:${IO_CSS}">${headHtml(IO_COLS, sort, 'trade')}${body}</div>`;
}

/** endName(static, tables, x) -> state name, or the overseas region name for region ends (x < 0: region −1 − x). */
export function endName(st, tables, x) {
  if (x < 0) { const rid = st?.regions?.[-1 - x]; return tables?.overseas_regions?.rows?.find((r) => r.id === rid)?.name ?? rid ?? 'overseas'; }
  return stateName(tables, st?.ids?.states?.[x]);
}
const endId = (st, x) => (x < 0 ? st?.regions?.[-1 - x] : st?.ids?.states?.[x]);
/** endLink(static, tables, x) -> the end's name as a link: a state opens its panel, an overseas region the Overseas screen. */
export function endLink(st, tables, x, good = null) {
  const name = endName(st, tables, x), id = endId(st, x);
  if (id == null) return esc(name);
  return x < 0 ? openLink('overseas', { region: id }, `${icon('overseas', { size: 13 })}${esc(name)}`, { title: `open ${name}` }) : stateLink(id, name, { good });
}

/** routeReasonMap(records) -> Map 'good|from|to' -> the latest trade record of that route (C2 s.6). */
export function routeReasonMap(records) {
  const m = new Map();
  for (const r of records ?? []) {
    if (r.kind !== 'trade' || !r.where) continue;
    const k = `${r.target?.id}|${r.where.from}|${r.where.to}`;
    const p = m.get(k);
    if (!p || r.week > p.week || (r.week === p.week && (r.i ?? 0) > (p.i ?? 0))) m.set(k, r);
  }
  return m;
}

/**
 * ownRoute(store, me) -> (arrow, routeRow) => true when the route touches the player (night 3: the list showed the
 * continent's 20 largest, mostly other nations' trade): an end in one of my states, or my traders run it.
 */
export function ownRoute(store, me) {
  const sn = store?.static?.stateNation ?? [];
  const byKey = new Map((store?.snap?.trade?.routes ?? []).map((r) => [String(r.key), r]));
  return (a) => (a.src >= 0 && sn[a.src] === me) || (a.dst >= 0 && sn[a.dst] === me) || byKey.get(String(a.key))?.nation === me;
}

/**
 * marginLine(route, good, from, to) -> the traders' reason in the bible's words (s.7: "Cloth goes Jorosum → Tirholm:
 * £0.40 more after freight and tariff"): the buyer's price less the landed cost, a unit. '' when the margin is unknown. Night 3.
 */
export function marginLine(r, good, from, to) {
  if (!ok(r?.margin)) return '';
  const m = r.margin, t = m > 0.005 ? 'pos' : m < -0.005 ? 'neg' : 'neutral';
  const what = m > 0.005 ? `${money(m)} more after freight and tariff` : m < -0.005 ? `${money(-m)} short after freight and tariff (winding down)` : 'no margin left after freight and tariff';
  // the row already names the good and both ends: the visible text is the margin alone, the full sentence its title
  return `<small class="tr-mg tn-${t}" title="${esc(`${good} goes ${from} → ${to}: ${what}`)}"><b class="ar">${m > 0.005 ? '▲' : m < -0.005 ? '▼' : '·'}</b>${esc(what)}</small>`;   // colour never alone (bible s.0.1)
}

const RT_COLS = [{ key: 'g', label: 'Good', title: 'Click a row to open it' }, { key: 'f', label: 'Shipped', num: true, title: 'Shipped a week (smoothed); unfold for what the traders ask for' }, { key: 'v', label: 'Value', num: true, title: 'Shipped a week × landed cost' }];
const RT_CSS = 'minmax(0, 1fr) 60px 64px';

/** routesHtml(store, tables, flows, reasonMap, opts) -> the 20 largest routes by flow × landed (worker Flows overlay order), one row each. */
export function routesHtml(store, tables, flows, reasonMap = new Map(), { good = null, only = null, me = null, sort = null, opened = new Set() } = {}) {
  if (!flows) return `<p class="pn-empty">${icon('timer')}loading…</p>`;
  if (flows.error) return `<p class="pn-empty">${notYet()} <small>${esc(flows.error)}</small></p>`;
  const st = store.static, byKey = new Map((store.snap?.trade?.routes ?? []).map((r) => [String(r.key), r]));
  const sent = (a) => a.shipped ?? a.flow, sentV = (a) => (a.flow > 0 ? a.value * (sent(a) / a.flow) : 0);
  const rtGet = { g: (a) => goodName(tables, a.good), w: (a) => endName(store.static, tables, a.src), f: sent, l: (a) => byKey.get(String(a.key))?.landed, v: sentV, n: (a) => byKey.get(String(a.key))?.nation };
  const live = (flows.arrows ?? []).filter((a) => (!good || a.good === good) && (!only || only(a))).sort((a, b) => sentV(b) - sentV(a));
  const arrows = sortRows(live, sort, rtGet).slice(0, ROUTES_SHOWN);
  if (!arrows.length && only) return `<p class="pn-empty">${icon('info')}None of the live routes${good ? ' for this good' : ''} touches your states or your traders. Show all to see the continent's.</p>`;
  if (!arrows.length) return `<p class="pn-empty">${icon('info')}${good ? `No live route carries ${esc(goodName(tables, good))} this week` : 'No live routes this week'}</p>`;
  const namer = reasonNamer(tables), nameCtx = { name: (type, idv) => (type === 'good' ? goodName(tables, idv) : type === 'trader' || type === 'nation' ? nationName(tables, idv) : namer(type === 'state' ? 'place' : type, idv)) };
  const rows = arrows.map((a) => {
    const r = byKey.get(String(a.key)) ?? {};
    const rec = reasonMap.get(`${a.good}|${endId(st, a.src)}|${endId(st, a.dst)}`);
    const rt = rec ? reasonText(rec, nameCtx) : null;
    const modes = (r.modes ?? []).map((md) => icon(md === 'road' ? 'road' : md === 'sea' || md === 'coast' ? 'ship' : md, { label: md })).join('') || (a.sea ? icon('ship') : '');
    const nm = goodName(tables, a.good), open = opened.has(`rt:${a.key}`);
    const landed = value(r.landed, 'money', { explain: a.dst >= 0 ? priceId(endId(st, a.dst), a.good) : null })
      + (r.freight > 0 ? `<small class="tr-fr" title="of which freight a unit, in the buyer's money">${esc(money(r.freight))} freight</small>` : '')   // bible s.7: freight per unit
      + (r.tariffUnit > 0.0005 ? `<small class="tr-fr tn tn-warn" title="of which tariff a unit, paid to the buyer's treasury">${icon('tax', { size: 11 })}${esc(money(r.tariffUnit))} tariff</small>` : '');
    const traders = r.nation != null ? (r.nation === me ? `<span title="${esc(nationName(tables, st.ids.nations[r.nation]))}">${icon('flag')}you</span>`
      : openLink('diplomacy', { nation: st.ids.nations[r.nation] }, `${icon('flag')}${esc(nationName(tables, st.ids.nations[r.nation]))}`)) : '';
    const last = (rt ? `<span class="tn tn-${rt.tone}">${icon(rt.icon)}${esc(rt.text)}</span>` : ok(r.margin) ? '' : `<span class="tr-dim" title="Routes laid at the start, or unchanged for a long while, have no recorded move">${icon('info')}steady: no change recorded</span>`)
      + marginLine(r, nm, endName(st, tables, a.src), endName(st, tables, a.dst));
    return `<div class="pn-row tr-rt${open ? ' open' : ''}" data-key="${esc(String(a.key))}" data-fold="rt:${esc(String(a.key))}"><div class="pn-r1">`
      + `<div class="pn-nm"><b class="pn-chev"></b>${icon(`g-${a.good}`, { size: 26, label: nm })}<span class="pn-t">${goodLink(a.good, nm)}<small class="tr-w">${endLink(st, tables, a.src, a.good)}<b>▶</b>${endLink(st, tables, a.dst, a.good)}</small></span></div>`
      + `<div class="n">${value(sent(a), 'qty', { icon: null, explain: `route:${a.key}` })}</div><div class="n">${value(sentV(a), 'money', { icon: null })}</div></div>`
      + `<div class="pn-det"><div class="pn-kvs">${kv('Asked', esc(num(a.flow)), 'What the traders ask freight for a week; goods that cannot be carried wait at the source')}${kv('Landed cost', landed, 'Cost a unit once it arrives: price at the source, freight and tariff')}${kv('By', modes || `<span>${icon('info')}—</span>`)}${traders ? kv('Traders', traders) : ''}</div>`
      + `${last ? `<div class="tr-last">${last}</div>` : ''}</div></div>`;
  });
  return `<div class="tr-list" style="--cols:${RT_CSS}">${headHtml(RT_COLS, sort, 'trade-routes')}${rows.join('')}</div>`;
}

/** tariffHtml(store, tables, me, shut, filter) -> the Tariffs tab: the import and export level of every good (set one by one), then the embargoes in force. */
export function tariffHtml(store, tables, me, shut = new Set(), { search = '' } = {}) {
  const nid = store.static?.ids?.nations?.[me], m = tariffModel(store, tables, me);
  const exc = (store.lists?.exceptions ?? []).filter((e) => e.nation === nid);
  if (!m) return `<p class="pn-empty">${icon('timer')}reading the tariffs…</p>`;
  const q = String(search ?? '').trim().toLowerCase();
  const rows = m.goods.filter((r) => !q || r.name.toLowerCase().includes(q))
    .sort((a, b) => (Math.abs(b.impNet) + Math.abs(b.expNet)) - (Math.abs(a.impNet) + Math.abs(a.expNet)) || (b.traded - a.traded) || a.name.localeCompare(b.name));
  const lawLine = `<div class="tl-law"><b>${esc(m.lawName)}</b>: import tariff up to ${esc(pct(m.caps.impT))}, export tariff ${esc(pct(m.caps.expT))}, export subvention ${esc(pct(m.caps.expS))}, import subvention ${esc(pct(m.caps.impS))}.`
    + ` ${openLink('laws', { tab: 'laws', lg: 1 }, `${icon('scales')}Open Laws`)}</div>`;
  const head = `<div class="tl-head"><span>Good</span><span>${ARROW.down} Import</span><span>${ARROW.up} Export</span></div>`;
  const list = rows.map((r) => `<div class="pn-row tl-row" data-key="${esc(r.gid)}" data-good="${esc(r.gid)}"><div class="tl-nm${r.traded ? '' : ' tl-idle'}">${gName(r.gid, r.name)}</div>`
    + `<div class="tl-pair"><div>${levelControlHtml(m, r, 'import')}</div><div>${levelControlHtml(m, r, 'export')}</div></div></div>`).join('');
  const levels = `${lawLine}<label class="tr-srch tl-srch">${icon('why', { size: 15, label: 'search' })}<input type="search" data-lsearch placeholder="Search goods" value="${esc(search)}"></label>`
    + `<div class="tl-list">${head}${list || `<p class="pn-empty">${icon('info')}No good matches.</p>`}</div>`;
  const emb = exc.length ? exc.map((e) => `<div class="pn-row tr-ex" data-key="${esc(e.good)}"><div class="pn-r1" style="--cols:minmax(0,1fr) auto 30px"><div class="pn-nm">${gName(e.good, goodName(tables, e.good))}</div>`
    + `<div class="n"><span class="chip tn tn-info">${icon(EXC_ICON[e.kind] ?? 'shield', { size: 13 })}${esc(e.kind)}</span></div>`
    + `<div class="n"><button type="button" class="rbtn" data-exc="" data-good="${esc(e.good)}" title="Lift the embargo">${icon('cross', { size: 13, label: 'lift' })}</button></div></div></div>`).join('')
    : `<p class="pn-empty">${icon('check')}No embargoes in force.</p>`;
  return sectHtml('tl', 'tax', 'Tariffs and subventions by good', levels, { shut: shut.has('tl'), tip: 'Each good has an import level and an export level, set on its own. A level takes a share of the Trade Policy law\'s cap (Low 25%, High 50%, Maximum 100%). Tariffs are paid by the traders to the treasury of the nation that charges them; subventions are paid by that treasury to the traders. A change locks for 13 weeks, except an undo inside the first week.' })
    + sectHtml('te', 'barred-gate', 'Embargoes in force', emb + `<div class="pn-note">${icon('info')}Open a good in Goods and press Embargo to stop its trade across your border.</div>`, { shut: shut.has('te'), extra: `<span class="pn-cnt">${num(exc.length)}</span>` });
}

/** tariffPlateHtml(store, tables, me) -> the Tariffs head plate: tariff income as the big figure, then the law, the subvention cost and the cooldowns. */
export function tariffPlateHtml(store, tables, me) {
  const A = store.snap?.arrays ?? {}, m = tariffModel(store, tables, me);
  const locked = m ? m.goods.reduce((c, r) => c + (r.impLock.locked ? 1 : 0) + (r.expLock.locked ? 1 : 0), 0) : 0;
  return plateHtml({ icon: 'tax', big: ok(A.tariffWeek?.[me]) ? `<span class="tn-pos">+${esc(money(A.tariffWeek[me]))}</span><i>/wk</i>` : DASH, label: 'tariff income', tip: 'Tariffs your treasury collected this week, imports and exports' }, [
    tileHtml('scales', m ? esc(m.lawName) : DASH, 'Trade Policy', m ? `${m.lawName}: import tariff up to ${pct(m.caps.impT)}, export tariff ${pct(m.caps.expT)}, export subvention ${pct(m.caps.expS)}, import subvention ${pct(m.caps.impS)}` : 'Reading the current law'),
    tileHtml('push-arrow', ok(A.subsidyWeek?.[me]) ? `<span class="tn-neg">\u2212${esc(money(A.subsidyWeek[me]))}</span>` : DASH, 'subventions /wk', 'Subventions your treasury paid this week, imports and exports'),
    tileHtml('lock', esc(num(locked)), 'locked', 'Levels still locked after a change (13 weeks)'),
  ]);
}

const OV_ICON = { embargo: 'barred-gate', export_ban: 'crossed-export', guarantee: 'padlocked-crate', close_leg: 'cross' };

// night 3: legs read as ids ("jorard-ulsund", "leg kelquinsund-elelard") in the order form and the overrides list
export const legName = (tables, id) => String(id ?? '').split('-').map((s) => stateName(tables, s)).join(' – ');

const OR_COLS = [{ key: 'k', label: 'Order', title: 'Click a row to open it' }, { key: '$', label: 'Cost /wk', num: true, title: 'Paid to traders last week (guarantees only)' }, { key: 'l', label: 'Left', num: true, title: 'Weeks until the order ends' }];
const OR_CSS = 'minmax(0, 1fr) 62px 62px';

/** overridesListHtml(store, tables, me, cost, sort, opened) -> own overrides in force: a row each (weeks left; cancel by list index in the unfolded row). */
export function overridesListHtml(store, tables, me, cost = null, sort = null, opened = new Set()) {
  const ids = store.static?.ids ?? {}, nid = ids.nations?.[me], week = store.week ?? 0;
  const list = store.lists?.overrides ?? [];
  const rows = [];
  list.forEach((o, i) => {
    if (o.nation !== nid) return;
    const left = (o.until ?? week) - week;
    const what = o.kind === 'embargo' ? `${nationName(tables, o.target)}${o.good ? `: ${goodName(tables, o.good)}` : ': all goods'}`
      : o.kind === 'close_leg' ? `road ${legName(tables, o.leg)}` : `${o.good ? goodName(tables, o.good) : 'all goods'}${o.state ? ` in ${stateName(tables, o.state)}` : ''}`;
    const whatHtml = o.kind === 'embargo' || o.kind === 'close_leg' ? esc(what)
      : `${o.good ? goodLink(o.good, goodName(tables, o.good), { icon: true }) : 'all goods'}${o.state ? ` in ${stateLink(o.state, stateName(tables, o.state))}` : ''}`;
    const cst = o.kind === 'guarantee' ? (cost ? (cost.get(o.good ?? '*') ?? 0) : null) : null;
    const open = opened.has(`ov:${i}`);
    rows.push({ sv: { k: o.kind, $: cst, l: left }, html: `<div class="pn-row tr-ov-r${open ? ' open' : ''}" data-key="${i}" data-fold="ov:${i}"><div class="pn-r1">`
      + `<div class="pn-nm"><b class="pn-chev"></b>${icon(OV_ICON[o.kind] ?? 'shield', { size: 22 })}<span class="pn-t"><b>${esc(o.kind.replace('_', ' '))}</b><small>${esc(what)}</small></span></div>`
      + `<div class="n">${o.kind === 'guarantee' ? (cost ? `<span class="num" title="paid to traders last week to land it below cost">${esc(money(cst))}</span>` : '…') : `<span class="mk-z" title="${o.kind === 'export_ban' ? 'no payment: the cost is the export sales lost, on the good card' : 'no payment: the cost is the trade lost'}">none</span>`}</div>`
      + `<div class="n">${left <= 2 ? chip('warn', `${num(left)} wk`, { icon: 'timer' }) : `<span class="num">${esc(num(left))} wk</span>`}</div></div>`
      + `<div class="pn-det"><div class="pn-kv"><span>On</span><b>${whatHtml}</b></div><div class="pn-acts"><button type="button" data-cancel="${i}" title="Cancel this order">${icon('cross', { size: 13 })}Cancel order</button></div></div></div>` });
  });
  const sorted = sortRows(rows, sort, { k: (r) => r.sv.k, $: (r) => r.sv.$, l: (r) => r.sv.l });
  return `<div class="tr-list" style="--cols:${OR_CSS}">${headHtml(OR_COLS, sort, 'trade-orders')}${sorted.map((r) => r.html).join('') || `<p class="pn-empty">${icon('info')}No trade orders in force</p>`}</div>`;
}

/** overrideFormHtml(store, tables, me) -> the new-order form (drawn once per tab visit: weekly updates never wipe it). */
export function overrideFormHtml(store, tables, me, { good = null, state = null, kind = null } = {}) {
  const st = store.static, ids = st?.ids ?? {}, nid = ids.nations?.[me];
  const svc = new Set(ids.services ?? []);
  const goods = (ids.goods ?? []).filter((g) => !svc.has(g));
  const mine = ownStates(store, me);
  const opt = (v, t, sel = false) => `<option value="${esc(v)}"${sel ? ' selected' : ''}>${esc(t)}</option>`;
  const legs = (st?.legs ?? []).filter((l) => mine.includes(l.from) || mine.includes(l.to));
  const lab = (ic, t, inner, tip = '') => `<label${tip ? ` title="${esc(tip)}"` : ''}><span>${icon(ic, { size: 14 })}${esc(t)}</span>${inner}</label>`;
  return `<div class="pn-form" title="The order is placed at once. A guarantee needs a state and a good; an embargo needs a nation; closing a leg needs a leg. Orders last up to ${OVERRIDE_WEEKS} weeks; placing it again renews it.">`
    + lab('shield', 'Order', `<select data-f="kind">${opt('export_ban', 'Ban export', kind === 'export_ban' || !kind)}${opt('guarantee', 'Guarantee supply', kind === 'guarantee')}${opt('embargo', 'Embargo a nation', kind === 'embargo')}${opt('close_leg', 'Close a leg', kind === 'close_leg')}</select>`)
    + lab('market', 'Good', `<select data-f="good">${opt('', '— choose a good —', !good)}${opt('*', 'All goods')}${goods.map((g) => opt(g, goodName(tables, g), g === good)).join('')}</select>`)
    + lab('state', 'State', `<select data-f="state">${opt('', 'whole nation', !state)}${mine.map((s) => opt(ids.states[s], stateName(tables, ids.states[s]), ids.states[s] === state)).join('')}</select>`)
    + lab('flag', 'Nation', `<select data-f="target">${(ids.nations ?? []).filter((x) => x !== nid).map((x) => opt(x, nationName(tables, x))).join('')}</select>`)
    + lab('road', 'Leg', `<select data-f="leg">${legs.map((l) => ({ l, n: legName(tables, l.id) })).sort((a, b) => a.n.localeCompare(b.n)).map(({ l, n }) => opt(l.id, n)).join('') || opt('', 'none of yours')}</select>`)
    + lab('timer', 'Weeks', `<input type="number" data-f="weeks" min="1" max="${OVERRIDE_WEEKS}" step="1" value="${OVERRIDE_WEEKS}">`)
    + `<div class="pn-acts"><button type="button" data-act="override">${icon('check')}Place order</button></div></div>`;
}

export const overridesHtml = (store, tables, me) => overridesListHtml(store, tables, me) + overrideFormHtml(store, tables, me);

/** overrideArgs(form) -> override command args from the form values, or { error } (mirrors the handler's needs). */
export function overrideArgs(f) {
  const weeks = Math.round(Number(f.weeks));
  if (!(weeks >= 1 && weeks <= OVERRIDE_WEEKS)) return { error: `weeks must be 1 to ${OVERRIDE_WEEKS}` };
  switch (f.kind) {
    case 'export_ban': return f.good ? { kind: 'export_ban', good: f.good === '*' ? null : f.good, state: f.state || null, weeks } : { error: 'choose a good, or ALL goods' };
    case 'guarantee': return f.state && f.good && f.good !== '*' ? { kind: 'guarantee', state: f.state, good: f.good, weeks } : { error: 'a guarantee needs a state and one good' };
    case 'embargo': return f.target ? { kind: 'embargo', target: f.target, good: f.good && f.good !== '*' ? f.good : null, weeks } : { error: 'an embargo needs a nation' };
    case 'close_leg': return f.leg ? { kind: 'close_leg', leg: f.leg, weeks } : { error: 'pick a leg' };
    default: return { error: 'unknown override' };
  }
}

/**
 * savingsHtml(list, tables, known, opened) -> bible Screens s.7 "Best savings": the 5 road legs in your territory where a railway would
 * save most freight a year (worker detail `savings`), each with its main goods and a Build railway button in its unfolded row.
 */
export function savingsHtml(list, tables, known = null, opened = new Set()) {
  if (!list) return `<p class="pn-empty">${icon('timer')}Working out savings…</p>`;
  if (list.error) return `<p class="pn-empty">${icon('warning')}${esc(list.error)}</p>`;
  const need = (tables?.buildings?.rows?.find((r) => r.id === 'railway')?.unlockTechs ?? []).filter((x) => known && !known(x));
  const lock = need.length ? `<p class="pn-note tn-warn">${icon('lock')}Build railways after researching ${need.map((x) => `<button type="button" class="lk" data-open="techtree" data-args='${esc(JSON.stringify({ tech: x }))}'>${icon('book', { size: 13 })}${esc(tables.techs?.rows?.find((r) => r.id === x)?.name ?? x)}</button>`).join(' and ')}.</p>` : '';
  if (!list.length) return `${lock}<p class="pn-empty">${icon('check')}No busy road legs left without track inside your borders.</p>`;
  return `${lock}<div class="tr-list" style="--cols:minmax(0, 1fr) 70px">${list.map((x, i) => `<div class="pn-row tr-sv${opened.has(`sv:${i}`) ? ' open' : ''}" data-key="sv${i}" data-fold="sv:${i}"><div class="pn-r1">`
    + `<div class="pn-nm"><b class="pn-chev"></b>${icon('rail', { size: 22 })}<span class="pn-t"><b>${esc(stateName(tables, x.from))} – ${esc(stateName(tables, x.to))}</b></span></div><div class="n"><span class="num" title="a year">${esc(money(x.perYear))}/yr</span></div></div>`
    + `<div class="pn-det"><div class="pn-kv"><span>Between</span><b>${stateLink(x.from, stateName(tables, x.from))} – ${stateLink(x.to, stateName(tables, x.to))}</b></div><div class="pn-kv"><span>Main goods</span><b>${x.goods.map((g) => esc(goodName(tables, g))).join(', ')}</b></div>${kv('Routes', esc(num(x.routes, 0)))}`
    + `<div class="pn-acts"><button type="button" data-open="planner" data-args='${esc(JSON.stringify({ type: 'railway', state: x.from, plan: true }))}'>${icon('crane', { size: 13 })}Build railway</button></div></div></div>`).join('')}</div>`;
}

/** agreementsHtml(ag, tables, { shut, opened }) -> your treaties, pacts and unions; tariff wars with rounds, relations and a truce button; the tariff-war risk per partner. */
export function agreementsHtml(ag, tables, { shut = new Set(), opened = new Set() } = {}) {
  if (!ag) return `<p class="pn-empty">${icon('timer')}Loading agreements…</p>`;
  if (ag.error) return `<p class="pn-empty">${icon('warning')}${esc(ag.error)}</p>`;
  const nat = (x) => `<button type="button" class="lk" data-open="diplomacy" data-args='${esc(JSON.stringify({ nation: x }))}'>${icon('flag', { size: 13 })}${esc(nationName(tables, x))}</button>`;
  const rel = (v) => `<span class="num ${v < -10 ? 'tn-neg' : v >= 30 ? 'tn-pos' : ''}">${v < -10 ? `${ARROW.down} ` : v >= 30 ? `${ARROW.up} ` : ''}${v > 0 ? '+' : ''}${esc(num(v, 0))}</span>`;
  const row = (key, ic, name, n, det, cls = '') => `<div class="pn-row tr-ag${cls}${opened.has(key) ? ' open' : ''}" data-key="${esc(key)}" data-fold="${esc(key)}"><div class="pn-r1" style="--cols:minmax(0,1fr) 70px"><div class="pn-nm"><b class="pn-chev"></b>${icon(ic, { size: 22 })}<span class="pn-t">${name}</span></div><div class="n">${n}</div></div><div class="pn-det">${det}</div></div>`;
  const list = ag.list.length ? ag.list.map((a, i) => row(`ag:${i}`, a.kind ? 'diplomacy' : 'shield', nat(a.nation), a.kind ? esc(a.kind) : '<span class="mk-z">pact</span>',
    `${a.kind ? kv('Tariffs cut', esc(pct(a.cut))) : ''}${a.ally ? kv('Alliance', esc(a.ally)) : ''}${kv('Relations', rel(a.rel))}`)).join('')
    : `<p class="pn-empty">${icon('info')}No treaties, trade agreements or unions. Offer one on the Diplomacy screen.</p>`;
  const wars = ag.wars.length ? ag.wars.map((x, i) => row(`aw:${i}`, 'barred-gate', nat(x.with), `<span class="tn tn-neg">${icon('warning', { size: 12 })}${esc(num(x.rounds, 0))} rd</span>`,
    `${x.good ? kv('Over', esc(goodName(tables, x.good))) : ''}${kv('Rounds', esc(num(x.rounds, 0)))}${kv('Relations', rel(x.rel))}`
    + `<div class="pn-acts"><button type="button" data-truce="${esc(x.with)}"${x.rel < -40 ? ' disabled title="relations below −40: they will refuse"' : ' title="offer a truce"'}>${icon('diplomacy', { size: 13 })}Offer truce</button></div>`)).join('')
    : `<p class="pn-empty">${icon('check')}No tariff wars.</p>`;
  const risk = ag.risk.length ? ag.risk.map((r, i) => row(`ar:${i}`, 'warning', nat(r.nation), `<span class="tn tn-warn">${icon('warning', { size: 12 })}${esc(pct(r.share))}</span>`,
    `${kv('Sells you', `${esc(pct(r.share))} of its exports`)}${r.good ? kv('Mostly', esc(goodName(tables, r.good))) : ''}`)).join('')
    : `<p class="pn-empty">${icon('check')}No partner sells more than ${esc(pct(ag.warShare ?? 0.1))} of its exports to you.</p>`;
  return sectHtml('ag', 'diplomacy', 'Agreements', list, { shut: shut.has('ag'), extra: `<span class="pn-cnt">${num(ag.list.length)}</span>` })
    + sectHtml('aw', 'barred-gate', 'Tariff wars', wars, { shut: shut.has('aw'), extra: `<span class="pn-cnt">${num(ag.wars.length)}</span>` })
    + sectHtml('ar', 'warning', 'Retaliation risk', risk, { shut: shut.has('ar'), extra: `<span class="pn-cnt">${num(ag.risk.length)}</span>`, tip: 'Partners that sell you a large share of their exports: raising tariffs or protecting their goods would likely start a tariff war' });
}

/** agreementsPlateHtml(ag) -> the Agreements head plate. */
export function agreementsPlateHtml(ag) {
  const has = ag && !ag.error;
  return plateHtml({ icon: 'diplomacy', big: has ? esc(num(ag.list.length)) : DASH, label: 'treaties and agreements', tip: 'Treaties, trade agreements and unions in force' }, [
    tileHtml('barred-gate', has ? esc(num(ag.wars.length)) : DASH, 'tariff wars', 'Tariff wars you are in', has && ag.wars.length ? 'neg' : ''),
    tileHtml('warning', has ? esc(num(ag.risk.length)) : DASH, 'at risk', 'Partners that could retaliate if you raise tariffs', has && ag.risk.length ? 'warn' : ''),
  ]);
}

// ---------------------------------------------------------------- Charts section: V3's six composition cards

/**
 * overviewModel(store, tables, me) -> { exports, imports, surplus, deficit, expPartners, impPartners } (items: { label, value, qty?, icon, href }, £ a week).
 * Exports, imports and partners all come from the same border-crossing shipments (crossBorder), so the partners add up to the goods.
 * Supply surplus / deficit = sell orders − buy orders in your states (and the reverse), each state at its own price, as Market's Balance.
 */
export function overviewModel(store, tables, me) {
  const ids = store.static?.ids ?? {}, A = store.snap?.arrays ?? {}, goods = ids.goods ?? [], nG = goods.length, svc = new Set(ids.services ?? []);
  const mine = ownStates(store, me);
  const href = (gid) => ({ open: 'market', args: { good: gid } });
  const out = { exports: [], imports: [], surplus: [], deficit: [], expPartners: [], impPartners: [] };
  for (const r of byGoodModel(store, tables, me)) {
    if (r.expV > 0) out.exports.push({ label: r.name, value: r.expV, qty: r.exports, icon: `g-${r.gid}`, href: href(r.gid) });
    if (r.impV > 0) out.imports.push({ label: r.name, value: r.impV, qty: r.imports, icon: `g-${r.gid}`, href: href(r.gid) });
  }
  for (let g = 0; g < nG; g++) {
    if (svc.has(goods[g])) continue;
    // sell orders minus buy orders, each state at its own price: the Market screen's Balance (made - used is ~0 when short)
    let q = 0, v = 0;
    for (const s of mine) { const j = s * nG + g, d = (A.supply?.[j] || 0) - (A.demand?.[j] || 0); q += d; v += d * (A.price?.[j] || 0); }
    if (Math.sign(v) !== Math.sign(q)) continue;   // states that cancel in units but not in value: neither card
    const it = { label: goodName(tables, goods[g]), value: Math.abs(v), qty: Math.abs(q), icon: `g-${goods[g]}`, href: href(goods[g]) };
    if (it.value > 0) (q > 0 ? out.surplus : out.deficit).push(it);
  }
  const by = { out: new Map(), in: new Map() };
  for (const c of crossBorder(store, me)) {
    const p = partnerOf(store, tables, c.other), m = by[c.dir], x = m.get(p.key) ?? { label: p.label, value: 0, href: p.href };
    x.value += c.value; m.set(p.key, x);
  }
  out.expPartners = [...by.out.values()]; out.impPartners = [...by.in.values()];
  return out;
}
const sumItems = (items) => items.reduce((a, i) => a + i.value, 0);
const CARD_TOP = 4, CARD_W = 86, CARD_H = 86, REST = '#7b8087';

/** chartCard(title, icon, items, tip) -> one V3 chart card: a small treemap and the top four (icon, amount a week, £), the rest summed. */
export function chartCard(title, ic, items, tip = '') {
  const list = items.filter((i) => ok(i.value) && i.value > 0).sort((a, b) => b.value - a.value), total = sumItems(list);
  const head = `<div class="tr-cdh"${tip ? ` title="${esc(tip)}"` : ''}>${icon(ic, { size: 14 })}<span>${esc(title)}</span><small>${esc(money(total))}</small></div>`;
  if (!list.length) return `<div class="tr-cd">${head}<div class="tr-cdn">${icon('info', { size: 13 })}none this week</div></div>`;
  const top = list.slice(0, CARD_TOP).map((i, n) => ({ ...i, color: TM_COLORS[n % TM_COLORS.length] })), rest = list.slice(CARD_TOP), restV = sumItems(rest);
  const drawn = restV > 0 ? [...top, { label: `+${rest.length} more`, value: restV, color: REST }] : top;
  const rects = treemapLayout(drawn, CARD_W, CARD_H).map((r) => `<rect x="${r.x.toFixed(1)}" y="${r.y.toFixed(1)}" width="${Math.max(0, r.w - 1).toFixed(1)}" height="${Math.max(0, r.h - 1).toFixed(1)}" fill="${esc(r.color)}"><title>${esc(r.label)}: ${esc(money(r.value))} (${esc(pct(r.value / total))})</title></rect>`).join('');
  const name = (i) => (i.href ? `<a class="lk" role="link" tabindex="0" data-open="${esc(i.href.open)}" data-args="${esc(JSON.stringify(i.href.args ?? {}))}">${i.icon ? icon(i.icon, { size: 16, label: i.label }) : esc(i.label)}</a>` : (i.icon ? icon(i.icon, { size: 16, label: i.label }) : esc(i.label)));
  const li = (i) => `<li title="${esc(`${i.label}: ${money(i.value)} a week (${pct(i.value / total)})`)}"><i class="tr-sw" style="background:${esc(i.color)}"></i><span class="tr-cl${i.icon ? '' : ' nm'}">${name(i)}</span>`
    + `${ok(i.qty) ? `<span class="tr-cq">${esc(num(i.qty))}</span>` : ''}<b>${esc(money(i.value))}</b></li>`;
  const qty = list.some((i) => ok(i.qty));
  const more = rest.length ? `<li class="tr-more" title="${esc(`${rest.length} more: ${money(restV)} a week (${pct(restV / total)})`)}"><i class="tr-sw" style="background:${REST}"></i><span class="tr-cl nm">+${rest.length}</span>${qty ? '<span class="tr-cq"></span>' : ''}<b>${esc(money(restV))}</b></li>` : '';
  return `<div class="tr-cd">${head}<div class="tr-cdb"><svg class="tr-tm" width="${CARD_W}" height="${CARD_H}" viewBox="0 0 ${CARD_W} ${CARD_H}" role="img" aria-label="${esc(title)}">${rects}</svg><ul class="${qty ? 'q' : 'nq'}">${top.map(li).join('')}${more}</ul></div></div>`;
}

/** overviewHtml(model) -> the Charts section: V3's six cards two by two (exports | imports, surplus | deficit, export | import partners). */
export function overviewHtml(m) {
  return `<div class="tr-ch">${chartCard('Exports', 'ship', m.exports, 'Shipped across your border a week, at your own prices')}${chartCard('Imports', 'crate', m.imports, 'Shipped in across your border a week, at your own prices')}`
    + `${chartCard('Supply Surplus', 'pallet', m.surplus, 'Sell orders over buy orders in your states, a week, each state at its own price: the Market Balance')}${chartCard('Supply Deficit', 'basket', m.deficit, 'Buy orders over sell orders in your states, a week, each state at its own price: the Market Balance')}`
    + `${chartCard('Export Partners', 'flag', m.expPartners, 'Who buys your exports: the nation or overseas region at the far end of each route')}${chartCard('Import Partners', 'flag', m.impPartners, 'Who sells you your imports')}</div>`;
}

/** tradePlateHtml(store, me, m) -> the Trade head plate: trade balance as the big figure, then exports, imports, partners and tariff revenue. */
export function tradePlateHtml(store, me, m) {
  const ex = sumItems(m.exports), im = sumItems(m.imports), net = ex - im;
  const dir = Math.abs(net) < 0.005 ? 0 : net > 0 ? 1 : -1;
  const partners = new Set([...m.expPartners, ...m.impPartners].map((p) => p.label)).size;
  const tw = store.snap?.arrays?.tariffWeek?.[me];
  return plateHtml({ icon: 'trade', big: `${dir > 0 ? ARROW.up : dir < 0 ? ARROW.down : ARROW.flat} ${esc(money(Math.abs(net)))}<i>/wk</i>`, label: 'trade balance', cls: dir > 0 ? 'pos' : dir < 0 ? 'neg' : '',
    tip: 'Exports minus imports a week: goods shipped across your border, at your own prices' }, [
    tileHtml('ship', esc(money(ex)), 'exports', 'Goods shipped out across your border a week, at the price in the state they leave'),
    tileHtml('crate', esc(money(im)), 'imports', 'Goods shipped in across your border a week, at the price in the state they reach'),
    tileHtml('flag', esc(num(partners)), 'partners', 'Nations and overseas regions you trade with'),
    tileHtml('tax', ok(tw) ? esc(money(tw)) : DASH, 'tariffs /wk', 'Tariff revenue this week'),
  ]);
}

// ---------------------------------------------------------------- browser part

const CSS = () => `
section.trs { display: block; }
.tr-ov { margin-bottom: 8px; border: 1px solid #6f603866; border-radius: 4px; background: #0003; min-width: 0; }
.tr-ovh { display: flex; gap: 6px; align-items: center; padding: 3px 8px; font: 700 13.5px var(--title); font-variant: small-caps; color: var(--gold-hi); background: linear-gradient(90deg, #4a3a18, #2a2310); border-bottom: 1px solid var(--gold-lo); } .tr-ovh small { margin-left: auto; font: 12px var(--serif); color: var(--dim); }
.tr-g { display: inline-flex; gap: 6px; align-items: center; min-width: 0; } .tr-g .ic { flex: none; } .tr-g a.lk { font-size: 14px; font-weight: 600; text-shadow: 0 1px 2px #000; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: block; }
.tr-w { display: inline-flex; gap: 4px; align-items: center; flex-wrap: wrap; white-space: normal !important; } .tr-w b { color: var(--gold); font-size: 9px; }
.tr-list .pn-row { --gc: #6f6038; }
.tr-mk { display: inline-flex; gap: 3px; flex-wrap: wrap; justify-content: flex-end; } .tr-bt { position: relative; width: 30px; height: 30px; padding: 0; justify-content: center; border-radius: 50%; border: 1px solid #6f6038; background: radial-gradient(circle at 50% 35%, #3b4a52, #1a242a); box-shadow: none; }
.tr-bt.none { opacity: .5; } .tr-bt:hover:not([disabled]) { border-color: var(--gold-hi); opacity: 1; } .tr-bt b { position: absolute; right: -4px; bottom: -3px; font: 600 10px var(--serif); padding: 0 3px; border-radius: 7px; color: #1c1407; background: #e0bf6a; }
.tr-rts { display: grid; gap: 2px; margin: 4px 0; }
.tr-fr, .tr-mg { display: block; font-size: 11px; color: var(--dim); font-weight: 400; white-space: normal; text-align: right; } .tr-mg { text-align: left; }
.tr-mg.tn-pos { color: var(--pos); } .tr-mg.tn-neg { color: var(--neg); }
.tr-last { display: grid; gap: 2px; font-size: 12.5px; line-height: 1.25; }
.tr-dim { color: var(--dim); display: flex; gap: 5px; align-items: center; font-size: 12.5px; }
.tl-law { font-size: 13px; line-height: 1.3; margin: 2px 0 6px; } .tl-law a, .tl-law button { white-space: nowrap; }
.tl-srch { margin: 2px 0 6px; } .tl-head { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; padding: 0 2px 2px; font-size: 12px; color: var(--dim); }
.tl-head span:first-child { display: none; }
.tl-row { padding: 4px 2px; cursor: default; } .tl-nm { display: flex; align-items: center; margin-bottom: 2px; } .tl-nm.tl-idle { opacity: .75; }
.tl-pair { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; align-items: start; } .tl-lb { font-size: 12px; color: var(--dim); display: block; margin-bottom: 1px; }
.tl-ctl { display: flex; flex-wrap: wrap; gap: 1px; align-items: center; }
.tl-st { padding: 2px 3px; min-width: 22px; height: 24px; display: inline-flex; align-items: center; justify-content: center; gap: 1px; opacity: .55; }
.tl-st i { font-size: 10px; font-style: normal; } .tl-st.on { opacity: 1; border-color: var(--gold-hi); box-shadow: inset 0 0 0 1px var(--gold); font-weight: 700; }
.tl-st.tn-pos { color: var(--pos); } .tl-st.tn-warn { color: var(--warn, #d9a441); } .tl-st.tn-neg { color: var(--neg); } .tl-st:disabled { opacity: .25; }
.tl-lk { font-size: 11px; color: var(--dim); display: inline-flex; align-items: center; gap: 1px; margin-left: 3px; } .tl-net { font-size: 12px; margin-left: 4px; }
.tl-sum { font-size: 12.5px; white-space: nowrap; }
.tr-levels { display: grid; gap: 6px; margin: 4px 0 8px; } .tr-levels button { justify-content: center; padding: 7px; font-size: 14.5px; } .tr-levels button.on { border-color: var(--gold-hi); box-shadow: inset 0 0 0 1px var(--gold); font-weight: 600; }
.rbtn.on { border-color: var(--gold-hi); background: radial-gradient(circle at 50% 35%, #f3d98c, #c39a3e 50%, #6a4b16); color: #2a1a05; opacity: 1; }
.tr-seg { display: flex; gap: 4px; margin: 2px 0 6px; align-items: center; } .tr-seg button.on { border-color: var(--gold); box-shadow: inset 0 0 0 1px var(--gold); font-weight: 600; }
.tr-ctx { gap: 8px; flex-wrap: wrap; font-style: normal; }
button.sm { padding: 2px 7px; font-size: 12px; }
.tr-ag .pn-t a.lk, .tr-ag .pn-t .lk { font-size: 14px; }
.tr-sub { font: 700 13px var(--title); font-variant: small-caps; color: var(--gold-hi); margin: 8px 0 3px; display: flex; gap: 6px; align-items: center; }
.tr-formslot:empty { display: none; }
.tr-ch { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.tr-cd { min-width: 0; border: 1px solid #6f603866; border-radius: 4px; background: #0003; }
.tr-cdh { display: flex; gap: 5px; align-items: center; padding: 2px 6px; font: 700 12.5px var(--title); font-variant: small-caps; color: var(--gold-hi); background: linear-gradient(90deg, #4a3a18, #2a2310); border-bottom: 1px solid var(--gold-lo); white-space: nowrap; }
.tr-cdh small { margin-left: auto; font: 11.5px var(--serif); color: var(--dim); }
.tr-cdb { display: flex; gap: 5px; padding: 5px; align-items: flex-start; } .tr-tm { flex: none; background: #0005; }
.tr-cdb ul { list-style: none; margin: 0; padding: 0; flex: 1; min-width: 0; display: grid; gap: 1px; }
.tr-cdb li { display: grid; grid-template-columns: 7px minmax(0, 1fr) auto auto; } .tr-cdb ul.nq li { grid-template-columns: 7px minmax(0, 1fr) auto; } .tr-cdb li { gap: 3px; align-items: center; font-size: 11.5px; line-height: 18px; }
.tr-cdb li b { font-weight: 600; min-width: 34px; text-align: right; } .tr-cq { color: var(--dim); text-align: right; }
.tr-sw { width: 7px; height: 12px; border-radius: 1px; } .tr-cl { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: flex; }
.tr-cl.nm a.lk, .tr-cl.nm { font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: block; }
.tr-more { color: var(--dim); } .tr-cdn { padding: 8px; color: var(--dim); font-size: 12px; display: flex; gap: 5px; align-items: center; }
.tr-flt { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; padding: 2px 2px 6px; }
.tr-sq { display: flex; gap: 3px; flex-wrap: wrap; } .tr-sqt { width: 28px; height: 28px; padding: 0; justify-content: center; } .tr-sqt.on { border-color: var(--gold-hi); box-shadow: inset 0 0 0 1px var(--gold); }
.tr-srch { display: flex; align-items: center; gap: 5px; flex: 1; min-width: 120px; } .tr-srch .ic { color: var(--gold); flex: none; }
.tr-srch input { flex: 1; min-width: 0; font: 13.5px var(--serif); color: var(--ink); background: #0c1317; border: 1px solid #4c4126; border-radius: 2px; padding: 3px 7px; box-shadow: inset 0 2px 4px #000a; }
.tr-ps { display: block; font-size: 11px; color: var(--dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding-left: 32px; }
.tr-row.tr-none .tr-g { opacity: .6; }
.tr-pt { display: grid; gap: 1px; margin: 2px 0 6px; } .tr-pth, .tr-ptr { display: grid; grid-template-columns: minmax(0, 1fr) 64px 64px; gap: 4px; align-items: center; font-size: 12.5px; }
.tr-pth { color: var(--dim); font-size: 11px; border-bottom: 1px solid #6f603866; } .tr-pth span + span, .tr-ptr > span + span { text-align: right; } .tr-ptr > span:first-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tr-ex .pn-r1 { cursor: default; }
`;
function injectCss(key, css) {
  if (typeof document === 'undefined' || document.getElementById(key)) return;
  const st = document.createElement('style'); st.id = key; st.textContent = css; document.head.append(st);
}

let el = null, ctxR = null, tab = 'trade', good = null, tlSearch = '', flows = null, flowsWeek = -1,
  reasonMap = new Map(), reasonWeek = -99, busy = false, note = '', ovCost = null, ovWeek = -1, agData = null, agWeek = -1, svData = null, svWeek = -1;
const expanded = new Set();   // goods unfolded in Imports & exports
const unfolded = new Set();   // other unfolded rows, 'kind:key'
const shutBy = { trade: new Set(['ov', 'io', 'routes', 'orders']), tariff: new Set(), agreements: new Set() };   // folded sections per tab
let goodCat = 'all', goodSearch = '';   // Goods filters (V3 Filters strip)
let allRoutes = false;   // Routes: false = only routes touching me (default), true = the continent's largest
let desk = null, deskWeek = -1;   // the worker's tradeDesk quotes and the week they were priced
const done = new Map();   // 'imp:gid' -> { what, week, pay, qk }: the last lever pulled on a desk row (shown on the row with what it pays now)
let prefill = {}, rtSort = { key: null, dir: -1 }, ovSort = { key: null, dir: -1 }, trSort = { key: null, dir: -1 }, lastOrder = null, offOrder = null;

const sectOpen = (k) => !shutBy[tab].has(k);

async function fetchFor(force = false) {
  if (!el || busy) return;
  const store = ctxR.store, ids = store.static.ids, w = store.week;
  const jobs = [];
  if (tab === 'trade') {
    const fj = (force || flowsWeek !== w) ? ctxR.detail('overlay', 'flows', {}).then((f) => { flows = f; flowsWeek = w; }).catch((e) => { flows = { error: e.message }; flowsWeek = w; }) : Promise.resolve();
    jobs.push(fj);
    // night 3: the latest 200 trade records reach back only a week or two, so the big long-running routes all read
    // "no record". Ask per shown good (the target filter keeps each good's own 200 records), then merge.
    if (sectOpen('routes') && (force || w - reasonWeek >= 4)) {
      jobs.push(fj.then(() => {
        const st = ctxR.store.static, arr = flows?.arrows ?? [];
        const shown = allRoutes ? arr.slice(0, ROUTES_SHOWN) : arr.filter(ownRoute(ctxR.store, ctxR.me)).slice(0, ROUTES_SHOWN);
        // one query per shown route (where + good filter, newest record only): trade writes ~4,000 reasons a week
        return Promise.all(shown.map((a) => ctxR.detail('reasons', null, { kinds: ['trade'], target: { type: 'good', id: a.good },
          where: { from: endId(st, a.src), to: endId(st, a.dst) }, limit: 1 }).catch(() => [])));
      }).then((rs) => { reasonMap = routeReasonMap(rs.flat()); reasonWeek = w; }).catch(() => { reasonWeek = w; }));
    }
    if ((sectOpen('moves') || sectOpen('need') || sectOpen('spare') || sectOpen('block')) && (force || deskWeek !== w)) {
      const goods = wantedGoods(marketModel(store, ctxR.tables, ctxR.me));
      jobs.push(ctxR.detail('tradeDesk', null, { goods }).then((d) => { desk = d; deskWeek = w; }).catch((e) => { desk = []; deskWeek = w; note = `Route quotes failed: ${e.message}`; }));
    }
    if ((sectOpen('routes') || sectOpen('block')) && (force || w - svWeek >= 4)) {
      jobs.push(ctxR.detail('savings', null, {}).then((s) => { svData = s; svWeek = w; }).catch((e) => { svData = { error: e.message }; svWeek = w; }));
    }
    if (sectOpen('orders') && (force || ovWeek !== w)) {   // guarantee payments last week, by good (bible s.7 "cost a week each")
      jobs.push(ctxR.detail('reasons', null, { kinds: ['finance'], acts: ['guarantee'], actor: { id: ctxR.meId }, from: w - 1, limit: 200 }).then((r) => {
        const m = new Map(); let all = 0;
        for (const x of r) { const g = x.target?.id; m.set(g, (m.get(g) ?? 0) + (x.amount ?? 0)); all += x.amount ?? 0; }
        m.set('*', all); ovCost = m; ovWeek = w;
      }).catch(() => { ovWeek = w; }));
    }
  }
  if (tab === 'agreements' && (force || w - agWeek >= 4)) {
    jobs.push(ctxR.detail('agreements', null, {}).then((a) => { agData = a; agWeek = w; }).catch((e) => { agData = { error: e.message }; agWeek = w; }));
  }
  if (!jobs.length) return;
  busy = true;
  try { await Promise.all(jobs); } finally { busy = false; }
  drawBody();
}

const noteHtml = () => (note ? `<p class="pn-note">${icon('check')}${esc(note)}</p>` : '');

function tradeBody(store, tables, me) {
  const shut = shutBy.trade;
  const ctxLine = good ? `<div class="pn-note tr-ctx">${icon(`g-${good}`, { size: 22 })}<span>Routes carrying <b>${esc(goodName(tables, good))}</b></span><button type="button" class="sm" data-allgoods>${icon('cross', { size: 12 })}Show every good</button></div>` : '';
  const seg = `<div class="tr-seg" role="group" aria-label="Which routes" title="The ${ROUTES_SHOWN} largest live routes by flow × landed cost${allRoutes ? ' on the continent' : ' that touch your states or your traders'}. The last line of a route is the traders' latest recorded move."><button type="button" class="sm${allRoutes ? '' : ' on'}" data-rscope="mine">${icon('flag', { size: 12 })}Yours</button><button type="button" class="sm${allRoutes ? ' on' : ''}" data-rscope="all">${icon('trade', { size: 12 })}All</button></div>`;
  const routes = ctxLine + seg + routesHtml(store, tables, flows, reasonMap, { good, only: allRoutes ? null : ownRoute(store, me), me, sort: rtSort, opened: unfolded });
  const rows = byGoodModel(store, tables, me);
  const dm = deskModel(marketModel(store, tables, me), desk), tm = tariffModel(store, tables, me), nid = store.static?.ids?.nations?.[me];
  const dctx = { tables, opened: unfolded, done, loading: !desk, trows: new Map((tm?.goods ?? []).map((x) => [x.gid, x])), caps: tm?.caps, rateOf, steps: STEP, nid,
    overrides: (store.lists?.overrides ?? []).map((o, i) => ({ o, i })).filter((x) => x.o.nation === nid) };
  const savings = `<div class="tr-sub" title="Road legs inside your borders where a railway would save most freight a year, at today's flows and prices">${icon('rail', { size: 15 })}Where a railway would save most</div>${savingsHtml(svData, tables, knownOf(store, me), unfolded)}`;
  const moves = bestMoves(dm, dctx);
  return sectHtml('moves', 'check', 'Best moves this week', movesHtml(moves, dctx), { shut: shut.has('moves'), extra: `<span class="pn-cnt">${num(moves.length)}</span>`,
    tip: 'Your tariffs, embargoes and orders that stand between a short or surplus good and a route that would pay, most profit a week first. One click each; the effect applies next week' })
    + sectHtml('need', 'basket', 'Short goods', deskListHtml(dm.short, 'imp', dctx), { shut: shut.has('need'), extra: `<span class="pn-cnt">${num(dm.short.length)}</span>`,
    tip: 'Goods your states lack, worth most first. Unfold one for every partner that could sell it: the cost of the route a unit, whether it pays, what stops it, and the lever on it' })
    + sectHtml('spare', 'pallet', 'Surplus goods', deskListHtml(dm.spare, 'exp', dctx), { shut: shut.has('spare'), extra: `<span class="pn-cnt">${num(dm.spare.length)}</span>`,
      tip: 'Goods your states offer beyond their use. Unfold one for every buyer: the cost of the route a unit, whether it pays, what stops it, and the lever on it' })
    + sectHtml('block', 'barred-gate', 'Blocked trade', blockedHtml(dm, dctx) + savings, { shut: shut.has('block'), extra: `<span class="pn-cnt">${num(dm.blocked.length)}</span>`,
      tip: 'Routes for your short and surplus goods where the buyer pays more than the source asks, stopped by freight, a tariff or an order: widest gain first' })
    + sectHtml('ov', 'trade', 'Charts', overviewHtml(overviewModel(store, tables, me)), { shut: shut.has('ov'), tip: 'Where your trade goes, a week: exports, imports, supply surplus and deficit, partners' })
    + sectHtml('io', 'market', 'Goods', goodsFilterHtml(rows, goodCat, goodSearch) + `<div class="tr-golist">${byGoodHtml(rows, good, { expanded, store, tables, sort: trSort, cat: goodCat, search: goodSearch })}</div>`, { shut: shut.has('io'), tip: 'Exports and imports by good; unfold a good for its partner markets and the Tariff… button' })
    + sectHtml('routes', 'ship', 'Trade routes', routes, { shut: shut.has('routes') })
    + sectHtml('orders', 'shield', 'Trade orders', `<div class="tr-ovlist">${overridesListHtml(store, tables, me, ovCost, ovSort, unfolded)}</div><div class="tr-sub">${icon('check', { size: 15 })}New trade order</div><div class="tr-formslot"></div>`, { shut: shut.has('orders') });
}

function drawHead() {
  if (!el || !ctxR.store.snap) return;
  const { store, tables, me } = ctxR;
  const box = el.querySelector('.tr-head');
  if (tab === 'trade') box.innerHTML = tradePlateHtml(store, me, overviewModel(store, tables, me));
  else if (tab === 'tariff') box.innerHTML = tariffPlateHtml(store, tables, me);
  else box.innerHTML = agreementsPlateHtml(agData);
}

function drawBody() {
  if (!el || !ctxR.store.snap) return;
  const { store, tables, me } = ctxR;
  drawHead();
  const body = el.querySelector('.tr-body');
  const keep = body.querySelector('.tr-formslot > *');   // the order form keeps what was typed through the weekly redraw
  const keepY = el.closest('#screen')?.scrollTop;
  switch (tab) {
    case 'trade': body.innerHTML = noteHtml() + tradeBody(store, tables, me); break;
    case 'tariff': body.innerHTML = noteHtml() + tariffHtml(store, tables, me, shutBy.tariff, { search: tlSearch }); break;
    case 'agreements': body.innerHTML = noteHtml() + agreementsHtml(agData, tables, { shut: shutBy.agreements, opened: unfolded }); break;
    default: break;
  }
  if (tab === 'trade') {
    const slot = body.querySelector('.tr-formslot');
    if (slot) { if (keep) slot.append(keep); else slot.innerHTML = overrideFormHtml(store, tables, me, prefill); }
  }
  if (keepY != null) { const sc = el.closest('#screen'); if (sc) sc.scrollTop = keepY; }
}

function drawTab() {
  el.querySelector('.tr-tabs').innerHTML = tabsHtml(tab);
  el.querySelector('.tr-body').innerHTML = '';   // a new visit draws a fresh order form
  drawBody();
}

function setTab(t, sect = null) {
  tab = t; note = '';
  if (sect) shutBy[tab].delete(sect);
  ctxR.bus?.emit('open', { screen: 'trade', tab });
  drawTab(); fetchFor(true);
}

function onClick(e) {
  const dk = e.target.closest('[data-dk]'), pulled = e.target.closest('button');
  if (dk && pulled && !pulled.disabled) done.set(dk.dataset.dk, { what: pulled.textContent.trim(), week: ctxR.store.week ?? 0, pay: dk.dataset.pay === '' ? null : Number(dk.dataset.pay), qk: dk.dataset.qk });
  const tov = e.target.closest('[data-tov]');
  if (tov) {
    const args = JSON.parse(tov.dataset.tov);
    lastOrder = ctxR.send({ kind: 'override', args });
    note = `Submitted: ${orderLabel({ kind: 'override', args }, ctxR.tables)} for ${args.weeks} weeks. It takes effect when the next week runs.`;
    drawBody(); return;
  }
  if (e.target.closest('[data-allgoods]')) { good = null; drawBody(); return; }
  const tc = e.target.closest('[data-tcat]');
  if (tc) { goodCat = tc.dataset.tcat; drawBody(); return; }
  const rs = e.target.closest('[data-rscope]');
  if (rs) { allRoutes = rs.dataset.rscope === 'all'; drawBody(); fetchFor(true); return; }
  const tr = e.target.closest('[data-truce]');
  if (tr && !tr.disabled) { lastOrder = ctxR.send({ kind: 'truce', args: { with: tr.dataset.truce } }); note = `Truce offered to ${nationName(ctxR.tables, tr.dataset.truce)}.`; agWeek = -99; drawBody(); fetchFor(true); return; }
  if (e.target.closest('[data-open]')) return;   // the shell opens linked panels (Back works)
  const sb = e.target.closest('[data-sect]');
  if (sb) {
    const k = sb.dataset.sect, set = shutBy[tab];
    if (set.has(k)) set.delete(k); else set.add(k);
    sb.closest('.pn-sect')?.classList.toggle('shut', set.has(k)); sb.setAttribute('aria-expanded', String(!set.has(k)));
    const ch = sb.querySelector('.chev'); if (ch) ch.textContent = set.has(k) ? '›' : '⌄';
    if (!set.has(k)) fetchFor(true);
    return;
  }
  const so = e.target.closest('[data-sort-scope="trade"]');
  if (so) { trSort = nextSort(trSort, so.dataset.sort, !['g', 'x'].includes(so.dataset.sort)); drawBody(); return; }
  const sr = e.target.closest('[data-sort-scope="trade-routes"]');
  if (sr) { rtSort = nextSort(rtSort, sr.dataset.sort, !['g', 'w', 'n'].includes(sr.dataset.sort)); drawBody(); return; }
  const sv = e.target.closest('[data-sort-scope="trade-orders"]');
  if (sv) { ovSort = nextSort(ovSort, sv.dataset.sort, !['k', 'w'].includes(sv.dataset.sort)); drawBody(); return; }
  const t = e.target.closest('[data-mtab]');
  if (t) {
    const mt = MK_TABS.find((x) => x.id === t.dataset.mtab);
    if (!mt?.trade) { ctxR.open('market', { view: mt?.id ?? 'goods' }); return; }
    setTab(mt.trade); return;
  }
  const lvb = e.target.closest('[data-lvl]');
  if (lvb) {
    if (lvb.disabled || lvb.getAttribute('aria-pressed') === 'true') return;
    const g = lvb.dataset.good, dir = lvb.dataset.dir, l = Number(lvb.dataset.lvl);
    lastOrder = ctxR.send({ kind: 'setTariffLevel', args: { good: g, dir, level: l } });
    note = `Submitted: ${dir === 'import' ? 'imports' : 'exports'} of ${goodName(ctxR.tables, g)} to ${STEP[l]?.name ?? l}. It applies when the next week runs.`;
    drawBody();
    return;
  }
  const x = e.target.closest('[data-exc]');
  if (x && !x.disabled) {
    const g = x.dataset.good, kind = x.dataset.exc || null;
    exceptionFlow(ctxR, { good: g, kind });
    note = kind ? `Submitted: embargo on ${goodName(ctxR.tables, g)}. It applies from next week.` : `Submitted: lift the embargo on ${goodName(ctxR.tables, g)}.`; good = g; drawBody();
    return;
  }
  const c = e.target.closest('[data-cancel]');
  if (c) { lastOrder = ctxR.send({ kind: 'override', args: { cancel: Number(c.dataset.cancel) } }); note = 'Cancellation submitted: the override ends when the next week runs.'; drawBody(); return; }
  const a = e.target.closest('[data-act="override"]');
  if (a) {
    const f = {};
    for (const inp of el.querySelectorAll('[data-f]')) f[inp.dataset.f] = inp.value;
    const args = overrideArgs(f);
    if (args.error) { note = `Not sent: ${args.error}.`; drawBody(); return; }
    lastOrder = ctxR.send({ kind: 'override', args });
    note = `Submitted: ${orderLabel({ kind: 'override', args }, ctxR.tables)} for ${args.weeks} weeks. It takes effect when the next week runs.`;
    drawBody();
    return;
  }
  const qf = !e.target.closest('button, a, input, select') && e.target.closest('.td-q1')?.closest('[data-qf]');
  if (qf) { const k = qf.dataset.qf; if (unfolded.has(k)) unfolded.delete(k); else unfolded.add(k); drawBody(); return; }   // a desk route line: its account and levers
  // a click anywhere on a row unfolds it
  if (e.target.closest('button, a, input, select, [data-explain], .pn-det, label')) return;
  const rw = e.target.closest('.pn-row[data-key]');
  if (!rw) return;
  if (rw.classList.contains('td-row')) {   // desk rows draw their quotes only while open
    const f = rw.dataset.fold;
    if (unfolded.has(f)) unfolded.delete(f); else unfolded.add(f);
    drawBody(); return;
  }
  if (rw.classList.contains('tr-row')) {   // Imports & exports: its live routes are drawn only while open, so redraw
    const g = rw.dataset.key;
    if (expanded.has(g)) expanded.delete(g); else expanded.add(g);
    drawBody(); return;
  }
  const f = rw.dataset.fold;
  if (f) { if (unfolded.has(f)) unfolded.delete(f); else unfolded.add(f); rw.classList.toggle('open', unfolded.has(f)); }
}

/** Search goods: redraw only the list, so the box keeps its focus while typing. */
function onInput(e) {
  const li = e.target.closest?.('[data-lsearch]');
  if (li && ctxR?.store?.snap) {
    tlSearch = li.value;
    const body = el.querySelector('.tl-list');
    if (body) { const tmp = document.createElement('div'); tmp.innerHTML = tariffHtml(ctxR.store, ctxR.tables, ctxR.me, shutBy.tariff, { search: tlSearch }); const nl = tmp.querySelector('.tl-list'); if (nl) body.innerHTML = nl.innerHTML; }
    return;
  }
  const inp = e.target.closest?.('[data-tsearch]');
  if (!inp || !ctxR?.store?.snap) return;
  goodSearch = inp.value;
  const box = el.querySelector('.tr-golist');
  if (box) box.innerHTML = byGoodHtml(byGoodModel(ctxR.store, ctxR.tables, ctxR.me), good, { expanded, store: ctxR.store, tables: ctxR.tables, sort: trSort, cat: goodCat, search: goodSearch });
}

export function captureVisit() { return { tab, good, sort: trSort, expanded: [...expanded], unfolded: [...unfolded], shut: Object.fromEntries(Object.entries(shutBy).map(([k, s]) => [k, [...s]])) }; }
export function restoreVisit(v) {
  if (!v) return;
  tab = v.tab ?? tab; good = v.good ?? null; trSort = v.sort ?? trSort;
  expanded.clear(); for (const g of v.expanded ?? []) expanded.add(g);
  unfolded.clear(); for (const g of v.unfolded ?? []) unfolded.add(g);
  for (const [k, arr] of Object.entries(v.shut ?? {})) if (shutBy[k]) { shutBy[k].clear(); for (const x of arr) shutBy[k].add(x); }
  if (el && ctxR?.store?.snap) { drawTab(); fetchFor(true); }
}

let argKey = '';
/** applyArgs(args) -> the tab, section and good a link asks for (the Market's buttons, the good card, other screens). */
function applyArgs(a = {}) {
  const legacy = LEGACY_TABS[a.tab];
  tab = legacy ? legacy.tab : TABS.some((x) => x.id === a.tab) ? a.tab : (a.good ? 'trade' : tab);
  const sect = legacy?.sect ?? (a.good && !a.tab ? 'io' : null);
  if (sect) shutBy.trade.delete(sect);
  good = a.good ?? null;
  if (good && sect === 'io') expanded.add(good);
  prefill = { good, state: a.state ?? null, kind: a.kind ?? null };
  argKey = JSON.stringify(a);
  return sect;
}

export function mount(target, ctx) {
  ensurePanelCss(); injectCss('css-trade', CSS() + DESK_CSS);
  el = target; ctxR = ctx; note = ''; flows = null; deskWeek = -1; flowsWeek = -1; reasonWeek = -99; ovWeek = -1; svWeek = -1;
  const sect = applyArgs(ctx.args ?? {});
  el.innerHTML = `<section class="trs" data-screen="trade"><div class="tr-tabs"></div><div class="tr-head"></div><div class="tr-body"></div></section>`;
  el.addEventListener('click', onClick); el.addEventListener('input', onInput);
  offOrder = ctx.bus?.on?.('order', (o) => {   // the note follows the order: submitted -> accepted / rejected
    if (!el || o.id !== lastOrder || o.status === 'submitted') return;
    note = o.text; if (o.status === 'accepted') deskWeek = -1; drawBody();
  });
  if (ctx.store.snap) { drawTab(); fetchFor(true); }
  if (good && sect) requestAnimationFrame?.(() => el?.querySelector(`.pn-row[data-key="${CSS_ESC(good)}"]`)?.scrollIntoView?.({ block: 'center' }));
}
const CSS_ESC = (s) => String(s).replace(/["\\]/g, '\\$&');

export function update(snap, ctx) {
  if (!el) return;
  ctxR = { ...ctxR, ...ctx };
  if (ctx?.args && JSON.stringify(ctx.args) !== argKey) { applyArgs(ctx.args); drawTab(); fetchFor(true); return; }   // a link opened this panel again on another tab
  if (!el.querySelector('.tr-body').innerHTML) drawTab(); else drawBody();
  fetchFor(false);
}

export function unmount() {
  el?.removeEventListener('click', onClick); el?.removeEventListener('input', onInput);
  offOrder?.(); offOrder = null;
  el = null;
}
