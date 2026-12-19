// Freight screen (17 Dec 2026, Raymond: "a freight screen" for where freight turns goods away). A side panel beside the
// map (V3 nation-panel shape: head plate, tabs Bottlenecks / Routes / Debug, rows that unfold), which shows the Freight bottlenecks mode while it is open. Data: the worker's `overlay bottlenecks` reply
// (worker/overlays.js: per state and cause the goods turned away a week, the levels to build, levels already coming, room
// left under the level limit, idle levels) and its legs over capacity. Every row of the player's own states has Build N
// and +1 buttons (ui/kit/directbuild.js data-build-direct: the order goes straight into the construction queue).
//
//   freightModel(reply, me, stateNation) -> { rows, totals, legs, other } (pure; tests)
//   freightHtml(model, tables) -> HTML (pure; tests)
//   debugHtml(on, pending) -> the debug switch for free transport (command debug_free_freight; legs.freeFreight)

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { num } from '../kit/fmt.js';
import { stateLink } from '../kit/pricetip.js';
import { vpState, vpTile, vpHead, vpTabs, vpStrip, vpRow, vpSorted, vpBind, vpEmpty, vpCss } from '../kit/vpanel.js';

export const id = 'freight';

const CAUSE = {
  port: { icon: 'ship', word: 'Port full', help: 'More goods were ordered through the port than its levels can handle (40 a level a week).' },
  shipping: { icon: 'ship', word: 'Shipping short', help: 'Not enough shipping for sale in the state for the sea legs that start there.' },
  haulage: { icon: 'wagon', word: 'Haulage short', help: 'Not enough haulage for sale in the state for the road, river and canal legs that start there.' },
  railfreight: { icon: 'rail', word: 'Rail freight short', help: 'Not enough rail freight for sale on the railways that serve the state.' },
};

/** freightModel(reply, me, stateNation) -> the screen's rows: own states' needs, most goods turned away first. */
export function freightModel(reply, me, stateNation = []) {
  const rows = [], totals = { haulage: 0, railfreight: 0, shipping: 0, port: 0, all: 0 };
  let other = 0;
  for (let s = 0; s < (reply?.states?.length ?? 0); s++) {
    const st = reply.states[s];
    for (const n of st?.needs ?? []) {
      if (stateNation[s] !== me) { other += n.goods; continue; }
      rows.push(n);
      totals[n.kind] = (totals[n.kind] ?? 0) + n.goods; totals.all += n.goods;
    }
  }
  rows.sort((a, b) => b.goods - a.goods || String(a.state).localeCompare(String(b.state)));
  const legs = (reply?.legs ?? []).filter((l) => stateNation[l.from] === me || stateNation[l.to] === me).sort((a, b) => b.used - a.used);
  return { rows, totals, legs, other };
}

const lvl = (n) => `level${n === 1 ? '' : 's'}`;

// The row's Build column is the action itself: Build N without unfolding (a click on a button does not fold the row, vpanel SKIP).
function rowBuild(n) {
  if (n.levels > 0) return `<button type="button" class="fr-b fr-rb" data-build-direct="${esc(JSON.stringify({ type: n.build, state: n.state, size: n.levels }))}" title="${esc(`Queue ${n.levels} ${n.buildName} ${lvl(n.levels)} in ${n.name}`)}">${icon('crane', { size: 12 })}+${esc(String(n.levels))}</button>`;
  if (n.blocked > 0) return `<span class="fr-dim" title="${esc(`${n.buildName} is at its level limit in ${n.name}`)}">${icon('lock', { size: 14 })}</span>`;
  return `<span class="fr-ok" title="${esc(`Enough ${n.buildName} levels are coming in ${n.name}`)}">${icon('check', { size: 14 })}</span>`;
}

// The fold keeps the finer step (+1) and says in words why there is no button.
function buildCell(n) {
  if (n.levels > 1) return `<button type="button" class="fr-b fr-one" data-build-direct="${esc(JSON.stringify({ type: n.build, state: n.state }))}" title="${esc(`Queue one ${n.buildName} level in ${n.name}`)}">${icon('crane', { size: 13 })}Build 1 only</button>`;
  if (n.levels > 0) return '';
  if (n.blocked > 0) return `<span class="fr-dim" title="${esc(`${n.buildName} is at its level limit in ${n.name}`)}">${icon('lock', { size: 13 })}no room</span>`;
  return `<span class="fr-ok">${icon('check', { size: 13 })}enough coming</span>`;
}

