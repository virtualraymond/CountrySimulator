// Map screen (P9 U3; s.8 T2, s.9; UI s.3). One overlay at a time from the worker (`detail overlay`), drawn on the
// state cells of ui/map/geometry.js, with a legend that names every colour and symbol and a compare line (legend.js).
// V / Shift+V cycle overlays (bus 'overlay' {cycle}, from app.js), + / − zoom (bus 'zoom' {dir}).
// Click a state: State view (on the Markets tab for the good under the Prices overlay). Right-click: a short menu
// (build: not yet; guarantee supply: at once; Why? on its unrest). Screens read only snapshots, detail replies
// and static labels (R1); every phase field is read with ?. (R8).
// Painted paper map (V3's political map mode made artistic, flat, seen straight down): opens close on the player's
// nation; ink names on the paper (nation names far out, state names close in); a few resource pins per state; a soft
// light glow traces the hovered state and a chip names it; the selected state is filled teal; market modes grey the
// paper and show roads, rivers and the market's name at the capital; no legend on the political map.

import { esc, attrs } from '../kit/html.js';
import { icon, iconTier } from '../kit/icons.js';
import { uiScale } from '../kit/scale.js';
import { lockChip } from '../kit/chips.js';
import { foreignStateItems } from '../screens/country.js';
import { runningMap } from '../session.js';
import { money, pct, ARROW, MINUS, DASH, ok, num } from '../kit/fmt.js';
import { layout, legLine, edgePoint } from './geometry.js';
import { OVERLAY_MENU, GROUPS, cycle, lockedSet, cellStyle, overlayById } from './overlays.js';
import { legendEntries, buildListHtml } from './legend.js';
import { lensCardHtml, keyHtml, valueText, signedPct } from './lens.js';
import { installActs } from '../kit/acts.js';
import { buildModel, nationField, borderField } from './painted.js';
import { createAtlas } from './earth.js';
import { createGlobe } from './gl3d.js';
import { linesCanvas, labelsCanvas, mountainsCanvas } from './layers.js';
import { computeTerrain } from './terrain.js';
import { turmoilStep, turmoilTitle } from '../kit/turmoil.js';
import { methodRow } from '../../core/pm.js';
import { goodName } from '../kit/pricetip.js';

export const id = 'map';

const FREIGHT = [['haulage', 'Haulage', 'wagon'], ['railfreight', 'Rail freight', 'rail'], ['shipping', 'Shipping', 'ship']];
const ZOOMS = [1, 1.5, 2, 3];
const LABEL_ZOOM = 1.5;          // "at close zoom" (s.9.2): price and % labels from this zoom
const MAX_ARROWS = 30;

const CSS = `
.mp { display: flex; flex-direction: column; gap: 8px; min-height: 0; }
.mp-bar { display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: center; }
.mp-grp { display: inline-flex; gap: 3px; align-items: center; flex-wrap: wrap; }
.mp-grp > .gname { color: var(--dim); font-size: 11px; text-transform: uppercase; letter-spacing: .05em; display: inline-flex; gap: 3px; align-items: center; }
.mp-bar button { padding: 3px 7px; font-size: 12.5px; }
.mp-sub { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
.mp-sub .goods { display: flex; gap: 3px; overflow-x: auto; max-width: 100%; padding-bottom: 2px; }
.mp-head { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; font-size: 13px; }
.mp-body { display: grid; grid-template-columns: minmax(0, 1fr) 250px; gap: 10px; }
.mp-view { position: relative; overflow: auto; border: 1px solid var(--line); border-radius: 8px; background: #101a20; max-height: 70vh; }
.mp-zoom { position: relative; }
#world .mp-view.atlas { inset: var(--topbar-h) var(--outliner-w) 70px var(--nav-w); display: flex; }
.atlas .mp-zoom { flex: none; margin: auto; }
.atlas .mp-zoom path.cell { stroke-width: .55; }
.atlas .mp-zoom path.cell.me { stroke: #ffe691; stroke-width: 1.4; }
.atlas .mp-lb { font-weight: 600; letter-spacing: .03em; }
.mp-zoom svg { display: block; width: 100%; height: auto; }
.mp-zoom path.cell { stroke: #0b1216; stroke-width: 1.5; cursor: pointer; }
.mp-zoom path.cell:hover { stroke: var(--gold); stroke-width: 2.5; }
.mp-zoom path.cell.me { stroke: var(--fame); stroke-width: 2.5; }
.mp-labels { position: absolute; inset: 0; pointer-events: none; }
.mp-lb { position: absolute; transform: translate(-50%, -50%); display: flex; flex-direction: column; align-items: center; gap: 1px; font-size: 11px; line-height: 1.15;
  text-shadow: 0 0 3px #000, 0 0 2px #000; white-space: nowrap; color: #fff; }
.mp-lb .ics { display: flex; gap: 2px; align-items: center; }
.mp-lb .v { font-variant-numeric: tabular-nums; }
.mp-ar { position: absolute; transform: translate(-50%, -50%); pointer-events: none; }
.mp-legend { min-width: 0; }
.lg { border: 1px solid var(--line); border-radius: 8px; padding: 8px; background: var(--card); font-size: 12.5px; display: flex; flex-direction: column; gap: 4px; overflow-y: auto; max-height: 70vh; }
.lg-cmp { display: flex; gap: 6px; align-items: center; font-weight: 600; }
.lg-r { display: flex; gap: 6px; align-items: center; }
.lg-bn { flex-wrap: wrap; gap: 1px 6px; border-top: 1px solid var(--line); padding-top: 3px; }
.lg-bn > span:nth-child(3) { color: var(--gold); }
.lg-bb { display: flex; gap: 4px; width: 100%; }
.lg-build { display: inline-flex; gap: 4px; align-items: center; font: inherit; font-size: 12px; padding: 2px 8px; border: 1px solid var(--gold); border-radius: 5px; background: color-mix(in srgb, var(--gold) 18%, transparent); color: inherit; cursor: pointer; }
.lg-build:hover { background: color-mix(in srgb, var(--gold) 35%, transparent); }
.lg:has(.lg-bn) { min-width: 300px; }
.lg-build.built { outline: 2px solid var(--pos); }
.lg-g { width: 14px; text-align: center; }
.lg-sw { width: 16px; height: 12px; border-radius: 3px; border: 1px solid #0006; flex: none; }
.lg-hatch { background: repeating-linear-gradient(45deg, #fff9 0 2px, transparent 2px 5px), var(--px-dear); }
.lg-dots { background: radial-gradient(#fffa 1px, transparent 1.5px) 0 0 / 5px 5px, var(--px-cheap); }
.lg-line { background: linear-gradient(transparent 40%, var(--gold) 40% 60%, transparent 60%); border: none; }
.lg-note { color: var(--dim); display: flex; gap: 5px; }
.lg-top { display: flex; gap: 4px; flex-wrap: wrap; }
.mp-view.g3 { overflow: hidden; touch-action: none; cursor: grab; min-height: 60vh; background: #a8b5b0; }
.mp-view.g3.drag { cursor: grabbing; }
.mp-view.g3 .mp-zoom { display: none; }
.mp-cv { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.mp-ov3 { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; overflow: visible; }
.mp-view.g3 .mp-labels { overflow: hidden; }
.mp-view.g3 .mp-lb { font-size: 11.5px; padding: 1px 5px; border-radius: 3px; background: #0b151cb0; border: 1px solid #f6e3a640; }
.mp-tipa { position: absolute; width: 1px; height: 1px; pointer-events: none; }
.mp-menu { position: fixed; z-index: 40; background: var(--pan); border: 1px solid var(--gold); border-radius: 8px; padding: 6px; display: flex; flex-direction: column; gap: 4px; min-width: 230px; }
.mp-menu button { justify-content: flex-start; }
/* world map, V3 look: no legend for maps that need no scale; a small one for data maps */
#world .mp-legend:empty { display: none; }
/* map-mode card (lens.js): what the mode answers, its choices, the key with state counts, your states ranked with an action each, the next steps */
.lc { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px 12px; overflow-y: auto; font-size: 13px; color: #e4ddc8;
  background: var(--noise), linear-gradient(180deg, #24343f, #19242c); border: 2px solid transparent; border-image: var(--gold-edge) 1; box-shadow: 0 6px 18px #000c; }
.lc-h { display: flex; gap: 8px; align-items: flex-start; }
.lc-t { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.lc-t b { font: 600 16px/1.2 var(--title, var(--serif)); color: #f3e6a8; }
.lc-t span { color: #b9b2a2; font-size: 12.5px; line-height: 1.3; }
.lc-x { display: inline-flex; gap: 4px; align-items: center; padding: 3px 7px; font-size: 12px; flex: none; }
.lc-c { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.lc-c button.on { outline: 2px solid var(--gold); outline-offset: -2px; color: #f6e3a6; }
.lc-pick { display: inline-flex; gap: 6px; align-items: center; flex: 1 1 100%; }
.lc-pick select { flex: 1; min-width: 0; font: 14px var(--serif); padding: 4px 6px; color: #e4ddc8; background: #13202a; border: 1px solid var(--gold-lo); }
.lc .lg-top { display: flex; gap: 4px; align-items: center; flex-wrap: wrap; } .lc .lg-top small { color: var(--dim); }
.lc-s { font-size: 12.5px; color: #cfc7b3; line-height: 1.45; padding: 6px 8px; background: #0b151c80; border-left: 3px solid var(--gold-lo); }
.lc-key { display: flex; flex-direction: column; gap: 5px; }
.lc-cmp, .lc-lh { font-size: 11.5px; text-transform: uppercase; letter-spacing: .04em; color: #a29c90; }
.lc-lh small { text-transform: none; letter-spacing: 0; }
.lc-ramp { display: flex; gap: 2px; }
.lc-step { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.lc-step i { display: grid; place-items: center; height: 20px; font: 700 12px/1 'Segoe UI', sans-serif; font-style: normal; color: #fff; border: 1px solid #0007; text-shadow: 0 0 2px #000, 0 0 3px #000; }
.lc-step span { font-size: 11px; line-height: 1.2; color: #cfc7b3; text-align: center; }
.lc-step small { display: block; font-size: 10px; color: #a29c90; }
.lc-unit { font-size: 11px; color: #a29c90; font-style: italic; }
.lc-step.zero { opacity: .55; }
.lc-cats { display: grid; grid-template-columns: 1fr 1fr; gap: 3px 10px; }
.lc-k { display: flex; gap: 5px; align-items: center; font-size: 12px; min-width: 0; }
.lc-k .w { flex: 1; min-width: 0; line-height: 1.25; }
.lc-k .n { color: #f3e6a8; font-variant-numeric: tabular-nums; }
.lc-list { display: flex; flex-direction: column; gap: 2px; }
.lc-r { display: flex; gap: 8px; align-items: center; padding: 4px 6px; cursor: pointer; border: 1px solid transparent; background: #0b151c60; }
.lc-r:hover, .lc-r:focus-visible { border-color: var(--gold-lo); background: #2b4256; outline: none; }
/* name and value share a line; a value too long for it drops below the name and wraps, so neither the name nor the row's button is pushed out */
.lc-rb { flex: 1; min-width: 0; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 0 8px; }
.lc-r .nm { min-width: 0; max-width: 100%; white-space: normal; overflow-wrap: anywhere; font: 14px var(--serif); }
.lc-r .v { min-width: 0; font-variant-numeric: tabular-nums; color: #f3e6a8; line-height: 1.3; }
.lc-ra { display: inline-flex; gap: 3px; align-items: center; padding: 2px 7px; font-size: 12px; flex: none; }
.lc-ra .ic, .lc-act .ic { flex: none; }
.lc-more, .lc-note { color: var(--dim); font-size: 12px; display: flex; gap: 5px; align-items: center; }
.lc-f { display: flex; flex-wrap: wrap; gap: 6px; padding-top: 8px; border-top: 1px solid #f6e3a630; }
.lc-act { display: inline-flex; gap: 5px; align-items: center; padding: 5px 10px; font: 13.5px var(--serif); color: #f6e3a6; background: linear-gradient(180deg, #4a6a3c, #2c4424); border: 1px solid var(--gold-lo); }
.lc-act:hover { filter: brightness(1.15); }
.lc .lg-bn { padding: 4px 0; }
/* hover chip (V3: "[flag] Vologda (Incorporated State) in Russia"): dark, gold frame, colour-coded sans-serif */
.mp-chip { position: absolute; left: 0; top: 0; z-index: 7; pointer-events: none; display: none; align-items: center; gap: 6px; white-space: nowrap;
  padding: 4px 10px 4px 6px; font: 600 14px/1.25 'Segoe UI', 'Helvetica Neue', Arial, sans-serif; color: #b9b2a2;
  background: linear-gradient(180deg, #2b2620f2, #1a1612f2); border: 1px solid #b08a3e; box-shadow: 0 0 0 1px #000, 0 4px 12px #000a; }
.mp-chip.on { display: inline-flex; }
.mp-chip .cn { color: #f3e6a8; font-weight: 700; }
.mp-chip .ck { color: #e58f3a; font-weight: 500; }
.mp-chip .ci { color: #a29c90; font-weight: 400; }
.mp-chip .fl { width: 20px; height: 14px; border: 1px solid #000a; box-shadow: inset 0 0 0 1px #fff3; flex: none; display: inline-block; }
.mp-chip .fl img { width: 100%; height: 100%; display: block; object-fit: cover; }
/* map pins: round painted discs with a goods picture (V3 resource pins) */
.mp-pin { position: absolute; left: 0; top: 0; pointer-events: none; display: flex; gap: 2px; will-change: transform; }
.mp-pin i { box-sizing: border-box; width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center; overflow: hidden;
  background: radial-gradient(circle at 50% 35%, #3f6f68, #173431 75%); border: 2px solid #c9b57d; box-shadow: 0 0 0 1px #0009, 0 2px 4px #000a; }
.mp-pin i img, .mp-pin i .ic { width: 22px !important; height: 22px !important; max-width: none; }
/* market mode: the market's name at its capital (V3 ref 2) */
.mp-tm { display: inline-flex; gap: 2px; align-items: center; padding: 1px 5px 1px 2px; border: 1px solid #e0a040; border-radius: 9px; background: #3a2410e6; color: #ffd28a; font: 600 11px var(--title, serif); box-shadow: 0 1px 4px #000c; white-space: nowrap; }
.mp-tm.hi { border-color: var(--neg, #c0533f); background: #4a1510ee; color: #ffb4a4; }
.mp-mkt { position: absolute; left: 0; top: 0; pointer-events: none; display: flex; flex-direction: column; align-items: center; gap: 2px; }
.mp-mkt .crest { width: 30px; height: 30px; display: grid; place-items: center; border: 2px solid #c9a24e; background: linear-gradient(180deg, #e6c463, #9c7422); box-shadow: 0 2px 6px #000c; }
.mp-mkt .crest .fl { width: 20px; height: 14px; display: block; border: 1px solid #0008; }
.mp-mkt .crest .fl img { width: 100%; height: 100%; display: block; object-fit: cover; }
.mp-mkt b { font: 400 15px/1.2 var(--title, 'Palatino Linotype', serif); color: #e9e3d0; padding: 3px 12px; background: #1d2a33ee; border: 1px solid #5d6f78; box-shadow: 0 2px 6px #000c; white-space: nowrap; }
`;

