// Seeded random streams. The only source of randomness in the simulation core.
// One named stream per system (see ARCHITECTURE.md, "Random streams"), so adding draws
// in one system never shifts the numbers another system sees.
// Generator: sfc32 (Chris Doty-Humphrey), seeded per stream by cyrb128(seed + '/' + name).

import { log, cos } from './dmath.js'; // not Math.log / Math.cos: those differ between engines

function cyrb128(str) {
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
  for (let i = 0; i < str.length; i++) {
    const k = str.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4; h2 ^= h1; h3 ^= h1; h4 ^= h1;
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}

class Stream {
  constructor(words) { this.s = Uint32Array.from(words); }

  // Raw 32-bit unsigned integer.
  nextU32() {
    const s = this.s;
    const t = (((s[0] + s[1]) >>> 0) + s[3]) >>> 0;
    s[3] = (s[3] + 1) >>> 0;
    s[0] = s[1] ^ (s[1] >>> 9);
    s[1] = (s[2] + (s[2] << 3)) >>> 0;
    s[2] = (s[2] << 21) | (s[2] >>> 11);
    s[2] = (s[2] + t) >>> 0;
    return t;
  }
  /** Float in [0, 1). */
  next() { return this.nextU32() / 4294967296; }
  /** Integer in [0, n). */
  int(n) { return Math.floor(this.next() * n); }
  /** Float in [lo, hi). */
  range(lo, hi) { return lo + (hi - lo) * this.next(); }
  /** true with probability p. */
  chance(p) { return this.next() < p; }
  /** One element of a non-empty array. */
  pick(arr) { return arr[this.int(arr.length)]; }
  /** Standard normal (Box-Muller, one value per call, two draws). */
  normal() {
    const u = 1 - this.next(); // (0, 1]
    const v = this.next();
    return Math.sqrt(-2 * log(u)) * cos(2 * Math.PI * v);
  }
}

/**
 * createRng(seed) -> Rng
 *   rng.stream(name)  -> Stream (created on first use, same object afterwards)
 *   rng.getState()    -> { seed, streams: { name: [u32 x4] } }  (plain JSON, goes into saves)
 * restoreRng(state)   -> Rng that continues exactly where the saved one stopped.
 */
export function createRng(seed) {
  const seedText = String(seed);
  const streams = new Map();
  return {
    seed: seedText,
    stream(name) {
      let st = streams.get(name);
      if (!st) {
        st = new Stream(cyrb128(seedText + '/' + name));
        for (let i = 0; i < 12; i++) st.nextU32(); // warm-up
        streams.set(name, st);
      }
      return st;
    },
    getState() {
      const out = {};
      for (const name of [...streams.keys()].sort()) out[name] = Array.from(streams.get(name).s);
      return { seed: seedText, streams: out };
    },
    _set(name, words) { streams.set(name, new Stream(words)); },
  };
}

export function restoreRng(state) {
  const rng = createRng(state.seed);
  for (const [name, words] of Object.entries(state.streams)) rng._set(name, words);
  return rng;
}
