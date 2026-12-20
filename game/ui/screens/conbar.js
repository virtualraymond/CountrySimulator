// Construction strip under the clock (Victoria 3's construction widget below the time controls): two rows, government and
// private. Each row: its kind, the number of projects under way, then one building icon per project with a progress bar
// (amber when stalled), government waiting projects after them (hatched), and "+N": on the government row every project
// waiting in the queue, orders just sent included (they show at once, even paused); on the private row what does not fit.
// A click opens the Construction queue panel (works.js). Reads the worksQueue detail once a week and patches in place
// (morph.js); build orders sent in between come from the bus ('command').
import { esc } from '../kit/html.js';
import { num, pct } from '../kit/fmt.js';
import { icon } from '../kit/icons.js';
import { goodName, stateName, typeName } from '../kit/pricetip.js';
import { buildingIcon } from './goodcard.js';
import { morph } from './morph.js';

export const id = 'conbar';
export const MAX_TILES = 7;


/** tileHtml(tables, p, waiting) -> one project: building icon, progress bar, tooltip with name, state, progress or stall. */
function tileHtml(tables, p, waiting) {
  const name = `${typeName(tables, p.type)} · ${stateName(tables, p.state)} × ${num(p.size)}`;
  const shorts = (p.shortages ?? []).map(g => goodName(tables, g));
  const stall = !waiting && (p.stalled || shorts.length > 0);
  const f = waiting || p.work == null ? 0 : Math.max(0, Math.min(1, p.work));
  const tip = p.sent ? `${name}: just ordered, joins the construction queue when the next week runs`
    : waiting ? `${name}: waiting for the construction budget`
    : `${name}: ${pct(f)} built${stall ? ', stalled' + (shorts.length ? ': waiting for ' + shorts.join(', ') : '') : p.weeksLeft != null ? `, about ${num(p.weeksLeft)} wk left` : ''}`;
  return `<span class="cb-t${stall ? ' st' : ''}${waiting ? ' wt' : ''}" data-key="${esc(p.type + '@' + p.state)}" title="${esc(tip)}">${icon(buildingIcon(p.type), { size: 30 })}`
    + `${stall ? `<span class="cb-w">${icon('warning', { size: 11 })}</span>` : ''}<i><b style="width:${(f * 100).toFixed(0)}%"></b></i></span>`;
}

/** rowHtml(tables, kind, sites, waiting) -> one row; waiting projects (government only) follow the sites under way. */
function rowHtml(tables, kind, sites, waiting = [], paused = null) {
  const first = waiting.filter(x => x.front).reverse();
  const all = [...first.map(x => [x, true]), ...sites.map(s => [s, false]), ...waiting.filter(x => !x.front).map(x => [x, true])];
  const shown = all.slice(0, MAX_TILES), more = all.length - shown.length;
  const label = kind === 'gov' ? 'Government construction' : 'Private construction';
  const head = kind === 'gov'
    ? `${label}: ${sites.length} under way, ${waiting.length} queued${paused ? '. Paused: government starts and payments are on hold' : ''}`
    : `${label}: investors have ${sites.length} project${sites.length === 1 ? '' : 's'} under way`;
  return `<div class="cb-r${paused ? ' pz' : ''}" data-kind="${kind}">
    <span class="cb-k" title="${esc(head)}">${icon(kind === 'gov' ? (paused ? 'pause' : 'crown') : 'coin', { size: 18, label })}<b>${num(sites.length)}</b></span>
    <span class="cb-s">${shown.length ? shown.map(([p, w]) => tileHtml(tables, p, w)).join('') : `<em>${kind === 'gov' ? 'Nothing queued' : 'Investors are building nothing'}</em>`}</span>
    ${kind === 'gov' && waiting.length
    ? `<span class="cb-m" title="${esc(`${waiting.length} project${waiting.length === 1 ? '' : 's'} queued${more ? `, ${more} not shown` : ''}`)}">+${num(waiting.length)}</span>`
    : `<span class="cb-m" title="${more ? esc(`${more} more not shown`) : ''}">${more ? `+${num(more)}` : ''}</span>`}</div>`;
}