function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('css-u3-map')) return;
  const st = document.createElement('style');
  st.id = 'css-u3-map'; st.textContent = CSS;
  document.head.append(st);
}

/** argsFor(view) -> the overlay request args (s.9). Pure. */
export function argsFor(v) {
  if (v.overlay === 'prices') return { good: v.good, ref: v.ref };
  if (v.overlay === 'freight') return { service: v.service };
  if (v.overlay === 'industry') return { idleOnly: v.idleOnly };
  if (v.overlay === 'room') return { type: v.type };
  if (v.overlay === 'wages') return { prof: v.prof ?? 'hands' };
  if (v.overlay === 'jobless' || v.overlay === 'living') return v.prof ? { prof: v.prof } : {};
  return {};
}

/**
 * pricesHeader(reply, { goodName }) -> "<Good>: continent median £m · spread between most expensive and cheapest state k×
 * (▲/▼ from k0× in <year>)" plus the foreign-states note (s.9.2). Pure: tests.
 */
export function pricesHeader(reply, { goodName = null } = {}) {
  const h = reply?.header ?? {};
  const name = goodName ?? h.good ?? reply?.good ?? '';
  const refWord = reply?.ref === 'capital' ? 'your capital' : 'continent median';
  const bits = [`${icon(`g-${reply?.good}`, { label: name })}<b>${esc(name)}</b>:`];
  bits.push(`${esc(refWord)} <span class="num">${icon('coin')}${esc(money(reply?.ref === 'capital' ? reply?.reference : h.median))}</span>`);
  if (ok(h.spread)) {
    let trend = '';
    if (ok(h.spread0) && h.year0 != null) {
      const up = h.spread > h.spread0;
      trend = ` (<span class="dl tn tn-neutral"><b class="ar">${up ? ARROW.up : ARROW.down}</b></span> from ${esc(num(h.spread0, 1))}× in ${esc(h.year0)})`;
    }
    bits.push(`· spread between most expensive and cheapest state <b class="num">${esc(num(h.spread, 1))}×</b>${trend}`);
  } else bits.push(`· spread ${DASH}`);
  if (h.converted) bits.push(`<small>${icon('coin')}foreign states ${esc(h.converted)}</small>`);
  if (reply?.note) bits.push(`<small>${icon('info')}${esc(reply.note)}</small>`);
  return bits.join(' ');
}

/** legWhat(reply, l) -> hover text of a leg line (Freight, Railways, Freight bottlenecks). */
function legWhat(reply, l) {
  if (reply.id === 'railways') return `rail level ${l.rail}, ${num(l.used)} carried by rail`;
  if (reply.id === 'bottlenecks') return `${(l.modes ?? []).join(', ')} full: ${num(l.used)} a week sent by road instead; build ${l.modes?.includes('rail') ? 'more railway levels' : 'a railway'}`;
  return `${num(l.used)} carried${l.modes?.length ? ` (${l.modes.join(', ')})` : ''}`;
}

/** stateLabel(st, reply, { zoom, name }) -> HTML of the small label inside a state cell. Pure. */
export function stateLabel(st, reply, { zoom = 1, name = '' } = {}) {
  const sty = cellStyle(st);
  const ics = sty.icons.map((i) => icon(i, { size: 13 })).join('');
  const goods = reply?.id === 'shortages' && st?.goods?.length
    ? st.goods.slice(0, 3).map((g) => `${icon(`g-${g.good}`, { size: 13, label: g.good })}<span class="v">${esc(pct(g.fill))}</span>${g.vital ? icon('warning', { size: 11 }) : ''}${g.hardHat ? icon('hard-hat', { size: 11 }) : ''}`).join(' ')
    : '';
  let t = '';
  if (reply?.id === 'prices') {
    // far out the change against the reference alone (arrow and %), close in the price as well; never a band word
    if (!st || st.band === 'none') t = `${DASH} no market`;
    else t = zoom >= LABEL_ZOOM ? valueText(reply, st) : signedPct(ok(st.pct) ? st.pct : 0);
  } else if (reply?.id === 'bottlenecks') {
    if (ok(st?.v) && st.v > 0) return `<span class="nm">${esc(name)}</span><span class="v">${icon('crane', { size: 11 })}<b>${esc(st.label ?? '')}</b> <small>${esc(num(st.v, 0))} goods turned away a week</small></span>`;
  } else if (!NO_VALUE.includes(reply?.id) && reply?.id !== 'shortages') t = valueText(reply, st);
  const val = t ? `<span class="v">${esc(t)}</span>` : '';
  return `<span class="nm">${esc(name)}</span>${ics || goods ? `<span class="ics">${ics}${goods}</span>` : ''}${val}`;
}
/** Lenses whose colours or pins already say it all on the map (their values are in the card's list). */
const NO_VALUE = ['political', 'terrain', 'resources', 'flows', 'railways', 'freight'];

// ------------------------------------------------------------------ screen state

let el = null, C = null, offs = [], lay = null, reply = null, pending = false, dirty = true, lastWeek = null, menuEl = null;
let atlasView = null;
let mode = 'flat', g3 = null, mountGen = 0;
let homeMe = null;
/** meN(): the player's nation, live. Screens get a spread copy of ctx at mount, so C.me froze at the first nation and the
 * world map (mounted once) kept it after a new game: own-state tint, "X Market" label, "Your State" and the right-click
 * Build / Guarantee lock all used the old nation (night 3). store.me follows every new game. */
