// The page of a building still being built (Victoria 3's "0+1" building page): a building has no record until its first level
// is finished, so this page reads its construction from the construction queue (worker/works-queue.js) by type and state.
// Header and level control as on bpage.js; Construction lists each project with its progress, what holds it and Cancel;
// Process says nothing runs yet. When the first level is finished it opens the building's own page.
import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { money, num, pct, ok, MINUS } from '../kit/fmt.js';
import { goodName, stateName } from '../kit/pricetip.js';
import { siteCancelButton, cancelSite } from '../kit/sitecancel.js';
import { buildingAt } from '../kit/buildlink.js';
import { headerHtml, TABS, injectCss } from './bpage.js';
import { typeName } from './bmodel.js';
import { WAIT_SHORT, WAIT_WHY } from './works.js';

/** newArg(type, state) -> args.building of a link to a building still being built: 'new:<type>@<state id>'. */
export const newArg = (type, state) => `new:${type}@${state}`;

/** parseNew(a) -> { type, state } from 'new:<type>@<state id>', else null. */
export function parseNew(a) {
  const m = /^new:([^@]+)@(.+)$/.exec(String(a ?? ''));
  return m ? { type: m[1], state: m[2] } : null;
}

/** projectsOf(q, type, state) -> { sites, queued: [{ ...x, k }], levels } this building's projects in the queue reply q. */
export function projectsOf(q, type, state) {
  const sites = (q?.sites ?? []).filter((s) => s.type === type && s.state === state);
  const queued = (q?.queue ?? []).map((x, k) => ({ ...x, k })).filter((x) => x.type === type && x.state === state);
  const levels = [...sites, ...queued].reduce((a, x) => a + (ok(x.size) ? x.size : 0), 0);
  return { sites, queued, levels };
}

const PAYER = { treasury: 'Government (treasury)', owners: 'Private owners', bank: 'The bank (foreclosed)' };

/** statusOf(tables, s) -> { text, bad, tip } of a project under way, as the construction queue shows it. */
function statusOf(tables, s) {
  const shorts = (s.shortages ?? []).map((g) => goodName(tables, g)), needs = (s.needs ?? []).map((g) => goodName(tables, g));
  const m = shorts.length ? shorts : needs;
  if (!s.waiting && (s.stalled || m.length)) return { bad: true, text: m.length ? `Waiting for materials: ${m.join(', ')}` : 'Stalled: work has stopped' };
  if (s.waiting) return { bad: false, text: 'Waiting for construction points: the projects above it used every point the nation made' };
  return { bad: false, text: `${s.weeksLeft != null ? `About ${num(s.weeksLeft)} weeks left` : 'Under way'}${s.cp ? ` · ${num(s.cp.got, 1)} construction points this week` : ''}` };
}

function siteHtml(tables, s, busy) {
  const f = s.work == null ? 0 : Math.max(0, Math.min(1, s.work)), st = statusOf(tables, s);
  const lv = s.size > 1 ? `${num(s.size)} levels, each its own construction: the bar is the level at the front` : 'One level';
  const cost = s.cost ? `<span class="bn-cost" title="Paid since it started · paid this week · still to pay at today's prices">${icon('money', { size: 13 })}${esc(money(s.cost.paid))} paid · ${esc(money(s.cost.week))} this week · ${esc(money(s.cost.left))} to go</span>` : '';
  return `<li class="bn-r${st.bad ? ' bad' : ''}"><span class="bn-bar" title="${esc(`${lv}. ${pct(f)} built`)}"><i style="width:${(f * 100).toFixed(1)}%"></i><b>${esc(pct(f))} built${s.size > 1 ? ` · ×${num(s.size)}` : ''}</b></span>`
    + `<span class="bn-st">${icon(st.bad ? 'warning' : 'crane', { size: 13 })}${esc(st.text)}</span>`
    + `<span class="bn-pay">${esc(PAYER[s.cost?.payer] ?? (s.public ? PAYER.treasury : PAYER.owners))}</span>${cost}`
    + `<span class="bn-ctl">${s.public ? siteCancelButton(s, busy) : `<small title="Private owners fund it: only they can stop it">Owners' project</small>`}</span></li>`;
}

function queuedHtml(x, n, busy) {
  const why = x.why ? WAIT_WHY[x.why] ?? '' : 'It starts when construction points and the budget reach it.';
  return `<li class="bn-r wait"><span class="bn-bar"><i style="width:0%"></i><b>${esc(x.why ? WAIT_SHORT[x.why] ?? 'Queued' : 'Queued')}${x.size > 1 ? ` · ×${num(x.size)}` : ''}</b></span>`
    + `<span class="bn-st">${icon('timer', { size: 13 })}${esc(`Waiting to start, place ${num(x.k + 1)} of ${num(n)} in the government queue. ${why}`)}</span>`
    + `<span class="bn-pay">${esc(PAYER.treasury)}</span>`
    + `<span class="bn-ctl"><button type="button" data-qcancel="${x.k}"${busy ? ' disabled' : ''} title="${esc(busy ? 'Order sent: advance one week' : 'Cancel it: nothing has been paid on it yet')}">${icon('cross', { size: 13 })}Cancel</button></span></li>`;
}

