// Workforce (P9 U9; specs/P9-screens.md s.8 T16, design ui_screens.md s.12). Eleven rows in professions table order.
// National columns are plain sums over your states of the P4 SP arrays (heads `pHead`, openings `pOpen`, jobless
// `pJobless`); the wage columns are one state's values (`pWage`, `pRealWage`, `pLiving`, `pLiteracy`), the capital by
// default, picked with the state buttons. P10: "On plots" beside Jobless (`pOnPlot`: at work on a family plot, not
// jobless; owner Q1) and the living-standard level 0..99 (`pWl`; worlds without it: the basket position `pLiving`). Extra lines under Cottagers (surplus sold, farm levels: owed by P4) and
// Servants (who employs them; their wage next to the Farmhands' wage). Every field read with ?. (R8).
//
// Pure builders (Node-testable): workforceModel(tables, snap, statik, me, state), workforceHtml(model).

import { esc, attrs } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { notYet, value } from '../kit/chips.js';
import { num } from '../kit/fmt.js';

export const id = 'workforce';

/** Profession glyphs (professions ids), drawn in the profession colour --pf-<row index>. */
export const PF_GLYPH = Object.freeze({
  cottagers: '🏡', farmhands: '🌾', servants: '🧹', hands: '⚒', operatives: '🧵', mechanics: '🔧', bookkeepers: '📒',
  merchants: '💼', professionals: '🎓', proprietors: '🏭', gentry: '🎩',
});
export const pfIcon = (pid, name, p) => `<span class="ic ic-glyph" role="img" aria-label="${esc(name)}" style="color:var(--pf-${p})">${PF_GLYPH[pid] ?? '👷'}</span>`;

/** sp(a, nS, nP) -> the array only when it really is state x profession (length nS x nP), else undefined (R8). */
const sp = (a, nS, nP) => (a && nP > 0 && a.length === nS * nP ? a : undefined);

/** workforceModel(tables, snap, statik, me, state) -> rows of the table plus the state the wage columns show. */
export function workforceModel(tables, snap, statik, me = 0, state = null) {
  const rows = tables?.professions?.rows ?? [];
  const ids = statik?.ids?.professions ?? rows.map((r) => r.id);
  const stateNation = statik?.stateNation ?? [];
  const nS = stateNation.length, nP = ids.length;
  const own = stateNation.map((n, s) => (n === me ? s : -1)).filter((s) => s >= 0);
  const cap = statik?.capital?.[me];
  const at = Number.isInteger(state) && own.includes(state) ? state : own.includes(cap) ? cap : own[0] ?? -1;
  const A = snap?.arrays ?? {};
  const head = sp(A.pHead, nS, nP), open = sp(A.pOpen, nS, nP), jobless = sp(A.pJobless, nS, nP), onPlot = sp(A.pOnPlot, nS, nP);
  const wage = sp(A.pWage, nS, nP), real = sp(A.pRealWage, nS, nP), lit = sp(A.pLiteracy, nS, nP);
  const wl = sp(A.pWl, nS, nP), living = wl ?? sp(A.pLiving, nS, nP);
  const sum = (a, p) => { if (!a) return undefined; let t = 0; for (const s of own) t += a[s * nP + p]; return t; };
  const one = (a, p) => (a && at >= 0 ? a[at * nP + p] : undefined);
  const list = ids.map((pid, p) => {
    const r = rows.find((q) => q.id === pid) ?? {};
    const at1 = (a, s) => (a ? a[s * nP + p] : undefined);
    const byState = own.map((s) => ({ s, heads: at1(head, s), open: at1(open, s), jobless: at1(jobless, s), onPlot: at1(onPlot, s),
      wage: at1(wage, s), real: at1(real, s), living: at1(living, s), literacy: at1(lit, s) }));
    return { id: pid, p, name: r.name ?? pid, education: r.education ?? '', heads: sum(head, p), open: sum(open, p), jobless: sum(jobless, p),
      onPlot: sum(onPlot, p), wage: one(wage, p), real: one(real, p), living: one(living, p), literacy: one(lit, p), byState };
  });
  const stateIds = statik?.ids?.states ?? [];
  const stateNames = stateIds.map((sid) => tables?.states?.rows?.find((r) => r.id === sid)?.name ?? sid);
  return { rows: list, own, at, stateIds, stateNames, hasPeople: !!head, levels: !!wl, plots: !!onPlot, nid: statik?.ids?.nations?.[me] ?? null };
}