/** debugHtml(on, pending) -> the free-transport debug switch. pending: the value sent, not yet applied (null: none). */
export function debugHtml(on, pending = null) {
  const want = pending ?? on;
  const state = pending != null && pending !== on ? `turns ${pending ? 'on' : 'off'} next week` : (on ? 'ON' : 'off');
  return `<div class="fr-dbg${on ? ' on' : ''}" title="Debug, for testing prices: every route ships with no freight cost and no capacity limit at ports, rivers, canals and railways. Paths and travel times stay the same.">`
    + `<label>${icon('warning', { size: 14 })}<b>Debug:</b> free transport, unlimited capacity `
    + `<input type="checkbox" data-free-freight${want ? ' checked' : ''}></label> <span class="fr-dbg-s">${esc(state)}</span></div>`;
}

/** eventsHtml(off, pending) -> the debug switch that turns political events off (command debug_political_events).
 *  off: null when the world has no politics (no switch). pending: the value sent, not yet applied (null: none). */
export function eventsHtml(off, pending = null) {
  if (off == null) return '';
  const want = pending ?? off;
  const state = pending != null && pending !== off ? `turns ${pending ? 'off' : 'on'} next week` : (off ? 'events OFF' : 'events on');
  return `<div class="fr-dbg${off ? ' on' : ''}" title="Debug, for testing prices: no political events (strikes, event cards and their effects), no money events (boom, bank run, panic, hard times, gold drain), no tariff-war card (the tariff war itself still runs), no harvest cards (the weather still changes the harvest), no defiant actions by interest groups, no revolutions, in every nation. Turning them off also ends any strike or event effect running now. Unrest, moods, laws and campaigns still run, and so do the debt-default card and other nations' diplomatic offers.">`
    + `<label>${icon('warning', { size: 14 })}<b>Debug:</b> political events off `
    + `<input type="checkbox" data-events-off${want ? ' checked' : ''}></label> <span class="fr-dbg-s">${esc(state)}</span></div>`;
}

const TABS = [{ id: 'bottlenecks', label: 'Bottlenecks' }, { id: 'routes', label: 'Routes' }, { id: 'debug', label: 'Debug' }];
let ST = vpState('bottlenecks');
const ORDER = ['port', 'haulage', 'railfreight', 'shipping'];

/** plateHtml(m) -> the head plate: goods turned away a week (the one big figure), then the causes as tiles. */
function plateHtml(m) {
  const cause = (k) => CAUSE[k] ?? { icon: 'info', word: k, help: '' };
  const tiles = ORDER.filter((k) => m.totals[k] >= 0.5).slice(0, 4)
    .map((k) => vpTile(cause(k).icon, esc(num(m.totals[k], 0)), esc(cause(k).word), cause(k).help));
  const other = m.other >= 0.5 ? ` Other nations' states turn away ${num(m.other, 0)} more goods a week (you cannot build there).` : '';
  return vpHead({ ic: m.totals.all >= 0.5 ? 'wagon' : 'check', big: esc(num(m.totals.all, 0)), label: m.totals.all >= 0.5 ? 'goods turned away a week' : 'nothing turned away for lack of freight',
    tip: `Goods your states turn away for lack of freight, recent weekly average. A Build order goes straight into the construction queue; next week it shows under Coming.${other}` }, tiles);
}