const meN = () => C?.store?.me ?? C?.me;   // night 3: the nation the camera last framed; a new game or tutorial reframes on the new nation
const view = { overlay: 'political', good: null, ref: 'median', service: 'haulage', idleOnly: false, type: null, zoom: 0 };
const unlocked = new Set();

const names = () => C?.tables?.states?.rows?.map((r) => r.name ?? r.id) ?? C?.store?.static?.ids?.states ?? [];
function goodRows() {
  const ids = C?.store?.static?.ids?.goods ?? [];
  const rows = C?.tables?.goods?.rows ?? [];
  const svc = new Set(C?.store?.static?.ids?.services ?? []);
  return ids.filter((g) => !svc.has(g)).map((g) => {
    const r = rows.find((x) => x.id === g) ?? { id: g };
    return { id: g, name: r.name ?? g, cat: r.category ?? r.kind ?? 'goods' };
  });
}
function goodCat(gid) {
  const r = (C?.tables?.goods?.rows ?? []).find((x) => x.id === gid);
  return r?.category ?? r?.kind ?? 'raw';
}

// map-mode picker (V3 lens list): the dock's Map button (ui/app.js, bus 'mapmodes') opens every mode in one alphabetical
// list (name left, icon right, the active one framed in gold) above a strip naming the active mode, drawn in #dk-modes
let openGroup = false;
function toolbarHtml() {
  if (!openGroup) return '';
  const locked = lockedSet(unlocked);
  const act = overlayById(view.overlay);
  const modes = [...OVERLAY_MENU].sort((x, y) => x.name.localeCompare(y.name));
  return `<div class="mp-gmenu" role="menu">${modes.map((o) => (locked.has(o.id)
    ? `<button type="button" disabled title="${esc(`${o.name}: not yet (needs ${o.phase})`)}"><span>${esc(o.name)}</span>${icon('lock', { label: 'locked' })}</button>`
    : `<button type="button" data-ov="${esc(o.id)}" role="menuitem" class="${view.overlay === o.id ? 'on' : ''}"><span>${esc(o.name)}</span>${icon(o.icon)}</button>`)).join('')}</div>`
    + `<button type="button" data-grp="1" class="mp-cur">${icon('down-arrow', { label: 'close' })}${esc(act?.name ?? 'Map modes')}</button>`;
}
const pickerEl = () => document.getElementById('dk-modes');
function setPicker(open) {
  openGroup = open;
  const p = pickerEl();
  if (p) { p.innerHTML = toolbarHtml(); p.classList.toggle('open', openGroup); }
  document.querySelector('#dock [data-mapmodes]')?.classList.toggle('on', openGroup);
  el?.querySelector('.mp')?.classList.toggle('picking', openGroup);
}

/** controlsHtml(): the lens's own choices, inside its card (a good, a freight service, a profession, idle only). */
function controlsHtml() {
  if (view.overlay === 'prices') {
    const rows = goodRows();
    const cats = [...new Set(rows.map((r) => r.cat))];
    const pick = `<label class="lc-pick">${icon(`g-${view.good}`, { size: 18 })}<select data-lc-good aria-label="good">${cats.map((c) => `<optgroup label="${esc(c[0].toUpperCase() + c.slice(1))}">${rows.filter((r) => r.cat === c)
      .map((r) => `<option value="${esc(r.id)}"${view.good === r.id ? ' selected' : ''}>${esc(r.name)}</option>`).join('')}</optgroup>`).join('')}</select></label>`;
    return pick + legendTop();
  }
  if (view.overlay === 'freight') {
    return FREIGHT.map(([k, n, i]) => `<button type="button" data-svc="${k}" class="${view.service === k ? 'on' : ''}">${icon(i)}${esc(n)}</button>`).join('');
  }
  if (view.overlay === 'wages' || view.overlay === 'jobless' || view.overlay === 'living') {
    // priority 6: one profession, or (jobless, living) everyone
    const P = C?.tables?.professions?.rows ?? [];
    const all = view.overlay === 'wages' ? '' : `<option value=""${!view.prof ? ' selected' : ''}>Everyone</option>`;
    const cur = view.overlay === 'wages' ? (view.prof ?? 'hands') : view.prof;
    return `<label class="lc-pick">${icon('worker', { size: 18 })}<select data-lc-prof aria-label="profession">${all}${P.filter((r) => view.overlay !== 'wages' || !['proprietors', 'gentry', 'cottagers'].includes(r.id))
      .map((r) => `<option value="${esc(r.id)}"${cur === r.id ? ' selected' : ''}>${esc(r.name)}</option>`).join('')}</select></label>`;
  }
  if (view.overlay === 'industry') {
    return `<button type="button" data-idle="1" class="${view.idleOnly ? 'on' : ''}">${icon('warning')}${view.idleOnly ? 'Showing idle only' : 'Show idle only'}</button>`;
  }
  return '';
}

function legendTop() {
  if (view.overlay !== 'prices') return '';
  return `<div class="lg-top" role="group" aria-label="compare against"><small>against</small>${[['median', 'Continent median', 'scales'], ['capital', 'Your capital', 'flag']]
    .map(([k, n, i]) => `<button type="button" data-ref="${k}" class="${view.ref === k ? 'on' : ''}">${icon(i)}${esc(n)}</button>`).join('')}</div>`;
}

function drawChrome() {
  if (!el) return;
  setPicker(openGroup);
  el.querySelector('.mp-sub').innerHTML = '';
}

const zoomFactor = () => (g3 ? 1 + g3.globe.cam.zoom * 3 : ZOOMS[view.zoom] ?? 1);

function drawMap() {
  if (!el) return;
  if (atlasView) {
    atlasView.update(view.overlay, reply, stateLabel);
    drawHead();
    return;
  }
  if (g3) { draw3d(); drawHead(); return; }
  if (mode === 'loading') { drawHead(); return; }
  if (!lay) return;
  const st = C.store.static ?? {};
  const colours = st.nationColour ?? [];
  const atlas = !!st.geometry?.[0]?.rings;
  const political = atlas && view.overlay === 'political';
  const nm = names();
  const owner = (s) => C.tables.nations.rows[st.stateNation[s]]?.name;
  const states = reply && !reply.locked ? reply.states ?? [] : [];
  const W = lay.width, H = lay.height;
  const at = (x, total) => `${((x / total) * 100).toFixed(2)}%`;
  const defs = '<defs><pattern id="mp-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="2.2" height="6" fill="#ffffffa0"/></pattern>'
    + '<pattern id="mp-dots" width="6" height="6" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r="1.2" fill="#ffffffb0"/></pattern>'
    + '<marker id="mp-head" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="var(--gold)"/></marker></defs>';
  const cells = lay.cells.map((c) => {
    const s = c.s, data = states[s];
    const sty = cellStyle(data ?? { band: 'none' }, { nationColour: colours });
    const sid = st.ids?.states?.[s] ?? String(s);
    const title = `${atlas ? owner(s) + ' · ' : ''}${nm[s] ?? sid}${data?.note ? `: ${data.note}` : ''}`;
    const mine = st.stateNation?.[s] === meN();
    return `<path class="cell${mine ? ' me' : ''}" d="${c.path}" fill="${esc(reply ? sty.fill : '#33434d')}"${attrs({ 'data-s': s, 'data-explain': data?.explain ?? null })}><title>${esc(title)}</title></path>`
      + (sty.pattern ? `<path d="${c.path}" fill="url(#mp-${sty.pattern})" pointer-events="none"/>` : '');
  }).join('');
  let lines = '';
  const extra = [];
  if (reply?.legs && (reply.id === 'freight' || reply.id === 'railways' || reply.id === 'bottlenecks')) {
    const top = Math.max(1e-9, ...reply.legs.map((l) => (reply.id === 'railways' ? l.rail : l.used) || 0));
    for (const l of reply.legs) {
      const seg = legLine(lay, l.from, l.to);
      if (!seg) continue;
      const v = reply.id === 'railways' ? l.rail : l.used;
      const w = 1 + 6 * (v > 0 ? v / top : 0);
      const dash = reply.id === 'freight' && !l.modes?.includes('rail') ? ' stroke-dasharray="6 4"' : '';
      const what = legWhat(reply, l);
      lines += `<line x1="${seg.x1.toFixed(1)}" y1="${seg.y1.toFixed(1)}" x2="${seg.x2.toFixed(1)}" y2="${seg.y2.toFixed(1)}" stroke="${l.closed ? 'var(--neg)' : reply.id === 'bottlenecks' ? 'var(--warn)' : 'var(--gold)'}" stroke-width="${w.toFixed(1)}" stroke-linecap="round" opacity=".85"${dash}><title>${esc(`${nm[l.from] ?? ''} – ${nm[l.to] ?? ''}: ${what}${l.closed ? ' · closed' : ''}`)}</title></line>`;
      if (l.closed) extra.push(`<span class="mp-ar" style="left:${at((seg.x1 + seg.x2) / 2, W)};top:${at((seg.y1 + seg.y2) / 2, H)}">${icon('barred-gate', { size: 13, label: 'closed' })}</span>`);
    }
  }
  if (reply?.id === 'flows' && reply.arrows?.length) {
    const list = reply.arrows.slice(0, MAX_ARROWS);
    const top = Math.max(1e-9, ...list.map((a) => a.value || 0));
    for (const a of list) {
      const from = lay.cells[a.src];
      if (!from) continue;
      const toCell = a.dst >= 0 ? lay.cells[a.dst] : null;
      const to = toCell ? { x: toCell.cx, y: toCell.cy } : edgePoint(lay, a.src, -1 - a.dst);
      const w = 1.2 + 7 * (a.value > 0 ? a.value / top : 0);
      // a slight bend so the two directions of a pair do not lie on each other
      const mx = (from.cx + to.x) / 2 + (to.y - from.cy) * 0.12, my = (from.cy + to.y) / 2 - (to.x - from.cx) * 0.12;
      lines += `<path d="M${from.cx.toFixed(1)} ${from.cy.toFixed(1)}Q${mx.toFixed(1)} ${my.toFixed(1)} ${to.x.toFixed(1)} ${to.y.toFixed(1)}" fill="none" stroke="var(--gc-${esc(goodCat(a.good))}, var(--gold))" stroke-width="${w.toFixed(1)}" opacity=".8" marker-end="url(#mp-head)"><title>${esc(`${a.good}: ${num(a.flow)} a week, worth ${money(a.value)} a week${a.sea ? ', by sea' : ''}`)}</title></path>`;
      const hx = from.cx + (to.x - from.cx) * 0.78, hy = from.cy + (to.y - from.cy) * 0.78;
      extra.push(`<span class="mp-ar" style="left:${at(hx, W)};top:${at(hy, H)}">${icon(`g-${a.good}`, { size: 14, label: a.good })}${a.sea ? icon('ship', { size: 12 }) : ''}</span>`);
    }
  }
  // Keep densely packed states selectable. SVG titles still identify every island.
  const visible = [];
  const viewport = el.querySelector('.mp-view');
  viewport.classList.toggle('atlas', atlas);
  const pixels = zoomFactor() * viewport.clientWidth / W;
  const candidates = atlas ? [...lay.cells].sort((a, b) => {
    const priority = (c) => (st.stateNation[c.s] === meN() ? 1e9 : 0) + C.tables.nations.rows[st.stateNation[c.s]].pop;
    return priority(b) - priority(a);
  }) : lay.cells;
  const labels = candidates.filter((c) => {
    if (!st.geometry?.[c.s]?.rings) return true;
    if (political && !C.tables.states.rows[c.s].capital) return false;
    if (visible.some((p) => Math.abs(p.cx-c.cx)*pixels < 110 && Math.abs(p.cy-c.cy)*pixels < 42)) return false;
    visible.push(c);
    return true;
  }).map((c) => `<span class="mp-lb" style="left:${at(c.cx, W)};top:${at(c.cy, H)}">${stateLabel(states[c.s] ?? { band: 'none' }, reply, { zoom: priceLabels() ? 9 : zoomFactor(), name: political ? owner(c.s) : nm[c.s] ?? '' })}</span>`).join('');
  const zoomEl = el.querySelector('.mp-zoom');
  zoomEl.style.width = `${(zoomFactor() * 100).toFixed(0)}%`;
  zoomEl.innerHTML = `<svg fill-rule="evenodd" viewBox="0 0 ${W.toFixed(0)} ${H.toFixed(0)}" role="img" aria-label="map: ${esc(overlayById(view.overlay)?.name ?? '')}">${defs}${cells}${lines}</svg>`
    + `<div class="mp-labels">${labels}${extra.join('')}</div>`;
  drawHead();
}

