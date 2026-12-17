// Music score compiler (pure, no DOM, Node-testable).
// A piece is written as chord rows and melody lines in scale degrees; layers (pads, arpeggios, bass,
// counter lines, timpani) are generated from the harmony with voice leading. compile() turns a piece
// into a sorted list of note events in seconds: { t, d, m (midi), v (0..1), i (instrument) }.

const SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };
const ROMAN = ['vii', 'vi', 'iv', 'v', 'iii', 'ii', 'i'];
const ROMAN_DEG = { i: 0, ii: 1, iii: 2, iv: 3, v: 4, vi: 5, vii: 6 };

/** Instrument ranges (midi), used by tests and by the compiler's octave guard. */
export const RANGES = {
  piano: [21, 108], violins: [55, 100], violas: [48, 88], celli: [36, 76], basses: [28, 60],
  horns: [41, 77], brass: [40, 82], trombone: [34, 72], timproll: [38, 57], flute: [60, 98], clarinet: [50, 91], oboe: [58, 91],
  harp: [24, 103], pizz: [28, 88], timpani: [38, 55], celesta: [60, 108], choir: [48, 81],
};

export function rng(seed = 1) {   // mulberry32
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Parse one chord token, e.g. "V7", "bVI", "ii:2", "IV/5", "viio7". Returns { root (abs pc offset from tonic), tones: [semitones above root], bass (offset), dur|null }. */
export function parseChord(tok, mode = 'major') {
  const m = /^(b|#)?(VII|VI|IV|V|III|II|I|vii|vi|iv|v|iii|ii|i)(o|\+)?(maj7|7|sus4|add9)?(?:\/(b|#)?([1-7]))?(?::([\d.]+))?$/.exec(tok);
  if (!m) throw new Error(`bad chord "${tok}"`);
  const [, acc, rom, q, ext, bAcc, bDeg, dur] = m;
  const deg = ROMAN_DEG[rom.toLowerCase()];
  const sc = SCALES[mode];
  const root = sc[deg] + (acc === 'b' ? -1 : acc === '#' ? 1 : 0);
  const upper = rom === rom.toUpperCase();
  let tones = q === 'o' ? [0, 3, 6] : q === '+' ? [0, 4, 8] : upper ? [0, 4, 7] : [0, 3, 7];
  if (ext === 'sus4') tones = [0, 5, 7];
  if (ext === '7') tones = [...tones, q === 'o' ? 9 : 10];
  if (ext === 'maj7') tones = [...tones, 11];
  if (ext === 'add9') tones = [...tones, 14];
  const bass = bDeg ? sc[+bDeg - 1] + (bAcc === 'b' ? -1 : bAcc === '#' ? 1 : 0) : root;
  return { root, tones, bass, dur: dur ? +dur : null, name: tok };
}

/** Chord rows "I | IV V:1 | ..." -> spans [{ start, dur, chord }] in beats from the row start. */
export function parseChords(row, beats, mode) {
  const bars = row.split('|').map((b) => b.trim()).filter(Boolean);
  const spans = [];
  bars.forEach((bar, bi) => {
    const toks = bar.split(/\s+/).map((t) => parseChord(t, mode));
    const fixed = toks.reduce((s, c) => s + (c.dur ?? 0), 0);
    const free = toks.filter((c) => c.dur == null).length;
    const each = free ? (beats - fixed) / free : 0;
    let t = bi * beats;
    for (const c of toks) { const d = c.dur ?? each; spans.push({ start: t, dur: d, chord: c }); t += d; }
  });
  return { spans, bars: bars.length };
}

/** Melody "3:2 4:.5 | 5,:1 r:2 | b7':1" -> [{ start, dur, off (semitones from tonic) | null }] and per-bar sums. */
export function parseMelody(row, mode) {
  const sc = SCALES[mode];
  const bars = row.split('|').map((b) => b.trim()).filter(Boolean);
  const notes = []; const sums = [];
  let t = 0;
  for (const bar of bars) {
    let s = 0;
    for (const tok of bar.split(/\s+/)) {
      const m = /^(?:(r)|(b|#)?([1-7])([',]*))(?::([\d.]+))?$/.exec(tok);
      if (!m) throw new Error(`bad melody note "${tok}"`);
      const d = m[5] ? +m[5] : 1;
      let off = null;
      if (!m[1]) {
        const oct = [...m[4]].reduce((o, c) => o + (c === "'" ? 1 : -1), 0);
        off = sc[+m[3] - 1] + (m[2] === 'b' ? -1 : m[2] === '#' ? 1 : 0) + 12 * oct;
      }
      notes.push({ start: t, dur: d, off });
      t += d; s += d;
    }
    sums.push(s);
  }
  return { notes, sums, bars: bars.length };
}

const nearestPc = (pc, center, lo = -6, hi = 5) => { let m = center + ((((pc - center) % 12) + 12) % 12); while (m > center + hi) m -= 12; while (m < center + lo) m += 12; return m; };
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;

/** Close voicing of n voices near center, voice-led from prev (same length) when given. */
export function voiceChord(tonic, chord, n, center, prev = null) {
  const pcs = [...new Set(chord.tones.map((s) => (tonic + chord.root + s) % 12))];
  let best = null; let bestCost = Infinity;
  for (let r = 0; r < pcs.length; r++) {   // close position; beyond the chord's own tones the bottom note repeats an octave up
    const v = [];
    for (let k = 0; k < n; k++) { const pc = pcs[(r + k) % pcs.length]; let m = v.length ? v[v.length - 1] + 1 : center - 7; while (((m % 12) + 12) % 12 !== pc) m++; v.push(m); }
    for (const sh of [-24, -12, 0, 12, 24]) {
      const c = v.map((x) => x + sh);
      let cost = Math.abs(mean(c) - center) * (prev ? 0.35 : 1);
      if (prev && prev.length === c.length) cost += c.reduce((s, x, i) => s + Math.abs(x - prev[i]), 0);
      if (cost < bestCost) { bestCost = cost; best = c; }
    }
  }
  return best;
}

/** Spread (piano left hand / broken chord) voicing: bass near center, then fifth, octave, tenth, twelfth or seventh. */
export function spreadChord(tonic, chord, center) {
  const b = nearestPc((tonic + chord.bass) % 12, center);
  const r = nearestPc((tonic + chord.root) % 12, b, 0, 11);
  const third = chord.tones[1]; const fifth = chord.tones[2]; const sev = chord.tones[3];
  return [b, r + fifth, r + 12, r + 12 + third, sev != null ? r + 12 + sev : r + 12 + fifth].sort((x, y) => x - y);
}

// ---- compile ----

function passBars(piece, sec, bars) {
  const ch = parseChords(sec.chords, piece.beats, piece.mode);
  const a = bars ? bars[0] : 0; const z = bars ? bars[1] : ch.bars;
  const lo = a * piece.beats; const hi = z * piece.beats;
  const spans = ch.spans.filter((s) => s.start >= lo && s.start < hi).map((s) => ({ ...s, start: s.start - lo }));
  const lines = {};
  for (const key of ['melody', 'counter']) {
    if (!sec[key]) continue;
    lines[key] = parseMelody(sec[key], piece.mode).notes.filter((n) => n.start >= lo && n.start < hi).map((n) => ({ ...n, start: n.start - lo }));
  }
  return { spans, lines, len: hi - lo };
}

const chordAt = (spans, t) => spans.find((s) => t >= s.start && t < s.start + s.dur) ?? spans[spans.length - 1];

function layerNotes(piece, L, P, out) {
  const T = piece.tonic; const beats = piece.beats;
  const [rlo, rhi] = RANGES[L.inst] ?? [0, 127];
  const add = (start, dur, m, v) => {
    while (m < rlo) m += 12; while (m > rhi) m -= 12;   // octave guard: keep every note playable
    out.push({ start, dur, m, v: v * (L.vel ?? 0.7), i: L.inst, kind: L.kind });
  };
  switch (L.kind) {
    case 'melody': {
      const notes = (P.lines[L.line ?? 'melody'] ?? []).filter((n) => n.off != null);
      if (!notes.length) break;
      const ms = notes.map((n) => T + n.off + 12 * (L.oct ?? 0)); const lo = Math.min(...ms); const hi = Math.max(...ms);
      const leg = L.inst === 'piano' || L.inst === 'harp' || L.inst === 'celesta' ? 1 : 1.04;
      notes.forEach((n, k) => add(n.start, n.dur * leg, ms[k], 0.86 + 0.2 * (hi > lo ? (ms[k] - lo) / (hi - lo) : 0.5)));
      break;
    }
    case 'pad': case 'chords': {
      let prev = null; const held = [];
      for (const s of P.spans) {
        const v = voiceChord(T, s.chord, L.voices ?? 4, L.center ?? 60, prev); prev = v;
        if (L.kind === 'pad') {
          const last = held[held.length - 1];
          if (last && last.v.join() === v.join() && last.start + last.dur === s.start) last.dur += s.dur;
          else held.push({ start: s.start, dur: s.dur, v });
        } else {
          for (const [pb, pd] of hitsIn(s, L.pattern ?? [[0, beats]], beats)) for (const m of v) add(pb, pd, m, 1);
        }
      }
      for (const h of held) for (const m of h.v) add(h.start, h.dur + 0.05, m, 1);
      break;
    }
    case 'bass': {
      for (const s of P.spans) {
        const m = nearestPc((T + s.chord.bass) % 12, L.center ?? 40);
        for (const [pb, pd] of hitsIn(s, L.pattern ?? [[0, beats]], beats)) { add(pb, pd, m, 1); if (L.octave) add(pb, pd, m + 12, 0.6); }
      }
      break;
    }
    case 'arp': {
      const step = L.step ?? 0.5; const seq = L.seq ?? [0, 1, 2, 3, 2, 1];
      let prev = null;
      for (const s of P.spans) {
        const v = L.voicing === 'spread' ? spreadChord(T, s.chord, L.center ?? 40) : (prev = voiceChord(T, s.chord, 4, L.center ?? 60, prev));
        let k = 0;
        for (let b = s.start; b < s.start + s.dur - 1e-6; b += step, k++) {
          const m = v[seq[k % seq.length] % v.length];
          const d = L.pedal ? s.start + s.dur - b : step * (L.len ?? 0.95);
          add(b, d, m, k % (seq.length) === 0 ? 1 : 0.82);
        }
      }
      break;
    }
    case 'line': {   // sustained counter line through chord tones, preferring thirds and sevenths, moving by step
      let prev = L.center ?? 60;
      for (const s of P.spans) {
        const cands = [];
        s.chord.tones.forEach((st, idx) => { const m = nearestPc((T + s.chord.root + st) % 12, L.center ?? 60, -7, 7); cands.push({ m, guide: idx === 1 || idx === 3 }); });
        cands.sort((a, b) => (Math.abs(a.m - prev) - (a.guide ? 1.5 : 0)) - (Math.abs(b.m - prev) - (b.guide ? 1.5 : 0)));
        prev = cands[0].m; add(s.start, s.dur + 0.05, prev, 1);
      }
      break;
    }
    case 'timp': {
      const every = L.every ?? 1; const hits = L.beats ?? [0];
      const nb = Math.round(P.len / beats);
      for (let bar = 0; bar < nb; bar++) {
        const s = chordAt(P.spans, bar * beats);
        const m = nearestPc((T + s.chord.root) % 12, 50, -6, 5);
        if (L.roll && bar === nb - 1) { out.push({ start: bar * beats, dur: beats, m, v: L.vel ?? 0.7, i: 'timproll', kind: 'timp' }); continue; }   // a roll swelling into the next bar
        if (bar % every) continue;
        for (const hb of hits) add(bar * beats + hb, 1, m, hb === 0 ? 1 : 0.75);
      }
      break;
    }
    default: throw new Error(`unknown layer kind ${L.kind}`);
  }
}

/** Pattern hits [[beatInBar, dur]] that fall inside a chord span, plus the span start if no hit covers it. */
function hitsIn(span, pattern, beats) {
  const out = []; const end = span.start + span.dur;
  const bar0 = Math.floor(span.start / beats + 1e-9);
  for (let bar = bar0; bar * beats < end - 1e-9; bar++) {
    for (const [pb, pd] of pattern) { const t = bar * beats + pb; if (t >= span.start - 1e-9 && t < end - 1e-9) out.push([t, Math.min(pd, end - t)]); }
  }
  if (!out.some(([t]) => Math.abs(t - span.start) < 1e-6)) { const nx = out.length ? out[0][0] : end; out.unshift([span.start, Math.min(pattern[0][1], nx - span.start)]); }
  return out;
}

/** compile(piece, seed) -> { events, length (s), title } */
export function compile(piece, seed = 1) {
  const R = rng(seed); const events = [];
  const spb0 = 60 / piece.tempo;
  let secStart = 0;
  for (const pass of piece.form) {
    const sec = piece.sections[pass.s];
    if (!sec) throw new Error(`${piece.id}: no section ${pass.s}`);
    const P = passBars(piece, sec, pass.bars);
    const spb = spb0 * (pass.tempo ?? 1);
    const ritL = (pass.ritBars ?? 2) * piece.beats; const r0 = Math.max(0, P.len - ritL); const rit = pass.rit ?? 0;
    const tsec = (x) => (x <= r0 || !rit ? x * spb : r0 * spb + spb * ((x - r0) + (rit * (x - r0) ** 2) / (2 * ritL)));
    const notes = [];
    for (const name of pass.layers) {
      const L = typeof name === 'string' ? piece.layers[name] : name;
      if (!L) throw new Error(`${piece.id}: no layer ${name}`);
      layerNotes(piece, L, P, notes);
    }
    const d0 = pass.from ?? pass.dyn ?? 0.7; const d1 = pass.dyn ?? 0.7;
    for (const n of notes) {
      const x = n.start / P.len; const dyn = d0 + (d1 - d0) * x;
      const tight = n.kind === 'bass' || n.kind === 'timp' ? 0.004 : 0.012;
      const t = secStart + tsec(n.start) + (R() - 0.5) * 2 * tight;
      const d = Math.max(0.05, tsec(n.start + n.dur) - tsec(n.start));
      const v = Math.min(1, Math.max(0.02, n.v * dyn * (0.94 + 0.12 * R())));
      events.push({ t: Math.max(0, t), d, m: n.m, v, i: n.i });
    }
    secStart += tsec(P.len);
  }
  events.sort((a, b) => a.t - b.t);
  return { events, length: secStart, title: piece.title };
}
