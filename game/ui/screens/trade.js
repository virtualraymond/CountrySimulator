// Trade (P9 U6; specs/P9-screens.md s.8 T6). Tabs: By good, Routes (20 largest by flow × landed cost, from the worker's
// Flows overlay), Tariff panel, Overrides, Best savings (worker detail savings), Agreements (worker detail agreements).
// Commands: `setTariff {level}`, `tariffException {good, kind}` (a preview first, every time: s.5.3), `override {...}` /
// `{cancel}`. Each route row's text comes from its latest `trade` reason record (C2 s.6), never made up here.
//
// args: { tab?: TABS id, good?: good id (By good: the row to mark) }
// Pure parts (Node-testable): TABS, EXC, exceptionFlow(ctx, {good, kind}, confirm), byGoodModel(...), byGoodHtml(...),
//   routesHtml(...), routeReasonMap(records), overridesHtml(...), tariffHtml(...), levelOf(entry), summaryHtml(...).
//
// Look (V3, nested): bevelled tabs (a lead "Goods" tab back to the Market), a summary strip, rows as bevelled bars with
// round medallion buttons on the right; a By-good row's chevron opens its largest live routes as sub-rows; every good,
// state, region and nation name opens that panel (shell [data-open]; Back works).

import { orderLabel } from '../orders.js';
import { confirmOrder } from '../kit/confirm-order.js';
import { sortRows, nextSort, SORT_CSS } from '../kit/sort.js';
import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { value, notYet, lockChip, chip } from '../kit/chips.js';
import { pct, num, ok, money } from '../kit/fmt.js';
import { table } from '../kit/table.js';
import { treemap } from '../kit/treemap.js';
import { reasonText, reasonNamer } from '../kit/reasons.js';
import { priceCell, priceId, goodName, stateName, nationName, goodLink, stateLink, openLink, KIT_CSS } from '../kit/pricetip.js';
import { TABS_CSS, buildingCatalogue, ownSites } from './market.js';
import { buildingIcon } from './goodcard.js';
import { knownFn } from './building.js';

export const id = 'trade';

export const TABS = Object.freeze([
  { id: 'overview', label: 'Overview', icon: 'trade' },
  { id: 'goods', label: 'By good', icon: 'market' },
  { id: 'routes', label: 'Routes', icon: 'trade' },
  { id: 'tariff', label: 'Tariff', icon: 'tax' },
  { id: 'overrides', label: 'Trade orders', icon: 'shield' },
  { id: 'savings', label: 'Railway savings', icon: 'rail' },
  { id: 'agreements', label: 'Agreements', icon: 'diplomacy' },
]);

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

const rbtn = (ic, title, attrsHtml) => `<button type="button" class="rbtn" title="${esc(title)}" ${attrsHtml}>${icon(ic, { size: 15, label: title })}</button>`;
const gName = (gid, name) => `<span class="tr-g">${icon(`g-${gid}`, { size: 28, label: name })}${goodLink(gid, name)}</span>`;
const flowBar = (v, top, cls) => (ok(v) && top > 0 ? `<span class="tr-fb"><i class="${cls}" style="width:${Math.min(100, v / top * 100).toFixed(1)}%"></i></span>` : '');

/**
 * byGoodHtml(rows, selected, { expanded, flows, store, tables }) -> one bar per good (icon + link, price, imports /
 * exports with bars, exception, round exception buttons); an expanded good gets its ≤ 5 largest live routes as sub-rows.
 */
