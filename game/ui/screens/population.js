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
import { num, pct, kHeads, qtyText } from '../kit/fmt.js';
import { bestActHtml, leverTitle } from '../kit/acts.js';
import { sortRows, nextSort, sortMark, sortAttrs, SORT_CSS } from '../kit/sort.js';
import { treemap } from '../kit/treemap.js';

/** Sort keys of the states table. */
export const PP_SORT = Object.freeze({ name: (r) => r.name, people: (r) => r.people, fed: (r) => r.fed, jobless: (r) => r.jobless, onPlot: (r) => r.onPlot,
  unrest: (r) => r.unrest, living: (r) => r.living, literacy: (r) => r.literacy, city: (r) => r.city, housing: (r) => r.housing, rent: (r) => r.rent, disease: (r) => r.disease,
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

/** stateLiving(A, s, nP) -> head-weighted mean living-standard level of a state (pWl 0..99, else pLiving), or undefined. */
function stateLiving(A, s, nP) {
  const lv = A.pWl ?? A.pLiving, hd = A.pHead;
  if (!lv || !hd || !(nP > 0) || lv.length < (s + 1) * nP) return undefined;
  let w = 0, t = 0;
  for (let p = 0; p < nP; p++) { const h = hd[s * nP + p], v = lv[s * nP + p]; if (h > 0 && Number.isFinite(v)) { w += h; t += h * v; } }
  return w > 0 ? t / w : undefined;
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
      living: stateLiving(A, s, nP),
      ages: A.ageS?.length === nS * 3 ? [A.ageS[s * 3], A.ageS[s * 3 + 1], A.ageS[s * 3 + 2]] : null, slum: g('slumS') });
  }
  return { rows, staple: staplePick(tables), watched: watch.week != null || !!A.famineS, nat: nationalRates(rows), nid: statik?.ids?.nations?.[me] ?? null, lit: litShare(rows) };
}

