// Money screen (P9 U7; specs/P9-screens.md s.8 T8-T13 and "Money details" M1-M4). Six tabs: Budget, Debt,
// Credit and central bank, Banks, Currency, Investment. Reads worker snapshots (N arrays), the month block
// (bonds, banks, sites, invest.held) and detail replies (series, reasons, explain, preview) only (R1, R2).
// Every phase field is read through m.v() so an absent field shows "— not yet" (R8).
//
// Fixed screen interface (s.1): id, mount(el, ctx), update(snap, ctx), unmount().
// Tab modules (pure, Node-testable: tests/p9-money.test.js): { id, name, icon, html(m), wants?(m) } where
//   m = modelOf({ snap, month, stat, me, tables, cache, ui }) and wants(m) -> [{ key, what, id, args, every }]
//   lists the detail replies the tab reads from m.cache (fetched here, re-fetched every `every` weeks).
// Controls are plain HTML with data attributes, handled here by one delegated listener:
//   data-cmd="<kind>" data-args='{json}' [data-input="<input id>" data-arg="<name>" data-scale="0.01"] [data-confirm="text"]
//   data-preview="<preview kind>" data-slot="<slot>" (same input attributes) -> detail('preview') -> shown in [data-pv=slot]
//   data-tab="<tab id>"; data-ui="<ui key>" on inputs / checkboxes / <details> keeps their state across re-renders.

import { icon } from '../../kit/icons.js';
import { esc } from '../../kit/html.js';
import { tipHtml } from '../../kit/tooltip.js';
import { openDialog } from '../../kit/dialog.js';
import * as budget from './budget.js';
import * as debt from './debt.js';
import * as central from './central.js';
import * as banks from './banks.js';
import * as currency from './currency.js';
import * as invest from './invest.js';

export const id = 'money';

/** Tabs in order (s.13 issue 1: six tabs). */
export const TABS = Object.freeze([budget, debt, central, banks, currency, invest]);
export const tabById = (t) => TABS.find((x) => x.id === t) ?? null;

const fin = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * modelOf(...) -> the read-only view model every tab renders from. Pure (tests build it from a fake snapshot).
 *   v(field, i = me)  value of an array at index i; undefined when the field is absent (R8)
 *   row(field, n, width) -> plain array [n*width, (n+1)*width), or null
 *   nid(n), nName(n)  nation id / display name;  sName(s) state name;  bName(type), gName(good)
 *   tech(id)          true / false when the map has techs; null when it has none (tool rows stay locked)
 *   get(key)          a cached detail reply (wants())
 */
export function modelOf({ snap = null, month = null, stat = null, me = 0, tables = null, cache = new Map(), ui = {} } = {}) {
  const a = snap?.arrays ?? {};
  const ids = stat?.ids ?? {};
  const nations = ids.nations ?? [];
  const rowOf = (kind, i) => tables?.[kind]?.rows?.[i] ?? null;
  return {
    snap, a, month, stat, me, tables, cache, ui, ids,
    week: snap?.week ?? null, date: snap?.date ?? null, cont: snap?.cont ?? {},
    nNations: nations.length,
    meId: nations[me] ?? String(me),
    has: (field) => a[field] !== undefined,
    v(field, i = me) { const x = a[field]; return x === undefined || x === null ? undefined : x[i]; },
    row(field, n, width) { const x = a[field]; if (!x || !width || x.length < (n + 1) * width) return null; return Array.from(x.slice(n * width, (n + 1) * width)); },
    nid: (n) => nations[n] ?? String(n),
    nName: (n) => rowOf('nations', n)?.name ?? nations[n] ?? String(n),
    sName: (s) => rowOf('states', s)?.name ?? ids.states?.[s] ?? String(s),
    bName: (type) => tables?.buildings?.rows?.find((r) => r.id === type)?.name ?? String(type ?? ''),
    gName: (g) => tables?.goods?.rows?.find((r) => r.id === g)?.name ?? String(g),
    tech(tid) {
      const k = ids.techs?.indexOf(tid) ?? -1;
      const t = a.tech;
      if (k < 0 || !t || !t.length) return null;
      return t[me * ids.techs.length + k] === 1;
    },
    get: (key) => cache.get(key)?.data,
  };
}

