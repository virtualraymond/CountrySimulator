// The game page shell (P9 U0): boot, router, speed, keys (R7). Screens live in ui/screens.js (one module each,
// fixed interface: id, mount(el, ctx), update(snap, ctx), unmount()). The shell never shows a sim number itself
// except the date and the run state; everything else is a screen's job.
//
// URL options: ?map=test5|mid12 (default test5), ?tables=<url> (default maps/testmodel/), ?nation=<id>, ?seed=,
//   ?mode=main|worker, ?checks=0 (no weekly ledger checks: dev only), ?screen=<id> (first screen, default map), ?selfcheck=1 (G1-G6 report; &weeks=N steps first).
// Keys (R7, no others): Space pause/run, Escape close (dialog, then drawer), ? / H help, V / Shift+V overlay cycle,
//   + / − zoom, [ / ] previous / next own state, Enter / Space on a focused item (native buttons).

import { startSim } from '../worker/client.js';
import { loadTables } from '../data/load.js';
import { createStore } from './store.js';
import { bus } from './bus.js';
import { SCREENS, screenById } from './screens.js';
import { icon, loadArt } from './kit/icons.js';
import { esc } from './kit/html.js';
import { dateText } from './kit/fmt.js';
import { attachTips } from './kit/tooltip.js';
import { openDialog, closeTop } from './kit/dialog.js';
import { setStrict } from './kit/tone.js';
import { MAPS } from './session.js';

const params = new URLSearchParams(location.search);
const $ = (sel) => document.querySelector(sel);

/** Speeds in weeks per second (0 = paused). */
export const SPEEDS = Object.freeze([1, 2, 5, 20, 'max']);

function pickSources() {
  const map = (params.get('map') || 'test5').replace(/[^a-z0-9_-]/gi, '');
  // seam-2: a named map (ui/session.js MAPS, e.g. aurelith = data/tables + data/aurelith) loads from its own folders
  const m = MAPS.find((x) => x.id === map);
  if (m) return [params.get('tables') || m.tables, m.map];
  const tablesUrl = params.get('tables') || 'maps/testmodel/';
  return [tablesUrl, `maps/${map}/`];
}

function shellHtml() {
  const groups = [];
  for (const s of SCREENS) if (s.slot === 'main' && s.nav !== false) {
    if (!groups.includes(s.group)) groups.push(s.group);
  }
  const nav = groups.map((g) => `<div class="grp">${esc(g)}</div>` + SCREENS.filter((s) => s.slot === 'main' && s.nav !== false && s.group === g)
    .map((s) => `<button type="button" data-open="${esc(s.id)}">${icon(s.icon)}${esc(s.name)}</button>`).join('')).join('');
  return `<header id="topbar">
      <span class="brand">${icon('title', { label: 'Ledger of Nations' })}Ledger of Nations</span>
      <span id="date" class="num">${icon('calendar')}<span id="datetext">—</span></span>
      <span id="speed" role="group" aria-label="speed">
        <button type="button" data-speed="0" title="pause (Space)">${icon('pause')}<span class="sr">pause</span></button>
        ${SPEEDS.map((v, i) => `<button type="button" data-speed="${v}" title="${v === 'max' ? 'top speed' : `${v} weeks a second`}">${icon('play')}${i + 1}</button>`).join('')}
        <button type="button" data-step="1" title="one week">${icon('step')}1 wk</button>
      </span>
      <span id="runstate" class="chip tn tn-neutral">${icon('pause')}paused</span>
      <div class="slot" id="slot-topbar"></div>
      <button type="button" id="help" title="help (? or H)">${icon('help')}</button>
    </header>
    <div id="alerts"><div id="slot-alerts"></div></div>
    <nav id="nav" aria-label="screens">${nav}</nav>
    <main id="screen" tabindex="-1"></main>
    <aside id="drawer" hidden></aside>
    <div id="toasts"></div><div id="slot-cards"></div>`;
}

const HELP = `<p>${icon('pause')} <b>Space</b> pause or run · ${icon('close')} <b>Escape</b> close · ${icon('help')} <b>?</b> or <b>H</b> this help</p>
  <p>${icon('map')} <b>V</b> next overlay in the group · <b>Shift+V</b> next group · <b>+</b> / <b>−</b> zoom</p>
  <p>${icon('state')} <b>[</b> / <b>]</b> previous / next of your states · <b>Enter</b> or <b>Space</b> opens the focused item</p>
  <p>${icon('info')} Hover an underlined number for its ledger; click it to pin it in the Explain drawer.</p>`;

