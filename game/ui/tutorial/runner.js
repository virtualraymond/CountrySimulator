// Tutorial runner (P9 U12; specs/P9-screens.md s.11; TUT, AIUI s.13).
// A chapter = a prepared world (data/tutorial/ch<N>.json, made by tools/make-tutorials.js from
// tutorial/ch<N>.scenario.json) + a chapter file ui/tutorial/chapters/ch<N>.js:
//   { id, title, needs: [need id], steps: [{ id, card(ctx), showMe?, tick(ctx), owed?, wait?, act? }], skips,
//     success: { check(ctx), table: [{ label, icon, unit, value(ctx) }] }, learned: [text] }
// Steps tick on bus events (ui/bus.js) and snapshot predicates; "Show me" rings a selector (CSS spotlight); "Skip"
// runs 13 weeks (`step {weeks: 13}`; `skips` per chapter); a step that needs an owed command shows a lock chip and a
// Next button; `act: [{ label, icon?, cmd(ctx) -> { kind, args } }]` puts command buttons on the card for a step whose
// command no screen issues yet (sent through the app's ctx.send: IN.COMMAND and the bus 'command' event the tick reads).
// Card numbers are live (read from the snapshot). The player's own saves are untouched (autosave off).
//
// Pure part (Node-testable, tests/p9-tutorial.test.js): createRun, the predicate helpers, NEEDS, needsMet.
// Browser part: startTutorial(n), chapterList().

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { lockChip, chip } from '../kit/chips.js';
import { money, pct, num, DASH, ok } from '../kit/fmt.js';

export const CHAPTER_IDS = Object.freeze([1, 2, 3, 4, 5, 6, 7, 8, 9]);
export const TUTORIAL_NATION = 'cascoren';
export const TUTORIAL_MAP = 'aurelith';
export const SKIP_WEEKS = 13;
/** Credit phases (core/finance/banks.js PHASE): the panic chapter waits for these. */
export const PHASE_NO = Object.freeze({ recovery: 0, expansion: 1, overheating: 2, panic: 3, depression: 4 });

/** Systems a chapter needs (s.11 "Needs"); ok(snap, seen) says whether the running game has them. */
export const NEEDS = Object.freeze({
  p4: { label: 'people and wages (Phase 4)', ok: (snap) => snap?.arrays?.pWage !== undefined },
  p5: { label: 'laws and the budget (Phase 5)', ok: (snap) => snap?.arrays?.voice !== undefined },
  p7: { label: "rival nations' plans (Phase 7)", ok: (snap, seen) => !!seen?.ai || snap?.cont?.aiOn === 1 },
});

/** needsMet(chapter, snap, seen) -> [missing need labels] (empty = playable). */
export function needsMet(chapter, snap, seen = {}) {
  return (chapter.needs ?? []).filter((k) => !NEEDS[k]?.ok(snap, seen)).map((k) => NEEDS[k]?.label ?? k);
}

// ------------------------------------------------------------------ predicate and value helpers (chapters use them)

/** on(type, test?) -> tick: true when the event is `type` and test(payload, ctx) holds. */
export const on = (type, test = () => true) => (ctx) => ctx.ev?.type === type && !!test(ctx.ev.payload ?? {}, ctx);
/** command(kind, test?) -> tick on a `command` bus event of that kind. */
export const command = (kind, test = () => true) => on('command', (p, ctx) => p.kind === kind && test(p.args ?? {}, ctx));
/** count(tick, n) -> tick that holds after `tick` held n times in this step. */
export const count = (tick, n) => (ctx) => {
  if (tick(ctx)) ctx.memo.count = (ctx.memo.count ?? 0) + 1;
  return (ctx.memo.count ?? 0) >= n;
};
/** weeks(n) -> tick: n weeks after the step began. */
export const weeks = (n) => (ctx) => ctx.week != null && ctx.memo.startWeek != null && ctx.week - ctx.memo.startWeek >= n;
/**
 * builds(type, n = 1) -> tick once n levels of `type` were ordered in this step: the state works order (`state_build`,
 * size counts) or the old `build` kind. Night 3: chapters waited for a `build` command no screen sends; the planner's
 * "Review state order" sends state_build.
 */
