// Orchestra (Web Audio). Notes play through recorded instrument samples (samples.js); the synthesised
// voices below are only the fallback when a recording is missing or fails to load (piano, harp, pizzicato,
// timpani and celesta rendered into cached buffers; strings, brass, winds and choir as live oscillators).
// Everything runs into a generated concert-hall reverb.
import { createSampleLibrary, MIX } from './samples.js';

const mtof = (m) => 440 * 2 ** ((m - 69) / 12);

// pan: orchestra seating; send: reverb amount; gain: section level
const INST = {
  piano: { pan: 0, send: 0.32, gain: 0.55 },
  violins: { model: 'strings', pan: -0.38, send: 0.45, gain: 0.16, att: 0.16, rel: 0.45, bright: 1.1 },
  violas: { model: 'strings', pan: 0.12, send: 0.5, gain: 0.1, att: 0.35, rel: 0.6, bright: 0.75 },
  celli: { model: 'strings', pan: 0.32, send: 0.42, gain: 0.15, att: 0.12, rel: 0.4, bright: 0.85 },
  basses: { model: 'strings', pan: 0.45, send: 0.38, gain: 0.17, att: 0.08, rel: 0.35, bright: 0.6 },
  horns: { model: 'horn', pan: -0.18, send: 0.6, gain: 0.13, att: 0.09, rel: 0.35 },
  brass: { model: 'brass', pan: 0.2, send: 0.55, gain: 0.1, att: 0.05, rel: 0.3 },
  flute: { model: 'wind', wave: [0, 1, 0.22, 0.08, 0.03], pan: -0.08, send: 0.5, gain: 0.12, att: 0.07, rel: 0.25, breath: 0.05, vib: 11 },
  clarinet: { model: 'wind', wave: [0, 1, 0.02, 0.42, 0.02, 0.22, 0.01, 0.1, 0, 0.05], pan: 0.12, send: 0.45, gain: 0.11, att: 0.05, rel: 0.25, breath: 0.015, vib: 3 },
  oboe: { model: 'wind', wave: [0, 0.7, 1, 0.65, 0.45, 0.3, 0.18, 0.1, 0.05], pan: 0.02, send: 0.45, gain: 0.09, att: 0.05, rel: 0.22, breath: 0.01, vib: 8 },
  choir: { model: 'choir', pan: 0, send: 0.65, gain: 0.07, att: 0.6, rel: 0.9 },
  harp: { pan: -0.42, send: 0.45, gain: 0.42 },
  pizz: { pan: 0.25, send: 0.4, gain: 0.4 },
  timpani: { pan: 0.05, send: 0.5, gain: 0.55 },
  celesta: { pan: 0.3, send: 0.55, gain: 0.25 },
};