const heads = (v, explain = null) => (Number.isFinite(v) ? `<span class="num"${explain ? ` data-explain="${esc(explain)}"` : ''}>${icon('people', { label: 'people' })}${num(v, v < 10 ? 1 : 0)}k</span>` : notYet());

const su = (v, explain = null) => (Number.isFinite(v) ? `<span class="num"${explain ? ` data-explain="${esc(explain)}"` : ''}>${icon('worker', { label: 'staff units' })}${num(v, v < 10 ? 1 : 0)}</span>` : notYet());

const plotSu = (v, explain = null) => (Number.isFinite(v) ? `<span class="num"${explain ? ` data-explain="${esc(explain)}"` : ''}>${icon('plot', { label: 'on family plots' })}${num(v, v < 10 ? 1 : 0)}</span>` : notYet());

function extraLine(r, model, cols) {
  const sid = model.stateIds[model.at] ?? '';
  if (r.id === 'cottagers') {
    return `<tr class="wf-extra"><td></td><td colspan="${cols - 1}">${icon('info')}Cottagers: share selling surplus ${notYet()} · farm levels owned ${notYet()}</td></tr>`;
  }
  if (r.id === 'servants') {
    const fh = model.rows.find((q) => q.id === 'farmhands');
    return `<tr class="wf-extra"><td></td><td colspan="${cols - 1}">${icon('info')}Servants work for Gentry, Proprietors and well-off households. Wage ${value(r.wage, 'money', { explain: `wage:${sid}:${r.p}` })} a week against Farmhands ${value(fh?.wage, 'money', { explain: fh ? `wage:${sid}:${fh.p}` : null })}</td></tr>`;
  }
  return '';
}

const bar = (v, top, colour) => (Number.isFinite(v) && top > 0 ? `<span class="wf-bar" style="--c:${colour}"><i style="width:${Math.max(0, Math.min(100, v / top * 100)).toFixed(1)}%"></i></span>` : '');

/** subRows(r, model, cols) -> the nested per-state rows of one profession (shown when it is open). */
function subRows(r, model, open) {
  if (!r.byState?.length) return '';
  const top = Math.max(0, ...r.byState.map((x) => (Number.isFinite(x.heads) ? x.heads : 0)));
  return r.byState.map((x) => {
    const sid = model.stateIds[x.s] ?? '';
    return `<tr class="wf-sub${open ? ' on' : ''}" data-of="${esc(r.id)}"><th scope="row"><button type="button" class="wf-st" ${attrs({ 'data-open': 'state', 'data-args': JSON.stringify({ state: sid, tab: 'workforce' }) })}>${icon('state', { size: 13 })}${esc(model.stateNames?.[x.s] ?? sid)}</button></th>`
      + `<td class="n">${bar(x.heads, top, `var(--pf-${r.p})`)}${heads(x.heads)}</td><td class="n">${su(x.jobless, `jobless:${sid}`)}</td><td class="n">${plotSu(x.onPlot, `plots:${sid}`)}</td><td class="n">${su(x.open)}</td>`
      + `<td class="n">${value(x.wage, 'money', { explain: `wage:${sid}:${r.p}` })}</td><td class="n">${value(x.real, 'money', { explain: `realwage:${sid}:${r.p}` })}</td>`
      + `<td class="n">${model.levels ? value(x.living, 'qty', { icon: 'level', explain: `needs:${sid}:${r.p}` }) : value(x.living, 'ratio', { icon: null, explain: `needs:${sid}:${r.p}` })}</td><td class="n">${value(x.literacy, 'pct', { icon: null, explain: `literacy:${sid}:${r.p}` })}</td><td></td><td></td></tr>`;
  }).join('');
}

