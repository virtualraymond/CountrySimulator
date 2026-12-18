// Trade (P9 U6; specs/P9-screens.md s.8 T6), the second half of the Market panel (V3 nation-panel pattern, 440 px side panel).
// Tabs (shared strip with Market): Goods, Trade, Food, Tariffs, Agreements; Goods and Food open the Market, the rest are drawn here.
//   Trade      head plate (net exports, exports, imports, routes, tariff revenue), then foldable sections: Overview (treemaps of exports,
//              imports, partners, surplus, deficit), Imports & exports (by good), Routes (20 largest by flow x landed cost, from the worker's
//              Flows overlay, plus Railway savings), Trade orders (your overrides and the new-order form).
//   Tariffs    the national tariff level, exceptions in force.
//   Agreements treaties, tariff wars (truce button), retaliation risk.
// Commands: `setTariff {level}`, `tariffException {good, kind}` (a preview first, every time: s.5.3), `override {...}` / `{cancel}`.
// Each route row's text comes from its latest `trade` reason record (C2 s.6), never made up here.
//
// args: { tab?: 'trade' | 'tariff' | 'agreements' | a legacy id (overview, goods, routes, overrides, savings: opens that section), good?, state?, kind? }
// Pure parts (Node-testable): TABS, EXC, exceptionFlow, byGoodModel, byGoodHtml, routesHtml, routeReasonMap, overridesHtml, tariffHtml,
//   levelOf, overviewModel, overviewHtml, agreementsHtml, savingsHtml, tradePlateHtml.
//
// Rows: icon + name + at most three number columns; a click anywhere on a row unfolds the rest (and its buttons); every good, state,
// region and nation name opens that panel (shell [data-open]; Back works).

import { orderLabel } from '../orders.js';
import { confirmOrder } from '../kit/confirm-order.js';
import { sortRows, nextSort } from '../kit/sort.js';
import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { value, notYet, chip } from '../kit/chips.js';
import { pct, num, ok, money, ARROW, DASH } from '../kit/fmt.js';
import { treemap } from '../kit/treemap.js';
import { reasonText, reasonNamer } from '../kit/reasons.js';
import { priceId, goodName, stateName, nationName, goodLink, stateLink, openLink } from '../kit/pricetip.js';
import { MK_TABS, tabsHtml, buildingCatalogue, ownSites, plateHtml, tileHtml, sectHtml, headHtml, ensurePanelCss } from './market.js';
import { buildingIcon } from './goodcard.js';
import { knownFn } from './building.js';

export const id = 'trade';

/** The Trade screen's own tabs (the strip also shows Goods and Food, which open the Market). */
export const TABS = Object.freeze([
  { id: 'trade', label: 'Trade', icon: 'trade' },
  { id: 'tariff', label: 'Tariffs', icon: 'tax' },
  { id: 'agreements', label: 'Agreements', icon: 'diplomacy' },
]);
/** Older tab ids other screens still open: the tab and the section they land on. */
export const LEGACY_TABS = Object.freeze({ overview: { tab: 'trade', sect: 'ov' }, goods: { tab: 'trade', sect: 'io' }, routes: { tab: 'trade', sect: 'routes' },
  savings: { tab: 'trade', sect: 'routes' }, overrides: { tab: 'trade', sect: 'orders' } });

/** Exception kinds (core/trade/tariffs.js EXCEPTION) with their icons (s.6 icons: shield, push-arrow, barred-gate). */
export const EXC = Object.freeze([
  { kind: 'protect', label: 'Protect (tariff +25 points)', icon: 'shield' },
  { kind: 'subsidise', label: 'Subsidise exports (10%)', icon: 'push-arrow' },
  { kind: 'embargo', label: 'Embargo', icon: 'barred-gate' },
]);
const EXC_ICON = Object.fromEntries(EXC.map((e) => [e.kind, e.icon]));
const EXC_LABEL = Object.fromEntries(EXC.map((e) => [e.kind, e.label]));   // night 3: the dialog said "embargo on grain"

/** Tariff law steps (core/trade/tariffs.js TARIFF_LEVELS / TARIFF_LAW_IDS order). */
export const LEVELS = Object.freeze([
  { level: 0, rate: 0, label: 'Free Trade' }, { level: 1, rate: 0.10, label: 'Moderate' }, { level: 2, rate: 0.25, label: 'Protectionist' },
]);
export const OVERRIDE_WEEKS = 26;
const ROUTES_SHOWN = 20;

