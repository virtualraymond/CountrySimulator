// Movements tab of the Politics screen: the nation's political movements and its Authority (core/politics/movements.js,
// authority.js; data: detail 'movements', worker/explain/movements.js). Per movement: icon, name, status (quiet / agitating /
// obstinate / revolutionary), Support with its arrow against last month, the Activism bar with the 25 / 50 / 75% marks and
// its target, revolution progress, the interest groups it backs and influences, the laws it wants, and Bolster / Suppress /
// Cancel (200 Authority each; disabled with the reason beside them). Numbers carry data-explain: the tooltip's lines add up.
// Colour is never alone: green good, red bad, amber warning, always with an arrow, icon or word.

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { chip } from '../kit/chips.js';
import { pctBar } from '../kit/bar.js';
import { pct } from '../kit/fmt.js';

export const id = 'movements';

export const ICON = { royalist_absolutist: 'crown', royalist_constitutional: 'crown', labor: 'worker', socialist: 'flag', anarchist: 'unrest', communist: 'flag',
  fascist: 'shield', corporatist: 'bank', liberal: 'scales', radical: 'flame', nihilist: 'warning', positivist: 'book', land_reform: 'grain',
  feminist: 'people', reactionary: 'lock', modernizer: 'tech' };
const STATUS = { quiet: ['neutral', 'check', 'Quiet'], agitating: ['info', 'info', 'Agitating'], obstinate: ['warn', 'warning', 'Obstinate'], revolutionary: ['neg', 'alert', 'Revolutionary'] };

let el = null, ctxRef = null, onClick = null, view = null, busy = false, lastWeek = -99;

/** arrow(now, prev, upIsGood) -> toned ▲ / ▼ chip with the change in points since last month, or '' when it did not move. */
export function arrow(now, prev, upIsGood) {
  const d = now - prev;
  if (!(Math.abs(d) >= 0.0005)) return '';
  const up = d > 0, good = up === upIsGood;
  return chip(good ? 'pos' : 'neg', `${(Math.abs(d) * 100).toFixed(1)} pts`, { sign: up ? '▲' : '▼', title: 'since last month' });
}

const lawChip = (l, good) => `<span class="mv-law ${good ? 'ok' : 'bad'}" title="${esc(good ? 'approves' : 'disapproves')}">${icon(good ? 'check' : 'cross')}${esc(l.name)}</span>`;

/** movementCard(m, auth) -> html of one movement. Pure (tests). */
export function movementCard(m, auth) {
  const [tk, ti, tw] = STATUS[m.status] ?? STATUS.quiet;
  const act = m.action ? chip('info', m.action === 'bolster' ? 'Bolstered' : 'Suppressed', { icon: 'lock' }) : '';
  const btn = (k, label) => { const a = m.actions[k]; return `<button type="button" class="mv-b" data-mv="${esc(k)}" data-id="${m.id}"${a.ok ? '' : ' disabled'} title="${esc(a.ok ? `${label} for ${auth.cost} Authority` : a.why ?? '')}">${label} <small>${auth.cost}</small></button>`; };
  const why = [!m.action && !m.actions.bolster.ok ? m.actions.bolster.why : null].filter(Boolean)[0];
  const rev = m.revolution ? `<p class="mv-rev">${icon('alert')} Organising a revolution: <b>${pct(m.revolution.progress)}</b> <span class="pb-wrap">${pctBar(m.revolution.progress)}</span></p>` : '';
  const marks = [0.25, 0.5, 0.75];
  return `<article class="mv-card" data-mvid="${m.id}">`
    + `<header>${icon(ICON[m.typeId] ?? 'people', { size: 28 })}<h4>${esc(m.name)}</h4>${chip(tk, tw, { icon: ti })}${act}</header>`
    + `<div class="mv-row"><span>Support</span><b class="ex" data-explain="${esc(m.explain.support)}" tabindex="0">${pct(m.support)}</b>${arrow(m.support, m.supportPrev, true)}`
    + `<small class="mv-pop">${pct(m.popular)} of the people, ${pct(m.strength)} of the political weight</small></div>`
    + `<div class="mv-row"><span>Activism</span><b class="ex" data-explain="${esc(m.explain.activism)}" tabindex="0">${pct(m.activism)}</b>${arrow(m.activism, m.activismPrev, false)}`
    + `<span class="mv-bar" title="marks at 25% (agitating), 50% (obstinate), 75% (revolutionary)">${pctBar(m.activism, { marks })}<i class="mv-tg" style="left:${Math.min(100, m.target * 100).toFixed(1)}%" title="target ${pct(m.target)}"></i></span>`
    + `<small>heading for ${pct(m.target)}</small></div>`
    + rev
    + `<p class="mv-ig">${icon('interests')} Backed by <b>${esc(m.supports.join(', ') || 'no interest group')}</b>${m.influences.length ? `; presses on <b>${esc(m.influences.join(', '))}</b>` : ''}</p>`
    + `<p class="mv-laws">${m.wants.approve.map((l) => lawChip(l, true)).join('')}${m.wants.disapprove.map((l) => lawChip(l, false)).join('')}</p>`
    + `<footer>${btn('bolster', 'Bolster')}${btn('suppress', 'Suppress')}${m.action ? btn('cancel', 'Cancel') : ''}${why ? `<small class="mv-why">${icon('warning')} ${esc(why)}</small>` : ''}</footer>`
    + `</article>`;
}

