// Music player: picks pieces, compiles and schedules them, crossfades, remembers the player's settings.
import { PIECES, pieceById } from './pieces.js';
import { compile } from './score.js';
import { createOrchestra } from './synth.js';

const KEY = 'lon.music';
const load = () => { try { return { on: true, vol: 0.55, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return { on: true, vol: 0.55 }; } };

export function createMusic() {
  const prefs = load();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ on: prefs.on, vol: prefs.vol })); } catch { /* private mode */ } };
  let ctx = null; let orch = null; let cur = null; let timer = null; let gapTimer = null; let paused = false; let seq = 0; let loading = false;
  const history = [];
  const subs = new Set();
  const emit = () => { for (const f of subs) f(state()); };

  const state = () => ({ on: prefs.on, vol: prefs.vol, paused, started: !!ctx, loading, piece: cur?.piece ?? null, pos: cur && ctx ? Math.max(0, ctx.currentTime - cur.t0) : 0, length: cur?.score.length ?? 0, pieces: PIECES });

  function ensure() {
    if (ctx) return true;
    const AC = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC({ latencyHint: 'playback' });
    orch = createOrchestra(ctx); orch.setVolume(curve(prefs.vol), 0.01);
    return true;
  }
  const curve = (v) => (v <= 0 ? 0 : v ** 2 * 1.1);   // perceptual volume

  function pick() {
    const recent = history.slice(-3);
    if (!history.length) return pieceById('dawn');   // the main theme opens every game
    const pool = PIECES.filter((p) => !recent.includes(p.id));
    const w = pool.map((p) => (p.mood === 'tension' ? 0.6 : 1));
    let r = Math.random() * w.reduce((a, b) => a + b, 0);
    for (let i = 0; i < pool.length; i++) { r -= w[i]; if (r <= 0) return pool[i]; }
    return pool[0];
  }

  async function play(piece = pick()) {
    if (!ensure()) return;
    const my = ++seq;
    clearTimeout(gapTimer);
    if (cur) { const old = cur; old.session.fade(0, 2.5); setTimeout(() => old.session.dispose(), 2800); cur = null; }
    const score = compile(piece, (Math.random() * 1e9) | 0);
    loading = true; emit();
    await orch.prepare(score.events, () => my !== seq);
    if (my !== seq) return;
    loading = false;
    history.push(piece.id);
    const session = orch.session();
    cur = { piece, score, session, t0: ctx.currentTime + 0.35, i: 0 };
    if (!timer) timer = setInterval(tick, 60);
    emit();
  }

  function tick() {
    if (!cur || paused) return;
    const ahead = document.hidden ? 2.5 : 0.35;   // background tabs tick about once a second
    const until = ctx.currentTime + ahead;
    const ev = cur.score.events;
    while (cur.i < ev.length && cur.t0 + ev[cur.i].t < until) { const e = ev[cur.i++]; cur.session.play(e, Math.max(ctx.currentTime + 0.01, cur.t0 + e.t)); }
    if (cur.i >= ev.length && ctx.currentTime > cur.t0 + cur.score.length + 5) {   // piece over: rest a while, then the next
      const done = cur; cur = null; done.session.dispose();
      emit();
      gapTimer = setTimeout(() => { if (prefs.on && !paused) play(); }, 3000 + Math.random() * 6000);
    }
  }

  const api = {
    subscribe(f) { subs.add(f); f(state()); return () => subs.delete(f); },
    state,
    /** Called on the player's first gesture (browsers only allow sound after one). */
    unlock() { if (prefs.on && !ctx) { play(); } else if (ctx?.state === 'suspended' && !paused) ctx.resume(); },
    toggle() { if (loading && !paused) return; if (!prefs.on || !ctx) { prefs.on = true; paused = false; save(); if (!cur) play(); else ctx.resume(); emit(); return; } paused = !paused; if (paused) ctx.suspend(); else ctx.resume(); emit(); },
    setOn(on) { prefs.on = on; save(); if (!on) { paused = false; seq++; clearTimeout(gapTimer); if (cur) { cur.session.fade(0, 1.5); const c = cur; setTimeout(() => c.session.dispose(), 1600); cur = null; } } else if (!cur) play(); emit(); },
    next() { if (!prefs.on) prefs.on = true; paused = false; ctx?.resume(); play(); },
    choose(id) { const p = pieceById(id); if (!p) return; prefs.on = true; save(); paused = false; ctx?.resume(); play(p); },
    setVolume(v) { prefs.vol = Math.max(0, Math.min(1, v)); save(); orch?.setVolume(curve(prefs.vol)); emit(); },
  };
  return api;
}
