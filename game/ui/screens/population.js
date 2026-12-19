// Population (P9 U9; specs/P9-screens.md s.8 T17, design ui_screens.md s.13). One row per own state from the P4 S
// arrays (fed, jobless, literacy, city share, housing, rent, disease, births / deaths / migration) and P5 unrest,
// people = Σ pHead over professions. Famine: fed share under 80% for 8 weeks running ⇒ `--neg` + warning (fewer
// weeks: `--warn` + timer, "famine watch"). Every field read with ?. (R8). Relief orders: P2 `override` guarantee /
// export ban of the staple, P4 `quarantine { on }`; open granaries, soup kitchens, buy abroad: owed (lock).
//
// Pure (Node-testable): createFamineWatch(), famineStep(watch, week, fed), famineOf(watch, s), populationModel(...), populationHtml(model).

import { esc, attrs } from '../kit/html.js';
import { icon, iconTier } from '../kit/icons.js';
import { notYet, lockChip, chip, value } from '../kit/chips.js';
import { num, pct, money, kHeads, qtyText } from '../kit/fmt.js';
import { bestActHtml, leverTitle } from '../kit/acts.js';
import { sortRows, nextSort, sortMark, sortAttrs, SORT_CSS } from '../kit/sort.js';
import { treemap } from '../kit/treemap.js';
import { POP } from '../../core/pop/params.js';

/** Sort keys of the states table. */
export const PP_SORT = Object.freeze({ name: (r) => r.name, people: (r) => r.people, fed: (r) => r.fed, jobless: (r) => r.jobless, onPlot: (r) => r.onPlot,
  unrest: (r) => r.unrest, living: (r) => r.living, literacy: (r) => r.literacy, city: (r) => r.city, housing: (r) => r.housing, rent: (r) => r.rent, disease: (r) => r.disease,
  births: (r) => r.births, deaths: (r) => r.deaths, migIn: (r) => r.migIn, migOut: (r) => r.migOut });

export const id = 'population';

/** Famine rule (core/pop/params.js): fed under FAM_IN for FAM_WEEKS. */
export const FAMINE_FED = POP.FAM_IN;
export const FAMINE_WEEKS = POP.FAM_WEEKS;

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
  if (f.famine && f.share > 0) return `${val}<span class="pp-fm">${chip('neg', `famine · ${pct(f.share)} of people`, { icon: 'warning', title: `famine: groups that had under ${pct(POP.FAM_IN)} of their food for ${FAMINE_WEEKS} weeks; it ends after ${POP.FAM_WEEKS_OUT} weeks over ${pct(POP.FAM_OUT)}` })}</span>`;
  if (f.famine) return `${val}<span class="pp-fm">${chip('neg', `famine ${f.weeks} wk`, { icon: 'warning', title: `famine: ${f.weeks} weeks under ${pct(POP.FAM_IN)} fed` })}</span>`;
  if (f.weeks > 0) return `${val}<span class="pp-fm">${chip('warn', `famine watch ${f.weeks}/${FAMINE_WEEKS}`, { icon: 'timer', title: `famine watch: ${f.weeks} of ${FAMINE_WEEKS} weeks under ${pct(POP.FAM_IN)} fed` })}</span>`;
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
  return { rows, strata: strataModel(tables, snap, statik, me), profList: (statik?.ids?.professions ?? []).map((pid, p) => ({ id: pid, p, name: tables?.professions?.rows?.find((r) => r.id === pid)?.name ?? pid })), staple: staplePick(tables), watched: watch.week != null || !!A.famineS, nat: nationalRates(rows), nid: statik?.ids?.nations?.[me] ?? null, lit: litShare(rows) };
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