function bottlenecksHtml(m, tables, st) {
  const cause = (k) => CAUSE[k] ?? { icon: 'info', word: k, help: '' };
  if (!m.rows.length) return vpEmpty(`${icon('check')}None of your states turns goods away for lack of freight.`);
  const rows = m.rows.map((n) => ({ n, id: `${n.state}:${n.kind}` }));
  const body = vpSorted(rows, 'freight', st, { name: (x) => x.n.name, goods: (x) => x.n.goods, cause: (x) => ORDER.indexOf(x.n.kind), build: (x) => x.n.levels }).map(({ n, id }) => {
    const c = cause(n.kind);
    const room = n.room == null ? 'no limit' : esc(num(n.room, 0));
    const note = [n.blocked > 0 && n.levels > 0 ? `room for ${n.levels} only; ${n.blocked} more needed` : '', n.idle > 0 ? `${n.idle} idle ${lvl(n.idle)}: staff first` : ''].filter(Boolean).join(' · ');
    return vpRow(st, { id, name: stateLink(n.state, n.name), tip: `${n.name}: ${c.word}`,
      cols: [`<b>${esc(num(n.goods, 0))}</b>`, `<span title="${esc(`${c.word}. ${c.help}`)}">${icon(c.icon, { size: 14 })}</span>`, rowBuild(n)],
      more: `<div class="vp-kv" title="${esc(c.help)}">${icon(c.icon, { size: 14 })}<span class="k">Cause</span>${esc(c.word)}</div>`
        + (n.kind !== 'port' && n.short >= 0.5 ? `<div class="vp-kv"><span class="k">Short by</span>${esc(num(n.short, 0))} freight a week</div>` : '')
        + `<div class="vp-kv"><span class="k">To build</span>${icon('crane', { size: 13 })}${n.levels > 0 ? `+${esc(String(n.levels))}` : '—'} ${esc(n.buildName)}</div>`
        + `<div class="vp-kv" title="levels of this type already being built or queued in the state"><span class="k">Coming</span>${n.coming > 0 ? esc(String(n.coming)) : '—'}</div>`
        + `<div class="vp-kv" title="levels this type may still add in the state (level limit)"><span class="k">Room</span>${room}</div>`
        + (note ? `<div class="fr-warn">${icon('warning', { size: 13 })}${esc(note)}</div>` : '')
        + (buildCell(n) ? `<div class="vp-acts fr-act">${buildCell(n)}</div>` : '') });
  }).join('');
  return vpStrip('freight', [{ key: 'name', label: 'State', num: false }, { key: 'goods', label: 'Turned away', tip: 'Goods turned away a week, recent average' }, { key: 'cause', label: 'Cause', num: false }, { key: 'build', label: 'Build', tip: 'Levels to build' }], st) + body;
}

function legsHtml(m, tables, st) {
  if (!m.legs.length) return vpEmpty(`${icon('check')}No route is over capacity.`);
  const nm = (s) => tables?.states?.rows?.[s]?.name ?? String(s);
  const sid = (s) => tables?.states?.rows?.[s]?.id ?? String(s);
  const rows = m.legs.slice(0, 10).map((l, i) => ({ l, i, id: `leg:${l.from}:${l.to}` }));
  const body = vpSorted(rows, 'legs', st, { name: (x) => `${nm(x.l.from)} ${nm(x.l.to)}`, used: (x) => x.l.used }).map(({ l, id }) => vpRow(st, { id,
    ic: 'rail', name: `${stateLink(sid(l.from), nm(l.from))} – ${stateLink(sid(l.to), nm(l.to))}`, tip: 'A route over capacity: the rest goes by road, at a higher cost',
    cols: [`<b>${esc(num(l.used, 0))}</b>`],
    more: `<div class="vp-kv">${esc((l.modes ?? []).join(', '))} full, ${esc(num(l.used, 0))} a week sent by road instead</div>`
      + `<div class="vp-acts"><button type="button" class="fr-b" data-build-direct="${esc(JSON.stringify({ type: 'railway', state: sid(l.from) }))}" title="Queue one railway track level from ${esc(nm(l.from))}">${icon('crane', { size: 13 })}${(l.modes ?? []).includes('rail') ? 'More track' : 'Build railway'}</button></div>` })).join('');
  return vpStrip('legs', [{ key: 'name', label: 'Route', num: false }, { key: 'used', label: 'By road', tip: 'Goods a week sent by road instead' }], st) + body;
}

/** freightHtml(m, tables, st, debug) -> the screen body: head plate, tabs, then the open tab. st = fold / unfold / sort state (vpState). */
export function freightHtml(m, tables, st = ST, debug = '') {
  const body = st.tab === 'routes' ? legsHtml(m, tables, st) : st.tab === 'debug' ? `<div class="fr-dbgs">${debug}</div>` : bottlenecksHtml(m, tables, st);
  return `${plateHtml(m)}${vpTabs(TABS, st.tab)}${body}`;
}