// Keep the action outside the queue link so pointer and keyboard activation do only one thing.
// A cash hold can clear between purchases. The button controls only the manual order.
export function pauseState(q, pending, auto = q.autoPause) {
  const manual = !!q.paused && !q.cashHold;
  const paused = pending ?? manual;
  const empty = q.treasuryEmpty ?? q.cashHold;
  const held = empty && (auto ?? q.cashHold);
  let status = '';
  if (paused !== manual) status = paused ? 'Pauses next week' : held ? 'Manual pause ends next week · Awaiting funds' : 'Resumes next week';
  else if (paused) status = 'Government construction is paused';
  else if (auto !== q.autoPause) status = auto ? 'Auto-pause turns on next week' : 'Auto-pause turns off next week';
  else if (held) status = 'Awaiting funds · Construction resumes when cash returns';
  const tip = paused ? (held ? 'End the manual pause next week. Payments still need positive treasury cash.' : 'Resume government starts and payments next week.')
    : held ? 'Keep construction paused even after cash returns.' : 'Stop government starts and payments next week. Progress is kept and private construction continues.';
  return { paused, status, tip };
}

function pauseBtn(q, pending) {
  const { paused, status, tip } = pauseState(q, pending, pendingAuto ?? q.autoPause);
  const notice = status && !(paused && !q.cashHold && q.paused) ? `<div class="cb-hold" role="status">${status}</div>` : '';
  return `<button type="button" class="cb-p${paused ? ' on' : ''}" data-works-pause="${paused ? 0 : 1}" title="${esc(tip)}">${icon(paused ? 'play' : 'pause', { size: 14, label: '' })}${paused ? 'Resume' : 'Pause'} government construction</button>${notice}`;
}

/** conbarHtml(ctx, q, sent) -> the strip; '' until the first reply. q is the worksQueue detail; sent: build orders not yet in it. */
export function conbarHtml(ctx, q, sent = [], pending = null) {
  if (!q) return '';
  const tables = ctx.tables, sites = q.sites ?? [];
  const gov = sites.filter(s => s.public);
  const priv = sites.filter(s => !s.public).sort((a, b) => (b.work ?? 0) - (a.work ?? 0));
  return `${pauseBtn(q, pending)}<div class="cb" data-open="works" role="button" tabindex="0" aria-label="Construction queue">${rowHtml(tables, 'gov', gov, [...(q.queue ?? []), ...sent], q.cashHold || (pending ?? q.paused))}${rowHtml(tables, 'priv', priv)}</div>`;
}

