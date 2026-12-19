// Number formats (P9 s.6 fmt.js). One rule everywhere; never prints NaN / undefined / Infinity / null (-> '—').
// Pure: no DOM, Node-testable (tests/p9-kit.test.js).
//
//   money(v)            '£0.31', '£12', '£1.2k', '£15k', '£3.4M'   (2 dp under 10; 0 dp from 10; k / M from 1,000)
//   pct(v)              share 0..1 -> '7.5%' (1 dp under 10%), '42%'
//   num(v, dp?)         plain number with thousands separators
//   signed(text, v)     '+£0.31' / '−£0.31' (U+2212) / '±0'
//   move(now, before, upIsGood?) -> { arrow, text, tone }   (prices: neutral tone; upIsGood true/false: pos/neg)
//   band(r)             r = price ÷ reference -> { k, word, arrow, cls }   cheap < 0.75 <= low < 0.9 <= normal < 1.15 <= high < 1.3 <= dear
//   displayLines(lines, total, kind) -> { parts: [{ ...line, text, shown }], rounding: null | { value, text }, totalText }

export const DASH = '—';
export const MINUS = '−';
export const ARROW = Object.freeze({ up: '▲', down: '▼', right: '▶', flat: '·' });

export const ok = (v) => typeof v === 'number' && Number.isFinite(v);

/** dpOf(kind, v) -> decimals the display uses (money: 2 under 10, else 0; pct: 1 under 10%, else 0). */
export function dpOf(kind, v) {
  const a = Math.abs(v);
  if (kind === 'money') return a < 10 ? 2 : 0;
  if (kind === 'pct') return a * 100 < 10 ? 1 : 0;
  if (kind === 'score') return 0;   // 0-100 scores (verdict measures): whole numbers at every size
  if (kind === 'permille') return 1;   // night 3: per 1,000 people a year (Population rates, explain vital)
  return a < 10 ? 2 : 0;
}

const group = (s) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

function fixed(a, dp) {
  const [i, f] = a.toFixed(dp).split('.');
  return f ? `${group(i)}.${f}` : group(i);
}

/** money(v) -> '£…' (no sign for positives; '−' for negatives). */
export function money(v) {
  if (!ok(v)) return DASH;
  const a = Math.abs(v), s = v < 0 ? MINUS : '';
  if (a >= 1e6) return `${s}£${fixed(a / 1e6, a < 1e7 ? 1 : 0)}M`;
  if (a >= 1e3) return `${s}£${fixed(a / 1e3, a < 1e4 ? 1 : 0)}k`;
  const body = fixed(a, dpOf('money', a));
  return `${/[1-9]/.test(body) ? s : ''}£${body}`;   // night 3: no "−£0.00" for a loss that rounds to nothing
}

/** pct(v) -> share as a percentage ('7.5%', '42%'). */
export function pct(v) {
  if (!ok(v)) return DASH;
  const a = Math.abs(v), s = v < 0 ? MINUS : '';
  const body = fixed(a * 100, dpOf('pct', a));
  if (!/[1-9]/.test(body)) return '0%';   // night 3: "angry 0.0%" beside "pleased 47%"
  return `${s}${body}%`;   // night 3: no "−0.0%"
}

/** num(v, dp) -> '1,234' / '3.25'. */
export function num(v, dp = null) {
  if (!ok(v)) return DASH;
  const a = Math.abs(v), body = fixed(a, dp ?? (a < 10 && a !== Math.trunc(a) ? 2 : 0));
  // night 3: a tiny negative (a stock of −0.00004) printed "−0.00"; no sign when it rounds to zero
  const s = v < 0 && /[1-9]/.test(body) ? MINUS : '';
  // night 3: a real but small flow (Gold imports 0.003 a week) read "0.00", the same as none; float noise stays 0.00
  if (dp == null && v > 0 && a >= 5e-4 && !/[1-9]/.test(body)) return '<0.01';
  return `${s}${body}`;
}

/** qty(v) -> goods quantity (same as num). */
export const qty = (v) => num(v);

/** signed(fmtFn, v) -> '+x' / '−x' / '±0' with fmtFn applied to |v|. */
export function signed(fmtFn, v) {
  if (!ok(v)) return DASH;
  const t = fmtFn(Math.abs(v));
  if (v === 0 || t === fmtFn(0)) return `±0`;
  return `${v > 0 ? '+' : MINUS}${t}`;
}

/** move(now, before, upIsGood?) -> { arrow, text, tone, ratio } (signed % change). */
export function move(now, before, upIsGood = null) {
  if (!ok(now) || !ok(before) || before === 0) return { arrow: '', text: DASH, tone: 'neutral', ratio: null };
  // night 3: against a negative base (an overdraft) now / before - 1 flips the sign: −£6.70k after −£6.69k read "▲ +0.1%"
  const r = (now - before) / Math.abs(before);
  const shown = pct(Math.abs(r));
  if (shown === pct(0)) return { arrow: '±', text: '±0', tone: 'neutral', ratio: r };
  const up = r > 0;
  const tone = upIsGood == null ? 'neutral' : up === upIsGood ? 'pos' : 'neg';
  return { arrow: up ? ARROW.up : ARROW.down, text: `${up ? '+' : MINUS}${shown}`, tone, ratio: r };
}

const BANDS = [
  { k: 'cheap', word: 'cheap', arrow: ARROW.down, lo: -Infinity, hi: 0.75 },
  { k: 'low', word: 'low', arrow: ARROW.down, lo: 0.75, hi: 0.9 },
  { k: 'normal', word: 'normal', arrow: '', lo: 0.9, hi: 1.15 },
  { k: 'high', word: 'high', arrow: ARROW.up, lo: 1.15, hi: 1.3 },
  { k: 'dear', word: 'expensive', arrow: ARROW.up, lo: 1.3, hi: Infinity },
];