/** workforceHtml(model, open) -> the screen (open = Set of profession ids whose per-state rows show). */
export function workforceHtml(model, open = new Set()) {
  const sid = model.stateIds[model.at] ?? '';
  const picker = model.own.length ? `<div class="wf-pick"><span>${icon('state')}Wages in</span>${model.own.map((s) => `<button type="button" ${attrs({ class: s === model.at ? 'on' : null, 'data-s': s })}>${esc(model.stateNames?.[s] ?? model.stateIds[s] ?? s)}</button>`).join('')}</div>` : '';
  const cols = 11;
  const plotsEx = model.nid ? `plots:${model.nid}` : null;
  const topH = Math.max(0, ...model.rows.map((r) => (Number.isFinite(r.heads) ? r.heads : 0)));
  const topJ = Math.max(0, ...model.rows.map((r) => (Number.isFinite(r.jobless) ? r.jobless : 0)));
  const th = `<tr><th scope="col">${icon('worker')}Profession</th><th class="n">${icon('people')}People</th><th class="n">${icon('worker')}Jobless</th><th class="n">${icon('plot')}On plots</th><th class="n">${icon('building')}Openings</th>`
    + `<th class="n">${icon('coin')}Wage / wk</th><th class="n">${icon('coin')}Real wage</th><th class="n">${icon(model.levels ? 'level' : 'basket')}${model.levels ? 'Living (0-99)' : 'Living'}</th><th class="n">${icon('book')}Literacy</th><th>${icon('book')}Education</th><th></th></tr>`;
  const body = model.rows.map((r) => {
    const isOpen = open.has(r.id);
    return `<tr data-prof="${esc(r.id)}" class="wf-row${isOpen ? ' open' : ''}" style="--gc:var(--pf-${r.p})"><th scope="row"><span class="wf-pn">`
    + `${r.byState?.length ? `<button type="button" class="wf-chev" data-toggle-prof="${esc(r.id)}" aria-expanded="${isOpen}" title="${isOpen ? 'hide' : 'show'} each state">${isOpen ? '⌄' : '›'}</button>` : ''}`
    + `<span class="medal wf-md">${pfIcon(r.id, r.name, r.p)}</span>${esc(r.name)}</span></th>`
    + `<td class="n">${bar(r.heads, topH, `var(--pf-${r.p})`)}${heads(r.heads)}</td><td class="n">${bar(r.jobless, topJ, 'var(--neg)')}${su(r.jobless, `jobless:${sid}`)}</td><td class="n">${plotSu(r.onPlot, plotsEx)}</td><td class="n">${su(r.open)}</td>`
    + `<td class="n">${value(r.wage, 'money', { explain: `wage:${sid}:${r.p}` })}</td><td class="n">${value(r.real, 'money', { explain: `realwage:${sid}:${r.p}` })}</td>`
    + `<td class="n">${model.levels ? value(r.living, 'qty', { icon: 'level', explain: `needs:${sid}:${r.p}` }) : value(r.living, 'ratio', { icon: null, explain: `needs:${sid}:${r.p}` })}</td><td class="n">${value(r.literacy, 'pct', { icon: null, explain: `literacy:${sid}:${r.p}` })}</td>`
    + `<td class="wf-ed" title="${esc(r.education)}">${esc(r.education)}</td><td></td></tr>${extraLine(r, model, cols)}${subRows(r, model, isOpen)}`;
  }).join('');
  const note = model.hasPeople ? '' : `<p class="note tn tn-neutral">${icon('lock')}Professions: not yet (the labour system is not running).</p>`;
  return `${note}<div class="sect-h">${icon('worker')}Professions<small class="wf-sm">people (thousands), jobless, on plots and openings (staff units) in all your states; wages, living and literacy in the state picked</small></div>`
    + `${picker}<div class="wf-wrap"><table class="kt wf"><thead>${th}</thead><tbody>${body}</tbody></table></div>`
    + `<p class="lw-dim">${icon('info')}Workers on a family plot are at work, not jobless. Open a profession (›) for each of your states.</p>`
    + `<div class="sect-h">${icon('laws')}Laws that move these numbers</div><p class="wf-links"><button type="button" data-open="laws">${icon('laws')}Education, Poor relief, Working hours, Combination</button></p>`;
}

