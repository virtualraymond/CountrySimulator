// Tables (pure HTML strings). Cells are trusted HTML from the kit (escape plain text with esc()).
//
//   table({ cols: [{ key, label, icon?, num?, title?, sort? }], rows: [{ key?, cells: { key: html }, cls?, sv? }], empty?, caption?, iconHead?, sortScope?, sort?, sortId? })
//     iconHead: true -> column headers that have an icon show only the icon (18 px) with the label as tooltip (V3 style)
//     sortScope + sort: columns with `sort: true` get clickable headers (kit/sort.js); the caller sorts the rows and handles the click
//     sortId: self-sorting table. Columns with `sort: true` get clickable headers and the table sorts itself (high to low, low to
//       high, table order; missing last): the order is kept for the session under that id and applied again on every redraw, and one
//       click handler here reorders the rows in place, so the screen needs no code. A row's sort value for a column is
//       row.sv[key] when given, else it is read from the cell text (a number such as "£1.2k" or "35%", else the text).

import { esc, attrs } from './html.js';
import { icon } from './icons.js';
import { sortMark, sortAttrs, sortRows, nextSort, SORT_CSS } from './sort.js';

const SORTS = new Map();   // sortId -> { key, dir }, for the session

const ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };
const plain = (html) => String(html ?? '').replace(/<[^>]*>/g, ' ').replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENT[m]).replace(/\s+/g, ' ').trim();
const MULT = { k: 1e3, m: 1e6, b: 1e9 };

/** cellValue(text) -> a number, a lower-case string, or null (nothing to sort by). */
export function cellValue(text) {
  const t = String(text ?? '').trim();
  if (!t || /^(—|–|-|…|\.\.\.|n\/a|not yet|none|no limit)$/i.test(t)) return null;
  const m = /^[^\d.\-−\p{L}]*([-−])?\s*(\d[\d,]*\.?\d*|\.\d+)\s*([kKmMbB](?![\p{L}])|%)?/u.exec(t);
  if (m) {
    let v = Number(m[2].replace(/,/g, ''));
    if (Number.isFinite(v)) { if (m[3] && MULT[m[3].toLowerCase()]) v *= MULT[m[3].toLowerCase()]; return m[1] ? -v : v; }
  }
  return t.toLowerCase();
}

function rowValues(cols, r) {
  const sv = {};
  for (const c of cols) if (c.sort) sv[c.key] = r.sv && c.key in r.sv ? r.sv[c.key] : cellValue(plain(r.cells[c.key]));
  return sv;
}

/** the columns that sort as numbers: more than half of their values are numbers (the rest read as missing) */
function numericCols(cols, svs) {
  const out = new Set();
  for (const c of cols) {
    if (!c.sort) continue;
    const vs = svs.map((s) => s[c.key]).filter((v) => v != null);
    if (c.num || (vs.length && vs.filter((v) => typeof v === 'number').length * 2 > vs.length)) out.add(c.key);
  }
  return out;
}

