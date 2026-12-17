// Trade (P9 U6; specs/P9-screens.md s.8 T6). Tabs: By good, Routes (20 largest by flow × landed cost, from the worker's
// Flows overlay), Tariff panel, Overrides, Best savings (P6/P7: locked), Agreements (P5: locked).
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

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { value, notYet, lockChip, chip } from '../kit/chips.js';
import { pct, num, ok, money } from '../kit/fmt.js';
import { table } from '../kit/table.js';
import { reasonText } from '../kit/reasons.js';
import { priceCell, priceId, goodName, stateName, nationName, goodLink, stateLink, openLink, KIT_CSS } from '../kit/pricetip.js';
import { TABS_CSS } from './market.js';

export const id = 'trade';

export const TABS = Object.freeze([
  { id: 'goods', label: 'By good', icon: 'market' },
  { id: 'routes', label: 'Routes', icon: 'trade' },
  { id: 'tariff', label: 'Tariff', icon: 'tax' },
  { id: 'overrides', label: 'Overrides', icon: 'shield' },
  { id: 'savings', label: 'Best savings', icon: 'rail' },
  { id: 'agreements', label: 'Agreements', icon: 'diplomacy' },
]);

/** Exception kinds (core/trade/tariffs.js EXCEPTION) with their icons (s.6 icons: shield, push-arrow, barred-gate). */
export const EXC = Object.freeze([
  { kind: 'protect', label: 'Protect (+25 points)', icon: 'shield' },
  { kind: 'subsidise', label: 'Subsidise exports (10%)', icon: 'push-arrow' },
  { kind: 'embargo', label: 'Embargo', icon: 'barred-gate' },
]);
const EXC_ICON = Object.fromEntries(EXC.map((e) => [e.kind, e.icon]));

