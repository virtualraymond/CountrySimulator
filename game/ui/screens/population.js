// Population (P9 U9; specs/P9-screens.md s.8 T17, design ui_screens.md s.13). One row per own state from the P4 S
// arrays (fed, jobless, literacy, city share, housing, rent, disease, births / deaths / migration) and P5 unrest,
// people = Σ pHead over professions. Famine: fed share under 80% for 8 weeks running ⇒ `--neg` + warning (fewer
// weeks: `--warn` + timer, "famine watch"). Every field read with ?. (R8). Relief orders: P2 `override` guarantee /
// export ban of the staple, P4 `quarantine { on }`; open granaries, soup kitchens, buy abroad: owed (lock).
//
// Pure (Node-testable): createFamineWatch(), famineStep(watch, week, fed), famineOf(watch, s), populationModel(...), populationHtml(model).

import { esc, attrs } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { notYet, lockChip, chip, value } from '../kit/chips.js';
import { num } from '../kit/fmt.js';

export const id = 'population';

/** Famine rule (P9 T17): fed < 0.8 for 8 weeks. */
export const FAMINE_FED = 0.8;
export const FAMINE_WEEKS = 8;

/** createFamineWatch() -> { week, streak: number[] } (weeks in a row each state has been under FAMINE_FED). */
export const createFamineWatch = () => ({ week: null, streak: [] });

/**
 * famineStep(watch, week, fed) -> watch: counts one week per state (once per week; a gap in the weeks seen restarts
 * every count, so a famine is only shown after 8 weeks actually watched).
 */
export function famineStep(watch, week, fed) {
  if (!fed || !Number.isInteger(week) || week === watch.week) return watch;
  const gap = watch.week == null || week !== watch.week + 1;
  for (let s = 0; s < fed.length; s++) {
    const low = Number.isFinite(fed[s]) && fed[s] < FAMINE_FED;
    watch.streak[s] = low ? (gap ? 0 : watch.streak[s] ?? 0) + 1 : 0;
  }
  watch.week = week;
  return watch;
}

/** famineOf(watch, s) -> { weeks, famine } */
export function famineOf(watch, s) {
  const w = watch.streak[s] ?? 0;
  return { weeks: w, famine: w >= FAMINE_WEEKS };
}

/** fedCell(v, f, explain) -> fed share with its famine mark (neg + warning at 8 weeks, warn + timer before). */
export function fedCell(v, f, explain) {
  if (!Number.isFinite(v)) return notYet();
  const val = value(v, 'pct', { icon: null, explain });
  if (f.famine) return `${val} ${chip('neg', `famine: ${f.weeks} wk under 80%`, { icon: 'warning' })}`;
  if (f.weeks > 0) return `${val} ${chip('warn', `famine watch ${f.weeks} / ${FAMINE_WEEKS} wk`, { icon: 'timer' })}`;
  return val;
}

/** unrestCell(v, explain): 0..100; up is bad: 60+ neg + warning, 35+ warn + word "rising", else plain. */
export function unrestCell(v, explain) {
  if (!Number.isFinite(v)) return notYet();
  const t = num(v, 0);
  if (v >= 60) return chip('neg', t, { icon: 'warning', explain });
  if (v >= 35) return chip('warn', `${t} uneasy`, { icon: 'timer', explain });
  return value(v, 'qty', { icon: 'unrest', explain });
}

export function staplePick(tables) {
  const rows = tables?.goods?.rows ?? [];
  return rows.find((r) => r.need === 'staple')?.id ?? rows.find((r) => r.id === 'grain')?.id ?? null;
}