export const builds = (type, n = 1) => (ctx) => {
  const p = ctx.ev?.type === 'command' ? ctx.ev.payload ?? {} : null;
  if (p && (p.kind === 'state_build' || p.kind === 'build') && p.args?.type === type) ctx.memo.built = (ctx.memo.built ?? 0) + Math.max(1, Math.round(Number(p.args.size) || 1));
  return (ctx.memo.built ?? 0) >= n;
};
/** either(...ticks) -> tick when any holds. */
export const either = (...ts) => (ctx) => ts.some((t) => t(ctx));

/** cell(ctx, field, stateId, goodId) -> number | undefined (C axis). */
export function cell(ctx, field, stateId, goodId) {
  const st = ctx.store;
  const s = st?.idx('states', stateId), g = st?.idx('goods', goodId);
  if (!(s >= 0) || !(g >= 0)) return undefined;
  return st.at(field, 'C', s, g);
}
/** nationVal(ctx, field) -> the player's value of a per-nation field (undefined when absent: R8). */
export const nationVal = (ctx, field) => ctx.store?.get(field, ctx.me);
/** ownSum(ctx, field, goodId) -> Σ over the player's states of a C-axis field (worker numbers; a display sum). */
export function ownSum(ctx, field, goodId) {
  const st = ctx.store, g = st?.idx('goods', goodId);
  const a = st?.get(field), sn = st?.static?.stateNation;
  if (!a || !sn || !(g >= 0)) return undefined;
  const nG = st.dims.nGoods;
  let t = 0;
  for (let s = 0; s < sn.length; s++) if (sn[s] === ctx.me) t += a[s * nG + g];
  return t;
}
/** live(v, unit) -> formatted number or '—' (cards never print NaN: R8). */
export const live = (v, unit = 'money') => (ok(v) ? (unit === 'money' ? money(v) : unit === 'pct' ? pct(v) : num(v)) : DASH);

// ------------------------------------------------------------------ the run (pure state machine)

/**
 * createRun(chapter, { store }) -> run. Feed it bus events and snapshots: run.feed({ type, payload } | null).
 *   run.step / run.stepDef / run.done / run.success / run.skipsLeft
 *   run.next()   Next on a step that waits for an owed system (or any step marked `owed`)
 *   run.useSkip() -> true when a skip is left (the caller then runs SKIP_WEEKS weeks)
 *   run.table()  -> [{ label, icon, unit, before, now }]
 */
export function createRun(chapter, { store }) {
  const run = {
    chapter, store, step: 0, done: false, success: null, skipsLeft: chapter.skips ?? 1,
    memo: {}, before: null, history: [],
    get stepDef() { return chapter.steps[run.step] ?? null; },
  };
  const ctxOf = (ev) => ({ ev, store, snap: store.snap, me: store.me, meId: store.id?.('nations', store.me), week: store.week,
    memo: run.memo, run });
  const begin = () => { run.memo = { startWeek: store.week }; };
  const finish = () => {
    run.done = true;
    const ctx = ctxOf(null);
    run.success = chapter.success?.check ? !!chapter.success.check(ctx) : true;
  };
  const advance = (how) => {
    run.history.push({ id: run.stepDef.id, how, week: store.week });
    run.step++;
    begin();
    if (run.step >= chapter.steps.length) finish();
  };
  run.capture = () => {
    const ctx = ctxOf(null);
    run.before = (chapter.success?.table ?? []).map((r) => { try { return r.value(ctx); } catch { return undefined; } });
  };
  run.feed = (ev = null) => {
    if (run.done || !run.stepDef) return false;
    if (run.before === null) run.capture();
    const def = run.stepDef;
    let hit = false;
    try { hit = !!def.tick?.(ctxOf(ev)); } catch (e) { if (typeof console !== 'undefined') console.warn('tutorial tick', def.id, e); }
    if (hit) advance('done');
    return hit;
  };
  run.next = () => {
    if (run.done || !run.stepDef) return false;
    advance('next');
    return true;
  };
  run.useSkip = () => {
    if (run.skipsLeft <= 0 || run.done) return false;
    run.skipsLeft--;
    return true;
  };
  run.table = () => {
    const ctx = ctxOf(null);
    return (chapter.success?.table ?? []).map((r, i) => {
      let now; try { now = r.value(ctx); } catch { now = undefined; }
      return { label: r.label, icon: r.icon ?? 'info', unit: r.unit ?? 'qty', before: run.before?.[i], now };
    });
  };
  begin();
  return run;
}

