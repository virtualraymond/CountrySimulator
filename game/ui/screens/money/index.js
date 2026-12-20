// Money screen (P9 U7; specs/P9-screens.md s.8 T8-T13 and "Money details" M1-M4), shown as Victoria 3's Budget panel
// (440 px side panel): a head plate (weekly balance + three tiles), five tabs (Budget, Debt, Credit = central bank + banks,
// Currency, Investment), foldable sections, rows that unfold on a click. Reads worker snapshots (N arrays), the month block
// (bonds, banks, sites, invest.held) and detail replies (series, reasons, explain, preview) only (R1, R2).
// Every phase field is read through m.v() so an absent field shows "— not yet" (R8).
//
// Fixed screen interface (s.1): id, mount(el, ctx), update(snap, ctx), unmount().
// Tab modules (pure, Node-testable: tests/p9-money.test.js): { id, name, icon, html(m), wants?(m) } where
//   m = modelOf({ snap, month, stat, me, tables, cache, ui }) and wants(m) -> [{ key, what, id, args, every }]
//   lists the detail replies the tab reads from m.cache (fetched here, re-fetched every `every` weeks).
// Controls are plain HTML with data attributes, handled here by one delegated listener:
//   data-cmd="<kind>" data-args='{json}' [data-input="<input id>" data-arg="<name>" data-scale="0.01"] [data-from="rate now" data-fmt="pct|money-head"]
//   data-preview="<preview kind>" data-slot="<slot>" (same input attributes) -> detail('preview') -> shown in [data-pv=slot]
//   data-tab="<tab id>"; data-ui="<ui key>" on inputs / checkboxes / <details> keeps their state across re-renders.

import { buildClick, shortcuts } from '../planner.js';
import { icon } from '../../kit/icons.js';
import { esc } from '../../kit/html.js';
import { tipHtml } from '../../kit/tooltip.js';
import { money as fmtMoneyI, pct as fmtPctI } from '../../kit/fmt.js';
import * as budget from './budget.js';
import * as debt from './debt.js';
import * as states from './states.js';
import * as central from './central.js';
import * as banks from './banks.js';
import * as currency from './currency.js';
import * as invest from './invest.js';
import { sortRows, nextSort, sortAttrs } from '../../kit/sort.js';
import { PHASE_ICON, PHASE_TONE } from '../../kit/tone.js';
import { typeName, stateName, goodName } from '../../kit/pricetip.js';

export const id = 'money';

/** The Credit tab: the central bank and the banks as two foldable sections (V3 keeps one Budget panel). */
export const credit = {
  id: 'credit', name: 'Credit', icon: 'gauge',
  html: (m) => central.html(m) + banksSection(m),
  wants: (m) => [...central.wants(m), ...(banks.wants?.(m) ?? [])],
};
function banksSection(m) {
  // the banks module draws one card ('Banks by nation'): it is the second foldable section of the Credit tab
  return banks.html(m);
}

/** Capital: our investment, credit and currency tabs as one V3-style tab after Victoria 3's Overview, States and Assets. */
export const capital = {
  id: 'capital', name: 'Capital', icon: 'bank',
  html: (m) => invest.html(m) + credit.html(m) + currency.html(m),
  wants: (m) => [...(invest.wants?.(m) ?? []), ...credit.wants(m), ...(currency.wants?.(m) ?? [])],
};

/** Tabs in order, as Victoria 3's Budget panel: Overview, States, Assets (our Debt tab, id debt), Capital. */
export const TABS = Object.freeze([budget, states, debt, capital]);
/** Old tab ids still opened by alerts, the top bar and other screens: credit, central, banks, currency and invest are in Capital. */
const TAB_ALIAS = Object.freeze({ central: 'capital', banks: 'capital', credit: 'capital', currency: 'capital', invest: 'capital' });
export const tabKey = (t) => TAB_ALIAS[t] ?? t;
export const tabById = (t) => TABS.find((x) => x.id === tabKey(t)) ?? null;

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
    sName: (s) => (ids.states?.[s] != null ? stateName(tables, ids.states[s]) : String(s)),
    bName: (type) => typeName(tables, type),
    gName: (g) => goodName(tables, g),
    tech(tid) {
      const k = ids.techs?.indexOf(tid) ?? -1;
      const t = a.tech;
      if (k < 0 || !t || !t.length) return null;
      return t[me * ids.techs.length + k] === 1;
    },
    get(key) {
      const data = cache.get(key)?.data, size = snap?.institutionSizes?.[key];
      return data && Number.isFinite(size) ? { ...data, size } : data;
    },
  };
}

// ---------------------------------------------------------------- shared tab helpers (pure HTML strings)
// Function declarations only (hoisted): the tab modules import them back from this file.

/** kvHtml([[icon, label, html], ...]) -> two-column label / value grid. */
export function kvHtml(rows) {
  return `<div class="kv">${rows.filter(Boolean).map(([ic, label, html]) => `<div class="kvt">${icon(ic)}<span>${esc(label)}</span><span>${html}</span></div>`).join('')}</div>`;
}

// ---------------------------------------------------------------- foldable sections and unfolding rows (state kept across the weekly refresh)
/** FOLD: section key -> true (shut) / false (open); a section with no entry follows its default. OPEN: keys of unfolded rows. */
export const FOLD = new Map();
export const OPEN = new Set();
const SORTS = { tax: { key: null, dir: -1 }, spend: { key: null, dir: -1 } };
function SORTS_SET(scope, key) { if (SORTS[scope]) SORTS[scope] = nextSort(SORTS[scope], key, key !== 'name'); }
const DEFAULT_SHUT = new Set(['Credit cycle', 'Neighbours', 'Bonds', 'Building sites', 'Investor returns by building type', 'Being built, by good', 'Exchange', 'Your incentives']);   // detail sections start folded
const CHEV = '<span class="msec-ch" aria-hidden="true"></span>';

/**
 * cardHtml(title, icon, body, cls?, { shut, total, anchor, key }) -> a foldable section: a chevron, the title and, on the header
 * line, its total. Open unless `shut` (the default for a section) or the player folded / unfolded it before.
 */