/** populationModel(tables, snap, statik, me, watch) -> rows per own state. */
export function populationModel(tables, snap, statik, me = 0, watch = createFamineWatch()) {
  const sn = statik?.stateNation ?? [];
  const nS = sn.length, nP = statik?.ids?.professions?.length ?? 0;
  const ids = statik?.ids?.states ?? [];
  const names = (s) => tables?.states?.rows?.find((r) => r.id === ids[s])?.name ?? ids[s] ?? String(s);
  const A = snap?.arrays ?? {};
  const S = (k) => (A[k] && A[k].length === nS ? A[k] : undefined);
  const head = A.pHead && nP > 0 && A.pHead.length === nS * nP ? A.pHead : undefined;
  const rows = [];
  for (let s = 0; s < nS; s++) {
    if (sn[s] !== me) continue;
    let people;
    if (head) { people = 0; for (let p = 0; p < nP; p++) people += head[s * nP + p]; }
    const g = (k) => S(k)?.[s];
    rows.push({ s, id: ids[s], name: names(s), people, fed: g('fed'), famine: famineOf(watch, s), jobless: g('jobless'), onPlot: g('onPlot'), unrest: g('unrest'),
      literacy: g('literacy'), city: g('cityShare'), housing: g('housing'), rent: g('rent'), disease: g('disease'),
      births: g('births'), deaths: g('deaths'), migIn: g('migIn'), migOut: g('migOut') });
  }
  return { rows, staple: staplePick(tables), watched: watch.week != null };
}

const k = (v, explain = null) => (Number.isFinite(v) ? `<span class="num"${explain ? ` data-explain="${esc(explain)}"` : ''}>${icon('people', { label: 'people' })}${num(v, v < 10 ? 1 : 0)}k</span>` : notYet());

function diseaseCell(v, sid) {
  if (!Number.isFinite(v)) return notYet();
  return v > 0 ? chip('neg', 'cholera', { icon: 'warning', explain: `disease:${sid}` }) : `<span class="chip tn tn-neutral" data-explain="disease:${esc(sid)}">${icon('check')}none</span>`;
}

/** populationHtml(model) -> the screen. */
export function populationHtml(model) {
  const th = `<tr><th scope="col">${icon('state')}State</th><th class="n">${icon('people')}People</th><th>${icon('grain')}Fed</th><th class="n">${icon('worker')}Jobless</th><th class="n">${icon('plot')}On plots</th>`
    + `<th>${icon('unrest')}Unrest</th><th class="n">${icon('book')}Literacy</th><th class="n">${icon('building')}In cities</th><th class="n">${icon('building')}Housing</th>`
    + `<th class="n">${icon('coin')}Rent</th><th>${icon('warning')}Disease</th><th class="n">${icon('people')}Births</th><th class="n">${icon('cross')}Deaths</th>`
    + `<th class="n">${icon('migration')}In</th><th class="n">${icon('migration')}Out</th><th>${icon('cards')}Relief</th></tr>`;
  const body = model.rows.map((r) => {
    const relief = r.famine.weeks > 0 && model.staple
      ? `<button type="button" class="pp-guar" ${attrs({ 'data-state': r.id })}>${icon('shield')}guarantee ${esc(model.staple)}</button>` : '';
    return `<tr data-state="${esc(r.id)}"><th scope="row"><button type="button" class="pp-open" ${attrs({ 'data-open': 'state', 'data-args': JSON.stringify({ state: r.id, tab: 'people' }) })}>${icon('state')}${esc(r.name)}</button></th>`
      + `<td class="n">${k(r.people)}</td><td>${fedCell(r.fed, r.famine, `fed:${r.id}`)}</td>`
      + `<td class="n">${value(r.jobless, 'qty', { icon: 'worker', explain: `jobless:${r.id}` })}</td><td class="n">${value(r.onPlot, 'qty', { icon: 'plot', explain: `plots:${r.id}` })}</td><td>${unrestCell(r.unrest, `unrest:${r.id}`)}</td>`
      + `<td class="n">${value(r.literacy, 'pct', { icon: null, explain: `literacy:${r.id}` })}</td><td class="n">${value(r.city, 'pct', { icon: null })}</td>`
      + `<td class="n">${k(r.housing)}</td><td class="n">${value(r.rent, 'money', { explain: `rent:${r.id}` })}</td><td>${diseaseCell(r.disease, r.id)}</td>`
      + `<td class="n">${value(r.births, 'qty', { icon: null })}</td><td class="n">${value(r.deaths, 'qty', { icon: null, explain: `deaths:${r.id}` })}</td>`
      + `<td class="n">${value(r.migIn, 'qty', { icon: null, explain: `migration:${r.id}` })}</td><td class="n">${value(r.migOut, 'qty', { icon: null, explain: `migration:${r.id}` })}</td>`
      + `<td>${relief}</td></tr>`;
  }).join('');
  const anyFamine = model.rows.some((r) => r.famine.famine);
  const alarm = anyFamine ? `<p class="note tn tn-neg">${icon('warning')}Famine: people have had under 80% of their food for ${FAMINE_WEEKS} weeks or more in ${esc(model.rows.filter((r) => r.famine.famine).map((r) => r.name).join(', '))}.</p>` : '';
  const watch = model.watched ? '' : `<p class="lw-dim">${icon('timer')}Famine watch starts with the next week.</p>`;
  return `<h2>${icon('people', { size: 20 })}Population</h2>${alarm}${watch}`
    + `<div class="pp-wrap"><table class="kt pp"><thead>${th}</thead><tbody>${body}</tbody></table></div>`
    + `<div class="pp-acts"><b>${icon('grain')}Famine relief</b>`
    + (model.staple ? `<button type="button" class="pp-ban" data-good="${esc(model.staple)}">${icon('crossed-export')}Ban ${esc(model.staple)} exports</button>` : '')
    + `${lockChip('open granaries, soup kitchens, buy abroad: not yet')}</div>`
    + `<div class="pp-acts"><b>${icon('warning')}Disease</b><button type="button" class="pp-q" data-on="1">${icon('lock')}Quarantine the ports</button><button type="button" class="pp-q" data-on="0">${icon('check')}Lift the quarantine</button></div>`
    + `<div class="pp-acts"><b>${icon('laws')}Laws</b><button type="button" data-open="laws">${icon('laws')}Housing, Immigration, Movement</button></div>`;
}