/** Map modes whose colours need no key (V3: the political map has no legend; names, pins and the hover chip say it all). */
export const NO_LEGEND = Object.freeze(['political']);
function needsLegend() { return (!g3 && !C?.store?.static?.geometry?.[0]?.rings) || !NO_LEGEND.includes(view.overlay) || !!reply?.locked; }

function drawHead() {
  const st = C.store.static ?? {};
  const colours = st.nationColour ?? [];
  const o = overlayById(view.overlay);
  el.querySelector('.mp-head').innerHTML = '';
  const host = el.querySelector('.mp-legend');
  if (!needsLegend()) { host.innerHTML = ''; return; }
  const live = reply && !reply.locked && reply.id === view.overlay ? reply : reply?.locked ? reply : null;
  const entries = live && !live.locked ? legendEntries(live) : [];
  const gLabel = view.good != null ? goodName(C?.tables, view.good) : view.good;
  const nIds = st.ids?.nations ?? [];
  // keep the list's scroll and focus across the weekly redraw
  const keep = host.querySelector('.lc')?.scrollTop ?? 0;
  host.innerHTML = lensCardHtml(live, {
    overlay: view.overlay, name: o?.name, icon: o?.icon, controls: controlsHtml(),
    stateIds: st.ids?.states ?? [], stateNames: names(), stateNation: st.stateNation ?? [], nationIds: nIds, nationNames: nIds.map((_, n) => nationShort(n)),
    me: meN(), tables: C.tables, good: view.good, goodName: gLabel, type: view.type, typeName: live?.typeName ?? null, nationColour: colours,
    summary: live?.id === 'prices' ? pricesHeader(live, { goodName: gLabel }) : '',
    key: entries.length ? keyHtml(live, entries, colours, st.stateNation ?? []) : '', extra: live ? buildListHtml(live) : '',
  });
  const card = host.querySelector('.lc');
  if (card) card.scrollTop = keep;
}

// ------------------------------------------------------------------ 3D map (maps with a geometry.json: Aurelith)

const cache3 = { key: null, model: null, terrain: null };

function terrainAsync() {
  return new Promise((resolve) => {
    let w;
    try { w = new Worker(new URL('./terrain-worker.js', import.meta.url), { type: 'module' }); } catch { resolve(computeTerrain()); return; }
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = () => { w.terminate(); resolve(computeTerrain()); };
    w.postMessage(0);
  });
}

/** The map's geometry.json (named maps only; test maps have none) + the terrain, cached for remounts. */
async function load3d(ctx) {
  const map = runningMap();
  const rows = ctx.tables?.states?.rows ?? [];
  if (map !== 'aurelith' || !rows.length) return null;
  const key = `${map}:${rows.map((r) => r.id).join(',')}`;
  if (cache3.key === key) return cache3;
  const [geo, terrain] = await Promise.all([fetch(new URL(`data/${map}/geometry.json`, location.href)).then((r) => (r.ok ? r.json() : null)), terrainAsync()]);
  const model = geo && buildModel(geo, rows);
  if (!model || terrain.W !== model.W || terrain.H !== model.H) return null;
  model.bdist = borderField(model);
  Object.assign(cache3, { key, model, terrain, lines: new Map(), labels: new Map(), mtn: null });
  return cache3;
}

const colourCache = new Map();
/** CSS colour (var(), color-mix() ...) -> [r, g, b] via a probe element and a 1 px canvas. */
function rgbOf(css) {
  if (colourCache.has(css)) return colourCache.get(css);
  const probe = document.createElement('span');
  probe.style.color = css; probe.style.display = 'none';
  (el ?? document.body).append(probe);
  const got = getComputedStyle(probe).color;
  probe.remove();
  const cv = rgbOf.cv ??= document.createElement('canvas');
  cv.width = cv.height = 1;
  const x = cv.getContext('2d', { willReadFrequently: true });
  x.clearRect(0, 0, 1, 1); x.fillStyle = '#33434d'; x.fillStyle = got; x.fillRect(0, 0, 1, 1);
  const d = x.getImageData(0, 0, 1, 1).data;
  const out = [d[0], d[1], d[2]];
  colourCache.set(css, out);
  return out;
}

function shortNation(name) {
  const s = String(name ?? '');
  const i = s.lastIndexOf(' of ');
  return i >= 0 ? s.slice(i + 4) : s;
}
const nationRow = (n) => { const id = C?.store?.static?.ids?.nations?.[n]; return (C?.tables?.nations?.rows ?? []).find((r) => r.id === id) ?? null; };
const nationShort = (n) => { const id = C?.store?.static?.ids?.nations?.[n]; return id === 'unclaimed' ? 'Unorganised lands' : shortNation(nationRow(n)?.name ?? id ?? ''); };

/** flagHtml(n) -> the nation's painted flag (art id fl-<nation>) when it exists, else a swatch in its colour. */
function flagHtml(n) {
  const id = C?.store?.static?.ids?.nations?.[n];
  const fid = iconTier(`fl-${id}-flat`) === 'art' ? `fl-${id}-flat` : `fl-${id}`;   // flat flag for small chips, else the cloth one
  if (id && iconTier(fid) === 'art') return `<span class="fl">${icon(fid, { size: 20, label: nationShort(n) })}</span>`;
  const col = C?.store?.static?.nationColour?.[n] ?? '#566';
  return `<span class="fl" style="background:${esc(col)}"></span>`;
}

/** Ground layers: borders / rivers (normal or market look) and painted names; canvases cached per nation layout. */
function build3dLayers() {
  const st = C.store.static ?? {};
  const sn = st.stateNation ?? [];
  const nIds = st.ids?.nations ?? [];
  const natRows = C.tables?.nations?.rows ?? [];
  const nationNames = nIds.map((id) => (id === 'unclaimed' ? null : shortNation(natRows.find((r) => r.id === id)?.name ?? id)));
  const font = (getComputedStyle(document.documentElement).getPropertyValue('--title') || '').trim() || "'Palatino Linotype', Georgia, serif";
  const { model, globe } = g3;
  const sig = sn.join(',');
  globe.setNationField(nationField(model, sn.map((n) => (nIds[n] === 'unclaimed' ? -1 : n))));
  const lk = `${sig}|lab`;
  if (!cache3.labels.has(lk)) { cache3.labels.clear(); cache3.labels.set(lk, labelsCanvas(model, { stateNation: sn, stateNames: names(), nationNames, font, S: 4 })); }
  globe.setLabels(cache3.labels.get(lk));
  if (!cache3.mtn) cache3.mtn = mountainsCanvas(model, cache3.terrain.hg, { S: 4 });
  if (g3.mtn !== cache3.mtn) { globe.setMountains(cache3.mtn); g3.mtn = cache3.mtn; }
  g3.nationSig = sig; g3.linesKey = null;
  setLines3d();
}

/** The market map modes use the market look of the ground lines (roads, bright rivers); swap only on a change. */
function setLines3d() {
  const market = overlayById(view.overlay)?.group === 'market' && !!reply && !reply.locked;
  const key = `${g3.nationSig}|${market ? 'm' : 'n'}`;
  if (g3.linesKey === key) return;
  if (!cache3.lines.has(key)) cache3.lines.set(key, linesCanvas(g3.model, { stateNation: C.store.static?.stateNation ?? [], S: 3, market }));
  g3.globe.setLines(cache3.lines.get(key));
  g3.linesKey = key; g3.market = market;
}

/** pinsFor(s) -> up to 3 art ids of a state's main goods (V3 resource pins): what its start buildings make (by value),
 *  then known deposits, then its land slots. Static (start data), computed once per mount. */