const CSS = `
.fr { display: flex; flex-direction: column; gap: 4px; } .fr h2 { margin: 0; font-size: 18px; display: flex; gap: 8px; align-items: center; }
.fr-b { display: inline-flex; gap: 4px; align-items: center; font: inherit; font-size: 12px; padding: 2px 8px; border: 1px solid var(--gold); border-radius: 5px; background: color-mix(in srgb, var(--gold) 18%, transparent); color: inherit; cursor: pointer; }
.fr-rb { padding: 1px 6px; justify-self: end; font-weight: 600; } .fr-b:hover { background: color-mix(in srgb, var(--gold) 35%, transparent); } .fr-b.built { outline: 2px solid var(--pos); }
.fr-dim { color: var(--dim, #8a8a8a); } .fr-warn { color: var(--warn); display: flex; gap: 4px; align-items: center; } .fr-ok { color: var(--pos); }
.fr-dbgs { display: flex; flex-direction: column; gap: 8px; margin-top: 6px; }
.fr-dbg { display: flex; align-items: center; gap: 8px; font-size: 12.5px; border: 1px dashed var(--warn); border-radius: 5px; padding: 3px 8px; flex-wrap: wrap; }
.fr-dbg label { display: inline-flex; gap: 5px; align-items: center; cursor: pointer; } .fr-dbg.on { background: color-mix(in srgb, var(--warn) 18%, transparent); } .fr-dbg-s { color: var(--dim, #8a8a8a); }
`;
function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('css-freight')) return;
  const s = document.createElement('style'); s.id = 'css-freight'; s.textContent = CSS; document.head.append(s);
  vpCss('css-vp-freight');
}

let el = null, C = null, reply = null, lastWeek = null, loading = false, pendingFree = null, pendingOff = null, unbind = null;

function render() {
  if (!el || !C) return;
  if (!reply) { el.innerHTML = `<section class="fr" data-screen="freight"><p class="vp-empty">${icon('timer')}Measuring freight…</p></section>`; return; }
  if (reply.error) { el.innerHTML = `<section class="fr" data-screen="freight"><p class="vp-empty">${icon('warning')}${esc(reply.error)}</p></section>`; return; }
  const m = freightModel(reply, C.me, C.store.static?.stateNation ?? []);
  const on = reply.freeFreight === true;
  if (pendingFree === on) pendingFree = null;
  const off = reply.eventsOff ?? null;
  if (pendingOff === off) pendingOff = null;
  el.innerHTML = `<section class="fr" data-screen="freight"><h2>${icon('wagon', { size: 20 })}Freight</h2>${freightHtml(m, C.tables, ST, `${debugHtml(on, pendingFree)}${eventsHtml(off, pendingOff)}`)}</section>`;
}

async function load() {
  if (!C || loading) return;
  loading = true;
  try { reply = await C.detail('overlay', 'bottlenecks', {}); } catch (e) { reply = { error: e.message }; } finally { loading = false; }
  render();
}

export function mount(target, ctx) {
  injectCss();
  el = document.createElement('div');   // our own root: listeners go with it on unmount (#screen is shared)
  target.append(el);
  ST = vpState('bottlenecks');
  unbind = vpBind(el, ST, render);
  el.addEventListener('change', (e) => {
    const ev = e.target.closest?.('[data-events-off]');
    if (ev && C) {
      pendingOff = ev.checked;
      C.send({ kind: 'debug_political_events', args: { off: ev.checked } });
      render();
      return;
    }
    const box = e.target.closest?.('[data-free-freight]');
    if (!box || !C) return;
    pendingFree = box.checked;
    C.send({ kind: 'debug_free_freight', args: { on: box.checked } });
    render();
  });
  C = ctx; reply = null; lastWeek = ctx.store.week;
  render();
  load();
}

export function update(snap) {
  if (!el || !snap || snap.week === lastWeek) return;
  lastWeek = snap.week;
  load();
}

export function unmount() { unbind?.(); unbind = null; el?.remove(); el = null; C = null; reply = null; pendingFree = null; }