export function cardHtml(title, ic, body, cls = '', o = {}) {
  const key = o.key ?? title, isShut = FOLD.has(key) ? FOLD.get(key) : (o.shut ?? DEFAULT_SHUT.has(title));
  return `<section class="card msec ${esc(cls)}${o.total ? ' has-t' : ''}${isShut ? ' shut' : ''}" data-sec="${esc(key)}"${o.anchor ? ` data-anchor="${esc(o.anchor)}"` : ''}>`
    + `<h3 class="msec-h" data-fold="${esc(key)}" role="button" tabindex="0" aria-expanded="${isShut ? 'false' : 'true'}">${CHEV}${icon(ic)}<span class="msec-n">${esc(title)}</span>${o.total ? `<span class="msec-t">${o.total}</span>` : ''}</h3>`
    + `<div class="msec-b">${body}</div></section>`;
}

/** sortHead(scope, cols [[key, label]]) -> the sortable header strip of a row list (every header sorts). */
export function sortHead(scope, cols) {
  const sort = SORTS[scope];
  return `<div class="mr-hd">${cols.map(([k, label], i) => `<span class="${i ? 'mr-c n' : 'mr-n'}" ${sortAttrs(`mn:${scope}`, k, sort)}>${esc(label)}${sort.key === k ? `<b class="srt-m">${sort.dir === 1 ? '▲' : '▼'}</b>` : ''}</span>`).join('')}</div>`;
}
export const sortedBy = (scope, items, getters) => sortRows(items, SORTS[scope], getters);

/**
 * rowHtml({ key, name, cols: [html, html], detail, title, pv }) -> one list row: chevron, name, at most two number columns; a click
 * anywhere on the row unfolds `detail` (the rest of the numbers and the buttons). pv: preview slots shown under the row line.
 */
export function rowHtml({ key, name, cols = [], detail = '', title = '', pv = '', cls = '' }) {
  const open = OPEN.has(key);
  return `<div class="mr${open ? ' open' : ''}${detail ? ' has' : ''} ${esc(cls)}" data-rkey="${esc(key)}"${title ? ` title="${esc(title)}"` : ''}>`
    + `<div class="mr-h"${detail ? ' data-unfold="1"' : ''}>${detail ? CHEV : '<span class="msec-ch off"></span>'}<span class="mr-n">${name}</span>${[cols[0] ?? '', cols[1] ?? ''].map((c, i) => `<span class="mr-c n c${i + 1}">${c}</span>`).join('')}</div>`
    + (pv ? `<div class="mr-pv">${pv}</div>` : '') + (detail ? `<div class="mr-d">${detail}</div>` : '') + `</div>`;
}

/** stepHtml({ down, up, text, title }) -> "− value +": two compact order buttons around the value. down / up: attribute strings or null (disabled). */
export function stepHtml({ down, up, text, title = '' }) {
  const b = (at, sign, word) => `<button type="button" class="stp-b" aria-label="${esc(word)}" ${at ? at : 'disabled'}>${sign}</button>`;
  return `<span class="stp"${title ? ` title="${esc(title)}"` : ''}>${b(down, '−', 'lower')}<b class="stp-v">${text}</b>${b(up, '+', 'raise')}</span>`;
}
/**
 * v3Money(x, dir, { explain }) -> Victoria 3's money figure: the gold £, then the amount. dir 1 income (green +, red − when
 * negative), -1 spending (red −), 0 plain. Nothing (|x| < 0.005) is grey with no sign.
 */
export function v3Money(x, dir = 0, { explain = null } = {}) {
  if (!(typeof x === 'number' && Number.isFinite(x))) return '<span class="v3m v3m-zero">—</span>';
  const z = Math.abs(x) < 0.005;
  const k = z ? 'zero' : dir > 0 ? (x > 0 ? 'pos' : 'neg') : dir < 0 ? 'neg' : 'ink';
  const sign = z ? '' : dir > 0 ? (x > 0 ? '+' : '−') : dir < 0 ? '−' : x < 0 ? '−' : '';
  const num = String(fmtMoneyI(Math.abs(x))).replace(/^£\s*/, '');
  const ex = explain ? ` ex" data-explain="${esc(explain)}" tabindex="0` : '';
  return `<span class="v3m v3m-${k}${ex}"><i class="v3l" aria-hidden="true">£</i>${sign ? `<b class="ar">${sign}</b>` : ''}${esc(num)}</span>`;
}

/**
 * coinsHtml({ levels, cur, attrs, top, label, title }) -> Victoria 3's five-coin level selector (copper, silver, silver
 * stack, gold, gold stack). The coin nearest the level in force is framed; coins above `top` are faded and do nothing.
 * attrs(level) -> the order attributes of that coin (cmdAttrs), or null.
 */
export function coinsHtml({ levels, cur, attrs, top = Infinity, label = (x) => String(x), title = '' }) {
  let near = -1, d = Infinity;
  if (typeof cur === 'number' && Number.isFinite(cur)) levels.forEach((l, i) => { const e = Math.abs(l - cur); if (e < d - 1e-12) { d = e; near = i; } });
  return `<span class="cn" role="group"${title ? ` title="${esc(title)}"` : ''}>${levels.map((l, i) => {
    const on = i === near, off = l > top + 1e-9, at = on || off ? null : attrs(l);
    const tip = `${label(l)}${on && d > 1e-9 ? ': nearest to the rate in force (the exact rate is in the line)' : on ? ': in force' : off && top >= 0 ? ': above what your laws allow' : ''}`;
    return `<button type="button" class="cn-b cn-${i + 1}${on ? ' on' : ''}${off ? ' off' : ''}" aria-label="${esc(tip)}" title="${esc(tip)}"${on ? ' aria-pressed="true"' : ''} ${at ?? 'disabled'}><i></i></button>`;
  }).join('')}</span>`;
}

/**
 * v3Row({ key, name, sub, mid, val, detail, title, pv, cls }) -> a Victoria 3 budget line: the orange name with a small grey
 * line under it, a control in the middle (coins, buttons, icons), the money on the right; a click unfolds `detail`.
 */
