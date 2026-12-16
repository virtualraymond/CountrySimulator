// Tech tree (P9 U10; specs/P9-screens.md s.10, s.8 T18; UI s.14). Main screen 'techtree'.
//
// Layout from techlayout.js (pure): columns = the 6 decades, lanes P / T / S, rows = strands, every `needs` edge drawn
// as an orthogonal elbow. Node: state icon + name, tier label (I–VI + K / light / heavy; the P6 `techcost` entry is
// the cost tooltip), queue place, rival flags (nations with tech = 1), unlock icons from `unlockIds` (plus the tax,
// joint-stock and central-bank tool marks). States: Known (check, pos), Studying (rp, info, progress bar), Available
// (all needs known), Locked (lock, neutral), Queued (queue + n); "ahead of its time" (warn + timer) when the year is
// before the tech's decade. Hover lights the whole needs chain back and forward. Click selects: the side panel shows
// the `tech` detail (who knows it, its cost for you) and the queue buttons (P6 `researchQueue {ids}`; disabled with a
// lock chip while research is not built, R4).
// Reads: static labels from the techs table (R1), NT `tech`, N `rpWeek`, `studying`, `studyLeft` with ?. (R8).

import { esc } from '../kit/html.js';
import { icon, iconTier } from '../kit/icons.js';
import { lockChip, value } from '../kit/chips.js';
import { tone } from '../kit/tone.js';
import { ok, clean } from '../kit/fmt.js';
import { layoutTree, chainOf, techStates, LANE_NAMES } from './techlayout.js';

export const id = 'techtree';
const QUEUE_MAX = 4;
const MAX_UNLOCK_ICONS = 6;
const TAX = new Set(['T-36', 'T-42']);
const JOINT = new Set(['T-31', 'T-33', 'T-37', 'T-45']);
const CB_TOOLS = new Set(['T-29', 'T-38', 'T-44']);

const CSS = `
.tt { display: flex; flex-direction: column; height: 100%; min-height: 0; gap: 6px; padding: 8px 10px; box-sizing: border-box; }
.tt-h { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.tt-h h2 { margin: 0; font-size: 18px; display: flex; gap: 8px; align-items: center; }
.tt-h .num { display: inline-flex; gap: 3px; align-items: center; }
.tt-legend { display: flex; gap: 6px; flex-wrap: wrap; font-size: 11.5px; }
.tt-legend span { display: inline-flex; gap: 3px; align-items: center; padding: 1px 6px; border-radius: 10px; border: 1px solid var(--line); }
.tt-main { flex: 1; min-height: 0; display: flex; gap: 8px; }
.tt-scroll { flex: 1; min-width: 0; overflow: auto; border: 1px solid var(--line); border-radius: 8px; background: var(--bg); }
.tt-canvas { position: relative; }
.tt-canvas svg.tt-edges { position: absolute; left: 0; top: 0; pointer-events: none; }
.tt-edges path { fill: none; stroke: var(--line); stroke-width: 1.4; }
.tt-canvas.hov .tt-edges path { stroke-opacity: .25; }
.tt-canvas.hov .tt-edges path.lit { stroke: var(--gold); stroke-opacity: 1; stroke-width: 2; }
.tt-canvas.hov .tt-node:not(.lit):not(.hv) { opacity: .45; }
.tt-node { position: absolute; box-sizing: border-box; padding: 3px 6px; border-radius: 7px; border: 1.5px solid var(--line); background: var(--card); font-size: 11.5px; line-height: 1.2; display: flex; flex-direction: column; gap: 2px; cursor: pointer; }
.tt-node:focus-visible, .tt-node.sel { outline: 2px solid var(--gold); }
.tt-node .nm { display: flex; gap: 4px; align-items: flex-start; font-weight: 600; }
.tt-node .r2, .tt-node .r3 { display: flex; gap: 4px; align-items: center; flex-wrap: wrap; color: var(--dim); }
.tt-node .r3 .ic { opacity: .85; }
.tt-node.tn-pos { border-color: var(--pos); background: var(--pos-bg); }
.tt-node.tn-info { border-color: var(--info); background: var(--info-bg); }
.tt-node.tn-warn { border-color: var(--warn); background: var(--warn-bg); }
.tt-node.st-available { border-style: dashed; border-color: var(--ink); }
.tt-node.st-locked { color: var(--dim); }
.tt-node .bar { height: 4px; background: var(--pan2); border-radius: 2px; position: relative; }
.tt-node .bar i { position: absolute; left: 0; top: 0; bottom: 0; background: var(--info); border-radius: 2px; }
.tt-node .q { color: var(--ink); }
.tt-node .sw, .tt-side .sw { display: inline-block; width: 7px; height: 7px; border-radius: 2px; }
.tt-dec { position: absolute; top: 6px; font-size: 12px; color: var(--dim); display: flex; gap: 4px; align-items: center; }
.tt-lane { position: absolute; left: 4px; width: 104px; font-size: 11px; color: var(--dim); display: flex; flex-direction: column; gap: 2px; }
.tt-lane b { color: var(--ink); font-size: 12px; }
.tt-strand { position: absolute; left: 6px; width: 100px; font-size: 10.5px; color: var(--dim); }
.tt-band { position: absolute; left: 0; border-top: 1px dashed var(--line); }
.tt-side { width: 280px; flex: none; overflow: auto; border: 1px solid var(--line); border-radius: 8px; background: var(--pan); padding: 8px; display: flex; flex-direction: column; gap: 6px; font-size: 12.5px; }
.tt-side h3 { margin: 0; font-size: 15px; display: flex; gap: 6px; align-items: center; }
.tt-side p { margin: 0; display: flex; gap: 5px; align-items: center; flex-wrap: wrap; }
.tt-side .acts { display: flex; gap: 4px; flex-wrap: wrap; }
.tt-side .needs { display: flex; gap: 4px; flex-wrap: wrap; }
.tt-side .needs button { font-size: 11.5px; padding: 1px 6px; }
.tt-side small { color: var(--dim); }
@media (max-width: 1100px) { .tt-side { width: 200px; } }
`;