export const TR_SORT = Object.freeze({ g: (r) => r.name, p: (r) => r.price, i: (r) => r.imports, e: (r) => r.exports, x: (r) => r.exception });
export function byGoodHtml(rows, selected = null, { expanded = new Set(), flows = null, store = null, tables = null, sort = null } = {}) {
  rows = sortRows(rows, sort, TR_SORT);
  const cat = buildingCatalogue(tables), mine = store ? ownSites(store, store.me ?? 0) : new Map();
  const bName = (t) => tables?.buildings?.rows?.find((r) => r.id === t)?.name ?? t;
  const makers = (gid) => `<span class="tr-mk">${(cat.output.get(gid) ?? []).slice(0, 3).map((t) => `<button type="button" class="tr-bt${mine.get(t) ? '' : ' none'}" data-open="planner" data-args="${esc(JSON.stringify({ type: t, good: gid, role: 'output' }))}" title="${esc(`${bName(t)}: ${mine.get(t) ?? 0} of your sites. Open it to build more.`)}">${icon(buildingIcon(t), { size: 22, label: bName(t) })}${mine.get(t) ? `<b>${mine.get(t)}</b>` : ''}</button>`).join('')}`
    + `<button type="button" class="tr-bt rt" data-open="trade" data-args="${esc(JSON.stringify({ tab: 'routes', good: gid }))}" title="See routes carrying it">${icon('trade', { size: 15 })}</button></span>`;
  const topI = Math.max(0, ...rows.map((r) => (ok(r.imports) ? r.imports : 0))), topE = Math.max(0, ...rows.map((r) => (ok(r.exports) ? r.exports : 0)));
  const out = [];
  for (const r of rows) {
    const open = expanded.has(r.gid);
    out.push({ key: r.gid, cls: `tr-row${r.gid === selected ? ' sel' : ''}${open ? ' opened' : ''}`, cells: {
      g: `<span class="tr-g1"><button type="button" class="tr-exp" data-exp="${esc(r.gid)}" aria-expanded="${open}" title="${open ? 'fold' : 'show'} its routes"><b>${open ? '▼' : '▶'}</b></button>${gName(r.gid, r.name)}</span>`,
      p: priceCell(r.price, r.last, { explain: r.explainPrice }),
      mk: makers(r.gid),
      i: `${value(r.imports, 'qty', { icon: 'crate' })}${flowBar(r.imports, topI, 'in')}`,
      e: `${value(r.exports, 'qty', { icon: 'ship' })}${flowBar(r.exports, topE, 'out')}`,
      x: r.exception ? `<span class="chip tn tn-info" data-explain="${esc(r.explainTariff ?? '')}" tabindex="0">${icon(EXC_ICON[r.exception] ?? 'shield')}${esc(r.exception)}</span>`
        : `<span class="num" data-explain="${esc(r.explainTariff ?? '')}" tabindex="0">${icon('tax')}national rate</span>`,
      a: `<span class="tr-acts">${EXC.map((x) => `<button type="button" class="rbtn${r.exception === x.kind ? ' on' : ''}" data-exc="${x.kind}" data-good="${esc(r.gid)}" title="${esc(x.label)} (preview first)"${r.exception === x.kind ? ' disabled' : ''}>${icon(x.icon, { size: 15, label: x.kind })}</button>`).join('')}`
        + (r.exception ? `<button type="button" class="rbtn" data-exc="" data-good="${esc(r.gid)}" title="Remove the exception">${icon('cross', { size: 13, label: 'remove' })}</button>` : '') + '</span>',
    } });
    if (!open) continue;
    const st = store?.static;
    // night 3: bible s.7 By good = your partners; the sub-rows showed the continent's largest routes (Joror -> The Old Realms)
    const mineR = store && Number.isInteger(store.me) ? ownRoute(store, store.me) : () => true;
    const arrows = (flows?.arrows ?? []).filter((x) => x.good === r.gid && mineR(x)).slice(0, 5);
    if (!flows) out.push({ cls: 'tr-sub none', cells: { g: `<span class="tr-dim">${icon('timer')}reading routes…</span>` } });
    else if (!arrows.length) out.push({ cls: 'tr-sub none', cells: { g: `<span class="tr-dim">${icon('info')}none of your states or traders has a live route for this good</span>` } });
    for (const x of arrows) out.push({ cls: 'tr-sub', cells: {
      g: `<span class="tr-w">${endLink(st, tables, x.src, x.good)}<b>▶</b>${endLink(st, tables, x.dst, x.good)}</span>`,
      p: `${value(x.value, 'money')}<small class="tr-dim"> value/wk</small>`, i: value(x.flow, 'qty', { icon: 'crate', explain: x.key != null ? `route:${x.key}` : null }), e: x.sea ? `<span class="num">${icon('ship')}by sea</span>` : '',
    } });
  }
  // night 3: icon-only headers (every other table shows words); short visible labels, the long ones as the tooltip
  return table({ sortScope: 'trade', sort, cols: [{ key: 'g', label: 'Good', icon: 'market', sort: true }, { key: 'p', label: 'Price', title: 'Price at capital', icon: 'coin', sort: true },
    { key: 'mk', label: 'Made at home', title: 'Made at home by · routes', icon: 'building' },
    { key: 'i', label: 'Imports', title: 'Imports a week', icon: 'crate', num: true, sort: true }, { key: 'e', label: 'Exports', title: 'Exports a week', icon: 'ship', num: true, sort: true },
    { key: 'x', label: 'Tariff', title: 'Tariff / exception', icon: 'tax', sort: true }, { key: 'a', label: 'Exception', title: 'Set an exception (preview first)', icon: 'shield' }],
  rows: out, cls: 'tr-goods' });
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

/** routesHtml(store, tables, flows, reasonMap) -> the 20 largest routes by flow × landed (worker Flows overlay order). */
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

export function routesHtml(store, tables, flows, reasonMap = new Map(), { good = null, only = null, me = null, sort = null } = {}) {
  if (!flows) return `<p class="na">${icon('timer')}loading…</p>`;
  if (flows.error) return `<p>${notYet()} <small>${esc(flows.error)}</small></p>`;
  const st = store.static, byKey = new Map((store.snap?.trade?.routes ?? []).map((r) => [String(r.key), r]));
  const rtGet = { g: (a) => goodName(tables, a.good), w: (a) => endName(store.static, tables, a.src), f: (a) => a.flow, l: (a) => byKey.get(String(a.key))?.landed, v: (a) => a.value, n: (a) => byKey.get(String(a.key))?.nation };
  const arrows = sortRows((flows.arrows ?? []).filter((a) => (!good || a.good === good) && (!only || only(a))), sort, rtGet).slice(0, ROUTES_SHOWN);
  if (!arrows.length && only) return `<p class="na">${icon('info')}None of the live routes${good ? ' for this good' : ''} touches your states or your traders. Show all to see the continent's.</p>`;
  const namer = reasonNamer(tables), nameCtx = { name: (type, idv) => (type === 'good' ? goodName(tables, idv) : type === 'trader' || type === 'nation' ? nationName(tables, idv) : namer(type === 'state' ? 'place' : type, idv)) };
  return table({ sortScope: 'trade-routes', sort, cols: [{ key: 'g', label: 'Good', icon: 'market', sort: true }, { key: 'w', label: 'From → to', icon: 'trade', sort: true }, { key: 'm', label: 'By', icon: 'wagon' },
    { key: 'f', label: 'Flow', title: 'Flow a week', icon: 'crate', num: true, sort: true }, { key: 'l', label: 'Landed', title: 'Landed cost a unit', icon: 'coin', num: true, sort: true },
    { key: 'v', label: 'Value', title: 'Value a week', icon: 'coin', num: true, sort: true }, { key: 'n', label: 'Traders', icon: 'flag', sort: true }, { key: 't', label: 'Latest move', icon: 'log' }],
  rows: arrows.map((a) => {
    const r = byKey.get(String(a.key)) ?? {};
    const rec = reasonMap.get(`${a.good}|${endId(st, a.src)}|${endId(st, a.dst)}`);
    const rt = rec ? reasonText(rec, nameCtx) : null;
    const modes = (r.modes ?? []).map((md) => icon(md === 'road' ? 'road' : md === 'sea' || md === 'coast' ? 'ship' : md, { label: md })).join('') || (a.sea ? icon('ship') : '');
    return { key: String(a.key), cells: {
      g: gName(a.good, goodName(tables, a.good)), w: `<span class="tr-w">${endLink(st, tables, a.src, a.good)}<b>▶</b>${endLink(st, tables, a.dst, a.good)}</span>`, m: modes || `<span>${icon('info')}—</span>`,
      f: value(a.flow, 'qty', { icon: 'crate', explain: `route:${a.key}` }), l: value(r.landed, 'money', { explain: a.dst >= 0 ? priceId(endId(st, a.dst), a.good) : null })
        + (r.freight > 0 ? `<small class="tr-fr" title="of which freight a unit, in the buyer's money">${esc(money(r.freight))} freight</small>` : '')   // bible s.7: freight per unit
        + (r.tariffUnit > 0.0005 ? `<small class="tr-fr tn tn-warn" title="of which tariff a unit, paid to the buyer's treasury">${esc(money(r.tariffUnit))} tariff</small>` : ''),
      v: value(a.value, 'money'), n: r.nation != null ? (r.nation === me ? `<span title="${esc(nationName(tables, st.ids.nations[r.nation]))}">${icon('flag')}you</span>`   // night 3: your own name on every row crowded the move column out
        : openLink('diplomacy', { nation: st.ids.nations[r.nation] }, `${icon('flag')}${esc(nationName(tables, st.ids.nations[r.nation]))}`)) : '',
      t: (rt ? `<span class="tn tn-${rt.tone}">${icon(rt.icon)}${esc(rt.text)}</span>` : ok(r.margin) ? '' : `<span class="tr-dim" title="Routes laid at the start, or unchanged for a long while, have no recorded move">${icon('info')}steady: no change recorded</span>`)
        + marginLine(r, goodName(tables, a.good), endName(st, tables, a.src), endName(st, tables, a.dst)),
    } };
  }), empty: good ? `No live route carries ${goodName(tables, good)} this week` : 'No live routes this week', cls: 'tr-routes' });
}

/** tariffHtml(store, tables, me, level) -> the tariff panel (level buttons, revenue, exceptions count). */
export function tariffHtml(store, tables, me, level) {
  const A = store.snap?.arrays ?? {}, nid = store.static?.ids?.nations?.[me];
  const exc = (store.lists?.exceptions ?? []).filter((e) => e.nation === nid);
  // night 3: with politics running the tariff is the Tariff law (index 1 of LG_IDS); core rejects a direct set from the player
  const asLaw = A.law !== undefined;
  return `<div class="tr-block"><h3 class="tr-band">${icon('tax')}National tariff</h3>
    <div class="tr-levels" role="group" aria-label="tariff level">${LEVELS.map((x) => `<button type="button" data-level="${x.level}"${level === x.level ? ' class="on" aria-pressed="true"' : ''}${asLaw && level !== x.level ? ' disabled title="The tariff is a law: enact this step in Laws"' : ''}>${icon(level === x.level ? 'check' : 'tax')}${esc(x.label)} ${esc(pct(x.rate))}</button>`).join('')}</div>
    ${level == null ? `<p>${icon('timer')}reading the current level…</p>` : ''}
    <p class="tr-dim">${icon('info')}Charged on the border value (source price + freight before the border).${asLaw ? ' The tariff is a law: it moves by an enactment.' : ''}</p>${asLaw ? `<p>${openLink('laws', { tab: 'laws', lg: 1 }, `${icon('scales')}Open Laws to change the tariff`)}</p>` : ''}
    <div class="tr-kv">${icon('coin')}<span>Tariff revenue this week</span>${value(A.tariffWeek?.[me], 'money', { icon: 'treasury' })}</div>
    <div class="tr-kv">${icon('push-arrow')}<span>Export subsidies paid this week</span>${value(A.subsidyWeek?.[me], 'money', { icon: 'treasury' })}</div>
    <div class="tr-kv">${icon('shield')}<span>Exceptions in force</span><span class="num count">${num(exc.length)}</span></div>
    ${exc.length ? `<ul class="tr-exl">${exc.map((e) => `<li>${icon(`g-${e.good}`, { size: 24 })}${goodLink(e.good, goodName(tables, e.good))}<span class="chip tn tn-info">${icon(EXC_ICON[e.kind] ?? 'shield')}${esc(e.kind)}</span><button type="button" class="rbtn" data-exc="" data-good="${esc(e.good)}" title="Remove the exception">${icon('cross', { size: 13, label: 'remove' })}</button></li>`).join('')}</ul>` : ''}</div>`;
}

const OV_ICON = { embargo: 'barred-gate', export_ban: 'crossed-export', guarantee: 'padlocked-crate', close_leg: 'cross' };

/** overridesListHtml(store, tables, me) -> own overrides in force (weeks left; cancel by list index). */
// night 3: legs read as ids ("jorard-ulsund", "leg kelquinsund-elelard") in the order form and the overrides list
export const legName = (tables, id) => String(id ?? '').split('-').map((s) => stateName(tables, s)).join(' – ');

export function overridesListHtml(store, tables, me, cost = null, sort = null) {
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
    rows.push({ key: String(i), sv: { k: o.kind, w: what, $: o.kind === 'guarantee' && cost ? (cost.get(o.good ?? '*') ?? 0) : null, l: left }, cells: {
      k: `${icon(OV_ICON[o.kind] ?? 'shield')}${esc(o.kind.replace('_', ' '))}`, w: whatHtml,
      $: o.kind === 'guarantee' ? (cost ? `<span class="num" title="paid to traders last week to land it below cost">${icon('coin')}${esc(money(cost.get(o.good ?? '*') ?? 0))}</span>` : '…')
        : `<span class="tr-dim" title="${o.kind === 'export_ban' ? 'no payment: the cost is the export sales lost, on the good card' : 'no payment: the cost is the trade lost'}">no payment</span>`,
      l: left <= 2 ? chip('warn', `${num(left)} wk left`, { icon: 'timer' }) : `<span class="num">${icon('timer')}${esc(num(left))} wk</span>`,
      c: `<button type="button" class="rbtn" data-cancel="${i}" title="Cancel this order">${icon('cross', { size: 13, label: 'cancel' })}</button>` } });
  });
  return `<div class="tr-block"><h3 class="tr-band">${icon('shield')}Your trade orders</h3>${table({ cols: [{ key: 'k', label: 'Order', icon: 'shield', sort: true }, { key: 'w', label: 'On', icon: 'market', sort: true },
    { key: '$', label: 'Cost a week', icon: 'coin', num: true, sort: true }, { key: 'l', label: 'Left', icon: 'timer', sort: true }, { key: 'c', label: '', icon: 'cross' }], rows: sortRows(rows, sort, { k: (r) => r.sv.k, w: (r) => r.sv.w, $: (r) => r.sv.$, l: (r) => r.sv.l }), sortScope: 'trade-orders', sort, empty: 'No trade orders in force' })}</div>`;
}

