// Trade (P9 U6; specs/P9-screens.md s.8 T6). Tabs: By good, Routes (20 largest by flow × landed cost, from the worker's
// Flows overlay), Tariff panel, Overrides, Best savings (P6/P7: locked), Agreements (P5: locked).
// Commands: `setTariff {level}`, `tariffException {good, kind}` (a preview first, every time: s.5.3), `override {...}` /
// `{cancel}`. Each route row's text comes from its latest `trade` reason record (C2 s.6), never made up here.
//
// args: { tab?: TABS id, good?: good id (By good: the row to mark) }
// Pure parts (Node-testable): TABS, EXC, exceptionFlow(ctx, {good, kind}, confirm), byGoodModel(...), byGoodHtml(...),
//   routesHtml(...), routeReasonMap(records), overridesHtml(...), tariffHtml(...), levelOf(entry).

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { value, notYet, lockChip, chip, goodChip } from '../kit/chips.js';
import { pct, num, ok } from '../kit/fmt.js';
import { table } from '../kit/table.js';
import { reasonText } from '../kit/reasons.js';
import { priceCell, priceId, goodName, stateName, nationName } from '../kit/pricetip.js';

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

export function byGoodHtml(rows, selected = null) {
  return table({ cols: [{ key: 'g', label: 'Good', icon: 'market' }, { key: 'p', label: 'Price at capital', icon: 'coin' },
    { key: 'i', label: 'Imports a week', icon: 'crate', num: true }, { key: 'e', label: 'Exports a week', icon: 'ship', num: true },
    { key: 'x', label: 'Exception', icon: 'shield' }, { key: 'a', label: 'Set an exception (preview first)', icon: 'tax' }],
  rows: rows.map((r) => ({ key: r.gid, cls: r.gid === selected ? 'sel' : null, cells: {
    g: goodChip(r.gid, r.name, { cat: r.cat }), p: priceCell(r.price, r.last, { explain: r.explainPrice }),
    i: value(r.imports, 'qty', { icon: 'crate' }), e: value(r.exports, 'qty', { icon: 'ship' }),
    x: r.exception ? `<span class="chip tn tn-info" data-explain="${esc(r.explainTariff ?? '')}" tabindex="0">${icon(EXC_ICON[r.exception] ?? 'shield')}${esc(r.exception)}</span>`
      : `<span class="num" data-explain="${esc(r.explainTariff ?? '')}" tabindex="0">${icon('tax')}national rate</span>`,
    a: EXC.map((x) => `<button type="button" class="sm${r.exception === x.kind ? ' on' : ''}" data-exc="${x.kind}" data-good="${esc(r.gid)}" title="${esc(x.label)}"${r.exception === x.kind ? ' disabled' : ''}>${icon(x.icon)}${esc(x.kind)}</button>`).join('')
      + (r.exception ? `<button type="button" class="sm" data-exc="" data-good="${esc(r.gid)}">${icon('cross')}remove</button>` : ''),
  } })), cls: 'tr-goods' });
}

/** endName(static, tables, x) -> state name, or the overseas region name for region ends (x < 0: region −1 − x). */
export function endName(st, tables, x) {
  if (x < 0) { const rid = st?.regions?.[-1 - x]; return tables?.overseas_regions?.rows?.find((r) => r.id === rid)?.name ?? rid ?? 'overseas'; }
  return stateName(tables, st?.ids?.states?.[x]);
}
const endId = (st, x) => (x < 0 ? st?.regions?.[-1 - x] : st?.ids?.states?.[x]);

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
      g: goodChip(a.good, goodName(tables, a.good)), w: `${esc(endName(st, tables, a.src))} ▶ ${esc(endName(st, tables, a.dst))}`, m: modes || `<span>${icon('info')}—</span>`,
      f: value(a.flow, 'qty', { icon: 'crate' }), l: value(r.landed, 'money', { explain: a.dst >= 0 ? priceId(endId(st, a.dst), a.good) : null }),
      v: value(a.value, 'money'), n: r.nation != null ? `${icon('flag')}${esc(nationName(tables, st.ids.nations[r.nation]))}` : '',
      t: rt ? `<span class="tn tn-${rt.tone}">${icon(rt.icon)}${esc(rt.text)}</span>` : `<span class="tr-dim">${icon('info')}no record in the ring yet</span>`,
    } };
  }), empty: 'No live routes this week' });
}