/** levelOf(tariffEntry) -> tariff level index from the `tariff:n:g` explain entry's 'level' line (null if absent). */
export function levelOf(entry) {
  const v = entry?.lines?.find((l) => l.key === 'level')?.value;
  if (!ok(v)) return null;
  const i = LEVELS.findIndex((x) => Math.abs(x.rate - v) < 1e-9);
  return i >= 0 ? i : null;
}

/**
 * exceptionFlow(ctx, { good, kind }, confirm) -> Promise<boolean>. Asks the worker for the first-order preview
 * (`preview tariffException`), shows it through confirm(preview) and sends `tariffException` only when confirmed.
 * kind null (remove) sends at once: removing is not an exception.
 */
export async function exceptionFlow(ctx, { good, kind }, confirm) {
  if (kind == null) { ctx.send({ kind: 'tariffException', args: { good, kind: null } }); return true; }
  let pv;
  try { pv = await ctx.detail('preview', null, { kind: 'tariffException', args: { nation: ctx.meId, good, kind } }); }
  catch (e) { pv = { title: 'Tariff exception', icon: EXC_ICON[kind] ?? 'shield', lines: [], hint: `No preview: ${e.message}` }; }
  ctx.bus?.emit('preview', { kind: 'tariffException', id: good });
  const yes = await confirm(pv);
  if (yes) ctx.send({ kind: 'tariffException', args: { good, kind } });
  return !!yes;
}

/** previewHtml(pv) -> preview lines (money) for the confirm dialog. */
export function previewHtml(pv, { good = '', kind = '' } = {}) {
  const rows = (pv?.lines ?? []).map((l) => `<div class="tr-pv">${icon(l.icon ?? 'info')}<span>${esc(l.label)}</span>${l.value == null ? '' : value(l.value, l.unit ?? 'money')}</div>`).join('');
  return `<p>${icon(EXC_ICON[kind] ?? 'shield')}<b>${esc(EXC_LABEL[kind] ?? kind)}</b> on ${esc(good)}: first-order effect on the largest route ${kind === 'subsidise' ? 'out' : 'in'}, at today's prices.</p>`
    + (rows || `<p>${icon('info')}No lines.</p>`) + (pv?.hint ? `<p class="tr-dim">${icon('info')}${esc(pv.hint)}</p>` : '');
}

const own = (store, me) => (store.static?.stateNation ?? []).map((n, s) => (n === me ? s : -1)).filter((s) => s >= 0);

/** byGoodModel(store, tables, me) -> [{ gid, name, imports, exports, price, last, explainPrice, exception }] */
export function byGoodModel(store, tables, me) {
  const ids = store.static?.ids ?? {}, A = store.snap?.arrays ?? {};
  const goods = ids.goods ?? [], nG = goods.length, svc = new Set(ids.services ?? []);
  const mine = own(store, me), nid = ids.nations?.[me];
  const cap = store.static?.capital?.[me] ?? mine[0] ?? 0, capId = ids.states?.[cap];
  const exc = new Map((store.lists?.exceptions ?? []).filter((e) => e.nation === nid).map((e) => [e.good, e.kind]));
  const sum = (arr, g) => { if (!arr) return undefined; let t = 0; for (const s of mine) t += arr[s * nG + g]; return t; };
  const out = [];
  for (let g = 0; g < nG; g++) {
    const gid = goods[g];
    if (svc.has(gid)) continue;
    out.push({ gid, name: goodName(tables, gid), cat: tables?.goods?.rows?.find((r) => r.id === gid)?.category ?? null,
      imports: sum(A.shippedIn, g), exports: sum(A.shippedOut, g), price: A.price?.[cap * nG + g], last: A.lastPrice?.[cap * nG + g],
      explainPrice: capId ? priceId(capId, gid) : null, explainTariff: nid ? `tariff:${nid}:${gid}` : null, exception: exc.get(gid) ?? null });
  }
  return out;
}

const gName = (gid, name) => `<span class="tr-g">${icon(`g-${gid}`, { size: 26, label: name })}${goodLink(gid, name)}</span>`;
const kv = (l, h, t = '') => `<div class="pn-kv"${t ? ` title="${esc(t)}"` : ''}><span>${esc(l)}</span><b>${h}</b></div>`;
const flowQ = (v, arrow) => (ok(v) && v > 5e-4 ? `<span class="num"><b class="ar">${arrow}</b> ${esc(num(v))}</span>` : `<span class="mk-z" title="none">${DASH}</span>`);

const IO_COLS = [{ key: 'g', label: 'Good', title: 'Click a row to open it' }, { key: 'i', label: 'Imports', num: true, title: 'Imports a week' }, { key: 'e', label: 'Exports', num: true, title: 'Exports a week' }, { key: 'x', label: 'Tariff', num: true, title: 'Standard national rate, or the exception on the good' }];
const IO_CSS = 'minmax(0, 1fr) 58px 58px 76px';