const CSS = `
.wf-wrap { overflow-x: auto; }
table.kt.wf th[scope=row] { font-weight: 600; }
.wf-pn { display: inline-flex; gap: 6px; align-items: center; }
.wf-chev { width: 18px; height: 22px; padding: 0; justify-content: center; background: none; border: none; box-shadow: none; color: var(--gold); font-size: 17px; }
.wf-md { width: 28px; height: 28px; font-size: 15px; }
.wf-md .ic { width: auto !important; height: auto !important; }
.wf-bar { display: inline-block; width: 54px; height: 7px; margin-right: 6px; border-radius: 4px; background: #0008; box-shadow: inset 0 1px 2px #000; overflow: hidden; vertical-align: middle; }
.wf-bar i { display: block; height: 100%; background: linear-gradient(180deg, color-mix(in srgb, var(--c) 100%, #fff 25%), var(--c)); }
.wf-extra td { color: var(--dim); font-size: 12.5px; white-space: normal; }
table.kt tbody tr.wf-sub { display: none; background: linear-gradient(180deg, #1c262d, #162026); font-size: 12.5px; }
table.kt tbody tr.wf-sub.on { display: table-row; }
table.kt tbody tr.wf-sub th { padding-left: 34px; }
.wf-st { padding: 1px 8px; font-size: 12.5px; background: linear-gradient(180deg, #33455a, #223142); }
tr.wf-row.open { background: var(--row-hi); }
.wf-pick { display: flex; gap: 4px; align-items: center; flex-wrap: wrap; margin: 4px 0 6px; }
.wf-pick > span { color: var(--dim); display: inline-flex; gap: 4px; align-items: center; margin-right: 4px; }
.wf-pick button { padding: 2px 9px; font-size: 12.5px; }
.wf-sm { margin-left: auto; font: italic 11.5px var(--serif); color: var(--dim); font-variant: normal; letter-spacing: 0; }
.wf-links { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.wf-ed { color: var(--dim); font-size: 12px; max-width: 200px; overflow: hidden; text-overflow: ellipsis; }
.lw-dim { color: var(--dim); font-size: 12.5px; }
.scr-workforce > .sect-h:first-child { margin-top: 0; }
`;
let openProfs = new Set();

let el = null, ctxRef = null, pickState = null, onClick = null, lastKey = null;

export function mount(target, ctx) {
  el = target; ctxRef = ctx; lastKey = null;
  if (typeof document !== 'undefined') {
    let s = document.getElementById('css-workforce');
    if (!s) { s = document.createElement('style'); s.id = 'css-workforce'; document.head.append(s); }
    s.textContent = CSS;
  }
  if (ctx.args?.state != null) { const i = ctx.store.idx?.('states', ctx.args.state); if (i >= 0) pickState = i; }
  el.innerHTML = '<section class="scr-workforce"></section>';
  onClick = (e) => {
    const t = e.target.closest('[data-toggle-prof]');
    if (t) { const k = t.dataset.toggleProf; if (openProfs.has(k)) openProfs.delete(k); else openProfs.add(k); lastKey = null; update(ctxRef.store.snap, ctxRef); return; }
    const b = e.target.closest('.wf-pick [data-s]');
    if (b) { pickState = Number(b.dataset.s); lastKey = null; update(ctxRef.store.snap, ctxRef); }
  };
  el.addEventListener('click', onClick);
}

export function update(snap, ctx) {
  if (!el || !snap) return;
  ctxRef = ctx;
  const model = workforceModel(ctx.tables, snap, ctx.store.static, ctx.me, pickState);
  const key = JSON.stringify([snap.week, model.at]);
  if (key === lastKey) return;
  lastKey = key;
  el.firstElementChild.innerHTML = workforceHtml(model, openProfs);
}

export function unmount() {
  if (el && onClick) el.removeEventListener('click', onClick);
  if (el) el.innerHTML = '';
  el = null; ctxRef = null; onClick = null;
}
