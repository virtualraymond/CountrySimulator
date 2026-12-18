// Why? page (P9 U11; specs/P9-screens.md s.7; AIUI s.9). Main screen, not in the nav: opened with ctx.open('why', { ref }) or from the drawer.
// It lists what is going wrong in the player's nation, largest first, each row with its cause chain and the orders that address it:
//   1. "Needs your attention": the alerts in force (the same alerts, grouping and order as the alert bar, screens/alerts.js; kind famine left out when the hunger group has rows),
//   2. the worker's `problems` detail: People going hungry, Empty shelves, Buildings losing money (rows already ranked; each carries its trail, levers and screen).
// A chain is the trail's links after the first, each opening the Explain drawer (an `explain:` ref pins the entry, any other ref opens its trail there).
// The raw record log is the Log screen's (screens/log.js), not this page's. The Explain drawer's acting buttons (decorate / actsFor) are at the end of the file.
// Every number is a worker value (R2); this file only words and lays them out.

import { esc, attrs } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { notYet } from '../kit/chips.js';
import { tone } from '../kit/tone.js';
import { clean, fmtOf, ok } from '../kit/fmt.js';
import { actButtonsHtml, worksButtonHtml, bestActHtml } from '../kit/acts.js';
import { staplePick } from './population.js';
import { SEV, groupAlerts, names } from './alerts.js';
import { trailRows, sayAlerts } from './drawer.js';

export const id = 'why';
const MAX_ALERTS = 6, ORDER_MARK_WEEKS = 4;

const CSS = `
.why { max-width: 820px; display: flex; flex-direction: column; gap: 10px; padding: 12px; }
.why h2 { margin: 0; display: flex; gap: 8px; align-items: center; font-size: 18px; }
.why p { margin: 0; color: var(--dim); display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.why h3 { margin: 6px 0 2px; font-size: 13px; color: var(--dim); display: flex; gap: 6px; align-items: center; text-transform: uppercase; letter-spacing: .05em; }
.why .wy-body { display: flex; flex-direction: column; gap: 10px; }
.why .wy-rows { display: flex; flex-direction: column; gap: 6px; }
.why .wy-row { display: flex; flex-direction: column; gap: 4px; padding: 6px 8px; background: var(--card); border-left: 3px solid var(--tc, var(--line)); border-radius: 6px; min-width: 0; }
.why .wy-l1 { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; min-width: 0; }
.why .wy-l1 b { flex: 1 1 200px; min-width: 0; overflow-wrap: anywhere; }
.why .wy-l1 .chip { white-space: normal; }
.why .wy-text { color: var(--ink); font-size: 13px; overflow-wrap: anywhere; }
.why .wy-chain { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; font-size: 12px; color: var(--dim); min-width: 0; }
.why .wy-chain button { padding: 1px 7px; font-size: 12px; max-width: 100%; white-space: normal; text-align: left; display: inline-flex; gap: 4px; align-items: center; }
.why .wy-chain .wy-plain { display: inline-flex; gap: 4px; align-items: center; color: var(--ink); }
.why .wy-chain .wy-stop { display: inline-flex; gap: 4px; align-items: center; opacity: .8; }
.why .wy-acts { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; min-width: 0; }
.why .wy-acts .acts { display: inline-flex; flex-wrap: wrap; gap: 4px; }
.why .wy-acts button { padding: 1px 8px; font-size: 12px; max-width: 100%; white-space: normal; text-align: left; display: inline-flex; gap: 4px; align-items: center; }
.why .wy-acts .act-main { font-size: 13px; font-weight: 600; padding: 3px 10px; }
.why .wy-more { color: var(--dim); font-size: 12px; }
.why .wy-none { display: flex; flex-direction: column; gap: 8px; align-items: flex-start; }
`;