/** band(r) -> { k, word, arrow, cls } (left-closed: 0.75 is low, 0.9 normal, 1.15 high, 1.3 dear). */
export function band(r) {
  if (!ok(r)) return { k: 'none', word: 'no market', arrow: DASH, cls: 'px-none' };
  const b = BANDS.find((x) => r >= x.lo && r < x.hi);
  return { k: b.k, word: b.word, arrow: b.arrow, cls: `px-${b.k}` };
}

const FMT = { permille: (v) => (ok(v) ? `${num(v, 1)}‰` : DASH), money, pct, qty: num, heads: (v) => kHeads(v), score: (v) => num(v, 0), ratio: (v) => num(v, 2), weeks: (v) => (ok(v) ? `${num(v, 0)} wk` : DASH), word: (v) => (v == null ? DASH : String(v)) };
export const fmtOf = (unit) => FMT[unit] ?? num;

/**
 * displayLines(lines, total, unit) -> exact-sum display (P9 s.5.1). Each line value is shown at the display precision
 * of the total; when Σ shown parts ≠ shown total a 'rounding' line = shown total − Σ shown parts is added.
 * Works in integer units of the last shown digit so the check is exact.
 */
export function displayLines(lines, total, unit = 'money') {
  const f = fmtOf(unit);
  if (!ok(total)) return { parts: lines.map((l) => ({ ...l, text: f(l.value), shown: null })), rounding: null, totalText: DASH };
  const dp = unit === 'pct' ? dpOf('pct', total) + 2 : dpOf(unit, total);
  const k = 10 ** dp;
  const unitsOf = (v) => Math.round(v * k);
  // night 3: a line rounded to whole pounds was printed by money() with two decimals ("£6.00" for £5.69, "+£0.00" for
  // £0.30 of sales), which read as exact; at whole-unit precision print whole units ("£6", "£0")
  // night 3: the same for heads ("−6.0k" for 5.54k moved out, "rounding +1.0k", in a 184k migration ledger)
  const t = (v) => (dp === 0 && (unit === 'money' || unit === 'qty' || unit === 'heads') && Math.abs(v) < 1e3
    ? `${unit === 'money' ? '£' : ''}${Math.round(Math.abs(v))}${unit === 'heads' && Math.round(Math.abs(v)) ? 'k' : ''}` : f(Math.abs(v)));
  const shownTotal = unitsOf(total);
  let sum = 0;
  const parts = lines.map((l) => {
    const u = unitsOf(l.value) * (l.sign ?? 1);
    sum += u;
    return { ...l, shown: u / k, text: t(u / k) };
  });
  const diff = shownTotal - sum;
  const rounding = diff !== 0 ? { key: 'rounding', label: 'rounding', value: diff / k, sign: Math.sign(diff), text: t(diff / k) } : null;
  return { parts, rounding, totalText: f(shownTotal / k) };
}

/** sentence(display, joiner) -> '£0.31 + £0.27 + £0.01 + £0.03 = £0.62' (tests and plain text). */
export function sentence(d) {
  const bits = [];
  d.parts.forEach((p, i) => bits.push(`${i === 0 ? (p.sign < 0 ? MINUS : '') : p.sign < 0 ? ` ${MINUS} ` : ' + '}${p.text}`));
  if (d.rounding) bits.push(`${d.rounding.sign < 0 ? ` ${MINUS} ` : ' + '}${d.rounding.text} rounding`);
  return `${bits.join('')} = ${d.totalText}`;
}

/** dateText({ year, month, weekOfMonth? }) -> 'Mar 1837'. */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function dateText(d) {
  if (!d) return DASH;
  return `${d.week != null && d.weekOfMonth != null ? `wk ${d.weekOfMonth + 1} ` : ''}${MONTHS[d.month] ?? '?'} ${d.year}`;
}

/** clean(text) -> text with any NaN / undefined / Infinity / null words replaced by '—' (last guard, R8). */
export const clean = (s) => String(s).replace(/\b(NaN|undefined|Infinity|null)\b/g, DASH);

/** kHeads(v) -> a head count held in thousands, with its unit: 11 -> "11k", 1676 -> "1.68M", 0.4 -> "400" (night 3:
 * the top bar showed "1,676" people and "11 jobless" with no unit, for 1.68 million and 11,000). */
export function kHeads(v) {
  if (!ok(v)) return '—';
  const a = Math.abs(v);
  if (a >= 1000) return `${num(v / 1000, a >= 10000 ? 1 : 2)}M`;
  if (a >= 1) return `${num(v, a < 10 ? 1 : 0)}k`;
  return num(Math.round(v * 1000), 0);
}

/** qtyText(v) -> a goods quantity for tables (UI rework s.6): 0.6, 4.0, 340, 3,420, 12k, 1.4M (no raw 0.56 or 4.02). */
export function qtyText(v) {
  if (!ok(v)) return DASH;
  const a = Math.abs(v), s = v < 0 ? MINUS : '';
  if (a < 0.05) return a === 0 ? '0' : '<0.1';
  if (a < 10) return `${s}${a.toFixed(1)}`;
  if (a < 1e4) return `${s}${group(Math.round(a).toString())}`;
  if (a < 1e6) return `${s}${(a / 1e3).toFixed(a < 1e5 ? 1 : 0)}k`;
  return `${s}${(a / 1e6).toFixed(a < 1e7 ? 1 : 0)}M`;
}
