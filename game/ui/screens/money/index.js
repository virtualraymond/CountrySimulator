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
import { money as fmtMoneyI, pct as fmtPctI } from '../../kit/fmt.js';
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
    // night 3: the 'unclaimed' unorganised territory (playable false) is not a nation for rate and bank tables
    isNation: (n) => rowOf('nations', n)?.playable !== false,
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
  return `<div class="kv">${rows.filter(Boolean).map(([ic, label, html]) => `<div class="kvt">${icon(ic)}<span>${esc(label)}</span><span>${html}</span></div>`).join('')}</div>`;
}

/** cardHtml(title, icon, body, cls?) */
export function cardHtml(title, ic, body, cls = '') {
  return `<div class="card ${esc(cls)}"><h3>${icon(ic)}${esc(title)}</h3>${body}</div>`;
}

/** numInput(m, key, def, { min, max, step, label }) -> number input whose value survives re-renders (m.ui[key]). */
export function numInput(m, key, def, { min = null, max = null, step = 'any', label = key } = {}) {
  const v = m.ui[key] ?? def;
  const range = min != null && max != null ? ` title="from ${esc(min)} to ${esc(max)}"` : min != null ? ` title="at least ${esc(min)}"` : max != null ? ` title="at most ${esc(max)}"` : '';
  return `<input type="number" id="mn-${esc(key)}" data-ui="${esc(key)}" aria-label="${esc(label)}"${range} value="${esc(v)}"${min != null ? ` min="${min}"` : ''}${max != null ? ` max="${max}"` : ''} step="${esc(step)}">`;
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
  // night 3: confirmFrom / confirmFmt ('money-head' | 'pct'): the confirm says "from X to Y", and the same value is no order
  if (o.confirmFrom != null) at.push(`data-confirm-from="${esc(String(o.confirmFrom))}" data-confirm-fmt="${esc(o.confirmFmt ?? '')}"`);
  if (o.after) at.push(`data-after="${esc(JSON.stringify(o.after))}"`);
  // night 3: o.on marks the choice in force (lit, aria-pressed) instead of a greyed-out disabled button
  if (o.on) return `<button type="button" class="on" aria-pressed="true" disabled title="in force">${icon(o.icon ?? 'check')}${esc(o.label)}</button>`;
  return `<button type="button" ${at.join(' ')}${o.disabled ? ' disabled' : ''}>${icon(o.icon ?? (o.preview ? 'why' : 'check'))}${esc(o.label)}</button>`;
}

/** pvSlot(slot) -> the box a preview / order note is drawn into. */
export const pvSlot = (slot) => `<div class="pv" data-pv="${esc(slot)}"></div>`;

/** openBtn(screen, args, label, icon) -> a button that opens another panel (the shell handles data-open; Back works). */
export function openBtn(screen, args, label, ic = 'menu') {
  return `<button type="button" class="adv-go" data-open="${esc(screen)}" data-args="${esc(JSON.stringify(args ?? {}))}">${icon(ic, { size: 14 })}${esc(label)}</button>`;
}
/** tabBtn(tab, label, icon) -> a button that switches to another Money tab. */
export function tabBtn(tab, label, ic = 'menu') {
  return `<button type="button" class="adv-go" data-tab="${esc(tab)}">${icon(ic, { size: 14 })}${esc(label)}</button>`;
}
/** jumpBtn(anchor, label, icon) -> scrolls to a control block on this tab ([data-anchor]). */
export function jumpBtn(anchor, label, ic = 'setup') {
  return `<button type="button" class="adv-go" data-jump="${esc(anchor)}">${icon(ic, { size: 14 })}${esc(label)}</button>`;
}

/**
 * adviceHtml({ tone, title, meaning, why, todo }) -> the "every important number answers three questions" block:
 * What it means (one sentence), Why it is happening (a list, largest cause first), What you can do (buttons that open
 * the lever). tone: pos | warn | neg | info. meaning and why items are HTML (callers escape their own text).
 */