// ---------------------------------------------------------------- shared tab helpers (pure HTML strings)
// Function declarations only (hoisted): the tab modules import them back from this file.

/** kvHtml([[icon, label, html], ...]) -> two-column label / value grid. */
export function kvHtml(rows) {
  return `<div class="kv">${rows.filter(Boolean).map(([ic, label, html]) => `<span>${icon(ic)}${esc(label)}</span><span>${html}</span>`).join('')}</div>`;
}

/** cardHtml(title, icon, body, cls?) */
export function cardHtml(title, ic, body, cls = '') {
  return `<div class="card ${esc(cls)}"><h3>${icon(ic)}${esc(title)}</h3>${body}</div>`;
}

/** numInput(m, key, def, { min, max, step, label }) -> number input whose value survives re-renders (m.ui[key]). */
export function numInput(m, key, def, { min = null, max = null, step = 'any', label = key } = {}) {
  const v = m.ui[key] ?? def;
  return `<input type="number" id="mn-${esc(key)}" data-ui="${esc(key)}" aria-label="${esc(label)}" value="${esc(v)}"${min != null ? ` min="${min}"` : ''}${max != null ? ` max="${max}"` : ''} step="${esc(step)}">`;
}

/** selectInput(m, key, options [[value, label]], def) */
export function selectInput(m, key, options, def, label = key) {
  const v = m.ui[key] ?? def;
  return `<select id="mn-${esc(key)}" data-ui="${esc(key)}" aria-label="${esc(label)}">${options.map(([val, lab]) => `<option value="${esc(val)}"${String(val) === String(v) ? ' selected' : ''}>${esc(lab)}</option>`).join('')}</select>`;
}

/**
 * actButton({ cmd | preview, args, input, arg, scale, input2, arg2, slot, label, icon, confirm, confirmTitle, confirmOk, after, disabled })
 * -> a command (data-cmd) or preview (data-preview) button. input / input2 = the numInput / selectInput key.
 */
export function actButton(o) {
  const at = [];
  if (o.cmd) at.push(`data-cmd="${esc(o.cmd)}"`);
  if (o.preview) at.push(`data-preview="${esc(o.preview)}"`);
  if (o.args) at.push(`data-args="${esc(JSON.stringify(o.args))}"`);
  if (o.input) at.push(`data-input="mn-${esc(o.input)}" data-arg="${esc(o.arg)}"${o.scale != null ? ` data-scale="${o.scale}"` : ''}`);
  if (o.input2) at.push(`data-input2="mn-${esc(o.input2)}" data-arg2="${esc(o.arg2)}"${o.scale2 != null ? ` data-scale2="${o.scale2}"` : ''}`);
  if (o.slot) at.push(`data-slot="${esc(o.slot)}"`);
  if (o.confirm) at.push(`data-confirm="${esc(o.confirm)}"${o.confirmTitle ? ` data-confirm-title="${esc(o.confirmTitle)}"` : ''}${o.confirmOk ? ` data-confirm-ok="${esc(o.confirmOk)}"` : ''}`);
  if (o.after) at.push(`data-after="${esc(JSON.stringify(o.after))}"`);
  return `<button type="button" ${at.join(' ')}${o.disabled ? ' disabled' : ''}>${icon(o.icon ?? (o.preview ? 'why' : 'check'))}${esc(o.label)}</button>`;
}

/** pvSlot(slot) -> the box a preview / order note is drawn into. */
export const pvSlot = (slot) => `<div class="pv" data-pv="${esc(slot)}"></div>`;

/** noteHtml(icon, text) */
export const noteHtml = (ic, text) => `<p class="note">${icon(ic)}${esc(text)}</p>`;

// ---------------------------------------------------------------- styles (screen-scoped; theme.css is U0's)

