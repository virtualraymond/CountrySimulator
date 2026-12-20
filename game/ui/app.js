// The game page shell (P9 U0): boot, router, speed, keys (R7). Screens live in ui/screens.js (one module each,
// fixed interface: id, mount(el, ctx), update(snap, ctx), unmount()). The shell never shows a sim number itself
// except the date and the run state; everything else is a screen's job.
//
// URL options: ?map=aurelith|test5|mid12 (default aurelith), ?tables=<url> (default maps/testmodel/), ?nation=<id>, ?seed=,
//   ?mode=main|worker, ?checks=0 (no weekly ledger checks: dev only), ?screen=<id> (first screen; default title, or map with ?nation), ?selfcheck=1 (G1-G6 report; &weeks=N steps first).
// Keys (R7, no others): Space pause/run, Escape close (dialog, then drawer), ? / H help, V / Shift+V overlay cycle,
//   + / − zoom, [ / ] previous / next own state, Enter on a focused item. Space pauses everywhere except while typing in a text field.

import { startSim } from '../worker/client.js';
import { loadTables } from '../data/load.js';
import { createStore } from './store.js';
import { bus } from './bus.js';
import { SCREENS, screenById, panelKind, mapModeOf } from './screens.js';
import { icon, iconTier, loadArt } from './kit/icons.js';
import { esc } from './kit/html.js';
import { dateText } from './kit/fmt.js';
import { attachTips } from './kit/tooltip.js';
import { openDialog, closeTop } from './kit/dialog.js';
import { setStrict } from './kit/tone.js';
import { MAPS, DEFAULT_MAP, claimPlayer } from './session.js';
import { applyScale, uiSize, setUiSize, SIZE_STEP, SIZE_MIN, SIZE_MAX, scaleFor } from './kit/scale.js';
import { applyBanners } from './screens/laws.js';
import { createOrders } from './orders.js';
import { ownStates } from './kit/own.js';

const params = new URLSearchParams(location.search);
const $ = (sel) => document.querySelector(sel);

/** Speeds in weeks per second (0 = paused). */
export const SPEEDS = Object.freeze([1, 2, 5, 20, 'max']);

function pickSources() {
  const map = (params.get('map') || DEFAULT_MAP).replace(/[^a-z0-9_-]/gi, '');
  // seam-2: a named map (ui/session.js MAPS, e.g. aurelith = data/tables + data/aurelith) loads from its own folders
  const m = MAPS.find((x) => x.id === map);
  if (m) return [params.get('tables') || m.tables, m.map];
  const tablesUrl = params.get('tables') || 'maps/testmodel/';
  return [tablesUrl, `maps/${map}/`];
}

/** The speed dial (V3 clock): a half wheel of five maroon segments I–V round a blue centre, pause on a red plate, play on a green one. */
function speedDial() {
  const cx = 70, cy = 66, R = 62, r = 30, N = SPEEDS.length, ROM = ['I', 'II', 'III', 'IV', 'V'];
  const P = (rad, a) => `${(cx + rad * Math.cos(a)).toFixed(1)} ${(cy - rad * Math.sin(a)).toFixed(1)}`;
  let segs = '';
  for (let i = 0; i < N; i++) {
    const a0 = Math.PI * (1 - i / N), a1 = Math.PI * (1 - (i + 1) / N), am = (a0 + a1) / 2;
    const [tx, ty] = P((R + r) / 2, am).split(' ');
    segs += `<g class="spd-n" data-speed="${SPEEDS[i]}" role="button" tabindex="0" aria-label="speed ${i + 1}"><title>${SPEEDS[i] === 'max' ? 'top speed' : `${SPEEDS[i]} weeks a second`}</title>`
      + `<path d="M${P(R, a0)}A${R} ${R} 0 0 1 ${P(R, a1)}L${P(r, a1)}A${r} ${r} 0 0 0 ${P(r, a0)}Z"/><text x="${tx}" y="${(+ty + 5).toFixed(1)}">${ROM[i]}</text></g>`;
  }
  return `<button type="button" class="spd-p" data-speed="0" title="pause (Space)">${icon('pause', { size: 18 })}<span class="sr">pause</span></button>`
    + `<button type="button" class="spd-go" data-play title="run (Space)">${icon('play', { size: 18 })}<span class="sr">run</span></button>`
    + `<svg class="spd-w" viewBox="0 0 140 70" width="140" height="70">${segs}<circle class="spd-c" cx="${cx}" cy="${cy}" r="${r - 3}"/>`
    + `<g class="spd-gear"><circle cx="${cx}" cy="${cy}" r="11"/><circle cx="${cx}" cy="${cy}" r="4"/></g><line id="spd-needle" x1="${cx}" y1="${cy}" x2="${cx - 50}" y2="${cy}"/></svg>`;
}

