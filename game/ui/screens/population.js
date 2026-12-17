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
import { num, pct, kHeads } from '../kit/fmt.js';
import { sortRows, nextSort, sortMark, sortAttrs, SORT_CSS } from '../kit/sort.js';
import { treemap } from '../kit/treemap.js';

/** Sort keys of the states table. */
export const PP_SORT = Object.freeze({ name: (r) => r.name, people: (r) => r.people, fed: (r) => r.fed, jobless: (r) => r.jobless, onPlot: (r) => r.onPlot,
  unrest: (r) => r.unrest, literacy: (r) => r.literacy, city: (r) => r.city, housing: (r) => r.housing, rent: (r) => r.rent, disease: (r) => r.disease,
  births: (r) => r.births, deaths: (r) => r.deaths, migIn: (r) => r.migIn, migOut: (r) => r.migOut });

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

/**
 * coreFamine(A, s) -> { weeks, famine, share } from core's own famine state (night 3; snapshot famineS / famCntS from
 * pop/vital.js famineWeek), or null on older snapshots (the screen's own watch then counts). famine: any of the state's
 * profession groups is in famine (share = their part of its people); weeks: else the longest run under 80% fed.
 */
export function coreFamine(A, s) {
  const fs = A?.famineS?.[s], fc = A?.famCntS?.[s];
  if (!Number.isFinite(fs) || !Number.isFinite(fc)) return null;
  return fs > 0 ? { weeks: FAMINE_WEEKS, famine: true, share: fs } : { weeks: fc, famine: false, share: 0 };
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
  if (f.famine && f.share > 0) return `${val}<span class="pp-fm">${chip('neg', `famine · ${pct(f.share)} of people`, { icon: 'warning', title: 'famine: groups that had under 80% of their food for 8 weeks; it ends after 8 weeks over 90%' })}</span>`;
  if (f.famine) return `${val}<span class="pp-fm">${chip('neg', `famine ${f.weeks} wk`, { icon: 'warning', title: `famine: ${f.weeks} weeks under 80% fed` })}</span>`;
  if (f.weeks > 0) return `${val}<span class="pp-fm">${chip('warn', `famine watch ${f.weeks}/${FAMINE_WEEKS}`, { icon: 'timer', title: `famine watch: ${f.weeks} of ${FAMINE_WEEKS} weeks under 80% fed` })}</span>`;
  return val;
}

/** unrestCell(v, explain): 0..100; up is bad: 60+ neg + warning + "high", 35+ warn + "uneasy", else plain (whole numbers throughout). */
export function unrestCell(v, explain) {
  if (!Number.isFinite(v)) return notYet();
  const t = num(v, 0);
  // night 3: 70 read as a bare red "70" beside "47 uneasy", and low values showed decimals ("3.44" beside "29")
  if (v >= 60) return chip('neg', `${t} high`, { icon: 'warning', explain });
  if (v >= 35) return chip('warn', `${t} uneasy`, { icon: 'timer', explain });
  return `<span class="num ex" data-explain="${esc(explain)}" tabindex="0">${icon('unrest', { size: 14 })}${t}</span>`;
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
    let people, profs = null;
    if (head) {
      people = 0; profs = [];
      for (let p = 0; p < nP; p++) {
        people += head[s * nP + p];
        const pid = statik.ids.professions[p];
        profs.push({ id: pid, p, name: tables?.professions?.rows?.find((r) => r.id === pid)?.name ?? pid, heads: head[s * nP + p] });
      }
    }
    const g = (k) => S(k)?.[s];
    rows.push({ s, id: ids[s], name: names(s), people, profs, fed: g('fed'), famine: coreFamine(A, s) ?? famineOf(watch, s), jobless: g('jobless'), onPlot: g('onPlot'), unrest: g('unrest'),
      literacy: g('literacy'), city: g('cityShare'), housing: g('housing'), rent: g('rent'), disease: g('disease'),
      births: g('births'), deaths: g('deaths'), migIn: g('migIn'), migOut: g('migOut'), outCapped: g('outCapped') === 1,
      ages: A.ageS?.length === nS * 3 ? [A.ageS[s * 3], A.ageS[s * 3 + 1], A.ageS[s * 3 + 2]] : null, slum: g('slumS') });
  }
  return { rows, staple: staplePick(tables), watched: watch.week != null || !!A.famineS, nat: nationalRates(rows), nid: statik?.ids?.nations?.[me] ?? null };
}