let el = null, ctxRef = null, rows = [], L = null, byId = new Map(), states = new Map(), sig = '', sel = null, queue = [];
let chains = new Map(), selDetail = null, selWeek = null, studyCost = null, studyCostFor = null, hoverOff = null, loading = null;

function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('tt-css')) return;
  const s = document.createElement('style'); s.id = 'tt-css'; s.textContent = CSS; document.head.append(s);
}

/** techRows(ctx) -> the techs table rows: the loaded tables, else the content table file (static labels, R1). */
async function techRows(ctx) {
  if (ctx.tables?.techs?.rows?.length) return ctx.tables.techs.rows;
  const res = await fetch(new URL('../../data/tables/techs.json', import.meta.url));
  if (!res.ok) throw new Error(`techs table: HTTP ${res.status}`);
  return (await res.json()).rows ?? [];
}

const chainFor = (tid) => { if (!chains.has(tid)) chains.set(tid, chainOf(rows, tid)); return chains.get(tid); };
const nationName = (n) => ctxRef.tables?.nations?.rows?.[n]?.name ?? ctxRef.store?.id?.('nations', n) ?? `nation ${n}`;
const nationColour = (n) => ctxRef.store?.static?.nationColour?.[n] ?? 'var(--dim)';
const tierText = (r) => `${r.tier}${(r.modifiers ?? []).length ? ` · ${r.modifiers.join(' ')}` : ''}`;

function unlockIcon(uid) {
  const t = ctxRef.tables ?? {};
  if (t.buildings?.index?.has(uid)) {
    const nm = t.buildings.rows[t.buildings.index.get(uid)].name ?? uid;
    return icon(iconTier(`b-${uid}`) === 'art' ? `b-${uid}` : 'building', { label: nm });
  }
  if (t.goods?.index?.has(uid)) {
    const nm = t.goods.rows[t.goods.index.get(uid)].name ?? uid;
    return icon(iconTier(`g-${uid}`) === 'art' ? `g-${uid}` : 'crate', { label: nm });
  }
  if (t.methods?.index?.has(uid)) return icon('gear-run', { label: t.methods.rows[t.methods.index.get(uid)].name ?? uid });
  return icon('scroll', { label: String(uid).replace(/_/g, ' ') });
}