/** overrideFormHtml(store, tables, me) -> the new-order form (drawn once per tab visit: weekly updates never wipe it). */
export function overrideFormHtml(store, tables, me, { good = null, state = null, kind = null } = {}) {
  const st = store.static, ids = st?.ids ?? {}, nid = ids.nations?.[me];
  const svc = new Set(ids.services ?? []);
  const goods = (ids.goods ?? []).filter((g) => !svc.has(g));
  const mine = own(store, me);
  const opt = (v, t, sel = false) => `<option value="${esc(v)}"${sel ? ' selected' : ''}>${esc(t)}</option>`;
  const legs = (st?.legs ?? []).filter((l) => mine.includes(l.from) || mine.includes(l.to));
  const form = `<div class="tr-form">
    <label>${icon('shield')}Order <select data-f="kind">${opt('export_ban', 'Ban export', kind === 'export_ban' || !kind)}${opt('guarantee', 'Guarantee supply', kind === 'guarantee')}${opt('embargo', 'Embargo a nation', kind === 'embargo')}${opt('close_leg', 'Close a leg', kind === 'close_leg')}</select></label>
    <label>${icon('market')}Good <select data-f="good">${opt('', '— choose a good —', !good)}${opt('*', 'All goods')}${goods.map((g) => opt(g, goodName(tables, g), g === good)).join('')}</select></label>
    <label>${icon('state')}State <select data-f="state">${opt('', 'whole nation', !state)}${mine.map((s) => opt(ids.states[s], stateName(tables, ids.states[s]), ids.states[s] === state)).join('')}</select></label>
    <label>${icon('flag')}Nation <select data-f="target">${(ids.nations ?? []).filter((x) => x !== nid).map((x) => opt(x, nationName(tables, x))).join('')}</select></label>
    <label>${icon('road')}Leg <select data-f="leg">${legs.map((l) => ({ l, n: legName(tables, l.id) })).sort((a, b) => a.n.localeCompare(b.n)).map(({ l, n }) => opt(l.id, n)).join('') || opt('', 'none of yours')}</select></label>
    <label>${icon('timer')}Weeks <input type="number" data-f="weeks" min="1" max="${OVERRIDE_WEEKS}" step="1" value="${OVERRIDE_WEEKS}"></label>
    <button type="button" data-act="override">${icon('check')}Place order</button></div>
    <p class="tr-dim">${icon('info')}You confirm the exact scope before the order is placed. Guarantee needs a state and a good; embargo needs a nation; close a leg needs a leg. Orders last up to ${OVERRIDE_WEEKS} weeks; placing it again renews it.</p>`;
  return `<div class="tr-block"><h3 class="tr-band">${icon('check')}New trade order</h3>${form}</div>`;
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

/** summaryHtml(store, tables, me, rows) -> the strip: nation, tariff revenue, subsidies, exceptions, orders, trade value. */
/**
 * agreementsHtml(ag, tables) -> bible Screens s.7 Agreements panel: your treaties, pacts and unions with the tariff cut,
 * guarantees and alliances; tariff wars with rounds, relations and a truce button (truce { with }: AI partners accept at
 * relations >= -40); and the tariff-war risk line per partner ("X sells 14% of its exports to you: retaliation likely").
 */
/**
 * savingsHtml(list, tables) -> bible Screens s.7 "Best savings": the 5 road legs in your territory where a railway would
 * save most freight a year (worker detail `savings`), each with its main goods and a Plan railway button (the planner
 * picks the busiest leg of that state, usually this one).
 */
export function savingsHtml(list, tables, known = null) {
  if (!list) return `<div class="tr-block"><p class="tr-dim">${icon('timer')}Working out savings…</p></div>`;
  if (list.error) return `<div class="tr-block"><p class="tr-dim">${icon('warning')}${esc(list.error)}</p></div>`;
  const head = `<h3 class="tr-band">${icon('rail')}Best savings: railways</h3><p class="tr-dim">${icon('info')}Road legs inside your borders where a railway would save most freight a year, at today's flows and prices. New track also draws new traffic; the railway's own running costs are not taken off.</p>`;
  const need = (tables?.buildings?.rows?.find((r) => r.id === 'railway')?.unlockTechs ?? []).filter((x) => known && !known(x));
  const lock = need.length ? `<p class="tr-dim tn-warn">${icon('lock')}Build railways after researching ${need.map((x) => `<button type="button" class="lk" data-open="techtree" data-args='${esc(JSON.stringify({ tech: x }))}'>${icon('book', { size: 13 })}${esc(tables.techs?.rows?.find((r) => r.id === x)?.name ?? x)}</button>`).join(' and ')}.</p>` : '';
  if (!list.length) return `<div class="tr-block">${head}${lock}<p class="tr-dim">${icon('check')}No busy road legs left without track inside your borders.</p></div>`;
  return `<div class="tr-block">${head}${lock}<ol class="tr-ag tr-sv">${list.map((x) => `<li>${icon('coin')}<b class="num">${esc(money(x.perYear))}</b> a year · `
    + `${stateLink(x.from, stateName(tables, x.from))} – ${stateLink(x.to, stateName(tables, x.to))}`
    + ` <small>(${x.goods.map((g) => esc(goodName(tables, g))).join(', ')}; ${esc(num(x.routes, 0))} routes)</small>`
    + `<button type="button" class="sm" data-open="planner" data-args='${esc(JSON.stringify({ type: 'railway', state: x.from, plan: true }))}'>${icon('crane', { size: 13 })}Build railway</button></li>`).join('')}</ol></div>`;
}

export function agreementsHtml(ag, tables) {
  if (!ag) return `<div class="tr-block"><p class="tr-dim">${icon('timer')}Loading agreements…</p></div>`;
  if (ag.error) return `<div class="tr-block"><p class="tr-dim">${icon('warning')}${esc(ag.error)}</p></div>`;
  const nat = (x) => `<button type="button" class="lk" data-open="diplomacy" data-args='${esc(JSON.stringify({ nation: x }))}'>${icon('flag', { size: 13 })}${esc(nationName(tables, x))}</button>`;
  const rel = (v) => `<span class="num ${v < -10 ? 'tn-neg' : v >= 30 ? 'tn-pos' : ''}">${v > 0 ? '+' : ''}${esc(num(v, 0))}</span>`;
  const list = ag.list.length ? `<ul class="tr-ag">${ag.list.map((a) => `<li>${icon(a.kind ? 'diplomacy' : 'shield')}${nat(a.nation)}`
    + `${a.kind ? ` <b>${esc(a.kind)}</b>: tariffs cut ${esc(pct(a.cut))}` : ''}${a.ally ? ` · ${esc(a.ally)}` : ''} · relations ${rel(a.rel)}</li>`).join('')}</ul>`
    : `<p class="tr-dim">${icon('info')}No treaties, trade agreements or unions. Offer one on the Diplomacy screen.</p>`;
  const wars = ag.wars.length ? `<ul class="tr-ag">${ag.wars.map((x) => `<li class="tn-neg">${icon('barred-gate')}Tariff war with ${nat(x.with)}${x.good ? ` over ${esc(goodName(tables, x.good))}` : ''}`
    + ` · ${esc(num(x.rounds, 0))} round${x.rounds === 1 ? '' : 's'} · relations ${rel(x.rel)}`
    + `<button type="button" class="sm" data-truce="${esc(x.with)}"${x.rel < -40 ? ' disabled title="relations below −40: they will refuse"' : ' title="offer a truce"'}>${icon('diplomacy', { size: 13 })}Offer truce</button></li>`).join('')}</ul>`
    : `<p class="tr-dim">${icon('check')}No tariff wars.</p>`;
  const risk = ag.risk.length ? `<ul class="tr-ag">${ag.risk.map((r) => `<li class="tn-warn">${icon('warning')}${nat(r.nation)} sells <b>${esc(pct(r.share))}</b> of its exports to you${r.good ? `, mostly ${esc(goodName(tables, r.good))}` : ''}: raising tariffs or protecting its goods would likely start a tariff war</li>`).join('')}</ul>`
    : `<p class="tr-dim">${icon('check')}No partner sells more than ${esc(pct(ag.warShare ?? 0.1))} of its exports to you: tariff rises carry no war risk now.</p>`;
  return `<div class="tr-block"><h3 class="tr-band">${icon('diplomacy')}Agreements</h3>${list}</div>`
    + `<div class="tr-block"><h3 class="tr-band">${icon('barred-gate')}Tariff wars</h3>${wars}</div>`
    + `<div class="tr-block"><h3 class="tr-band">${icon('warning')}Retaliation risk</h3>${risk}</div>`;
}

export function summaryHtml(store, tables, me, rows) {
  const A = store.snap?.arrays ?? {}, nid = store.static?.ids?.nations?.[me];
  const exc = (store.lists?.exceptions ?? []).filter((e) => e.nation === nid).length;
  const ovs = (store.lists?.overrides ?? []).filter((o) => o.nation === nid).length;
  const val = (k) => rows.reduce((t, r) => t + (ok(r[k]) && ok(r.price) ? r[k] * r.price : 0), 0);
  const st = (ic, label, html, title = label) => `<span class="mk-stat" title="${esc(title)}">${icon(ic, { size: 16, label })}<small>${esc(label)}</small><b>${html}</b></span>`;
  return `<div class="mk-sum">${st('flag', 'Nation', esc(nationName(tables, nid)))}`
    + st('crate', 'Imports', `${esc(money(val('imports')))}<i>/wk</i>`, 'Σ imports × capital price, a week')
    + st('ship', 'Exports', `${esc(money(val('exports')))}<i>/wk</i>`, 'Σ exports × capital price, a week')
    // night 3: bible s.7 "trade balance --pos + / --neg −"
    + (() => {
      const bal = val('exports') - val('imports');
      const tn = Math.abs(bal) < 0.005 ? 'neutral' : bal > 0 ? 'pos' : 'neg';
      return st('trade', 'Balance', `<span class="tn tn-${tn}">${tn === 'neutral' ? '' : icon(bal > 0 ? 'up-arrow' : 'down-arrow')}${bal > 0 ? '+' : ''}${esc(money(bal))}<i>/wk</i></span>`, 'exports − imports, at capital prices, a week');
    })()
    + st('coin', 'Tariffs', ok(A.tariffWeek?.[me]) ? esc(money(A.tariffWeek[me])) : '—', 'tariff revenue this week')
    + st('push-arrow', 'Subsidies', ok(A.subsidyWeek?.[me]) ? esc(money(A.subsidyWeek[me])) : '—', 'export subsidies paid this week')
    + st('shield', 'Exceptions', esc(num(exc))) + st('padlocked-crate', 'Overrides', esc(num(ovs)), 'overrides in force') + `</div>`;
}

// ---------------------------------------------------------------- Overview tab (UI rework step 8): six composition treemaps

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

/** overviewHtml(model, loading) -> the Overview tab: three columns of two treemap panels. */
export function overviewHtml(m, loading = false) {
  const panel = (title, ic, items) => {
    const total = items.reduce((a, i) => a + i.value, 0);
    return `<section class="tr-ov"><h3>${icon(ic, { size: 15 })}${esc(title)}<small>${esc(money(total))} a week</small></h3>${treemap(items, { w: 210, h: 190, top: 5, fmt: money })}</section>`;
  };
  return `<div class="tr-ovgrid">${panel('Exports', 'ship', m.exports)}${panel('Surplus (made − used)', 'pallet', m.surplus)}${panel('Export partners', 'flag', m.expPartners)}`
    + `${panel('Imports', 'crate', m.imports)}${panel('Deficit (used − made)', 'basket', m.deficit)}${panel('Import partners', 'flag', m.impPartners)}</div>`
    + (loading ? `<p class="tr-note">${icon('timer')}Partners load from the live routes…</p>` : '');
}

// ---------------------------------------------------------------- browser part

const CSS = TABS_CSS + KIT_CSS + `
.mk-sum { display: flex; flex-wrap: wrap; row-gap: 3px; padding: 4px 6px; margin-bottom: 8px; font-size: 13px;
  background: linear-gradient(180deg, #0f171c, #18232a); border: 1px solid #4c4126; border-radius: 3px; box-shadow: inset 0 2px 5px #000b; }
.mk-stat { display: inline-flex; gap: 5px; align-items: center; padding: 0 8px; border-right: 1px solid #ffffff14; white-space: nowrap; }
.mk-stat:last-child { border-right: none; } .mk-stat .ic { color: var(--gold); }
.mk-stat small { color: var(--dim); font-size: 12px; } .mk-stat b { color: #f1e6c8; font-weight: 600; } .mk-stat b i { color: var(--dim); font-weight: 400; font-size: 11px; }
.vtabs .chip.lock { font-size: 10px; padding: 0 4px; }
/* the screen's own class is also the shell's building type row (theme.css .tr): undo that grid */
section.tr { display: block; min-height: 0; padding: 0; margin: 0; background: none; border-left: 0; position: static; container-type: normal; }
section.tr:hover { background: none; }
.tr-body { overflow-x: auto; }
.tr-ovgrid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; } .tr-ov { border: 1px solid #6f603866; border-radius: 4px; background: #0003; min-width: 0; }
.tr-ov h3 { display: flex; gap: 6px; align-items: center; margin: 0; padding: 4px 8px; font: 700 14px var(--title); font-variant: small-caps; color: var(--gold-hi); background: linear-gradient(90deg, #4a3a18, #2a2310); border-bottom: 1px solid var(--gold-lo); } .tr-ov h3 small { margin-left: auto; font: 12px var(--serif); color: var(--dim); }
.tr-ov .tm { display: flex; gap: 10px; padding: 8px; align-items: flex-start; } .tr-ov .tm-lg { min-width: 0; flex: 1; }
.tr table.kt { border-spacing: 0 3px; }
.tr table.kt thead th { top: 0; text-align: center; background: linear-gradient(180deg, #404c53, #1b252b); border-bottom: 1px solid #6f6038; }
.tr table.kt thead th .ic { color: var(--gold-hi); filter: drop-shadow(0 1px 1px #000); }
.tr table.kt tbody tr { background: linear-gradient(180deg, #3a5568 0%, #49565f 50%, #404b53 100%); box-shadow: inset 0 1px 0 #ffffff26, inset 0 -1px 0 #0008, 0 1px 2px #000a; }
.tr table.kt tbody tr:hover { background: linear-gradient(180deg, #46667c 0%, #34505f 50%, #49565f 100%); }
.tr table.kt tbody td { padding: 3px 7px; height: 40px; vertical-align: middle; }
.tr table.kt tbody td:first-child { border-left: 3px solid var(--gold-lo); }
.tr table.kt tr.sel, .tr table.kt tr.opened { box-shadow: inset 0 0 0 1px var(--gold), 0 1px 3px #000c; }
.tr table.kt tr.tr-sub { background: linear-gradient(180deg, #4b6273, #3a5061 60%, #30454f); }
.tr table.kt tr.tr-sub td { height: 30px; font-size: 12.5px; } .tr table.kt tr.tr-sub td:first-child { border-left: none; padding-left: 44px; box-shadow: inset 36px 0 0 #1a242b; }
.tr table.kt td.n { text-align: right; }
.tr-g1 { display: flex; align-items: center; gap: 4px; }
.tr table.tr-routes td:last-child { white-space: normal; min-width: 170px; font-size: 12.5px; line-height: 1.2; }
.tr-goods tr.tr-row { cursor: pointer; }
.tr-exp { width: 20px; height: 26px; padding: 0; justify-content: center; background: none; border: none; box-shadow: none; color: var(--gold); font-size: 10px; }
.tr-exp:hover:not([disabled]) { background: #ffffff12; }
.tr-g { display: inline-flex; gap: 7px; align-items: center; } .tr-g .ic { filter: drop-shadow(0 2px 2px #000c); } .tr-g a.lk { font-size: 14.5px; font-weight: 600; text-shadow: 0 1px 2px #000; }
.tr-w { display: inline-flex; gap: 6px; align-items: center; } .tr-w b { color: var(--gold); font-size: 10px; }
/* night 3: at 1280 px the routes table ran 45 px past its scroller and cut the move column; let the ends and modes wrap */
.tr table.tr-routes td:nth-child(2) { white-space: normal; } .tr table.tr-routes .tr-w { flex-wrap: wrap; row-gap: 0; }
.tr table.tr-routes td:nth-child(3) { white-space: normal; max-width: 48px; }
.tr-fb { display: block; height: 4px; margin-top: 2px; border-radius: 2px; background: #0000005a; overflow: hidden; }
.tr-fb i { display: block; height: 100%; } .tr-fb i.in { background: var(--info); } .tr-fb i.out { background: var(--fame); }
.tr-acts { display: inline-flex; gap: 4px; } .rbtn.on { border-color: var(--gold-hi); background: radial-gradient(circle at 50% 35%, #f3d98c, #c39a3e 50%, #6a4b16); color: #2a1a05; opacity: 1; }
.tr-block { padding: 0 0 10px; margin-bottom: 10px; max-width: 980px; border: 1px solid #4c4126; border-radius: 3px; background: #0000002e; box-shadow: inset 0 1px 4px #0008; }
.tr-block > *:not(.tr-band):not(table) { margin-left: 12px; margin-right: 12px; }
.tr-band { margin: 0 0 8px; padding: 5px 8px; text-align: center; font: 17px var(--serif); font-variant: normal; letter-spacing: 0; color: #c9bfa5; display: flex; gap: 6px; justify-content: center; align-items: center;
  background: linear-gradient(180deg, #3d4e5a, #3d4850); border-bottom: 2px solid #6f6038; box-shadow: 0 2px 4px #0008; }
.tr-levels { display: flex; gap: 6px; flex-wrap: wrap; margin: 4px 0 8px; } .tr-levels button { flex: 1; justify-content: center; padding: 8px; font-size: 15px; }
.tr-kv { display: flex; gap: 6px; align-items: center; padding: 4px 0; border-bottom: 1px solid #ffffff0d; } .tr-kv > :nth-child(2) { flex: 1; color: var(--dim); }
.tr-exl { list-style: none; padding: 0; display: flex; flex-direction: column; gap: 3px; }
.tr-exl li { display: flex; gap: 8px; align-items: center; padding: 3px 8px; background: linear-gradient(180deg, #3a5568, #404b53); border-radius: 2px; } .tr-exl li a.lk { flex: 1; }
.tr-dim { color: var(--dim); display: flex; gap: 5px; align-items: center; }
.tr-fr, .tr-mg { display: block; font-size: 11px; color: var(--dim); font-weight: 400; white-space: normal; }
.tr-mg.tn-pos { color: var(--pos); } .tr-mg.tn-neg { color: var(--neg); }
.tr-ag { list-style: none; padding: 0; margin: 4px 0; display: grid; gap: 4px; font-size: 13px; } .tr-ag li { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; } .tr-ag .sm { margin-left: auto; }
.tr-form { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.tr-form label { display: inline-flex; gap: 4px; align-items: center; color: var(--dim); }
.tr-form select, .tr-form input { font: 13.5px var(--serif); background: #0c1317; color: var(--ink); border: 1px solid #4c4126; border-radius: 2px; padding: 3px 5px; box-shadow: inset 0 2px 4px #000a; }
.tr-form input { width: 64px; }
button.sm { padding: 2px 7px; font-size: 12px; }
.tr-pv { display: flex; gap: 6px; align-items: center; padding: 2px 0; } .tr-pv span { flex: 1; }
.tr-mk { display: inline-flex; gap: 3px; align-items: center; } .tr-bt { position: relative; width: 30px; height: 30px; padding: 0; justify-content: center; border-radius: 50%; border: 1px solid #6f6038; background: radial-gradient(circle at 50% 35%, #3b4a52, #1a242a); box-shadow: none; }
.tr-bt.none { opacity: .5; } .tr-bt:hover:not([disabled]) { border-color: var(--gold-hi); opacity: 1; } .tr-bt b { position: absolute; right: -4px; bottom: -3px; font: 600 10px var(--serif); padding: 0 3px; border-radius: 7px; color: #1c1407; background: #e0bf6a; }
.tr-bt.rt { border-radius: 3px; width: 26px; height: 24px; }
.tr-note { color: var(--dim); display: flex; gap: 5px; align-items: center; margin: 4px 0; font-style: italic; }
.tr-seg { display: flex; gap: 4px; margin: 2px 0 6px; }
.tr-seg button.on { border-color: var(--gold); box-shadow: inset 0 0 0 1px var(--gold); font-weight: 600; }
`;
function injectCss(key, css) {
  if (typeof document === 'undefined' || document.getElementById(key)) return;
  const st = document.createElement('style'); st.id = key; st.textContent = css; document.head.append(st);
}

let el = null, ctxR = null, tab = 'overview', good = null, level = null, levelWeek = -1, flows = null, flowsWeek = -1,
  reasonMap = new Map(), reasonWeek = -99, busy = false, note = '', ovCost = null, ovWeek = -1, agData = null, agWeek = -1, svData = null, svWeek = -1;
const expanded = new Set();
let allRoutes = false;   // Routes tab: false = only routes touching me (default), true = the continent's largest

async function fetchFor(force = false) {
  if (!el || busy) return;
  const store = ctxR.store, ids = store.static.ids, w = store.week;
  const jobs = [];
  if (tab === 'tariff' && (force || w - levelWeek >= 4 || level == null)) {
    const g = ids.goods.find((x) => !(ids.services ?? []).includes(x)) ?? ids.goods[0];
    jobs.push(ctxR.detail('explain', `tariff:${ctxR.meId}:${g}`).then((e) => { level = levelOf(e) ?? level; levelWeek = w; }).catch(() => { levelWeek = w; }));
  }
  if (tab === 'routes' || tab === 'overview' || (tab === 'goods' && expanded.size)) {
    const fj = (force || flowsWeek !== w) ? ctxR.detail('overlay', 'flows', {}).then((f) => { flows = f; flowsWeek = w; }).catch((e) => { flows = { error: e.message }; flowsWeek = w; }) : Promise.resolve();
    jobs.push(fj);
    // night 3: the latest 200 trade records reach back only a week or two, so the big long-running routes all read
    // "no record". Ask per shown good (the target filter keeps each good's own 200 records), then merge.
    if (tab !== 'overview' && (force || w - reasonWeek >= 4)) {
      jobs.push(fj.then(() => {
        const st = ctxR.store.static, arr = flows?.arrows ?? [];
        const shown = allRoutes ? arr.slice(0, ROUTES_SHOWN) : arr.filter(ownRoute(ctxR.store, ctxR.me)).slice(0, ROUTES_SHOWN);
        // one query per shown route (where + good filter, newest record only): trade writes ~4,000 reasons a week
        return Promise.all(shown.map((a) => ctxR.detail('reasons', null, { kinds: ['trade'], target: { type: 'good', id: a.good },
          where: { from: endId(st, a.src), to: endId(st, a.dst) }, limit: 1 }).catch(() => [])));
      }).then((rs) => { reasonMap = routeReasonMap(rs.flat()); reasonWeek = w; }).catch(() => { reasonWeek = w; }));
    }
  }
  if (tab === 'savings' && (force || w - svWeek >= 4)) {
    jobs.push(ctxR.detail('savings', null, {}).then((s) => { svData = s; svWeek = w; }).catch((e) => { svData = { error: e.message }; svWeek = w; }));
  }
  if (tab === 'agreements' && (force || w - agWeek >= 4)) {
    jobs.push(ctxR.detail('agreements', null, {}).then((a) => { agData = a; agWeek = w; }).catch((e) => { agData = { error: e.message }; agWeek = w; }));
  }
  if (tab === 'overrides' && (force || ovWeek !== w)) {   // guarantee payments last week, by good (bible s.7 "cost a week each")
    jobs.push(ctxR.detail('reasons', null, { kinds: ['finance'], acts: ['guarantee'], actor: { id: ctxR.meId }, from: w - 1, limit: 200 }).then((r) => {
      const m = new Map(); let all = 0;
      for (const x of r) { const g = x.target?.id; m.set(g, (m.get(g) ?? 0) + (x.amount ?? 0)); all += x.amount ?? 0; }
      m.set('*', all); ovCost = m; ovWeek = w;
    }).catch(() => { ovWeek = w; }));
  }
  if (!jobs.length) return;
  busy = true;
  try { await Promise.all(jobs); } finally { busy = false; }
  drawBody();
}

function drawBody() {
  if (!el || !ctxR.store.snap) return;
  const { store, tables, me } = ctxR;
  el.querySelector('.tr-sumbox').innerHTML = summaryHtml(store, tables, me, byGoodModel(store, tables, me));
  const body = el.querySelector('.tr-body');
  switch (tab) {
    case 'overview': body.innerHTML = overviewHtml(overviewModel(store, tables, me, flows), !flows); break;
    case 'goods': body.innerHTML = `<p class="tr-note">${icon('info')}▶ opens your largest live routes in that good; the round buttons set a tariff exception (a preview comes first).</p>${byGoodHtml(byGoodModel(store, tables, me), good, { expanded, flows, store, tables, sort: trSort })}`; break;
    case 'routes': body.innerHTML = (good
      ? `<p class="tr-note tr-ctx">${icon(`g-${good}`, { size: 22 })}Routes carrying <b>${esc(goodName(tables, good))}</b> (largest ${ROUTES_SHOWN}).<button type="button" class="sm" data-allgoods>${icon('cross', { size: 12 })}Show every good</button></p>`
      : `<p class="tr-note">${icon('info')}The ${ROUTES_SHOWN} largest live routes by flow × landed cost${allRoutes ? ' on the continent' : ' that touch your states or your traders'}. Row text: the traders' latest recorded move.</p>`)
      + `<p class="tr-seg" role="group" aria-label="Which routes"><button type="button" class="sm${allRoutes ? '' : ' on'}" data-rscope="mine">${icon('flag', { size: 12 })}Yours</button><button type="button" class="sm${allRoutes ? ' on' : ''}" data-rscope="all">${icon('trade', { size: 12 })}All</button></p>`
      + routesHtml(store, tables, flows, reasonMap, { good, only: allRoutes ? null : ownRoute(store, me), me, sort: rtSort }); break;
    case 'tariff': body.innerHTML = tariffHtml(store, tables, me, level); break;
    case 'overrides': {   // only the list: the form is drawn once (drawTab) so a weekly update never wipes what was typed
      const list = el.querySelector('.tr-ovlist');
      if (list) list.innerHTML = overridesListHtml(store, tables, me, ovCost, ovSort);
      return;
    }
    case 'savings': body.innerHTML = savingsHtml(svData, tables, knownFn(store, me)); break;
    case 'agreements': body.innerHTML = agreementsHtml(agData, tables); break;
    default: break;
  }
  if (note) body.insertAdjacentHTML('afterbegin', `<p class="tr-note">${icon('check')}${esc(note)}</p>`);
}

function drawTab() {
  for (const b of el.querySelectorAll('[data-tab]')) b.classList.toggle('on', b.dataset.tab === tab);
  const body = el.querySelector('.tr-body');
  if (tab === 'overrides') {
    const { store, tables, me } = ctxR;
    body.innerHTML = `${note ? `<p class="tr-note">${icon('check')}${esc(note)}</p>` : ''}<div class="tr-ovlist">${overridesListHtml(store, tables, me, ovCost, ovSort)}</div>${overrideFormHtml(store, tables, me, { good, state: ctxR.args?.state ?? null, kind: ctxR.args?.kind ?? null })}`;
    return;
  }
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

let rtSort = { key: null, dir: -1 }, ovSort = { key: null, dir: -1 };
let trSort = { key: null, dir: -1 }, lastOrder = null, offOrder = null;
function onClick(e) {
  if (e.target.closest('[data-allgoods]')) { good = null; drawBody(); return; }
  const rs = e.target.closest('[data-rscope]');
  if (rs) { allRoutes = rs.dataset.rscope === 'all'; drawBody(); fetchFor(true); return; }
  const tr = e.target.closest('[data-truce]');
  if (tr && !tr.disabled) { lastOrder = ctxR.send({ kind: 'truce', args: { with: tr.dataset.truce } }); note = `Truce offered to ${nationName(ctxR.tables, tr.dataset.truce)}.`; agWeek = -99; drawBody(); fetchFor(true); return; }
  if (e.target.closest('[data-open]')) return;   // the shell opens linked panels (Back works)
  const so = e.target.closest('[data-sort-scope="trade"]');
  if (so) { trSort = nextSort(trSort, so.dataset.sort, !['g', 'x'].includes(so.dataset.sort)); drawBody(); return; }
  const sr = e.target.closest('[data-sort-scope="trade-routes"]');
  if (sr) { rtSort = nextSort(rtSort, sr.dataset.sort, !['g', 'w', 'n'].includes(sr.dataset.sort)); drawBody(); return; }
  const sv = e.target.closest('[data-sort-scope="trade-orders"]');
  if (sv) { ovSort = nextSort(ovSort, sv.dataset.sort, !['k', 'w'].includes(sv.dataset.sort)); drawBody(); return; }
  const xp = e.target.closest('[data-exp]');
  if (xp) { const g = xp.dataset.exp; if (expanded.has(g)) expanded.delete(g); else expanded.add(g); drawBody(); fetchFor(false); return; }
  if (e.target.closest('[data-mk]')) { ctxR.open('market'); return; }
  const rw = e.target.closest('tr.tr-row[data-key]');   // a click anywhere on a By-good row opens/closes its routes
  if (rw && !e.target.closest('button, a, input, select, [data-explain]')) { const g = rw.dataset.key; if (expanded.has(g)) expanded.delete(g); else expanded.add(g); drawBody(); fetchFor(false); return; }
  const t = e.target.closest('[data-tab]');
  if (t) { tab = t.dataset.tab; note = ''; ctxR.bus.emit('open', { screen: 'trade', tab }); drawTab(); fetchFor(true); return; }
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
  if (c) { lastOrder = ctxR.send({ kind: 'override', args: { cancel: Number(c.dataset.cancel) } }); note = 'Cancellation submitted: the override ends when the next week runs.'; drawTab(); return; }
  const a = e.target.closest('[data-act="override"]');
  if (a) {
    const f = {};
    for (const inp of el.querySelectorAll('[data-f]')) f[inp.dataset.f] = inp.value;
    const args = overrideArgs(f);
    if (args.error) { note = `Not sent: ${args.error}.`; drawTab(); return; }
    confirmOrder(ctxR, args).then((ok) => {
      if (!ok || !el) return;
      lastOrder = ctxR.send({ kind: 'override', args });
      note = `Submitted: ${orderLabel({ kind: 'override', args }, ctxR.tables)} for ${args.weeks} weeks. It takes effect when the next week runs.`;
      drawTab();
    });
  }
}

export function captureVisit() { return { tab, good, sort: trSort, expanded: [...expanded] }; }
export function restoreVisit(v) {
  if (!v) return;
  tab = v.tab ?? tab; good = v.good ?? null; trSort = v.sort ?? trSort;
  expanded.clear(); for (const g of v.expanded ?? []) expanded.add(g);
  if (el && ctxR?.store?.snap) { drawTab(); fetchFor(true); }
}

export function mount(target, ctx) {
  injectCss('css-trade', CSS + SORT_CSS);
  el = target; ctxR = ctx; note = ''; flows = null; flowsWeek = -1; reasonWeek = -99;
  tab = TABS.some((x) => x.id === ctx.args?.tab) ? ctx.args.tab : (ctx.args?.good ? 'goods' : tab);
  good = ctx.args?.good ?? null;
  el.innerHTML = `<section class="tr" data-screen="trade">
    <nav class="vtabs" role="tablist"><button type="button" role="tab" data-mk title="Go to the goods market">Market</button>${TABS.map((x) => `<button type="button" role="tab" data-tab="${x.id}"${''}>${esc(x.label)}${''}</button>`).join('')}</nav>
    <div class="tr-sumbox"></div>
    <div class="tr-body"></div></section>`;
  el.addEventListener('click', onClick);
  offOrder = ctx.bus?.on?.('order', (o) => {   // the note follows the order: submitted -> accepted / rejected
    if (!el || o.id !== lastOrder || o.status === 'submitted') return;
    note = o.text; if (tab === 'overrides') drawTab(); else drawBody();
  });
  if (ctx.store.snap) { drawTab(); fetchFor(true); }
  if (good) requestAnimationFrame?.(() => el?.querySelector(`tr[data-key="${CSS_ESC(good)}"]`)?.scrollIntoView({ block: 'center' }));
}
const CSS_ESC = (s) => String(s).replace(/["\\]/g, '\\$&');

export function update(snap, ctx) {
  if (!el) return;
  ctxR = { ...ctxR, ...ctx };
  if (!el.querySelector('.tr-body').innerHTML) drawTab(); else drawBody();
  fetchFor(false);
}

export function unmount() {
  el?.removeEventListener('click', onClick);
  offOrder?.(); offOrder = null;
  el = null;
}