const GOOD_ART = { sulphur: 'sulfur' };
const SLOT_GOOD = { arable: 'grain', forest: 'timber', fish: 'fish', cotton: 'fabric', rubber: 'rubber' };
function computePins() {
  const T = C.tables ?? {};
  const rows = T.states?.rows ?? [];
  const sIdx = new Map(rows.map((r, i) => [r.id, i]));
  const gIds = C.store.static?.ids?.goods ?? [];
  const base = C.store.static?.goodsBase ?? [];
  const price = (g) => base[gIds.indexOf(g)] ?? (T.goods?.rows ?? []).find((r) => r.id === g)?.basePrice ?? 1;
  const artOf = (g) => { const id = `g-${GOOD_ART[g] ?? g}`; return iconTier(id) !== 'missing' ? id : null; };
  const score = rows.map(() => new Map());
  for (const b of T.startBuildings?.rows ?? []) {
    const s = sIdx.get(b.state);
    if (s == null) continue;
    for (const o of methodRow(T, b.type, b.method)?.outputs ?? []) {
      const id = artOf(o.good);
      if (id) score[s].set(id, (score[s].get(id) ?? 0) + o.qty * (b.levels ?? 1) * price(o.good));
    }
  }
  return rows.map((r, s) => {
    const sc = score[s];
    const out = [...sc.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
    for (const d of [...(r.deposits ?? [])].filter((x) => x.known > 0).sort((a, b) => b.known * price(b.good) - a.known * price(a.good))) {
      const id = artOf(d.good); if (id && !out.includes(id)) out.push(id);
    }
    for (const [k, v] of Object.entries(r.slots ?? {}).sort((a, b) => b[1] - a[1])) {
      const id = v > 0 && SLOT_GOOD[k] ? artOf(SLOT_GOOD[k]) : null; if (id && !out.includes(id)) out.push(id);
    }
    for (const k of r.crops ?? []) { const id = SLOT_GOOD[k] ? artOf(SLOT_GOOD[k]) : null; if (id && !out.includes(id)) out.push(id); }   // crops the climate grows
    return out.slice(0, 3);
  });
}

function setPalette3d() {
  const st = C.store.static ?? {};
  const sn = st.stateNation ?? [];
  const colours = st.nationColour ?? [];
  const nIds = st.ids?.nations ?? [];
  const political = view.overlay === 'political' || !reply || reply.locked;
  const states = reply && !reply.locked ? reply.states ?? [] : [];
  const col = new Uint8Array(64 * 4), fl = new Uint8Array(64 * 4);
  const sig = [];
  for (let s = 0; s < Math.min(64, g3.model.nS); s++) {
    const n = sn[s];
    let fill, a, pat = 0;
    if (political) {
      fill = colours[n] ?? '#33434d';
      a = nIds[n] === 'unclaimed' || n == null || n < 0 ? 0 : 0.8;
    } else {
      const sty = cellStyle(states[s] ?? { band: 'none' }, { nationColour: colours });
      fill = sty.fill; a = 0.86;
      pat = sty.pattern === 'hatch' ? 1 : sty.pattern === 'dots' ? 2 : 0;
    }
    const [r, g, b] = rgbOf(fill);
    col.set([r, g, b, Math.round(a * 255)], 4 * s);
    fl[4 * s] = pat; fl[4 * s + 1] = n === meN() ? 255 : 0;
    sig.push(r, g, b, a, pat);
  }
  const key = sig.join(',');
  if (key !== g3.palSig) { g3.globe.setPalette(col, fl); g3.palSig = key; }
  g3.political = political;
}

/** Zoom bands (camera zoom 0 = whole continent .. 1 = closest): nation names far out, state names close in. */
export const ZB = Object.freeze({ natOut: [0.2, 0.29], stateIn: [0.3, 0.38], light: [0.66, 0.84], pins: 0.3, pins2: 0.4, pins3: 0.62 });
const ss = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Zoom-dependent look: a little lighter wash zoomed in; one name set at a time; ink names, pale on the market map. */
function style3d() {
  const z = g3.globe.cam.zoom;
  const natLab = 1 - ss(ZB.natOut[0], ZB.natOut[1], z), stateLab = ss(ZB.stateIn[0], ZB.stateIn[1], z);
  g3.globe.setStyle({
    wash: g3.political ? 0.92 - 0.2 * ss(0, 0.75, z) : 1, paint: g3.political ? 1 : 0, glow: 0, dark: g3.market ? 1 : 0,
    natLab: g3.political ? natLab : natLab * 0.6, stateLab, labLight: g3.market ? 1 : 0,
  });
}

/** Overlay data that is not a state colour: label chips at seats, freight / rail legs, trade-flow arrows (screen space). */
function draw3d() {
  if (!g3) return;
  if (g3.nationSig !== (C.store.static?.stateNation ?? []).join(',')) build3dLayers();
  setPalette3d();
  setLines3d();
  const nm = names();
  const states = reply && !reply.locked ? reply.states ?? [] : [];
  const zf = priceLabels() ? 9 : zoomFactor();
  g3.zoomBand = zf >= LABEL_ZOOM;
  g3.labels = [];
  const seat = (s) => g3.model.seats[s];
  // data chips only on data maps (the political map shows names and pins, like V3; no flag chips)
  if (!g3.political) {
    for (let s = 0; s < g3.model.nS; s++) {
      const html = stateLabel(states[s] ?? { band: 'none' }, reply, { zoom: zf, name: '' });
      if (!/class="(ics|v)"/.test(html)) continue;
      const [x, y] = seat(s);
      g3.labels.push({ x, y, dy: 16, html: `<span class="mp-lb">${html}</span>` });
    }
  }
  // resource pins on the political and land maps (V3: a few round painted pins per state, hidden far out)
  if (g3.political || overlayById(view.overlay)?.group === 'land') {
    g3.pins ??= computePins();
    for (let s = 0; s < g3.model.nS; s++) {
      const ids = g3.pins[s] ?? [];
      if (!ids.length) continue;
      const [x, y] = seat(s);
      g3.labels.push({ x, y, dy: 0, pin: ids.length, html: `<div class="mp-pin">${ids.map((id) => `<i>${icon(id, { size: 22, label: id.slice(2) })}</i>`).join('')}</div>` });
    }
  }
  // market map: the market's name at its capital
  if (g3.market) {
    const cap = C.store.static?.capital?.[meN()];
    if (cap >= 0 && seat(cap)) {
      const [x, y] = seat(cap);
      g3.labels.push({ x, y, dy: -8, mkt: true, html: `<div class="mp-mkt"><span class="crest">${flagHtml(meN())}</span><b>${esc(nationShort(meN()))} Market</b></div>` });
    }
  }
  // V3 state status marker (map_markers.gui: has_turmoil, visible while State.HasTurmoilEffects): states whose turmoil has reached the
  // first step, where its penalties start (kit/turmoil.js); calm states show nothing
  const un = C.store.get('unrest');
  if (un) for (let s = 0; s < g3.model.nS; s++) {
    if (!turmoilStep(un[s]) || !seat(s)) continue;
    const [x, y] = seat(s);
    g3.labels.push({ x, y, dy: -20, mkt: true, html: `<span class="mp-tm${turmoilStep(un[s]) >= 2 ? ' hi' : ''}" title="${esc(`${nm[s] ?? ''}: ${turmoilTitle(un[s],C.store.get('policeRelief')?.[s])}`)}">${icon('unrest', { size: 16, label: 'in turmoil' })}<b>${Math.round(un[s])}%</b></span>` });
  }
  g3.shapes = [];
  const titleOf = (t) => `<title>${esc(t)}</title>`;
  if (reply?.legs && (reply.id === 'freight' || reply.id === 'railways' || reply.id === 'bottlenecks')) {
    const top = Math.max(1e-9, ...reply.legs.map((l) => (reply.id === 'railways' ? l.rail : l.used) || 0));
    for (const l of reply.legs) {
      const a = seat(l.from), b = seat(l.to);
      if (!a || !b) continue;
      const v = reply.id === 'railways' ? l.rail : l.used;
      const what = legWhat(reply, l);
      g3.shapes.push({ kind: 'line', a, b, w: 1 + 6 * (v > 0 ? v / top : 0), stroke: l.closed ? 'var(--neg)' : reply.id === 'bottlenecks' ? 'var(--warn)' : 'var(--gold)',
        dash: reply.id === 'freight' && !l.modes?.includes('rail'), title: titleOf(`${nm[l.from] ?? ''} – ${nm[l.to] ?? ''}: ${what}${l.closed ? ' · closed' : ''}`) });
      if (l.closed) g3.labels.push({ x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, dy: 0, html: `<span class="mp-ar">${icon('barred-gate', { size: 13, label: 'closed' })}</span>` });
    }
  }
  if (reply?.id === 'flows' && reply.arrows?.length) {
    const list = reply.arrows.slice(0, MAX_ARROWS);
    const top = Math.max(1e-9, ...list.map((a) => a.value || 0));
    const L3 = { width: g3.model.W, height: g3.model.H, cells: g3.model.seats.map(([cx, cy], s) => ({ s, cx, cy })) };
    for (const ar of list) {
      const from = seat(ar.src);
      if (!from) continue;
      const to = ar.dst >= 0 && seat(ar.dst) ? seat(ar.dst) : (() => { const p = edgePoint(L3, ar.src, -1 - ar.dst); return [p.x, p.y]; })();
      g3.shapes.push({ kind: 'arrow', a: from, b: to, w: 1.2 + 7 * (ar.value > 0 ? ar.value / top : 0), stroke: `var(--gc-${esc(goodCat(ar.good))}, var(--gold))`,
        title: titleOf(`${ar.good}: ${num(ar.flow)} a week, worth ${money(ar.value)} a week${ar.sea ? ', by sea' : ''}`) });
      g3.labels.push({ x: from[0] + (to[0] - from[0]) * 0.78, y: from[1] + (to[1] - from[1]) * 0.78, dy: 0,
        html: `<span class="mp-ar">${icon(`g-${ar.good}`, { size: 14, label: ar.good })}${ar.sea ? icon('ship', { size: 12 }) : ''}</span>` });
    }
  }
  const lab = el.querySelector('.mp-l3');
  lab.innerHTML = g3.labels.map((l) => `<div class="mp-l3i" style="position:absolute;left:0;top:0">${l.html}</div>`).join('') + '<span class="mp-tipa" data-anchor=".mp-view"></span>';
  g3.labelEls = [...lab.querySelectorAll('.mp-l3i')];
  g3.tipa = lab.querySelector('.mp-tipa');
  g3.hover = undefined;   // night 3: a new lens re-opens the ledger of the state under the pointer on the next move
  for (let i = 0; i < g3.labels.length; i++) {
    const e = g3.labelEls[i], l = g3.labels[i];
    if (l.pin) { l.el = e.firstElementChild; l.discs = [...l.el.children]; l.w = 0; }
  }
  g3.pinSig = null;
  style3d();
  kick();
}

/** Place the HTML layers through the camera (after every camera change). */
function place3d() {
  const { globe } = g3;
  const view3 = g3.view;
  const w = view3.clientWidth, h = view3.clientHeight;
  const z = globe.cam.zoom;
  // pins: how many per state and how big depend on the zoom; set the size once per zoom step, not every frame
  const nPins = z < ZB.pins ? 0 : z < ZB.pins2 ? 1 : z < ZB.pins3 ? 2 : 3;
  const pk = Math.round((0.78 + 0.5 * ss(ZB.pins, 1, z)) * uiScale() * 40) / 40;
  const pinSig = `${nPins}|${pk}`;
  const newPins = pinSig !== g3.pinSig;
  g3.pinSig = pinSig;
  g3.labels.forEach((l, i) => {
    const e = g3.labelEls[i];
    if (l.pin && newPins) {
      l.discs.forEach((d, k) => { d.style.display = k < nPins ? '' : 'none'; });
      l.el.style.zoom = String(pk);
      l.w = (Math.min(nPins, l.pin) * 30 - 2) * pk;
    }
    if (l.pin && !nPins) { e.style.display = 'none'; return; }
    const [sx, sy, front] = globe.project(l.x, l.y, 1);
    const vis = front && sx > -60 && sy > -30 && sx < w + 60 && sy < h + 30;
    e.style.display = vis ? '' : 'none';
    if (!vis) return;
    if (l.pin) e.style.transform = `translate(${(sx - l.w / 2).toFixed(1)}px, ${(sy - 14 * pk).toFixed(1)}px)`;
    else if (l.mkt) e.style.transform = `translate(${sx.toFixed(1)}px, ${(sy + l.dy).toFixed(1)}px) translate(-50%, -100%)`;
    else e.style.transform = `translate(${sx.toFixed(1)}px, ${(sy + l.dy).toFixed(1)}px)`;
  });
  const svg = g3.view.querySelector('.mp-ov3');
  if (!g3.shapes.length) { if (svg.innerHTML) svg.innerHTML = ''; return; }
  const defs = '<defs><marker id="mp-head3" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="var(--gold)"/></marker></defs>';
  const k = Math.max(0.6, Math.min(1.6, 0.7 + globe.cam.zoom));
  svg.innerHTML = defs + g3.shapes.map((sh) => {
    const [x1, y1, f1] = globe.project(sh.a[0], sh.a[1], 1), [x2, y2, f2] = globe.project(sh.b[0], sh.b[1], 1);
    if (!f1 || !f2) return '';
    const sw = (sh.w * k).toFixed(1);
    if (sh.kind === 'line') return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${sh.stroke}" stroke-width="${sw}" stroke-linecap="round" opacity=".85"${sh.dash ? ' stroke-dasharray="6 4"' : ''} style="pointer-events:stroke">${sh.title}</line>`;
    const mx = (x1 + x2) / 2 + (y2 - y1) * 0.12, my = (y1 + y2) / 2 - (x2 - x1) * 0.12;
    return `<path d="M${x1.toFixed(1)} ${y1.toFixed(1)}Q${mx.toFixed(1)} ${my.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}" fill="none" stroke="${sh.stroke}" stroke-width="${sw}" opacity=".8" marker-end="url(#mp-head3)" style="pointer-events:stroke">${sh.title}</path>`;
  }).join('');
}

function kick() { if (g3) g3.dirty = true; }

function frame(now) {
  if (!g3) return;
  g3.raf = requestAnimationFrame(frame);
  const { globe } = g3;
  const cam = globe.cam;
  // smooth zoom toward the anchor (cursor or centre)
  if (Math.abs(g3.goal - cam.zoom) > 1e-4) {
    const before = g3.anchor ? globe.groundAt(g3.anchor[0], g3.anchor[1]) : null;
    cam.zoom += (g3.goal - cam.zoom) * 0.2;
    if (Math.abs(g3.goal - cam.zoom) < 1e-4) cam.zoom = g3.goal;
    globe.update();
    const after = g3.anchor ? globe.groundAt(g3.anchor[0], g3.anchor[1]) : null;
    if (before && after) { cam.tx += before[0] - after[0]; cam.tz += before[1] - after[1]; }
    // zooming out to the whole continent: drift to its middle so all of it comes into view
    if (g3.goal < cam.zoom && cam.zoom < 0.3) {
      const L = g3.model.land, k = 0.12 * (1 - cam.zoom / 0.3);
      cam.tx += ((L.x0 + L.x1) / 2 - cam.tx) * k; cam.tz += ((L.y0 + L.y1) / 2 - cam.tz) * k;
    }
    g3.dirty = true; g3.moved = true;
    if ((zoomFactor() >= LABEL_ZOOM) !== g3.zoomBand) { draw3d(); }
    style3d();
  }
  const idleWater = !document.hidden && now - g3.last > 100;   // light water animation, ~10 fps when idle
  if (!g3.dirty && !idleWater) return;
  globe.render(now / 1000);
  g3.last = now;
  if (g3.dirty) place3d();
  g3.dirty = false;
}

/** The hover chip sits just right of and above the cursor, kept inside the map (its own size is in UI-scaled px). */
function moveChip() {
  const chip = g3?.chip;
  if (!chip?.classList.contains('on')) return;
  const k = uiScale() || 1;
  const vw = g3.view.clientWidth, cw = chip.offsetWidth * k;
  let x = g3.mouse[0] + 18, y = g3.mouse[1] - 34;
  if (x + cw > vw - 8) x = g3.mouse[0] - cw - 14;
  if (y < 4) y = g3.mouse[1] + 22;
  chip.style.left = `${(x / k).toFixed(1)}px`; chip.style.top = `${(y / k).toFixed(1)}px`;
}

function stateAt3(e) {
  const r = g3.view.getBoundingClientRect();
  const p = g3.globe.pick(e.clientX - r.left, e.clientY - r.top);
  if (!p) return -1;
  const { W, H, sid } = g3.model;
  const x = Math.floor(p[0]), y = Math.floor(p[1]);
  if (x < 0 || y < 0 || x >= W || y >= H) return -1;
  return sid[y * W + x];
}

function setHover3(s) {
  if (!g3 || s === g3.hover) return;
  const tipa = g3.tipa;
  if (tipa?.dataset.explain) { tipa.dispatchEvent(new PointerEvent('pointerout', { bubbles: true })); delete tipa.dataset.explain; }
  g3.hover = s;
  g3.globe.setHover(s);
  const st = C.store.static ?? {};
  const data = reply && !reply.locked ? reply.states?.[s] : null;
  g3.view.title = s >= 0 && data?.note ? `${names()[s] ?? ''}: ${data.note}` : '';
  const chip = g3.chip;
  if (chip) {
    if (s >= 0) {
      const n = st.stateNation?.[s];
      const kind = n === meN() ? 'Your State' : st.ids?.nations?.[n] === 'unclaimed' || n == null || n < 0 ? 'Unclaimed' : 'Foreign State';
      chip.innerHTML = `${flagHtml(n)}<span><span class="cn">${esc(names()[s] ?? st.ids?.states?.[s] ?? '')}</span> <span class="ck">(${kind})</span> <span class="ci">in</span> <span class="cn">${esc(nationShort(n))}</span></span>`;
      chip.classList.add('on');
      moveChip();
    } else chip.classList.remove('on');
  }
  if (s >= 0 && data?.explain && tipa) {
    // night 3: a fresh anchor per state; the tooltip took the reused one as "already shown" and kept the last state's ledger
    const fresh = tipa.cloneNode(false);
    tipa.replaceWith(fresh); g3.tipa = fresh;
    fresh.dataset.explain = data.explain;
    fresh.style.transform = `translate(${g3.mouse[0]}px, ${g3.mouse[1] + 12}px)`;
    fresh.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
  }
  kick();
}

async function start3d(ctx, gen) {
  let got = null;
  try { got = await load3d(ctx); } catch (e) { console.warn('map: 3D map unavailable', e); }
  if (gen !== mountGen || !el) return;
  const viewEl = el.querySelector('.mp-view');
  let globe = null;
  if (got) {
    const cv = document.createElement('canvas');
    cv.className = 'mp-cv';
    try {
      globe = createGlobe(cv, { ...got.terrain, sid: got.model.sid, land: got.model.land, bdist: got.model.bdist, coast: got.model.coastDist });
    } catch (e) { console.warn('map: WebGL map failed', e); globe = null; }
    if (globe) {
      viewEl.classList.add('g3');
      viewEl.prepend(cv);
      viewEl.insertAdjacentHTML('beforeend', '<svg class="mp-ov3" aria-hidden="true"></svg><div class="mp-labels mp-l3"></div><div class="mp-chip mp-ui" role="status"></div>');
    }
  }
  if (!globe) { mode = 'flat'; drawMap(); return; }
  mode = '3d';
  g3 = { globe, model: got.model, view: viewEl, canvas: viewEl.querySelector('.mp-cv'), goal: 0, anchor: null, hover: -1, mouse: [0, 0],
    dirty: true, last: 0, raf: 0, labels: [], labelEls: [], shapes: [], palSig: null, nationSig: null, political: true, zoomBand: false,
    chip: viewEl.querySelector('.mp-chip'), sel: -1, market: false, linesKey: null, pins: null, pinSig: null };
  globalThis.__lonMap3d = g3;   // debug handle (camera: __lonMap3d.globe.cam, zoom goal: __lonMap3d.goal)
  const resize = () => {
    const w = viewEl.clientWidth, h = viewEl.clientHeight;
    if (!w || !h) return;
    const first = !g3.sized;
    globe.resize(w, h, Math.min(1.5, window.devicePixelRatio || 1));
    if (first) { homeView(); g3.sized = true; }
    kick();
  };
  const ro = new ResizeObserver(resize); ro.observe(viewEl);
  resize();
  let drag = null, pinch = null;
  const touches = new Map();   // pointer id -> point, for two-finger pinch zoom on a touch screen
  const local = (e) => { const r = viewEl.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const spread = () => { const [a, b] = [...touches.values()]; return { d: Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1])), mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; };
  const down = (e) => {
    if (e.button !== 0 || e.target.closest('.mp-lb, button')) return;
    const p = local(e);
    if (e.pointerType === 'touch') {
      touches.set(e.pointerId, p);
      if (touches.size === 2) { pinch = { d: spread().d, goal: g3.goal }; drag = null; viewEl.classList.remove('drag'); return; }
    }
    drag = { start: p, anchor: globe.groundAt(p[0], p[1]), moved: false, id: e.pointerId };
  };
  const move = (e) => {
    const p = local(e);
    if (touches.has(e.pointerId)) touches.set(e.pointerId, p);
    if (pinch && touches.size >= 2) {   // spreading two fingers zooms in, like the wheel; the midpoint stays put
      const s = spread();
      g3.goal = Math.max(0, Math.min(1, pinch.goal + Math.log(s.d / pinch.d) * 0.5));
      g3.anchor = s.mid;
      return;
    }
    g3.mouse = p;
    if (drag) {
      if (!drag.moved && Math.hypot(p[0] - drag.start[0], p[1] - drag.start[1]) > 4) { drag.moved = true; viewEl.classList.add('drag'); viewEl.setPointerCapture?.(drag.id); setHover3(-1); }
      if (drag.moved && drag.anchor) {
        const g = globe.groundAt(p[0], p[1]);
        if (g) { globe.cam.tx += drag.anchor[0] - g[0]; globe.cam.tz += drag.anchor[1] - g[1]; globe.update(); kick(); }
      }
      return;
    }
    if (e.target === g3.canvas) { setHover3(stateAt3(e)); moveChip(); }
  };
  const up = (e) => {
    touches.delete(e?.pointerId);
    if (pinch) { g3.suppress = true; setTimeout(() => { if (g3) g3.suppress = false; }, 0); if (touches.size < 2) pinch = null; drag = null; return; }   // lifting a pinch selects nothing
    if (drag?.moved) { g3.suppress = true; setTimeout(() => { if (g3) g3.suppress = false; }, 0); }
    viewEl.classList.remove('drag');
    drag = null;
  };
  const leave = () => { if (!drag) setHover3(-1); };
  const wheel = (e) => {
    e.preventDefault();
    const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    g3.goal = Math.max(0, Math.min(1, g3.goal - dy * 0.0011));
    g3.anchor = local(e);
  };
  viewEl.addEventListener('pointerdown', down);
  viewEl.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
  viewEl.addEventListener('pointerleave', leave);
  viewEl.addEventListener('wheel', wheel, { passive: false });
  g3.off = [() => ro.disconnect(), () => viewEl.removeEventListener('pointerdown', down), () => viewEl.removeEventListener('pointermove', move),
    () => window.removeEventListener('pointerup', up), () => window.removeEventListener('pointercancel', up), () => viewEl.removeEventListener('pointerleave', leave), () => viewEl.removeEventListener('wheel', wheel)];
  build3dLayers();
  drawMap();
  g3.raf = requestAnimationFrame(frame);
}