// ---------------------------------------------------------------- acting buttons on Why? chains (workflow audit, 17 Dec)
// The chain itself is drawn in the Explain drawer (screens/drawer.js). A node whose cause matches a lever gets that lever's
// button right on it: one small table, add a row to add a mapping. Click handling is kit/acts.js (data-order) and
// kit/directbuild.js (data-build-direct); a link lever is a plain data-open button.
//   target(item, label) -> { state?, good? }  where the node sits: the drawer's crumb item ("why:explain:price:<s>:<g>", "fed:<s>") or the row's own words
//   WHY_ACTS   row nodes: { id, test(label), html(tables, target) }
//   ENTRY_ACTS whole entries / trails: { id, test(item), html(tables, target) } (appended at the end of the drawer body)
export function whyTarget(item, label = '') {
  const it = String(item ?? '');
  let m = it.match(/(?:^why:explain:|^)price:([^:]+):([^:]+)$/);
  if (m) return { state: m[1], good: m[2] };
  m = it.match(/(?:^why:explain:|^)fed:([^:]+)$/);
  if (m) return { state: m[1] };
  m = String(label).match(/^fed share in (\S+)/);
  return m ? { state: m[1] } : {};
}
const forState = (tables, t) => (t.state ? actButtonsHtml(tables, { state: t.state, good: t.good ?? staplePick(tables) }) : '');
export const WHY_ACTS = Object.freeze([
  { id: 'fed-here', test: (l) => /^fed share in |^Less made here$/.test(l), html: forState },   // Guarantee supply / Ban export / Build the maker, for the staple (or the trail's good) in that state
  { id: 'works-off', test: (l) => /^Works programme: off\b/.test(l), html: () => worksButtonHtml(true) },   // set_works { on: true }: the programme has no level to set (money/budget.js sends the same)
  { id: 'real-wages', test: (l) => /^Real wages below/.test(l), html: () => `<span class="acts"><button type="button" class="act" data-open="laws" data-args="{}" title="Wages are moved by laws">${icon('laws')}Open Laws</button></span>` },
]);
export const ENTRY_ACTS = Object.freeze([
  { id: 'fed-entry', test: (item) => /^(why:explain:)?fed:[^:]+$/.test(item), html: forState },
]);

/** actsFor(item, label, tables) -> HTML of the buttons for a node (pure; tests). */
export function actsFor(item, label, tables) {
  const t = whyTarget(item, label), l = String(label ?? '').replace(/\s+/g, ' ').trim();
  return WHY_ACTS.filter((a) => a.test(l)).map((a) => a.html(tables, t)).join('');
}
export function entryActsFor(item, tables) {
  const t = whyTarget(item);
  return ENTRY_ACTS.filter((a) => a.test(String(item ?? ''))).map((a) => a.html(tables, t)).join('');
}

// -- the same order or build target drawn twice: the worker's lever on a trail (drawer.js, data-trail-acts) wins over the label-matched button
const unesc = (x) => x.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
/** actKeys(html) -> one key per order / build button in the HTML: "<cmd kind>:<override kind>:<state>:<good>" or "build:<type>:<state>" (pure). */
export function actKeys(html) {
  const out = [];
  for (const m of String(html ?? '').matchAll(/data-(order|build-direct)=(?:'([^']*)'|"([^"]*)")/g)) {
    let a; try { a = JSON.parse(unesc(m[2] ?? m[3])); } catch { continue; }
    if (m[1] === 'build-direct') { out.push(`build:${a.type ?? ''}:${a.state ?? ''}`); continue; }
    const cmdKind = a.cmd?.kind && a.cmd.kind !== 'override' ? a.cmd.kind : a.kind === 'set_works' ? 'set_works' : 'override';
    const o = a.override ?? (a.cmd?.kind === 'override' ? a.cmd.args : null) ?? (cmdKind === 'override' ? a : {});
    out.push(`${cmdKind}:${cmdKind === 'override' ? o.kind ?? '' : ''}:${cmdKind === 'override' ? o.state ?? '' : ''}:${cmdKind === 'override' ? o.good ?? '' : ''}`);
  }
  return out;
}
/** dropDrawn(html, drawn:Set of actKeys) -> the HTML without the buttons already drawn ('' when none is left) (pure). */
export function dropDrawn(html, drawn) {
  if (!html || !drawn?.size) return html;
  const out = html.replace(/<button\b[\s\S]*?<\/button>/g, (b) => (actKeys(b).some((k) => drawn.has(k)) ? '' : b));
  return out.includes('<button') ? out : '';
}