const STYLE = `
.money { max-width: 1180px; }
.money .mhead { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 4px; }
.money .mhead h2 { margin: 0; display: flex; gap: 8px; align-items: center; font-size: 19px; }
.money .tabs { display: flex; gap: 4px; flex-wrap: wrap; margin: 6px 0 12px; border-bottom: 1px solid var(--line); padding-bottom: 6px; }
.money .tabs button.on { border-color: var(--gold); background: #e2c27c22; }
.money .lede { color: var(--dim); margin: 4px 0 12px; display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.money .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(270px, 1fr)); gap: 12px; margin-bottom: 12px; }
.money .card { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; min-width: 0; margin-bottom: 12px; }
.money .grid .card { margin-bottom: 0; }
.money .card h3 { margin: 0 0 8px; font-size: 14px; display: flex; gap: 6px; align-items: center; }
.money .kv { display: grid; grid-template-columns: auto 1fr; gap: 5px 12px; align-items: center; font-size: 13px; }
.money .kv > span:nth-child(odd) { color: var(--dim); display: inline-flex; gap: 5px; align-items: center; }
.money .kv > span:nth-child(even) { display: inline-flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.money .tool { display: grid; grid-template-columns: 230px 1fr; gap: 8px 14px; align-items: start; padding: 9px 0; border-top: 1px solid var(--line); }
.money .tool.first { border-top: 0; }
.money .tool .nm { display: flex; gap: 6px; align-items: center; font-weight: 600; flex-wrap: wrap; }
.money .tool .ctl { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.money input[type=number] { width: 90px; font: inherit; color: var(--ink); background: var(--bg); border: 1px solid var(--line); border-radius: 6px; padding: 4px 6px; }
.money select { font: inherit; color: var(--ink); background: var(--bg); border: 1px solid var(--line); border-radius: 6px; padding: 4px 6px; }
.money label.auto { display: inline-flex; gap: 5px; align-items: center; color: var(--dim); font-size: 12.5px; }
.money .pv:empty { display: none; }
.money .pv { grid-column: 1 / -1; }
.money .pv .tip { max-width: 560px; background: var(--pan); border: 1px solid var(--line); border-radius: 8px; padding: 6px 10px; }
.money .pv .tip-h, .money .pv .tip-r, .money .pv .tip-hint { display: flex; gap: 6px; align-items: center; }
.money .pv .tip-r b, .money .pv .tip-h b { margin-left: auto; }
.money .pv .tip-foot, .money .pv .tip-h b { display: none; }
.money details > summary { cursor: pointer; display: flex; gap: 6px; align-items: center; color: var(--dim); margin-top: 8px; }
.money .cycle { display: block; width: 100%; max-width: 640px; height: 96px; }
.money .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; }
.money .ccard { border: 1px solid var(--line); border-radius: 10px; padding: 10px; background: var(--pan); display: flex; flex-direction: column; gap: 6px; }
.money .ccard h4 { margin: 0; display: flex; gap: 6px; align-items: center; }
.money .ccard .ln { display: flex; gap: 6px; align-items: center; font-size: 12.5px; }
.money .ccard .ln > :last-child { margin-left: auto; }
.money .alertline { display: flex; gap: 6px; align-items: center; padding: 6px 10px; border-radius: 8px; background: var(--tbg); margin-bottom: 10px; flex-wrap: wrap; }
.money table.kt tr.me td { background: #e2c27c12; }
.money .cracks { letter-spacing: 1px; }
.money .note { color: var(--dim); font-size: 12.5px; display: flex; gap: 5px; align-items: center; margin: 6px 0; flex-wrap: wrap; }
.money .tblwrap { overflow-x: auto; }
`;

function ensureCss() {
  if (typeof document === 'undefined' || document.getElementById('money-css')) return;
  const st = document.createElement('style');
  st.id = 'money-css'; st.textContent = STYLE;
  document.head.append(st);
}

// ---------------------------------------------------------------- page html (pure)