/** Opening view (V3): tilted and close on the player's nation, not the whole continent from above. */
function homeView() {
  const { globe, model } = g3;
  homeMe = meN();
  const sn = C.store.static?.stateNation ?? [];
  const { W, H, sid } = model;
  let x0 = W, y0 = H, x1 = 0, y1 = 0;
  for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
    const s = sid[y * W + x];
    if (s >= 0 && sn[s] === homeMe) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 <= x0) { globe.fit(); return; }
  globe.fit();
  // frame the nation with some room around it, then sit a little south so the tilt looks across it
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, bw = Math.max(250, (x1 - x0) * 1.3), bh = Math.max(170, (y1 - y0) * 1.3);
  const z = Math.max(0.36, globe.zoomFor({ x0: cx - bw / 2, x1: cx + bw / 2, y0: cy - bh / 2, y1: cy + bh / 2 }));
  globe.cam.zoom = z; g3.goal = z;
  globe.cam.tx = cx; globe.cam.tz = cy;
  globe.update();
}

function setSelected3(s) {
  atlasView?.select(s);
  if (!g3 || g3.sel === s) return;
  g3.sel = s;
  g3.globe.setSelected(s);
  kick();
}

function stop3d() {
  if (!g3) return;
  cancelAnimationFrame(g3.raf);
  for (const f of g3.off ?? []) f();
  try { g3.globe.destroy(); } catch { /* context already gone */ }
  g3 = null; globalThis.__lonMap3d = null;
}