/** authorityHtml(v) -> the Authority readout (capacity, held, free) with its explain tooltip. */
export function authorityHtml(v) {
  const a = v.authority, low = a.free < a.cost;
  return `<section class="mv-auth"><span class="ex" data-explain="${esc(a.explain)}" tabindex="0">${icon('crown')} Authority <b>${Math.round(a.free)}</b> free of ${Math.round(a.capacity)}</span>`
    + `<span>${Math.round(a.usage)} held by ${Math.round(a.usage / a.cost)} action${a.usage / a.cost === 1 ? '' : 's'}</span>`
    + (low ? chip('warn', `under ${a.cost}: no new action`, { icon: 'warning' }) : '')
    + (v.press.available ? '' : chip('neg', 'Protected Speech: no bolstering or suppressing', { icon: 'lock' })) + `</section>`;
}

export function movementsHtml(v) {
  if (v?.error) return `<p class="mv-none">Movements could not be read: ${esc(v.error)}</p>`;
  if (!v) return '<p class="mv-none">No political movements in this game.</p>';
  const list = v.movements.length ? v.movements.map((m) => movementCard(m, v.authority)).join('') : '<p class="mv-none">No movement has formed yet. Society techs (Democracy, Egalitarianism, Labor Movement, Socialism, ...) let them organise.</p>';
  return `${authorityHtml(v)}<div class="mv-list">${list}</div>`;
}

export const CSS = `.scr-mv{padding:10px 14px}.mv-auth{display:flex;gap:16px;align-items:center;flex-wrap:wrap;padding:8px 10px;margin-bottom:10px;border:1px solid var(--line,#3a3a3a);border-radius:3px}
.mv-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(360px,1fr));gap:10px}.mv-card{border:1px solid var(--line,#3a3a3a);border-radius:3px;padding:8px 10px;background:var(--row,transparent)}
.mv-card header{display:flex;align-items:center;gap:8px}.mv-card h4{margin:0;flex:1;font:600 17px/1.2 var(--serif)}.mv-row{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;margin:4px 0}.mv-row>*{flex:none}.mv-row>small{white-space:nowrap}.mv-row>small.mv-pop{flex:1 1 160px;white-space:normal}
.mv-row>span:first-child{width:62px;color:var(--dim)}.mv-bar{position:relative;display:inline-block;width:110px}.mv-bar .pb{width:110px}.mv-tg{position:absolute;top:-3px;width:0;height:14px;border-left:2px dashed var(--info)}
.mv-law{display:inline-flex;gap:3px;align-items:center;margin-right:8px;font-size:12.5px}.mv-law.ok{color:var(--pos)}.mv-law.bad{color:var(--neg)}
.mv-card footer{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:6px}.mv-b[disabled]{opacity:.5;cursor:not-allowed}.mv-why{color:var(--warn)}.mv-rev{color:var(--neg);margin:4px 0}
.mv-none{color:var(--dim);padding:12px}`;

function fetch(ctx, force = false) {
  const wk = ctx.store?.week ?? 0;
  if (busy || (!force && wk === lastWeek)) return;
  busy = true; lastWeek = wk;
  ctx.detail('movements').then((v) => { view = v; }).catch((e) => { view = { error: e.message }; }).finally(() => { busy = false; if (el) draw(); });
}
function draw() { if (el) el.querySelector('.scr-mv').innerHTML = movementsHtml(view); }

export function mount(target, ctx) {
  el = target; ctxRef = ctx; view = null; lastWeek = -99;
  el.innerHTML = `<style>${CSS}</style><section class="scr-mv"></section>`;
  onClick = (e) => {
    const b = e.target.closest('[data-mv]');
    if (!b || b.disabled || !ctxRef) return;
    ctxRef.send({ kind: `movement_${b.dataset.mv === 'cancel' ? 'cancel_action' : b.dataset.mv}`, args: { movement: Number(b.dataset.id) } });
    setTimeout(() => fetch(ctxRef, true), 300);                              // the order runs at the next tick: read the answer again
  };
  el.addEventListener('click', onClick);
  fetch(ctx, true);
}
export function update(snap, ctx) { if (!el) return; ctxRef = ctx; fetch(ctx); }
export function unmount() { if (el && onClick) el.removeEventListener('click', onClick); if (el) el.innerHTML = ''; el = null; ctxRef = null; onClick = null; view = null; }
export const captureVisit = () => ({});
export const restoreVisit = () => {};