/** Tariff law steps (core/trade/tariffs.js TARIFF_LEVELS / TARIFF_LAW_IDS order). */
export const LEVELS = Object.freeze([
  { level: 0, rate: 0, label: 'Free trade' }, { level: 1, rate: 0.10, label: 'Moderate' }, { level: 2, rate: 0.25, label: 'Protectionist' },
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
  const rows = (pv?.lines ?? []).map((l) => `<div class="tr-pv">${icon(l.icon ?? 'info')}<span>${esc(l.label)}</span>${value(l.value, l.unit ?? 'money')}</div>`).join('');
  return `<p>${icon(EXC_ICON[kind] ?? 'shield')}<b>${esc(kind)}</b> on ${esc(good)}: first-order effect on the largest route in, at today's prices.</p>`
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
export function byGoodHtml(rows, selected = null, { expanded = new Set(), flows = null, store = null, tables = null } = {}) {
  const topI = Math.max(0, ...rows.map((r) => (ok(r.imports) ? r.imports : 0))), topE = Math.max(0, ...rows.map((r) => (ok(r.exports) ? r.exports : 0)));
  const out = [];
  for (const r of rows) {
    const open = expanded.has(r.gid);
    out.push({ key: r.gid, cls: `tr-row${r.gid === selected ? ' sel' : ''}${open ? ' opened' : ''}`, cells: {
      g: `<span class="tr-g1"><button type="button" class="tr-exp" data-exp="${esc(r.gid)}" aria-expanded="${open}" title="${open ? 'fold' : 'show'} its routes"><b>${open ? '▼' : '▶'}</b></button>${gName(r.gid, r.name)}</span>`,
      p: priceCell(r.price, r.last, { explain: r.explainPrice }),
      i: `${value(r.imports, 'qty', { icon: 'crate' })}${flowBar(r.imports, topI, 'in')}`,
      e: `${value(r.exports, 'qty', { icon: 'ship' })}${flowBar(r.exports, topE, 'out')}`,
      x: r.exception ? `<span class="chip tn tn-info" data-explain="${esc(r.explainTariff ?? '')}" tabindex="0">${icon(EXC_ICON[r.exception] ?? 'shield')}${esc(r.exception)}</span>`
        : `<span class="num" data-explain="${esc(r.explainTariff ?? '')}" tabindex="0">${icon('tax')}national rate</span>`,
      a: `<span class="tr-acts">${EXC.map((x) => `<button type="button" class="rbtn${r.exception === x.kind ? ' on' : ''}" data-exc="${x.kind}" data-good="${esc(r.gid)}" title="${esc(x.label)} (preview first)"${r.exception === x.kind ? ' disabled' : ''}>${icon(x.icon, { size: 15, label: x.kind })}</button>`).join('')}`
        + (r.exception ? `<button type="button" class="rbtn" data-exc="" data-good="${esc(r.gid)}" title="remove the exception">${icon('cross', { size: 13, label: 'remove' })}</button>` : '') + '</span>',
    } });
    if (!open) continue;
    const st = store?.static;
    const arrows = (flows?.arrows ?? []).filter((x) => x.good === r.gid).slice(0, 5);
    if (!flows) out.push({ cls: 'tr-sub none', cells: { g: `<span class="tr-dim">${icon('timer')}reading routes…</span>` } });
    else if (!arrows.length) out.push({ cls: 'tr-sub none', cells: { g: `<span class="tr-dim">${icon('info')}no live route for this good</span>` } });
    for (const x of arrows) out.push({ cls: 'tr-sub', cells: {
      g: `<span class="tr-w">${endLink(st, tables, x.src)}<b>▶</b>${endLink(st, tables, x.dst)}</span>`,
      p: `${value(x.value, 'money')}<small class="tr-dim"> value/wk</small>`, i: value(x.flow, 'qty', { icon: 'crate' }), e: x.sea ? `<span class="num">${icon('ship')}by sea</span>` : '',
    } });
  }
  return table({ cols: [{ key: 'g', label: 'Good', icon: 'market' }, { key: 'p', label: 'Price at capital', icon: 'coin' },
    { key: 'i', label: 'Imports a week', icon: 'crate', num: true }, { key: 'e', label: 'Exports a week', icon: 'ship', num: true },
    { key: 'x', label: 'Tariff / exception', icon: 'tax' }, { key: 'a', label: 'Set an exception (preview first)', icon: 'shield' }],
  rows: out, cls: 'tr-goods', iconHead: true });
}

/** endName(static, tables, x) -> state name, or the overseas region name for region ends (x < 0: region −1 − x). */
export function endName(st, tables, x) {
  if (x < 0) { const rid = st?.regions?.[-1 - x]; return tables?.overseas_regions?.rows?.find((r) => r.id === rid)?.name ?? rid ?? 'overseas'; }
  return stateName(tables, st?.ids?.states?.[x]);
}
const endId = (st, x) => (x < 0 ? st?.regions?.[-1 - x] : st?.ids?.states?.[x]);
/** endLink(static, tables, x) -> the end's name as a link: a state opens its panel, an overseas region the Overseas screen. */
export function endLink(st, tables, x) {
  const name = endName(st, tables, x), id = endId(st, x);
  if (id == null) return esc(name);
  return x < 0 ? openLink('overseas', { region: id }, `${icon('overseas', { size: 13 })}${esc(name)}`, { title: `open ${name}` }) : stateLink(id, name);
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
export function routesHtml(store, tables, flows, reasonMap = new Map()) {
  if (!flows) return `<p class="na">${icon('timer')}loading…</p>`;
  if (flows.error) return `<p>${notYet()} <small>${esc(flows.error)}</small></p>`;
  const st = store.static, byKey = new Map((store.snap?.trade?.routes ?? []).map((r) => [String(r.key), r]));
  const arrows = (flows.arrows ?? []).slice(0, ROUTES_SHOWN);
  const nameCtx = { name: (type, idv) => (type === 'good' ? goodName(tables, idv) : type === 'trader' || type === 'nation' ? nationName(tables, idv) : stateName(tables, idv)) };
  return table({ cols: [{ key: 'g', label: 'Good', icon: 'market' }, { key: 'w', label: 'From → to', icon: 'trade' }, { key: 'm', label: 'By', icon: 'wagon' },
    { key: 'f', label: 'Flow a week', icon: 'crate', num: true }, { key: 'l', label: 'Landed cost', icon: 'coin', num: true },
    { key: 'v', label: 'Value a week', icon: 'coin', num: true }, { key: 'n', label: 'Traders', icon: 'flag' }, { key: 't', label: 'Latest move', icon: 'log' }],
  rows: arrows.map((a) => {
    const r = byKey.get(String(a.key)) ?? {};
    const rec = reasonMap.get(`${a.good}|${endId(st, a.src)}|${endId(st, a.dst)}`);
    const rt = rec ? reasonText(rec, nameCtx) : null;
    const modes = (r.modes ?? []).map((md) => icon(md === 'road' ? 'road' : md === 'sea' || md === 'coast' ? 'ship' : md, { label: md })).join('') || (a.sea ? icon('ship') : '');
    return { key: String(a.key), cells: {
      g: gName(a.good, goodName(tables, a.good)), w: `<span class="tr-w">${endLink(st, tables, a.src)}<b>▶</b>${endLink(st, tables, a.dst)}</span>`, m: modes || `<span>${icon('info')}—</span>`,
      f: value(a.flow, 'qty', { icon: 'crate' }), l: value(r.landed, 'money', { explain: a.dst >= 0 ? priceId(endId(st, a.dst), a.good) : null }),
      v: value(a.value, 'money'), n: r.nation != null ? openLink('diplomacy', { nation: st.ids.nations[r.nation] }, `${icon('flag')}${esc(nationName(tables, st.ids.nations[r.nation]))}`) : '',
      t: rt ? `<span class="tn tn-${rt.tone}">${icon(rt.icon)}${esc(rt.text)}</span>` : `<span class="tr-dim">${icon('info')}no record in the ring yet</span>`,
    } };
  }), empty: 'No live routes this week', cls: 'tr-routes', iconHead: true });
}

/** tariffHtml(store, tables, me, level) -> the tariff panel (level buttons, revenue, exceptions count). */
export function tariffHtml(store, tables, me, level) {
  const A = store.snap?.arrays ?? {}, nid = store.static?.ids?.nations?.[me];
  const exc = (store.lists?.exceptions ?? []).filter((e) => e.nation === nid);
  return `<div class="tr-block"><h3 class="tr-band">${icon('tax')}National tariff</h3>
    <div class="tr-levels" role="group" aria-label="tariff level">${LEVELS.map((x) => `<button type="button" data-level="${x.level}"${level === x.level ? ' class="on" aria-pressed="true"' : ''}>${icon(level === x.level ? 'check' : 'tax')}${esc(x.label)} ${esc(pct(x.rate))}</button>`).join('')}</div>
    ${level == null ? `<p>${icon('timer')}reading the current level…</p>` : ''}
    <p class="tr-dim">${icon('info')}Charged on the border value (source price + freight before the border). Phase 5 moves this behind the tariff law.</p>
    <div class="tr-kv">${icon('coin')}<span>Tariff revenue this week</span>${value(A.tariffWeek?.[me], 'money', { icon: 'treasury' })}</div>
    <div class="tr-kv">${icon('push-arrow')}<span>Export subsidies paid this week</span>${value(A.subsidyWeek?.[me], 'money', { icon: 'treasury' })}</div>
    <div class="tr-kv">${icon('shield')}<span>Exceptions in force</span><span class="num count">${num(exc.length)}</span></div>
    ${exc.length ? `<ul class="tr-exl">${exc.map((e) => `<li>${icon(`g-${e.good}`, { size: 24 })}${goodLink(e.good, goodName(tables, e.good))}<span class="chip tn tn-info">${icon(EXC_ICON[e.kind] ?? 'shield')}${esc(e.kind)}</span><button type="button" class="rbtn" data-exc="" data-good="${esc(e.good)}" title="remove the exception">${icon('cross', { size: 13, label: 'remove' })}</button></li>`).join('')}</ul>` : ''}</div>`;
}

const OV_ICON = { embargo: 'barred-gate', export_ban: 'crossed-export', guarantee: 'padlocked-crate', close_leg: 'cross' };

/** overridesListHtml(store, tables, me) -> own overrides in force (weeks left; cancel by list index). */
export function overridesListHtml(store, tables, me) {
  const ids = store.static?.ids ?? {}, nid = ids.nations?.[me], week = store.week ?? 0;
  const list = store.lists?.overrides ?? [];
  const rows = [];
  list.forEach((o, i) => {
    if (o.nation !== nid) return;
    const left = (o.until ?? week) - week;
    const what = o.kind === 'embargo' ? `${nationName(tables, o.target)}${o.good ? `: ${goodName(tables, o.good)}` : ': all goods'}`
      : o.kind === 'close_leg' ? `leg ${o.leg}` : `${o.good ? goodName(tables, o.good) : 'all goods'}${o.state ? ` in ${stateName(tables, o.state)}` : ''}`;
    const whatHtml = o.kind === 'embargo' || o.kind === 'close_leg' ? esc(what)
      : `${o.good ? goodLink(o.good, goodName(tables, o.good), { icon: true }) : 'all goods'}${o.state ? ` in ${stateLink(o.state, stateName(tables, o.state))}` : ''}`;
    rows.push({ key: String(i), cells: {
      k: `${icon(OV_ICON[o.kind] ?? 'shield')}${esc(o.kind.replace('_', ' '))}`, w: whatHtml,
      l: left <= 2 ? chip('warn', `${num(left)} wk left`, { icon: 'timer' }) : `<span class="num">${icon('timer')}${esc(num(left))} wk</span>`,
      c: `<button type="button" class="rbtn" data-cancel="${i}" title="cancel this order">${icon('cross', { size: 13, label: 'cancel' })}</button>` } });
  });
  return `<div class="tr-block"><h3 class="tr-band">${icon('shield')}Your overrides</h3>${table({ cols: [{ key: 'k', label: 'Order', icon: 'shield' }, { key: 'w', label: 'On', icon: 'market' },
    { key: 'l', label: 'Left', icon: 'timer' }, { key: 'c', label: '', icon: 'cross' }], rows, empty: 'No overrides in force' })}</div>`;
}

/** overrideFormHtml(store, tables, me) -> the new-order form (drawn once per tab visit: weekly updates never wipe it). */
export function overrideFormHtml(store, tables, me) {
  const st = store.static, ids = st?.ids ?? {}, nid = ids.nations?.[me];
  const svc = new Set(ids.services ?? []);
  const goods = (ids.goods ?? []).filter((g) => !svc.has(g));
  const mine = own(store, me);
  const opt = (v, t, sel = false) => `<option value="${esc(v)}"${sel ? ' selected' : ''}>${esc(t)}</option>`;
  const legs = (st?.legs ?? []).filter((l) => mine.includes(l.from) || mine.includes(l.to));
  const form = `<div class="tr-form">
    <label>${icon('shield')}Order <select data-f="kind">${opt('export_ban', 'Ban export', true)}${opt('guarantee', 'Guarantee supply')}${opt('embargo', 'Embargo a nation')}${opt('close_leg', 'Close a leg')}</select></label>
    <label>${icon('market')}Good <select data-f="good">${opt('', 'all goods (export ban, embargo)')}${goods.map((g) => opt(g, goodName(tables, g))).join('')}</select></label>
    <label>${icon('state')}State <select data-f="state">${opt('', 'whole nation')}${mine.map((s) => opt(ids.states[s], stateName(tables, ids.states[s]))).join('')}</select></label>
    <label>${icon('flag')}Nation <select data-f="target">${(ids.nations ?? []).filter((x) => x !== nid).map((x) => opt(x, nationName(tables, x))).join('')}</select></label>
    <label>${icon('road')}Leg <select data-f="leg">${legs.map((l) => opt(l.id, l.id)).join('') || opt('', 'none of yours')}</select></label>
    <label>${icon('timer')}Weeks <input type="number" data-f="weeks" min="1" max="${OVERRIDE_WEEKS}" step="1" value="${OVERRIDE_WEEKS}"></label>
    <button type="button" data-act="override">${icon('check')}Give the order</button></div>
    <p class="tr-dim">${icon('info')}Guarantee needs a state and a good; embargo needs a nation; close a leg needs a leg. Orders last up to ${OVERRIDE_WEEKS} weeks; re-issuing renews.</p>`;
  return `<div class="tr-block"><h3 class="tr-band">${icon('check')}New order</h3>${form}</div>`;
}

export const overridesHtml = (store, tables, me) => overridesListHtml(store, tables, me) + overrideFormHtml(store, tables, me);

/** overrideArgs(form) -> override command args from the form values, or { error } (mirrors the handler's needs). */
export function overrideArgs(f) {
  const weeks = Math.round(Number(f.weeks));
  if (!(weeks >= 1 && weeks <= OVERRIDE_WEEKS)) return { error: `weeks must be 1 to ${OVERRIDE_WEEKS}` };
  switch (f.kind) {
    case 'export_ban': return { kind: 'export_ban', good: f.good || null, state: f.state || null, weeks };
    case 'guarantee': return f.state && f.good ? { kind: 'guarantee', state: f.state, good: f.good, weeks } : { error: 'a guarantee needs a state and a good' };
    case 'embargo': return f.target ? { kind: 'embargo', target: f.target, good: f.good || null, weeks } : { error: 'an embargo needs a nation' };
    case 'close_leg': return f.leg ? { kind: 'close_leg', leg: f.leg, weeks } : { error: 'pick a leg' };
    default: return { error: 'unknown order' };
  }
}

/** summaryHtml(store, tables, me, rows) -> the strip: nation, tariff revenue, subsidies, exceptions, orders, trade value. */
export function summaryHtml(store, tables, me, rows) {
  const A = store.snap?.arrays ?? {}, nid = store.static?.ids?.nations?.[me];
  const exc = (store.lists?.exceptions ?? []).filter((e) => e.nation === nid).length;
  const ovs = (store.lists?.overrides ?? []).filter((o) => o.nation === nid).length;
  const val = (k) => rows.reduce((t, r) => t + (ok(r[k]) && ok(r.price) ? r[k] * r.price : 0), 0);
  const st = (ic, label, html, title = label) => `<span class="mk-stat" title="${esc(title)}">${icon(ic, { size: 16, label })}<small>${esc(label)}</small><b>${html}</b></span>`;
  return `<div class="mk-sum">${st('flag', 'Nation', esc(nationName(tables, nid)))}`
    + st('crate', 'Imports', `${esc(money(val('imports')))}<i>/wk</i>`, 'Σ imports × capital price, a week')
    + st('ship', 'Exports', `${esc(money(val('exports')))}<i>/wk</i>`, 'Σ exports × capital price, a week')
    + st('coin', 'Tariffs', ok(A.tariffWeek?.[me]) ? esc(money(A.tariffWeek[me])) : '—', 'tariff revenue this week')
    + st('push-arrow', 'Subsidies', ok(A.subsidyWeek?.[me]) ? esc(money(A.subsidyWeek[me])) : '—', 'export subsidies paid this week')
    + st('shield', 'Exceptions', esc(num(exc))) + st('padlocked-crate', 'Orders', esc(num(ovs)), 'overrides in force') + `</div>`;
}

// ---------------------------------------------------------------- browser part

const CSS = TABS_CSS + KIT_CSS + `
.mk-sum { display: flex; flex-wrap: wrap; row-gap: 3px; padding: 4px 6px; margin-bottom: 8px; font-size: 13px;
  background: linear-gradient(180deg, #0f171c, #18232a); border: 1px solid #4c4126; border-radius: 3px; box-shadow: inset 0 2px 5px #000b; }
.mk-stat { display: inline-flex; gap: 5px; align-items: center; padding: 0 8px; border-right: 1px solid #ffffff14; white-space: nowrap; }
.mk-stat:last-child { border-right: none; } .mk-stat .ic { color: var(--gold); }
.mk-stat small { color: var(--dim); font-size: 12px; } .mk-stat b { color: #f1e6c8; font-weight: 600; } .mk-stat b i { color: var(--dim); font-weight: 400; font-size: 11px; }
.vtabs .chip.lock { font-size: 10px; padding: 0 4px; }
.tr-body { overflow-x: auto; }
.tr table.kt { border-spacing: 0 3px; }
.tr table.kt thead th { top: 0; text-align: center; background: linear-gradient(180deg, #2a363d, #1b252b); border-bottom: 1px solid #6f6038; }
.tr table.kt thead th .ic { color: var(--gold-hi); filter: drop-shadow(0 1px 1px #000); }
.tr table.kt tbody tr { background: linear-gradient(180deg, #3a5568 0%, #2b4252 50%, #223645 100%); box-shadow: inset 0 1px 0 #ffffff26, inset 0 -1px 0 #0008, 0 1px 2px #000a; }
.tr table.kt tbody tr:hover { background: linear-gradient(180deg, #46667c 0%, #34505f 50%, #2a4252 100%); }
.tr table.kt tbody td { padding: 3px 7px; height: 40px; vertical-align: middle; }
.tr table.kt tbody td:first-child { border-left: 3px solid var(--gold-lo); }
.tr table.kt tr.sel, .tr table.kt tr.opened { box-shadow: inset 0 0 0 1px var(--gold), 0 1px 3px #000c; }
.tr table.kt tr.tr-sub { background: linear-gradient(180deg, #4b6273, #3a5061 60%, #30454f); }
.tr table.kt tr.tr-sub td { height: 30px; font-size: 12.5px; } .tr table.kt tr.tr-sub td:first-child { border-left: none; padding-left: 44px; box-shadow: inset 36px 0 0 #1a242b; }
.tr table.kt td.n { text-align: right; }
.tr-g1 { display: flex; align-items: center; gap: 4px; }
.tr table.tr-routes td:last-child { white-space: normal; min-width: 170px; font-size: 12.5px; line-height: 1.2; }
.tr-exp { width: 20px; height: 26px; padding: 0; justify-content: center; background: none; border: none; box-shadow: none; color: var(--gold); font-size: 10px; }
.tr-exp:hover:not([disabled]) { background: #ffffff12; }
.tr-g { display: inline-flex; gap: 7px; align-items: center; } .tr-g .ic { filter: drop-shadow(0 2px 2px #000c); } .tr-g a.lk { font-size: 14.5px; font-weight: 600; text-shadow: 0 1px 2px #000; }
.tr-w { display: inline-flex; gap: 6px; align-items: center; } .tr-w b { color: var(--gold); font-size: 10px; }
.tr-fb { display: block; height: 4px; margin-top: 2px; border-radius: 2px; background: #0000005a; overflow: hidden; }
.tr-fb i { display: block; height: 100%; } .tr-fb i.in { background: var(--info); } .tr-fb i.out { background: var(--fame); }
.tr-acts { display: inline-flex; gap: 4px; } .rbtn.on { border-color: var(--gold-hi); background: radial-gradient(circle at 50% 35%, #f3d98c, #c39a3e 50%, #6a4b16); color: #2a1a05; opacity: 1; }
.tr-block { padding: 0 0 10px; margin-bottom: 10px; max-width: 980px; border: 1px solid #4c4126; border-radius: 3px; background: #0000002e; box-shadow: inset 0 1px 4px #0008; }
.tr-block > *:not(.tr-band):not(table) { margin-left: 12px; margin-right: 12px; }
.tr-band { margin: 0 0 8px; padding: 5px 8px; text-align: center; font: 17px var(--serif); font-variant: normal; letter-spacing: 0; color: #c9bfa5; display: flex; gap: 6px; justify-content: center; align-items: center;
  background: linear-gradient(180deg, #3d4e5a, #26333c); border-bottom: 2px solid #6f6038; box-shadow: 0 2px 4px #0008; }
.tr-levels { display: flex; gap: 6px; flex-wrap: wrap; margin: 4px 0 8px; } .tr-levels button { flex: 1; justify-content: center; padding: 8px; font-size: 15px; }
.tr-kv { display: flex; gap: 6px; align-items: center; padding: 4px 0; border-bottom: 1px solid #ffffff0d; } .tr-kv > :nth-child(2) { flex: 1; color: var(--dim); }
.tr-exl { list-style: none; padding: 0; display: flex; flex-direction: column; gap: 3px; }
.tr-exl li { display: flex; gap: 8px; align-items: center; padding: 3px 8px; background: linear-gradient(180deg, #3a5568, #223645); border-radius: 2px; } .tr-exl li a.lk { flex: 1; }
.tr-dim { color: var(--dim); display: flex; gap: 5px; align-items: center; }
.tr-form { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.tr-form label { display: inline-flex; gap: 4px; align-items: center; color: var(--dim); }
.tr-form select, .tr-form input { font: 13.5px var(--serif); background: #0c1317; color: var(--ink); border: 1px solid #4c4126; border-radius: 2px; padding: 3px 5px; box-shadow: inset 0 2px 4px #000a; }
.tr-form input { width: 64px; }
button.sm { padding: 2px 7px; font-size: 12px; }
.tr-pv { display: flex; gap: 6px; align-items: center; padding: 2px 0; } .tr-pv span { flex: 1; }
.tr-note { color: var(--dim); display: flex; gap: 5px; align-items: center; margin: 4px 0; font-style: italic; }
`;
function injectCss(key, css) {
  if (typeof document === 'undefined' || document.getElementById(key)) return;
  const st = document.createElement('style'); st.id = key; st.textContent = css; document.head.append(st);
}

let el = null, ctxR = null, tab = 'goods', good = null, level = null, levelWeek = -1, flows = null, flowsWeek = -1,
  reasonMap = new Map(), reasonWeek = -99, busy = false, note = '';
const expanded = new Set();

async function fetchFor(force = false) {
  if (!el || busy) return;
  const store = ctxR.store, ids = store.static.ids, w = store.week;
  const jobs = [];
  if (tab === 'tariff' && (force || w - levelWeek >= 4 || level == null)) {
    const g = ids.goods.find((x) => !(ids.services ?? []).includes(x)) ?? ids.goods[0];
    jobs.push(ctxR.detail('explain', `tariff:${ctxR.meId}:${g}`).then((e) => { level = levelOf(e) ?? level; levelWeek = w; }).catch(() => { levelWeek = w; }));
  }
  if (tab === 'routes' || (tab === 'goods' && expanded.size)) {
    if (force || flowsWeek !== w) jobs.push(ctxR.detail('overlay', 'flows', {}).then((f) => { flows = f; flowsWeek = w; }).catch((e) => { flows = { error: e.message }; flowsWeek = w; }));
    if (force || w - reasonWeek >= 4) jobs.push(ctxR.detail('reasons', null, { kinds: ['trade'], limit: 200 }).then((r) => { reasonMap = routeReasonMap(r); reasonWeek = w; }).catch(() => { reasonWeek = w; }));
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
    case 'goods': body.innerHTML = `<p class="tr-note">${icon('info')}▶ opens a good's largest live routes; the round buttons set a tariff exception (a preview comes first).</p>${byGoodHtml(byGoodModel(store, tables, me), good, { expanded, flows, store, tables })}`; break;
    case 'routes': body.innerHTML = `<p class="tr-note">${icon('info')}The ${ROUTES_SHOWN} largest live routes by flow × landed cost. Row text: the traders' latest recorded move.</p>${routesHtml(store, tables, flows, reasonMap)}`; break;
    case 'tariff': body.innerHTML = tariffHtml(store, tables, me, level); break;
    case 'overrides': {   // only the list: the form is drawn once (drawTab) so a weekly update never wipes what was typed
      const list = el.querySelector('.tr-ovlist');
      if (list) list.innerHTML = overridesListHtml(store, tables, me);
      return;
    }
    case 'savings': body.innerHTML = `<div class="tr-block"><h3>${icon('rail')}Best savings</h3><p>${notYet('best savings (P6 research, P7 advisers)')}</p><p class="tr-dim">${icon('info')}Will list the legs where a road, canal or railway would cut freight the most.</p></div>`; break;
    case 'agreements': body.innerHTML = `<div class="tr-block"><h3>${icon('diplomacy')}Agreements</h3><p>${notYet('trade agreements (P5 diplomacy)')}</p></div>`; break;
    default: break;
  }
  if (note) body.insertAdjacentHTML('afterbegin', `<p class="tr-note">${icon('check')}${esc(note)}</p>`);
}

function drawTab() {
  for (const b of el.querySelectorAll('[data-tab]')) b.classList.toggle('on', b.dataset.tab === tab);
  const body = el.querySelector('.tr-body');
  if (tab === 'overrides') {
    const { store, tables, me } = ctxR;
    body.innerHTML = `${note ? `<p class="tr-note">${icon('check')}${esc(note)}</p>` : ''}<div class="tr-ovlist">${overridesListHtml(store, tables, me)}</div>${overrideFormHtml(store, tables, me)}`;
    return;
  }
  drawBody();
}

function confirmDialog(pv, good, kind) {
  return new Promise((resolve) => {
    import('../kit/dialog.js').then(({ openDialog }) => {
      let done = false;
      openDialog({ title: `${kind} on ${good}: preview`, icon: EXC_ICON[kind] ?? 'shield', body: previewHtml(pv, { good, kind }),
        actions: [{ label: 'Apply', icon: 'check', kind: 'info', onClick: () => { done = true; resolve(true); } }, { label: 'Cancel', icon: 'cross', onClick: () => { done = true; resolve(false); } }],
        onClose: () => { if (!done) resolve(false); } });
    });
  });
}

function onClick(e) {
  if (e.target.closest('[data-open]')) return;   // the shell opens linked panels (Back works)
  const xp = e.target.closest('[data-exp]');
  if (xp) { const g = xp.dataset.exp; if (expanded.has(g)) expanded.delete(g); else expanded.add(g); drawBody(); fetchFor(false); return; }
  if (e.target.closest('[data-mk]')) { ctxR.open('market'); return; }
  const t = e.target.closest('[data-tab]');
  if (t) { tab = t.dataset.tab; note = ''; ctxR.bus.emit('open', { screen: 'trade', tab }); drawTab(); fetchFor(true); return; }
  const x = e.target.closest('[data-exc]');
  if (x && !x.disabled) {
    const g = x.dataset.good, kind = x.dataset.exc || null;
    exceptionFlow(ctxR, { good: g, kind }, (pv) => confirmDialog(pv, g, kind)).then((sent) => {
      if (sent) { note = kind ? `${kind} on ${g} ordered: it applies from next week.` : `Exception on ${g} removed.`; good = g; drawBody(); }
    });
    return;
  }
  const lv = e.target.closest('[data-level]');
  if (lv) {
    const l = Number(lv.dataset.level);
    ctxR.send({ kind: 'setTariff', args: { level: l } });
    level = l; levelWeek = ctxR.store.week; note = `Tariff set to ${LEVELS[l].label} (${pct(LEVELS[l].rate)}).`;
    drawBody();
    return;
  }
  const c = e.target.closest('[data-cancel]');
  if (c) { ctxR.send({ kind: 'override', args: { cancel: Number(c.dataset.cancel) } }); note = 'Override cancelled.'; drawTab(); return; }
  const a = e.target.closest('[data-act="override"]');
  if (a) {
    const f = {};
    for (const inp of el.querySelectorAll('[data-f]')) f[inp.dataset.f] = inp.value;
    const args = overrideArgs(f);
    if (args.error) { note = `Not sent: ${args.error}.`; drawTab(); return; }
    ctxR.send({ kind: 'override', args });
    note = `Order sent: ${args.kind.replace('_', ' ')} for ${args.weeks} weeks.`;
    drawTab();
  }
}

export function mount(target, ctx) {
  injectCss('css-trade', CSS);
  el = target; ctxR = ctx; note = ''; flows = null; flowsWeek = -1; reasonWeek = -99;
  tab = TABS.some((x) => x.id === ctx.args?.tab) ? ctx.args.tab : (ctx.args?.good ? 'goods' : tab);
  good = ctx.args?.good ?? null;
  el.innerHTML = `<section class="tr" data-screen="trade">
    <nav class="vtabs" role="tablist"><button type="button" role="tab" data-mk title="the goods market">Goods</button>${TABS.map((x) => `<button type="button" role="tab" data-tab="${x.id}"${x.id === 'savings' || x.id === 'agreements' ? ' title="not yet"' : ''}>${esc(x.label)}${x.id === 'savings' || x.id === 'agreements' ? ` ${icon('lock', { size: 12, label: 'not yet' })}` : ''}</button>`).join('')}</nav>
    <div class="tr-sumbox"></div>
    <div class="tr-body"></div></section>`;
  el.addEventListener('click', onClick);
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
  el = null;
}