/**
 * nationalRates(rows) -> { people, births, deaths, natural, net, city } (bible s.13): last month's births, deaths and
 * net movement (in − out, overseas included) per 1,000 people a year (month × 12), and the city share by people.
 */
export function nationalRates(rows) {
  let P = 0, b = 0, d = 0, i = 0, o = 0, c = 0, any = false, sl = 0, anySlum = false;
  const ag = [0, 0, 0]; let anyAge = false;
  for (const r of rows) {
    if (!(r.people > 0)) continue;
    P += r.people; c += (r.city ?? 0) * r.people;
    if (r.ages) { anyAge = true; for (let a = 0; a < 3; a++) ag[a] += r.ages[a]; }
    if (Number.isFinite(r.slum)) { anySlum = true; sl += r.slum; }
    if (Number.isFinite(r.births)) { any = true; b += r.births; d += r.deaths ?? 0; i += r.migIn ?? 0; o += r.migOut ?? 0; }
  }
  if (!(P > 0) || !any) return null;
  const pm = (x) => x * 12 / P * 1000;
  const agT = ag[0] + ag[1] + ag[2];
  // night 3 (bible s.13): age bands (child, work, old shares) and slum share (slum dwellers ÷ city people)
  return { people: P, births: pm(b), deaths: pm(d), natural: pm(b - d), net: pm(i - o), city: c / P,
    ages: anyAge && agT > 0 ? ag.map((x) => x / agT) : null, slum: anySlum && c > 0 ? sl / c : anySlum ? 0 : null };
}