export function createOrchestra(ctx) {
  const sr = ctx.sampleRate;
  const out = ctx.createGain(); out.gain.value = 0.5;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16; comp.knee.value = 14; comp.ratio.value = 3; comp.attack.value = 0.02; comp.release.value = 0.35;
  const shelf = ctx.createBiquadFilter(); shelf.type = 'highshelf'; shelf.frequency.value = 7000; shelf.gain.value = -4;
  const sum = ctx.createGain(); sum.gain.value = 3.2;   // make-up gain: about -20 dBFS average at the default volume
  sum.connect(shelf); shelf.connect(comp); comp.connect(out); out.connect(ctx.destination);
  const verb = ctx.createConvolver(); verb.buffer = hallIR(ctx, 2.4); verb.normalize = true;
  const wet = ctx.createGain(); wet.gain.value = 0.3; verb.connect(wet); wet.connect(sum);

  const noise = ctx.createBuffer(1, sr * 2, sr);
  { const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
  const waves = {};
  const wave = (name, h) => waves[name] ?? (waves[name] = ctx.createPeriodicWave(new Float32Array(h.length), Float32Array.from(h)));
  const lib = createSampleLibrary(ctx);
  const cache = new Map();
  const buf = (inst, m) => { const k = `${inst}:${m}`; let b = cache.get(k); if (!b) { b = RENDER[inst](ctx, m); cache.set(k, b); } return b; };

  /** A session is one piece's mix: its own section buses, faded as a whole. */
  function session() {
    const dry = ctx.createGain(); const send = ctx.createGain();
    dry.connect(sum); send.connect(verb);
    const buses = {};
    const bus = (name) => {
      if (buses[name]) return buses[name];
      const I = INST[name]; const g = ctx.createGain(); g.gain.value = I.gain;
      let head = g;
      if (I.model === 'strings') {   // body resonance, tame the saw fizz
        const a = ctx.createBiquadFilter(); a.type = 'peaking'; a.frequency.value = 350; a.Q.value = 1; a.gain.value = 2.5;
        const b = ctx.createBiquadFilter(); b.type = 'peaking'; b.frequency.value = 3200; b.Q.value = 1.1; b.gain.value = -6;
        head.connect(a); a.connect(b); head = b;
      }
      const p = ctx.createStereoPanner(); p.pan.value = I.pan; head.connect(p);
      const s = ctx.createGain(); s.gain.value = I.send;
      p.connect(dry); p.connect(s); s.connect(send);
      return (buses[name] = g);
    };
    const sbuses = {};
    const sbus = (name) => {   // recorded sections: level, seat and reverb send from MIX
      if (sbuses[name]) return sbuses[name];
      const M = MIX[name] ?? { gain: 0.5, pan: 0, send: 0.3 };
      const g = ctx.createGain(); g.gain.value = M.gain;
      const p = ctx.createStereoPanner(); p.pan.value = M.pan; g.connect(p);
      const s = ctx.createGain(); s.gain.value = M.send;
      p.connect(dry); p.connect(s); s.connect(send);
      return (sbuses[name] = g);
    };
    let dead = false;
    return {
      play(e, at) { if (dead) return; if (lib.play(e, at, sbus(e.i))) return; if (INST[e.i]) voice(e, at, bus(e.i)); },
      fade(to, secs) { const t = ctx.currentTime; for (const g of [dry, send]) { g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(g.gain.value, t); g.gain.linearRampToValueAtTime(to, t + secs); } },
      dispose() { dead = true; dry.disconnect(); send.disconnect(); },
    };
  }

  function voice(e, t, dest) {
    const I = INST[e.i];
    if (RENDER[e.i]) return sampled(e, t, dest, I);
    const f = mtof(e.m); const v = e.v;
    const env = ctx.createGain(); env.connect(dest);
    const peak = v ** 1.3;
    const att = I.att * (e.d < 0.4 ? 0.4 : 1);
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(peak, t + att);
    if (e.d > 1.2 && I.model !== 'choir') env.gain.linearRampToValueAtTime(peak * 0.88, t + Math.min(e.d, 2.5));   // bow / breath relaxes
    env.gain.setTargetAtTime(0, t + Math.max(e.d, att), I.rel / 3);
    const end = t + Math.max(e.d, att) + I.rel * 2 + 0.05;
    const oscs = [];
    const vibDepth = I.model === 'strings' ? 7 : I.model === 'wind' ? I.vib : I.model === 'choir' ? 12 : 4;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 4.8 + Math.random() * 0.9;
    const lg = ctx.createGain(); lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(vibDepth, t + 0.45); lfo.connect(lg);
    const osc = (type, detune, to) => { const o = ctx.createOscillator(); if (typeof type === 'string') o.type = type; else o.setPeriodicWave(type); o.frequency.value = f; o.detune.value = detune; lg.connect(o.detune); o.connect(to); oscs.push(o); return o; };
    if (I.model === 'strings') {
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.6;
      lp.frequency.value = Math.min(9000, (f * 2.5 + 1800 * v + 600) * I.bright); lp.connect(env);
      for (const dt of [-9, -2, 6]) osc('sawtooth', dt + (Math.random() - 0.5) * 4, lp);
    } else if (I.model === 'horn' || I.model === 'brass') {
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 1.1; lp.connect(env);
      const top = I.model === 'horn' ? f * (2 + 2.5 * v) + 300 : f * (3 + 5 * v) + 500;
      lp.frequency.setValueAtTime(f * 1.2, t); lp.frequency.linearRampToValueAtTime(Math.min(top, 6000), t + att * 1.6);
      lp.frequency.setTargetAtTime(Math.min(top * 0.8, 5000), t + att * 1.6, 0.3);
      for (const dt of [-5, 5]) osc('sawtooth', dt, lp);
    } else if (I.model === 'wind') {
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = Math.min(9000, f * 6); lp.connect(env);
      osc(wave(e.i, I.wave), 0, lp);
      if (I.breath) {   // breath noise around the note
        const n = ctx.createBufferSource(); n.buffer = noise; n.loop = true;
        const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = Math.min(9000, f * 2); bp.Q.value = 1.5;
        const ng = ctx.createGain(); ng.gain.value = I.breath * 4;
        n.connect(bp); bp.connect(ng); ng.connect(env); n.start(t, Math.random()); n.stop(end);
      }
    } else if (I.model === 'choir') {   // "ah" formants over two saws
      const mix = ctx.createGain(); mix.gain.value = 1;
      for (const [fq, g] of [[750, 1], [1150, 0.55], [2700, 0.2]]) {
        const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = fq; bp.Q.value = 5;
        const bg = ctx.createGain(); bg.gain.value = g * 3; mix.connect(bp); bp.connect(bg); bg.connect(env);
      }
      for (const dt of [-8, 8]) osc('sawtooth', dt, mix);
    }
    lfo.start(t); lfo.stop(end);
    for (const o of oscs) { o.start(t); o.stop(end); }
    oscs[0].onended = () => env.disconnect();
  }

  function sampled(e, t, dest, I) {
    const src = ctx.createBufferSource(); src.buffer = buf(e.i, e.m);
    const g = ctx.createGain(); const v = e.v;
    g.gain.value = v ** 1.5;
    let head = src;
    if (e.i === 'piano' || e.i === 'harp') {   // soft notes are darker
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900 + 9000 * v * v; lp.Q.value = 0.5;
      src.connect(lp); head = lp;
    }
    head.connect(g); g.connect(dest);
    const len = src.buffer.duration;
    let stop = t + len;
    if (e.i === 'piano') {   // damper falls at the end of the note
      const off = t + Math.max(0.1, e.d);
      if (off < t + len) { g.gain.setValueAtTime(v ** 1.5, off); g.gain.setTargetAtTime(0, off, 0.11); stop = Math.min(stop, off + 0.7); }
    }
    src.start(t); src.stop(stop);
    src.onended = () => g.disconnect();
  }

  return {
    session,
    /** Render the sampled instruments' notes ahead of time, a few per idle slice. */
    async prepare(events, isStale = () => false) {
      await lib.prepare(events, isStale);
      events = events.filter((e) => !lib.has(e.i));
      const need = [...new Set(events.filter((e) => RENDER[e.i]).map((e) => `${e.i}:${e.m}`))].filter((k) => !cache.has(k));
      for (let i = 0; i < need.length; i++) {
        if (isStale()) return;
        const [inst, m] = need[i].split(':'); buf(inst, +m);
        if (i % 3 === 2) await new Promise((r) => setTimeout(r, 0));
      }
    },
    setVolume(v, secs = 0.2) { const t = ctx.currentTime; out.gain.cancelScheduledValues(t); out.gain.setValueAtTime(out.gain.value, t); out.gain.linearRampToValueAtTime(v, t + secs); },
  };
}

// ---- rendered instruments ----

function hallIR(ctx, secs) {
  const sr = ctx.sampleRate; const n = Math.floor(sr * secs);
  const b = ctx.createBuffer(2, n, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch); let lp = 0;
    const pre = Math.floor(sr * 0.022);
    for (let i = pre; i < n; i++) {
      const t = (i - pre) / sr;
      const a = 0.85 - 0.75 * Math.min(1, t / secs);   // high frequencies die first
      lp += a * ((Math.random() * 2 - 1) - lp);
      d[i] = lp * Math.exp((-6.9 * t) / (secs * 0.85));
    }
    for (const [ms, g] of [[11, 0.5], [19, 0.35], [27, 0.3], [41, 0.22], [53, 0.18]]) { const i = Math.floor(sr * (ms + ch * 3) / 1000); d[i] += g; }
  }
  return b;
}