/** rowsFromHtml(n, html) -> table() rows from finished '<tr><td>..</td></tr>' markup: cell i is column key 'a', 'b', ... (cells beyond n are dropped). */
export function rowsFromHtml(n, html) {
  const out = [];
  for (const m of String(html ?? '').matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const tds = [...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((x) => x[1]);
    out.push({ cells: Object.fromEntries(Array.from({ length: n }, (_, i) => [String.fromCharCode(97 + i), tds[i] ?? ''])) });
  }
  return out;
}

export function table({ cols, rows, empty = 'Nothing to show', caption = null, cls = '', iconHead = false, sortScope = null, sort = null, sortId = null }) {
  let selfSort = null, svs = null;
  if (sortId && rows.length) {
    svs = rows.map((r) => rowValues(cols, r));
    const numeric = numericCols(cols, svs);
    for (const s of svs) for (const k of Object.keys(s)) if (numeric.has(k) ? typeof s[k] !== 'number' : false) s[k] = null;
    selfSort = SORTS.get(sortId) ?? { key: null, dir: -1 };
    sortScope = `auto:${sortId}`; sort = selfSort;
    cols = cols.map((c) => (c.sort ? { ...c, numeric: numeric.has(c.key) } : c));
    const order = rows.map((r, i) => ({ r, s: svs[i], i }));
    const keyed = sortRows(order, selfSort, Object.fromEntries(cols.filter((c) => c.sort).map((c) => [c.key, (o) => o.s[c.key]])));
    rows = keyed.map((o) => ({ ...o.r, _sv: o.s, _i: o.i }));
  }
  const head = cols.map((c) => {
    const sAttr = sortScope && c.sort ? ` ${sortAttrs(sortScope, c.key, sort, c.title ?? c.label)}${sortId ? ` data-sort-num="${c.numeric ? 1 : 0}"` : ''}` : '';
    const mark = sortScope && c.sort ? sortMark(sort, c.key) : '';
    return iconHead && c.icon
      ? `<th${c.num ? ' class="n ih"' : ' class="ih"'} scope="col"${sAttr || ` title="${esc(c.title ?? c.label)}"`}>${icon(c.icon, { size: 18, label: c.label || c.title || c.icon })}<span class="sr">${esc(c.label)}</span>${mark}</th>`
      : `<th${c.num ? ' class="n"' : ''} scope="col"${sAttr || (c.title ? ` title="${esc(c.title)}"` : '')}>${c.icon ? icon(c.icon) : ''}${esc(c.label)}${mark}</th>`;
  }).join('');
  const body = rows.length
    ? rows.map((r) => `<tr${attrs({ class: r.cls ?? null, 'data-key': r.key ?? null, 'data-i': r._i ?? null, 'data-sortv': r._sv ? JSON.stringify(Object.fromEntries(Object.entries(r._sv).filter(([, v]) => v != null))) : null })}>${cols.map((c) => `<td${c.num ? ' class="n"' : ''}>${r.cells[c.key] ?? ''}</td>`).join('')}</tr>`).join('')
    : `<tr><td colspan="${cols.length}" class="empty-row">${icon('info')}${esc(empty)}</td></tr>`;
  ensureSortCss();
  return `<table class="kt ${esc(cls)}">${caption ? `<caption>${esc(caption)}</caption>` : ''}<thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

// ---- self-sorting tables: the header click (one listener for the page) reorders the rows in place
function ensureSortCss() {
  if (typeof document === 'undefined' || document.getElementById('css-kit-sort')) return;
  const st = document.createElement('style'); st.id = 'css-kit-sort'; st.textContent = SORT_CSS; document.head.append(st);
}

function resort(th) {
  const id = th.dataset.sortScope.slice(5), key = th.dataset.sort;
  const next = nextSort(SORTS.get(id), key, th.dataset.sortNum === '1');
  SORTS.set(id, next);
  const tbl = th.closest('table'), body = tbl?.tBodies?.[0];
  if (!body) return;
  const rows = [...body.rows].filter((r) => r.dataset.sortv);
  const info = rows.map((r) => { let s = {}; try { s = JSON.parse(r.dataset.sortv); } catch { /* keep {} */ } return { r, s, i: Number(r.dataset.i) || 0 }; });
  const sorted = next.key ? sortRows(info, next, { [next.key]: (o) => o.s[next.key] }) : info.slice().sort((a, b) => a.i - b.i);
  for (const o of sorted) body.append(o.r);
  for (const h of tbl.querySelectorAll('thead th[data-sort]')) {
    const on = h.dataset.sort === next.key;
    h.setAttribute('aria-sort', on ? (next.dir === 1 ? 'ascending' : 'descending') : 'none');
    h.querySelector('.srt-m')?.remove();
    if (on) h.insertAdjacentHTML('beforeend', sortMark(next, next.key));
  }
}

if (typeof document !== 'undefined' && !globalThis.__ktSortWired) {
  globalThis.__ktSortWired = true;
  document.addEventListener('click', (e) => {
    const th = e.target?.closest?.('th[data-sort][data-sort-scope^="auto:"]');
    if (th) resort(th);
  });
}