export function v3Row({ key, name, sub = '', mid = '', val = '', detail = '', title = '', pv = '', cls = '' }) {
  const open = OPEN.has(key);
  return `<div class="mr v3r${open ? ' open' : ''}${detail ? ' has' : ''}${sub ? ' tall' : ''} ${esc(cls)}" data-rkey="${esc(key)}"${title ? ` title="${esc(title)}"` : ''}>`
    + `<div class="mr-h"${detail ? ' data-unfold="1"' : ''}><span class="v3r-n"><span class="v3r-u">${name}</span>${sub ? `<small class="v3r-l">${sub}</small>` : ''}</span><span class="v3r-m">${mid}</span><span class="v3r-v">${val}</span></div>`
    + (pv ? `<div class="mr-pv">${pv}</div>` : '') + (detail ? `<div class="mr-d">${detail}</div>` : '') + '</div>';
}

/**
 * v3List({ cols, rows, big }) -> a Victoria 3 state list: a strip of dark header cells, then one blue button plate per row.
 * cols: [[label, width]] (CSS grid widths); rows: [{ key, cells: [html], detail, title }].
 */
export function v3List({ cols, rows, big = false, empty = '' }) {
  const grid = cols.map((c) => c[1]).join(' ');
  const head = `<div class="v3hd" style="grid-template-columns:${grid}">${cols.map((c) => `<span>${esc(c[0])}</span>`).join('')}</div>`;
  const body = rows.map((r) => {
    const open = OPEN.has(r.key);
    return `<div class="mr${open ? ' open' : ''}${r.detail ? ' has' : ''}" data-rkey="${esc(r.key)}"${r.title ? ` title="${esc(r.title)}"` : ''}><div class="mr-h" style="grid-template-columns:${grid}"${r.detail ? ' data-unfold="1"' : ''}>`
      + r.cells.map((c, i) => `<span class="v3c${i ? '' : ' nm'}">${c}</span>`).join('') + `</div>${r.detail ? `<div class="mr-d">${r.detail}</div>` : ''}</div>`;
  }).join('');
  return `<div class="v3list${big ? ' big' : ''}">${head}${body || empty}</div>`;
}

/** v3Btn(o) -> actButton drawn as Victoria 3's blue button (Pause All, Resume All). */
export const v3Btn = (o) => actButton(o).replace('<button type="button"', '<button type="button" class="v3btn"').replace(/<span class="ic[^"]*"[^>]*>(?:<[^>]+>[^<]*<\/[^>]+>|[^<])*<\/span>/, '');