let wCtx = null, wItem = null, wOffs = [], wBusy = false;
function decorate() {
  const body = typeof document !== 'undefined' && document.querySelector('#drawer .dw-body');
  if (!body || !wCtx) return;
  wBusy = true;
  try {
    const drawn = new Set(actKeys(body.querySelector('[data-trail-acts]')?.innerHTML ?? ''));   // what the worker's own levers already drew
    for (const row of body.querySelectorAll('.dw-trail li, .dw-line')) {
      if (row.querySelector('.acts') || row.nextElementSibling?.classList.contains('why-acts')) continue;
      const lab = [...row.querySelectorAll('span')].find((x) => x.textContent.trim());   // the node's own words (not its number or week)
      const html = dropDrawn(actsFor(wItem, lab?.textContent ?? '', wCtx.tables), drawn);
      if (!html) continue;
      if (row.matches('li')) row.insertAdjacentHTML('beforeend', html);
      else row.insertAdjacentHTML('afterend', `<div class="why-acts">${html}</div>`);
    }
    if (!body.querySelector('.why-acts.entry')) {
      const html = dropDrawn(entryActsFor(wItem, wCtx.tables), drawn);
      if (html) body.insertAdjacentHTML('beforeend', `<div class="why-acts entry">${html}</div>`);
    }
  } finally { wBusy = false; }
}

/** installWhyActs(ctx): watch the Explain drawer and put the acting buttons on its nodes (installed once by alerts.js, which is always mounted). */
export function installWhyActs(ctx) {
  if (typeof document === 'undefined') return;
  wCtx = ctx;
  for (const f of wOffs) f?.();
  wOffs = [ctx.bus.on('crumb', ({ last }) => { wItem = last ?? null; })];
  const host = document.getElementById('drawer');
  if (!host || host.__whyActs) return;
  host.__whyActs = true;
  let queued = false;
  new MutationObserver(() => {
    if (wBusy || queued) return;
    queued = true;
    setTimeout(() => { queued = false; decorate(); }, 0);
  }).observe(host, { childList: true, subtree: true });
  decorate();
}


// ---------------------------------------------------------------- the page (pure helpers: Node-testable)

export const GROUPS = Object.freeze([
  { id: 'hunger', title: 'People going hungry', icon: 'grain', tone: 'neg' },
  { id: 'shelves', title: 'Empty shelves', icon: 'crate', tone: 'warn' },
  { id: 'losses', title: 'Buildings losing money', icon: 'cracked-coin', tone: 'warn' },
]);
const SCREEN_WORD = { population: 'Population', state: 'the state', laws: 'Laws', budget: 'Budget', markets: 'Markets', trade: 'Trade', log: 'the Log', buildings: 'Buildings', economy: 'Economy' };
const SEV_WORD = { red: 'act soon', amber: 'worth fixing', blue: 'news' };

/** openHtml(open, label?) -> an "Open X" button (data-open / data-args: the router opens the screen), or ''. */
export function openHtml(open, label = null) {
  if (!open?.screen) return '';
  const word = label ?? SCREEN_WORD[open.screen] ?? String(open.screen).replace(/[-_]/g, ' ');
  return `<button type="button" class="al-lv act"${attrs({ 'data-open': open.screen, 'data-args': JSON.stringify(open.args ?? {}) })}>${icon('info')}Open ${esc(word)}</button>`;
}

/** chainHtml(trail) -> the cause chain line: the links after the first as small buttons joined by "←", then the stop words (pure). '' when there is no trail. */
export function chainHtml(trail) {
  if (!trail) return '';
  const t = trailRows(trail), rest = t.links.slice(1);
  if (!rest.length) return `<div class="wy-chain">${icon('info')}<span class="wy-stop">No cause found in the record held</span></div>`;
  const link = (l) => {
    const inner = `${icon(l.icon)}<span>${esc(l.label)}</span>${l.text ? `<b class="num">${esc(l.text)}</b>` : ''}`;
    if (!l.ref) return `<span class="wy-plain">${inner}</span>`;
    const pin = String(l.ref).startsWith('explain:');
    return `<button type="button" class="wy-link"${pin ? ` data-pin="${esc(String(l.ref).slice(8))}"` : ` data-why="${esc(l.ref)}"`} title="${pin ? 'open in the Explain drawer' : 'follow this record back'}">${inner}</button>`;
  };
  const stop = trail.stop ? `<span class="wy-stop">${icon(t.stop.icon)}${esc(t.stop.text)}</span>` : '';
  return `<div class="wy-chain">${rest.map(link).join('<span class="wy-arr" aria-hidden="true">←</span>')}${stop}</div>`;
}

/** orderRowHtml(levers, tables) -> the lever buttons, the first the main one (pure). */
export const leversHtml = (levers, tables) => (levers ?? []).map((a, i) => bestActHtml(tables, a, { main: i === 0 })).join('');