const CSS = `.pp-wrap{overflow-x:auto}.pp-open{background:transparent;border-color:transparent;padding:1px 4px}.pp-acts{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:6px 0}.lw-dim{color:var(--dim)}`;

const watch = createFamineWatch();
let subscribed = false;
let el = null, ctxRef = null, onClick = null, lastKey = null;

export function mount(target, ctx) {
  el = target; ctxRef = ctx; lastKey = null;
  if (typeof document !== 'undefined' && !document.getElementById('css-population')) {
    const s = document.createElement('style'); s.id = 'css-population'; s.textContent = CSS; document.head.append(s);
  }
  if (!subscribed && ctx.store?.subscribe) {   // keep watching every week once the screen has been opened
    subscribed = true;
    ctx.store.subscribe((snap) => famineStep(watch, snap?.week, snap?.arrays?.fed));
  }
  el.innerHTML = '<section class="scr-population"></section>';
  onClick = (e) => {
    const g = e.target.closest('.pp-guar');
    if (g) { ctxRef.send({ kind: 'override', args: { kind: 'guarantee', state: g.dataset.state, good: staplePick(ctxRef.tables) } }); return; }
    const b = e.target.closest('.pp-ban');
    if (b) { ctxRef.send({ kind: 'override', args: { kind: 'export_ban', good: b.dataset.good } }); return; }
    const q = e.target.closest('.pp-q');
    if (q) ctxRef.send({ kind: 'quarantine', args: { on: q.dataset.on === '1' } });
  };
  el.addEventListener('click', onClick);
}

export function update(snap, ctx) {
  if (!el || !snap) return;
  ctxRef = ctx;
  famineStep(watch, snap.week, snap.arrays?.fed);
  if (snap.week === lastKey) return;
  lastKey = snap.week;
  el.firstElementChild.innerHTML = populationHtml(populationModel(ctx.tables, snap, ctx.store.static, ctx.me, watch));
}

export function unmount() {
  if (el && onClick) el.removeEventListener('click', onClick);
  if (el) el.innerHTML = '';
  el = null; ctxRef = null; onClick = null;
}
