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
    return { id: pid, p, name: r.name ?? pid, education: r.education ?? '', heads: sum(head, p), open: sum(open, p), jobless: sum(jobless, p),
      onPlot: sum(onPlot, p), wage: one(wage, p), real: one(real, p), living: one(living, p), literacy: one(lit, p) };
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

/** workforceHtml(model) -> the screen. */
export function workforceHtml(model) {
  const sid = model.stateIds[model.at] ?? '';
  const picker = model.own.length ? `<p class="wf-pick">${icon('state')}Wages in: ${model.own.map((s) => `<button type="button" ${attrs({ class: s === model.at ? 'on' : null, 'data-s': s })}>${esc(model.stateNames?.[s] ?? model.stateIds[s] ?? s)}</button>`).join('')}</p>` : '';
  const cols = 11;
  const plotsEx = model.nid ? `plots:${model.nid}` : null;
  const th = `<tr><th scope="col">${icon('worker')}Profession</th><th class="n">${icon('people')}People</th><th class="n">${icon('worker')}Jobless</th><th class="n">${icon('plot')}On plots</th><th class="n">${icon('building')}Openings</th>`
    + `<th class="n">${icon('coin')}Wage / wk</th><th class="n">${icon('coin')}Real wage</th><th class="n">${icon(model.levels ? 'level' : 'basket')}${model.levels ? 'Living (0-99)' : 'Living'}</th><th class="n">${icon('book')}Literacy</th><th>${icon('book')}Education</th><th></th></tr>`;
  const body = model.rows.map((r) => `<tr data-prof="${esc(r.id)}"><th scope="row">${pfIcon(r.id, r.name, r.p)}${esc(r.name)}</th>`
    + `<td class="n">${heads(r.heads)}</td><td class="n">${su(r.jobless, `jobless:${sid}`)}</td><td class="n">${plotSu(r.onPlot, plotsEx)}</td><td class="n">${su(r.open)}</td>`
    + `<td class="n">${value(r.wage, 'money', { explain: `wage:${sid}:${r.p}` })}</td><td class="n">${value(r.real, 'money', { explain: `realwage:${sid}:${r.p}` })}</td>`
    + `<td class="n">${model.levels ? value(r.living, 'qty', { icon: 'level', explain: `needs:${sid}:${r.p}` }) : value(r.living, 'ratio', { icon: null, explain: `needs:${sid}:${r.p}` })}</td><td class="n">${value(r.literacy, 'pct', { icon: null, explain: `literacy:${sid}:${r.p}` })}</td>`
    + `<td>${esc(r.education)}</td><td></td></tr>${extraLine(r, model, cols)}`).join('');
  const note = model.hasPeople ? '' : `<p class="note tn tn-neutral">${icon('lock')}Professions: not yet (the labour system is not running).</p>`;
  return `<h2>${icon('worker', { size: 20 })}Workforce</h2>${note}`
    + `<p class="lw-dim">${icon('info')}People (thousands), jobless, on family plots and openings (staff units): all your states. Workers on a family plot are at work, not jobless. Wages, living standard and literacy: the state picked below.</p>${picker}`
    + `<div class="wf-wrap"><table class="kt wf"><thead>${th}</thead><tbody>${body}</tbody></table></div>`
    + `<p class="wf-links">${icon('laws')}Laws that move these numbers: <button type="button" data-open="laws">${icon('laws')}Education, Poor relief, Working hours, Combination</button></p>`;
}

const CSS = `.wf-wrap{overflow-x:auto}.wf-extra td{color:var(--dim);font-size:12.5px;white-space:normal}.wf-pick,.wf-links{display:flex;gap:6px;align-items:center;flex-wrap:wrap}.lw-dim{color:var(--dim)}`;

let el = null, ctxRef = null, pickState = null, onClick = null, lastKey = null;

export function mount(target, ctx) {
  el = target; ctxRef = ctx; lastKey = null;
  if (typeof document !== 'undefined' && !document.getElementById('css-workforce')) {
    const s = document.createElement('style'); s.id = 'css-workforce'; s.textContent = CSS; document.head.append(s);
  }
  if (ctx.args?.state != null) { const i = ctx.store.idx?.('states', ctx.args.state); if (i >= 0) pickState = i; }
  el.innerHTML = '<section class="scr-workforce"></section>';
  onClick = (e) => {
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
  el.firstElementChild.innerHTML = workforceHtml(model);
}

export function unmount() {
  if (el && onClick) el.removeEventListener('click', onClick);
  if (el) el.innerHTML = '';
  el = null; ctxRef = null; onClick = null;
}
