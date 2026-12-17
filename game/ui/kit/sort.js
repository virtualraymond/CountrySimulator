// Sortable tables (shared). A sort is { key, dir } with dir 1 (ascending) or -1 (descending); key null = table order.
// Click a header: first click sorts by that column (numbers high to low, names A to Z), second click flips it,
// third click goes back to the table order. Missing values always go last.
//
//   sortRows(rows, sort, getters)       -> a new array, stable; getters: { key: row => number | string | null }
//   nextSort(sort, key, numeric = true) -> the sort after a click on `key`
//   sortMark(sort, key)                 -> the ▲ / ▼ mark (empty when not sorted by key)
//   sortAttrs(scope, key, sort, title)  -> attributes for a clickable header: data-sort, data-sort-scope, aria-sort, title
//   SORT_CSS                            -> the header look (injected by each screen with its own CSS)

import { esc } from './html.js';

const missing = (v) => v == null || (typeof v === 'number' && !Number.isFinite(v));

export function sortRows(rows, sort, getters) {
  const get = sort?.key ? getters?.[sort.key] : null;
  if (!get) return rows.slice();
  const dir = sort.dir === 1 ? 1 : -1;
  return rows.map((r, i) => ({ r, i, v: get(r) })).sort((a, b) => {
    const ma = missing(a.v), mb = missing(b.v);
    if (ma || mb) return ma === mb ? a.i - b.i : ma ? 1 : -1;
    const c = typeof a.v === 'string' || typeof b.v === 'string' ? String(a.v).localeCompare(String(b.v)) : a.v - b.v;
    return c ? c * dir : a.i - b.i;
  }).map((x) => x.r);
}

export function nextSort(sort, key, numeric = true) {
  const first = numeric ? -1 : 1;
  if (sort?.key !== key) return { key, dir: first };
  if (sort.dir === first) return { key, dir: -first };
  return { key: null, dir: -1 };
}

export const sortMark = (sort, key) => (sort?.key === key ? `<b class="srt-m">${sort.dir === 1 ? '▲' : '▼'}</b>` : '');

export function sortAttrs(scope, key, sort, title = '') {
  const on = sort?.key === key;
  const aria = on ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none';
  const hint = on ? (sort.dir === 1 ? 'sorted low to high; click to flip' : 'sorted high to low; click to flip') : 'click to sort';
  return `data-sort="${esc(key)}" data-sort-scope="${esc(scope)}" aria-sort="${aria}" title="${esc(title ? `${title} (${hint})` : hint)}" tabindex="0"`;
}

export const SORT_CSS = `
[data-sort] { cursor: pointer; user-select: none; }
[data-sort]:hover { color: var(--gold-hi); background-color: #ffffff10; }
[data-sort][aria-sort="ascending"], [data-sort][aria-sort="descending"] { color: var(--gold-hi); box-shadow: inset 0 -2px 0 var(--gold); }
.srt-m { margin-left: 3px; font-size: 9px; color: var(--gold-hi); vertical-align: middle; }
`;