async function request() {
  if (!C || pending) return;
  const want = { ...view };
  const o = overlayById(want.overlay);
  if (lockedSet(unlocked).has(want.overlay)) {
    reply = { id: want.overlay, locked: true, note: `Not yet: ${o?.phase ?? 'a later phase'} fills this map mode.`, legend: [], states: [] };
    drawMap(); return;
  }
  pending = true; dirty = false;
  let again = false;
  try {
    const r = await C.detail('overlay', want.overlay, argsFor(want));
    if (!el) return;
    if (want.overlay !== view.overlay || JSON.stringify(argsFor(want)) !== JSON.stringify(argsFor(view))) { again = true; return; }
    if (r && !r.locked && o?.phase) unlocked.add(o.id);
    reply = r;
    if (r?.id === 'room') drawChrome();   // the sub bar names the building type
    drawMap();
  } catch (e) {
    if (!el) return;
    const msg = String(e?.message ?? e);
    if (msg !== 'busy') { reply = { id: want.overlay, locked: true, note: `This map mode could not be drawn: ${msg}`, legend: [], states: [] }; drawMap(); }
  } finally {
    pending = false;
    if ((again || dirty) && el) request();
  }
}

function setOverlay(idNew, extra = {}) {
  if (!overlayById(idNew)) return;
  view.overlay = idNew;
  if (extra.ref) view.ref = extra.ref === 'capital' ? 'capital' : 'median';
  reply = null; dirty = true;
  drawChrome(); drawMap();
  C?.bus?.emit('overlay', { id: view.overlay, good: view.overlay === 'prices' ? view.good : undefined, ref: view.overlay === 'prices' ? view.ref : undefined });
  request();
}

/** A good's side panel holds the price map: its £ and % labels show at every zoom (UI rework s.7). */
const priceLabels = () => !!followSaved && view.overlay === 'prices';

/** follow(mode) (UI rework step 1): a side panel sets the map mode while it is open ({ overlay, good?, ref?, prof? }); follow(null) puts the
 *  player's own choice back. Picking a mode on the map's own bar while a panel holds one makes that pick the player's choice. */
let followSaved = null;
export function follow(mode) {
  if (!el) return;
  // a lens the player picked on the map bar stays when they click a state: the State panel's default 'political' must not replace it
  if (mode?.overlay === 'political') {
    const own = followSaved?.overlay ?? view.overlay;
    if (own !== 'political') { if (followSaved) follow(null); return; }
  }
  if (!mode) {
    if (!followSaved) return;
    const s = followSaved; followSaved = null;
    Object.assign(view, { good: s.good, ref: s.ref, prof: s.prof, type: s.type });
    if (view.overlay !== s.overlay) setOverlay(s.overlay); else { reply = null; dirty = true; drawChrome(); drawMap(); request(); }
    return;
  }
  if (!followSaved) followSaved = { overlay: view.overlay, good: view.good, ref: view.ref, prof: view.prof, type: view.type };
  if (mode.type !== undefined) view.type = mode.type;
  if (mode.good) view.good = mode.good;
  if ('prof' in mode) view.prof = mode.prof || null;
  setOverlay(mode.overlay, { ref: mode.ref });
}

function closeMenu() { menuEl?.remove(); menuEl = null; }

function openMenu(s, x, y) {
  closeMenu();
  const st = C.store.static ?? {};
  const sid = st.ids?.states?.[s];
  const nm = names()[s] ?? sid;
  const mine = st.stateNation?.[s] === meN();
  // Shortages: the state's worst-filled food or fuel good (else its worst-filled shortage); Prices: the good on the map
  const shortGood = () => {
    const gs = reply?.id === 'shortages' ? (reply.states?.[s]?.goods ?? []) : [];
    const byFill = (a, b) => (a.fill ?? 1) - (b.fill ?? 1);
    return ([...gs].filter((x) => x.vital).sort(byFill)[0] ?? [...gs].sort(byFill)[0])?.good ?? null;
  };
  const good = view.overlay === 'prices' ? view.good : view.overlay === 'shortages' ? shortGood() : null;
  const gName = good ? goodName(C.tables, good) : null;
  menuEl = document.createElement('div');
  menuEl.className = 'mp-menu'; menuEl.setAttribute('role', 'menu');
  menuEl.style.left = `${Math.min(window.innerWidth - 250, x)}px`; menuEl.style.top = `${Math.min(window.innerHeight - 170, y)}px`;
  menuEl.innerHTML = `<b>${icon('state')}${esc(nm)}</b>`
    + `<button type="button" data-m="open">${icon('state')}Open the state</button>`
    + (mine ? `<button type="button" data-m="build">${icon('crane')}Build here…</button>` : `<button type="button" disabled>${icon('crane')}Build here ${lockChip('your states only')}</button>`)
    + (mine && good
      ? `<button type="button" data-m="guarantee" title="${esc(`The treasury pays to keep ${gName} coming into ${nm} for 26 weeks, every week while it runs (Trade screen, Overrides).`)}">${icon('shield')}Guarantee supply of ${esc(gName)}</button>`
      : `<button type="button" disabled>${icon('shield')}Guarantee supply ${lockChip(!mine ? 'your states only' : view.overlay === 'shortages' ? 'nothing short here' : 'pick a good first')}</button>`)
    + (mine && reply?.id === 'bottlenecks' ? (reply.states?.[s]?.needs ?? []).filter((n) => n.levels > 0).map((n) => `<button type="button" data-build-direct="${esc(JSON.stringify({ type: n.build, state: sid, size: n.levels }))}" title="${esc(`${n.word}: ${Math.round(n.goods)} goods a week turned away`)}">${icon('crane')}Build ${esc(String(n.levels))} ${esc(n.buildName)} level${n.levels === 1 ? '' : 's'}</button>`).join('') : '')
    + (turmoilStep(C.store.get('unrest')?.[s]) > 0 ? `<button type="button" data-m="why">${icon('why')}Why? its turmoil</button>` : '');   // only a state in turmoil (V3 status)
  document.body.append(menuEl);
  if (!mine) {   // a state of another nation: its country's diplomatic actions (right-click a nation anywhere gives the same list)
    const box = menuEl;
    const fill = (ag) => {
      if (menuEl !== box) return;
      box.querySelectorAll('[data-na]').forEach((x) => x.remove());
      const items = foreignStateItems({ store: C.store, me: meN(), tables: C.tables, agreements: ag }, sid);
      const last = box.lastElementChild;   // the Why? row stays last
      items.forEach((x, i) => {
        const b = document.createElement('button'); b.type = 'button'; b.dataset.na = String(i); b.innerHTML = `${icon(x.icon)}${esc(x.label)}`; if (x.tip) b.title = x.tip;
        b.addEventListener('click', () => { closeMenu(); if (x.act.open) C.open(x.act.open[0], x.act.open[1] ?? {}); else if (x.act.send) C.send(x.act.send); });
        box.insertBefore(b, last);
      });
    };
    fill(null);
    C.detail?.('agreements', null, {}).then(fill).catch(() => {});
  }
  menuEl.addEventListener('click', (e) => {
    const b = e.target.closest('[data-m]');
    if (!b) return;
    closeMenu();
    if (b.dataset.m === 'open') C.open('state', { state: sid });
    else if (b.dataset.m === 'build') C.open('planner', { state: sid });   // the planner's type picker, planning in this state
    else if (b.dataset.m === 'why') C.why(`explain:unrest:${sid}`);
    else if (b.dataset.m === 'guarantee') {
      C.send({ kind: 'override', args: { kind: 'guarantee', state: sid, good } });
    }
  });
  menuEl.querySelector('button:not([disabled])')?.focus();
}

