// Deterministic maths for the simulation core.
// Math.log, Math.exp, Math.cos, Math.sin, Math.pow and the like are NOT the same in every JavaScript engine:
// Node 24 and Chrome 156 give different last bits for Math.log, Math.exp, Math.cos and Math.sin (REVIEW-P0.md).
// The core must use these instead. They use only + - * / and Math.sqrt / Math.floor / Math.round,
// which IEEE 754 and the language fix exactly, so every engine gets the same bits.
// Accuracy: within a few units in the last place of the Math versions for ordinary inputs.

const LN2_HI = 0.6931471803691238; // LN2 split so k * LN2_HI is exact for |k| < 2^20
const LN2_LO = 1.9082149292705877e-10;
const SQRT1_2 = 0.7071067811865476;
const TWO_PI = 6.283185307179586;
// These are the same rounded constants as the series and scaling below.
const oddReciprocals = Float64Array.from({ length: 11 }, (_, i) => 1 / (23 - i * 2));
const binaryScale = Float64Array.from({ length: 2001 }, (_, i) => 2 ** (i - 1000));

/** Natural log. log(0) = -Infinity, log(x < 0) = NaN. */
export function log(x) {
  if (!(x > 0)) return x === 0 ? -Infinity : NaN;
  if (x === Infinity) return Infinity;
  let e = 0;
  let m = x;
  while (m >= 2 ** 64) { m /= 2 ** 64; e += 64; } // exact: powers of two
  while (m < 2 ** -64) { m *= 2 ** 64; e -= 64; }
  while (m >= 2) { m /= 2; e += 1; }
  while (m < 1) { m *= 2; e -= 1; }
  if (m > 2 * SQRT1_2) { m /= 2; e += 1; } // m in [sqrt(1/2), sqrt(2))
  const s = (m - 1) / (m + 1);              // |s| < 0.1716
  const s2 = s * s;
  // log(m) = 2 (s + s^3/3 + s^5/5 + ...); 12 terms reach below 1e-18 for |s| < 0.1716
  let sum = 0;
  for (let i = 0; i < 11; i++) sum = (sum + oddReciprocals[i]) * s2;
  return e * LN2_HI + (e * LN2_LO + 2 * s * (1 + sum));
}

/** e^x. */
export function exp(x) {
  if (Number.isNaN(x)) return NaN;
  if (x > 709.782712893384) return Infinity;
  if (x < -745.1332191019412) return 0;
  const k = Math.round(x / 0.6931471805599453);
  const r = (x - k * LN2_HI) - k * LN2_LO;   // |r| <= ~0.347
  let term = 1, sum = 1;
  for (let n = 1; n <= 22; n++) {
    term = term * r / n;
    const next = sum + term;
    // |r| < .347, so each following term is under a fifth as large.
    // Once this addition rounds away even a change of sign cannot move sum.
    if (next === sum) break;
    sum = next;
  }
  if (k >= -1000 && k <= 1000) return sum * binaryScale[k + 1000];
  // multiply by 2^k in steps that stay normal and exact
  let p = sum, kk = k;
  while (kk > 0) { const step = Math.min(kk, 1000); p *= 2 ** step; kk -= step; }
  while (kk < 0) { const step = Math.max(kk, -1000); p *= 2 ** step; kk -= step; }
  return p;
}

function sinCosSeries(r, start) {
  // start 0: cos series, start 1: sin series; |r| <= pi/4
  const r2 = r * r;
  let term = start ? r : 1, sum = term;
  for (let n = start + 1; n < 30; n += 2) { term = -term * r2 / (n * (n + 1)); sum += term; }
  return sum;
}

function quadrant(x) {
  // reduce x to r in [-pi/4, pi/4] and quadrant q (fine for |x| up to about 1e6, all the core needs)
  const t = x - Math.round(x / TWO_PI) * TWO_PI;
  const q = Math.round(t / (TWO_PI / 4));
  return { r: t - q * (TWO_PI / 4), q: ((q % 4) + 4) % 4 };
}

/** cos(x). */
export function cos(x) {
  if (!Number.isFinite(x)) return NaN;
  const { r, q } = quadrant(x);
  return q === 0 ? sinCosSeries(r, 0) : q === 1 ? -sinCosSeries(r, 1) : q === 2 ? -sinCosSeries(r, 0) : sinCosSeries(r, 1);
}

/** sin(x). */
export function sin(x) {
  if (!Number.isFinite(x)) return NaN;
  const { r, q } = quadrant(x);
  return q === 0 ? sinCosSeries(r, 1) : q === 1 ? sinCosSeries(r, 0) : q === 2 ? -sinCosSeries(r, 1) : -sinCosSeries(r, 0);
}

/** x^y for x > 0 (and integer y for any x via repeated multiplication when |y| <= 64). */
export function pow(x, y) {
  if (Number.isInteger(y) && Math.abs(y) <= 64) {
    let p = 1, b = x, n = Math.abs(y);
    while (n) { if (n & 1) p *= b; b *= b; n >>= 1; }
    return y < 0 ? 1 / p : p;
  }
  if (x === 0) return y > 0 ? 0 : Infinity;
  if (x < 0) return NaN;
  return exp(y * log(x));
}