/** loadChapter(n) -> the chapter module's default export (ui/tutorial/chapters/ch<n>.js). */
export async function loadChapter(n) {
  const mod = await import(`./chapters/ch${n}.js`);
  return mod.default;
}

// ------------------------------------------------------------------ browser part

let active = null;   // { run, el, offs, n }

function cardHtml(run) {
  const ch = run.chapter;
  if (run.done) {
    const rows = run.table().map((r) => `<tr><th>${icon(r.icon)}${esc(r.label)}</th><td class="n">${esc(live(r.before, r.unit))}</td><td class="n">${esc(live(r.now, r.unit))}</td></tr>`).join('');
    const ok2 = run.success;
    return `<div class="tut-h">${icon('book')}<b>Chapter ${esc(ch.id)}: ${esc(ch.title)}</b></div>`
      + `<p>${ok2 ? chip('pos', 'Chapter complete', { icon: 'check' }) : chip('warn', 'Chapter finished, goal not reached', { icon: 'warning' })}</p>`
      + (rows ? `<table class="kt"><thead><tr><th></th><th>${icon('timer')}At step 1</th><th>${icon('calendar')}Now</th></tr></thead><tbody>${rows}</tbody></table>` : '')
      + `<h3>${icon('info')}What you learned</h3><ul>${(ch.learned ?? []).map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`
      + `<div class="tut-a"><button type="button" data-tut="close">${icon('close')}Close the tutorial</button></div>`;
  }
  const def = run.stepDef;
  const ctx = { store: run.store, snap: run.store.snap, me: run.store.me, week: run.store.week, memo: run.memo, run };
  let text;
  try { text = typeof def.card === 'function' ? def.card(ctx) : def.card; } catch { text = DASH; }
  const owed = def.owed ? `<p>${lockChip(`not yet: ${def.owed}`)} This step needs a system that is not built yet: press Next.</p>` : '';
  return `<div class="tut-h">${icon('book')}<b>Chapter ${esc(ch.id)}: ${esc(ch.title)}</b> <small>${icon('check')}step ${run.step + 1} of ${ch.steps.length}</small></div>`
    + `<p>${esc(text)}</p>${owed}`
    + `<div class="tut-a">`
    + (def.act ?? []).map((a, i) => `<button type="button" data-tut="act" data-i="${i}">${icon(a.icon ?? 'play')}${esc(a.label)}</button>`).join('')
    + (def.showMe ? `<button type="button" data-tut="show">${icon('why')}Show me</button>` : '')
    + (def.owed || def.next ? `<button type="button" data-tut="next">${icon('play')}Next</button>` : '')
    + `<button type="button" data-tut="skip"${run.skipsLeft > 0 ? '' : ' disabled'} title="run ${SKIP_WEEKS} weeks">${icon('step')}Skip ${SKIP_WEEKS} weeks (${run.skipsLeft} left)</button>`
    + `<button type="button" data-tut="close">${icon('close')}Leave</button></div>`;
}

