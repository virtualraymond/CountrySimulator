// Freight screen (17 Dec 2026, Raymond: "a freight screen" for where freight turns goods away). A wide panel beside the
// map, which shows the Freight bottlenecks mode while it is open. Data: the worker's `overlay bottlenecks` reply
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

function buildCell(n) {
  if (n.levels > 0) {
    const big = `<button type="button" class="fr-b" data-build-direct="${esc(JSON.stringify({ type: n.build, state: n.state, size: n.levels }))}" title="${esc(`Queue ${n.levels} ${n.buildName} ${lvl(n.levels)} in ${n.name}`)}">${icon('crane', { size: 14 })}Build ${esc(String(n.levels))}</button>`;
    const one = n.levels > 1 ? `<button type="button" class="fr-b fr-one" data-build-direct="${esc(JSON.stringify({ type: n.build, state: n.state }))}" title="${esc(`Queue one ${n.buildName} level in ${n.name}`)}">+1</button>` : '';
    return big + one;
  }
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
  return `<div class="fr-dbg${off ? ' on' : ''}" title="Debug, for testing prices: no political events (strikes, event cards and their effects), no harvest cards (the weather still changes the harvest), no defiant actions by interest groups, no revolutions, in every nation. Turning them off also ends any strike or event effect running now. Unrest, moods, laws and campaigns still run, and so do the bank, debt and diplomacy cards.">`
    + `<label>${icon('warning', { size: 14 })}<b>Debug:</b> political events off `
    + `<input type="checkbox" data-events-off${want ? ' checked' : ''}></label> <span class="fr-dbg-s">${esc(state)}</span></div>`;
}

/** freightHtml(model, tables) -> the screen body. */
export function freightHtml(m, tables) {
  const cause = (k) => CAUSE[k] ?? { icon: 'info', word: k, help: '' };
  const chips = ['port', 'haulage', 'railfreight', 'shipping'].filter((k) => m.totals[k] >= 0.5)
    .map((k) => `<span class="fr-chip" title="${esc(cause(k).help)}">${icon(cause(k).icon, { size: 14 })}${esc(cause(k).word)} <b class="num">${esc(num(m.totals[k], 0))}</b></span>`).join('');
  const head = `<div class="fr-h"><h2>${icon('wagon', { size: 22 })}Freight</h2>`
    + `<p class="fr-sum">${m.totals.all >= 0.5
      ? `Your states turn away <b class="num">${esc(num(m.totals.all, 0))}</b> goods a week for lack of freight (recent average). ${chips}`
      : `${icon('check')}None of your states turns goods away for lack of freight.`}</p></div>`;
  if (!m.rows.length) return `${head}${legsHtml(m, tables)}`;
  const body = m.rows.map((n) => {
    const c = cause(n.kind);
    const short = n.kind !== 'port' && n.short >= 0.5 ? `<small class="fr-dim">${esc(num(n.short, 0))} freight a week short</small>` : '';
    const room = n.room == null ? '<span class="fr-dim">no limit</span>' : `${esc(num(n.room, 0))}`;
    const note = [n.blocked > 0 && n.levels > 0 ? `room for ${n.levels} only; ${n.blocked} more needed` : '', n.idle > 0 ? `${n.idle} idle ${lvl(n.idle)}: staff first` : ''].filter(Boolean).join(' · ');
    return `<tr><td>${stateLink(n.state, n.name)}</td>`
      + `<td title="${esc(c.help)}">${icon(c.icon, { size: 14 })}${esc(c.word)}</td>`
      + `<td class="num"><b>${esc(num(n.goods, 0))}</b></td>`
      + `<td>${icon('crane', { size: 13 })}<b>${n.levels > 0 ? `+${esc(String(n.levels))}` : '—'}</b> ${esc(n.buildName)}${short ? `<br>${short}` : ''}${note ? `<br><small class="fr-warn">${esc(note)}</small>` : ''}</td>`
      + `<td class="num">${n.coming > 0 ? esc(String(n.coming)) : '<span class="fr-dim">—</span>'}</td>`
      + `<td class="num">${room}</td>`
      + `<td class="fr-act">${buildCell(n)}</td></tr>`;
  }).join('');
  const table = `<table class="fr-t"><thead><tr><th>State</th><th>Cause</th><th class="num" title="goods turned away a week, recent average">Goods turned away a wk</th>`
    + `<th>To build</th><th class="num" title="levels of this type already being built or queued in the state">Coming</th><th class="num" title="levels this type may still add in the state (level limit)">Room</th><th></th></tr></thead><tbody>${body}</tbody></table>`;
  return `${head}${table}${legsHtml(m, tables)}`
    + `<p class="fr-foot">${icon('info', { size: 13 })}A Build order goes straight into the construction queue; next week it shows under Coming and the row stops asking for it.`
    + `${m.other >= 0.5 ? ` Other nations' states turn away ${esc(num(m.other, 0))} more goods a week (you cannot build there).` : ''}</p>`;
}