export function adviceHtml({ tone = 'info', title, meaning = '', why = [], todo = [] }) {
  const ic = { pos: 'check', warn: 'warning', neg: 'warning', info: 'info' }[tone] ?? 'info';
  return `<div class="adv adv-${esc(tone)}"><h3>${icon(ic, { size: 18 })}${esc(title)}</h3>`
    + `<div class="adv-q"><span>What it means</span><div>${meaning}</div></div>`
    + (why.length ? `<div class="adv-q"><span>Why</span><ul>${why.map((w) => `<li>${w}</li>`).join('')}</ul></div>` : '')
    + (todo.length ? `<div class="adv-q"><span>What you can do</span><div class="adv-do">${todo.join('')}</div></div>` : '')
    + `</div>`;
}

/** plainText(html) -> the text of an HTML fragment (tags dropped, entities undone), for a title= hover. */
export function plainText(h) {
  return String(h ?? '').replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
}

/**
 * statusHtml({ tone, title, meaning, why, todo }) -> ONE status line (icon, headline, the lever buttons); what it means and
 * why sit in the hover. meaning is plain text, why items are HTML (their tags are dropped for the hover).
 */
export function statusHtml({ tone = 'info', title, meaning = '', why = [], todo = [] }) {
  const ic = { pos: 'check', warn: 'warning', neg: 'warning', info: 'info' }[tone] ?? 'info';
  const hover = [meaning, ...why.map(plainText), 'Hover an underlined number for its ledger.'].filter(Boolean).join('\n');
  return `<div class="adv-line adv-${esc(tone)}" title="${esc(hover)}">${icon(ic, { size: 16 })}<b>${esc(title)}</b>`
    + (todo.length ? `<span class="adv-do">${todo.join('')}</span>` : '') + `</div>`;
}

/** lawGroupIndex(tables, re) -> index of the law group (laws screen order) whose id or name matches re, or -1. */
export function lawGroupIndex(tables, re) {
  const seen = new Map();
  for (const r of tables?.laws?.rows ?? []) if (!seen.has(r.group)) seen.set(r.group, { id: r.group, name: r.groupName ?? r.group, order: r.groupOrder ?? seen.size + 1 });
  const groups = [...seen.values()].sort((a, b) => a.order - b.order);
  return groups.findIndex((g) => re.test(g.id) || re.test(g.name));
}
/** lawBtn(m, re, label) -> opens the laws screen on that group (or the laws tab when the map has none). */
export function lawBtn(m, re, label) {
  const lg = lawGroupIndex(m.tables, re);
  return openBtn('laws', lg >= 0 ? { lg } : { tab: 'laws' }, label, 'laws');
}

/** noteHtml(icon, text) */
export const noteHtml = (ic, text) => `<p class="note">${icon(ic)}${esc(text)}</p>`;

// ---------------------------------------------------------------- styles (screen-scoped; theme.css is U0's)