function natHtml(n, nid = null) {
  if (!n) return '';
  const f = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${num(Math.abs(v), 1)}`;
  // night 3 (bible s.0.4): births, deaths, growth and movement open the worker's own ledger (explain vital: by state)
  const VX = { Births: 'births', Deaths: 'deaths', 'Natural growth': 'natural', 'Net movement': 'net' };
  const cell = (ic, label, v, cls = 'tn-neutral', mark = '') => `<span class="pp-nat-c chip tn ${cls}">${icon(ic)}${esc(label)} <b${nid != null && VX[label] ? ` class="ex" data-explain="${esc(`vital:${nid}:${VX[label]}`)}" tabindex="0"` : ''}>${mark}${esc(v)}</b></span>`;
  return `<div class="pp-nat">`
    + cell('people', 'Births', `${num(n.births, 1)}‰`)
    + cell('cross', 'Deaths', `${num(n.deaths, 1)}‰`, n.deaths > n.births ? 'tn-neg' : 'tn-neutral', n.deaths > n.births ? '▲ ' : '')
    + cell('people', 'Natural growth', `${f(n.natural)}‰`, n.natural < 0 ? 'tn-neg' : 'tn-pos', n.natural < 0 ? '▼ ' : '▲ ')
    + cell('migration', 'Net movement', `${f(n.net)}‰`, n.net < -2 ? 'tn-neg' : n.net > 2 ? 'tn-pos' : 'tn-neutral', n.net < -2 ? '▼ ' : n.net > 2 ? '▲ ' : '')
    + cell('building', 'In cities', `${num(n.city * 100, 0)}%`)
    + (n.slum != null ? cell('warning', 'In slums', `${num(n.slum * 100, 0)}% of city people`, n.slum > 0.2 ? 'tn-neg' : n.slum > 0.05 ? 'tn-warn' : 'tn-neutral') : '')
    + (n.ages ? cell('people', 'Ages', `${num(n.ages[0] * 100, 0)}% children · ${num(n.ages[1] * 100, 0)}% working · ${num(n.ages[2] * 100, 0)}% old`) : '')
    + `<small>last month, per 1,000 people a year; movement counts other states and overseas</small></div>`;
}

/** heads(v, explain) -> a monthly head count (v in thousands) as whole people: "1,430", not a bare "1.43" (night 3). */
export const heads = (v, explain = null) => (Number.isFinite(v)
  ? `<span class="num${explain ? ' ex' : ''}"${explain ? ` data-explain="${esc(explain)}" tabindex="0"` : ''}>${esc(kHeads(v))}</span>` : notYet());   // night 3: one unit across the table (was 6,786 beside 504k)
const k = (v, explain = null) => (Number.isFinite(v) ? `<span class="num"${explain ? ` data-explain="${esc(explain)}"` : ''}>${icon('people', { label: 'people' })}${kHeads(v)}</span>` : notYet());   // night 3: "0.0k" read as broken

function diseaseCell(v, sid) {
  if (!Number.isFinite(v)) return notYet();
  return v > 0 ? chip('neg', 'cholera', { icon: 'warning', explain: `disease:${sid}` }) : `<span class="chip tn tn-neutral" data-explain="disease:${esc(sid)}">${icon('check')}none</span>`;
}

const sbar = (v, colour) => (Number.isFinite(v) ? `<span class="pp-bar" style="--c:${colour}"><i style="width:${Math.max(0, Math.min(100, v * 100)).toFixed(1)}%"></i></span>` : '');

/** profRow(r, open) -> the nested row of one state: who lives there (stacked bar by profession + the larger groups). */
function profRow(r, open) {
  if (!r.profs?.length || !(r.people > 0)) return '';
  const segs = r.profs.filter((x) => x.heads > 0).map((x) => `<i style="width:${(x.heads / r.people * 100).toFixed(2)}%;background:var(--pf-${x.p})" title="${esc(x.name)} ${esc(num(x.heads, 1))}k"></i>`).join('');
  const top = r.profs.filter((x) => x.heads > 0).sort((a, b) => b.heads - a.heads).slice(0, 6)
    .map((x) => `<span class="pp-pf"><i style="background:var(--pf-${x.p})"></i>${esc(x.name)} <b>${esc(num(x.heads, x.heads < 10 ? 1 : 0))}k</b> <small>${esc(num(x.heads / r.people * 100, 0))}%</small></span>`).join('');
  return `<tr class="pp-sub${open ? ' on' : ''}" data-of="${esc(r.id)}"><td colspan="16"><div class="pp-comp"><span class="pp-stack" role="img" aria-label="people by profession">${segs}</span><div class="pp-pfs">${top}`
    + `<button type="button" ${attrs({ 'data-open': 'workforce', 'data-args': JSON.stringify({ state: r.id }) })}>${icon('worker')}See workers in ${esc(r.name)}</button></div></div></td></tr>`;
}

/**
 * compositionHtml(model) -> UI rework s.10: your people by profession and by state, as two treemaps (the sim keeps no culture per person,
 * so the second cut is the state they live in).
 */
export function compositionHtml(model) {
  const byProf = new Map();
  for (const r of model.rows) for (const q of r.profs ?? []) if (q.heads > 0) { const c = byProf.get(q.id) ?? { label: q.name, value: 0, icon: 'worker', color: `var(--pf-${q.p})`, href: { open: 'workforce', args: { prof: q.id } } }; c.value += q.heads; byProf.set(q.id, c); }
  const byState = model.rows.filter((r) => r.people > 0).map((r) => ({ label: r.name, value: r.people, icon: 'state', href: { open: 'state', args: { state: r.id } } }));
  const tm = (items, title) => treemap(items, { w: 220, h: 150, top: 5, fmt: (v) => kHeads(v), title });
  return `<div class="pp-tms"><div>${tm([...byProf.values()], 'People by profession')}</div><div>${tm(byState, 'People by state')}</div></div>`;
}

/** populationHtml(model, open) -> the screen (open = Set of state ids whose profession row shows). */
export function populationHtml(model, open = new Set(), sort = null) {
  const h = (k, ic, label, n = true) => `<th scope="col"${n ? ' class="n"' : ''} ${sortAttrs('population', k, sort, label)}>${icon(ic)}${esc(label)}${sortMark(sort, k)}</th>`;
  const th = `<tr>${h('name', 'state', 'State', false)}${h('people', 'people', 'People')}${h('fed', 'grain', 'Fed', false)}${h('jobless', 'worker', 'Unemployed')}${h('onPlot', 'plot', 'In subsistence farming')}`
    + `${h('unrest', 'unrest', 'Turmoil', false)}${h('literacy', 'book', 'Literacy')}${h('city', 'building', 'In cities')}${h('housing', 'building', 'Housing')}`
    + `${h('rent', 'coin', 'Rent')}${h('disease', 'warning', 'Disease', false)}${h('births', 'people', 'Births / mo')}${h('deaths', 'cross', 'Deaths / mo')}`
    + `${h('migIn', 'migration', 'In / mo')}${h('migOut', 'migration', 'Out / mo')}<th>${icon('cards')}Relief</th></tr>`;
  const body = sortRows(model.rows, sort, PP_SORT).map((r) => {
    const relief = r.famine.weeks > 0 && model.staple
      ? `<button type="button" class="pp-guar" ${attrs({ 'data-state': r.id })}>${icon('shield')}Guarantee ${esc(model.staple)} supply</button>` : '';
    const isOpen = open.has(r.id);
    return `<tr data-state="${esc(r.id)}" class="pp-row${isOpen ? ' open' : ''}"><th scope="row">${r.profs?.length ? `<button type="button" class="pp-chev" data-toggle-state="${esc(r.id)}" aria-expanded="${isOpen}" title="${isOpen ? 'hide' : 'show'} who lives here">${isOpen ? '⌄' : '›'}</button>` : ''}<button type="button" class="pp-open" ${attrs({ 'data-open': 'state', 'data-args': JSON.stringify({ state: r.id, tab: 'people' }) })}>${icon('state')}${esc(r.name)}</button></th>`
      + `<td class="n">${k(r.people)}</td><td>${sbar(r.fed, r.fed < 0.8 ? 'var(--neg)' : r.fed < 1 ? 'var(--warn)' : 'var(--pos)')}${fedCell(r.fed, r.famine, `fed:${r.id}`)}</td>`
      + `<td class="n">${heads(r.jobless, `jobless:${r.id}`)}</td><td class="n">${heads(r.onPlot, `plots:${r.id}`)}</td><td>${unrestCell(r.unrest, `unrest:${r.id}`)}</td>`
      + `<td class="n">${value(r.literacy, 'pct', { icon: null, explain: `literacy:${r.id}` })}</td><td class="n">${sbar(r.city, 'var(--info)')}${value(r.city, 'pct', { icon: null })}</td>`
      + `<td class="n">${k(r.housing)}</td><td class="n">${value(r.rent, 'money', { explain: `rent:${r.id}` })}</td><td>${diseaseCell(r.disease, r.id)}</td>`
      + `<td class="n">${heads(r.births)}</td><td class="n">${heads(r.deaths, `deaths:${r.id}`)}</td>`
      + `<td class="n">${heads(r.migIn, `migration:${r.id}`)}</td><td class="n">${heads(r.migOut, `migration:${r.id}`)}${r.outCapped ? ' <small class="tn tn-warn" title="This state hit the monthly limit: at most a set share of its people a month can leave">capped</small>' : ''}</td>`
      + `<td>${relief}</td></tr>${profRow(r, isOpen)}`;
  }).join('');
  const anyFamine = model.rows.some((r) => r.famine.famine);
  const alarm = anyFamine ? `<p class="note tn tn-neg">${icon('warning')}Famine: people have had under 80% of their food for ${FAMINE_WEEKS} weeks or more in ${esc(model.rows.filter((r) => r.famine.famine).map((r) => r.name).join(', '))}.</p>` : '';
  const watch = model.watched ? '' : `<p class="lw-dim">${icon('timer')}Famine watch starts with the next week.</p>`;
  const tot = model.rows.reduce((a, r) => a + (Number.isFinite(r.people) ? r.people : 0), 0);
  return `${alarm}${watch}${natHtml(model.nat, model.nid)}${compositionHtml(model)}<div class="sect-h">${icon('state')}Your states<small class="pp-sm">${model.rows.length} states · ${Number.isFinite(tot) && tot > 0 ? `${esc(num(tot, 0))}k people` : 'people: not yet'} · open a state (›) for who lives there</small></div>`
    + `<div class="pp-wrap"><table class="kt pp"><thead>${th}</thead><tbody>${body}</tbody></table></div>`
    + `<div class="sect-h">${icon('cards')}Decisions</div><div class="pp-acts"><b>${icon('grain')}Famine relief</b>`
    // night 3: the button gave no sign the ban was on (it showed only on Trade › Overrides): now it says so and how long
    + (model.staple ? (model.banLeft > 0 ? chip('info', `${model.staple} exports banned: ${model.banLeft} wk left`, { icon: 'crossed-export', title: 'cancel or renew it in Trade, under Trade orders' })
      : `<button type="button" class="pp-ban" data-good="${esc(model.staple)}">${icon('crossed-export')}Ban ${esc(model.staple)} exports</button>`) : '')
    + `${lockChip('Open granaries, soup kitchens and buying abroad: not yet available')}</div>`
    + `<div class="pp-acts"><b>${icon('warning')}Disease</b><button type="button" class="pp-q" data-on="1">${icon('lock')}Quarantine the ports</button><button type="button" class="pp-q" data-on="0">${icon('check')}Lift the quarantine</button></div>`
    + `<div class="pp-acts"><b>${icon('laws')}Laws</b><button type="button" data-open="laws">${icon('laws')}Open Laws: housing and migration</button></div>`
    // bible s.13: sanitation and tenements (links to build), through the building planner (night 3)
    + `<div class="pp-acts"><b>${icon('crane')}Build</b>${[['tenements', 'Tenements'], ['sanitation_works', 'Sanitation works'], ['hospital', 'Hospital']].map(([t, l]) => `<button type="button" ${attrs({ 'data-open': 'planner', 'data-args': JSON.stringify({ type: t }) })}>${icon('crane')}Build ${esc(l.toLowerCase())}</button>`).join('')}</div>`;
}

const CSS = `
.pp-tms { display: flex; flex-wrap: wrap; gap: 24px; margin: 8px 0 12px; }
.pp-wrap { overflow-x: auto; }
.pp-fm { display: block; margin-top: 2px; } .pp-fm .chip { font-size: 11px; padding: 0 5px; }
.pp-wrap table.kt th, .pp-wrap table.kt td { padding-left: 6px; padding-right: 6px; } .pp-wrap table.kt th { white-space: normal; line-height: 1.15; }
.pp-wrap table.kt th[scope="row"] { white-space: nowrap; }   /* night 3: Kelquinsund wrapped under its chevron */
.pp-nat { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; margin: 0 0 8px; } .pp-nat small { color: var(--dim); font-style: italic; }
.pp-open { background: transparent; border-color: transparent; box-shadow: none; padding: 1px 4px; font-weight: 600; }
.pp-open:hover:not([disabled]) { background: #ffffff10; }
.pp-row { cursor: pointer; }
.pp-chev { width: 18px; height: 22px; padding: 0; justify-content: center; background: none; border: none; box-shadow: none; color: var(--gold); font-size: 17px; }
.pp-bar { display: inline-block; width: 46px; height: 7px; margin-right: 5px; border-radius: 4px; background: #0008; box-shadow: inset 0 1px 2px #000; overflow: hidden; vertical-align: middle; }
.pp-bar i { display: block; height: 100%; background: var(--c); }
tr.pp-row.open { background: var(--row-hi); }
table.kt tbody tr.pp-sub { display: none; background: linear-gradient(180deg, #1c262d, #162026); }
table.kt tbody tr.pp-sub.on { display: table-row; }
table.kt tbody tr.pp-sub td { white-space: normal; padding: 6px 10px 8px 34px; }
.pp-comp { display: flex; flex-direction: column; gap: 6px; }
.pp-stack { display: flex; height: 14px; border-radius: 3px; overflow: hidden; border: 1px solid #000; box-shadow: inset 0 1px 0 #fff3; max-width: 640px; }
.pp-stack i { display: block; height: 100%; box-shadow: inset -1px 0 0 #0006; }
.pp-pfs { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; font-size: 12.5px; }
.pp-pf { display: inline-flex; gap: 4px; align-items: center; } .pp-pf i { width: 10px; height: 10px; border-radius: 2px; border: 1px solid #000; }
.pp-pf small { color: var(--dim); }
.pp-acts { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin: 6px 0; padding: 6px 8px; background: var(--row); border: 1px solid #6f603866; }
.pp-acts > b { min-width: 120px; display: inline-flex; gap: 5px; align-items: center; color: var(--gold-hi); font-weight: 600; }
.pp-sm { margin-left: auto; font: italic 11.5px var(--serif); color: var(--dim); font-variant: normal; letter-spacing: 0; }
.lw-dim { color: var(--dim); }
.scr-population > .sect-h:first-child { margin-top: 0; }
`;
let openStates = new Set(), ppSort = { key: null, dir: -1 };

const watch = createFamineWatch();
let subscribed = false;
let el = null, ctxRef = null, onClick = null, lastKey = null;

export function captureVisit() { return { sort: ppSort, open: [...openStates] }; }
export function restoreVisit(v) { if (!v) return; ppSort = v.sort ?? ppSort; openStates = new Set(v.open ?? []); lastKey = null; }

export function mount(target, ctx) {
  el = target; ctxRef = ctx; lastKey = null;
  if (typeof document !== 'undefined') {
    let s = document.getElementById('css-population');
    if (!s) { s = document.createElement('style'); s.id = 'css-population'; document.head.append(s); }
    s.textContent = CSS + SORT_CSS;
  }
  if (!subscribed && ctx.store?.subscribe) {   // keep watching every week once the screen has been opened
    subscribed = true;
    ctx.store.subscribe((snap) => famineStep(watch, snap?.week, snap?.arrays?.fed));
  }
  el.innerHTML = '<section class="scr-population"></section>';
  onClick = (e) => {
    const so = e.target.closest('[data-sort-scope="population"]');
    if (so) { ppSort = nextSort(ppSort, so.dataset.sort, so.dataset.sort !== 'name'); lastKey = null; update(ctxRef.store.snap, ctxRef); return; }
    const t = e.target.closest('[data-toggle-state]');
    if (t) { const k2 = t.dataset.toggleState; if (openStates.has(k2)) openStates.delete(k2); else openStates.add(k2); lastKey = null; update(ctxRef.store.snap, ctxRef); return; }
    const pr = e.target.closest('tr.pp-row');   // a click anywhere on a state row opens/closes who lives there
    if (pr && pr.querySelector('.pp-chev') && !e.target.closest('button, a, input, select, [data-explain], [data-open]')) {
      const k2 = pr.dataset.state; if (openStates.has(k2)) openStates.delete(k2); else openStates.add(k2); lastKey = null; update(ctxRef.store.snap, ctxRef); return; }
    const g = e.target.closest('.pp-guar');
    if (g) { ctxRef.send({ kind: 'override', args: { kind: 'guarantee', state: g.dataset.state, good: staplePick(ctxRef.tables) } });
      g.outerHTML = chip('info', 'guarantee ordered: from next week', { icon: 'shield' }); return; }
    const b = e.target.closest('.pp-ban');
    if (b) { ctxRef.send({ kind: 'override', args: { kind: 'export_ban', good: b.dataset.good } });
      b.outerHTML = chip('info', `${b.dataset.good} export ban ordered: from next week`, { icon: 'crossed-export' }); return; }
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
  const model = populationModel(ctx.tables, snap, ctx.store.static, ctx.me, watch);
  { const nid = ctx.store.static?.ids?.nations?.[ctx.me], ban = (ctx.store.lists?.overrides ?? []).find((o) => o.kind === 'export_ban' && o.nation === nid && (o.good === model.staple || o.good == null) && !o.state);
    model.banLeft = ban ? Math.max(0, (ban.until ?? snap.week) - snap.week) : 0; }
  el.firstElementChild.innerHTML = populationHtml(model, openStates, ppSort);
}

export function unmount() {
  if (el && onClick) el.removeEventListener('click', onClick);
  if (el) el.innerHTML = '';
  el = null; ctxRef = null; onClick = null;
}