function unlocksHtml(r) {
  const marks = [];
  if (TAX.has(r.id)) marks.push(icon('tax', { label: 'new tax' }));
  if (JOINT.has(r.id)) marks.push(icon('scroll', { label: 'joint-stock step' }));
  if (CB_TOOLS.has(r.id)) marks.push(icon('bank', { label: 'central bank tool' }));
  const ids = r.unlockIds ?? [];
  for (const u of ids.slice(0, MAX_UNLOCK_ICONS)) marks.push(unlockIcon(u));
  if (ids.length > MAX_UNLOCK_ICONS) marks.push(`<small>+${ids.length - MAX_UNLOCK_ICONS}</small>`);
  return marks.join('');
}

const STATE_LOOK = {
  known: () => ({ cls: tone('pos', { icon: 'check' }).cls, ic: 'check', word: 'known' }),
  studying: () => ({ cls: tone('info', { icon: 'rp' }).cls, ic: 'rp', word: 'studying' }),
  available: () => ({ cls: 'tn tn-neutral', ic: 'tech', word: 'available' }),
  locked: () => ({ cls: 'tn tn-neutral', ic: 'lock', word: 'locked' }),
  none: () => ({ cls: 'tn tn-neutral', ic: 'lock', word: 'not yet' }),
};

function rivalsHtml(rv) {
  if (!rv.length) return '';
  const names = rv.map(nationName).join(', ');
  return `<span title="known by ${esc(names)}">${icon('flag', { label: 'rivals who know it' })}${rv.slice(0, 4).map((n) => `<i class="sw" style="background:${esc(nationColour(n))}"></i>`).join('')}${rv.length > 4 ? `+${rv.length - 4}` : ''} ${rv.length}</span>`;
}

function nodeInner(r, st) {
  const look = STATE_LOOK[st.state]();
  const parts = [`<div class="nm">${icon(look.ic, { label: look.word })}<span>${esc(r.name ?? r.id)}</span></div>`];
  const meId = ctxRef.meId ?? ctxRef.store?.id?.('nations', ctxRef.me);
  parts.push(`<div class="r2"><span data-explain="techcost:${esc(meId)}:${esc(r.id)}" title="discovery cost">${icon('rp', { label: 'tier' })}${esc(tierText(r))}</span>`
    + `${st.queued ? `<span class="q">${icon('log', { label: 'queued' })}#${st.queued}</span>` : ''}`
    + `${st.ahead ? `<span class="${tone('warn', { icon: 'timer' }).cls}">${icon('timer')}ahead of its time</span>` : ''}${rivalsHtml(st.rivals)}</div>`);
  if (st.state === 'studying') {
    const left = ctxRef.store?.get('studyLeft', ctxRef.me);
    const p = ok(left) && ok(studyCost) && studyCost > 0 && studyCostFor === r.id ? Math.max(0, Math.min(1, 1 - left / studyCost)) : null;
    if (p != null) parts.push(`<div class="bar" role="img" aria-label="${Math.round(p * 100)}% studied"><i style="width:${(p * 100).toFixed(1)}%"></i></div>`);
  }
  parts.push(`<div class="r3">${unlocksHtml(r)}</div>`);
  return parts.join('');
}

function nodeClass(st) {
  const look = STATE_LOOK[st.state]();
  const cls = st.ahead ? tone('warn', { icon: 'timer' }).cls : look.cls;
  return `tt-node ${cls} st-${st.state}`;
}

