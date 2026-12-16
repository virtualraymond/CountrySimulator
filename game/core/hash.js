// Stable hashing for tables and world state. No DOM, no Node APIs.
// canonicalJson: sorted object keys, typed arrays written as plain arrays,
// so the same data always gives the same text whatever the key order.

export function canonicalJson(value) {
  return JSON.stringify(sortValue(value));
}

// JSON writes NaN and +-Infinity as null; mark them so they hash differently from each other and from null.
// Finite numbers are unchanged, so hashes of finite data are the same as before this rule.
const num = (x) => (Number.isFinite(x) ? x : `\u0000${x}`);

function sortValue(v) {
  if (typeof v === 'number') return num(v);
  if (v === null || typeof v !== 'object') return v;
  if (ArrayBuffer.isView(v)) return Array.from(v, num);
  if (Array.isArray(v)) return v.map(sortValue);
  if (v instanceof Map) return sortValue(Object.fromEntries(v));
  const out = {};
  for (const k of Object.keys(v).sort()) out[k] = sortValue(v[k]);
  return out;
}

// 64-bit FNV-1a over UTF-16 code units, done as two 32-bit halves. Returns 16 hex chars.
export function hashText(text) {
  let h1 = 0x84222325, h2 = 0xcbf29ce4; // FNV-64 offset basis, low/high
  for (let i = 0; i < text.length; i++) {
    h1 = (h1 ^ text.charCodeAt(i)) >>> 0;
    // multiply (h2:h1) by FNV-64 prime 0x100000001b3 = 2^40 + 0x1b3
    const lo = h1 * 0x1b3;
    const carry = Math.floor(lo / 0x100000000);
    const hi = h2 * 0x1b3 + (h1 << 8) + carry; // (h1 * 2^40) lands in the high word as h1 << 8
    h1 = lo >>> 0;
    h2 = hi >>> 0;
  }
  return h2.toString(16).padStart(8, '0') + h1.toString(16).padStart(8, '0');
}

export function hashValue(value) {
  return hashText(canonicalJson(value));
}
