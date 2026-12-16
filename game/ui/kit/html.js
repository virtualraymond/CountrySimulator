// HTML string helpers for the kit (pure; Node-testable). All text goes through esc().

const MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => MAP[c]);

/** attrs({ a: 1, b: null }) -> ' a="1"' (null / false / undefined dropped). */
export function attrs(o = {}) {
  let s = '';
  for (const [k, v] of Object.entries(o)) if (v != null && v !== false) s += v === true ? ` ${k}` : ` ${k}="${esc(v)}"`;
  return s;
}

/** h(tag, attrs, ...children) -> HTML string; children are trusted HTML strings (escape text with esc first). */
export const h = (tag, a = {}, ...kids) => `<${tag}${attrs(a)}>${kids.flat().join('')}</${tag}>`;