function legsHtml(m, tables) {
  if (!m.legs.length) return '';
  const nm = (s) => tables?.states?.rows?.[s]?.name ?? String(s);
  const sid = (s) => tables?.states?.rows?.[s]?.id ?? String(s);
  const rows = m.legs.slice(0, 10).map((l) => `<li>${icon('rail', { size: 14 })}${stateLink(sid(l.from), nm(l.from))} – ${stateLink(sid(l.to), nm(l.to))}: `
    + `${esc((l.modes ?? []).join(', '))} full, <b class="num">${esc(num(l.used, 0))}</b> a week sent by road instead`
    + ` <button type="button" class="fr-b" data-build-direct="${esc(JSON.stringify({ type: 'railway', state: sid(l.from) }))}" title="Queue one railway track level from ${esc(nm(l.from))}">${icon('crane', { size: 13 })}${(l.modes ?? []).includes('rail') ? 'More track' : 'Build railway'}</button></li>`).join('');
  return `<h3 class="fr-sub">${icon('rail')}Routes over capacity (the rest goes by road, at a higher cost)</h3><ul class="fr-legs">${rows}</ul>`;
}

const CSS = `
.fr { display: flex; flex-direction: column; gap: 8px; }
.fr-h h2 { margin: 0; font-size: 22px; font-family: Georgia, serif; display: flex; gap: 8px; align-items: center; }
.fr-sum { margin: 4px 0 0; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.fr-chip { display: inline-flex; gap: 4px; align-items: center; border: 1px solid var(--line); border-radius: 12px; padding: 1px 8px; font-size: 12.5px; }
.fr-t { width: 100%; border-collapse: collapse; font-size: 13px; }
.fr-t th { text-align: left; font-weight: 600; border-bottom: 1px solid var(--line); padding: 4px 6px; font-size: 12px; }
.fr-t td { border-bottom: 1px solid color-mix(in srgb, var(--line) 50%, transparent); padding: 4px 6px; vertical-align: top; }
.fr-t .num { text-align: right; }
.fr-act { white-space: nowrap; }
.fr-b { display: inline-flex; gap: 4px; align-items: center; font: inherit; font-size: 12px; padding: 2px 8px; border: 1px solid var(--gold); border-radius: 5px; background: color-mix(in srgb, var(--gold) 18%, transparent); color: inherit; cursor: pointer; margin-left: 4px; }
.fr-b:hover { background: color-mix(in srgb, var(--gold) 35%, transparent); }
.fr-b.built { outline: 2px solid var(--pos); }
.fr-dim { color: var(--dim, #8a8a8a); }
.fr-warn { color: var(--warn); }
.fr-ok { color: var(--pos); }
.fr-sub { margin: 8px 0 2px; font-size: 15px; display: flex; gap: 6px; align-items: center; font-family: Georgia, serif; }
.fr-legs { margin: 0; padding-left: 4px; list-style: none; font-size: 13px; display: flex; flex-direction: column; gap: 3px; }
.fr-dbgs { display: flex; flex-wrap: wrap; gap: 8px; }
.fr-dbg { display: flex; align-items: center; gap: 8px; font-size: 12.5px; border: 1px dashed var(--warn); border-radius: 5px; padding: 3px 8px; }
.fr-dbg label { display: inline-flex; gap: 5px; align-items: center; cursor: pointer; }
.fr-dbg.on { background: color-mix(in srgb, var(--warn) 18%, transparent); }
.fr-dbg-s { color: var(--dim, #8a8a8a); }
.fr-foot { font-size: 12px; color: var(--dim, #8a8a8a); margin: 6px 0 0; }
`;
function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('css-freight')) return;
  const s = document.createElement('style'); s.id = 'css-freight'; s.textContent = CSS; document.head.append(s);
}

let el = null, C = null, reply = null, lastWeek = null, loading = false, pendingFree = null, pendingOff = null;

function render() {
  if (!el || !C) return;
  if (!reply) { el.innerHTML = `<section class="fr" data-screen="freight"><p>${icon('timer')}Measuring freight…</p></section>`; return; }
  if (reply.error) { el.innerHTML = `<section class="fr" data-screen="freight"><p>${icon('warning')}${esc(reply.error)}</p></section>`; return; }
  const m = freightModel(reply, C.me, C.store.static?.stateNation ?? []);
  const on = reply.freeFreight === true;
  if (pendingFree === on) pendingFree = null;
  const off = reply.eventsOff ?? null;
  if (pendingOff === off) pendingOff = null;
  el.innerHTML = `<section class="fr" data-screen="freight"><div class="fr-dbgs">${debugHtml(on, pendingFree)}${eventsHtml(off, pendingOff)}</div>${freightHtml(m, C.tables)}</section>`;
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

export function unmount() { el?.remove(); el = null; C = null; reply = null; pendingFree = null; }