/** litShare(rows) -> people-weighted literacy (0..1) over the rows, or null. */
export function litShare(rows) {
  let P = 0, t = 0;
  for (const r of rows) if (r.people > 0 && Number.isFinite(r.literacy)) { P += r.people; t += r.literacy * r.people; }
  return P > 0 ? t / P : null;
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

function natHtml(n, nid = null, lit = null, tot = null) {
  const DASH = '<span class="num" title="fills after the first week">—</span>';
  const f = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${num(Math.abs(v), 1)}`;
  const cell = (ic, label, v, cls, title, explain = null) => `<span class="pp-nat-c chip tn ${cls}" title="${esc(title)}">${icon(ic)}${esc(label)} <b${explain ? ` class="ex" data-explain="${esc(explain)}" tabindex="0"` : ''}>${v}</b></span>`;
  const zero = !n || (n.births === 0 && n.deaths === 0);
  const hov = n ? `Births ${num(n.births, 1)}‰, deaths ${num(n.deaths, 1)}‰, net movement ${f(n.net)}‰ (per 1,000 people a year, last month; movement counts other states and overseas)`
    + (n.ages ? `. Ages: ${num(n.ages[0] * 100, 0)}% children, ${num(n.ages[1] * 100, 0)}% working, ${num(n.ages[2] * 100, 0)}% old` : '')
    + (n.slum != null ? `. In slums: ${num(n.slum * 100, 0)}% of city people` : '') : 'fills after the first week';
  const growth = zero ? DASH : `${n.natural < 0 ? '▼ ' : '▲ '}${esc(f(n.natural))}‰`;
  const city = n && n.city > 0 ? `${esc(num(n.city * 100, 0))}%` : DASH;
  const litV = Number.isFinite(lit) && lit > 0 ? `${esc(num(lit * 100, 0))}%` : DASH;
  const peopleV = Number.isFinite(tot) && tot > 0 ? esc(kHeads(tot)) : DASH;
  return `<div class="pp-nat">`
    + cell('people', 'People', peopleV, 'tn-neutral', 'everyone living in your states')
    + cell('people', 'Growth', growth, zero ? 'tn-neutral' : n.natural < 0 ? 'tn-neg' : 'tn-pos', hov, !zero && nid != null ? `vital:${nid}:natural` : null)
    + cell('building', 'In cities', city, 'tn-neutral', 'share of your people who live in cities')
    + cell('book', 'Literacy', litV, 'tn-neutral', 'share of your people who can read, averaged over your states')
    + `</div>`;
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

/** profRow(r, open, model) -> the unfolded row of one state: who lives there, then the figures that are not in the table. */
function profRow(r, open, model) {
  const facts = `<div class="pp-facts">`
    + `<span title="people working a family plot of subsistence farming">${icon('plot')}In subsistence farming ${heads(r.onPlot, `plots:${r.id}`)}</span>`
    + `<span>${icon('building')}Housing ${k(r.housing)}</span><span>${icon('coin')}Rent ${value(r.rent, 'money', { explain: `rent:${r.id}` })}</span>`
    + `<span>${icon('warning')}Disease ${diseaseCell(r.disease, r.id)}</span>`
    + `<span>${icon('people')}Births a month ${heads(r.births)}</span><span>${icon('cross')}Deaths a month ${heads(r.deaths, `deaths:${r.id}`)}</span>`
    + `<span>${icon('migration')}Moved in ${heads(r.migIn, `migration:${r.id}`)}</span>`
    + `<span>${icon('migration')}Moved out ${heads(r.migOut, `migration:${r.id}`)}${r.outCapped ? ' <small class="tn tn-warn" title="This state hit the monthly limit: at most a set share of its people a month can leave">capped</small>' : ''}</span></div>`;
  const relief = r.famine.weeks > 0 && model?.staple
    ? `<button type="button" class="pp-guar" ${attrs({ 'data-state': r.id })}>${icon('shield')}Guarantee ${esc(model.staple)} supply</button>` : '';
  let comp = '';
  if (r.profs?.length && r.people > 0) {
    const segs = r.profs.filter((x) => x.heads > 0).map((x) => `<i style="width:${(x.heads / r.people * 100).toFixed(2)}%;background:var(--pf-${x.p})" title="${esc(x.name)} ${esc(num(x.heads, 1))}k"></i>`).join('');
    const top = r.profs.filter((x) => x.heads > 0).sort((a, b) => b.heads - a.heads).slice(0, 6)
      .map((x) => `<span class="pp-pf"><i style="background:var(--pf-${x.p})"></i>${esc(x.name)} <b>${esc(num(x.heads, x.heads < 10 ? 1 : 0))}k</b> <small>${esc(num(x.heads / r.people * 100, 0))}%</small></span>`).join('');
    comp = `<span class="pp-stack" role="img" aria-label="people by profession">${segs}</span><div class="pp-pfs">${top}`
      + `<button type="button" ${attrs({ 'data-open': 'workforce', 'data-args': JSON.stringify({ state: r.id }) })}>${icon('worker')}See workers in ${esc(r.name)}</button></div>`;
  }
  return `<tr class="pp-sub${open ? ' on' : ''}" data-of="${esc(r.id)}"><td colspan="8"><div class="pp-comp">${comp}${facts}${relief ? `<div class="pp-pfs">${relief}</div>` : ''}</div></td></tr>`;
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

/** populationHtml(model, open) -> the screen (open = Set of state ids whose unfolded row shows). */
export function populationHtml(model, open = new Set(), sort = null) {
  const h = (k, ic, label, n = true) => `<th scope="col"${n ? ' class="n"' : ''} ${sortAttrs('population', k, sort, label)}>${icon(ic)}${esc(label)}${sortMark(sort, k)}</th>`;
  const th = `<tr>${h('name', 'state', 'State', false)}${h('people', 'people', 'People')}${h('living', 'level', 'Standard of living')}${h('fed', 'grain', 'Fed', false)}${h('jobless', 'worker', 'Unemployed')}`
    + `${h('literacy', 'book', 'Literacy')}${h('city', 'building', 'In cities')}${h('unrest', 'unrest', 'Turmoil', false)}</tr>`;
  const body = sortRows(model.rows, sort, PP_SORT).map((r) => {
    const isOpen = open.has(r.id);
    return `<tr data-state="${esc(r.id)}" class="pp-row${isOpen ? ' open' : ''}"><th scope="row"><button type="button" class="pp-chev" data-toggle-state="${esc(r.id)}" aria-expanded="${isOpen}" title="${isOpen ? 'hide' : 'show'} who lives here and the rest of the figures">${isOpen ? '⌄' : '›'}</button><button type="button" class="pp-open" ${attrs({ 'data-open': 'state', 'data-args': JSON.stringify({ state: r.id, tab: 'people' }) })}>${icon('state')}${esc(r.name)}</button></th>`
      + `<td class="n">${k(r.people)}</td><td class="n">${value(r.living, 'qty', { icon: 'level', explain: `needs:${r.id}` })}</td>`
      + `<td>${sbar(r.fed, r.fed < 0.8 ? 'var(--neg)' : r.fed < 1 ? 'var(--warn)' : 'var(--pos)')}${fedCell(r.fed, r.famine, `fed:${r.id}`)}</td>`
      + `<td class="n">${heads(r.jobless, `jobless:${r.id}`)}</td>`
      + `<td class="n">${value(r.literacy, 'pct', { icon: null, explain: `literacy:${r.id}` })}</td><td class="n">${sbar(r.city, 'var(--info)')}${value(r.city, 'pct', { icon: null })}</td>`
      + `<td>${unrestCell(r.unrest, `unrest:${r.id}`)}</td></tr>${profRow(r, isOpen, model)}`;
  }).join('');
  const anyFamine = model.rows.some((r) => r.famine.famine);
  const alarm = anyFamine ? `<p class="note tn tn-neg">${icon('warning')}Famine: people have had under 80% of their food for ${FAMINE_WEEKS} weeks or more in ${esc(model.rows.filter((r) => r.famine.famine).map((r) => r.name).join(', '))}. <button type="button" class="pp-tabgo" data-pp-tab="famine">${icon('grain')}Open the Famine tab</button></p>` : '';
  const nFam = model.rows.filter((r) => r.famine.famine).length;
  const tot = model.rows.reduce((a, r) => a + (Number.isFinite(r.people) ? r.people : 0), 0);
  const decisions = `<div class="sect-h">${icon('cards')}Decisions</div><div class="pp-acts"><b>${icon('grain')}Famine relief</b>`
    + (model.banLeft > 0 && model.staple ? chip('info', `${model.staple} exports banned: ${model.banLeft} wk left`, { icon: 'crossed-export', title: 'cancel or renew it in Trade, under Trade orders' }) : '')
    + (nFam > 0 ? `<button type="button" class="pp-tabgo" data-pp-tab="famine">${icon('warning')}${nFam} state${nFam === 1 ? '' : 's'} in famine: see causes and relief</button>` : `<span class="lw-dim">No state in famine. Causes and relief are on the Famine tab.</span>`)
    + `${lockChip('Open granaries, soup kitchens and buying abroad: not yet available')}</div>`
    + `<div class="pp-acts"><b>${icon('warning')}Disease</b><button type="button" class="pp-q" data-on="1">${icon('lock')}Quarantine the ports</button><button type="button" class="pp-q" data-on="0">${icon('check')}Lift the quarantine</button></div>`
    + `<div class="pp-acts"><b>${icon('laws')}Laws</b><button type="button" data-open="laws">${icon('laws')}Open Laws: housing and migration</button></div>`
    // bible s.13: sanitation and tenements (links to build), through the building planner (night 3)
    + `<div class="pp-acts"><b>${icon('crane')}Build</b>${[['tenements', 'Tenements'], ['sanitation_works', 'Sanitation works'], ['hospital', 'Hospital']].map(([t, l]) => `<button type="button" ${attrs({ 'data-open': 'planner', 'data-args': JSON.stringify({ type: t }) })}>${icon('crane')}Build ${esc(l.toLowerCase())}</button>`).join('')}</div>`;
  return `${alarm}${decisions}${natHtml(model.nat, model.nid, model.lit, tot)}${compositionHtml(model)}<div class="sect-h" title="open a state (›) for who lives there, housing, rent, disease, births, deaths and movement">${icon('state')}Your states<small class="pp-sm">${model.rows.length} states</small></div>`
    + `<div class="pp-wrap"><table class="kt pp"><thead>${th}</thead><tbody>${body}</tbody></table></div>`;
}


// ---------------------------------------------------------------- Famine tab (Victoria 3 style: every starving state, its cause, the lever)
export const POP_TABS = Object.freeze([['overview', 'Overview', 'people'], ['famine', 'Famine', 'grain']]);

/** startTab(args) -> the tab a visit opens on: { tab: 'famine' } opens the Famine tab, anything else the Overview. */
export const startTab = (args) => (args?.tab === 'famine' ? 'famine' : 'overview');

/** tabsHtml(tab, nFam) -> the tab bar; the Famine tab carries the number of states in famine. */
export function tabsHtml(tab, nFam = 0) {
  return `<nav class="pp-tabs" role="tablist">${POP_TABS.map(([k, n, ic]) => `<button type="button" role="tab" class="pp-tab${k === tab ? ' on' : ''}" data-pp-tab="${k}" aria-selected="${k === tab}">${icon(ic, { size: 14 })}${n}${k === 'famine' && nFam > 0 ? ` <b class="pp-n">${nFam}</b>` : ''}</button>`).join('')}</nav>`;
}

/** FAMINE_CAUSE: triage code -> [short label, chip tone, icon]. */
export const FAMINE_CAUSE = Object.freeze({
  D: ['Recovering', 'info', 'timer'], P: ["Can't afford", 'warn', 'coin'], B2: ['Stores buying', 'warn', 'lid'], B1: ['Outbid', 'warn', 'scales'],
  A2: ['Shipped abroad', 'neg', 'crossed-export'], A3b: ['Freight full', 'warn', 'wagon'], A3c: ['No trade cash', 'warn', 'coin'], A3d: ['Route blocked', 'neg', 'barred-gate'], A3e: ['Imports rising', 'info', 'timer'],
  A1a: ['Too few farms', 'neg', 'crane'], A1b: ['Farms understaffed', 'warn', 'worker'], A1c: ['Farm inputs short', 'warn', 'building'], A1d: ['Farms closed', 'neg', 'building'], A1e: ['Harvest cut', 'warn', 'grain'],
  C: ['Plots short', 'warn', 'plot'],
});
const causeOf = (x) => FAMINE_CAUSE[x.code] ?? [x.cause ?? 'Unknown', 'neutral', 'warning'];
/** trendOf(x) -> fed now minus fed four weeks ago, or null. */
export const trendOf = (x) => (Number.isFinite(x.fedThen) && Number.isFinite(x.fed) ? x.fed - x.fedThen : null);

/** Famine states: those whose people-in-famine share is 5% or more. ONE definition for the tab badge and the header. */
export const FAMINE_SHARE_MIN = 0.05;
export const famineCount = (triage, model) => (Array.isArray(triage) ? triage.filter((x) => x.share >= FAMINE_SHARE_MIN).length
  : (model?.rows ?? []).filter((r) => (r.famine?.share ?? 0) >= FAMINE_SHARE_MIN).length);

/** causeTip(x) -> the V3-style titled breakdown of the cause with its numbers (plain text for a title). */
export function causeTip(x) {
  const [label] = causeOf(x), got = Math.max(0, (x.need ?? 0) - (x.short ?? 0));
  return [x.text.toLowerCase().startsWith(label.toLowerCase()) ? x.text : `${label}: ${x.text}`,
    `Need: ${qtyText(x.need ?? 0)} ${x.goodName} a week`, `Got: ${qtyText(got)} (fed ${pct(x.fed)})`, `Short: ${qtyText(x.short ?? 0)} a week`,
    `Hungry: ${kHeads(x.hungry)} people; ${pct(x.share ?? 0)} flagged in famine`, ...(x.notes ?? []).map((n) => `Note: ${n}`)].join('\n');
}

const LOCKED = /not available|no .*lever|not a button|not offered|not yet/i;
const fedColour = (f) => (f < 0.8 ? 'var(--neg)' : f < 0.95 ? 'var(--warn)' : 'var(--pos)');
const sortedTriage = (triage) => [...triage].sort((a, b) => (b.hungry || 0) - (a.hungry || 0));

/** famineHeader(triage) -> three stat tiles: states in famine, hungry people, Grain short a week. */
export function famineHeader(triage) {
  const nFam = famineCount(triage), hungry = triage.reduce((a, x) => a + (x.hungry || 0), 0), short = triage.reduce((a, x) => a + (x.short || 0), 0), good = triage[0]?.goodName ?? 'Grain';
  const tile = (ic, tone, label, v, title) => `<div class="fam-tile tn ${tone}" title="${esc(title)}">${icon(ic)}<span class="fam-tl">${esc(label)}</span><b class="num">${v}</b></div>`;
  return `<div class="fam-tiles">${tile('warning', 'tn-neg', 'In famine', `${nFam} state${nFam === 1 ? '' : 's'}`, 'states where 5% or more of the people are in famine')
    + tile('people', 'tn-neg', 'Hungry', `${esc(kHeads(hungry))} people`, 'people who get less food than they need, in every listed state')
    + tile('basket', 'tn-warn', 'Short', `${esc(qtyText(short))} ${esc(good)} a week`, `${good} a week the hungry still need, over all listed states: units of ${good} per week, the unit the markets and orders use`)}</div>`;
}

/** famineList(rows, sel) -> the left list: one compact line per state, worst first (no buttons but the open-state icon). */
function famineList(rows, sel) {
  return `<div class="fam-list" role="listbox" aria-label="States in famine">${rows.map((x) => {
    const [label, kind, ic] = causeOf(x), d = trendOf(x), on = x.state === sel;
    const trend = d != null && Math.abs(d) >= 0.03 ? `<small class="tn ${d > 0 ? 'tn-pos' : 'tn-neg'}" title="fed now against four weeks ago">${d > 0 ? '▲' : '▼'}${Math.round(Math.abs(d) * 100)}</small>` : '';
    return `<div class="fam-row${on ? ' on' : ''}" role="option" tabindex="0" aria-selected="${on}" data-fam-sel="${esc(x.state)}" title="${esc(causeTip(x))}">`
      + `<span class="fam-n">${icon('state')}<span>${esc(x.name)}</span></span>`
      + `<span class="fam-fed">${sbar(x.fed, fedColour(x.fed))}<span class="num">${pct(x.fed)}</span>${trend}</span>`
      + `<span class="fam-h num">${esc(kHeads(x.hungry))}</span>`
      + `<span class="fam-c tn tn-${kind}">${icon(ic)}${esc(label)}</span>`
      + `<button type="button" class="fam-go" aria-label="Open ${esc(x.name)}" title="Open the state panel" ${attrs({ 'data-open': 'state', 'data-args': JSON.stringify({ state: x.state }) })}>${icon('state')}</button></div>`;
  }).join('')}</div>`;
}

/** famineCards(x, tables) -> the option cards: best first, then also, then locked notes (greyed, no button). */
function famineCards(x, tables) {
  const levers = [x.best, ...(x.also ?? [])].filter((l) => l?.kind && bestActHtml(tables, l, { main: true, verb: true }));
  const cards = levers.map((l, i) => {
    const btn = bestActHtml(tables, l, { main: true, verb: true });
    const meta = [l.cost && l.cost !== '-' ? `<span>${icon('coin', { size: 12 })}${esc(l.cost)}</span>` : '', l.time ? `<span>${icon('timer', { size: 12 })}${esc(l.time)}</span>` : '', l.side ? `<span>${icon('warning', { size: 12 })}${esc(l.side)}</span>` : ''].join('');
    return `<li class="fam-card${i === 0 ? ' rec' : ''}"><div class="fam-cb"><b>${esc(l.label ?? l.kind)}</b>${i === 0 ? ' <small class="fam-recd">Recommended</small>' : ''}`
      + (l.note ? `<p class="fam-eff">${esc(l.note)}</p>` : '') + `<p class="fam-meta">${meta}</p></div><div class="fam-ba">${btn}</div></li>`;
  });
  for (const n of (x.notes ?? []).filter((n) => LOCKED.test(n))) cards.push(`<li class="fam-card pp-lock lock"><div class="fam-cb"><b>${icon('lock', { size: 13 })}${esc(n)}</b></div></li>`);
  if (!levers.length && !cards.length) cards.push(`<li class="fam-card lock"><div class="fam-cb"><b>${icon('check')}${x.code === 'D' ? 'No order needed: it lifts by itself.' : 'No order available.'}</b></div></li>`);
  return `<ul class="fam-cards">${cards.join('')}</ul>`;
}

/** famineDetail(x, tables) -> the right panel for one state: title, why, breakdown, options. */
function famineDetail(x, tables) {
  const d = trendOf(x), good = x.goodName ?? 'Grain', q = (v) => (Number.isFinite(v) ? `${esc(qtyText(v))} ${esc(good)}` : '—');
  const pts = d == null ? '' : Math.abs(d) < 0.005 ? ', no change in 4 weeks' : `, ${d > 0 ? 'up' : 'down'} ${Math.round(Math.abs(d) * 100)} points in 4 weeks`;
  const kv = (l, v) => `<div><dt>${l}</dt><dd class="num">${v}</dd></div>`;
  const info = (x.notes ?? []).filter((n) => !LOCKED.test(n)).map((n) => `<p class="pp-note">${icon('info', { size: 12 })}${esc(n)}</p>`).join('');
  return `<div class="fam-detail"><h3 class="fam-title">${esc(x.name)}: ${esc(pct(x.fed))} fed, ${esc(kHeads(x.hungry))} hungry<small>${esc(pts)}</small></h3>`
    + `<div class="sect-h">${icon('why')}Why they go hungry</div><p class="fam-why">${esc(x.text)}</p>`
    + `<dl class="fam-kv">${kv('Need a week', q(x.need))}${kv('Got', q(x.got ?? Math.max(0, (x.need ?? 0) - (x.short ?? 0))))}${kv('Short', q(x.short))}${kv('Own plot food', q(x.plot))}${kv('Shipped out', q(x.out))}${kv('Price × base', Number.isFinite(x.priceX) ? `${esc(num(x.priceX, 1))}×` : '—')}</dl>`
    + `${info}<p class="fam-whyl"><button type="button" class="al-why" data-why="explain:fed:${esc(x.state)}">${icon('why')}Why? (full chain)</button></p>`
    + `<div class="sect-h">${icon('cards')}What you can do</div>${famineCards(x, tables)}</div>`;
}

/** famineTabHtml(triage, model, sel, tables) -> the Famine tab: three tiles, state list (left), detail of the selected state (right), or the empty state (pure). */
export function famineTabHtml(triage, model, sel = null, tables = null) {
  if (!Array.isArray(triage)) return `<p class="note">${icon('timer')}Reading the granaries…</p>`;
  if (!triage.length) {
    const near = [...(model?.rows ?? [])].filter((r) => Number.isFinite(r.fed)).sort((a, b) => a.fed - b.fed).slice(0, 3);
    return `<p class="note tn tn-pos">${icon('check')}No famine. States closest to it:</p><ul class="pp-near">${near.map((r) => `<li><button type="button" class="pp-open" ${attrs({ 'data-open': 'state', 'data-args': JSON.stringify({ state: r.id }) })}>${icon('state')}${esc(r.name)}</button> fed ${esc(pct(r.fed))} · famine watch ${r.famine.weeks} of ${FAMINE_WEEKS} weeks</li>`).join('')}</ul>`;
  }
  const rows = sortedTriage(triage), cur = rows.find((x) => x.state === sel) ?? rows[0];
  return `${famineHeader(triage)}<div class="fam-md">${famineList(rows, cur.state)}${famineDetail(cur, tables)}</div>`;
}

/** populationScreenHtml(model, { tab, open, sort, triage, fsel, tables }) -> the tab bar and the chosen tab (pure). */
export function populationScreenHtml(model, { tab = 'overview', open = new Set(), sort = null, triage = null, fsel = null, tables = null } = {}) {
  return tabsHtml(tab, famineCount(triage, model)) + (tab === 'famine' ? famineTabHtml(triage, model, fsel, tables) : populationHtml(model, open, sort));
}

const CSS = `
.pp-tabs { display: flex; gap: 4px; margin: 0 0 8px; } .pp-tab { padding: 3px 12px; } .pp-tab.on { color: var(--gold-hi); box-shadow: inset 0 -2px 0 var(--gold); } .pp-n { color: var(--neg); }
.pp-tabgo { padding: 1px 8px; font-size: 12px; }
.pp-fh { margin: 0 0 6px; font-weight: 600; } .pp-near { margin: 4px 0; padding-left: 18px; }
.fam-tiles { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 10px; } .fam-tile { display: flex; flex: 1 1 160px; min-width: 0; align-items: center; gap: 6px; padding: 6px 10px; background: var(--row); border: 1px solid #6f603866; }
.fam-tl { color: var(--dim); font-size: 12px; } .fam-tile b { margin-left: auto; color: var(--tc, var(--ink)); }
.fam-md { display: flex; gap: 12px; align-items: flex-start; } .fam-list { flex: 0 1 45%; min-width: 0; display: flex; flex-direction: column; gap: 3px; } .fam-detail { flex: 1 1 0; min-width: 0; }
.fam-row { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 10px; min-width: 0; padding: 4px 8px; background: var(--row); cursor: pointer; border-left: 3px solid transparent; }
.fam-row:hover { background: var(--row-hi); } .fam-row.on { background: var(--row-hi); border-left-color: var(--gold); }
.fam-n { display: inline-flex; gap: 4px; align-items: center; min-width: 0; flex: 1 1 110px; font-weight: 600; } .fam-fed { display: inline-flex; align-items: center; gap: 4px; } .fam-h { min-width: 3.5em; text-align: right; }
.fam-c { display: inline-flex; gap: 4px; align-items: center; font-size: 12px; color: var(--tc, var(--dim)); flex: 1 1 100%; } .fam-fed small { font-size: 11px; color: var(--tc); }
.fam-go { padding: 0 4px; margin-left: auto; background: transparent; border-color: transparent; box-shadow: none; }
.fam-title { margin: 0 0 4px; font-size: 16px; } .fam-title small { display: block; color: var(--dim); font-size: 12px; font-weight: 400; }
.fam-why { margin: 2px 0 6px; } .fam-kv { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 4px 12px; margin: 0 0 6px; } .fam-kv > dt { color: var(--dim); font-size: 12px; margin: 0; } .fam-kv > dd { margin: 0 0 2px; }
.fam-whyl { margin: 4px 0 8px; } .fam-detail .al-why { background: none; border: none; box-shadow: none; padding: 0 2px; color: var(--dim); text-decoration: underline; font-size: 12px; }
.fam-cards { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.fam-card { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; padding: 8px 10px; background: var(--row); border: 1px solid #6f603866; } .fam-card.rec { border-color: var(--gold); }
.fam-card.lock { opacity: .55; } .fam-cb { flex: 1 1 220px; min-width: 0; } .fam-ba { flex: 0 0 auto; } .fam-recd { color: var(--gold-hi); font-size: 11px; text-transform: uppercase; letter-spacing: .04em; }
.fam-eff { margin: 2px 0 0; font-size: 12.5px; } .fam-meta { display: flex; flex-wrap: wrap; gap: 2px 12px; margin: 3px 0 0; font-size: 11.5px; color: var(--dim); } .fam-meta > span { display: inline-flex; gap: 3px; align-items: center; }
@media (max-width: 900px) { .fam-md { flex-direction: column; } .fam-list, .fam-detail { flex: 1 1 auto; width: 100%; } }
.pp-note { display: block; width: 100%; font-size: 11.5px; opacity: .75; font-style: italic; } .pp-lock { color: var(--dim); }
.pp-tms { display: flex; flex-wrap: wrap; gap: 12px; margin: 8px 0 12px; }
.pp-wrap { overflow-x: hidden; }
.pp-facts { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 12.5px; } .pp-facts > span { display: inline-flex; gap: 4px; align-items: center; }
.pp-fm { display: block; margin-top: 2px; } .pp-fm .chip { font-size: 11px; padding: 0 5px; }
.pp-wrap table.kt th, .pp-wrap table.kt td { padding-left: 6px; padding-right: 6px; } .pp-wrap table.kt th { white-space: normal; line-height: 1.15; }
.pp-wrap table.kt th[scope="row"] { white-space: nowrap; }   /* night 3: Kelquinsund wrapped under its chevron */
.pp-nat { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; margin: 0 0 8px; } .pp-nat small { color: var(--dim); font-style: italic; }
.pp-open { background: transparent; border-color: transparent; box-shadow: none; padding: 1px 4px; font-weight: 600; }
.pp-open:hover:not([disabled]) { background: #ffffff10; }
.pp-row { cursor: pointer; }
.pp-chev { width: 18px; height: 22px; padding: 0; justify-content: center; background: none; border: none; box-shadow: none; color: var(--gold); font-size: 17px; }
.pp-bar { display: inline-block; width: 28px; height: 7px; margin-right: 5px; border-radius: 4px; background: #0008; box-shadow: inset 0 1px 2px #000; overflow: hidden; vertical-align: middle; }
.pp-bar i { display: block; height: 100%; background: var(--c); }
tr.pp-row.open { background: var(--row-hi); }
table.kt tbody tr.pp-sub { display: none; background: linear-gradient(180deg, #1c262d, #162026); }
table.kt tbody tr.pp-sub.on { display: table-row; }
table.kt tbody tr.pp-sub td { white-space: normal; padding: 6px 10px 8px 34px; }
.pp-comp { display: flex; flex-direction: column; gap: 6px; }
.pp-stack { display: flex; height: 14px; border-radius: 3px; overflow: hidden; border: 1px solid #000; box-shadow: inset 0 1px 0 #fff3; max-width: 100%; }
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
let openStates = new Set(), ppSort = { key: null, dir: -1 }, ppTab = 'overview', famSel = null, triage = null, triageWeek = -1;

const watch = createFamineWatch();
let subscribed = false;
let el = null, ctxRef = null, onClick = null, onKey = null, lastKey = null;

export function captureVisit() { return { sort: ppSort, open: [...openStates], tab: ppTab, famSel }; }
export function restoreVisit(v) { if (!v) return; ppSort = v.sort ?? ppSort; famSel = v.famSel ?? famSel; openStates = new Set(v.open ?? []); lastKey = null; }

/** mapFamine(on) -> the map follows the Famine tab (overlay 'famine'), and goes back to the screen's own view (living) when it leaves. Browser only. */
function mapFamine(on) {
  if (typeof document === 'undefined') return;
  import('../map/map.js').then((m) => m.follow?.({ overlay: on ? 'famine' : 'living' })).catch(() => {});
}

export function mount(target, ctx) {
  el = target; ctxRef = ctx; lastKey = null; triage = null; triageWeek = -1;
  ppTab = startTab(ctx?.args);
  if (ppTab === 'famine') mapFamine(true);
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
    const tb = e.target.closest('[data-pp-tab]');
    if (tb) { const k2 = tb.dataset.ppTab; if (k2 !== ppTab) { ppTab = k2; mapFamine(k2 === 'famine'); } lastKey = null; update(ctxRef.store.snap, ctxRef); return; }
    const fr = e.target.closest('[data-fam-sel]');
    if (fr && !e.target.closest('button')) { famSel = fr.dataset.famSel; lastKey = null; update(ctxRef.store.snap, ctxRef); return; }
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
    const q = e.target.closest('.pp-q');
    if (q) ctxRef.send({ kind: 'quarantine', args: { on: q.dataset.on === '1' } });
  };
  el.addEventListener('click', onClick);
  onKey = (e) => { const fr = e.target.closest?.('[data-fam-sel]'); if (fr && (e.key === 'Enter' || e.key === ' ') && e.target === fr) { e.preventDefault(); onClick(e); } };
  el.addEventListener('keydown', onKey);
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
  if (ppTab === 'famine' && ctx.detail && triageWeek !== snap.week) {   // the triage, asked once a week while the tab is open
    triageWeek = snap.week;
    const mine = el;
    ctx.detail('famine').then((d) => { if (el !== mine) return; triage = Array.isArray(d) ? d : []; lastKey = null; update(ctxRef.store.snap, ctxRef); }).catch(() => {});
  }
  el.firstElementChild.innerHTML = populationScreenHtml(model, { tab: ppTab, open: openStates, sort: ppSort, triage, fsel: famSel, tables: ctx.tables });
}

export function unmount() {
  if (el && onClick) el.removeEventListener('click', onClick);
  if (el && onKey) el.removeEventListener('keydown', onKey);
  if (el) el.innerHTML = '';
  el = null; ctxRef = null; onClick = null;
}