/** cmdAttrs({ cmd, args, slot, from, fmt, title ... }) -> the data attributes of an order button (same as actButton). */
export function cmdAttrs(o) {
  const at = [`data-cmd="${esc(o.cmd)}"`];
  if (o.args) at.push(`data-args="${esc(JSON.stringify(o.args))}"`);
  if (o.slot) at.push(`data-slot="${esc(o.slot)}"`);
  if (o.arg) at.push(`data-arg="${esc(o.arg)}"`);
  if (o.from != null) at.push(`data-from="${esc(String(o.from))}" data-fmt="${esc(o.fmt ?? '')}"`);
  return at.join(' ');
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
 * actButton({ cmd | preview, args, input, arg, scale, input2, arg2, slot, label, icon, from, fmt, title, after, disabled })
 * -> a command (data-cmd) or preview (data-preview) button. input / input2 = the numInput / selectInput key.
 */
export function actButton(o) {
  const at = [];
  if (o.cmd === 'state_build') o = { ...o, title: [o.title, shortcuts].filter(Boolean).join(' ') };
  if (o.cmd) at.push(`data-cmd="${esc(o.cmd)}"`);
  if (o.preview) at.push(`data-preview="${esc(o.preview)}"`);
  if (o.args) at.push(`data-args="${esc(JSON.stringify(o.args))}"`);
  if (o.input) at.push(`data-input="mn-${esc(o.input)}" data-arg="${esc(o.arg)}"${o.scale != null ? ` data-scale="${o.scale}"` : ''}`);
  if (o.input2) at.push(`data-input2="mn-${esc(o.input2)}" data-arg2="${esc(o.arg2)}"${o.scale2 != null ? ` data-scale2="${o.scale2}"` : ''}`);
  if (o.slot) at.push(`data-slot="${esc(o.slot)}"`);
  // from / fmt ('money-head' | 'pct'): the value in force; sending the same value is no order
  if (o.from != null) at.push(`data-from="${esc(String(o.from))}" data-fmt="${esc(o.fmt ?? '')}"`);
  if (o.title) at.push(`title="${esc(o.title)}"`);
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
  // the three questions stay, as the hover of one compact status line (no prose in a 440 px panel)
  return statusHtml({ tone, title, meaning: plainText(meaning), why, todo });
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
export const noteHtml = (ic, text) => `<p class="note" title="${esc(text)}">${icon(ic)}${esc(text)}</p>`;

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

/* ---- Victoria 3 Budget panel: 440 px column (head plate, tabs, foldable sections, unfolding rows) ---- */
.money { max-width: none; width: 100%; min-width: 0; overflow-x: hidden; font-size: 13px; }
.money .grid { grid-template-columns: minmax(0, 1fr); gap: 0; margin-bottom: 0; }
.money .lede { display: none; }                                   /* explanations are hovers; the panel carries no prose */
.money .mp-head { margin: 0 0 6px; background: linear-gradient(180deg, #2c3841, #1f2830); border: 1px solid #6f603888; border-radius: 4px; padding: 8px 10px 8px; box-shadow: inset 0 1px 0 #ffffff12, 0 2px 6px #0009; }
.money .mp-big { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; font: 700 24px var(--serif, Georgia, serif); line-height: 1.1; }
.money .mp-big small { font: 12px var(--sans, system-ui, sans-serif); color: var(--dim); }
.money .mp-tiles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; margin-top: 8px; }
.money .mp-t { display: grid; grid-template-columns: 18px minmax(0, 1fr); column-gap: 6px; align-items: center; padding: 5px 7px; border-radius: 4px; background: #00000030; border: 1px solid #ffffff12; border-left: 3px solid var(--gold-lo); min-width: 0; }
.money .mp-t .ic { grid-row: 1 / span 2; color: var(--gold); }
.money .mp-t b { font-size: 14px; white-space: normal; overflow-wrap: anywhere; }
.money .mp-t span.l { font-size: 11px; color: var(--dim); }
.money .tabs { flex-wrap: nowrap; gap: 2px; margin: 6px 0 8px; }
.money .tabs button { flex: 1 1 auto; min-width: 0; justify-content: center; padding: 6px 2px; font: 600 12px var(--title); font-variant: small-caps; letter-spacing: 0; white-space: nowrap; }
.money .tabs .ic { display: none; }                                /* V3 names every tab; no icons */
.money .card.msec { padding: 0; margin: 0 0 6px; }
.money .card h3.msec-h { margin: 0; cursor: pointer; user-select: none; font-size: 14px; }
.money .msec-h:hover { filter: brightness(1.15); }
.money .msec-n { flex: 1 1 auto; min-width: 0; }
.money .msec-t { margin-left: auto; font: 700 13px var(--sans, system-ui, sans-serif); font-variant: normal; letter-spacing: 0; color: var(--ink); }
.money .msec-b { padding: 6px 8px 8px; }
.money .msec.shut > .msec-b { display: none; }
.money .msec-ch { width: 0; height: 0; flex: none; border-left: 5px solid transparent; border-right: 5px solid transparent; border-top: 6px solid currentColor; transition: transform .12s; }
.money .msec.shut > .msec-h .msec-ch, .money .mr:not(.open) > .mr-h .msec-ch { transform: rotate(-90deg); }
.money .msec-ch.off { visibility: hidden; }
.money .mr-hd, .money .mr-h { display: grid; grid-template-columns: 10px minmax(0, 1fr) 118px 74px; gap: 6px; align-items: center; }
.money .mr-hd { grid-template-columns: minmax(0, 1fr) 118px 74px; padding: 0 4px 3px 20px; font-size: 11px; color: var(--dim); border-bottom: 1px solid var(--line); }
.money .mr-h { padding: 4px; min-height: 28px; }
.money .mr.has > .mr-h { cursor: pointer; }
.money .mr.has > .mr-h:hover { background: #ffffff0d; }
.money .mr { border-bottom: 1px solid #ffffff10; }
.money .mr-n { display: flex; gap: 5px; align-items: center; min-width: 0; white-space: normal; overflow-wrap: anywhere; }
.money .mr-c { text-align: right; white-space: nowrap; }
.money .mr-d { display: none; padding: 4px 4px 8px 20px; font-size: 12.5px; }
.money .mr.open > .mr-d { display: block; }
.money .mr-d .dl { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin: 3px 0; }
.money .mr-d .dl > .k { color: var(--dim); }
.money .mr-pv { padding: 0 4px 2px 20px; } .money .mr-pv:empty { display: none; }
.money .stp { display: inline-flex; align-items: center; justify-content: flex-end; gap: 3px; }
.money .stp-v { min-width: 56px; text-align: center; font-size: 12.5px; }
.money .stp-b { padding: 0 6px; min-width: 22px; height: 22px; line-height: 20px; font-weight: 700; }
.money .adv-line { font-size: 12.5px; padding: 4px 8px; margin-bottom: 6px; gap: 6px; }
.money .adv-line .adv-do { margin-left: 0; width: 100%; }
.money .adv-go { padding: 1px 6px; font-size: 11.5px; }
.money .note { font-size: 11.5px; display: block; margin: 3px 0; overflow-wrap: anywhere; }
.money .pv .note, .money .mr-pv .note { display: flex; }
.money .kv { grid-template-columns: minmax(0, 1fr); }
.money .tblwrap { overflow-x: visible; }
.money table.kt { width: 100%; table-layout: auto; font-size: 11.5px; }
.money table.kt th, .money table.kt td { padding: 2px 4px; white-space: normal; overflow-wrap: anywhere; }
.money table.kt td.n, .money table.kt th.n { white-space: nowrap; overflow-wrap: normal; }
.money .tool { grid-template-columns: minmax(0, 1fr); gap: 4px; }
.money input[type=number] { width: 72px; }
.money .cb-nb { min-width: 0; } .money .cards { grid-template-columns: minmax(0, 1fr); }
.money .adv-q { grid-template-columns: minmax(0, 1fr); }
.money .cash-chart svg { max-width: 100%; } .money .cycle { max-width: 100%; }

/* ---- Victoria 3 Budget panel, close replica: top illustration with the weekly balance, four tabs, header bands
   (title left, total right; centred when there is no total), 40 px lines (orange name, small grey line under it, a
   control in the middle, the money right), five-coin level selectors, blue button plates for state lists, Assets bars
   and entry boxes. Our own drawing: no Victoria 3 art. ---- */
.money { --v3-or: #e8a35f; --v3-gold: #d9b35c; --v3-txt: #d6dde3; --v3-pos: #7fd37a; --v3-neg: #e5604f; --v3-dim: #8f9396;
  --v3-band: linear-gradient(180deg, #3a5874 0%, #2b4560 50%, #22384f 100%); --v3-edge: #a98a4c; font: 15px/1.3 var(--serif); }
.money .mp-head.v3-illu { position: relative; height: 96px; margin: 0 0 8px; padding: 0; border: 1px solid #00000099; border-radius: 0; box-shadow: inset 0 0 40px #000c;
  background:
    radial-gradient(ellipse 18% 30% at 12% 70%, #8d7a4a55, transparent 70%), radial-gradient(ellipse 14% 22% at 86% 35%, #8d7a4a4d, transparent 70%),
    radial-gradient(circle at 20% 72%, #b59a5a33 0 6px, transparent 7px), radial-gradient(circle at 23% 66%, #b59a5a33 0 5px, transparent 6px),
    radial-gradient(circle at 82% 40%, #b59a5a2e 0 6px, transparent 7px), radial-gradient(circle at 79% 30%, #b59a5a2e 0 5px, transparent 6px),
    repeating-linear-gradient(125deg, #ffffff05 0 2px, transparent 2px 7px),
    radial-gradient(ellipse at 50% 50%, #3b3f3a 0%, #262a29 55%, #181b1c 100%);
  display: flex; align-items: center; justify-content: center; }
.money .mp-head.v3-illu::after { content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 3px; background: linear-gradient(90deg, transparent, #a98a4c, transparent); }
.money .mp-big { display: block; text-align: center; font: 400 40px/1 var(--serif); text-shadow: 0 2px 4px #000; }
.money .mp-big .v3m { font-size: 40px; }
.money .mp-big .v3l { font-size: 38px; }
/* tabs */
.money .tabs { display: flex; flex-wrap: nowrap; gap: 4px; margin: 0 0 6px; padding: 0 2px; border-bottom: 2px solid #8a6f3c; }
.money .tabs button { flex: 1 1 0; min-width: 0; height: 40px; margin-bottom: -2px; padding: 0 4px; border: 1px solid #6e5a32; border-bottom: none; border-radius: 9px 9px 0 0;
  background: linear-gradient(180deg, #33363a, #24272a); color: #9d9f9c; font: 400 17px var(--serif); font-variant: normal; letter-spacing: 0; text-transform: none; box-shadow: inset 0 1px 0 #ffffff14; justify-content: center; }
.money .tabs button:hover { color: #d8d8d0; }
.money .tabs button.on { background: linear-gradient(180deg, #4b4834, #34321f); border-color: #cfae62; color: #fff; font-weight: 700; box-shadow: inset 0 1px 0 #ffffff26, 0 -2px 6px #0008; }
.money .tabs .ic { display: none; }
/* sections: V3 header bands */
.money .card, .money .card.msec, .money .card.msec.v3b { background: none; border: none; border-radius: 0; box-shadow: none; padding: 0; margin: 0 0 10px; }
.money .card h3, .money .card h3.msec-h, .money .card.v3b > h3.msec-h { display: flex; align-items: center; gap: 8px; margin: 0 0 4px; min-height: 40px; padding: 4px 12px; background: var(--v3-band);
  border-top: 1px solid var(--v3-edge); border-bottom: 2px solid var(--v3-edge); font: 400 21px var(--serif); font-variant: normal; letter-spacing: .01em; color: var(--v3-txt); text-shadow: 0 1px 2px #000; }
.money .card h3 > .ic, .money .msec-h > .ic, .money .msec-ch { display: none; }
.money .msec-n { flex: 1 1 auto; }
.money .msec:not(.has-t) > .msec-h .msec-n { text-align: center; color: var(--v3-or); }
.money .card .msec-t, .money .card.v3b .msec-t { margin-left: auto; font: 400 21px var(--serif); color: var(--v3-txt); }
.money .msec-b, .money .card.v3b > .msec-b { padding: 0 6px 4px; }
.money .msec.shut > .msec-h { opacity: .85; }
/* money figure: gold £ then the signed amount */
.money .v3m { display: inline-flex; align-items: baseline; gap: 3px; white-space: nowrap; font: 400 17px var(--serif); color: var(--v3-txt); }
.money .v3m .v3l { font-style: normal; font-weight: 700; color: var(--v3-gold); margin-right: 3px; font-size: 1.05em; text-shadow: 0 1px 1px #000; }
.money .v3m .ar { font-weight: 400; }
.money .v3m-pos { color: var(--v3-pos); } .money .v3m-neg { color: var(--v3-neg); } .money .v3m-zero { color: var(--v3-dim); } .money .v3m-zero .v3l { color: #8a7a55; }
.money .v3m.ex { cursor: help; text-decoration: none; }
/* lines */
.money .mr { border-bottom: 1px solid #ffffff12; }
.money .mr.v3r > .mr-h { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(66px, auto); align-items: center; gap: 6px; min-height: 40px; padding: 2px 6px; }
.money .mr.v3r.tall > .mr-h { min-height: 52px; }
.money .inst-locked { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 12px; }
.money .inst-locked .mr.v3r > .mr-h { grid-template-columns: 1fr; }
.money .inst-locked .v3r-m, .money .inst-locked .v3r-v { display: none; }
.money[data-screen="institutions"] .mr.v3r > .mr-h { padding-block: 9px; }
.money[data-screen="institutions"] .v3r-v { white-space: normal; }
.money .v3r-n { display: flex; flex-direction: column; min-width: 0; }
.money .v3r-u { color: var(--v3-or); font: 400 16px var(--serif); white-space: normal; overflow-wrap: anywhere; display: flex; align-items: center; gap: 6px; }
.money .v3r-u .ic { color: var(--v3-gold); }
.money .v3r-l { color: #b9bcbd; font: 12.5px var(--sans, system-ui, sans-serif); white-space: normal; overflow-wrap: anywhere; }
.money .v3r-m { display: flex; align-items: center; gap: 6px; }
.money .v3r-v { text-align: right; }
/* Bureaucracy reports quantities instead of a single price. Give its action a separate line. */
.money .mr.v3r[data-rkey="sp:bureaucracy"] > .mr-h {
  grid-template-columns: 1fr 44%;
  grid-template-areas: "name totals" "build build";
  padding-block: 6px;
}
.money [data-rkey="sp:bureaucracy"] .v3r-n { grid-area: name; }
.money [data-rkey="sp:bureaucracy"] .v3r-v { grid-area: totals; }
.money [data-rkey="sp:bureaucracy"] .v3r-m { grid-area: build; }
.money [data-rkey="sp:bureaucracy"] .v3r-m:empty { display: none; }
.money .mr.has > .mr-h { cursor: pointer; } .money .mr.has > .mr-h:hover { background: #ffffff0a; }
.money .mr-d { padding: 6px 10px 10px; margin: 0 4px 6px; background: #00000040; border: 1px solid #ffffff12; border-radius: 4px; font: 13px var(--sans, system-ui, sans-serif); }
.money .mr-d .dl > .k { color: var(--v3-or); font-family: var(--serif); }
/* five-coin level selector */
.money .cn { display: inline-flex; align-items: center; gap: 0; padding: 2px 4px; height: 34px; border-radius: 19px; background: #0d1114; border: 1px solid #ffffff14; box-shadow: inset 0 2px 4px #000; }
.money .cn-b { position: relative; width: 28px; height: 28px; min-width: 0; padding: 0; border: 2px solid transparent; border-radius: 5px; background: none; box-shadow: none; cursor: pointer; }
.money .cn-b.on { border-color: #d8bb72; box-shadow: 0 0 6px #d8bb7255, inset 0 0 6px #d8bb7233; cursor: default; }
.money .cn-b:disabled:not(.on) { cursor: default; }
.money .cn-b.off { opacity: .3; }
.money .cn-b:not(:disabled):hover { background: #ffffff10; }
.money .cn-b i { position: absolute; left: 50%; top: 50%; width: 18px; height: 8px; transform: translate(-50%, -30%); border-radius: 50%; }
.money .cn-1 i { background: radial-gradient(ellipse at 40% 35%, #e3a37a, #9a5a35 70%, #5e3218); box-shadow: 0 2px 0 #4a2612; }
.money .cn-2 i { background: radial-gradient(ellipse at 40% 35%, #e9eef2, #9aa6b0 70%, #5b6770); box-shadow: 0 2px 0 #4a545c; }
.money .cn-3 i { background: radial-gradient(ellipse at 40% 35%, #e9eef2, #9aa6b0 70%, #5b6770); box-shadow: 0 2px 0 #4a545c, 0 -3px 0 -1px #8d99a3, 0 -5px 0 -1px #c4ccd3; }
.money .cn-4 i { background: radial-gradient(ellipse at 40% 35%, #fbe6a0, #d0a13e 70%, #80601c); box-shadow: 0 2px 0 #6a4e14; }
.money .cn-5 i { background: radial-gradient(ellipse at 40% 35%, #fbe6a0, #d0a13e 70%, #80601c); box-shadow: 0 2px 0 #6a4e14, 0 -3px 0 -1px #b88d32, 0 -5px 0 -1px #e7c46a, 0 -8px 0 -1px #b88d32, 0 -10px 0 -1px #f0d27e; }
/* V3 blue buttons (Pause All / Resume All) and small round icon buttons */
.money .v3btn { display: inline-flex; align-items: center; justify-content: center; min-width: 124px; height: 26px; padding: 0 12px; border: 1px solid #b59a5e; border-radius: 2px;
  background: linear-gradient(180deg, #3f4c8e, #283266); color: #e4e6f2; font: 400 16px var(--serif); box-shadow: inset 0 1px 0 #ffffff30, 0 1px 2px #000; }
.money .v3btn .ic { display: none; }
.money .v3btn:hover:not(:disabled) { filter: brightness(1.2); } .money .v3btn:disabled { opacity: .55; }
.money .v3stack { display: flex; flex-direction: column; gap: 4px; padding: 4px; border: 1px solid #a98a4c66; background: #0000002a; }
.money .rb { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; padding: 0; border-radius: 50%; border: 2px solid #1c2226;
  background: radial-gradient(circle at 40% 35%, #47627c, #22374c 70%); box-shadow: 0 0 0 1px #8fa1b2aa, 0 2px 3px #000; }
.money .rb .ic { width: 20px !important; height: 20px !important; }
.money .rb.plus { font: 700 20px/1 var(--sans, system-ui, sans-serif); color: #e7d7a8; }
.money .v3icons { display: flex; flex-wrap: wrap; gap: 3px; margin-top: 4px; }
/* state lists: header strip of dark cells, rows as blue button plates */
.money .v3hd { display: grid; gap: 3px; margin: 2px 0 4px; }
.money .v3hd > span { display: flex; align-items: center; justify-content: center; height: 30px; padding: 0 6px; background: linear-gradient(180deg, #23272a, #15181a); border: 1px solid #6f5d38; color: #d9cca8; font: 400 15px var(--serif); white-space: nowrap; overflow: hidden; }
.money .v3hd > span.on { color: #e8a35f; }
.money .v3list .mr { border: none; margin: 0 0 4px; }
.money .v3list .mr > .mr-h { display: grid; gap: 3px; align-items: center; min-height: 40px; padding: 0 10px; border: 1px solid #0b0f14; border-radius: 4px;
  background: linear-gradient(180deg, #485a74 0%, #3a4b63 48%, #33435a 100%); box-shadow: inset 0 1px 0 #ffffff30, inset 0 -1px 0 #00000055, 0 1px 2px #000a; }
.money .v3list.big .mr > .mr-h { min-height: 48px; }
.money .v3list .mr.has > .mr-h:hover { background: linear-gradient(180deg, #546985 0%, #445771 48%, #3b4d66 100%); }
.money .v3list .v3c { text-align: right; white-space: nowrap; overflow: hidden; }
.money .v3list .v3c.nm { text-align: left; color: #f2f2ee; font: 700 17px var(--serif); text-shadow: 0 1px 2px #000; white-space: normal; overflow-wrap: anywhere; }
.money .v3list .v3c.nm a { color: inherit; text-decoration: none; }
.money .v3list .v3c .v3m { font-size: 16px; }
.money .ok-x { margin-left: 3px; font-weight: 700; } .money .ok-x.y { color: var(--v3-pos); } .money .ok-x.n { color: var(--v3-neg); }
/* Assets: bars and entry boxes */
.money .as-bar { display: flex; align-items: stretch; position: relative; height: 45px; margin: 6px 4px; border: 1px solid #000; border-radius: 3px; background: #121619; box-shadow: inset 0 2px 4px #000, 0 0 0 1px #6e5d3c; overflow: hidden; }
.money .as-bl { position: relative; z-index: 2; display: flex; align-items: center; padding: 0 16px; min-width: 160px; background: linear-gradient(180deg, #c09245, #8f6a2b 55%, #6e4f1e); color: #f6ead0; font: 400 21px var(--serif); text-shadow: 0 1px 2px #000; box-shadow: 2px 0 4px #000a; }
.money .as-bt { position: absolute; inset: 0; z-index: 0; }
.money .as-bf { display: block; height: 100%; opacity: .35; background: linear-gradient(180deg, #c09245, #6e4f1e); }
.money .as-bf.as-blue { background: linear-gradient(180deg, #5b7ea3, #2b4560); } .money .as-bf.as-warn { background: linear-gradient(180deg, #c98a2a, #7c4f12); } .money .as-bf.as-neg { background: linear-gradient(180deg, #b0503f, #6a2219); }
.money .as-bv { position: relative; z-index: 2; margin-left: auto; display: flex; align-items: center; padding: 0 14px; color: #fff; font: 400 21px var(--serif); text-shadow: 0 1px 2px #000; white-space: nowrap; }
.money .as-bv .v3m { font-size: 21px; color: #fff; }
.money .as-row, .money .kvt { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 54px; margin: 6px 4px; padding: 6px 16px; border: 1px solid #8a8a8a66; border-radius: 7px;
  background: linear-gradient(180deg, #1f2428, #181c1f); box-shadow: inset 0 1px 0 #ffffff12; font: 400 20px var(--serif); }
.money .as-row.dark { min-height: 45px; border-radius: 3px; border-color: #000; box-shadow: inset 0 2px 4px #000, 0 0 0 1px #6e5d3c; background: #121619; }
.money .as-k { color: var(--v3-or); white-space: nowrap; flex: none; } .money .as-v { color: #fff; text-align: right; min-width: 0; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px; }
.money .as-v .chip, .money .kvt .chip { white-space: normal; max-width: 100%; height: auto; }
.money .as-v .v3m { font-size: 20px; }
.money .as-loan { display: flex; justify-content: center; gap: 28px; flex-wrap: wrap; margin: 8px 0; font: 400 19px var(--serif); color: #dadcd8; }
.money .as-loan .as-k { color: #dadcd8; } .money .as-loan .as-kv:last-child .as-k { color: var(--v3-or); }
.money .as-loan b { color: #fff; font-weight: 400; }
.money .as-plate { display: flex; align-items: center; justify-content: center; width: 250px; height: 64px; margin: 8px auto; border: 1px solid #000; border-radius: 3px; background: linear-gradient(180deg, #4a4f53, #2c3033); color: #ddd; font: 400 18px var(--serif); box-shadow: inset 0 1px 0 #ffffff22, 0 0 0 1px #6e5d3c; }
.money .as-plate.neg { color: #ffd2c8; background: linear-gradient(180deg, #6a2a22, #3d1510); }
.money .as-do { display: flex; justify-content: center; gap: 6px; margin: 6px 0; }
/* our extra blocks in V3 form: key-value tiles as entry boxes, tables as dark strips */
.money .kv { display: block; }
.money .kvt { display: flex; min-height: 44px; font-size: 16px; }
.money .kvt > .ic { display: none; }
.money .kvt > span:nth-of-type(1) { color: var(--v3-or); font: 400 16px var(--serif); }
.money .kvt > span:nth-of-type(1) { flex: none; }
.money .kvt > span:nth-of-type(2) { color: #fff; font: 400 16px var(--serif); text-align: right; justify-content: flex-end; min-width: 0; }
.money table.kt th { background: linear-gradient(180deg, #23272a, #15181a); color: #d9cca8; font: 400 13px var(--serif); border: 1px solid #6f5d38; }
.money table.kt td { border-bottom: 1px solid #ffffff12; }
/* the deficit line (ours: V3 shows the balance only) */
.money .adv-line { margin: 0 4px 8px; border: 1px solid #a98a4c66; border-left: 4px solid var(--v3-neg); border-radius: 3px; background: #2a1715cc; font: 400 15px var(--serif); }
.money .adv-line.adv-warn { border-left-color: #e0a040; background: #2a2015cc; }
.money .adv-go { font: 400 14px var(--serif); }
.money .stp-b { width: 24px; height: 24px; min-width: 24px; padding: 0; border-radius: 50%; border: 1px solid #3a2a0c; color: #1a1004; font-weight: 900; background: radial-gradient(circle at 35% 30%, #f6e3a2, #c99b40 55%, #6d5019); }
.money .stp { gap: 4px; padding: 2px 4px; border-radius: 15px; background: #0d1114; border: 1px solid #ffffff14; }
.money .stp-v { color: #f1e6c8; font: 600 14px var(--serif); min-width: 56px; }
.money .note { color: #a9adae; }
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
  return headHtml(m) + `<div class="tabs" role="tablist">${tabs}</div><div class="mbody" data-tabbody="${esc(tab.id)}">${tab.html(m)}</div>`;
}

/** headHtml(m) -> Victoria 3's top illustration: the weekly balance, large and centred (its ledger on hover). */
export function headHtml(m) {
  const b = budget.balanceOf(m);
  return `<div class="mp-head v3-illu" title="${esc(b.title)}"><div class="mp-big">${b.v3}</div></div>`;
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
  const wanted = inPolitics ? institutions.wants() : [...(tab?.wants?.(m) ?? []), ...(tab === budget ? [] : budget.headWants(m))];   // the head plate reads the 4-week balance on every tab
  for (const w of wanted) {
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
  const html = inPolitics ? institutions.html(model()) : pageHtml(model(), tabId);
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

/** reveal(anchor): unfold the section and row that hold a [data-anchor], redraw, scroll to it. */
function reveal(anchor) {
  const box = root.querySelector(`[data-anchor="${anchor}"]`);
  if (!box) return;
  const nxt = !box.children.length && box.nextElementSibling?.classList.contains('msec') ? box.nextElementSibling : null;   // an empty anchor marks the section after it
  if (nxt?.dataset.sec) FOLD.set(nxt.dataset.sec, false);
  const sec = box.closest('.msec'), row = box.closest('.mr');
  if (sec?.dataset.sec) FOLD.set(sec.dataset.sec, false);
  if (row?.dataset.rkey) OPEN.add(row.dataset.rkey);
  if (box.tagName === 'DETAILS') box.open = true;
  lastHtml = ''; render();
  const b2 = root.querySelector(`[data-anchor="${anchor}"]`) ?? box;
  b2.scrollIntoView?.({ behavior: 'smooth', block: 'start' }); b2.classList.add('flash'); setTimeout(() => b2.classList.remove('flash'), 900);
}

function onClick(e) {
  const j = e.target.closest?.('[data-jump]');
  if (j && root.contains(j)) { reveal(j.dataset.jump); return; }
  const fo = e.target.closest?.('[data-fold]');
  if (fo && root.contains(fo)) {
    const k = fo.dataset.fold, sec = fo.closest('.msec');
    FOLD.set(k, !sec.classList.contains('shut'));
    sec.classList.toggle('shut'); fo.setAttribute('aria-expanded', String(!sec.classList.contains('shut'))); lastHtml = '';
    return;
  }
  const so = e.target.closest?.('[data-sort][data-sort-scope^="mn:"]');
  if (so && root.contains(so)) {
    const sc = so.dataset.sortScope.slice(3);
    SORTS_SET(sc, so.dataset.sort);
    lastHtml = ''; render();
    return;
  }
  const un = e.target.closest?.('[data-unfold]');
  if (un && root.contains(un) && !e.target.closest('button, a, input, select, label, [data-open], [data-explain], [data-cmd], [data-tab]')) {
    const row = un.closest('.mr'), k = row.dataset.rkey;
    if (OPEN.has(k)) OPEN.delete(k); else OPEN.add(k);
    row.classList.toggle('open'); lastHtml = '';
    return;
  }
  const t = e.target.closest?.('[data-tab]');
  if (t && root.contains(t)) {
    const was = t.dataset.tab;
    if (was === 'banks') FOLD.set('Banks by nation', false);
    tabId = tabKey(was); lastHtml = '';
    ctxRef.bus?.emit('open', { screen: id, tab: tabId });
    render(); fetchWants(model());
    return;
  }
  const c = e.target.closest?.('[data-cmd]');
  if (c && root.contains(c) && !c.disabled) {
    const args = argsOf(c);
    if (!args) { showPreview(c.dataset.slot ?? c.dataset.cmd, `<span class="note">${icon('warning')}Enter a number first.</span>`); return; }
    if (c.dataset.cmd === 'state_build') Object.assign(args, buildClick(e, args));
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
    if (c.dataset.from != null && c.dataset.arg && Number.isFinite(Number(args[c.dataset.arg]))) {
      const from = Number(c.dataset.from), to = Number(args[c.dataset.arg]);
      const f = (v) => (c.dataset.fmt === 'pct' ? fmtPctI(v) : c.dataset.fmt === 'money-head' ? `${fmtMoneyI(v)} a head a year` : String(v));
      if (Math.abs(to - from) < 1e-9) { showPreview(c.dataset.slot ?? c.dataset.cmd, `<span class="note">${icon('info')}That is the rate now (${esc(f(from))}): nothing to change.</span>`); return; }
    }
    send();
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
export function restoreVisit(v) { if (v?.tabId && tabById(v.tabId)) { tabId = tabKey(v.tabId); lastHtml = ''; } }

// Politics uses the same order feedback, expandable rows and weekly details as Budget.
const services = [
  ['police', 'policing', m => budget.securityRowHtml(m,'police')],
  ['home_affairs', 'internal_security', m => budget.securityRowHtml(m,'home_affairs')],
  ['schools', 'education', budget.schoolsRowHtml],
  ['health', 'health_system', budget.healthRowHtml],
  ['workplace', 'working_hours', budget.workplaceRowHtml],
  ['socialSecurity', 'poor_relief', budget.socialSecurityRowHtml],
].filter(([, , row]) => row);

export const institutions = {
  mount(el, ctx) { mount(el, ctx, true); },
  update, unmount,
  wants: () => ['bureaucracy', ...services.map(([key]) => key)].map(key => ({ key, what: key, every: 1 })),
  html(m) {
    const rows = services.map(([key, group, row]) => {
      const service = m.get(key);
      if (!service) return '';
      return service.max > 0 ? row(m)
        : `<div class="inst-locked">${row(m)}${openBtn('laws', { group }, 'Review law', 'laws')}</div>`;
    }).join('');
    return cardHtml('Bureaucracy', 'scroll', budget.bureaucracyRowHtml(m), 'v3b')
      + cardHtml('Institutions', 'book', noteHtml('timer', 'Size changes daily. New orders and reports take effect at the weekly close.') + rows + budget.colonialRowHtml(), 'v3b');
  },
};
let inPolitics = false;

export function mount(el, ctx, politics = false) {
  inPolitics = politics;
  ensureCss();
  ctxRef = ctx; lastHtml = ''; lastSnap = ctx.store?.snap ?? null;
  // alerts, the top-bar dial and other screens ask for 'credit', 'central' or 'banks': all open the Credit tab
  const want = inPolitics ? null : ctx.args?.tab;
  if (ctx.args?.highlight === 'works') FOLD.set('Public works and auto-budget', false);
  if (want && tabById(want)) { tabId = tabKey(want); if (want === 'banks') FOLD.set('Banks by nation', false); }
  el.innerHTML = `<section class="money" data-screen="${inPolitics ? 'institutions' : 'money'}"></section>`;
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
  // Keep focus and pending orders intact. Only six small size labels
  // change between weekly reports.
  const offDay = ctx.bus?.on?.('institution-day', sizes => {
    for (const el of r.querySelectorAll('[data-service-size]')) {
      const size = sizes?.[el.dataset.serviceSize];
      if (Number.isFinite(size)) el.textContent = size.toFixed(4);
    }
  });
  offs = [() => offDay?.(), () => offOrder?.(), () => { r.removeEventListener('click', onClick); r.removeEventListener('change', onInput); r.removeEventListener('input', onInput);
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