export function mount(target, ctx) {
  injectCss();
  el = target; C = ctx;
  lay = layout(ctx.store.static?.geometry ?? []);
  const goods = goodRows();
  if (!view.good || !goods.some((g) => g.id === view.good)) view.good = goods.find((g) => g.id === 'grain')?.id ?? goods[0]?.id ?? null;
  const a = ctx.args ?? {};
  if (a.overlay && overlayById(a.overlay)) view.overlay = a.overlay;
  if (a.good) view.good = a.good;
  if (a.type) view.type = a.type;
  if (a.ref) view.ref = a.ref === 'capital' ? 'capital' : 'median';
  if ('prof' in a) view.prof = a.prof || null;
  el.innerHTML = `<section class="mp" data-screen="map"><div class="mp-bar" role="toolbar" aria-label="overlays"></div><div class="mp-sub"></div>`
    + `<div class="mp-head"></div><div class="mp-body"><div class="mp-view"><div class="mp-zoom"></div></div><div class="mp-legend"></div></div></section>`;
  mode = 'loading'; mountGen++;
  drawChrome(); drawMap();
  if (['earth','earth1836'].includes(runningMap()) && ctx.store.static?.geometry?.[0]?.rings) {
    mode = 'atlas';
    atlasView = createAtlas(el.querySelector('.mp-view'),ctx);
    drawMap();
  } else start3d(ctx, mountGen);
  const cellAt = (e) => {
    if (atlasView) return atlasView.pick(e);
    const cell = e.target.closest('path.cell');
    if (cell) return Number(cell.dataset.s);
    if (g3 && e.target === g3.canvas) return stateAt3(e);
    return -1;
  };
  const click = (e) => {
    const gb = e.target.closest('[data-grp]');
    if (gb) { setPicker(!openGroup); return; }
    const ov = e.target.closest('[data-ov]');
    if (ov) { followSaved = null; setPicker(false); setOverlay(ov.dataset.ov); return; }
    const g = e.target.closest('[data-good]');
    if (g) { followSaved = null; view.good = g.dataset.good; setOverlay('prices'); return; }
    const r = e.target.closest('[data-ref]');
    if (r) { followSaved = null; setOverlay('prices', { ref: r.dataset.ref }); return; }
    const sv = e.target.closest('[data-svc]');
    if (sv) { followSaved = null; view.service = sv.dataset.svc; setOverlay('freight'); return; }
    if (e.target.closest('[data-idle]')) { followSaved = null; view.idleOnly = !view.idleOnly; setOverlay('industry'); return; }
    const why = e.target.closest('[data-lc-why]');
    if (why) { ctx.why(why.dataset.lcWhy); return; }
    if (e.target.closest('.lc button, .lc select, .lc a')) return;   // the card's own buttons (open, build, order) act at the shell
    const row = e.target.closest('[data-lc-state]');
    if (row) {
      if (row.dataset.lcNation) { ctx.open('diplomacy', { nation: row.dataset.lcNation }); return; }
      ctx.bus.emit('select', { type: 'state', id: row.dataset.lcState });
      setSelected3(Number(row.dataset.s));
      ctx.open('state', view.overlay === 'prices' ? { state: row.dataset.lcState, tab: 'prices', good: view.good } : { state: row.dataset.lcState });
      return;
    }
    if (g3?.suppress) return;   // the end of a drag, not a click
    const s = cellAt(e);
    if (s >= 0) {
      e.stopPropagation();   // a click on a state opens it; hovering it still shows the price tooltip
      const sid = ctx.store.static?.ids?.states?.[s];
      ctx.bus.emit('select', { type: 'state', id: sid });
      setSelected3(s);
      ctx.open('state', view.overlay === 'prices' ? { state: sid, tab: 'prices', good: view.good }
        : ['wages', 'jobless', 'living'].includes(view.overlay) ? { state: sid, tab: 'population' } : { state: sid });
    }
  };
  const ctxMenu = (e) => {
    const s = cellAt(e);
    if (s < 0) return;
    e.preventDefault();
    openMenu(s, e.clientX, e.clientY);
  };
  const outside = (e) => { if (menuEl && !menuEl.contains(e.target)) closeMenu(); if (openGroup && !e.target.closest?.('.dk-mm')) setPicker(false); };
  const escKey = (e) => { if (e.key === 'Escape') { closeMenu(); if (openGroup) setPicker(false); } };
  const host = el;
  host.addEventListener('click', click);
  // the card's pickers (a good, a profession) and its list: hovering a row lights its state on the map
  const change = (e) => {
    const g = e.target.closest('select[data-lc-good]');
    if (g) { followSaved = null; view.good = g.value; setOverlay('prices'); return; }
    const pf = e.target.closest('select[data-lc-prof]');
    if (pf) { followSaved = null; view.prof = pf.value || null; setOverlay(view.overlay); }
  };
  const rowOver = (e) => { const r = e.target.closest?.('[data-lc-state]'); if (r && g3) setHover3(Number(r.dataset.s)); };
  const rowOut = (e) => { if (e.target.closest?.('[data-lc-state]') && !e.relatedTarget?.closest?.('[data-lc-state]') && g3) setHover3(-1); };
  const rowKey = (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('[data-lc-state]')) { e.preventDefault(); e.target.click(); } };
  host.addEventListener('change', change); host.addEventListener('pointerover', rowOver); host.addEventListener('pointerout', rowOut); host.addEventListener('keydown', rowKey);
  installActs(ctx);
  const picker = pickerEl();
  const pickClick = (e) => { if (e.target.closest('[data-grp], [data-ov]')) click(e); };   // the list only: never a map cell
  picker?.addEventListener('click', pickClick);
  host.addEventListener('contextmenu', ctxMenu);
  document.addEventListener('pointerdown', outside);
  document.addEventListener('keydown', escKey);
  offs = [
    () => host.removeEventListener('click', click), () => host.removeEventListener('change', change), () => host.removeEventListener('pointerover', rowOver),
    () => host.removeEventListener('pointerout', rowOut), () => host.removeEventListener('keydown', rowKey), () => picker?.removeEventListener('click', pickClick), () => setPicker(false),
    ctx.bus.on('mapmodes', () => setPicker(!openGroup)), () => host.removeEventListener('contextmenu', ctxMenu),
    () => document.removeEventListener('pointerdown', outside), () => document.removeEventListener('keydown', escKey),
    ctx.bus.on('overlay', (p) => {
      if (!p?.cycle) return;      // our own 'overlay' events carry an id, not a cycle
      followSaved = null;
      setOverlay(cycle(view.overlay, p.cycle === 'group' ? 'group' : 'next', lockedSet(unlocked)));
    }),
    ctx.bus.on('select', (p) => {
      if (p?.type !== 'state') return;
      setSelected3((ctx.store.static?.ids?.states ?? []).indexOf(p.id));
    }),
    ctx.bus.on('open', (p) => { if (p?.screen && p.screen !== 'state') setSelected3(-1); }),
    ctx.bus.on('zoom', (p) => {
      if (atlasView) return atlasView.zoom(p.dir);
      if (g3) {
        g3.goal = Math.max(0, Math.min(1, g3.goal + (p?.dir > 0 ? 0.15 : -0.15)));
        g3.anchor = [g3.view.clientWidth / 2, g3.view.clientHeight / 2];
        return;
      }
      view.zoom = Math.max(0, Math.min(ZOOMS.length - 1, view.zoom + (p?.dir > 0 ? 1 : -1)));
      drawMap();
    }),
  ];
  lastWeek = null;
  request();
}

export function update(snap, ctx) {
  if (el && ctx && C?.tables !== ctx.tables) {
    const target = el;
    unmount();
    view.zoom = 0;
    view.overlay = 'political';
    lastWeek = null;
    mount(target, { ...ctx, args: {} });
  }
  if (g3?.sized && C && meN() !== homeMe && (C.store.static?.stateNation?.length ?? 0) > 0) {
    homeView();
    Object.assign(g3, { dirty: true, palSig: null, nationSig: null, pinSig: null, linesKey: null });   // own-nation tint and labels redraw
    dirty = true; lastWeek = null;
  }
  if (!el || !snap || snap.week === lastWeek) return;
  lastWeek = snap.week;
  dirty = true;
  request();
}

export function unmount() {
  for (const f of offs) f?.();
  offs = []; closeMenu();
  atlasView?.dispose(); atlasView = null;
  stop3d(); mountGen++; mode = 'flat';
  if (el) el.innerHTML = '';
  el = null; C = null; reply = null; pending = false;
}