/** Sum of exponentially decaying partials, computed with a sine recurrence (fast). */
function partialsInto(d, sr, f, amp, tau, start = 0) {
  if (f >= sr / 2.2) return;
  const w = (2 * Math.PI * f) / sr; const c = 2 * Math.cos(w);
  const dec = Math.exp(-1 / (tau * sr));
  let y1 = Math.sin(-w + start); let y2 = Math.sin(-2 * w + start); let e = amp;
  for (let i = 0; i < d.length && e > 1e-5; i++) { const y = c * y1 - y2; y2 = y1; y1 = y; d[i] += y * e; e *= dec; }
}

function normalise(b, peak) {
  let mx = 0;
  for (let ch = 0; ch < b.numberOfChannels; ch++) for (const x of b.getChannelData(ch)) mx = Math.max(mx, Math.abs(x));
  if (mx > 0) for (let ch = 0; ch < b.numberOfChannels; ch++) { const d = b.getChannelData(ch); for (let i = 0; i < d.length; i++) d[i] *= peak / mx; }
  return b;
}

const RENDER = {
  piano(ctx, m) {
    const sr = ctx.sampleRate; const f0 = mtof(m);
    const len = Math.min(7, 1.8 + 6 * 2 ** (-(m - 36) / 14));
    const b = ctx.createBuffer(2, Math.floor(sr * len), sr);
    const L = b.getChannelData(0); const R = b.getChannelData(1);
    const B = 0.00008 * 2 ** ((m - 48) / 12);   // string stiffness: partials run sharp
    const T1 = Math.max(0.7, Math.min(9, 8 * 2 ** (-(m - 36) / 18)));
    for (let n = 1; n <= 28; n++) {
      const fn = n * f0 * Math.sqrt(1 + B * n * n);
      if (fn > 12000) break;
      const a = (1 / n ** 1.15) * (0.25 + Math.abs(Math.sin((Math.PI * n) / 7.4)));   // struck near 1/7 of the string
      const tau = T1 / (1 + fn / 1400);
      const ph = Math.random() * 6.28;
      // prompt sound and aftersound, two strings slightly apart (slow beating), split across the stereo field
      partialsInto(L, sr, fn, a * 0.45, tau * 0.25, ph); partialsInto(R, sr, fn * 1.0004, a * 0.45, tau * 0.25, ph);
      partialsInto(L, sr, fn * 0.9997, a * 0.2, tau, ph + 1); partialsInto(R, sr, fn * 1.0002, a * 0.2, tau, ph + 2);
    }
    const hl = Math.floor(sr * 0.012); let lp = 0;   // hammer knock
    for (let i = 0; i < hl; i++) { lp += 0.25 * ((Math.random() * 2 - 1) - lp); const k = lp * 0.5 * (1 - i / hl); L[i] += k; R[i] += k; }
    for (let i = 0; i < 64; i++) { L[i] *= i / 64; R[i] *= i / 64; }
    return normalise(b, 0.55 + 0.25 * Math.min(1, (m - 30) / 50));
  },
  harp(ctx, m) { return pluck(ctx, m, 3.2, 0.9985, 0.55, 0.5); },
  pizz(ctx, m) { return pluck(ctx, m, 1.2, 0.982, 0.35, 0.45); },
  timpani(ctx, m) {
    const sr = ctx.sampleRate; const f0 = mtof(m); const len = 3.2;
    const b = ctx.createBuffer(1, Math.floor(sr * len), sr); const d = b.getChannelData(0);
    const parts = [[1, 1, 2.4], [1.504, 0.7, 1.7], [1.742, 0.45, 1.3], [2.0, 0.3, 1.1], [2.245, 0.25, 0.9], [2.494, 0.15, 0.7]];
    for (const [r, a, tau] of parts) {
      let ph = 0;
      for (let i = 0; i < d.length; i++) { const t = i / sr; const f = f0 * r * (1 + 0.025 * Math.exp(-t / 0.06)); ph += (2 * Math.PI * f) / sr; d[i] += a * Math.sin(ph) * Math.exp(-t / tau); }
    }
    let lp = 0;
    for (let i = 0; i < sr * 0.15; i++) { lp += 0.04 * ((Math.random() * 2 - 1) - lp); d[i] += lp * 6 * Math.exp(-i / (sr * 0.03)); }
    for (let i = 0; i < 48; i++) d[i] *= i / 48;
    return normalise(b, 0.8);
  },
  celesta(ctx, m) {
    const sr = ctx.sampleRate; const f0 = mtof(m); const len = 2.6;
    const b = ctx.createBuffer(1, Math.floor(sr * len), sr); const d = b.getChannelData(0);
    for (const [r, a, tau] of [[1, 1, 1.1], [2, 0.12, 0.5], [3.98, 0.3, 0.15], [5.4, 0.12, 0.08], [8.1, 0.06, 0.04]]) partialsInto(d, sr, f0 * r, a, tau, 0);
    for (let i = 0; i < 32; i++) d[i] *= i / 32;
    return normalise(b, 0.6);
  },
};