const CSS = `
#slot-conbar:empty { display: none }
.cb { display: grid; gap: 3px; padding: 5px 6px; cursor: pointer; font-variant-numeric: tabular-nums;
  background: linear-gradient(180deg, #3b4a59, #26313c); border-bottom: 2px solid var(--gold-lo) }
.cb:hover { filter: brightness(1.12) }
.cb-r { display: grid; grid-template-columns: 62px minmax(0, 1fr) 34px; gap: 5px; align-items: center }
.cb-p { width: 100%; min-height: 30px; padding: 4px; display: flex; justify-content: center; align-items: center; gap: 5px; font-size: 13px; white-space: normal }
.cb-hold { text-align: center; font-size: 12px; padding: 3px; color: var(--warn); background: #26313c }
.cb-p.on { color: var(--warn); border-color: var(--warn) }
.cb-r.pz .cb-k { color: var(--warn) } .cb-r.pz .cb-s { opacity: .55 }
.cb-k, .cb-m { display: flex; align-items: center; justify-content: center; gap: 4px; height: 34px; border-radius: 3px;
  background: #00000045; box-shadow: inset 0 1px 3px #000a; color: #f1e6c8; text-shadow: 0 1px 1px #000 }
.cb-k b { font: 600 15px var(--serif) } .cb-k small { color: var(--dim); font-size: 11px }
.cb-m { font: 600 13px var(--serif); color: #d9d2bd }
.cb-s { display: flex; flex-wrap: wrap; gap: 2px; min-width: 0; min-height: 34px; align-items: center; padding: 2px; border-radius: 3px; background: #0000002e }
.cb-s em { color: #a99f86; font-size: 12px; padding-left: 4px; overflow-wrap: anywhere }
.cb-t { position: relative; flex: none; width: 30px; height: 30px; border: 1px solid #6f6a55; border-radius: 2px; overflow: hidden; background: #000 }
.cb-s:has(:nth-child(4)) .cb-t { width: 22px; height: 22px }
.cb-t > .ic { display: block; width: 100% !important; height: 100% !important }
.cb-t > i { position: absolute; left: 0; right: 0; bottom: 0; height: 4px; background: #000000b0 }
.cb-t > i > b { display: block; height: 100%; background: var(--pos) }
.cb-t.st { border-color: var(--warn) } .cb-t.st > i > b { background: var(--warn) }
.cb-t.wt > .ic { opacity: .45; filter: grayscale(.7) }
.cb-t.wt > i { height: 100%; background: repeating-linear-gradient(45deg, #ffffff12 0 4px, #00000040 4px 8px) }
.cb-w { position: absolute; top: 0; right: 0; display: flex; padding: 1px; background: #000000b0; color: var(--warn); border-bottom-left-radius: 3px }
`;
function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('css-conbar')) return;
  const st = document.createElement('style'); st.id = 'css-conbar'; st.textContent = CSS; document.head.append(st);
}

// ---- the slot
let el = null, C = null, data = null, fetchedWeek, request = 0, offCmd = null;
// The queue can open between a click and the next weekly snapshot.
let pending = null, pendingAuto = null;
export function pendingAutoPause() { return pendingAuto; }
export function pendingPause() { return pending; }
let sent = [];   // build orders sent since the reply was asked for: { type, state, size, sent: true, week }
const paint = () => { if (el && C) morph(el, conbarHtml(C, data, sent, pending)); };
const onCommand = (c) => {
  if (c?.kind === 'set_works_autopause') { pendingAuto = !!c.args?.on; paint(); return; }
  if (c?.kind === 'set_works_pause') { pending = !!c.args?.paused; paint(); return; }   // shown at once; the order runs next week
  if (c?.kind !== 'state_build' || !c.args?.type) return;
  sent.push({ front: c.args.front, type: c.args.type, state: c.args.state, size: c.args.size ?? 1, sent: true, week: fetchedWeek });
  paint();
};

async function refresh() {
  const token = ++request;
  try {
    const asked = fetchedWeek, next = await C.detail('worksQueue', null, {});
    if (token !== request || !el) return;
    sent = sent.filter(x => x.week === asked);   // orders from earlier weeks are in the reply now
    data = next; paint();
  } catch { /* not there yet */ }
}
const clickPause = (e) => {
  const b = e.target.closest?.('[data-works-pause]');
  if (!b || !C) return;
  e.stopPropagation(); e.preventDefault();   // the strip itself opens the queue panel
  C.send({ kind: 'set_works_pause', args: { paused: b.dataset.worksPause === '1' } });
};
const key = (e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.target.closest?.('button') && e.target.closest?.('.cb')) { e.preventDefault(); e.target.closest('.cb').click(); } };

export function mount(target, ctx) {
  injectCss();
  el = target; C = ctx; data = null; fetchedWeek = undefined; sent = [];
  el.addEventListener('keydown', key);
  el.addEventListener('click', clickPause);
  offCmd = ctx.bus?.on?.('command', onCommand) ?? null;
}
export function update(snap, ctx) {
  if (!el) return;
  C = ctx;
  if (snap?.week !== fetchedWeek) { pending = pendingAuto = null; fetchedWeek = snap?.week; refresh(); }
}
export function unmount() { request++; pending = pendingAuto = null; offCmd?.(); offCmd = null; sent = []; el?.removeEventListener('keydown', key); el?.removeEventListener('click', clickPause); if (el) el.innerHTML = ''; el = null; C = null; }