/** The dock (V3 bottom-right): four large buttons and two small ones; these screens leave the rail. */
const DOCK_BIG = Object.freeze(['building', 'laws', 'diplomacy', 'trade']);
const DOCK_SMALL = Object.freeze(['paths', 'map']);
/** Rail and dock buttons wear their navigation painting (ui-nav-<screen>, Victoria 3's rail style, one vibrant colour each); else the older painting, else the glyph. */
const DOCK_ART = Object.freeze({ building: 'ui-dock-construction', laws: 'ui-dock-laws', diplomacy: 'ui-dock-diplomacy', trade: 'ui-dock-trade' });
const navIcon = (ids, fallback, size) => icon(ids.find((id) => id && iconTier(id) === 'art') ?? fallback, { size });
const screenIcon = (s, size, dock = false) => navIcon([`ui-nav-${s.id}`, dock && DOCK_ART[s.id], `ui-rail-${s.id}`], s.icon, size);

/** Outliner sections folded by the player (V3 outliner headers); kept in localStorage, shared with screens/outline.js. */
const FOLD_KEY = 'lon.outliner.folded.v1';
const foldedNow = () => { try { return new Set(JSON.parse(localStorage.getItem(FOLD_KEY) || '[]')); } catch { return new Set(); } };

function shellHtml() {
  const groups = [];
  const onRail = (s) => s.slot === 'main' && s.nav !== false && (s.id === 'building' || s.id === 'laws' || !DOCK_BIG.includes(s.id)) && !DOCK_SMALL.includes(s.id);   // Buildings and Laws sit on the rail and on the dock (UI rework s.1)
  for (const s of SCREENS) if (onRail(s) && !groups.includes(s.group)) groups.push(s.group);
  groups.sort((a, b) => (b === 'Politics') - (a === 'Politics'));   // Politics heads the rail, as in Victoria 3
  const nav = groups.map((g) => `<div class="rail-sep" aria-hidden="true"><span>${esc(g)}</span></div>` + SCREENS.filter((s) => onRail(s) && s.group === g)
    .map((s) => `<button type="button" class="rail-b" data-open="${esc(s.id)}" ${s.id==='laws' ? "data-args='{\"tab\":\"overview\"}'" : ''} title="${esc(s.name)}" aria-label="${esc(s.name)}">${screenIcon(s, 26)}<span class="rail-tip">${esc(s.name)}</span></button><span class="rail-cap" aria-hidden="true">${esc(s.name)}</span>`).join('')).join('');
  const dockB = (id, big) => { const s = screenById(id); if (!s) return '';
    if (id === 'map') return `<span class="dk-mm"><button type="button" class="dk-b" data-mapmodes title="Map modes" aria-label="Map modes">${screenIcon(s, 22)}<span class="dk-l">Map</span></button><div id="dk-modes"></div></span>`;   // V3: the globe beside the dock opens the map-mode list (ui/map/map.js)
    if (id === 'building') return `<button type="button" class="dk-b big" data-bar="construction" title="Construction" aria-label="Construction">${screenIcon(s, 36, true)}<span class="dk-l">Build</span></button>`;   // V3: the hammer opens the construction bar along the foot, nothing else
    return `<button type="button" class="dk-b${big ? ' big' : ''}" data-open="${esc(id)}" ${id==='laws' ? "data-args='{\"tab\":\"overview\"}'" : ''} title="${esc(s.name)}" aria-label="${esc(s.name)}">${screenIcon(s, big ? 36 : 22, big)}<span class="dk-l">${esc(id === 'laws' ? 'Politics' : s.name)}</span></button>`; };
  const dock = `<nav id="dock" aria-label="main actions">${dockB(DOCK_SMALL[0], false)}${DOCK_BIG.map((id) => dockB(id, true)).join('')}${dockB(DOCK_SMALL[1], false)}</nav>`;
  return `<div id="world"></div>
    <header id="topbar">
      <div class="tb-left">
        <button type="button" class="tb-crest" data-open="state" title="Your nation"><span id="tb-flag">${icon('crown', { size: 40 })}</span></button>
        <div class="slot" id="slot-topbar"></div>
      </div>
      <div class="tb-mid"><div class="tb-delft" aria-hidden="true"></div><div class="tb-notes"><div id="tb-warn-slot"></div><div id="tb-badges"></div></div></div>
      <div class="clock">
        <div class="clock-d"><span id="date" class="num"><span id="datetext">—</span></span>
          <span class="clock-day"><span id="daytext">—</span><span id="dayfill"></span><span id="dayicon">${icon('sun', { size: 14 })}</span></span>
          <span id="runstate">(Paused)</span></div>
        <span id="speed" role="group" aria-label="speed">${speedDial()}</span>
        <span class="clock-btns"><button type="button" id="help" title="help (? or H)">${icon('help', { size: 16 })}</button><button type="button" class="spd-st" data-step="1" title="Advance one day and pause. Shift-click to finish the week.">${icon('step', { size: 15 })}<span class="sr">Advance one day</span></button></span>
      </div>
    </header>
    <nav id="nav" aria-label="screens"><button type="button" id="rail-rank" data-open="verdict" title="Your rank among the nations: opens the Verdict"><span id="rank-n">–</span></button>${nav}<button type="button" class="rail-b" id="settings" title="Settings" aria-label="Settings">${navIcon(['ui-nav-settings'], 'gear', 24)}<span class="rail-tip">Settings</span></button></nav>
    ${dock}
    <section id="panel" hidden>
      <div class="pn-head"><button type="button" class="pn-btn" data-back title="back">${icon('back', { size: 18 })}</button>
        <h1 class="pn-title"><span id="pn-ic"></span><span id="pn-name"></span></h1>
        <button type="button" class="pn-btn" data-close title="close (Escape)">${icon('close', { size: 18 })}</button></div>
      <main id="screen" tabindex="-1"></main>
    </section>
    <aside id="outliner"><div id="slot-conbar"></div><div class="ol-scroll">
      <div id="slot-alerts" hidden></div>
      <div id="slot-olmarket"></div><div id="slot-olgoods"></div><div id="slot-watch"></div><div id="slot-oligs"></div></div></aside>
    <aside id="drawer" hidden></aside>
    <div id="toasts"></div><div id="slot-cards"></div>`;
}