/** tariffHtml(store, tables, me, level) -> the tariff panel (level buttons, revenue, exceptions count). */
export function tariffHtml(store, tables, me, level) {
  const A = store.snap?.arrays ?? {}, nid = store.static?.ids?.nations?.[me];
  const exc = (store.lists?.exceptions ?? []).filter((e) => e.nation === nid);
  return `<div class="tr-block"><h3>${icon('tax')}National tariff</h3>
    <div class="tr-levels" role="group" aria-label="tariff level">${LEVELS.map((x) => `<button type="button" data-level="${x.level}"${level === x.level ? ' class="on" aria-pressed="true"' : ''}>${icon(level === x.level ? 'check' : 'tax')}${esc(x.label)} ${esc(pct(x.rate))}</button>`).join('')}</div>
    ${level == null ? `<p>${icon('timer')}reading the current level…</p>` : ''}
    <p class="tr-dim">${icon('info')}Charged on the border value (source price + freight before the border). Phase 5 moves this behind the tariff law.</p>
    <div class="tr-kv">${icon('coin')}<span>Tariff revenue this week</span>${value(A.tariffWeek?.[me], 'money', { icon: 'treasury' })}</div>
    <div class="tr-kv">${icon('push-arrow')}<span>Export subsidies paid this week</span>${value(A.subsidyWeek?.[me], 'money', { icon: 'treasury' })}</div>
    <div class="tr-kv">${icon('shield')}<span>Exceptions in force</span><span class="num count">${num(exc.length)}</span></div>
    ${exc.length ? `<p>${exc.map((e) => `<span class="chip tn tn-info">${icon(EXC_ICON[e.kind] ?? 'shield')}${esc(e.kind)}: ${esc(goodName(tables, e.good))}</span>`).join(' ')}</p>` : ''}</div>`;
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
    rows.push({ key: String(i), cells: {
      k: `${icon(OV_ICON[o.kind] ?? 'shield')}${esc(o.kind.replace('_', ' '))}`, w: esc(what),
      l: left <= 2 ? chip('warn', `${num(left)} wk left`, { icon: 'timer' }) : `<span class="num">${icon('timer')}${esc(num(left))} wk</span>`,
      c: `<button type="button" class="sm" data-cancel="${i}">${icon('cross')}cancel</button>` } });
  });
  return `<div class="tr-block"><h3>${icon('shield')}Your overrides</h3>${table({ cols: [{ key: 'k', label: 'Order', icon: 'shield' }, { key: 'w', label: 'On', icon: 'market' },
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
  return `<div class="tr-block"><h3>${icon('check')}New order</h3>${form}</div>`;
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

// ---------------------------------------------------------------- browser part

const CSS = `
.tr-head { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.tr-head h2 { margin: 0; font-size: 18px; display: flex; gap: 8px; align-items: center; }
.tr-tabs { display: flex; gap: 4px; flex-wrap: wrap; margin: 10px 0; }
.tr-body { overflow-x: auto; }
.tr-block { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; margin-bottom: 12px; max-width: 980px; }
.tr-block h3 { margin: 0 0 6px; font-size: 15px; display: flex; gap: 6px; align-items: center; }
.tr-levels { display: flex; gap: 6px; flex-wrap: wrap; margin: 4px 0 8px; }
.tr-kv { display: flex; gap: 6px; align-items: center; padding: 3px 0; } .tr-kv span:first-of-type { flex: 1; }
.tr-dim { color: var(--dim); display: flex; gap: 5px; align-items: center; }
.tr-form { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.tr-form label { display: inline-flex; gap: 4px; align-items: center; }
.tr-form select, .tr-form input { background: var(--pan2); color: var(--ink); border: 1px solid var(--line); border-radius: 5px; padding: 3px 5px; }
.tr-form input { width: 64px; }
button.sm { padding: 2px 7px; font-size: 12px; }
.tr-pv { display: flex; gap: 6px; align-items: center; padding: 2px 0; } .tr-pv span { flex: 1; }
.tr-note { color: var(--dim); display: flex; gap: 5px; align-items: center; margin: 4px 0; }
table.kt tr.sel td { background: #e2c27c14; }
`;
function injectCss(key, css) {
  if (typeof document === 'undefined' || document.getElementById(key)) return;
  const st = document.createElement('style'); st.id = key; st.textContent = css; document.head.append(st);
}

let el = null, ctxR = null, tab = 'goods', good = null, level = null, levelWeek = -1, flows = null, flowsWeek = -1,
  reasonMap = new Map(), reasonWeek = -99, busy = false, note = '';

async function fetchFor(force = false) {
  if (!el || busy) return;
  const store = ctxR.store, ids = store.static.ids, w = store.week;
  const jobs = [];
  if (tab === 'tariff' && (force || w - levelWeek >= 4 || level == null)) {
    const g = ids.goods.find((x) => !(ids.services ?? []).includes(x)) ?? ids.goods[0];
    jobs.push(ctxR.detail('explain', `tariff:${ctxR.meId}:${g}`).then((e) => { level = levelOf(e) ?? level; levelWeek = w; }).catch(() => { levelWeek = w; }));
  }
  if (tab === 'routes') {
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
  const body = el.querySelector('.tr-body');
  switch (tab) {
    case 'goods': body.innerHTML = byGoodHtml(byGoodModel(store, tables, me), good); break;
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
  el.innerHTML = `<section class="tr" data-screen="trade"><div class="tr-head"><h2>${icon('trade', { size: 20 })}Trade</h2>
      <span class="tr-dim">${icon('flag')}${esc(nationName(ctx.tables, ctx.meId))}</span></div>
    <div class="tr-tabs" role="tablist">${TABS.map((x) => `<button type="button" role="tab" data-tab="${x.id}">${icon(x.icon)}${esc(x.label)}${x.id === 'savings' || x.id === 'agreements' ? ` ${lockChip('not yet')}` : ''}</button>`).join('')}</div>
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

