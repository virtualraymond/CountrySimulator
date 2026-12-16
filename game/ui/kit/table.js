// Tables (pure HTML strings). Cells are trusted HTML from the kit (escape plain text with esc()).
//
//   table({ cols: [{ key, label, icon?, num? }], rows: [{ key?, cells: { key: html }, cls? }], empty?, caption? })

import { esc, attrs } from './html.js';
import { icon } from './icons.js';

export function table({ cols, rows, empty = 'Nothing to show', caption = null, cls = '' }) {
  const head = cols.map((c) => `<th${c.num ? ' class="n"' : ''} scope="col">${c.icon ? icon(c.icon) : ''}${esc(c.label)}</th>`).join('');
  const body = rows.length
    ? rows.map((r) => `<tr${attrs({ class: r.cls ?? null, 'data-key': r.key ?? null })}>${cols.map((c) => `<td${c.num ? ' class="n"' : ''}>${r.cells[c.key] ?? ''}</td>`).join('')}</tr>`).join('')
    : `<tr><td colspan="${cols.length}" class="empty-row">${icon('info')}${esc(empty)}</td></tr>`;
  return `<table class="kt ${esc(cls)}">${caption ? `<caption>${esc(caption)}</caption>` : ''}<thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}