/** pageHtml(m, tabId) -> header + tab bar + the tab body. */
export function pageHtml(m, tabId) {
  const tab = tabById(tabId) ?? TABS[0];
  const tabs = TABS.map((t) => `<button type="button" role="tab" data-tab="${esc(t.id)}"${t.id === tab.id ? ' class="on" aria-selected="true"' : ''}>${icon(t.icon)}${esc(t.name)}</button>`).join('');
  return `<div class="mhead"><h2>${icon('money', { size: 20 })}Money: ${esc(m.nName(m.me))}</h2></div>`
    + `<div class="tabs" role="tablist">${tabs}</div><div class="mbody" data-tabbody="${esc(tab.id)}">${tab.html(m)}</div>`;
}

// ---------------------------------------------------------------- screen (browser)

let root = null, ctxRef = null, tabId = 'budget', offs = [];   // tabId survives unmount: opens on the last tab used
const cache = new Map();            // key -> { week, data, error? }
const inflight = new Set();
const ui = {};                      // control state (input values, checkboxes, open <details>, preview boxes)
let lastHtml = '', lastSnap = null;

function model(snap = lastSnap) {
  const store = ctxRef.store;
  return modelOf({ snap, month: store?.month ?? null, stat: store?.static ?? null, me: ctxRef.me ?? store?.me ?? 0, tables: ctxRef.tables, cache, ui });
}

/** fetchWants(m): the detail replies the current tab reads (each at most once per `every` weeks). */
function fetchWants(m) {
  const tab = tabById(tabId);
  for (const w of tab?.wants?.(m) ?? []) {
    const have = cache.get(w.key);
    const every = w.every ?? 4;
    if (inflight.has(w.key) || (have && m.week != null && m.week - have.week < every && m.week >= have.week)) continue;
    inflight.add(w.key);
    ctxRef.detail(w.what, w.id ?? null, w.args ?? null)
      .then((data) => { cache.set(w.key, { week: m.week ?? 0, data }); })
      .catch((e) => { cache.set(w.key, { week: m.week ?? 0, data: null, error: String(e?.message ?? e) }); })
      .finally(() => { inflight.delete(w.key); if (root) render(); });
  }
}

/** busy(): an input or select of this screen has focus: do not redraw under the player's cursor. */
function busy() {
  const a = typeof document !== 'undefined' ? document.activeElement : null;
  return !!(a && root?.contains(a) && (a.tagName === 'INPUT' || a.tagName === 'SELECT'));
}

function render() {
  if (!root || !lastSnap || busy()) return;
  const html = pageHtml(model(), tabId);
  if (html === lastHtml) return;
  lastHtml = html;
  root.innerHTML = html;
  for (const p of root.querySelectorAll('[data-pv]')) { const k = p.dataset.pv; if (ui[`pv:${k}`]) p.innerHTML = ui[`pv:${k}`]; }
}

/** argsOf(el) -> command / preview args from data-args plus the linked input (null when the input is not a number). */
function argsOf(el) {
  const args = el.dataset.args ? JSON.parse(el.dataset.args) : {};
  for (const [inKey, argKey, scaleKey] of [['input', 'arg', 'scale'], ['input2', 'arg2', 'scale2']]) {
    const inId = el.dataset[inKey];
    if (!inId) continue;
    const inp = root.querySelector(`[id="${inId}"]`);
    if (!inp) return null;
    if (inp.tagName === 'SELECT') { args[el.dataset[argKey]] = inp.value; continue; }
    if (inp.type === 'checkbox') { args[el.dataset[argKey]] = inp.checked; continue; }
    const x = Number(inp.value) * Number(el.dataset[scaleKey] ?? 1);
    if (inp.value === '' || !fin(x)) return null;
    args[el.dataset[argKey]] = Math.round(x * 1e6) / 1e6;
  }
  return args;
}

function showPreview(slot, html) {
  ui[`pv:${slot}`] = html;
  const box = root?.querySelector(`[data-pv="${slot}"]`);
  if (box) box.innerHTML = html;
}