/**
 * byGoodHtml(rows, selected, { expanded, flows, store, tables, sort }) -> one row per good (icon + link, imports, exports, tariff); a row
 * unfolds to the buildings that make it, a routes button, the Tariff... button and its largest live routes.
 */
export const TR_SORT = Object.freeze({ g: (r) => r.name, i: (r) => r.imports, e: (r) => r.exports, x: (r) => r.exception });
export function byGoodHtml(rows, selected = null, { expanded = new Set(), flows = null, store = null, tables = null, sort = null } = {}) {
  rows = sortRows(rows, sort, TR_SORT);
  const cat = buildingCatalogue(tables), mine = store ? ownSites(store, store.me ?? 0) : new Map();
  const bName = (t) => tables?.buildings?.rows?.find((r) => r.id === t)?.name ?? t;
  const out = rows.map((r) => {
    const open = expanded.has(r.gid);
    const makers = (cat.output.get(r.gid) ?? []).slice(0, 4).map((t) => `<button type="button" class="tr-bt${mine.get(t) ? '' : ' none'}" data-open="planner" data-args="${esc(JSON.stringify({ type: t, good: r.gid, role: 'output' }))}" title="${esc(`${bName(t)}: ${mine.get(t) ?? 0} of your sites. Open it to build more.`)}">${icon(buildingIcon(t), { size: 22, label: bName(t) })}${mine.get(t) ? `<b>${mine.get(t)}</b>` : ''}</button>`).join('');
    let routes = '';
    if (open) {
      const st = store?.static;
      // night 3: bible s.7 By good = your partners; the sub-rows showed the continent's largest routes (Joror -> The Old Realms)
      const mineR = store && Number.isInteger(store.me) ? ownRoute(store, store.me) : () => true;
      const arrows = (flows?.arrows ?? []).filter((x) => x.good === r.gid && mineR(x)).slice(0, 5);
      routes = !flows ? `<div class="tr-dim">${icon('timer')}reading routes…</div>`
        : !arrows.length ? `<div class="tr-dim">${icon('info')}none of your states or traders has a live route for this good</div>`
        : arrows.map((x) => `<div class="pn-kv"><span class="tr-w">${endLink(st, tables, x.src, x.good)}<b>▶</b>${endLink(st, tables, x.dst, x.good)}</span><b>${value(x.flow, 'qty', { icon: null, explain: x.key != null ? `route:${x.key}` : null })} · ${esc(money(x.value))}/wk${x.sea ? ` ${icon('ship', { size: 12, label: 'by sea' })}` : ''}</b></div>`).join('');
    }
    return `<div class="pn-row tr-row${r.gid === selected ? ' sel' : ''}${open ? ' open' : ''}" data-key="${esc(r.gid)}"><div class="pn-r1">`
      + `<div class="pn-nm"><b class="pn-chev"></b>${gName(r.gid, r.name)}</div><div class="n">${flowQ(r.imports, ARROW.down)}</div><div class="n">${flowQ(r.exports, ARROW.up)}</div>`
      + `<div class="n">${r.exception ? `<span class="chip tn tn-info" data-explain="${esc(r.explainTariff ?? '')}" tabindex="0">${icon(EXC_ICON[r.exception] ?? 'shield', { size: 13 })}${esc(r.exception)}</span>` : `<span class="mk-z" data-explain="${esc(r.explainTariff ?? '')}" tabindex="0" title="the standard national rate">standard</span>`}</div></div>`
      + `<div class="pn-det">${makers ? `<div class="pn-kv"><span>Made at home by</span><span class="tr-mk">${makers}</span></div>` : ''}${routes ? `<div class="tr-rts">${routes}</div>` : ''}`
      + `<div class="pn-acts"><button type="button" data-tariff="${esc(r.gid)}" title="Set a tariff exception on ${esc(r.name)}: protect, subsidise exports or embargo (a preview comes first)">${icon('tax', { size: 13 })}Tariff…</button>`
      + `<button type="button" data-open="trade" data-args="${esc(JSON.stringify({ tab: 'routes', good: r.gid }))}" title="See routes carrying ${esc(r.name)}">${icon('trade', { size: 13 })}Routes</button>`
      + `<button type="button" data-open="trade" data-args="${esc(JSON.stringify({ tab: 'overrides', good: r.gid }))}" title="Trade orders for ${esc(r.name)}">${icon('shield', { size: 13 })}Orders</button></div></div></div>`;
  });
  return `<div class="tr-list" style="--cols:${IO_CSS}">${headHtml(IO_COLS, sort, 'trade')}${out.join('')}</div>`;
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

const RT_COLS = [{ key: 'g', label: 'Good', title: 'Click a row to open it' }, { key: 'f', label: 'Flow', num: true, title: 'Flow a week' }, { key: 'v', label: 'Value', num: true, title: 'Value a week' }];
const RT_CSS = 'minmax(0, 1fr) 60px 64px';

/** routesHtml(store, tables, flows, reasonMap, opts) -> the 20 largest routes by flow × landed (worker Flows overlay order), one row each. */
export function routesHtml(store, tables, flows, reasonMap = new Map(), { good = null, only = null, me = null, sort = null, opened = new Set() } = {}) {
  if (!flows) return `<p class="pn-empty">${icon('timer')}loading…</p>`;
  if (flows.error) return `<p class="pn-empty">${notYet()} <small>${esc(flows.error)}</small></p>`;
  const st = store.static, byKey = new Map((store.snap?.trade?.routes ?? []).map((r) => [String(r.key), r]));
  const rtGet = { g: (a) => goodName(tables, a.good), w: (a) => endName(store.static, tables, a.src), f: (a) => a.flow, l: (a) => byKey.get(String(a.key))?.landed, v: (a) => a.value, n: (a) => byKey.get(String(a.key))?.nation };
  const arrows = sortRows((flows.arrows ?? []).filter((a) => (!good || a.good === good) && (!only || only(a))), sort, rtGet).slice(0, ROUTES_SHOWN);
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
      + `<div class="n">${value(a.flow, 'qty', { icon: null, explain: `route:${a.key}` })}</div><div class="n">${value(a.value, 'money', { icon: null })}</div></div>`
      + `<div class="pn-det"><div class="pn-kvs">${kv('Landed cost', landed, 'Cost a unit once it arrives: price at the source, freight and tariff')}${kv('By', modes || `<span>${icon('info')}—</span>`)}${traders ? kv('Traders', traders) : ''}</div>`
      + `${last ? `<div class="tr-last">${last}</div>` : ''}</div></div>`;
  });
  return `<div class="tr-list" style="--cols:${RT_CSS}">${headHtml(RT_COLS, sort, 'trade-routes')}${rows.join('')}</div>`;
}