/** Karplus-Strong plucked string with a fractional-delay allpass for exact tuning. */
function pluck(ctx, m, len, decay, bright, peak) {
  const sr = ctx.sampleRate; const f = mtof(m);
  const b = ctx.createBuffer(1, Math.floor(sr * len), sr); const d = b.getChannelData(0);
  let P = sr / f - 0.5; let N = Math.floor(P); let frac = P - N;   // loop = N samples + 0.5 (averaging) + allpass delay
  if (frac < 0.15) { N -= 1; frac += 1; }
  const ac = (1 - frac) / (1 + frac);
  const line = new Float32Array(N);
  let lp = 0;
  for (let i = 0; i < N; i++) { lp += bright * ((Math.random() * 2 - 1) - lp); line[i] = lp; }
  let idx = 0; let last = 0; let apIn = 0; let apOut = 0;
  const g = decay ** (440 / Math.max(110, f));   // low strings ring longer
  for (let i = 0; i < d.length; i++) {
    const a = line[idx];
    const avg = 0.5 * (a + last) * g; last = a;
    const y = ac * avg + apIn - ac * apOut; apIn = avg; apOut = y;   // allpass fine tuning
    d[i] = a; line[idx] = y; idx = (idx + 1) % N;
  }
  for (let i = 0; i < 24; i++) d[i] *= i / 24;
  return normalise(b, peak);
}