const STYLE = `
.money { max-width: 1180px; }
.money .mhead { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 4px; }
.money .mhead h2 { margin: 0; display: flex; gap: 8px; align-items: center; font-size: 19px; }
.money .tabs { display: flex; gap: 4px; flex-wrap: wrap; margin: 6px 0 12px; border-bottom: 2px solid var(--gold-lo); padding-bottom: 0; }
.money .tabs button { border-radius: 4px 4px 0 0; border-bottom: none; margin-bottom: -2px; padding: 6px 14px; }
.money .tabs button.on { border-color: var(--gold-hi); background: linear-gradient(180deg, #6a5524, #3a2d12); color: var(--gold-hi); box-shadow: 0 -2px 8px #e6c66f33; }
.money .lede { color: var(--dim); margin: 4px 0 12px; display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.money .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(270px, 1fr)); gap: 12px; margin-bottom: 12px; }
.money .card { background: linear-gradient(180deg, #2c3841, #1f2830); border: 1px solid #6f603888; border-radius: 4px; padding: 0 12px 12px; min-width: 0; margin-bottom: 12px; box-shadow: inset 0 1px 0 #ffffff12, 0 2px 6px #0009; }
.money .grid .card { margin-bottom: 0; }
.money .grid.stack { grid-template-columns: minmax(0, 1fr); }
/* investors' returns: the type, why and action columns wrap so the table fits the panel (was 1233 / 1155 px) */
.money table.iv-ret td:nth-child(1), .money table.iv-ret td:nth-child(6), .money table.iv-ret td:nth-child(7) { white-space: normal; }
.money table.iv-ret td:nth-child(6) { min-width: 180px; }
.money .db-bars { display: grid; gap: 4px; margin: 8px 0 2px; }
.money .db-bar { display: grid; grid-template-columns: 110px 1fr auto; align-items: center; gap: 8px; font-size: 12px; }
.money .db-bt { height: 9px; background: var(--line, rgba(127,127,127,.18)); border-radius: 2px; overflow: hidden; }
.money .db-bf { display: block; height: 100%; background: var(--info); }
.money .db-bf.neg { background: var(--neg); } .money .db-bf.warn { background: var(--warn); } .money .db-bf.pos { background: var(--pos); }
.money .db-spell { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 0 0 10px; padding: 7px 10px; border: 1px solid var(--neg); border-left-width: 4px; border-radius: 3px; background: #b0403a1f; }
.money .iv-boom { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 0 0 10px; padding: 7px 10px; border: 1px solid var(--warn); border-left-width: 4px; border-radius: 3px; background: #c9a22a1c; color: var(--warn); }
.money .iv-boom b { color: var(--ink, inherit); }
.money .cb-nbs { display: flex; flex-wrap: wrap; gap: 14px; }
.money .cb-nb { display: flex; align-items: center; gap: 8px; min-width: 200px; }
.money .cb-nbt { display: flex; flex-direction: column; gap: 3px; align-items: flex-start; }   /* control tables (rate / level / effect columns) need the full width */
.money .grid > * { min-width: 0; }
.money .card h3 { margin: 0 -12px 10px; padding: 6px 12px; font: 600 15px var(--title); font-variant: small-caps; letter-spacing: .05em; color: var(--gold-hi); display: flex; gap: 7px; align-items: center; background: linear-gradient(180deg, #3d4b55, #2a353d); border-bottom: 1px solid var(--gold-lo); }
.money .kv { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 6px; }
.money .kvt { display: grid; grid-template-columns: 24px minmax(0, 1fr); column-gap: 8px; align-items: center; padding: 6px 9px; border-radius: 4px; background: #00000030; border: 1px solid #ffffff12; border-left: 3px solid var(--gold-lo); }
.money .kvt > .ic { grid-row: 1 / span 2; width: 22px !important; height: 22px !important; }
.money .kvt > span:nth-of-type(1) { font-size: 12px; color: var(--dim); line-height: 1.2; }
.money .kvt > span:nth-of-type(2) { display: inline-flex; gap: 6px; align-items: center; flex-wrap: wrap; font-size: 15px; font-weight: 700; }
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
.money .adv { border: 1px solid var(--line); border-left: 4px solid var(--info); border-radius: 6px; padding: 8px 12px; margin-bottom: 12px; background: #0000002a; }
.money .adv-pos { border-left-color: var(--pos); } .money .adv-warn { border-left-color: var(--warn); } .money .adv-neg { border-left-color: var(--neg); }
.money .adv h3 { margin: 0 0 6px; font-size: 15px; display: flex; gap: 6px; align-items: center; color: #f3dda4; }
.money .adv-q { display: grid; grid-template-columns: 130px 1fr; gap: 10px; padding: 3px 0; font-size: 13px; }
.money .adv-q > span { color: var(--dim); font-style: italic; }
.money .adv-q ul { margin: 0; padding-left: 16px; } .money .adv-q li { margin: 1px 0; }
.money .adv-do { display: flex; gap: 5px; flex-wrap: wrap; }
.money .adv-go { padding: 2px 8px; font-size: 12.5px; gap: 4px; }
.money .ctl-tab td { vertical-align: middle; } .money .ctl-tab input[type=number] { width: 70px; }
.money .adv-line { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; border: 1px solid var(--line); border-left: 4px solid var(--info); border-radius: 4px; padding: 5px 10px; margin-bottom: 10px; background: #0000002a; font-size: 13.5px; }
.money .adv-line.adv-pos { border-left-color: var(--pos); } .money .adv-line.adv-warn { border-left-color: var(--warn); } .money .adv-line.adv-neg { border-left-color: var(--neg); }
.money .adv-line .adv-do { margin-left: auto; }
.money table.kt td { white-space: normal; } .money table.kt td.n, .money table.kt td .num, .money table.kt td .chip { white-space: nowrap; }
.money .ctl-tab .ctl { display: flex; gap: 4px; align-items: center; flex-wrap: wrap; }
.money .chg-up { color: var(--pos); } .money .chg-dn { color: var(--neg); }
.money [data-anchor].flash { box-shadow: 0 0 0 2px var(--gold-hi); transition: box-shadow .6s; }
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
  return `<div class="mhead"><h2>${esc(m.nName(m.me))}</h2></div>`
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

const orderSlots = new Map();   // receiptId -> preview slot: the slot follows its order (submitted -> accepted / rejected)

function onClick(e) {
  const j = e.target.closest?.('[data-jump]');
  if (j && root.contains(j)) {
    const box = root.querySelector(`[data-anchor="${j.dataset.jump}"]`);
    if (box?.tagName === 'DETAILS') box.open = true;   // a folded breakdown (Subsidies) opens when jumped to
    if (box) { box.scrollIntoView({ behavior: 'smooth', block: 'start' }); box.classList.add('flash'); setTimeout(() => box.classList.remove('flash'), 900); }
    return;
  }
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
      const slot = c.dataset.slot ?? c.dataset.cmd;
      const rid = ctxRef.send({ kind: c.dataset.cmd, args });
      if (rid) orderSlots.set(rid, slot);
      if (c.dataset.after) Object.assign(ui, JSON.parse(c.dataset.after));
      showPreview(slot, `<span class="note">${icon('timer')}Submitted: it takes effect when the next week runs; the result shows here.</span>`);
      lastHtml = ''; render();
    };
    // night 3: a number outside the input's min / max (head tax "max £0.50" took 0.6) is caught here, not sent
    const inEl = c.dataset.input ? root.querySelector(`#${CSS.escape(c.dataset.input)}`) : null;
    if (inEl && inEl.value !== '') {
      const raw = Number(inEl.value), lo = inEl.min !== '' ? Number(inEl.min) : -Infinity, hi = inEl.max !== '' ? Number(inEl.max) : Infinity;
      if (raw > hi + 1e-9 || raw < lo - 1e-9) { showPreview(c.dataset.slot ?? c.dataset.cmd, `<span class="note">${icon('warning')}Out of range: enter ${esc(String(lo))} to ${esc(String(hi))}.</span>`); return; }
    }
    let fromTo = '';
    if (c.dataset.confirmFrom != null && c.dataset.arg && Number.isFinite(Number(args[c.dataset.arg]))) {
      const from = Number(c.dataset.confirmFrom), to = Number(args[c.dataset.arg]);
      const f = (v) => (c.dataset.confirmFmt === 'pct' ? fmtPctI(v) : c.dataset.confirmFmt === 'money-head' ? `${fmtMoneyI(v)} a head a year` : String(v));
      if (Math.abs(to - from) < 1e-9) { showPreview(c.dataset.slot ?? c.dataset.cmd, `<span class="note">${icon('info')}That is the rate now (${esc(f(from))}): nothing to change.</span>`); return; }
      fromTo = ` From ${f(from)} to ${f(to)}.`;
    }
    if (c.dataset.confirm) {
      openDialog({ title: c.dataset.confirmTitle || 'Confirm', icon: 'warning', body: `<p>${esc(c.dataset.confirm + fromTo)}</p>`,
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
// Typing in a rate box and then pressing its Set button: focus leaves the box on mouse-down, and a redraw then would
// replace the button before mouse-up, so the click never fired (Raymond, 17 Dec 2026: "changing taxes did nothing").
// When focus moves to another control of this screen, redraw only after the pointer is released (click runs first).
function onFocusOut(e) {
  const to = e?.relatedTarget;
  if (to && root?.contains(to) && typeof window !== 'undefined') {
    window.addEventListener('pointerup', () => setTimeout(render, 0), { once: true });
    return;
  }
  setTimeout(render, 0);
}

export function captureVisit() { return { tabId }; }
export function restoreVisit(v) { if (v?.tabId && tabById(v.tabId)) { tabId = v.tabId; lastHtml = ''; } }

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
  const offOrder = ctx.bus?.on?.('order', (o) => {
    const slot = orderSlots.get(o.id);
    if (!slot || o.status === 'submitted') return;
    orderSlots.delete(o.id);
    showPreview(slot, `<span class="note">${icon(o.status === 'accepted' ? 'check' : 'cross')}${esc(o.text)}</span>`);
  });
  offs = [() => offOrder?.(), () => { r.removeEventListener('click', onClick); r.removeEventListener('change', onInput); r.removeEventListener('input', onInput);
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