/** tariffHtml(store, tables, me, level, shut) -> the Tariffs tab: the national tariff steps, then the exceptions in force. */
export function tariffHtml(store, tables, me, level, shut = new Set()) {
  const nid = store.static?.ids?.nations?.[me], A = store.snap?.arrays ?? {};
  const exc = (store.lists?.exceptions ?? []).filter((e) => e.nation === nid);
  // night 3: with politics running the tariff is the Tariff law (index 1 of LG_IDS); core rejects a direct set from the player
  const asLaw = A.law !== undefined;
  const levels = `<div class="tr-levels" role="group" aria-label="tariff level">${LEVELS.map((x) => `<button type="button" data-level="${x.level}"${level === x.level ? ' class="on" aria-pressed="true"' : ''}${asLaw && level !== x.level ? ' disabled title="The tariff is a law: enact this step in Laws"' : ''}>${icon(level === x.level ? 'check' : 'tax')}${esc(x.label)} ${esc(pct(x.rate))}</button>`).join('')}</div>`
    + (level == null ? `<p class="pn-note">${icon('timer')}reading the current level…</p>` : '')
    + (asLaw ? `<div class="pn-acts">${openLink('laws', { tab: 'laws', lg: 1 }, `${icon('scales')}Open Laws to change the tariff`)}</div>` : '');
  const list = exc.length ? exc.map((e) => `<div class="pn-row tr-ex" data-key="${esc(e.good)}"><div class="pn-r1" style="--cols:minmax(0,1fr) auto 30px"><div class="pn-nm">${gName(e.good, goodName(tables, e.good))}</div>`
    + `<div class="n"><span class="chip tn tn-info">${icon(EXC_ICON[e.kind] ?? 'shield', { size: 13 })}${esc(e.kind)}</span></div>`
    + `<div class="n"><button type="button" class="rbtn" data-exc="" data-good="${esc(e.good)}" title="Remove the exception">${icon('cross', { size: 13, label: 'remove' })}</button></div></div></div>`).join('')
    : `<p class="pn-empty">${icon('check')}No exceptions in force.</p>`;
  const add = `<div class="pn-acts"><button type="button" data-open="trade" data-args="${esc(JSON.stringify({ tab: 'goods' }))}" title="Pick a good in Imports & exports, then Tariff…">${icon('tax', { size: 13 })}Set an exception on a good</button></div>`;
  return sectHtml('tl', 'tax', 'National tariff', levels, { shut: shut.has('tl'), tip: `Charged on the border value (source price + freight before the border).${asLaw ? ' The tariff is a law: it moves by an enactment.' : ''}` })
    + sectHtml('te', 'shield', 'Exceptions in force', list + add, { shut: shut.has('te'), extra: `<span class="pn-cnt">${num(exc.length)}</span>` });
}