const pct = (x) => `${Math.round(x * 100)}%`;
/** True when a larger size would not grow the UI any more (the top bar must still fit the window: kit/scale.js). */
const sizeCapped = () => uiSize() > 1 && scaleFor(innerHeight, innerWidth, uiSize()) <= scaleFor(innerHeight, innerWidth, uiSize() - SIZE_STEP);
const capText = () => (sizeCapped() ? 'Largest that fits this window: a wider window allows more.' : '');
/** Settings dialog: interface size (kit/scale.js; kept in localStorage). The slider applies on release, so the dialog does not resize under the pointer. */
const SETTINGS = () => `<div class="set-row"><span class="set-l">${icon('gear')} Interface size</span>
  <span class="uisz"><button type="button" data-uisize="-1" title="smaller">−</button>
  <input type="range" id="uisz-r" min="${Math.round(SIZE_MIN * 100)}" max="${Math.round(SIZE_MAX * 100)}" step="${Math.round(SIZE_STEP * 100)}" value="${Math.round(uiSize() * 100)}" aria-label="Interface size">
  <button type="button" data-uisize="1" title="larger">+</button> <b>${pct(uiSize())}</b>
  <button type="button" data-uisize="reset" title="back to 100%">Reset</button></span></div>
  <p class="set-note set-cap">${capText()}</p>
  <p class="set-note">Scales the panels, bars, tooltips and dialogs. 100% fits the interface to your window; it is saved for next time. Keys: Ctrl + = / − / 0.</p>`;