function rowCore({ cls, ic, title, chip = '', text = null, trail = null, acts = '', open = '', ref = null, key = '' }) {
  const full = ref ? `<button type="button" class="wy-full" data-why="${esc(ref)}" title="follow the cause back in the Explain drawer">${icon('why')}Full chain</button>` : '';
  const btns = `${acts}${open}${full}`;
  return `<div class="wy-row ${cls}"${key ? ` data-key="${esc(key)}"` : ''}><div class="wy-l1"><span class="${cls}">${icon(ic)}</span><b>${esc(title)}</b>${chip}</div>`
    + `${text ? `<div class="wy-text">${esc(text)}</div>` : ''}${chainHtml(trail)}${btns ? `<div class="wy-acts">${btns}</div>` : ''}</div>`;
}

/** rowHtml(row, tables, { tone }) -> one problem row of the worker's `problems` detail (pure). Names come ready from the worker: printed as given, escaped. */
export function rowHtml(row, tables = null, { tone: tk = 'warn' } = {}) {
  const t = tone(tk, { icon: row.icon ?? 'warning' });
  const size = ok(row.size) ? `${fmtOf(row.unit)(row.size)}${row.sizeLabel ? ` ${row.sizeLabel}` : ''}` : (row.sizeLabel ?? '');
  const chip = size ? `<span class="chip ${t.cls}">${icon(row.icon ?? 'warning')}${esc(size)}</span>` : '';
  return rowCore({ cls: t.cls, ic: row.icon ?? 'warning', title: row.title ?? '', chip, text: row.text, trail: row.trail, acts: leversHtml(row.acts, tables), open: openHtml(row.open), ref: row.ref, key: row.key });
}

/** alertRowHtml({ g, trail, wref }, tables) -> one "Needs your attention" row: the alert's words, its levers as the alert bar draws them, then the trail's own acts (pure). */
export function alertRowHtml({ g, trail = null, wref = null }, tables = null) {
  const S = SEV[g.sev] ?? SEV.blue, t = tone(S.tone, { icon: S.icon });
  const levers = (g.info?.levers ?? []).map((l) => (l.acts ? actButtonsHtml(tables, { state: l.state, good: staplePick(tables) })
    : `<button type="button" class="al-lv act"${attrs({ 'data-open': l.screen, 'data-args': JSON.stringify(l.args ?? {}) })}>${icon(l.icon)}Open ${esc(l.label)}</button>`)).join('');
  const chip = `<span class="chip ${t.cls}">${icon(S.icon)}${esc(SEV_WORD[g.sev] ?? '')}${g.count > 1 ? ` ×${g.count}` : ''}</span>`;
  return rowCore({ cls: t.cls, ic: g.info?.icon ?? 'info', title: g.info?.text ?? g.kind, chip, trail, acts: `${leversHtml(trail?.acts, tables)}${levers}`, ref: wref, key: `alert:${g.kind}` });
}

const section = (ic, title, body) => `<section class="wy-sec"><h3>${icon(ic)}${esc(title)}</h3><div class="wy-rows">${body}</div></section>`;

/**
 * pageHtml(model, tables) -> the page body (pure). model = { noNation?, error?, alerts: [{ g, trail, wref }], groups: [{ id, rows, more }] }.
 * Sections: Needs your attention, then the worker's groups in the order hunger, shelves, losses; empty ones are left out.
 */
export function pageHtml(model, tables = null) {
  if (model?.noNation) return `<p>${icon('info')}Pick a nation first: this page lists what is going wrong in yours.</p>`;
  if (model?.error) return `<p>${notYet()} ${esc(clean(model.error))}</p>`;
  const out = [];
  const alerts = model?.alerts ?? [];
  if (alerts.length) out.push(section('warning', 'Needs your attention', alerts.map((a) => alertRowHtml(a, tables)).join('')));
  for (const d of GROUPS) {
    const g = (model?.groups ?? []).find((x) => x.id === d.id);
    if (!g?.rows?.length) continue;
    out.push(section(d.icon, d.title, g.rows.map((r) => rowHtml(r, tables, { tone: d.tone })).join('')
      + (g.more > 0 ? `<div class="wy-more">${icon('info')}${esc(g.more)} more</div>` : '')));
  }
  if (!out.length) return `<div class="wy-none"><p>${icon('check')}Nothing is going wrong in your nation this week.</p>`
    + `<button type="button" class="al-lv act" data-open="log" data-args="{}">${icon('log')}Open the Log</button></div>`;
  return clean(out.join(''));
}

// ---------------------------------------------------------------- the screen (browser)

let el = null, ctxRef = null, lastWeek = null, busy = false;
const ordered = new Map();   // order button key -> { week, title }: the player sees an order was taken across repaints