function buildCanvas() {
  const nodesHtml = L.nodes.map((n) => {
    const r = byId.get(n.id), st = states.get(n.id);
    return `<div class="${nodeClass(st)}${sel === n.id ? ' sel' : ''}" role="button" tabindex="0" data-tech="${esc(n.id)}" style="left:${n.x}px;top:${n.y}px;width:${n.w}px;height:${n.h}px">${nodeInner(r, st)}</div>`;
  }).join('');
  const d = (pts) => pts.map((p, k) => `${k ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('');
  const edges = L.edges.map((e) => `<path data-from="${esc(e.from)}" data-to="${esc(e.to)}" d="${d(e.points)}" marker-end="url(#tt-arrow)"/>`).join('');
  const decs = L.cols.map((c) => `<div class="tt-dec" style="left:${c.x}px">${icon('calendar', { label: 'decade' })}${c.decade}s</div>`).join('');
  const lanes = L.lanes.map((l) => `<div class="tt-band" style="top:${l.y - 14}px;width:${L.width}px"></div><div class="tt-lane" style="top:${l.y - 12}px"><b>${esc(l.id)} · ${esc(LANE_NAMES[l.id] ?? l.id)}</b></div>`
    + l.strands.map((s) => `<div class="tt-strand" style="top:${s.y + 6}px">${esc(s.name)}</div>`).join('')).join('');
  return `<div class="tt-canvas" style="width:${L.width}px;height:${L.height}px">${decs}${lanes}`
    + `<svg class="tt-edges" width="${L.width}" height="${L.height}" aria-hidden="true"><defs><marker id="tt-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L8 4L0 8z" fill="var(--dim)" stroke="none"/></marker></defs>${edges}</svg>`
    + `${nodesHtml}</div>`;
}

const researchOn = () => ctxRef.store?.get('rpWeek') !== undefined;

function headerHtml(snap) {
  const me = ctxRef.me;
  const rp = ctxRef.store?.get('rpWeek', me);
  const sIdx = ctxRef.store?.get('studying', me);
  const sId = ok(sIdx) && sIdx >= 0 ? ctxRef.store?.id('techs', sIdx) : null;
  const left = ctxRef.store?.get('studyLeft', me);
  const meId = ctxRef.meId ?? ctxRef.store?.id?.('nations', me);
  const study = sId ? `${icon('rp')}<span>Studying <b>${esc(byId.get(sId)?.name ?? sId)}</b></span>${value(left, 'qty', { icon: 'rp', word: 'RP left' })}`
    : rp === undefined ? '' : `${icon('rp')}<span>Studying nothing</span>`;
  return `<h2>${icon('tech', { size: 20 })}Tech tree</h2>`
    + `<span>${rp === undefined ? lockChip('not yet: research') : value(rp, 'qty', { icon: 'rp', explain: `rp:${meId}`, word: 'RP a week' })}</span>`
    + `<span class="num">${study}</span>`
    + `<span><small>${esc(snap?.date?.year ?? '')}</small></span>`;
}

const LEGEND = () => `<div class="tt-legend" aria-label="legend">`
  + `<span class="${tone('pos', { icon: 'check' }).cls}">${icon('check')}Known</span>`
  + `<span class="${tone('info', { icon: 'rp' }).cls}">${icon('rp')}Studying</span>`
  + `<span class="tn tn-neutral">${icon('tech')}Available (all needs known)</span>`
  + `<span class="tn tn-neutral">${icon('lock')}Locked</span>`
  + `<span class="tn tn-neutral">${icon('log')}#n Queued</span>`
  + `<span class="${tone('warn', { icon: 'timer' }).cls}">${icon('timer')}Ahead of its time</span>`
  + `<span class="tn tn-neutral">${icon('flag')}Rivals who know it</span>`
  + `<span class="tn tn-neutral">${icon('building')}${icon('tax')}${icon('bank')}Unlocks</span></div>`;

function sideHtml() {
  if (!sel) return `<h3>${icon('info')}Pick a tech</h3><p>${icon('info')}Hover lights its whole chain; click shows who knows it and what it costs you.</p>`
    + `<p><small>Queue (as you set it): ${queue.length ? esc(queue.map((q) => byId.get(q)?.name ?? q).join(' → ')) : 'empty'}</small></p>`;
  const r = byId.get(sel), st = states.get(sel) ?? { state: 'none', queued: 0, rivals: [] };
  const look = STATE_LOOK[st.state]();
  const me = ctxRef.me, meId = ctxRef.meId ?? ctxRef.store?.id?.('nations', me);
  const out = [`<h3>${icon(look.ic, { size: 18 })}${esc(r.name ?? r.id)}</h3>`,
    `<p><small>${esc(r.id)} · ${esc(LANE_NAMES[r.branch] ?? r.branch)} · ${esc(r.strand ?? '')}</small></p>`,
    `<p>${icon('calendar')}${esc(r.decade)}s · tier ${esc(tierText(r))} · <span class="${look.cls}">${icon(look.ic)}${esc(look.word)}</span></p>`];
  if (st.ahead) out.push(`<p class="${tone('warn', { icon: 'timer' }).cls}">${icon('timer')}Ahead of its time: dearer before ${esc(r.decade)}</p>`);
  const d = selDetail?.id === sel ? selDetail : null;
  const cost = d?.cost?.[me];
  out.push(`<p>${icon('rp')}Cost for you: ${st.state === 'known' ? `${icon('check')}known` : d ? `<span data-explain="techcost:${esc(meId)}:${esc(sel)}">${value(ok(cost) && cost > 0 ? cost : null, 'qty', { icon: 'rp', word: 'RP' })}</span>` : `${icon('timer')}…`}</p>`);
  if ((r.needs ?? []).length) out.push(`<p>${icon('back')}Needs:</p><div class="needs">${r.needs.map((n) => { const s2 = states.get(n); const lk = STATE_LOOK[s2?.state ?? 'none'](); return `<button type="button" data-pick="${esc(n)}">${icon(lk.ic, { label: lk.word })}${esc(byId.get(n)?.name ?? n)}</button>`; }).join('')}</div>`);
  if (r.unlocks) out.push(`<p>${icon('play')}Unlocks:</p><p><small>${esc(r.unlocks)}</small></p><p>${unlocksHtml(r)}</p>`);
  const knownBy = d?.known ?? null;
  out.push(`<p>${icon('flag')}Known by: ${knownBy == null ? `${icon('timer')}…` : knownBy.length ? knownBy.map((nid) => { const n = ctxRef.store?.idx('nations', nid) ?? -1; return `<span>${n >= 0 ? `<i class="sw" style="background:${esc(nationColour(n))}"></i>` : ''}${esc(ctxRef.tables?.nations?.rows?.[n]?.name ?? nid)}</span>`; }).join(', ') : 'nobody yet'}</p>`);
  // queue actions (P6 researchQueue { ids }); R4: disabled with a lock chip while research is not built
  const acts = [];
  if (!researchOn()) acts.push(lockChip('not yet: research'));
  else if (st.state === 'known') acts.push(`<span class="${tone('pos', { icon: 'check' }).cls}">${icon('check')}known</span>`);
  else if (st.queued) {
    acts.push(`<button type="button" data-q="first">${icon('play')}Study first</button>`);
    acts.push(`<button type="button" data-q="drop">${icon('close')}Take out of the queue</button>`);
  } else acts.push(`<button type="button" data-q="add" ${queue.length >= QUEUE_MAX ? 'disabled' : ''}>${icon('log')}Add to the queue (${queue.length}/${QUEUE_MAX})</button>`);
  out.push(`<div class="acts">${acts.join('')}</div>`);
  if (researchOn()) out.push(`<p><small>Queue (as you set it): ${queue.length ? esc(queue.map((q) => byId.get(q)?.name ?? q).join(' → ')) : 'empty'}. A tech whose needs are not known waits in the queue.</small></p>`);
  return clean(out.join(''));
}

function paintSide() { const s = el?.querySelector('.tt-side'); if (s) s.innerHTML = sideHtml(); }

async function loadDetail(tid) {
  loading = tid;
  try {
    const d = await ctxRef.detail('tech', tid);
    if (loading !== tid || !el) return;
    selDetail = d;
  } catch (e) {
    if (!/busy/.test(e.message)) selDetail = { id: tid, known: [], cost: null, error: e.message };
  }
  paintSide();
}

async function loadStudyCost(tid) {
  try {
    const d = await ctxRef.detail('tech', tid);
    studyCost = d?.cost?.[ctxRef.me] ?? null; studyCostFor = tid;
    patchNode(tid);
  } catch { /* busy: next month */ }
}

function patchNode(tid) {
  const node = el?.querySelector(`.tt-node[data-tech="${String(tid).replace(/["\\]/g, '')}"]`);
  if (!node) return;
  const st = states.get(tid);
  node.className = `${nodeClass(st)}${sel === tid ? ' sel' : ''}`;
  node.innerHTML = nodeInner(byId.get(tid), st);
}

function select(tid) {
  if (!byId.has(tid)) return;
  const prev = sel; sel = tid;
  if (prev) patchNode(prev);
  patchNode(tid);
  selDetail = null; selWeek = ctxRef.store?.week ?? null;
  ctxRef.bus.emit('select', { type: 'tech', id: tid });
  paintSide();
  loadDetail(tid);
}

function sendQueue() {
  ctxRef.send({ kind: 'researchQueue', args: { ids: queue.slice(0, QUEUE_MAX) } });
  recompute(true);
  paintSide();
}

function onClick(e) {
  const q = e.target.closest('[data-q]');
  if (q && el.contains(q) && sel) {
    const act = q.dataset.q;
    if (act === 'add' && !queue.includes(sel) && queue.length < QUEUE_MAX) queue.push(sel);
    else if (act === 'drop') queue = queue.filter((x) => x !== sel);
    else if (act === 'first') queue = [sel, ...queue.filter((x) => x !== sel)];
    sendQueue();
    return;
  }
  const p = e.target.closest('[data-pick]');
  if (p && el.contains(p)) { select(p.dataset.pick); el.querySelector(`.tt-node[data-tech="${p.dataset.pick}"]`)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); return; }
  if (e.target.closest('[data-explain]')) return;           // the tooltip layer pins it
  const n = e.target.closest('.tt-node');
  if (n && el.contains(n)) select(n.dataset.tech);
}

function onKey(e) {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.classList?.contains('tt-node')) { e.preventDefault(); select(e.target.dataset.tech); }
}