function onClick(e) {
  const t = e.target.closest?.('[data-tab]');
  if (t && root.contains(t)) {
    tabId = t.dataset.tab; lastHtml = '';
    ctxRef.bus?.emit('open', { screen: id, tab: tabId });
    render(); fetchWants(model());
    return;
  }
  const c = e.target.closest?.('[data-cmd]');
  if (c && root.contains(c) && !c.disabled) {
    const args = argsOf(c);
    if (!args) { showPreview(c.dataset.slot ?? c.dataset.cmd, `<span class="note">${icon('warning')}Enter a number first.</span>`); return; }
    const send = () => {
      ctxRef.send({ kind: c.dataset.cmd, args });
      if (c.dataset.after) Object.assign(ui, JSON.parse(c.dataset.after));
      showPreview(c.dataset.slot ?? c.dataset.cmd, `<span class="note">${icon('check')}Order sent: it takes effect at the start of next week.</span>`);
      lastHtml = ''; render();
    };
    if (c.dataset.confirm) {
      openDialog({ title: c.dataset.confirmTitle || 'Confirm', icon: 'warning', body: `<p>${esc(c.dataset.confirm)}</p>`,
        actions: [{ label: 'Cancel', icon: 'cross' }, { label: c.dataset.confirmOk || 'Go ahead', icon: 'check', kind: 'warn', onClick: send }] });
    } else send();
    return;
  }
  const p = e.target.closest?.('[data-preview]');
  if (p && root.contains(p) && !p.disabled) {
    const args = argsOf(p);
    const slot = p.dataset.slot ?? p.dataset.preview;
    if (!args) { showPreview(slot, `<span class="note">${icon('warning')}Enter a number first.</span>`); return; }
    const kind = p.dataset.preview, meId = model().meId;
    ctxRef.bus?.emit('preview', { kind, id: meId });
    ctxRef.detail('preview', null, { kind, args: { nation: meId, ...args } })
      .then((entry) => showPreview(slot, tipHtml({ ...entry, title: entry?.title ?? kind })))
      .catch((err) => showPreview(slot, `<span class="note">${icon('info')}${esc(err?.message ?? String(err))}</span>`));
  }
}

function onInput(e) {
  const k = e.target?.dataset?.ui;
  if (!k) return;
  ui[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
  // the "auto" box: ticking it hands the tool back to the bank desk ({ auto: true }); unticking waits for a value
  if (e.type === 'change' && e.target.type === 'checkbox' && e.target.dataset.autoCmd && e.target.checked) {
    ctxRef.send({ kind: e.target.dataset.autoCmd, args: { auto: true } });
  }
}
function onToggle(e) {
  const k = e.target?.dataset?.ui;
  if (k && e.target.tagName === 'DETAILS') ui[k] = e.target.open;
}
function onFocusOut() { setTimeout(render, 0); }

export function mount(el, ctx) {
  ensureCss();
  ctxRef = ctx; lastHtml = ''; lastSnap = ctx.store?.snap ?? null;
  // P10 final check: alert levers and the top-bar dial ask for tab 'credit'; the tab's id is 'central'
  const want = ctx.args?.tab === 'credit' ? 'central' : ctx.args?.tab;
  if (want && tabById(want)) tabId = want;
  el.innerHTML = `<section class="money" data-screen="money"></section>`;
  root = el.firstElementChild;
  const r = root;
  r.addEventListener('click', onClick);
  r.addEventListener('change', onInput);
  r.addEventListener('input', onInput);
  r.addEventListener('toggle', onToggle, true);
  r.addEventListener('focusout', onFocusOut);
  offs = [() => { r.removeEventListener('click', onClick); r.removeEventListener('change', onInput); r.removeEventListener('input', onInput);
    r.removeEventListener('toggle', onToggle, true); r.removeEventListener('focusout', onFocusOut); }];
  if (lastSnap) { render(); fetchWants(model()); }
}

export function update(snap, ctx) {
  if (!root) return;
  ctxRef = ctx; lastSnap = snap;
  render();
  fetchWants(model(snap));
}

export function unmount() {
  for (const f of offs) f();
  offs = []; root = null; lastHtml = ''; inflight.clear();
}