function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('why-css')) return;
  const s = document.createElement('style'); s.id = 'why-css'; s.textContent = CSS; document.head.append(s);
}

const btnKey = (b) => (b.hasAttribute('data-order') ? `o:${b.getAttribute('data-order')}` : b.hasAttribute('data-build-direct') ? `b:${b.getAttribute('data-build-direct')}` : null);
function noteOrdered(root, week) {
  for (const b of root.querySelectorAll('[data-ordered="1"]')) { const k = btnKey(b); if (k && !ordered.has(k)) ordered.set(k, { week, title: b.title }); }
}
function remarkOrdered(root, week) {
  for (const [k, v] of ordered) if (week - v.week >= ORDER_MARK_WEEKS) ordered.delete(k);
  for (const b of root.querySelectorAll('[data-order],[data-build-direct]')) {
    const v = ordered.get(btnKey(b));
    if (v) { b.classList.add('built'); b.title = v.title; b.dataset.ordered = '1'; }
  }
}
function scrollers(from) {
  const out = [];
  for (let n = from; n; n = n.parentElement) if (n.scrollTop > 0) out.push([n, n.scrollTop]);
  return out;
}

async function build(ctx) {
  const N = names(ctx.tables, ctx.meId);
  const p = await ctx.detail('problems');
  const groups = (p?.groups ?? []).map((g) => ({ ...g, rows: (g.rows ?? []).map((r) => ({ ...r, trail: r.trail ? sayAlerts(r.trail, N, ctx.tables) : null })) }));
  const hunger = groups.some((g) => g.id === 'hunger' && g.rows.length);
  const feed = [];
  ctx.bus.emit('alertsFeed', { reply: (l) => feed.push(...l) });   // the alert bar's own feed (alerts.js answers; the screens never import each other's state)
  const week = ctx.store?.week ?? p?.week ?? 0;
  const gs = groupAlerts(feed.filter((a) => a.info?.bar && a.mine !== false), { week }).filter((g) => !(hunger && g.kind === 'famine')).slice(0, MAX_ALERTS);
  const alerts = await Promise.all(gs.map(async (g) => {
    const wref = g.latest.whyRef ?? (g.latest.index != null ? `alert:${g.latest.index}` : null);
    let trail = null;
    if (wref) { try { trail = sayAlerts(await ctx.detail('why', wref), N, ctx.tables); } catch { /* the row shows without a chain */ } }
    return { g, trail, wref };
  }));
  return { alerts, groups };
}

async function refresh() {
  if (!el || busy) return;
  busy = true;
  const host = el, ctx = ctxRef;
  try {
    const model = ctx.meId == null && ctx.me == null ? { noNation: true } : await build(ctx);
    if (el !== host) return;
    const week = ctx.store?.week ?? 0, body = host.querySelector('.wy-body'), keep = scrollers(host);
    noteOrdered(body, week);
    body.innerHTML = pageHtml(model, ctx.tables);
    remarkOrdered(body, week);
    for (const [n, top] of keep) n.scrollTop = top;
  } catch (e) {
    if (el === host && !/busy/.test(e.message)) host.querySelector('.wy-body').innerHTML = pageHtml({ error: e.message });
  } finally { busy = false; }
}

function onClick(e) {
  const pin = e.target.closest('[data-pin]');
  if (pin && el?.contains(pin)) { ctxRef.pin(pin.dataset.pin); return; }
  const b = e.target.closest('[data-why]');
  if (b && el?.contains(b)) ctxRef.why(b.dataset.why);
}

export function mount(target, ctx) {
  el = target; ctxRef = ctx; lastWeek = ctx.store?.week ?? null; ordered.clear();
  injectCss();
  el.innerHTML = `<section class="why" data-screen="why"><h2>${icon('why', { size: 20 })}Why?</h2>`
    + `<p>${icon('info')}What is going wrong in your nation, largest first, with its cause and what you can order.</p>`
    + `<div class="wy-body"><p>${icon('timer')}…</p></div></section>`;
  el.addEventListener('click', onClick);
  if (ctx.args?.ref != null) ctx.why(ctx.args.ref);
  refresh();
}

/** update: re-read once per week (one `problems` request plus the alert trails); a refresh still running is skipped. */
export function update(snap) {
  if (!el || snap?.week == null || snap.week === lastWeek) return;
  lastWeek = snap.week;
  refresh();
}

export function unmount() {
  el?.removeEventListener('click', onClick);
  if (el) el.innerHTML = '';
  el = null;
}