function spotlight(sel) {
  document.querySelectorAll('.tut-ring').forEach((e) => e.classList.remove('tut-ring'));
  const el = sel ? document.querySelector(sel) : null;
  if (!el) return false;
  el.classList.add('tut-ring');
  el.scrollIntoView?.({ block: 'nearest' });
  setTimeout(() => el.classList.remove('tut-ring'), 4000);
  return true;
}

// night 3: bottom-left covered the map's good picker (Grain, Potatoes, Fish) and the lens bar; right side, above the map buttons
const STYLE = `#tutorial{position:fixed;right:12px;bottom:150px;width:360px;max-height:calc(var(--uih) * .6);zoom:var(--ui,1);overflow:auto;z-index:40;
  background:var(--panel,#1c1a17);color:var(--ink,#eee);border:1px solid var(--info,#6fb6de);border-radius:6px;padding:10px;
  box-shadow:0 4px 18px #0008;font-size:13px}#tutorial .tut-h{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
  #tutorial .tut-a{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}#tutorial h3{font-size:13px;margin:8px 0 4px}
  .tut-ring{outline:3px solid var(--info,#6fb6de)!important;outline-offset:2px;box-shadow:0 0 0 6px #6fb6de55!important}`;

/** stopTutorial(): remove the card and its listeners (the world keeps running as it is). */
export function stopTutorial() {
  if (!active) return;
  active.offs.forEach((f) => f());
  active.el.remove();
  active = null;
}

/**
 * startTutorial(n): fetch the chapter world, restart the game in it (autosave off: the player's saves are untouched),
 * open the map and show the step card. Browser only.
 */
export async function startTutorial(n) {
  const [{ restart }, { parseSave }, { bus }] = await Promise.all([import('../session.js'), import('../../saves/envelope.js'), import('../bus.js')]);
  const chapter = await loadChapter(n);
  const res = await fetch(new URL(`../../data/tutorial/ch${n}.json`, import.meta.url));
  if (!res.ok) throw new Error(`Chapter ${n}: its world file is missing (run node tools/make-tutorials.js).`);
  const envelope = parseSave(await res.text());
  stopTutorial();
  await restart({ envelope, map: TUTORIAL_MAP, autosave: false, seed: envelope.seed });
  const g = globalThis.__lon;
  const run = createRun(chapter, { store: g.store });
  if (!document.getElementById('tutorial-style')) {
    const st = document.createElement('style'); st.id = 'tutorial-style'; st.textContent = STYLE; document.head.append(st);
  }
  const el = document.createElement('aside');
  el.id = 'tutorial'; el.setAttribute('aria-live', 'polite');
  document.body.append(el);
  const draw = () => { el.innerHTML = cardHtml(run); };
  const offs = [];
  offs.push(bus.on('*', (payload, type) => { if (run.feed({ type, payload })) draw(); }));
  offs.push(g.store.subscribe(() => { run.feed(null); draw(); }));
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tut]');
    if (!b) return;
    const what = b.dataset.tut;
    if (what === 'close') { stopTutorial(); return; }
    if (what === 'show') spotlight(run.stepDef?.showMe);
    if (what === 'next') run.next();
    if (what === 'act') {
      const a = run.stepDef?.act?.[Number(b.dataset.i)];
      if (a) g.ctx.send(a.cmd({ store: run.store, me: run.store.me, week: run.store.week, memo: run.memo, run }));
    }
    if (what === 'skip' && run.useSkip()) { g.ctx.setSpeed?.(0); g.sim.step(SKIP_WEEKS); }
    draw();
  });
  active = { run, el, offs, n };
  await g.open('map', {});
  draw();
  return run;
}

/** chapterList(snap, seen) -> [{ n, title, missing: [labels] }] for the title screen. */
export async function chapterList(snap, seen = {}) {
  const out = [];
  for (const n of CHAPTER_IDS) {
    const ch = await loadChapter(n);
    out.push({ n, title: ch.title, missing: needsMet(ch, snap, seen) });
  }
  return out;
}
