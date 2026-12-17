// Recorded orchestra: plays the score through real instrument samples (ui/audio/samples/, from VSCO 2
// Community Edition, CC0; see samples/CREDITS.txt). Each note uses the nearest recorded pitch, retuned;
// long notes loop a crossfaded sustain. Samples load per piece, only the notes it uses.

const BASE = new URL('./samples/', import.meta.url);

/** Which recordings play each score instrument (nearest pitch wins). */
const SOURCES = {
  violas: ['celli', 'violins'], choir: ['horns', 'trombone'], pizz: ['pizz', 'harp'],
};
/** Short notes on these use the spiccato (bounced bow) recordings. */
const SHORT = { celli: 'spic', basses: 'spic', violas: 'spic' };
const ONE_SHOT = new Set(['piano', 'harp', 'pizz', 'spic', 'timpani', 'timproll', 'celesta']);

// Section level, stereo seat, reverb send, attack and release (s)
export const MIX = {
  violins: { gain: 0.62, pan: -0.36, send: 0.3, att: 0.03, rel: 0.35 },
  violas: { gain: 0.42, pan: 0.1, send: 0.32, att: 0.12, rel: 0.45 },
  celli: { gain: 0.6, pan: 0.3, send: 0.28, att: 0.03, rel: 0.35 },
  basses: { gain: 0.62, pan: 0.42, send: 0.25, att: 0.03, rel: 0.3 },
  horns: { gain: 0.5, pan: -0.2, send: 0.36, att: 0.02, rel: 0.3 },
  brass: { gain: 0.42, pan: 0.18, send: 0.32, att: 0.01, rel: 0.25 },
  trombone: { gain: 0.42, pan: 0.26, send: 0.32, att: 0.02, rel: 0.3 },
  choir: { gain: 0.38, pan: 0, send: 0.36, att: 0.15, rel: 0.5 },
  flute: { gain: 0.44, pan: -0.08, send: 0.3, att: 0.02, rel: 0.25 },
  clarinet: { gain: 0.44, pan: 0.12, send: 0.3, att: 0.02, rel: 0.25 },
  oboe: { gain: 0.4, pan: 0.02, send: 0.3, att: 0.02, rel: 0.22 },
  harp: { gain: 0.55, pan: -0.42, send: 0.3, att: 0, rel: 0.5 },
  pizz: { gain: 0.55, pan: 0.2, send: 0.28, att: 0, rel: 0.2 },
  piano: { gain: 0.95, pan: 0, send: 0.24, att: 0, rel: 0.12 },
  timpani: { gain: 0.8, pan: 0.05, send: 0.32, att: 0, rel: 0.6 },
  timproll: { gain: 0.6, pan: 0.05, send: 0.32, att: 0.05, rel: 0.6 },
  celesta: { gain: 0.32, pan: 0.3, send: 0.36, att: 0, rel: 0.5 },
};

export function createSampleLibrary(ctx, fetchFn = globalThis.fetch?.bind(globalThis)) {
  let manifest = null; let failed = false;
  const buffers = new Map(); const pending = new Map();

  async function ready() {
    if (manifest || failed) return !!manifest;
    try { const r = await fetchFn(new URL('manifest.json', BASE)); manifest = await r.json(); } catch { failed = true; }
    return !!manifest;
  }

  /** pick(e) -> { file, root, cents, ls, le, src } for the event, or null when no recording fits. */
  function pick(e) {
    if (!manifest) return null;
    const short = e.d < 0.32 && SHORT[e.i] && e.m >= 36;
    const srcs = short ? [SHORT[e.i]] : SOURCES[e.i] ?? [e.i];
    let best = null; let bd = Infinity;
    for (const s of srcs) {
      for (const [k, v] of Object.entries(manifest[s] ?? {})) {
        const d = Math.abs(+k - e.m) + (+k > e.m ? 0.1 : 0);   // a tie bends up, not down
        if (d < bd) { bd = d; best = { ...v, root: +k, src: s }; }
      }
    }
    return best && bd <= 12 ? best : null;
  }

  function load(file) {
    if (buffers.has(file)) return Promise.resolve(buffers.get(file));
    if (!pending.has(file)) {
      pending.set(file, fetchFn(new URL(file, BASE)).then((r) => r.arrayBuffer()).then((a) => ctx.decodeAudioData(a))
        .then((b) => { buffers.set(file, b); return b; }, () => null));
    }
    return pending.get(file);
  }

  return {
    ready,
    /** Load every recording a list of events needs. */
    async prepare(events, isStale = () => false) {
      if (!(await ready())) return;
      const files = [...new Set(events.map(pick).filter(Boolean).map((p) => p.f))].filter((f) => !buffers.has(f));
      for (let i = 0; i < files.length && !isStale(); i += 6) await Promise.all(files.slice(i, i + 6).map(load));
    },
    /** play(e, t, dest) -> true when a recording played the note. */
    play(e, t, dest) {
      const p = pick(e); const b = p && buffers.get(p.f);
      if (!b) return false;
      const M = MIX[e.i] ?? MIX[p.src];
      const src = ctx.createBufferSource(); src.buffer = b;
      src.playbackRate.value = 2 ** ((e.m - p.root) / 12 + (p.cents ?? 0) / 1200);
      const oneShot = ONE_SHOT.has(p.src);
      if (!oneShot && p.ls && e.d > p.ls * 0.8) { src.loop = true; src.loopStart = p.ls; src.loopEnd = p.le; }
      const g = ctx.createGain(); const v = e.v; const peak = v ** 1.35;
      let head = src;
      if (!oneShot || p.src === 'piano' || p.src === 'harp') {   // softer notes are darker, as with real players
        const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.5;
        lp.frequency.value = 1200 + 16000 * v * v; src.connect(lp); head = lp;
      }
      head.connect(g); g.connect(dest);
      const att = (M.att ?? 0.02) * (e.d < 0.4 ? 0.5 : 1);
      if (att > 0) { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + att); } else g.gain.setValueAtTime(peak, t);
      const len = b.duration / src.playbackRate.value;
      let stop;
      if (oneShot && p.src !== 'piano') stop = t + len;   // plucked and struck notes ring out
      else {
        const off = t + Math.max(e.d, att + 0.02);
        g.gain.setValueAtTime(peak, off); g.gain.setTargetAtTime(0, off, (M.rel ?? 0.3) / 3);
        stop = off + (M.rel ?? 0.3) * 2;
        if (!src.loop) stop = Math.min(stop, t + len);
      }
      src.start(t); src.stop(stop);
      src.onended = () => g.disconnect();
      return true;
    },
    has: (inst) => !!manifest && (SOURCES[inst] ?? [inst]).some((s) => manifest[s]),
  };
}