async function boot() {
  const app = $('#app');
  const status = (text, err = false) => { const b = $('#boot'); if (b) { b.textContent = text; b.className = err ? 'error' : ''; } };
  status('Loading tables…');
  const sources = pickSources();
  const base = location.href;
  const abs = sources.map((s) => new URL(s, base).href);
  let tables, sim;
  try {
    [{ tables }] = await Promise.all([loadTables(abs.map((s) => new URL(s))), loadArt(new URL('art/manifest.json', base).href).catch(() => 0)]);
    status('Starting the simulation…');
    sim = await startSim({ seed: params.get('seed') || '1', sources: abs, mode: params.get('mode') || 'auto', nation: params.get('nation') || null, checks: params.get('checks') !== '0' });
  } catch (e) {
    status(`Could not start: ${e.message}`, true);
    console.error(e);
    return;
  }
  setStrict(params.get('strict') !== '0');
  app.innerHTML = shellHtml();
  for (const r of tables.interest_groups?.rows ?? []) if (r.colour) document.documentElement.style.setProperty(`--ig-${r.id}`, r.colour);

  const store = createStore();
  const meId = sim.ready.static?.ids?.nations?.[sim.ready.me ?? 0];
  let speed = 0, lastSpeed = 5;
  let current = null;          // { def, mod, args }
  const slots = new Map();     // slot id -> module
  let selState = -1;

  const ctx = {
    store, bus, tables, me: sim.ready.me ?? 0, meId,
    send(cmd) {
      const full = { nation: ctx.meId, args: {}, ...cmd };   // seam-1: ctx.meId follows a new game (ui/session.js)
      bus.emit('command', { kind: full.kind, args: full.args });
      sim.command(full);
    },
    detail: (what, id = null, args = null) => sim.detail(what, id, args),
    open: (screenId, args = {}) => open(screenId, args),
    tip(el, explainId) { el.dataset.explain = explainId; el.tabIndex = 0; },
    pin(explainId) { $('#drawer').hidden = false; bus.emit('pin', { explainId }); },
    why(ref) { bus.emit('why', { ref }); $('#drawer').hidden = false; },
    setSpeed: (v) => setSpeed(v),
    get speed() { return speed; },
  };

  async function open(screenId, args = {}) {
    const def = screenById(screenId);
    if (!def || def.slot !== 'main') { console.warn(`open: no screen "${screenId}"`); return; }
    if (current?.def.id === screenId && JSON.stringify(current.args) === JSON.stringify(args)) return;
    if (current) { try { current.mod.unmount(); } catch (e) { console.error(e); } }
    const el = $('#screen');
    el.innerHTML = '';
    const mod = await def.load();
    current = { def, mod, args };
    mod.mount(el, { ...ctx, args });
    if (store.snap) mod.update(store.snap, { ...ctx, args });
    for (const b of document.querySelectorAll('#nav [data-open]')) b.classList.toggle('on', b.dataset.open === screenId);
    if (args.state != null) selState = typeof args.state === 'number' ? args.state : store.idx('states', args.state);
    bus.emit('open', { screen: screenId, tab: args.tab ?? null });
  }

  async function mountSlots() {
    for (const def of SCREENS.filter((s) => s.slot !== 'main')) {
      const el = def.slot === 'drawer' ? $('#drawer') : $(`#slot-${def.slot}`) ?? $(`#${def.slot}`);
      if (!el) continue;
      const mod = await def.load();
      mod.mount(el, ctx);
      slots.set(def.id, mod);
    }
  }

  // updates: coalesce to one per animation frame (the latest snapshot wins)
  let pending = false;
  function draw() {
    pending = false;
    const snap = store.snap;
    $('#datetext').textContent = dateText(snap.date);
    for (const mod of slots.values()) { try { mod.update(snap, ctx); } catch (e) { console.error(e); } }
    if (current) { try { current.mod.update(snap, { ...ctx, args: current.args }); } catch (e) { console.error(e); } }
  }
  // seam-1: a background pane never fires requestAnimationFrame, so a timer draws too (whichever comes first)
  const drawDue = () => { if (pending) draw(); };
  store.subscribe(() => { if (!pending) { pending = true; requestAnimationFrame(drawDue); setTimeout(drawDue, 250); } });

  function setSpeed(v) {
    speed = v;
    if (v === 0) sim.pause(); else { lastSpeed = v; sim.run(v); }
    for (const b of document.querySelectorAll('#speed [data-speed]')) b.classList.toggle('on', String(b.dataset.speed) === String(v));
    const rs = $('#runstate');
    rs.className = `chip tn ${v === 0 ? 'tn-neutral' : 'tn-info'}`;
    rs.innerHTML = v === 0 ? `${icon('pause')}paused` : `${icon('play')}${v === 'max' ? 'top speed' : `${v} wk/s`}`;
  }

  sim.on('snapshot', (s) => store.snapshot(s));
  sim.on('error', (e) => {
    if (e.where === 'detail') return;            // answered through the detail promise
    setSpeed(0);
    const box = $('#toasts');
    const t = document.createElement('div');
    t.className = 'note tn tn-neg';
    t.innerHTML = `${icon('warning')}${esc(e.where)}: ${esc(e.message)}`;
    box.append(t);
    console.error('sim error', e);
  });

  app.addEventListener('click', (e) => {
    const o = e.target.closest('[data-open]');
    if (o) { open(o.dataset.open, o.dataset.args ? JSON.parse(o.dataset.args) : {}); return; }
    const sp = e.target.closest('[data-speed]');
    if (sp) { setSpeed(sp.dataset.speed === 'max' ? 'max' : Number(sp.dataset.speed)); return; }
    const st = e.target.closest('[data-step]');
    if (st) { setSpeed(0); sim.step(Number(st.dataset.step)); }
  });
  $('#help').addEventListener('click', () => openDialog({ title: 'Keys and help', icon: 'help', body: HELP, actions: [{ label: 'Close', icon: 'check' }] }));
  attachTips(document.body, ctx);

  function ownStates() {
    const sn = store.static?.stateNation ?? [];
    return sn.map((n, s) => (n === ctx.me ? s : -1)).filter((s) => s >= 0);
  }

  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const k = e.key;
    if (k === ' ') {
      if (tag === 'BUTTON' || e.target?.getAttribute?.('role') === 'button' || e.target?.dataset?.explain) return;   // Space on a focused item opens it
      e.preventDefault(); setSpeed(speed === 0 ? lastSpeed : 0);
    } else if (k === 'Escape') {
      if (!closeTop()) { const d = $('#drawer'); if (!d.hidden) d.hidden = true; }
    } else if (k === '?' || k === 'h' || k === 'H') {
      openDialog({ title: 'Keys and help', icon: 'help', body: HELP, actions: [{ label: 'Close', icon: 'check' }] });
    } else if (k === 'v' || k === 'V') {
      bus.emit('overlay', { cycle: e.shiftKey ? 'group' : 'next' });
    } else if (k === '+' || k === '=' || k === '-' || k === '−') {
      bus.emit('zoom', { dir: k === '+' || k === '=' ? 1 : -1 });
    } else if (k === '[' || k === ']') {
      const own = ownStates();
      if (!own.length) return;
      const i = own.indexOf(selState);
      const next = own[(i < 0 ? 0 : i + (k === ']' ? 1 : -1) + own.length) % own.length];
      selState = next;
      bus.emit('select', { type: 'state', id: store.id('states', next) });
      open('state', { state: store.id('states', next) });
    }
  });

  store.ready(sim.ready);
  await mountSlots();
  await open(params.get('screen') || 'map');
  draw();
  window.__lon = { sim, store, bus, ctx, open, SCREENS };

  if (params.get('selfcheck') === '1') {
    const weeks = Math.max(0, Number(params.get('weeks')) || 0);
    const { runSelfcheck } = await import('./selfcheck.js');
    if (weeks) await new Promise((res) => { let n = 0; const off = sim.on('snapshot', () => { if (++n >= weeks) { off(); res(); } }); sim.step(weeks); });
    await runSelfcheck(ctx, { open, store });
  }
}

boot();
