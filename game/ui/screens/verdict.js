// Verdict of 1900 (P9 U13, s.8 T23; P6-paths s.6). Reads the snapshot only (R1): arrays.verdict (N×6: weight,
// prosperity, welfare, knowledge, stability, destiny), verdictTotal / verdictRank / verdictGrade, standing, marks;
// cont.over / cont.endLine / cont.verdictFinal. Every measure has its Explain id `verdict:<nation>:<measure>`
// (P6 explain module; until it lands the drawer says "not yet"). Absent fields show "—" + lock (R8).

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { chip, notYet, value, lockChip } from '../kit/chips.js';
import { table } from '../kit/table.js';
import { pctBar } from '../kit/bar.js';
import { num, ok, DASH } from '../kit/fmt.js';

export const id = 'verdict';

/** Measures in arrays.verdict order, with their weights in the total (P6 s.6.3 WEIGHTS). Static labels. */
export const MEASURES = Object.freeze([
  { key: 'weight', name: 'Weight', icon: 'scales', w: 0.20, about: 'your share of the continent’s real output, and how it grew' },
  { key: 'pros', name: 'Prosperity', icon: 'trend', w: 0.20, about: 'real income per head against the median nation' },
  { key: 'welfare', name: 'Welfare', icon: 'worker', w: 0.20, about: 'growth and level of workers’ real income' },
  { key: 'knowledge', name: 'Knowledge', icon: 'book', w: 0.15, about: 'techs owned and literacy' },
  { key: 'stability', name: 'Stability', icon: 'flag', w: 0.10, about: '100 less the marks for defaults, famines and falls' },
  { key: 'destiny', name: 'Destiny', icon: 'paths', w: 0.15, about: 'your path’s three goals and great works' },
]);

/** Grade words (P6 s.6.3: ≥ 80, ≥ 65, ≥ 50, ≥ 35, else) with tone and icon (R5). */
export const GRADES = Object.freeze([
  { word: 'Exemplar of Aurelith', tone: 'pos', icon: 'laurel' },
  { word: 'Commended', tone: 'pos', icon: 'check' },
  { word: 'Respectable', tone: 'neutral', icon: 'scales' },
  { word: 'Faltering', tone: 'warn', icon: 'warning' },
  { word: 'Found Wanting', tone: 'neg', icon: 'cross' },
]);

/** endText(over, endLine) -> the game-over sentence (P6 s.6.3 endLine "<kind>:<year>"), or null while playing. */
export function endText(over, endLine = '') {
  if (!over) return null;
  const year = /:(\d{4})$/.exec(endLine ?? '')?.[1];
  if (over.kind === 'verdict') return 'The year 1900 has closed: the Verdict is final.';
  if (over.kind === 'receivership') return `Receivership${year ? ` in ${year}` : ''}: your creditors took over the finances after a second default within ten years. The Verdict is scored early, capped at 49.`;
  if (over.kind === 'collapse') return `Collapse${year ? ` in ${year}` : ''}: the government fell with an empty treasury. The Verdict is scored early, capped at 49.`;
  return `The game ended (${over.kind}).`;
}

/** gradeChip(g) -> toned chip with icon + word, or notYet. */
export function gradeChip(g) {
  const G = GRADES[g];
  if (!G) return notYet();
  return chip(G.tone, G.word, { icon: G.icon });
}

/** viewOf(snap, me, nationIds) -> plain view model (pure; tests). */
export function viewOf(snap, me, nationIds = []) {
  const A = snap?.arrays ?? {}, V = A.verdict;
  const nN = nationIds.length || (V ? V.length / 6 : 0);
  // before the first year end nothing is scored yet (the arrays hold zeros, grade 0 would read "Exemplar"): R8 "not yet"
  const scored = (snap?.week ?? 0) >= 52 || !!snap?.cont?.over;
  const has = scored && V !== undefined && V.length >= (me + 1) * 6;
  const row = (n) => ({
    n, id: nationIds[n] ?? String(n),
    measures: MEASURES.map((m, j) => (has ? V[n * 6 + j] : undefined)),
    total: A.verdictTotal?.[n], rank: A.verdictRank?.[n], grade: A.verdictGrade?.[n], standing: A.standing?.[n], marks: A.marks?.[n],
  });
  const all = has ? Array.from({ length: nN }, (_, n) => row(n)) : [];
  return {
    has, me: row(me), all: all.sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99) || a.n - b.n),
    over: snap?.cont?.over ?? null, endLine: snap?.cont?.endLine ?? '', final: snap?.cont?.verdictFinal ?? 0,
    year: snap?.date?.year, scored, present: V !== undefined,
  };
}

let el = null;
let last = '';

