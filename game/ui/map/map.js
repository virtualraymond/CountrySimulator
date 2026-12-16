// Map screen (P9 U3; s.8 T2, s.9; UI s.3). One overlay at a time from the worker (`detail overlay`), drawn on the
// state cells of ui/map/geometry.js, with a legend that names every colour and symbol and a compare line (legend.js).
// V / Shift+V cycle overlays (bus 'overlay' {cycle}, from app.js), + / − zoom (bus 'zoom' {dir}).
// Click a state: State view (on the Markets tab for the good under the Prices overlay). Right-click: a short menu
// (build: not yet; guarantee supply: confirm first; Why? on its unrest). Screens read only snapshots, detail replies
// and static labels (R1); every phase field is read with ?. (R8).

import { esc, attrs } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { lockChip } from '../kit/chips.js';
import { money, pct, ARROW, MINUS, DASH, ok, num } from '../kit/fmt.js';
import { openDialog } from '../kit/dialog.js';
import { layout, legLine, edgePoint } from './geometry.js';
import { OVERLAY_MENU, GROUPS, cycle, lockedSet, cellStyle, overlayById } from './overlays.js';
import { legendHtml } from './legend.js';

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
.lg-g { width: 14px; text-align: center; }
.lg-sw { width: 16px; height: 12px; border-radius: 3px; border: 1px solid #0006; flex: none; }
.lg-hatch { background: repeating-linear-gradient(45deg, #fff9 0 2px, transparent 2px 5px), var(--px-dear); }
.lg-dots { background: radial-gradient(#fffa 1px, transparent 1.5px) 0 0 / 5px 5px, var(--px-cheap); }
.lg-line { background: linear-gradient(transparent 40%, var(--gold) 40% 60%, transparent 60%); border: none; }
.lg-note { color: var(--dim); display: flex; gap: 5px; }
.lg-top { display: flex; gap: 4px; flex-wrap: wrap; }
.mp-menu { position: fixed; z-index: 40; background: var(--pan); border: 1px solid var(--gold); border-radius: 8px; padding: 6px; display: flex; flex-direction: column; gap: 4px; min-width: 230px; }
.mp-menu button { justify-content: flex-start; }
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
  return {};
}

/**
 * pricesHeader(reply, { goodName }) -> "<Good>: continent median £m · spread between dearest and cheapest state k×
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
    bits.push(`· spread between dearest and cheapest state <b class="num">${esc(num(h.spread, 1))}×</b>${trend}`);
  } else bits.push(`· spread ${DASH}`);
  if (h.converted) bits.push(`<small>${icon('coin')}foreign states ${esc(h.converted)}</small>`);
  if (reply?.note) bits.push(`<small>${icon('info')}${esc(reply.note)}</small>`);
  return bits.join(' ');
}

/** stateLabel(st, reply, { zoom, name }) -> HTML of the small label inside a state cell. Pure. */
export function stateLabel(st, reply, { zoom = 1, name = '' } = {}) {
  const sty = cellStyle(st);
  const ics = sty.icons.map((i) => icon(i, { size: 13 })).join('');
  const goods = reply?.id === 'shortages' && st?.goods?.length
    ? st.goods.slice(0, 3).map((g) => `${icon(`g-${g.good}`, { size: 13, label: g.good })}<span class="v">${esc(pct(g.fill))}</span>${g.vital ? icon('warning', { size: 11 }) : ''}${g.hardHat ? icon('hard-hat', { size: 11 }) : ''}`).join(' ')
    : '';
  let val = '';
  if (reply?.id === 'prices') {
    if (!st || st.band === 'none') val = `<span class="v">${DASH} no market</span>`;
    else {
      const p = ok(st.pct) ? st.pct : 0;
      const shown = pct(Math.abs(p));
      const flat = shown === pct(0);
      const arrow = flat ? '·' : p > 0 ? ARROW.up : ARROW.down;
      val = zoom >= LABEL_ZOOM
        ? `<span class="v">${esc(money(st.v))} <b>${arrow}</b>${flat ? '±0' : `${p > 0 ? '+' : MINUS}${esc(shown)}`}</span>`
        : `<span class="v"><b>${arrow}</b> ${esc(st.band)}</span>`;
    }
  } else if (reply?.id === 'freight' && ok(st?.v)) val = `<span class="v">${icon('coin', { size: 11 })}${esc(money(st.v))}</span>`;
  else if (reply?.id === 'industry' && ok(st?.idleShare) && st.idleShare > 0) val = `<span class="v">${esc(pct(st.idleShare))} idle</span>`;
  else if (reply?.id === 'confidence' && st?.label) val = `<span class="v">${esc(st.label)} ${ok(st.v) ? esc(num(st.v, 0)) : ''}</span>`;
  return `<span class="nm">${esc(name)}</span>${ics || goods ? `<span class="ics">${ics}${goods}</span>` : ''}${val}`;
}

// ------------------------------------------------------------------ screen state

let el = null, C = null, offs = [], lay = null, reply = null, pending = false, dirty = true, lastWeek = null, menuEl = null;
const view = { overlay: 'political', good: null, ref: 'median', service: 'haulage', idleOnly: false, zoom: 0 };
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

function toolbarHtml() {
  const locked = lockedSet(unlocked);
  return GROUPS.map((g) => `<span class="mp-grp"><span class="gname">${icon(g.icon)}${esc(g.name)}</span>`
    + OVERLAY_MENU.filter((o) => o.group === g.id).map((o) => (locked.has(o.id)
      ? `<button type="button" disabled title="${esc(`${o.name}: not yet (needs ${o.phase})`)}">${icon('lock', { label: 'locked' })}${esc(o.name)}</button>`
      : `<button type="button" data-ov="${esc(o.id)}" class="${view.overlay === o.id ? 'on' : ''}">${icon(o.icon)}${esc(o.name)}</button>`)).join('')
    + '</span>').join('');
}

function subHtml() {
  if (view.overlay === 'prices') {
    const rows = goodRows();
    const cats = [...new Set(rows.map((r) => r.cat))];
    return `<span class="goods" role="group" aria-label="good">${cats.map((c) => rows.filter((r) => r.cat === c).map((r) =>
      `<button type="button" data-good="${esc(r.id)}" class="${view.good === r.id ? 'on' : ''}" style="border-left:3px solid var(--gc-${esc(c)}, var(--line))">${icon(`g-${r.id}`, { label: r.name })}${esc(r.name)}</button>`).join('')).join('')}</span>`;
  }
  if (view.overlay === 'freight') {
    return FREIGHT.map(([k, n, i]) => `<button type="button" data-svc="${k}" class="${view.service === k ? 'on' : ''}">${icon(i)}${esc(n)}</button>`).join('');
  }
  if (view.overlay === 'industry') {
    return `<button type="button" data-idle="1" class="${view.idleOnly ? 'on' : ''}">${icon('warning')}${view.idleOnly ? 'Showing idle only' : 'Show idle only'}</button>`;
  }
  return '';
}

function legendTop() {
  if (view.overlay !== 'prices') return '';
  return `<div class="lg-top" role="group" aria-label="compare against">${[['median', 'Continent median', 'scales'], ['capital', 'Your capital', 'flag']]
    .map(([k, n, i]) => `<button type="button" data-ref="${k}" class="${view.ref === k ? 'on' : ''}">${icon(i)}${esc(n)}</button>`).join('')}</div>`;
}

function drawChrome() {
  if (!el) return;
  el.querySelector('.mp-bar').innerHTML = toolbarHtml();
  el.querySelector('.mp-sub').innerHTML = subHtml();
}

const zoomFactor = () => ZOOMS[view.zoom] ?? 1;

function drawMap() {
  if (!el || !lay) return;
  const st = C.store.static ?? {};
  const colours = st.nationColour ?? [];
  const nm = names();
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
    const title = `${nm[s] ?? sid}${data?.note ? `: ${data.note}` : ''}`;
    const mine = st.stateNation?.[s] === C.me;
    return `<path class="cell${mine ? ' me' : ''}" d="${c.path}" fill="${esc(reply ? sty.fill : '#33434d')}"${attrs({ 'data-s': s, 'data-explain': data?.explain ?? null })}><title>${esc(title)}</title></path>`
      + (sty.pattern ? `<path d="${c.path}" fill="url(#mp-${sty.pattern})" pointer-events="none"/>` : '');
  }).join('');
  let lines = '';
  const extra = [];
  if (reply?.legs && (reply.id === 'freight' || reply.id === 'railways')) {
    const top = Math.max(1e-9, ...reply.legs.map((l) => (reply.id === 'railways' ? l.rail : l.used) || 0));
    for (const l of reply.legs) {
      const seg = legLine(lay, l.from, l.to);
      if (!seg) continue;
      const v = reply.id === 'railways' ? l.rail : l.used;
      const w = 1 + 6 * (v > 0 ? v / top : 0);
      const dash = reply.id === 'freight' && !l.modes?.includes('rail') ? ' stroke-dasharray="6 4"' : '';
      const what = reply.id === 'railways' ? `rail level ${l.rail}, ${num(l.used)} carried by rail` : `${num(l.used)} carried${l.modes?.length ? ` (${l.modes.join(', ')})` : ''}`;
      lines += `<line x1="${seg.x1.toFixed(1)}" y1="${seg.y1.toFixed(1)}" x2="${seg.x2.toFixed(1)}" y2="${seg.y2.toFixed(1)}" stroke="${l.closed ? 'var(--neg)' : 'var(--gold)'}" stroke-width="${w.toFixed(1)}" stroke-linecap="round" opacity=".85"${dash}><title>${esc(`${nm[l.from] ?? ''} – ${nm[l.to] ?? ''}: ${what}${l.closed ? ' · closed' : ''}`)}</title></line>`;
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
  const labels = lay.cells.map((c) => `<span class="mp-lb" style="left:${at(c.cx, W)};top:${at(c.cy, H)}">${stateLabel(states[c.s] ?? { band: 'none' }, reply, { zoom: zoomFactor(), name: nm[c.s] ?? '' })}</span>`).join('');
  const zoomEl = el.querySelector('.mp-zoom');
  zoomEl.style.width = `${(zoomFactor() * 100).toFixed(0)}%`;
  zoomEl.innerHTML = `<svg viewBox="0 0 ${W.toFixed(0)} ${H.toFixed(0)}" role="img" aria-label="map: ${esc(overlayById(view.overlay)?.name ?? '')}">${defs}${cells}${lines}</svg>`
    + `<div class="mp-labels">${labels}${extra.join('')}</div>`;
  const head = el.querySelector('.mp-head');
  const o = overlayById(view.overlay);
  if (reply?.id === 'prices' && !reply.locked) head.innerHTML = pricesHeader(reply, { goodName: goodRows().find((r) => r.id === reply.good)?.name });
  else head.innerHTML = `${icon(o?.icon ?? 'map')}<b>${esc(o?.name ?? '')}</b>${reply?.locked ? lockChip(`not yet${o?.phase ? `: ${o.phase}` : ''}`) : ''}`;
  el.querySelector('.mp-legend').innerHTML = legendHtml(reply, { nationColour: colours, top: legendTop() });
}

async function request() {
  if (!C || pending) return;
  const want = { ...view };
  const o = overlayById(want.overlay);
  if (lockedSet(unlocked).has(want.overlay)) {
    reply = { id: want.overlay, locked: true, note: `Not yet: ${o?.phase ?? 'a later phase'} fills this overlay.`, legend: [], states: [] };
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
    drawMap();
  } catch (e) {
    if (!el) return;
    const msg = String(e?.message ?? e);
    if (msg !== 'busy') { reply = { id: want.overlay, locked: true, note: `This overlay could not be drawn: ${msg}`, legend: [], states: [] }; drawMap(); }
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

function closeMenu() { menuEl?.remove(); menuEl = null; }

function openMenu(s, x, y) {
  closeMenu();
  const st = C.store.static ?? {};
  const sid = st.ids?.states?.[s];
  const nm = names()[s] ?? sid;
  const mine = st.stateNation?.[s] === C.me;
  const good = view.overlay === 'prices' || view.overlay === 'shortages' ? view.good : null;
  const hasUnrest = C.store.get('unrest') !== undefined;
  menuEl = document.createElement('div');
  menuEl.className = 'mp-menu'; menuEl.setAttribute('role', 'menu');
  menuEl.style.left = `${Math.min(window.innerWidth - 250, x)}px`; menuEl.style.top = `${Math.min(window.innerHeight - 170, y)}px`;
  menuEl.innerHTML = `<b>${icon('state')}${esc(nm)}</b>`
    + `<button type="button" data-m="open">${icon('state')}Open the state</button>`
    + `<button type="button" disabled>${icon('crane')}Build here ${lockChip('not yet')}</button>`
    + (mine && good
      ? `<button type="button" data-m="guarantee">${icon('shield')}Guarantee supply of ${esc(good)}…</button>`
      : `<button type="button" disabled>${icon('shield')}Guarantee supply ${lockChip(mine ? 'pick a good first' : 'your states only')}</button>`)
    + (hasUnrest ? `<button type="button" data-m="why">${icon('why')}Why? its unrest</button>`
      : `<button type="button" disabled>${icon('why')}Why? its unrest ${lockChip('not yet')}</button>`);
  document.body.append(menuEl);
  menuEl.addEventListener('click', (e) => {
    const b = e.target.closest('[data-m]');
    if (!b) return;
    closeMenu();
    if (b.dataset.m === 'open') C.open('state', { state: sid });
    else if (b.dataset.m === 'why') C.why(`explain:unrest:${sid}`);
    else if (b.dataset.m === 'guarantee') {
      const ctx = C;
      openDialog({ title: `Guarantee supply of ${good} in ${nm}?`, icon: 'shield',
        body: `<p>${icon('coin')}The treasury pays to keep ${esc(good)} coming into ${esc(nm)} for 26 weeks, every week while it runs (Trade screen, Overrides).</p>`,
        actions: [{ label: 'Cancel', icon: 'close' },
          { label: 'Guarantee', icon: 'shield', kind: 'warn', onClick: () => ctx.send({ kind: 'override', args: { kind: 'guarantee', state: sid, good } }) }] });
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
  if (a.ref) view.ref = a.ref === 'capital' ? 'capital' : 'median';
  el.innerHTML = `<section class="mp" data-screen="map"><div class="mp-bar" role="toolbar" aria-label="overlays"></div><div class="mp-sub"></div>`
    + `<div class="mp-head"></div><div class="mp-body"><div class="mp-view"><div class="mp-zoom"></div></div><div class="mp-legend"></div></div></section>`;
  drawChrome(); drawMap();
  const click = (e) => {
    const ov = e.target.closest('[data-ov]');
    if (ov) { setOverlay(ov.dataset.ov); return; }
    const g = e.target.closest('[data-good]');
    if (g) { view.good = g.dataset.good; setOverlay('prices'); return; }
    const r = e.target.closest('[data-ref]');
    if (r) { setOverlay('prices', { ref: r.dataset.ref }); return; }
    const sv = e.target.closest('[data-svc]');
    if (sv) { view.service = sv.dataset.svc; setOverlay('freight'); return; }
    if (e.target.closest('[data-idle]')) { view.idleOnly = !view.idleOnly; setOverlay('industry'); return; }
    const cell = e.target.closest('path.cell');
    if (cell) {
      e.stopPropagation();   // a click on a state opens it; hovering it still shows the price tooltip
      const s = Number(cell.dataset.s), sid = ctx.store.static?.ids?.states?.[s];
      ctx.bus.emit('select', { type: 'state', id: sid });
      ctx.open('state', view.overlay === 'prices' ? { state: sid, tab: 'markets', good: view.good } : { state: sid });
    }
  };
  const ctxMenu = (e) => {
    const cell = e.target.closest('path.cell');
    if (!cell) return;
    e.preventDefault();
    openMenu(Number(cell.dataset.s), e.clientX, e.clientY);
  };
  const outside = (e) => { if (menuEl && !menuEl.contains(e.target)) closeMenu(); };
  const escKey = (e) => { if (e.key === 'Escape') closeMenu(); };
  const host = el;
  host.addEventListener('click', click);
  host.addEventListener('contextmenu', ctxMenu);
  document.addEventListener('pointerdown', outside);
  document.addEventListener('keydown', escKey);
  offs = [
    () => host.removeEventListener('click', click), () => host.removeEventListener('contextmenu', ctxMenu),
    () => document.removeEventListener('pointerdown', outside), () => document.removeEventListener('keydown', escKey),
    ctx.bus.on('overlay', (p) => {
      if (!p?.cycle) return;      // our own 'overlay' events carry an id, not a cycle
      setOverlay(cycle(view.overlay, p.cycle === 'group' ? 'group' : 'next', lockedSet(unlocked)));
    }),
    ctx.bus.on('zoom', (p) => {
      view.zoom = Math.max(0, Math.min(ZOOMS.length - 1, view.zoom + (p?.dir > 0 ? 1 : -1)));
      drawMap();
    }),
  ];
  lastWeek = null;
  request();
}

export function update(snap) {
  if (!el || !snap || snap.week === lastWeek) return;
  lastWeek = snap.week;
  dirty = true;
  request();
}

export function unmount() {
  for (const f of offs) f?.();
  offs = []; closeMenu();
  if (el) el.innerHTML = '';
  el = null; C = null; reply = null; pending = false;
}
