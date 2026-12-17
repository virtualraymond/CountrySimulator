// Tables (pure HTML strings). Cells are trusted HTML from the kit (escape plain text with esc()).
//
//   table({ cols: [{ key, label, icon?, num?, title? }], rows: [{ key?, cells: { key: html }, cls? }], empty?, caption?, iconHead? })
//     iconHead: true -> column headers that have an icon show only the icon (18 px) with the label as tooltip (V3 style)

import { esc, attrs } from './html.js';
import { icon } from './icons.js';

export function table({ cols, rows, empty = 'Nothing to show', caption = null, cls = '', iconHead = false }) {
  const head = cols.map((c) => (iconHead && c.icon
    ? `<th${c.num ? ' class="n ih"' : ' class="ih"'} scope="col" title="${esc(c.title ?? c.label)}">${icon(c.icon, { size: 18, label: c.label || c.title || c.icon })}<span class="sr">${esc(c.label)}</span></th>`
    : `<th${c.num ? ' class="n"' : ''} scope="col"${c.title ? ` title="${esc(c.title)}"` : ''}>${c.icon ? icon(c.icon) : ''}${esc(c.label)}</th>`)).join('');
  const body = rows.length
    ? rows.map((r) => `<tr${attrs({ class: r.cls ?? null, 'data-key': r.key ?? null })}>${cols.map((c) => `<td${c.num ? ' class="n"' : ''}>${r.cells[c.key] ?? ''}</td>`).join('')}</tr>`).join('')
    : `<tr><td colspan="${cols.length}" class="empty-row">${icon('info')}${esc(empty)}</td></tr>`;
  return `<table class="kt ${esc(cls)}">${caption ? `<caption>${esc(caption)}</caption>` : ''}<thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}