function hoverOn(tid) {
  const cv = el?.querySelector('.tt-canvas');
  if (!cv) return;
  const c = chainFor(tid), lit = new Set([...c.back, ...c.fwd, tid]);
  cv.classList.add('hov');
  for (const n of cv.querySelectorAll('.tt-node')) { n.classList.toggle('lit', lit.has(n.dataset.tech)); n.classList.toggle('hv', n.dataset.tech === tid); }
  for (const p of cv.querySelectorAll('.tt-edges path[data-to]')) p.classList.toggle('lit', lit.has(p.dataset.from) && lit.has(p.dataset.to));
}
function hoverClear() {
  const cv = el?.querySelector('.tt-canvas');
  if (!cv) return;
  cv.classList.remove('hov');
  for (const x of cv.querySelectorAll('.lit, .hv')) x.classList.remove('lit', 'hv');
}

/** recompute(force): node states from the snapshot; patches only the nodes whose look changed. */
function recompute(force = false) {
  const store = ctxRef.store, me = ctxRef.me;
  const tech = store?.get('tech');
  const studying = store?.get('studying', me);
  const simIds = store?.static?.ids?.techs ?? [];
  const year = store?.date?.year ?? null;
  // a known tech leaves the local queue; the studied one goes first (the sim pops it when learned)
  if (tech && simIds.length) queue = queue.filter((q) => { const i = simIds.indexOf(q); return i < 0 || tech[me * simIds.length + i] !== 1; });
  let h = 0;
  if (tech) for (let i = 0; i < tech.length; i++) if (tech[i]) h = (h * 31 + i + 1) >>> 0;
  const s = `${h}|${studying}|${year}|${queue.join(',')}|${studyCostFor}|${ok(store?.get('studyLeft', me)) ? Math.round(store.get('studyLeft', me)) : ''}`;
  if (!force && s === sig) return false;
  sig = s;
  const next = techStates({ rows, simIds, tech: tech ?? null, me, studying: ok(studying) ? studying : -1, queue, year });
  const changed = [];
  for (const [tid, st] of next) {
    const old = states.get(tid);
    if (!old || old.state !== st.state || old.queued !== st.queued || old.ahead !== st.ahead || old.rivals.length !== st.rivals.length || st.state === 'studying') changed.push(tid);
  }
  states = next;
  for (const tid of changed) patchNode(tid);
  const sId = ok(studying) && studying >= 0 ? simIds[studying] : null;
  if (sId && studyCostFor !== sId) { studyCostFor = sId; studyCost = null; loadStudyCost(sId); }
  return true;
}