export function mount(target) {
  el = target;
  el.innerHTML = `<section class="screen verdict" data-screen="verdict"><h2>${icon('verdict', { size: 20 })}The Verdict of 1900</h2><div class="vd-body"></div></section>`;
  last = '';
}

// verdict.rank is 1-based in core (P6 s.6.3: 1 = first; explain 'Rank (1 = first)'); 0 = not ranked yet. Shown as is
// (REVIEW-W2 item 7: the screen used to add 1, so the leader read "rank 2").
const ranked = (r) => ok(r) && r >= 1;

const name = (ctx, nid) => ctx.tables?.nations?.rows?.find((r) => r.id === nid)?.name ?? nid;

export function update(snap, ctx) {
  if (!el) return;
  const ids = ctx.store?.static?.ids?.nations ?? [];
  const v = viewOf(snap, ctx.me, ids);
  const key = JSON.stringify([v.me, v.all.map((r) => [r.total, r.rank, r.grade]), v.over, v.final, v.scored, ids.length]);
  if (key === last) return;
  last = key;
  const me = v.me, nid = ids[ctx.me];
  const end = endText(v.over, v.endLine);
  const head = end
    ? `<p class="note tn ${v.over.kind === 'verdict' ? 'tn-info' : 'tn-neg'}">${icon(v.over.kind === 'verdict' ? 'laurel' : 'warning')}${esc(end)}</p>`
    : `<p class="note">${icon('calendar')}Scored at the end of every year from the last five years; final at the end of 1900.${v.scored ? '' : ' The first scores come at the end of the first year.'}</p>`;
  const total = `<div class="vd-total">${icon('laurel', { size: 24 })}<b>Total</b> ${value(me.total, 'score', { icon: 'laurel', explain: `verdict:${nid}:total` })} <small>of 100</small> ${gradeChip(me.grade)}`
    + ` ${ranked(me.rank) ? `<span class="num">${icon('crown')}rank ${num(me.rank)} of ${num(v.all.filter((r) => ranked(r.rank)).length || ids.length)}</span>` : notYet()}`
    + ` <span class="num ex" data-explain="standing:${esc(nid)}" tabindex="0">${icon('laurel')}Standing ${ok(me.standing) ? num(me.standing, 0) : DASH}</span></div>`;
  const cards = MEASURES.map((m, j) => {
    const x = me.measures[j];
    return `<div class="vd-m"><h3>${icon(m.icon)}${esc(m.name)} <small>× ${num(m.w * 100)}% of the total</small></h3>`
      + `${value(x, 'score', { icon: 'laurel', explain: `verdict:${nid}:${m.key}` })} <small>of 100</small> ${pctBar(x, { max: 100, marks: [50] })}<p><small>${esc(m.about)}</small></p></div>`;
  }).join('');
  const marks = ok(me.marks) ? `<p>${me.marks > 0 ? chip('warn', `${num(me.marks)} Stability points lost`, { icon: 'warning' }) : chip('pos', 'No Stability marks', { icon: 'check' })}</p>` : '';
  // P10 final check: the unclaimed pseudo-nation is not ranked (core rank 0) and is left out of the table
  const rows = v.all.filter((r) => ranked(r.rank) || r.n === ctx.me).map((r) => ({ key: r.id, cls: r.n === ctx.me ? 'me' : null, cells: {
    rank: ranked(r.rank) ? `${icon('crown')}${num(r.rank)}` : DASH,
    nation: `${icon('flag')}${esc(name(ctx, r.id))}${r.n === ctx.me ? ' <small>(you)</small>' : ''}`,
    total: value(r.total, 'score', { icon: 'laurel', explain: `verdict:${r.id}:total` }),
    grade: gradeChip(r.grade),
  } }));
  const tbl = v.has ? table({ cols: [{ key: 'rank', label: 'Rank', icon: 'crown', num: true }, { key: 'nation', label: 'Nation', icon: 'flag' },
    { key: 'total', label: 'Total', icon: 'laurel', num: true }, { key: 'grade', label: 'Grade', icon: 'verdict' }], rows, caption: 'All nations' }) : '';
  el.querySelector('.vd-body').innerHTML = v.has
    ? `${head}${total}<div class="vd-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:8px">${cards}</div>${marks}${tbl}`
    : `${head}<p>${notYet('Verdict scores')} ${v.present ? 'The first scores come at the end of the first year.' : 'The scores come from the Verdict stage (Phase 6).'}</p>`
      + `<p>${lockChip('not yet')} ${esc(MEASURES.map((m) => m.name).join(' · '))}</p>`;
}

export function unmount() { if (el) el.innerHTML = ''; el = null; last = ''; }