/** tariffPlateHtml(store, me, level) -> the Tariffs head plate: revenue as the big figure, then the level, subsidies and exceptions. */
export function tariffPlateHtml(store, me, level) {
  const A = store.snap?.arrays ?? {}, nid = store.static?.ids?.nations?.[me];
  const n = (store.lists?.exceptions ?? []).filter((e) => e.nation === nid).length;
  const lv = LEVELS[level];
  return plateHtml({ icon: 'tax', big: ok(A.tariffWeek?.[me]) ? `${esc(money(A.tariffWeek[me]))}<i>/wk</i>` : DASH, label: 'tariff revenue', tip: 'Tariffs your treasury collected this week' }, [
    tileHtml('scales', lv ? esc(`${lv.label}`) : DASH, 'national rate', lv ? `${lv.label}: ${pct(lv.rate)} on imports` : 'Reading the current level'),
    tileHtml('push-arrow', ok(A.subsidyWeek?.[me]) ? esc(money(A.subsidyWeek[me])) : DASH, 'subsidies /wk', 'Export subsidies paid this week'),
    tileHtml('shield', esc(num(n)), 'exceptions', 'Goods with a protection, subsidy or embargo in force'),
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
  const mine = own(store, me);
  const opt = (v, t, sel = false) => `<option value="${esc(v)}"${sel ? ' selected' : ''}>${esc(t)}</option>`;
  const legs = (st?.legs ?? []).filter((l) => mine.includes(l.from) || mine.includes(l.to));
  const lab = (ic, t, inner, tip = '') => `<label${tip ? ` title="${esc(tip)}"` : ''}><span>${icon(ic, { size: 14 })}${esc(t)}</span>${inner}</label>`;
  return `<div class="pn-form" title="You confirm the exact scope before the order is placed. A guarantee needs a state and a good; an embargo needs a nation; closing a leg needs a leg. Orders last up to ${OVERRIDE_WEEKS} weeks; placing it again renews it.">`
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

// ---------------------------------------------------------------- Overview section: composition treemaps

/**
 * overviewModel(store, tables, me, flows) -> { exports, imports, surplus, deficit, expPartners, impPartners } (treemap items, £ a week).
 * Goods: the nation's shipped-out / shipped-in a week at the capital price; surplus / deficit = made − used (and the reverse) at the capital
 * price. Partners: the live routes (the Flows overlay) that cross a border, by the foreign nation or overseas region at the other end.
 */
export function overviewModel(store, tables, me, flows = null) {
  const ids = store.static?.ids ?? {}, A = store.snap?.arrays ?? {}, goods = ids.goods ?? [], nG = goods.length, svc = new Set(ids.services ?? []);
  const sn = store.static?.stateNation ?? [], mine = own(store, me);
  const cap = store.static?.capital?.[me] ?? mine[0] ?? 0;
  const sum = (arr, g) => { if (!arr) return 0; let t = 0; for (const s of mine) t += arr[s * nG + g] || 0; return t; };
  const item = (g, v) => ({ label: goodName(tables, goods[g]), value: v, icon: `g-${goods[g]}`, color: CAT_COLOUR[tables?.goods?.rows?.find((r) => r.id === goods[g])?.category] ?? undefined, href: { open: 'market', args: { good: goods[g] } } });
  const out = { exports: [], imports: [], surplus: [], deficit: [], expPartners: [], impPartners: [] };
  for (let g = 0; g < nG; g++) {
    if (svc.has(goods[g])) continue;
    const p = A.price?.[cap * nG + g] ?? 0;
    const ex = sum(A.shippedOut, g) * p, im = sum(A.shippedIn, g) * p;
    if (ex > 0) out.exports.push(item(g, ex));
    if (im > 0) out.imports.push(item(g, im));
    const d = (sum(A.made ?? A.supply, g) - sum(A.used ?? A.demand, g)) * p;
    if (d > 0) out.surplus.push(item(g, d)); else if (d < 0) out.deficit.push(item(g, -d));
  }
  const byEnd = (side) => {
    const m = new Map();
    for (const a of flows?.arrows ?? []) {
      const mineEnd = side === 'src' ? a.src : a.dst, other = side === 'src' ? a.dst : a.src;
      if (!(mineEnd >= 0 && sn[mineEnd] === me) || !(a.value > 0)) continue;
      let key, label;
      if (other < 0) { label = endName(store.static, tables, other); key = `r:${label}`; }
      else if (sn[other] === me) continue;
      else { key = `n:${sn[other]}`; label = nationName(tables, ids.nations?.[sn[other]]); }
      const x = m.get(key) ?? { label, value: 0, icon: null, href: other < 0 ? null : { open: 'diplomacy', args: { nation: ids.nations?.[sn[other]] } } };
      x.value += a.value; m.set(key, x);
    }
    return [...m.values()];
  };
  out.expPartners = byEnd('src'); out.impPartners = byEnd('dst');
  return out;
}
const CAT_COLOUR = Object.freeze({ staple: '#d9a66e', raw: '#9fc27c', energy: '#8c9aa8', industrial: '#7ea6cf', consumer: '#d98fb0', luxury: '#b79be0', military: '#c97f6a' });
const sumItems = (items) => items.reduce((a, i) => a + i.value, 0);

/** overviewHtml(model, loading) -> the Overview section: six composition treemaps, one under the other. */
export function overviewHtml(m, loading = false) {
  const panel = (title, ic, items) => `<div class="tr-ov"><div class="tr-ovh">${icon(ic, { size: 15 })}${esc(title)}<small>${esc(money(sumItems(items)))} a week</small></div><div class="pn-tm">${treemap(items, { w: 400, h: 130, top: 4, fmt: money })}</div></div>`;
  return panel('Exports', 'ship', m.exports) + panel('Imports', 'crate', m.imports) + panel('Export partners', 'flag', m.expPartners) + panel('Import partners', 'flag', m.impPartners)
    + panel('Surplus (made − used)', 'pallet', m.surplus) + panel('Deficit (used − made)', 'basket', m.deficit)
    + (loading ? `<p class="pn-note">${icon('timer')}Partners load from the live routes…</p>` : '');
}

/** tradePlateHtml(store, me, m, flows) -> the Trade head plate: net exports as the big figure, then exports, imports, routes and tariff revenue. */
export function tradePlateHtml(store, me, m, flows) {
  const ex = sumItems(m.exports), im = sumItems(m.imports), net = ex - im;
  const dir = Math.abs(net) < 0.005 ? 0 : net > 0 ? 1 : -1;
  const mineR = ownRoute(store, me), routes = flows ? (flows.arrows ?? []).filter(mineR).length : null;
  const tw = store.snap?.arrays?.tariffWeek?.[me];
  return plateHtml({ icon: 'trade', big: `${dir > 0 ? ARROW.up : dir < 0 ? ARROW.down : ARROW.flat} ${esc(money(Math.abs(net)))}<i>/wk</i>`, label: 'net exports', cls: dir > 0 ? 'pos' : dir < 0 ? 'neg' : '',
    tip: 'What you sell abroad minus what you buy, a week, each good at its capital price' }, [
    tileHtml('ship', esc(money(ex)), 'exports', 'Goods shipped out of your states a week, at capital prices'),
    tileHtml('crate', esc(money(im)), 'imports', 'Goods shipped into your states a week, at capital prices'),
    tileHtml('trade', routes == null ? DASH : esc(num(routes)), 'routes', 'Live routes that touch your states or your traders'),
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
.tr-levels { display: grid; gap: 6px; margin: 4px 0 8px; } .tr-levels button { justify-content: center; padding: 7px; font-size: 14.5px; } .tr-levels button.on { border-color: var(--gold-hi); box-shadow: inset 0 0 0 1px var(--gold); font-weight: 600; }
.rbtn.on { border-color: var(--gold-hi); background: radial-gradient(circle at 50% 35%, #f3d98c, #c39a3e 50%, #6a4b16); color: #2a1a05; opacity: 1; }
.tr-seg { display: flex; gap: 4px; margin: 2px 0 6px; align-items: center; } .tr-seg button.on { border-color: var(--gold); box-shadow: inset 0 0 0 1px var(--gold); font-weight: 600; }
.tr-ctx { gap: 8px; flex-wrap: wrap; font-style: normal; }
button.sm { padding: 2px 7px; font-size: 12px; }
.tr-pv { display: flex; gap: 6px; align-items: center; padding: 2px 0; } .tr-pv span { flex: 1; }
.tr-ag .pn-t a.lk, .tr-ag .pn-t .lk { font-size: 14px; }
.tr-sub { font: 700 13px var(--title); font-variant: small-caps; color: var(--gold-hi); margin: 8px 0 3px; display: flex; gap: 6px; align-items: center; }
.tr-formslot:empty { display: none; }
.tr-ex .pn-r1 { cursor: default; }
`;
function injectCss(key, css) {
  if (typeof document === 'undefined' || document.getElementById(key)) return;
  const st = document.createElement('style'); st.id = key; st.textContent = css; document.head.append(st);
}

let el = null, ctxR = null, tab = 'trade', good = null, level = null, levelWeek = -1, flows = null, flowsWeek = -1,
  reasonMap = new Map(), reasonWeek = -99, busy = false, note = '', ovCost = null, ovWeek = -1, agData = null, agWeek = -1, svData = null, svWeek = -1;
const expanded = new Set();   // goods unfolded in Imports & exports
const unfolded = new Set();   // other unfolded rows, 'kind:key'
const shutBy = { trade: new Set(['io', 'routes', 'orders']), tariff: new Set(), agreements: new Set() };   // folded sections per tab
let allRoutes = false;   // Routes: false = only routes touching me (default), true = the continent's largest
let prefill = {}, rtSort = { key: null, dir: -1 }, ovSort = { key: null, dir: -1 }, trSort = { key: null, dir: -1 }, lastOrder = null, offOrder = null;

const sectOpen = (k) => !shutBy[tab].has(k);

async function fetchFor(force = false) {
  if (!el || busy) return;
  const store = ctxR.store, ids = store.static.ids, w = store.week;
  const jobs = [];
  if (tab === 'tariff' && (force || w - levelWeek >= 4 || level == null)) {
    const g = ids.goods.find((x) => !(ids.services ?? []).includes(x)) ?? ids.goods[0];
    jobs.push(ctxR.detail('explain', `tariff:${ctxR.meId}:${g}`).then((e) => { level = levelOf(e) ?? level; levelWeek = w; }).catch(() => { levelWeek = w; }));
  }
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
    if (sectOpen('routes') && (force || w - svWeek >= 4)) {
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
  const routes = ctxLine + seg + routesHtml(store, tables, flows, reasonMap, { good, only: allRoutes ? null : ownRoute(store, me), me, sort: rtSort, opened: unfolded })
    + `<div class="tr-sub" title="Road legs inside your borders where a railway would save most freight a year, at today's flows and prices. New track also draws new traffic; the railway's own running costs are not taken off.">${icon('rail', { size: 15 })}Railway savings</div>`
    + savingsHtml(svData, tables, knownFn(store, me), unfolded);
  return sectHtml('ov', 'trade', 'Overview', overviewHtml(overviewModel(store, tables, me, flows), !flows), { shut: shut.has('ov'), tip: 'Where your trade goes: exports, imports, partners, surplus and deficit, a week' })
    + sectHtml('io', 'market', 'Imports & exports', byGoodHtml(byGoodModel(store, tables, me), good, { expanded, flows, store, tables, sort: trSort }), { shut: shut.has('io'), tip: 'By good: imports, exports and the tariff exception; unfold a good for its routes and the Tariff… button' })
    + sectHtml('routes', 'ship', 'Routes', routes, { shut: shut.has('routes') })
    + sectHtml('orders', 'shield', 'Trade orders', `<div class="tr-ovlist">${overridesListHtml(store, tables, me, ovCost, ovSort, unfolded)}</div><div class="tr-sub">${icon('check', { size: 15 })}New trade order</div><div class="tr-formslot"></div>`, { shut: shut.has('orders') });
}

function drawHead() {
  if (!el || !ctxR.store.snap) return;
  const { store, tables, me } = ctxR;
  const box = el.querySelector('.tr-head');
  if (tab === 'trade') box.innerHTML = tradePlateHtml(store, me, overviewModel(store, tables, me, flows), flows);
  else if (tab === 'tariff') box.innerHTML = tariffPlateHtml(store, me, level);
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
    case 'tariff': body.innerHTML = noteHtml() + tariffHtml(store, tables, me, level, shutBy.tariff); break;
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

function confirmDialog(pv, good, kind) {
  return new Promise((resolve) => {
    import('../kit/dialog.js').then(({ openDialog }) => {
      let done = false;
      const gn = goodName(ctxR?.tables, good);
      openDialog({ title: `Apply ${EXC_LABEL[kind] ?? kind} on ${gn}?`, icon: EXC_ICON[kind] ?? 'shield', body: previewHtml(pv, { good: gn, kind }),
        actions: [{ label: 'Apply', icon: 'check', kind: 'info', onClick: () => { done = true; resolve(true); } }, { label: 'Cancel', icon: 'cross', onClick: () => { done = true; resolve(false); } }],
        onClose: () => { if (!done) resolve(false); } });
    });
  });
}

/** The one Tariff… button of a By-good row: pick the kind of exception (or remove it); the preview dialog follows. */
function tariffDialog(gid) {
  const cur = byGoodModel(ctxR.store, ctxR.tables, ctxR.me).find((r) => r.gid === gid)?.exception ?? null;
  const gn = goodName(ctxR.tables, gid);
  const go = (kind) => {
    exceptionFlow(ctxR, { good: gid, kind }, (pv) => confirmDialog(pv, gid, kind)).then((sent) => {
      if (sent) { note = kind ? `Submitted: ${kind} on ${gn}. It applies from next week.` : `Submitted: remove the exception on ${gn}.`; good = gid; drawBody(); }
    });
  };
  import('../kit/dialog.js').then(({ openDialog }) => openDialog({ title: `Tariff on ${gn}`, icon: 'tax', body: `<p>${cur ? `Now: <b>${esc(cur)}</b>.` : 'Now: the standard national rate.'} Pick an exception; a preview comes first.</p>`,
    actions: [...EXC.map((x) => ({ label: x.label, icon: x.icon, disabled: cur === x.kind, onClick: () => { go(x.kind); } })), ...(cur ? [{ label: 'Remove the exception', icon: 'cross', onClick: () => { go(null); } }] : []), { label: 'Cancel', icon: 'close' }] }));
}

function setTab(t, sect = null) {
  tab = t; note = '';
  if (sect) shutBy[tab].delete(sect);
  ctxR.bus?.emit('open', { screen: 'trade', tab });
  drawTab(); fetchFor(true);
}

function onClick(e) {
  if (e.target.closest('[data-allgoods]')) { good = null; drawBody(); return; }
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
    if (!mt?.trade) { ctxR.open('market', { view: mt?.id === 'food' ? 'food' : 'goods' }); return; }
    setTab(mt.trade); return;
  }
  const tf = e.target.closest('[data-tariff]');
  if (tf) { tariffDialog(tf.dataset.tariff); return; }
  const x = e.target.closest('[data-exc]');
  if (x && !x.disabled) {
    const g = x.dataset.good, kind = x.dataset.exc || null;
    exceptionFlow(ctxR, { good: g, kind }, (pv) => confirmDialog(pv, g, kind)).then((sent) => {
      if (sent) { note = kind ? `Submitted: ${kind} on ${goodName(ctxR.tables, g)}. It applies from next week.` : `Submitted: remove the exception on ${goodName(ctxR.tables, g)}.`; good = g; drawBody(); }
    });
    return;
  }
  const lv = e.target.closest('[data-level]');
  if (lv) {
    const l = Number(lv.dataset.level);
    lastOrder = ctxR.send({ kind: 'setTariff', args: { level: l } });
    level = l; levelWeek = ctxR.store.week; note = `Submitted: tariff to ${LEVELS[l].label} (${pct(LEVELS[l].rate)}). It takes effect when the next week runs.`;
    drawBody();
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
    confirmOrder(ctxR, args).then((ok) => {
      if (!ok || !el) return;
      lastOrder = ctxR.send({ kind: 'override', args });
      note = `Submitted: ${orderLabel({ kind: 'override', args }, ctxR.tables)} for ${args.weeks} weeks. It takes effect when the next week runs.`;
      drawBody();
    });
    return;
  }
  // a click anywhere on a row unfolds it
  if (e.target.closest('button, a, input, select, [data-explain], .pn-det, label')) return;
  const rw = e.target.closest('.pn-row[data-key]');
  if (!rw) return;
  if (rw.classList.contains('tr-row')) {   // Imports & exports: its live routes are drawn only while open, so redraw
    const g = rw.dataset.key;
    if (expanded.has(g)) expanded.delete(g); else expanded.add(g);
    drawBody(); return;
  }
  const f = rw.dataset.fold;
  if (f) { if (unfolded.has(f)) unfolded.delete(f); else unfolded.add(f); rw.classList.toggle('open', unfolded.has(f)); }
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
  ensurePanelCss(); injectCss('css-trade', CSS());
  el = target; ctxR = ctx; note = ''; flows = null; flowsWeek = -1; reasonWeek = -99; ovWeek = -1; svWeek = -1;
  const sect = applyArgs(ctx.args ?? {});
  el.innerHTML = `<section class="trs" data-screen="trade"><div class="tr-tabs"></div><div class="tr-head"></div><div class="tr-body"></div></section>`;
  el.addEventListener('click', onClick);
  offOrder = ctx.bus?.on?.('order', (o) => {   // the note follows the order: submitted -> accepted / rejected
    if (!el || o.id !== lastOrder || o.status === 'submitted') return;
    note = o.text; drawBody();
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
  el?.removeEventListener('click', onClick);
  offOrder?.(); offOrder = null;
  el = null;
}