/** newPageHtml(ctx) -> the page. ctx: { tables, type, state (id), own (the player may build here), q (queue reply or null), busy }. Pure. */
export function newPageHtml({ tables, type, state, own, q, busy = false }) {
  const tn = typeName(tables, type), sn = stateName(tables, state);
  const head = headerHtml({ typeName: tn, stateId: state, stateName: sn });
  const later = 'Opens when its first level is finished';
  const tabs = `<div class="bp-tabbar" role="tablist">${TABS.map(([k, label, ic]) => `<button type="button" role="tab" aria-selected="${k === 'info'}" class="${k === 'info' ? 'on' : ''}"${k === 'info' ? '' : ` disabled title="${later}"`}>${icon(ic, { size: 14 })}${label}</button>`).join('')}</div>`;
  const p = projectsOf(q, type, state);
  const front = p.sites[0];
  const f = front?.work == null ? 0 : Math.max(0, Math.min(1, front.work));
  const what = !q ? 'Loading…' : !p.levels ? 'No construction here now' : front ? `${pct(f)} of its first level built` : 'Waiting in the construction queue';
  const minus = `<button type="button" class="bp-lvb" disabled title="No level is built yet: cancel construction below">${MINUS}</button>`;
  const plus = own ? `<button type="button" class="bp-lvb" data-build-direct="${esc(JSON.stringify({ type, state }))}" title="Build one more level here" aria-label="Build one more level">+</button>`
    : `<button type="button" class="bp-lvb" disabled title="Foreign state: you cannot build here">+</button>`;
  const info = `<div class="bp-info"><span class="bp-art bn-art" title="${esc(`0 levels built / ${num(p.levels)} queued or under construction`)}">${icon(`b-${type}`, { size: 92, label: tn })}<i class="bn-crane">${icon('crane', { size: 22 })}</i></span>`
    + `<div class="bp-facts"><span class="bp-fact bp-fact1">${icon('crane', { size: 18 })}<span><b>Under construction</b></span></span>`
    + `<span class="bp-fact">${icon('timer', { size: 16 })}<span>${esc(what)}${front?.weeksLeft != null ? ` · about <b>${num(front.weeksLeft)}</b> weeks left` : ''}</span></span>`
    + `<span class="bp-fact">${icon('money', { size: 16 })}<span>${esc(front ? PAYER[front.cost?.payer] ?? PAYER.owners : p.queued.length ? PAYER.treasury : '—')}</span></span></div>`
    + `</div><div class="bp-acts3">`
    + (own ? `<button type="button" class="bp-ib" data-open="planner" data-args="${esc(JSON.stringify({ type, state, plan: true }))}" title="Choose where and how many in Construction" aria-label="Choose where and how many in Construction">${icon('flag', { size: 18 })}</button>` : '')
    + `<button type="button" class="bp-ib" data-open="map" data-args="${esc(JSON.stringify({ overlay: 'room', type }))}" title="Show room and return for this type on the map" aria-label="Show room and return for this type on the map">${icon('map', { size: 18 })}</button>`
    + `<span class="bp-lvc" title="${esc(`0 levels built, ${num(p.levels)} queued or under construction`)}">${minus}<span class="bp-lvn"><b>0${p.levels > 0 ? `<small>+${num(p.levels)}</small>` : ''}</b><i><em style="width:0%"></em></i></span>${plus}</span></div>`;
  const rows = [...p.sites.map((s) => siteHtml(tables, s, busy)), ...p.queued.map((x) => queuedHtml(x, (q?.queue ?? []).length, busy))];
  const cons = `<section class="bp-sec bn-cons"><h3 class="bp-band">Construction<a role="link" tabindex="0" class="bn-q" data-open="works" title="Open the construction queue">${icon('crane', { size: 14 })}Queue →</a></h3>`
    + (!q ? `<p class="na">${icon('timer')}loading…</p>` : rows.length ? `<ul class="bn-list">${rows.join('')}</ul>`
      : `<p class="na">${icon('info')}Nothing of ${esc(tn)} is being built in ${esc(sn)} now.</p>`) + `</section>`;
  const proc = `<section class="bp-sec"><h3 class="bp-band">Process</h3><p class="na">${icon('info')}No building consumption: this building is not running yet. Its staff, inputs and outputs start with its first finished level, at the method its owners pick then.</p></section>`
    + `<section class="bp-sec"><h3 class="bp-band">Vacancies</h3><p class="na">${icon('worker')}Jobs open when its first level is finished.</p></section>`;
  return `${head}<section class="bp-sec bp-tabs">${tabs}<div class="bp-tabbody">${info}${cons}${proc}</div></section>`;
}