const openSettings = () => openDialog({ title: 'Settings', icon: 'gear', body: SETTINGS(), actions: [{ label: 'Close', icon: 'check' }] });
const HELP = () => `<p>${icon('gear')} Interface size: <b>Settings</b> (gear at the foot of the left rail) or <b>Ctrl</b> + <b>=</b> / <b>−</b> / <b>0</b></p><p>${icon('pause')} <b>Space</b> pause or run · ${icon('close')} <b>Escape</b> close · ${icon('help')} <b>?</b> or <b>H</b> this help</p>
  <p>${icon('map')} <b>V</b> next map mode in the group · <b>Shift+V</b> next group · <b>+</b> / <b>−</b> zoom</p>
  <p>${icon('state')} <b>[</b> / <b>]</b> previous / next of your states · <b>Enter</b> opens the focused item</p>
  <p>${icon('info')} Hover an underlined number for its ledger; click it to pin it in the Explain drawer.</p>`;

async function boot() {
  applyScale(); window.addEventListener('resize', applyScale);   // fit the UI to the available window (kit/scale.js)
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
    sim = await startSim({ network: params.get('map') === 'earth1836' && params.get('network') === '1', seed: params.get('seed') || '1', sources: abs, mode: params.get('mode') || 'auto', nation: params.get('nation') || null, checks: params.get('checks') !== '0' });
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

  const orders = createOrders(bus, tables);
  store.subscribe((snap) => orders.take(snap));
  const ctx = {
    store, bus, tables, me: sim.ready.me ?? 0, meId,
    /** send(cmd) -> receiptId. The order is 'submitted' now and 'accepted' / 'rejected' after the next week (bus 'order'). */
    send(cmd) {
      const full = { nation: ctx.meId, args: {}, ...cmd };   // seam-1: ctx.meId follows a new game (ui/session.js)
      full.args = { ...full.args };
      const id = orders.track(full);
      bus.emit('command', { kind: full.kind, args: full.args });
      sim.command(full);
      return id;
    },
    detail: (what, id = null, args = null) => sim.detail(what, id, args),
    open: (screenId, args = {}) => open(screenId, args),
    tip(el, explainId) { el.dataset.explain = explainId; el.tabIndex = 0; },
    pin(explainId) { $('#drawer').hidden = false; bus.emit('pin', { explainId }); },
    why(ref) { bus.emit('why', { ref }); $('#drawer').hidden = false; },
    setSpeed: (v) => setSpeed(v),
    get speed() { return speed; },
  };

  let worldMod = null, barMod = null;   // barMod: planner.js once the construction bar has been opened
  import('./kit/directbuild.js').then((m) => m.installDirectBuild(ctx));   // Build and + buttons build at once (owner rule)
  ctx.back = () => goBack(); ctx.close = () => userClose(); ctx.canBack = () => history.length > 0;
  import('./kit/ctxmenu.js').then((m) => m.installCtxMenu(ctx));   // right-click menus on links and numbers (design/ai-and-ui.md)
  import('./screens/goodcard.js').then((m) => m.attachGoodHover(ctx));   // V3 hover card on every good link (design/ai-and-ui.md)
  const history = [];
  let visitToken = 0;
  ctx.returnToMarketList = () => {
    const last = history.at(-1);
    if (last?.id === 'market' && !last.visit?.selected) goBack();
    else open('market');
  };
  ctx.returnToGood = (good) => {
    const index = history.findLastIndex(h => h.id === 'market' && (h.visit?.selected ?? h.args.good) === good);
    if (index < 0) return open('market', { good });
    const [h] = history.splice(index);
    return open(h.id, h.args, { back: true, restore: h });
  };
  /** userClose(): the panel's x or Escape. With the construction bar open, closing a chosen building returns to the
   *  Production in States ledger, and closing the ledger closes the bar too (Victoria 3). */
  function userClose() {
    const pl = current?.def.id === 'planner' ? current : null;
    if (pl && barMod?.barIsOpen()) {
      if (pl.args?.type) { closePanel(); open('planner', {}); return; }
      barMod.closeBar();
    }
    closePanel();
  }
  function closePanel() {
    visitToken++;
    if (current) { try { current.mod.unmount(); } catch (e) { console.error(e); } }
    current = null;
    $('#panel').hidden = true;
    delete $('#panel').dataset.size; delete $('#panel').dataset.kind;
    $('#screen').innerHTML = '';
    worldMod?.follow?.(null);   // the map goes back to the player's own mode
    for (const b of document.querySelectorAll('#nav [data-open], #dock [data-open]')) b.classList.toggle('on', b.dataset.open === 'map');
    bus.emit('open', { screen: 'map', tab: null });
  }
  async function open(screenId, args = {}, { back = false, restore = null } = {}) {
    if (screenId === 'market' && args?.good && current?.def.id !== 'market') screenId = 'good';   // a good opens as a side panel (map in price mode); inside the Market it opens beside the table (market.js)
    const def = screenById(screenId);
    if (!def || def.slot !== 'main') { console.warn(`open: no screen "${screenId}"`); return; }
    if (screenId === 'planner' && !args?.type) {   // Construction with no building chosen: the construction bar along the foot and the Production in States ledger (Victoria 3)
      const pm = await import('./screens/planner.js');
      pm.openBar(ctx, args); barMod = pm;
    } else if (barMod?.barIsOpen() && !['planner', 'works', 'building', 'state', 'good', 'map'].includes(screenId)) {
      barMod.closeBar();   // another screen (Politics, Market, Technology...) closes the construction bar, as in Victoria 3; construction's own panels keep it
    }
    if (screenId === 'map') {
      closePanel();
      if (worldMod && (args.overlay || args.good || args.ref || args.type)) {   // a map link with an overlay: remount the world map on it
        try { worldMod.unmount(); } catch (e) { console.error(e); }
        worldMod.mount($('#world'), { ...ctx, args });
        if (store.snap) worldMod.update(store.snap, { ...ctx, args });
      }
      return;
    }
    if (!back && current?.def.id === screenId && JSON.stringify(current.args) === JSON.stringify(args)) return;
    if (current && !back) { history.push({ id: current.def.id, args: current.args,
      visit: current.mod.captureVisit?.(), scroll: $('#screen').scrollTop, inner: innerScrolls($('#screen')) }); if (history.length > 20) history.shift(); }
    if (current) { try { current.mod.unmount(); } catch (e) { console.error(e); } }
    const token = ++visitToken;
    current = null;
    const panel = $('#panel');
    panel.hidden = false;
    panel.dataset.size = panel.dataset.kind = panelKind(def);   // 'side' (440 px, map live), 'wide' (up to 900 px, map live) or 'full' (UI rework s.1)
    worldMod?.follow?.(panelKind(def) !== 'full' ? mapModeOf(def, args, store) : null);   // a side or wide panel sets its map mode; closing it restores the player's
    panel.dataset.screen = screenId;
    $('#pn-ic').innerHTML = icon(def.icon, { size: 26 });
    $('#pn-name').textContent = def.name;
    const el = $('#screen');
    el.innerHTML = '';
    el.scrollTop = 0;
    const mod = await def.load();
    if (token !== visitToken) return;
    current = { def, mod, args };
    mod.mount(el, { ...ctx, args });
    if (restore?.visit) mod.restoreVisit?.(restore.visit);
    if (store.snap) mod.update(store.snap, { ...ctx, args });
    hideDupTitle();
    if (restore) {   // the screen's own scroll boxes too; again a moment later for screens that draw after a detail reply
      el.scrollTop = restore.scroll;
      putScrolls(el, restore.inner);
      setTimeout(() => { if (token === visitToken) { putScrolls(el, restore.inner); if (el.scrollTop !== restore.scroll) el.scrollTop = restore.scroll; } }, 350);
    }
    for (const b of document.querySelectorAll('#nav [data-open], #dock [data-open]')) b.classList.toggle('on', b.dataset.open === screenId || b.dataset.open === def.rail);
    if (args.state != null) selState = typeof args.state === 'number' ? args.state : store.idx('states', args.state);
    bus.emit('open', { screen: screenId, tab: args.tab ?? null });
  }
  // the panel cartouche already names the screen: hide a screen's own heading when it only repeats that name
  function hideDupTitle() {
    if (!current) return;
    const name = current.def.name.trim().toLowerCase();
    for (const h of document.querySelectorAll('#screen h1, #screen h2')) {
      if (h.textContent.trim().toLowerCase() === name) { h.classList.add('dup-title'); break; }
    }
  }
  // innerScrolls(root) -> [[path, top, left]] of scrolled boxes inside the panel (path = child indexes from root)
  function innerScrolls(root) {
    const out = [];
    const walk = (node, path) => {
      [...node.children].forEach((c, i) => {
        const p = [...path, i];
        if (c.scrollTop > 0 || c.scrollLeft > 0) out.push([p, c.scrollTop, c.scrollLeft]);
        if (p.length < 12) walk(c, p);
      });
    };
    if (root) walk(root, []);
    return out.slice(0, 20);
  }
  function putScrolls(root, list) {
    for (const [path, top, left] of list ?? []) {
      let n = root;
      for (const i of path) { n = n?.children?.[i]; if (!n) break; }
      if (n) { n.scrollTop = top; n.scrollLeft = left; }
    }
  }
  function goBack() {
    const h = history.pop();
    if (h) open(h.id, h.args, { back: true, restore: h }); else closePanel();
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
    clockText(snap.date);
    const rk = snap.arrays?.verdictRank?.[ctx.me];
    $('#rank-n').textContent = Number.isFinite(rk) && rk > 0 ? String(rk) : '–';
    for (const mod of slots.values()) { try { mod.update(snap, ctx); } catch (e) { console.error(e); } }
    if (worldMod) { try { worldMod.update(snap, ctx); } catch (e) { console.error(e); } }
    if (current) { try { current.mod.update(snap, { ...ctx, args: current.args }); } catch (e) { console.error(e); } }
    if (barMod) { try { barMod.barUpdate(snap, ctx); } catch (e) { console.error(e); } }
    hideDupTitle();
  }
  // seam-1: a background pane never fires requestAnimationFrame, so a timer draws too (whichever comes first)
  const drawDue = () => { if (pending) draw(); };
  store.subscribe(() => { if (!pending) { pending = true; requestAnimationFrame(drawDue); setTimeout(drawDue, 250); } });

  // The 4-4-5 calendar has months of 28 or 35 days. Show the week and day within it.
  const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  let flagDone = false;
  function clockText(d) {
    if (!d) return;
    $('#datetext').textContent = `${MONTH_NAMES[d.month] ?? dateText(d)} ${d.year}`;
    const wk = (d.weekOfMonth ?? 0) + 1;
    const day = (d.dayOfWeek ?? 0) + 1;
    $('#daytext').textContent = `Wk ${wk} · Day ${day}/7`;
    $('#dayfill').style.width = `${100 * day / 7}%`;
    $('.clock-day').title = day === 1 ? 'Orders enter when the week starts. Results post at the end of day 7.'
      : 'This week is in progress. New orders enter next week. Construction results post at the end of day 7.';
    const night = day === 7;
    const di = $('#dayicon'); if (di && di.dataset.n !== String(night)) { di.dataset.n = String(night); di.innerHTML = icon(night ? 'moon' : 'sun', { size: 14 }); }
    if (!flagDone && ctx.meId) {   // the nation's flag in the crest (art/fl-<nation>; until it exists, a banner in the nation's colour)
      flagDone = true;
      const f = $('#tb-flag'), col = store.static?.nationColour?.[ctx.me];
      if (iconTier(`fl-${ctx.meId}`) !== 'missing') f.innerHTML = icon(`fl-${ctx.meId}`, { size: 96 });
      else if (col) f.parentElement.style.setProperty('--flag', Array.isArray(col) ? `rgb(${col.join(',')})` : String(col));
    }
  }

  function setSpeed(v) {
    speed = v;
    if (v === 0) sim.pause(); else { lastSpeed = v; sim.run(v, true); for (const n of document.querySelectorAll('#toasts .tn-pause')) n.remove(); }
    const si = SPEEDS.indexOf(v);
    for (const b of document.querySelectorAll('#speed [data-speed]')) {
      b.classList.toggle('on', String(b.dataset.speed) === String(v));
      const bi = SPEEDS.indexOf(b.dataset.speed === 'max' ? 'max' : Number(b.dataset.speed));
      b.classList.toggle('lit', bi >= 0 && bi <= (v === 0 ? SPEEDS.indexOf(lastSpeed) : si));
    }
    const needle = $('#spd-needle');
    if (needle) { const k = v === 0 ? SPEEDS.indexOf(lastSpeed) : si, a = Math.PI * (1 - (k + 0.5) / SPEEDS.length);
      needle.setAttribute('x2', (70 + 50 * Math.cos(a)).toFixed(1)); needle.setAttribute('y2', (66 - 50 * Math.sin(a)).toFixed(1)); }
    $('#topbar')?.classList.toggle('running', v !== 0);
    const rs = $('#runstate');
    rs.textContent = v === 0 ? '(Paused)' : v === 'max' ? '(Top speed)' : `(${v} weeks a second)`;
  }

  const stages = { production: 'Output', labour: 'Jobs', freight: 'Freight', clearing: 'Markets',
    households: 'Families', finance: 'Finance', investment: 'Building', population: 'Population',
    politics: 'Politics', ai: 'AI orders' };
  sim.on('settling', (m) => {
    if (m.week !== store.week || !stages[m.stage]) return;
    const label = stages[m.stage];
    // The clock always shows calendar time. Only the hover text reports work in progress.
    $('.clock-day').title = 'Calculating ' + label + '. New orders apply next week.';
  });
  sim.on('day', (m) => {
    if (m.week !== store.week) return;
    store.day(m);
    clockText(store.date);
    bus.emit('institution-day', m.sizes);
  });
  sim.on('snapshot', (s) => store.snapshot(s));
  sim.on('error', (e) => {
    if (e.where === 'detail') return;            // answered through the detail promise
    clockText(store.date);
    setSpeed(0);
    const box = $('#toasts');
    const t = document.createElement('div');
    t.className = 'note tn tn-neg';
    t.innerHTML = `${icon('warning')}${esc(e.where)}: ${esc(e.message)}`;
    box.append(t);
    console.error('sim error', e);
  });

  app.addEventListener('click', (e) => {
    if (e.target.closest('#panel [data-close]')) { userClose(); return; }
    const md = e.target.closest('#tb-badges [data-al-sev]');   // a medallion opens Current Situation (V3) at its severity (screens/situation.js)
    if (md) { bus.emit('situation', { sev: md.dataset.alSev }); return; }
    if (e.target.closest('#panel [data-back]')) { goBack(); return; }
    if (e.target.closest('#dock [data-bar]')) {   // the dock's Construction button toggles the bar
      import('./screens/planner.js').then((pm) => { barMod = pm;
        if (pm.barIsOpen()) { pm.closeBar(); if (current?.def.id === 'planner') closePanel(); } else open('planner', {}); });
      return;
    }
    const fold = e.target.closest('#outliner [data-fold]');
    if (fold) {
      const sec = fold.closest('.ol-sec'), f = foldedNow(), k = fold.dataset.fold;
      if (f.has(k)) f.delete(k); else f.add(k);
      try { localStorage.setItem(FOLD_KEY, JSON.stringify([...f])); } catch { /* private mode: fold for this visit only */ }
      sec?.classList.toggle('folded', f.has(k)); fold.setAttribute('aria-expanded', String(!f.has(k)));
      return;
    }
    if (e.target.closest('#dock [data-mapmodes]')) { bus.emit('mapmodes', {}); return; }
    const o = e.target.closest('[data-open]');
    if (o) { open(o.dataset.open, o.dataset.args ? JSON.parse(o.dataset.args) : {}); return; }
    const sp = e.target.closest('#speed [data-speed]');
    if (sp) { setSpeed(sp.dataset.speed === 'max' ? 'max' : Number(sp.dataset.speed)); return; }
    if (e.target.closest('#speed [data-play]')) { setSpeed(speed === 0 ? lastSpeed : speed); return; }
    const st = e.target.closest('#topbar [data-step]');   // only the clock's step (laws.js buttons carry data-step too)
    if (st) { setSpeed(0); if (e.shiftKey) sim.step(1); else sim.stepDay(); }
  });
  const syncSize = (row) => {   // show the size in force on the settings row
    const v = row?.querySelector('b'); if (v) v.textContent = pct(uiSize());
    const r = row?.querySelector('#uisz-r'); if (r) r.value = String(Math.round(uiSize() * 100));
    const c = document.querySelector('.dlg .set-cap'); if (c) c.textContent = capText();
  };
  document.addEventListener('click', (e) => {   // interface size buttons in the settings dialog (kit/scale.js)
    const b = e.target.closest('[data-uisize]'); if (!b) return;
    const d = b.dataset.uisize;
    setUiSize(d === 'reset' ? 1 : uiSize() + Number(d) * SIZE_STEP);
    syncSize(b.closest('.uisz'));
  });
  document.addEventListener('input', (e) => {   // slider drag: preview the number only
    if (e.target.id !== 'uisz-r') return;
    const v = e.target.closest('.uisz')?.querySelector('b'); if (v) v.textContent = `${e.target.value}%`;
  });
  document.addEventListener('change', (e) => {   // slider release: apply
    if (e.target.id !== 'uisz-r') return;
    setUiSize(Number(e.target.value) / 100); syncSize(e.target.closest('.uisz'));
  });
  $('#settings').addEventListener('click', openSettings);
  $('#help').addEventListener('click', () => openDialog({ title: 'Keys and help', icon: 'help', body: HELP(), actions: [{ label: 'Close', icon: 'check' }] }));
  attachTips(document.body, ctx);
  applyBanners(document.documentElement);   // --bn-* / --bg-* paintings for panel backgrounds (theme.css)
  setSpeed(0);   // light the dial at its last speed and show the pause plate

  // Space is pause/run on every screen, dialog and focused control. It is caught on window in the capture phase, before any
  // screen's own Space handler or a focused button's native click; only typing in a text field keeps Space as a character.
  const typing = (t) => t?.isContentEditable || t?.tagName === 'TEXTAREA'
    || (t?.tagName === 'INPUT' && !/^(button|submit|reset|checkbox|radio|range|color|file|image)$/i.test(t.type));
  const isSpace = (e) => (e.key === ' ' || e.code === 'Space') && !e.ctrlKey && !e.metaKey && !e.altKey && !typing(e.target);
  window.addEventListener('keydown', (e) => {
    if (!isSpace(e)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (!e.repeat) setSpeed(speed === 0 ? lastSpeed : 0);
  }, true);
  window.addEventListener('keyup', (e) => { if (isSpace(e)) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);   // a focused button clicks on Space's keyup

  window.addEventListener('keydown', (e) => {   // Ctrl/Cmd + = - 0: interface size; browser zoom would be undone by the automatic scale (kit/scale.js)
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const d = e.key === '=' || e.key === '+' ? 1 : e.key === '-' || e.key === '_' ? -1 : e.key === '0' ? 0 : null;
    if (d === null) return;
    e.preventDefault();
    setUiSize(d === 0 ? 1 : uiSize() + d * SIZE_STEP); syncSize(document.querySelector('.uisz'));
  }, true);

  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const k = e.key;
    if (k === 'Enter' && e.target?.matches?.('[data-sort]')) { e.preventDefault(); e.target.click(); return; }   // a sortable column header sorts
    if (k === 'Escape') {
      if (!closeTop()) { const d = $('#drawer'); if (!d.hidden) d.hidden = true; else if (current) userClose(); }
    } else if (k === '?' || k === 'h' || k === 'H') {
      openDialog({ title: 'Keys and help', icon: 'help', body: HELP(), actions: [{ label: 'Close', icon: 'check' }] });
    } else if (k === 'v' || k === 'V') {
      bus.emit('overlay', { cycle: e.shiftKey ? 'group' : 'next' });
    } else if (k === '+' || k === '=' || k === '-' || k === '−') {
      bus.emit('zoom', { dir: k === '+' || k === '=' ? 1 : -1 });
    } else if (k === '[' || k === ']') {
      const own = ownStates(store, ctx.me);
      if (!own.length) return;
      const i = own.indexOf(selState);
      const next = own[(i < 0 ? 0 : i + (k === ']' ? 1 : -1) + own.length) % own.length];
      selState = next;
      bus.emit('select', { type: 'state', id: store.id('states', next) });
      open('state', { state: store.id('states', next) });
    }
  });

  store.ready(sim.ready);
  claimPlayer(ctx, sim, store);   // no setup screen was used: this nation is the player's, not the AI's (ui/session.js)
  await mountSlots();
  { const mapDef = screenById('map'); worldMod = await mapDef.load(); worldMod.mount($('#world'), { ...ctx, args: {} }); }
  // a plain URL opens the title screen (Continue, New game with the nation choice, tutorial), as a game's main menu;
  // ?screen, ?nation or ?selfcheck open straight into the game as before
  const first = params.get('screen') || (params.has('nation') || params.has('selfcheck') ? 'map' : 'title');
  if (first === 'map') closePanel(); else await open(first);
  draw();
  window.__lon = { sim, store, bus, ctx, open, closePanel, SCREENS, goBack };

  if (params.get('selfcheck') === '1') {
    const weeks = Math.max(0, Number(params.get('weeks')) || 0);
    const { runSelfcheck } = await import('./selfcheck.js');
    if (weeks) await new Promise((res) => { let n = 0; const off = sim.on('snapshot', () => { if (++n >= weeks) { off(); res(); } }); sim.step(weeks); });
    await runSelfcheck(ctx, { open, store });
  }
}

boot();