/** growthHtml(n, nid) -> the small figures of the Growth section: natural growth, births, deaths and net movement per 1,000 a year. */
function growthHtml(n, nid = null) {
  const DASH = '<span class="num" title="fills after the first week">—</span>';
  const f = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${num(Math.abs(v), 1)}`;
  const zero = !n || (n.births === 0 && n.deaths === 0);
  const hov = n ? `Births ${num(n.births, 1)}‰, deaths ${num(n.deaths, 1)}‰, net movement ${f(n.net)}‰ (per 1,000 people a year, last month; movement counts other states and overseas)`
    + (n.ages ? `. Ages: ${num(n.ages[0] * 100, 0)}% children, ${num(n.ages[1] * 100, 0)}% working, ${num(n.ages[2] * 100, 0)}% old` : '')
    + (n.slum != null ? `. In slums: ${num(n.slum * 100, 0)}% of city people` : '') : 'fills after the first week';
  const cell = (ic, label, v, cls, title, explain = null) => `<div class="pp-kc tn ${cls}" title="${esc(title)}"><span>${icon(ic, { size: 14 })}${esc(label)}</span><b${explain ? ` class="ex" data-explain="${esc(explain)}" tabindex="0"` : ''}>${v}</b></div>`;
  const growth = zero ? DASH : `${n.natural < 0 ? '▼ ' : '▲ '}${esc(f(n.natural))}‰`;
  return `<div class="pp-kv4">`
    + cell('people', 'Growth', growth, zero ? 'tn-neutral' : n.natural < 0 ? 'tn-neg' : 'tn-pos', hov, !zero && nid != null ? `vital:${nid}:natural` : null)
    + cell('people', 'Births', zero ? DASH : `${esc(num(n.births, 1))}‰`, 'tn-neutral', `${hov}`)
    + cell('cross', 'Deaths', zero ? DASH : `${esc(num(n.deaths, 1))}‰`, 'tn-neutral', `${hov}`)
    + cell('migration', 'Movement', zero ? DASH : `${esc(f(n.net))}‰`, 'tn-neutral', `${hov}`)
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

// ---------------------------------------------------------------- the panel (Victoria 3 nation-panel pattern: head plate, tabs, foldable sections, unfolding rows)
const DASHT = '<span class="num" title="not known yet">—</span>';
const nav = (screen, args) => attrs({ 'data-open': screen, 'data-args': JSON.stringify(args ?? {}) });

/** fold(id, ic, title, body, shut, sub) -> a foldable section (chevron + title); `shut` is the Set of folded ids, kept across refreshes. */
export function fold(id, ic, title, body, shut = new Set(), sub = '') {
  const s = shut.has(id);
  return `<section class="pp-sec${s ? ' shut' : ''}"><button type="button" class="pp-sech" data-pp-fold="${esc(id)}" aria-expanded="${!s}"><b class="pp-ch">${s ? '›' : '⌄'}</b>${icon(ic, { size: 15 })}<span>${esc(title)}</span>${sub ? `<small>${sub}</small>` : ''}</button>${s ? '' : `<div class="pp-secb">${body}</div>`}</section>`;
}

/** The three strata of Victoria 3: which professions belong to each. */
export const STRATA = Object.freeze([
  { id: 'lower', name: 'Lower', icon: 'worker', profs: ['cottagers', 'farmhands', 'servants', 'hands', 'operatives'] },
  { id: 'middle', name: 'Middle', icon: 'book', profs: ['mechanics', 'bookkeepers', 'merchants', 'professionals'] },
  { id: 'upper', name: 'Upper', icon: 'crown', profs: ['proprietors', 'gentry'], owners: true },
]);

/** Victoria 3's standard-of-living names (localization STANDARD_OF_LIVING_NO_ICON_LEVEL_n): the lowest level of each band. */
export const SOL_BANDS = Object.freeze([[60, 'Opulent'], [50, 'Lavish'], [40, 'Wealthy'], [30, 'Affluent'], [25, 'Prosperous'], [20, 'Secure'],
  [15, 'Middling'], [10, 'Impoverished'], [5, 'Struggling'], [0, 'Destitute']]);
export const solName = (v) => (Number.isFinite(v) ? SOL_BANDS.find(([at]) => v >= at)?.[1] ?? 'Destitute' : '—');

/**
 * booksOf(tables, statik, A, me, ps, owners) -> { income, spend, tax: { head, land, duty, income }, goods: [{ kind, id, name, cost, px }] }
 * or null: this week's household books of professions ps in nation me (snapshot npInc / npTax / npBuy / npPx and the
 * service twins); owners adds the upper-band income tax the owners' pool paid (ownTax). px = price ÷ local base, spend-weighted.
 */
export function booksOf(tables, statik, A, me, ps, owners = false) {
  const nP = statik?.ids?.professions?.length ?? 0, gid = statik?.ids?.goods ?? [], kid = statik?.ids?.services ?? [];
  if (!A?.npInc || !nP) return null;
  const nG = gid.length, nK = kid.length, tx = [0, 0, 0, 0, 0], it = new Map();
  let income = 0;
  const add = (kind, j, id, c, px) => {
    if (!(c > 0)) return;
    const key = `${kind}:${id}`, x = it.get(key) ?? { kind, id, j, cost: 0, pw: 0, pc: 0 };
    x.cost += c; if (px > 0) { x.pw += c * px; x.pc += c; }
    it.set(key, x);
  };
  for (const p of ps) {
    const o = me * nP + p;
    income += A.npInc[o] || 0;
    for (let k = 0; k < 5; k++) tx[k] += A.npTax?.[o * 5 + k] || 0;
    for (let j = 0; j < nG; j++) add('good', j, gid[j], A.npBuy?.[o * nG + j], A.npPx?.[o * nG + j]);
    for (let k = 0; k < nK; k++) add('service', k, kid[k], A.npBuyK?.[o * nK + k], A.npPxK?.[o * nK + k]);
  }
  if (owners) tx[4] += A.ownTax?.[me] || 0;
  const nameOf = (x) => (x.kind === 'good' ? tables?.goods?.rows?.[x.j]?.name : tables?.services?.rows?.find((r) => r.id === x.id)?.name) ?? x.id;
  const goods = [...it.values()].map((x) => ({ kind: x.kind, id: x.id, name: nameOf(x), cost: x.cost, px: x.pc > 0 ? x.pw / x.pc : NaN }))
    .sort((a, b) => b.cost - a.cost);
  return { income, spend: goods.reduce((a, x) => a + x.cost, 0), tax: { head: tx[0], land: tx[1], duty: tx[2], income: tx[4] }, goods };
}

/**
 * strataModel(tables, snap, statik, me) -> [{ id, name, icon, people, wage, living, fed, profs: [{ id, name, p, heads, wage }] }] or null without people.
 * Sums and head-weighted means of the snapshot's state x profession arrays over your states (grouping for display only).
 * wage: mean over those who earn one (owners live on rent and dividends: undefined).
 */
export function strataModel(tables, snap, statik, me = 0) {
  const sn = statik?.stateNation ?? [], nS = sn.length, ids = statik?.ids?.professions ?? [], nP = ids.length;
  const A = snap?.arrays ?? {};
  const sp = (a) => (a && nP > 0 && a.length === nS * nP ? a : undefined);
  const head = sp(A.pHead), wage = sp(A.pWage), liv = sp(A.pWl) ?? sp(A.pLiving), fed = sp(A.pFed);
  if (!head) return null;
  const own = sn.map((n, s) => (n === me ? s : -1)).filter((s) => s >= 0);
  const per = ids.map((pid, p) => {
    const q = { id: pid, p, name: tables?.professions?.rows?.find((r) => r.id === pid)?.name ?? pid, h: 0, wn: 0, wd: 0, ln: 0, ld: 0, fn: 0, fd: 0 };
    for (const s of own) {
      const x = head[s * nP + p];
      if (!(x > 0)) continue;
      q.h += x;
      const w = wage?.[s * nP + p]; if (w > 0) { q.wn += x * w; q.wd += x; }
      const l = liv?.[s * nP + p]; if (Number.isFinite(l)) { q.ln += x * l; q.ld += x; }
      const f = fed?.[s * nP + p]; if (Number.isFinite(f)) { q.fn += x * f; q.fd += x; }
    }
    return q;
  });
  return STRATA.map((st) => {
    const m = per.filter((q) => st.profs.includes(q.id));
    const sum = (k) => m.reduce((a, q) => a + q[k], 0), mean = (n, d) => (sum(d) > 0 ? sum(n) / sum(d) : undefined);
    return { id: st.id, name: st.name, icon: st.icon, people: sum('h'), wage: mean('wn', 'wd'), living: mean('ln', 'ld'), fed: mean('fn', 'fd'),
      books: booksOf(tables, statik, A, me, m.map((q) => q.p), !!st.owners),
      profs: m.filter((q) => q.h > 0).sort((a, b) => b.h - a.h).map((q) => ({ id: q.id, name: q.name, p: q.p, heads: q.h, wage: q.wd > 0 ? q.wn / q.wd : undefined })) };
  });
}

/** totalsOf(rows) -> { people, jobless, fed, lit, city }: the nation figures of the head plate (sums and people-weighted means of the state rows). */
export function totalsOf(rows) {
  const t = { people: 0, jobless: 0, fed: null, lit: null, city: null }, w = { fed: 0, lit: 0, city: 0 }, s = { fed: 0, lit: 0, city: 0 };
  let any = false, anyJ = false;
  for (const r of rows ?? []) {
    if (Number.isFinite(r.people)) { any = true; t.people += r.people; }
    if (Number.isFinite(r.jobless)) { anyJ = true; t.jobless += r.jobless; }
    if (!(r.people > 0)) continue;
    for (const [k, v] of [['fed', r.fed], ['lit', r.literacy], ['city', r.city]]) if (Number.isFinite(v)) { s[k] += v * r.people; w[k] += r.people; }
  }
  for (const k of ['fed', 'lit', 'city']) t[k] = w[k] > 0 ? s[k] / w[k] : null;
  return { ...t, people: any ? t.people : null, jobless: anyJ ? t.jobless : null };
}

const pctOr = (v) => (Number.isFinite(v) ? esc(pct(v)) : '—');

/** nationLiving(strata) -> the head-weighted standard of living of your people (V3's national figure beside Population). */
export function nationLiving(strata) {
  let n = 0, d = 0;
  for (const x of strata ?? []) if (Number.isFinite(x.living) && x.people > 0) { n += x.living * x.people; d += x.people; }
  return d > 0 ? n / d : NaN;
}

const box = (ic, label, value, tip, cls = '') => `<div class="pp-box${cls ? ` ${cls}` : ''}" title="${esc(tip)}">${icon(ic, { size: 22 })}<span>${label}</span><b>${value}</b></div>`;

/** headHtml(model, nFam) -> V3's framed summary boxes, two a row: Population and standard of living, then jobless, fed, literacy, in cities. */
export function headHtml(model, nFam = 0) {
  const t = totalsOf(model.rows), sol = nationLiving(model.strata);
  const fedCls = nFam > 0 || t.fed < 0.8 ? 'neg' : t.fed < 0.95 ? 'warn' : '';
  const fedMark = fedCls === 'neg' ? `${icon('warning', { size: 13 })} ` : fedCls === 'warn' ? `${icon('timer', { size: 13 })} ` : '';
  return `<div class="pp-head">`
    + box('people', 'Population', t.people == null ? '—' : esc(kHeads(t.people)), 'Everyone living in your states')
    + box('level', Number.isFinite(sol) ? esc(solName(sol)) : 'Standard of living', Number.isFinite(sol) ? `(${esc(num(sol, 1))})` : '—', 'Standard of living of your people, 0 to 99, weighted by people (Victoria 3 bands)')
    + box('worker', 'Jobless', t.jobless == null ? '—' : esc(kHeads(t.jobless)), 'People without work in your states (those on a family plot count as working)')
    + box('grain', nFam > 0 ? `Fed, ${nFam} in famine` : 'Fed', `${fedMark}${pctOr(t.fed)}`, 'Share of its food needs met, averaged over your people', fedCls)
    + box('book', 'Literacy', pctOr(t.lit), 'Share of your people who can read, averaged over your states')
    + box('building', 'In cities', pctOr(t.city), 'Share of your people who live in cities')
    + `</div>`;
}

const fedMini = (v) => {
  if (!Number.isFinite(v)) return DASHT;
  if (v < 0.8) return `<span class="num tn tn-neg" title="under 80% of its food needs met">${icon('warning', { size: 12 })}${esc(pct(v))}</span>`;
  if (v < 0.95) return `<span class="num tn tn-warn" title="short of food: under 95% of needs met">${icon('timer', { size: 12 })}${esc(pct(v))}</span>`;
  return `<span class="num">${esc(pct(v))}</span>`;
};
const livingMini = (v, explain = null) => (Number.isFinite(v) ? `<span class="num${explain ? ' ex' : ''}"${explain ? ` data-explain="${esc(explain)}" tabindex="0"` : ''} title="standard of living, 0 to 99">${esc(num(v, 1))}</span>` : DASHT);

/** The face of each strata: an interest-group leader portrait from art/portraits (the stratum icon without art). */
const STRATA_FACE = Object.freeze({ lower: 'pt-grange', middle: 'pt-reform_clubs', upper: 'pt-squires' });
/** Victoria 3's tax names on this screen (the budget calls Poll Taxes "Head tax" and Consumption Taxes "Duties"). */
const TAX_ROWS = Object.freeze([['income', 'Income Taxes'], ['head', 'Poll Taxes'], ['land', 'Land Taxes'], ['duty', 'Consumption Taxes']]);
const pct1 = (v) => (Number.isFinite(v) ? `${v < 0 ? '−' : ''}${Math.abs(v * 100) < 0.05 && v !== 0 ? '<0.1' : Math.abs(v * 100).toFixed(1)}%` : '—');

/** priceMark(px) -> the price against its base as V3 shows it: dearer +x% (red), cheaper −x% (teal), at base ±0%. */
export function priceMark(px) {
  if (!Number.isFinite(px)) return `<span class="pp-px" title="no price this week">—</span>`;
  const d = Math.round((px - 1) * 100);
  if (d === 0) return `<span class="pp-px" title="at its base price">-0%</span>`;
  const up = d > 0;
  return `<span class="pp-px ${up ? 'up' : 'dn'}" title="${esc(`${Math.abs(d)}% ${up ? 'above' : 'below'} its base price, where your people buy it`)}">${up ? '+' : '−'}${Math.abs(d)}%</span>`;
}

function stratumGoods(b) {
  if (!b?.goods?.length) return `<p class="pp-gn">Bought nothing this week</p>`;
  return `<div class="pp-gl">${b.goods.map((x) => {
    const sh = b.income > 0 ? x.cost / b.income : NaN, ic = icon(x.kind === 'good' ? `g-${x.id}` : 'wagon', { size: 30, label: x.name });
    const tip = `${x.name}: ${money(x.cost)} a week, ${Number.isFinite(sh) ? `${pct1(sh)} of their income` : 'no income'}`;
    const inner = `${ic}${priceMark(x.px)}<span class="pp-sh">${pct1(sh)}</span>`;
    return x.kind === 'good'
      ? `<button type="button" class="pp-gd" ${nav('good', { good: x.id })} title="${esc(`${tip}. Open ${x.name}: its market, trade and makers`)}">${inner}</button>`
      : `<div class="pp-gd" title="${esc(`${tip} (a service)`)}">${inner}</div>`;
  }).join('')}</div>`;
}

function stratumBooks(s) {
  const b = s.books;
  if (!b) return `<p class="pp-gn">${icon('lock')}Income and spending: after the first week</p>`;
  const perHead = s.people > 0 ? b.income / (s.people * 1000) : NaN;   // heads are in thousands
  const taxes = TAX_ROWS.filter(([k]) => b.tax[k] > 0);
  const taxAll = taxes.reduce((a, [k]) => a + b.tax[k], 0);
  const needs = b.income > 0 ? b.spend / b.income : NaN, excess = b.income > 0 ? (b.income - b.spend - taxAll) / b.income : NaN;
  return `<div class="pp-inc" title="${esc(`Income of the whole strata this week (${Number.isFinite(perHead) ? `${money(perHead * 52)} a year per person` : 'nobody'}): ${s.id === 'upper' ? 'plot dues and the owners\' draw on building profits' : 'wages, plot sales and subsistence income'}`)}">${icon('coin', { size: 26 })}<b>${esc(money(b.income))}</b><span>Income</span></div>`
    + `<button type="button" class="pp-tax" ${nav('budget', {})} title="Taxes this strata paid this week, as a share of its income. Open the budget to change them">`
    + (taxes.length ? taxes.map(([k, n]) => `<span><i>${esc(n)}</i><b>${pct1(b.tax[k] / Math.max(b.income, 1e-9))}</b></span>`).join('') : `<span><i>No Taxes</i><b></b></span>`) + `</button>`
    + `<div class="pp-nd" title="Needs: share of income spent on goods and services. Excess: what is left after spending and taxes (saved when positive, drawn from savings when negative)">`
    + `<span>${pct1(needs)} Needs</span><span class="${Number.isFinite(excess) && excess < 0 ? 'dn' : 'ok'}">${Number.isFinite(excess) && excess >= 0 ? '+' : ''}${pct1(excess)} Excess</span></div>`
    + stratumGoods(b);
}

/** strataHtml(strata, openSt) -> V3's three strata columns (badge and name, people, portrait with standard of living, income,
 *  taxes, needs and excess, the goods they buy); a click on a column (not a button in it) unfolds its professions below. */
export function strataHtml(strata, openSt = new Set()) {
  if (!strata) return `<p class="lw-dim">${icon('lock')}People by profession: not yet</p>`;
  const cards = strata.map((s) => {
    const o = openSt.has(s.id), face = STRATA_FACE[s.id];
    const pic = face && iconTier(face) === 'art' ? icon(face, { size: 256, label: `${s.name} strata` }) : icon(s.icon, { size: 72 });
    const sol = Number.isFinite(s.living) ? `${esc(solName(s.living))} (${esc(num(s.living, 1))})` : '—';
    return `<div class="pp-sc${o ? ' open' : ''}" data-stratum="${esc(s.id)}" role="button" tabindex="0" aria-expanded="${o}" title="${esc(`${s.name} strata: ${s.profs.map((q) => q.name).join(', ') || 'nobody yet'}. Click to ${o ? 'hide' : 'see'} each profession`)}">`
      + `<div class="pp-sc-h"><span class="pp-badge">${icon(s.icon, { size: 18 })}</span><b>${esc(s.name)} Strata</b></div>`
      + `<div class="pp-sc-big">${esc(kHeads(s.people))}</div>`
      + `<div class="pp-pt">${pic}<div class="pp-sol" title="Standard of living, 0 to 99, weighted by people (Victoria 3 bands); fed ${Number.isFinite(s.fed) ? esc(pct(s.fed)) : '—'}">${icon('level', { size: 18 })}${sol}</div></div>`
      + stratumBooks(s) + `</div>`;
  }).join('');
  const more = strata.filter((s) => openSt.has(s.id)).map((s) => `<div class="pp-sd"><b>${icon(s.icon, { size: 14 })}${esc(s.name)}</b>`
    + (s.profs.length ? s.profs.map((q) => `<div class="pp-gr pp-sdr"><button type="button" class="pp-open" ${nav('workforce', { prof: q.id })} title="Open ${esc(q.name)} in Workforce">${icon('worker', { size: 13 })}${esc(q.name)}</button>`
      + `<span class="n">${esc(kHeads(q.heads))}</span><span class="n">${Number.isFinite(q.wage) ? esc(money(q.wage)) : '—'}</span></div>`).join('') : `<span class="lw-dim">nobody</span>`)
    + `</div>`).join('');
  return `<div class="pp-strata">${cards}</div>${more}`;
}

/** mapChipsHtml(profs) -> the compact chip row that picks the profession the map's standard-of-living view shows. */
function mapChipsHtml(profs) {
  const chipB = (id, label) => `<button type="button" class="pp-chip" ${nav('map', { overlay: 'living', prof: id })} title="Show ${esc(label)} on the map: standard of living">${esc(label)}</button>`;
  return `<div class="pp-chips">${chipB('', 'Everyone')}${(profs ?? []).map((q) => chipB(q.id, q.name)).join('')}</div>`;
}

/** populationHtml(model, open, sort, shut, openSt) -> the Overview tab as V3: the three strata columns, then Census Data (the States tab). */
export function populationHtml(model, open = new Set(), sort = null, shut = new Set(), openSt = new Set()) {
  return strataHtml(model.strata ?? null, openSt)
    + `<button type="button" class="pp-census" data-pp-tab="states" title="Every state: people, fed, jobless, literacy, housing and disease">Census Data</button>`;
}

/** compositionHtml(model, shut) -> your people by profession and by state, as two treemaps stacked (the sim keeps no culture per person). */
export function compositionHtml(model, shut = new Set()) {
  const byProf = new Map();
  for (const r of model.rows) for (const q of r.profs ?? []) if (q.heads > 0) { const c = byProf.get(q.id) ?? { label: q.name, value: 0, icon: 'worker', color: `var(--pf-${q.p})`, href: { open: 'workforce', args: { prof: q.id } } }; c.value += q.heads; byProf.set(q.id, c); }
  const byState = model.rows.filter((r) => r.people > 0).map((r) => ({ label: r.name, value: r.people, icon: 'state', href: { open: 'state', args: { state: r.id } } }));
  const tm = (items, title) => treemap(items, { w: 400, h: 170, top: 5, fmt: (v) => kHeads(v), title });
  return `<div class="pp-tms">${fold('by-prof', 'worker', 'People by profession', tm([...byProf.values()], 'People by profession'), shut)}${fold('by-state', 'state', 'People by state', tm(byState, 'People by state'), shut)}</div>`;
}

/** stateRowHtml(r, isOpen, model) -> one state: four figures, and (unfolded) the rest with the state's own actions. */
function stateRowHtml(r, isOpen, model) {
  const mark = r.famine?.famine ? `<span class="tn tn-neg" title="famine: ${r.famine.weeks >= FAMINE_WEEKS ? `under ${pct(POP.FAM_IN)} fed for ${FAMINE_WEEKS} weeks or more` : 'people are starving'}">${icon('warning', { size: 13 })}</span>`
    : r.famine?.weeks > 0 ? `<span class="tn tn-warn" title="famine watch: ${r.famine.weeks} of ${FAMINE_WEEKS} weeks under ${pct(POP.FAM_IN)} fed">${icon('timer', { size: 13 })}</span>` : '';
  const head = `<div class="pp-gr pp-rh"><span class="pp-nm"><b class="pp-ch">${isOpen ? '⌄' : '›'}</b><button type="button" class="pp-open" ${nav('state', { state: r.id, tab: 'people' })} title="Open ${esc(r.name)}">${icon('state', { size: 14 })}${esc(r.name)}</button>${mark}</span>`
    + `<span class="n">${Number.isFinite(r.people) ? esc(kHeads(r.people)) : '—'}</span><span class="n">${livingMini(r.living, `needs:${r.id}`)}</span><span class="n">${fedMini(r.fed)}</span>`
    + `<span class="n">${Number.isFinite(r.jobless) ? `<span class="num ex" data-explain="jobless:${esc(r.id)}" tabindex="0">${esc(kHeads(r.jobless))}</span>` : DASHT}</span></div>`;
  if (!isOpen) return `<div class="pp-r" data-state="${esc(r.id)}">${head}</div>`;
  const kv = (ic, label, v) => `<div class="pp-kc"><span>${icon(ic, { size: 13 })}${esc(label)}</span><b>${v}</b></div>`;
  const facts = `<div class="pp-facts">`
    + `<span title="people working a family plot of subsistence farming">${icon('plot', { size: 13 })}On plots ${heads(r.onPlot, `plots:${r.id}`)}</span>`
    + `<span>${icon('building', { size: 13 })}Housing ${k(r.housing)}</span><span>${icon('coin', { size: 13 })}Rent ${value(r.rent, 'money', { explain: `rent:${r.id}` })}</span>`
    + `<span>${icon('people', { size: 13 })}Births a month ${heads(r.births)}</span><span>${icon('cross', { size: 13 })}Deaths a month ${heads(r.deaths, `deaths:${r.id}`)}</span>`
    + `<span>${icon('migration', { size: 13 })}Moved in ${heads(r.migIn, `migration:${r.id}`)}</span>`
    + `<span>${icon('migration', { size: 13 })}Moved out ${heads(r.migOut, `migration:${r.id}`)}${r.outCapped ? ' <small class="tn tn-warn" title="This state hit the monthly limit: at most a set share of its people a month can leave">capped</small>' : ''}</span></div>`;
  let comp = '';
  if (r.profs?.length && r.people > 0) {
    const segs = r.profs.filter((x) => x.heads > 0).map((x) => `<i style="width:${(x.heads / r.people * 100).toFixed(2)}%;background:var(--pf-${x.p})" title="${esc(x.name)} ${esc(num(x.heads, 1))}k"></i>`).join('');
    const top = r.profs.filter((x) => x.heads > 0).sort((a, b) => b.heads - a.heads).slice(0, 4)
      .map((x) => `<span class="pp-pf"><i style="background:var(--pf-${x.p})"></i>${esc(x.name)} <b>${esc(num(x.heads, x.heads < 10 ? 1 : 0))}k</b></span>`).join('');
    comp = `<span class="pp-stack" role="img" aria-label="people by profession">${segs}</span><div class="pp-pfs">${top}</div>`;
  }
  const relief = r.famine?.weeks > 0 && model?.staple ? `<button type="button" class="pp-guar" ${attrs({ 'data-state': r.id })} title="Order a guaranteed supply of the staple to this state from next week">${icon('shield')}Guarantee ${esc(model.staple)} supply</button>` : '';
  const acts = `<div class="pp-acts"><button type="button" ${nav('workforce', { state: r.id })}>${icon('worker')}See workers</button>`
    + (r.famine?.weeks > 0 || r.famine?.famine ? `<button type="button" class="pp-tabgo" data-pp-tab="famine">${icon('grain')}Famine: causes and relief</button>` : '') + relief
    + `<button type="button" class="pp-q" data-on="1" title="Close the ports to sick arrivals (all your ports)">${icon('lock')}Quarantine the ports</button><button type="button" class="pp-q" data-on="0">${icon('check')}Lift the quarantine</button>`
    + [['tenements', 'Tenements'], ['sanitation_works', 'Sanitation works'], ['hospital', 'Hospital']].map(([t, l]) => `<button type="button" ${nav('planner', { type: t })}>${icon('crane')}Build ${esc(l.toLowerCase())}</button>`).join('') + `</div>`;
  return `<div class="pp-r open" data-state="${esc(r.id)}">${head}<div class="pp-more"><div class="pp-kv4">`
    + kv('book', 'Literacy', value(r.literacy, 'pct', { icon: null, explain: `literacy:${r.id}` })) + kv('building', 'In cities', value(r.city, 'pct', { icon: null }))
    + kv('unrest', 'Turmoil', unrestCell(r.unrest, `unrest:${r.id}`)) + kv('warning', 'Disease', diseaseCell(r.disease, r.id))
    + `</div><div class="pp-fedl">${icon('grain', { size: 13 })}Fed ${fedCell(r.fed, r.famine ?? { weeks: 0, famine: false, share: 0 }, `fed:${r.id}`)}</div>${comp}${facts}${acts}</div></div>`;
}

/** statesHtml(model, open, sort, shut) -> the States tab: one sortable row per own state; a click unfolds it. */
export function statesHtml(model, open = new Set(), sort = null, shut = new Set()) {
  const h = (key, ic, label, title, n = true) => `<span${n ? ' class="n"' : ''} ${sortAttrs('population', key, sort, title)}>${icon(ic, { size: 12 })}${esc(label)}${sortMark(sort, key)}</span>`;
  const th = `<div class="pp-gr pp-th">${h('name', 'state', 'State', 'State', false)}${h('people', 'people', 'People', 'People')}${h('living', 'level', 'Living', 'Standard of living')}${h('fed', 'grain', 'Fed', 'Fed')}${h('jobless', 'worker', 'Jobless', 'Unemployed')}</div>`;
  const body = sortRows(model.rows, sort, PP_SORT).map((r) => stateRowHtml(r, open.has(r.id), model)).join('');
  return fold('states', 'state', 'Your states', `${th}${body}`, shut, `${model.rows.length} states`);
}

/** chartsHtml(model, shut) -> the Charts tab: births and deaths, the composition treemaps, the map profession chips, the Laws link. */
export const chartsHtml = (model, shut = new Set()) => fold('growth', 'people', 'Births and deaths', growthHtml(model.nat, model.nid), shut, 'per 1,000 a year')
  + compositionHtml(model, shut)
  + fold('mapmode', 'map', 'Show on the map', mapChipsHtml(model.profList), shut)
  + `<div class="pp-foot"><button type="button" ${nav('laws', {})} title="Housing and migration laws decide where people live and how freely they move">${icon('laws')}Laws: housing and migration</button></div>`;


// ---------------------------------------------------------------- Famine tab (Victoria 3 style: every starving state, its cause, the lever)
export const POP_TABS = Object.freeze([['overview', 'Overview', 'people'], ['charts', 'Charts', 'trend'], ['states', 'States', 'state'], ['famine', 'Famine', 'grain']]);

/** startTab(args) -> the tab a visit opens on: { tab: 'famine' | 'charts' | 'states' } opens it, anything else the Overview. */
export const startTab = (args) => (POP_TABS.some(([k]) => k === args?.tab) ? args.tab : 'overview');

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

/** Hungry states: the states the tab lists (the triage: famine flagged on 5%+ of people, or under 80% fed). ONE definition for
 *  the tab badge and the header tile (layout check 17 Dec: "In famine: 0 states" beside a listed state at 74% fed read as a bug). */
export const FAMINE_SHARE_MIN = 0.05;
export const famineCount = (triage, model) => (Array.isArray(triage) ? triage.length
  : (model?.rows ?? []).filter((r) => (r.famine?.share ?? 0) >= FAMINE_SHARE_MIN || r.fed < 0.8).length);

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
  const tile = (ic, tone, label, v, title) => `<div class="st ${tone.replace('tn-', '')}" title="${esc(title)}"><b>${icon(ic, { size: 16 })}${v}</b><span>${esc(label)}</span></div>`;
  return `<div class="fam-tiles">${tile('warning', 'tn-neg', 'Hungry states', `${nFam}`, `states under 80% fed or with people in famine; ${triage.filter((x) => x.share >= FAMINE_SHARE_MIN).length} of them in famine (${FAMINE_WEEKS} weeks or more under ${pct(POP.FAM_IN)} fed)`)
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
function famineDetail(x, tables, shut = new Set()) {
  const d = trendOf(x), good = x.goodName ?? 'Grain', q = (v) => (Number.isFinite(v) ? `${esc(qtyText(v))} ${esc(good)}` : '—');
  const pts = d == null ? '' : Math.abs(d) < 0.03 ? 'About the same as 4 weeks ago' : `${d > 0 ? 'Up' : 'Down'} ${Math.round(Math.abs(d) * 100)} points in 4 weeks`;
  const kv = (l, v) => `<div><dt>${l}</dt><dd class="num">${v}</dd></div>`;
  const info = (x.notes ?? []).filter((n) => !LOCKED.test(n)).map((n) => `<p class="pp-note">${icon('info', { size: 12 })}${esc(n)}</p>`).join('');
  return `<div class="fam-detail"><h3 class="fam-title">${esc(x.name)}: ${esc(pct(x.fed))} fed, ${esc(kHeads(x.hungry))} hungry<small>${esc(pts)}</small></h3>`
    + fold('fam-why', 'why', 'Why they go hungry', `<p class="fam-why">${esc(x.text)}</p>`
    + `<dl class="fam-kv">${kv('Need a week', q(x.need))}${kv('Got', q(x.got ?? Math.max(0, (x.need ?? 0) - (x.short ?? 0))))}${kv('Short', q(x.short))}${kv('Own plot food', q(x.plot))}${kv('Shipped out', q(x.out))}${kv('Price × base', Number.isFinite(x.priceX) ? `${esc(num(x.priceX, 1))}×` : '—')}</dl>`
    + `${info}<p class="fam-whyl"><button type="button" class="al-why" data-why="explain:fed:${esc(x.state)}">${icon('why')}Why? (full chain)</button></p>`, shut)
    + fold('fam-do', 'cards', 'What you can do', famineCards(x, tables), shut) + `</div>`;
}

/** famineTabHtml(triage, model, sel, tables) -> the Famine tab: three tiles, state list (left), detail of the selected state (right), or the empty state (pure). */
export function famineTabHtml(triage, model, sel = null, tables = null, shut = new Set()) {
  if (!Array.isArray(triage)) return `<p class="note">${icon('timer')}Reading the granaries…</p>`;
  if (!triage.length) {
    const near = [...(model?.rows ?? [])].filter((r) => Number.isFinite(r.fed)).sort((a, b) => a.fed - b.fed).slice(0, 3);
    return `<p class="note tn tn-pos">${icon('check')}No famine. States closest to it:</p><ul class="pp-near">${near.map((r) => `<li><button type="button" class="pp-open" ${attrs({ 'data-open': 'state', 'data-args': JSON.stringify({ state: r.id }) })}>${icon('state')}${esc(r.name)}</button> fed ${esc(pct(r.fed))} · famine watch ${r.famine.weeks} of ${FAMINE_WEEKS} weeks</li>`).join('')}</ul>`;
  }
  const rows = sortedTriage(triage), cur = rows.find((x) => x.state === sel) ?? rows[0];
  const extras = (model?.banLeft > 0 && model.staple ? chip('info', `${model.staple} exports banned: ${model.banLeft} wk left`, { icon: 'crossed-export', title: 'cancel or renew it in Trade, under Trade orders' }) : '')
    + lockChip('Open granaries, soup kitchens and buying abroad: not yet available');
  return `${famineHeader(triage)}<div class="fam-x">${extras}</div><div class="fam-md">${famineList(rows, cur.state)}${famineDetail(cur, tables, shut)}</div>`;
}

/** populationScreenHtml(model, { tab, open, sort, triage, fsel, tables, shut, openSt }) -> head plate, tab bar and the chosen tab (pure). */
export function populationScreenHtml(model, { tab = 'overview', open = new Set(), sort = null, triage = null, fsel = null, tables = null, shut = new Set(), openSt = new Set() } = {}) {
  const nFam = famineCount(triage, model);
  const body = tab === 'famine' ? famineTabHtml(triage, model, fsel, tables, shut) : tab === 'charts' ? chartsHtml(model, shut)
    : tab === 'states' ? statesHtml(model, open, sort, shut) : populationHtml(model, open, sort, shut, openSt);
  return headHtml(model, nFam) + tabsHtml(tab, nFam) + body;
}

const CSS = `
.scr-population { min-width: 0; max-width: 100%; overflow-x: hidden; }
.scr-population .pp-head { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; margin: 0 0 8px; }
.pp-box { display: flex; align-items: center; justify-content: center; gap: 6px; min-height: 40px; padding: 4px 8px; background: linear-gradient(180deg, #2d3a44, #222c34); border: 2px solid #4b5862; border-radius: 4px; box-shadow: inset 0 1px 0 #ffffff14, inset 0 0 0 1px #0008; font: 15px var(--serif); color: #d9ceb4; min-width: 0; }
.pp-box .ic { color: var(--gold); flex: none; } .pp-box span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } .pp-box b { font: 700 17px var(--serif); color: #f2ead6; white-space: nowrap; }
.pp-box.neg b { color: var(--neg); } .pp-box.warn b { color: var(--warn); }
.pp-tabs { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 3px; margin: 0 0 8px; border: none; }
.pp-tab { justify-content: center; padding: 5px 4px; font: 14px var(--serif); color: #b9b09a; background: linear-gradient(180deg, #34414b, #262f37); border: 1px solid #6f6038; border-bottom: none; border-radius: 6px 6px 0 0; box-shadow: inset 0 1px 0 #ffffff12; white-space: nowrap; }
.pp-tab.on { color: #f4ead0; font-weight: 600; background: linear-gradient(180deg, #48565f, #303b44); border-color: var(--gold); box-shadow: inset 0 2px 0 var(--gold-lo); } .pp-tab .ic { display: none; } .pp-n { color: var(--neg); }
.pp-tabgo { padding: 1px 8px; font-size: 12px; }
.pp-sec { margin: 0 0 6px; } .pp-sech { display: flex; align-items: center; gap: 6px; width: 100%; padding: 4px 6px; background: #ffffff0a; border: none; border-bottom: 1px solid #ffffff22; box-shadow: none; color: #e8dcc0; font: 600 13.5px var(--serif); text-align: left; }
.pp-sech:hover { color: var(--gold-hi); } .pp-sech small { margin-left: auto; font: italic 11.5px var(--serif); color: var(--dim); } .pp-ch { color: var(--gold); width: 12px; font-size: 15px; }
.pp-secb { padding: 6px 2px 2px; min-width: 0; }
.pp-strata { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 5px; } .pp-sc { container-type: inline-size; }
.pp-sc { cursor: pointer; padding: 6px 4px 6px; background: linear-gradient(180deg, #3b4852 0%, #2a343c 30%, #222a31 100%); border: 2px solid #8c7442; border-radius: 3px; box-shadow: inset 0 0 0 1px #0009, 0 0 0 1px #0006; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.pp-sc:hover, .pp-sc.open { border-color: var(--gold); }
.pp-sc-h { display: flex; align-items: center; justify-content: center; gap: 6px; min-width: 0; } .pp-sc-h b { font: 500 clamp(11px, 10.5cqi, 15px) var(--serif); color: #e8b25e; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pp-badge { flex: none; display: grid; place-items: center; width: 24px; height: 24px; border-radius: 50%; background: radial-gradient(circle at 40% 35%, #4b5966, #1b232a); border: 2px solid #8c7442; color: #e8dcc0; }
.pp-sc-big { text-align: center; font: 700 clamp(17px, 17cqi, 24px) var(--serif); color: #f2ead6; line-height: 1.1; }
.pp-pt { position: relative; overflow: hidden; aspect-ratio: 4 / 5; display: grid; place-items: center; background: radial-gradient(ellipse at 50% 35%, #5b6870, #2a333a 75%); border: 1px solid #00000080; }
.pp-pt > .ic-art { position: absolute; inset: 0; width: 100% !important; height: 100% !important; object-fit: cover; object-position: 50% 20%; }
.pp-sol { position: absolute; left: 0; right: 0; bottom: 0; display: flex; justify-content: center; align-items: center; gap: 5px; padding: 18px 2px 5px; background: linear-gradient(180deg, transparent, #000c 55%); font: clamp(11px, 10.5cqi, 15px) var(--serif); color: #e8dcc0; white-space: nowrap; } .pp-sol .ic { color: #c9c0a6; flex: none; }
.pp-inc { display: flex; justify-content: center; align-items: center; gap: 4px; font: clamp(13px, 12.5cqi, 19px) var(--serif); color: #e8dcc0; padding-top: 4px; white-space: nowrap; min-width: 0; } .pp-inc b { font-weight: 700; color: #f2ead6; } .pp-inc .ic { color: var(--gold); flex: none; }
.pp-tax { display: grid; gap: 3px; width: 100%; min-height: 0; padding: 2px 6px; background: transparent; border: none; box-shadow: none; font: clamp(11px, 10cqi, 14.5px) var(--serif); } .pp-tax:hover:not([disabled]) { background: #ffffff0d; }
.pp-tax > span { display: flex; justify-content: space-between; gap: 4px; min-width: 0; } .pp-tax i { font-style: normal; color: #f07a66; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } .pp-tax b { font-weight: 600; color: #f2ead6; white-space: nowrap; }
.pp-nd { display: grid; justify-items: center; gap: 2px; font: clamp(12px, 10.5cqi, 15px) var(--serif); color: #e8dcc0; padding: 2px 0 4px; } .pp-nd .ok { color: #6fd36a; } .pp-nd .dn { color: var(--neg); }
.pp-gl { display: grid; gap: 4px; } .pp-gn { text-align: center; font-size: 12.5px; color: var(--dim); margin: 2px 0; }
.pp-gd { display: grid; grid-template-columns: clamp(20px, 19cqi, 32px) auto 1fr; align-items: center; gap: 3px; width: 100%; min-height: 32px; padding: 2px 5px 2px 3px; background: linear-gradient(180deg, #33507a 0%, #23385a 55%, #1a2a45 100%); border: 1px solid #0a1220; border-radius: 3px; box-shadow: inset 0 1px 0 #ffffff26, inset 0 0 0 1px #4e6c9655; text-align: left; font: clamp(11px, 10.5cqi, 16px) var(--serif); color: #f2ead6; } .pp-gd > .ic { width: 100% !important; height: auto !important; }
button.pp-gd:hover:not([disabled]) { box-shadow: inset 0 1px 0 #ffffff26, inset 0 0 0 1px var(--gold); }
.pp-px { white-space: nowrap; font-weight: 600; } .pp-px.up { color: #f08a78; } .pp-px.dn { color: #66c8d0; } .pp-sh { text-align: right; white-space: nowrap; font-size: .92em; }
.pp-census { display: block; width: 100%; margin: 8px 0 2px; padding: 9px; font: 18px var(--serif); letter-spacing: .5px; color: #d9ceb4; background: linear-gradient(180deg, #2c3f5c, #1d2b40); border: 2px solid #8c7442; border-radius: 4px; box-shadow: inset 0 1px 0 #ffffff1f, inset 0 0 0 1px #0008; text-align: center; }
.pp-census:hover:not([disabled]) { color: #f4ead0; border-color: var(--gold); }
.pp-sd { margin: 6px 0 0; padding: 4px 6px; background: var(--row); border-left: 3px solid var(--gold-lo); } .pp-sd > b { display: flex; gap: 4px; align-items: center; color: var(--gold-hi); margin-bottom: 2px; }
.pp-gr { display: grid; grid-template-columns: minmax(0, 1.7fr) repeat(4, minmax(0, 1fr)); gap: 4px; align-items: center; } .pp-sdr { grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr); font-size: 12.5px; }
.pp-gr .n { text-align: right; white-space: nowrap; } .pp-gr .num { white-space: nowrap; }
.pp-th { padding: 2px 6px; font-size: 11.5px; color: var(--dim); border-bottom: 1px solid #ffffff22; } .pp-th > span { display: inline-flex; gap: 2px; align-items: center; justify-content: flex-end; padding: 2px; } .pp-th > span:first-child { justify-content: flex-start; }
.pp-r { background: var(--row); margin: 2px 0; border-left: 3px solid transparent; cursor: pointer; } .pp-r:hover { background: var(--row-hi); } .pp-r.open { background: var(--row-hi); border-left-color: var(--gold); }
.pp-rh { padding: 4px 6px; } .pp-nm { display: flex; align-items: center; gap: 3px; min-width: 0; } .pp-nm > .tn { flex: none; }
.pp-open { background: transparent; border-color: transparent; box-shadow: none; padding: 1px 4px; font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .pp-open:hover:not([disabled]) { background: #ffffff10; }
.pp-more { display: grid; gap: 6px; padding: 4px 8px 8px 20px; cursor: default; }
.pp-kv4 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 3px 10px; } .pp-kc { display: flex; justify-content: space-between; align-items: center; gap: 6px; padding: 2px 6px; background: #0003; font-size: 12.5px; } .pp-kc > span { color: var(--dim); display: inline-flex; gap: 3px; align-items: center; }
.pp-fedl { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; font-size: 12.5px; } .pp-fm { display: inline-block; } .pp-fm .chip { font-size: 11px; padding: 0 5px; }
.pp-facts { display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: 12px; } .pp-facts > span { display: inline-flex; gap: 4px; align-items: center; }
.pp-stack { display: flex; height: 12px; border-radius: 3px; overflow: hidden; border: 1px solid #000; max-width: 100%; } .pp-stack i { display: block; height: 100%; box-shadow: inset -1px 0 0 #0006; }
.pp-pfs { display: flex; gap: 4px 10px; flex-wrap: wrap; align-items: center; font-size: 12px; } .pp-pf { display: inline-flex; gap: 4px; align-items: center; } .pp-pf i { width: 9px; height: 9px; border-radius: 2px; border: 1px solid #000; }
.pp-acts { display: flex; gap: 4px; flex-wrap: wrap; } .pp-acts button, .pp-foot button { padding: 2px 8px; font-size: 12px; }
.pp-foot { margin: 8px 0 0; } .pp-chips { display: flex; flex-wrap: wrap; gap: 4px; } .pp-chip { padding: 1px 8px; font-size: 12px; border-radius: 10px; }
.pp-tms { display: grid; gap: 6px; } .pp-tms .tm-svg { max-width: 100%; height: auto; } .pp-tms .tm { min-width: 0; }
.fam-tiles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; margin: 0 0 8px; } .fam-tiles .st { min-height: 52px; } .fam-tiles .st span { white-space: normal; }
.fam-md { display: flex; flex-direction: column; gap: 8px; } .fam-list { display: flex; flex-direction: column; gap: 3px; min-width: 0; } .fam-detail { min-width: 0; }
.fam-row { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 10px; min-width: 0; padding: 4px 8px; background: var(--row); cursor: pointer; border-left: 3px solid transparent; }
.fam-row:hover { background: var(--row-hi); } .fam-row.on { background: var(--row-hi); border-left-color: var(--gold); }
.fam-n { display: inline-flex; gap: 4px; align-items: center; min-width: 0; flex: 1 1 110px; font-weight: 600; } .fam-fed { display: inline-flex; align-items: center; gap: 4px; } .fam-h { min-width: 3.5em; text-align: right; }
.fam-c { display: inline-flex; gap: 4px; align-items: center; font-size: 12px; color: var(--tc, var(--dim)); flex: 1 1 100%; } .fam-fed small { font-size: 11px; color: var(--tc); }
.fam-go { padding: 0 4px; margin-left: auto; background: transparent; border-color: transparent; box-shadow: none; }
.fam-title { margin: 0 0 4px; font-size: 15px; } .fam-title small { display: block; color: var(--dim); font-size: 12px; font-weight: 400; }
.fam-why { margin: 2px 0 6px; } .fam-kv { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 12px; margin: 0 0 6px; } .fam-kv > div { min-width: 0; } .fam-kv > div > dt { color: var(--dim); font-size: 12px; margin: 0; } .fam-kv > div > dd { margin: 0 0 2px; }
.fam-whyl { margin: 4px 0 8px; } .fam-detail .al-why { background: none; border: none; box-shadow: none; padding: 0 2px; color: var(--dim); text-decoration: underline; font-size: 12px; }
.fam-cards { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.fam-card { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; padding: 8px 10px; background: var(--row); border: 1px solid #6f603866; } .fam-card.rec { border-color: var(--gold); }
.fam-card.lock { opacity: .55; } .fam-cb { flex: 1 1 200px; min-width: 0; } .fam-ba { flex: 0 0 auto; } .fam-recd { color: var(--gold-hi); font-size: 11px; text-transform: uppercase; letter-spacing: .04em; }
.fam-eff { margin: 2px 0 0; font-size: 12.5px; } .fam-meta { display: flex; flex-wrap: wrap; gap: 2px 12px; margin: 3px 0 0; font-size: 11.5px; color: var(--dim); } .fam-meta > span { display: inline-flex; gap: 3px; align-items: center; }
.fam-x { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 0 0 6px; }
.pp-bar { display: inline-block; width: 28px; height: 7px; margin-right: 5px; border-radius: 4px; background: #0008; box-shadow: inset 0 1px 2px #000; overflow: hidden; vertical-align: middle; } .pp-bar i { display: block; height: 100%; background: var(--c); }
.pp-note { display: block; width: 100%; font-size: 11.5px; opacity: .75; font-style: italic; } .pp-lock { color: var(--dim); } .pp-near { margin: 4px 0; padding-left: 18px; }
.lw-dim { color: var(--dim); font-size: 12.5px; }
`;
let openStates = new Set(), openStrata = new Set(), shutSecs = new Set(), ppSort = { key: null, dir: -1 }, ppTab = 'overview', famSel = null, triage = null, triageWeek = -1;

const watch = createFamineWatch();
let subscribed = false;
let el = null, ctxRef = null, onClick = null, onKey = null, lastKey = null;

export function captureVisit() { return { sort: ppSort, open: [...openStates], openSt: [...openStrata], shut: [...shutSecs], tab: ppTab, famSel }; }
export function restoreVisit(v) { if (!v) return; ppSort = v.sort ?? ppSort; famSel = v.famSel ?? famSel; openStates = new Set(v.open ?? []); openStrata = new Set(v.openSt ?? []); shutSecs = new Set(v.shut ?? []); lastKey = null; }

/** mapFamine(on) -> the map follows the Famine tab (overlay 'famine'), and goes back to the screen's own view (living) when it leaves. Browser only. */
function mapFamine(on) {
  if (typeof document === 'undefined') return;
  import('../map/map.js').then((m) => m.follow?.({ overlay: on ? 'famine' : 'living' })).catch(() => {});
}

const flip = (set, key) => { if (set.has(key)) set.delete(key); else set.add(key); };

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
  const redo = () => { lastKey = null; update(ctxRef.store.snap, ctxRef); };
  onClick = (e) => {
    const tb = e.target.closest('[data-pp-tab]');
    if (tb) { const k2 = tb.dataset.ppTab; if (k2 !== ppTab) { const was = ppTab; ppTab = k2; if ((k2 === 'famine') !== (was === 'famine')) mapFamine(k2 === 'famine'); } redo(); return; }
    const fd = e.target.closest('[data-pp-fold]');
    if (fd) { flip(shutSecs, fd.dataset.ppFold); redo(); return; }
    const fr = e.target.closest('[data-fam-sel]');
    if (fr && !e.target.closest('button')) { famSel = fr.dataset.famSel; redo(); return; }
    const so = e.target.closest('[data-sort-scope="population"]');
    if (so) { ppSort = nextSort(ppSort, so.dataset.sort, so.dataset.sort !== 'name'); redo(); return; }
    const g = e.target.closest('.pp-guar');
    if (g) { ctxRef.send({ kind: 'override', args: { kind: 'guarantee', state: g.dataset.state, good: staplePick(ctxRef.tables) } });
      g.outerHTML = chip('info', 'guarantee ordered: from next week', { icon: 'shield' }); return; }
    const q = e.target.closest('.pp-q');
    if (q) { ctxRef.send({ kind: 'quarantine', args: { on: q.dataset.on === '1' } }); return; }
    if (e.target.closest('button, a, input, select, [data-explain], [data-open]')) return;
    const sc = e.target.closest('[data-stratum]');   // a click anywhere on a column / row unfolds it
    if (sc) { flip(openStrata, sc.dataset.stratum); redo(); return; }
    const pr = e.target.closest('.pp-rh');
    if (pr) { flip(openStates, pr.closest('[data-state]').dataset.state); redo(); }
  };
  el.addEventListener('click', onClick);
  onKey = (e) => { const fr = e.target.closest?.('[data-fam-sel], [data-stratum]'); if (fr && (e.key === 'Enter' || e.key === ' ') && e.target === fr) { e.preventDefault(); onClick(e); } };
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
  el.firstElementChild.innerHTML = populationScreenHtml(model, { tab: ppTab, open: openStates, sort: ppSort, triage, fsel: famSel, tables: ctx.tables, shut: shutSecs, openSt: openStrata });
}

export function unmount() {
  if (el && onClick) el.removeEventListener('click', onClick);
  if (el && onKey) el.removeEventListener('keydown', onKey);
  if (el) el.innerHTML = '';
  el = null; ctxRef = null; onClick = null;
}