const CSS = `
.bp .bn-art { position: relative; } .bp .bn-art > .ic { filter: saturate(.55) brightness(.8); }
.bp .bn-crane { position: absolute; right: -4px; bottom: -4px; padding: 3px; border-radius: 50%; background: #1d3046; border: 1px solid #b8913f; color: var(--gold); }
.bp .bn-cons .bp-band { justify-content: space-between; } .bp .bn-q { font-size: 13px; color: var(--gold); cursor: pointer; text-decoration: none; display: inline-flex; gap: 4px; align-items: center; }
.bp .bn-q:hover { text-decoration: underline; }
.bp .bn-list { list-style: none; margin: 0; padding: 0 2px; display: grid; gap: 8px; }
.bp .bn-r { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 8px; padding: 6px 8px; background: #0005; border: 1px solid #ffffff1a; border-radius: 3px; }
.bp .bn-r.bad { border-color: #c0503a88; } .bp .bn-r.wait { opacity: .85; }
.bp .bn-bar { grid-column: 1 / -1; position: relative; display: block; height: 20px; background: #0008; border: 1px solid #ffffff22; border-radius: 2px; overflow: hidden; }
.bp .bn-bar i { position: absolute; inset: 0 auto 0 0; background: linear-gradient(180deg, #4f7ea8, #2b4f73); }
.bp .bn-bar b { position: relative; padding: 0 6px; font: 600 12px/20px var(--serif); color: #fff; }
.bp .bn-st { grid-column: 1 / -1; display: flex; gap: 5px; align-items: center; font-size: 13px; color: #d6dbe0; } .bp .bn-r.bad .bn-st { color: var(--neg); }
.bp .bn-pay, .bp .bn-cost { font-size: 12px; color: var(--dim); display: inline-flex; gap: 4px; align-items: center; } .bp .bn-cost { grid-column: 1; }
.bp .bn-ctl { grid-column: 2; grid-row: 3 / span 2; align-self: center; } .bp .bn-ctl small { color: var(--dim); }
`;

function injectOwnCss() {
  if (typeof document === 'undefined' || document.getElementById('css-bnew')) return;
  const st = document.createElement('style'); st.id = 'css-bnew'; st.textContent = CSS; document.head.append(st);
}

/** createNewPage() -> the screen controller (mount / update / unmount), as bpage.js createPage. */
export function createNewPage() {
  let el = null, ctx = null, at = null, q = null, week = -1, busy = false, req = 0;
  const stateIdx = () => (ctx.store.static?.ids?.states ?? []).indexOf(at.state);
  const own = () => ctx.store.static?.stateNation?.[stateIdx()] === ctx.me;

  function draw() {
    if (!el) return;
    const y = el.scrollTop;
    el.innerHTML = `<section class="bp kr" data-screen="building-new">${newPageHtml({ tables: ctx.tables, type: at.type, state: at.state, own: own(), q, busy })}</section>`;
    el.scrollTop = y;
  }
  // its first level is finished: the building has its record now, so its own page takes over
  function finished() {
    const i = buildingAt(ctx.store, at.type, at.state);
    if (i < 0) return false;
    ctx.open('building', { building: ctx.store.lists.buildings[i].id });
    return true;
  }
  async function refresh() {
    const t = ++req;
    try { const r = await ctx.detail('worksQueue', null, {}); if (t !== req || !el) return; q = r; busy = false; week = ctx.store.week; draw(); }
    catch (e) { if (t === req && el) { el.innerHTML = `<section class="bp"><p class="na">${icon('info')}Could not load its construction. ${esc(e.message)}</p></section>`; } }
  }
  const click = (e) => {
    const c = e.target.closest('[data-site-cancel]');
    if (c && !c.disabled) { cancelSite(c, ctx.tables, (order) => { if (busy) return; busy = true; ctx.send(order); draw(); }); return; }
    const x = e.target.closest('[data-qcancel]');
    if (x && !x.disabled && !busy) {
      const it = q?.queue?.[Number(x.dataset.qcancel)];
      if (!it) return;
      busy = true; ctx.send({ kind: 'state_build_cancel', args: { index: Number(x.dataset.qcancel), state: it.state, type: it.type } }); draw();
    }
  };
  return {
    mount(target, context) {
      injectCss(); injectOwnCss();
      el = target; ctx = context; at = parseNew(ctx.args?.building); q = null; busy = false; week = -1;
      el.addEventListener('click', click);
      if (ctx.store.snap && finished()) return;
      draw(); refresh();
    },
    update(snap, context) {
      if (!el) return; ctx = { ...ctx, ...context };
      if (finished()) return;
      if (ctx.store.week !== week) refresh(); else draw();
    },
    unmount() { if (!el) return; el.removeEventListener('click', click); el = null; req++; },
  };
}