export function mount(target, ctx) {
  el = target; ctxRef = ctx; sel = null; sig = ''; states = new Map(); selDetail = null; studyCost = null; studyCostFor = null;
  injectCss();
  el.innerHTML = `<section class="tt" data-screen="techtree"><div class="tt-h"><h2>${icon('tech', { size: 20 })}Tech tree</h2><span>${icon('timer')}…</span></div></section>`;
  techRows(ctx).then((rs) => {
    if (el !== target) return;
    rows = rs; byId = new Map(rows.map((r) => [r.id, r])); chains = new Map();
    L = layoutTree(rows);
    const simIds = ctx.store?.static?.ids?.techs ?? [];
    states = techStates({ rows, simIds, tech: ctx.store?.get('tech') ?? null, me: ctx.me, studying: -1, queue, year: ctx.store?.date?.year ?? null });
    el.innerHTML = `<section class="tt" data-screen="techtree"><div class="tt-h">${headerHtml(ctx.store?.snap)}</div>${LEGEND()}`
      + `${!simIds.length || ctx.store?.get('tech') === undefined ? `<p>${lockChip('not yet')} <small>This map's simulation has no research yet: the tree shows the ${rows.length} techs and their needs; who knows what comes with research.</small></p>` : ''}`
      + `<div class="tt-main"><div class="tt-scroll">${buildCanvas()}</div><aside class="tt-side"></aside></div></section>`;
    paintSide();
    el.addEventListener('click', onClick);
    el.addEventListener('keydown', onKey);
    const cv = el.querySelector('.tt-canvas');
    const over = (e) => { const n = e.target.closest?.('.tt-node'); if (n) hoverOn(n.dataset.tech); };
    const out = (e) => { if (!e.relatedTarget?.closest?.('.tt-node')) hoverClear(); };
    cv.addEventListener('pointerover', over); cv.addEventListener('pointerout', out);
    cv.addEventListener('focusin', over); cv.addEventListener('focusout', out);
    hoverOff = () => { cv.removeEventListener('pointerover', over); cv.removeEventListener('pointerout', out); cv.removeEventListener('focusin', over); cv.removeEventListener('focusout', out); };
    recompute(true);
    if (ctx.args?.tech) select(ctx.args.tech);
  }).catch((e) => {
    if (el === target) el.innerHTML = `<section class="tt"><div class="tt-h"><h2>${icon('tech', { size: 20 })}Tech tree</h2></div><p>${lockChip('not yet')} ${esc(clean(e.message))}</p></section>`;
  });
}

/** update(snap): header numbers every week; node looks only when a known bit, the studied tech or the year changed. */
export function update(snap) {
  if (!el || !L) return;
  const h = el.querySelector('.tt-h');
  if (h) h.innerHTML = headerHtml(snap);
  recompute(false);
  if (sel && selWeek != null && snap?.week != null && snap.week - selWeek >= 4) { selWeek = snap.week; loadDetail(sel); }
}

export function unmount() {
  hoverOff?.(); hoverOff = null;
  el?.removeEventListener('click', onClick);
  el?.removeEventListener('keydown', onKey);
  if (el) el.innerHTML = '';
  el = null; L = null;
}

