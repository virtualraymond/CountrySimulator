// Verdict of 1900 (P9 U13, s.8 T23; P6-paths s.6). Reads the snapshot only (R1): arrays.verdict (N×6: weight,
// prosperity, welfare, knowledge, stability, destiny), verdictTotal / verdictRank / verdictGrade, standing, marks;
// cont.over / cont.endLine / cont.verdictFinal. Every measure has its Explain id `verdict:<nation>:<measure>`
// (P6 explain module; until it lands the drawer says "not yet"). Absent fields show "—" + lock (R8).

import { spanText } from './money/budget.js';
import { DIPLO } from '../../core/politics/consts.js';
import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { chip, notYet, value, lockChip } from '../kit/chips.js';
import { table, rowsFromHtml } from '../kit/table.js';
import { pctBar } from '../kit/bar.js';
import { num, ok, DASH } from '../kit/fmt.js';
import { reasonText, reasonNamer } from '../kit/reasons.js';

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

/** Bible s.19.1 "each measure links to the screen that moves it" (night 3): the screen, its label and icon. */
export const MOVED_BY = Object.freeze({
  weight: { open: 'planner', label: 'Build…', icon: 'crane' },
  pros: { open: 'market', label: 'See Market', icon: 'coin' },
  welfare: { open: 'workforce', label: 'See Workforce', icon: 'worker' },
  knowledge: { open: 'techtree', label: 'See Technology', icon: 'tech' },
  stability: { open: 'money', label: 'See Debt', icon: 'scroll', args: { tab: 'debt' } },
  destiny: { open: 'paths', label: 'See Paths', icon: 'paths' },
});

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

/**
 * radarSvg(mine, median, labels) -> bible s.19.1 six-spoke chart: your six measures (gold) over the continent median
 * (grey), 0-100 on each spoke. Pure.
 */
export function radarSvg(mine, median, labels) {
  const R = 78, C = 105, n = labels.length;
  const pt = (k, v) => { const a = -Math.PI / 2 + (2 * Math.PI * k) / n, r = R * Math.max(0, Math.min(100, ok(v) ? v : 0)) / 100; return [C + r * Math.cos(a), C + r * Math.sin(a)]; };
  const poly = (vals) => vals.map((v, k) => pt(k, v).map((x) => x.toFixed(1)).join(',')).join(' ');
  const rings = [25, 50, 75, 100].map((p) => `<polygon points="${poly(Array(n).fill(p))}" fill="none" stroke="#ffffff1a"/>`).join('');
  const spokes = labels.map((_, k) => { const [x, y] = pt(k, 100); return `<line x1="${C}" y1="${C}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="#ffffff22"/>`; }).join('');
  const text = labels.map((l, k) => { const [x, y] = pt(k, 118); return `<text x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="middle" font-size="10" fill="var(--dim)">${esc(l)}</text>`; }).join('');
  return `<svg class="vd-radar" viewBox="0 0 210 210" width="230" height="230" role="img" aria-label="your six measures against the continent median">${rings}${spokes}`
    + `<polygon points="${poly(median)}" fill="#9aa3ad22" stroke="#9aa3ad" stroke-dasharray="3 2"/>`
    + `<polygon points="${poly(mine)}" fill="color-mix(in srgb, var(--gold) 25%, transparent)" stroke="var(--gold)" stroke-width="1.5"/>${text}</svg>`;
}

/** measureStanding(all, me, j) -> { rank, of, top: [{ id, v }] (the 3 best rivals) } over ranked nations. Pure. */
export function measureStanding(all, me, j) {
  const list = all.filter((r) => ranked(r.rank) && ok(r.measures[j])).sort((a, b) => b.measures[j] - a.measures[j] || a.n - b.n);
  // competition rank on the shown (whole) score: equal scores share a rank and `tied` counts the others on it (night 3: all at
  // Knowledge 0 read "you are 1 of 9" because the tie went to the lowest nation index)
  const mine = list.find((r) => r.n === me), sv = (r) => Math.round(r.measures[j]);
  const rank = mine ? 1 + list.filter((r) => sv(r) > sv(mine)).length : null;
  const tied = mine ? list.filter((r) => r.n !== me && sv(r) === sv(mine)).length : 0;
  return { rank, tied, of: list.length, top: list.filter((r) => r.n !== me).slice(0, 3).map((r) => ({ id: r.id, v: r.measures[j] })) };
}

/**
 * dangerHtml(L, profName) -> bible s.19.1 loss warnings + expectation gap (pure). Receivership: counting defaults in the
 * last 10 years, 2 ends it; Collapse: weeks of spending in the treasury against 2, unrest against 45. Gap: each
 * profession's living level against what an employed worker expects, ▼ --neg where people live below their memory.
 */
export function dangerHtml(L, profName = (x) => x, nid = null) {
  if (!L) return '';
  // night 3 (bible s.0.4: a number with no Explain entry is not shown): each figure opens its ledger when the nation is known
  const exA = (id) => (nid != null ? ` ex" data-explain="${esc(id)}" tabindex="0` : '');
  const seg = (k) => [0, 1].map((i) => `<i class="vd-seg ${i < k ? 'on' : ''}"></i>`).join('');
  const rk = L.defaults >= 1 ? 'neg' : 'neutral';
  const rec = `<p><b>${icon('scroll')}Receivership</b> <span class="vd-segs">${seg(L.defaults)}</span> <span class="tn tn-${rk}${exA(`debt:${nid}`)}">${L.defaults >= 1 ? icon('warning', { size: 12 }) : ''}${num(L.defaults, 0)} of 2 defaults in ten years</span>`
    + `${L.defaults >= 1 && L.untilYear != null ? ` <small title="one more default before ${L.untilYear} ends the game on Standard">· last in ${L.lastYear}</small>` : ''}`
    + ` <button type="button" data-open="money" data-args='{"tab":"debt"}'>${icon('scroll')}Open Assets</button></p>`;
  const tw = L.treasuryWeeks, ck = tw == null ? 'neutral' : tw < L.collapseWeeks ? 'neg' : tw < 8 ? 'warn' : 'pos';
  const uk = L.unrest == null ? 'neutral' : L.unrest >= L.dangerUnrest ? 'neg' : L.unrest >= 30 ? 'warn' : 'pos';
  const col = `<p><b>${icon('warning')}Collapse</b> <span class="tn tn-${ck}${exA(`balance:${nid}`)}">${tw == null ? notYet() : tw < 0 ? 'treasury overdrawn' : `${tw >= 104 ? spanText(tw) : `${num(tw, 1)} weeks`} of spending in the treasury`}</span>`
    // night 3: was "(a regime that falls below 2 weeks collapses)"; the rule (progress/losses.js isCollapse) is a regime fall
    // while the treasury holds under 2 weeks of spending
    + ` <small title="${esc(`${tw != null && tw < L.collapseWeeks ? 'under' : 'collapse comes if the regime falls with under'} ${num(L.collapseWeeks, 0)} weeks of spending in hand${tw != null && tw < L.collapseWeeks ? ': a regime fall now would be a collapse' : ''}`)}">(line ${num(L.collapseWeeks, 0)} weeks)</small> · <span class="tn tn-${uk}${exA(`unrest:${nid}`)}">turmoil ${L.unrest == null ? DASH : num(L.unrest, 0)}</span> <small title="regime danger from ${num(L.dangerUnrest, 0)}">(danger ${num(L.dangerUnrest, 0)})</small>`
    + ` <button type="button" data-open="money" data-args='{"tab":"budget"}'>${icon('coin')}Open Budget</button> <button type="button" data-open="interests">${icon('ig')}Open Interest Groups</button></p>`;
  // night 3: diverging bars from a zero line (a below-memory gap grew rightward like the others, read as a positive)
  const negMax = Math.max(0, ...L.gap.map((g) => -g.gap)), posMax = Math.max(0, ...L.gap.map((g) => g.gap));
  const span = Math.max(1, negMax + posMax), z = negMax / span * 100;
  const bars = L.gap.map((g) => { const k = g.gap < 0 ? 'neg' : 'pos', w = Math.abs(g.gap) / span * 100, left = g.gap < 0 ? z - w : z;
    return `<div class="vd-gap"><span>${esc(profName(g.prof))}</span><span class="vd-gb">${z > 0 ? `<b class="vd-z" style="left:${z.toFixed(1)}%"></b>` : ''}<i class="tn-bg-${k}" style="left:${left.toFixed(1)}%;width:${w.toFixed(1)}%"></i></span><span class="tn tn-${k}${exA(`egap:${nid}:${g.prof}`)}">${g.gap < 0 ? '▼ −' : '▲ +'}${num(Math.abs(g.gap), 1)}</span></div>`; }).join('');
  const gap = L.gap.length ? `<h4 title="living level against what a worker expects (below zero: living below their memory)">${icon('worker')}Gap to Expected Standard of Living</h4>${bars}` : '';
  return `<div class="vd-danger">${rec}${col}${gap}</div>`;
}
/**
 * counterweight(output, me, nations) -> { lead, share, next, tone } (bible Research/paths "The counterweight": rivals lean
 * against a nation whose output is over 1.5x the next or over 20% of the continent; s.19.1 warns before it triggers).
 * output = yearly output per nation; nations = the ranked nation indices (the unclaimed land is not one). Pure.
 * tone: neg once over either line, warn from 80% of either line, pos below. null without data.
 */
export const CW_LEAD = DIPLO.HEGEMON_NEXT, CW_SHARE = DIPLO.HEGEMON_SHARE;   // the engine's hegemon lines (diplomacy.monthEnd)
export function counterweight(output, me, nations) {
  if (!output || !(output[me] > 0)) return null;
  let total = 0, next = -1, nextOut = 0;
  for (const n of nations) { const o = output[n] > 0 ? output[n] : 0; total += o; if (n !== me && o > nextOut) { nextOut = o; next = n; } }
  if (!(total > 0)) return null;
  const lead = nextOut > 0 ? output[me] / nextOut : Infinity, share = output[me] / total;
  const tone = lead > CW_LEAD || share > CW_SHARE ? 'neg' : lead > 0.8 * CW_LEAD || share > 0.8 * CW_SHARE ? 'warn' : 'pos';
  return { lead, share, next, tone };
}
/**
 * verdictTrend(years, j, nowYear) -> { d, from } the change of measure j (or the total with j = -1) against 5 years before
 * the newest scored year, or against the oldest year held when fewer are kept (from = that year). null with under 2 years.
 */
export function verdictTrend(years, j) {
  const ys = (years ?? []).filter((y) => Number.isFinite(j < 0 ? y.total : y.m?.[j]));
  if (ys.length < 2) return null;
  const last = ys.at(-1), base = ys.find((y) => y.year >= last.year - 5) ?? ys[0];
  if (base === last) return null;
  const at = (y) => (j < 0 ? y.total : y.m[j]);
  return { d: at(last) - at(base), from: base.year };
}
export const trendChip = (t) => (!t ? '' : ` <small class="tn ${t.d > 0.5 ? 'tn-pos' : t.d < -0.5 ? 'tn-neg' : ''}" title="change since ${t.from}">${t.d > 0.5 ? '▲' : t.d < -0.5 ? '▼' : '■'}${num(Math.abs(t.d), 1)} since ${t.from}</small>`);

export function counterweightHtml(cw, nextName = '') {
  if (!cw) return '';
  const word = cw.tone === 'neg' ? 'over the line' : cw.tone === 'warn' ? 'close to the line' : 'well below the line';
  const tip = `Over either line you become the continent's hegemon: every other pair of nations gains +${num(DIPLO.HEGEMON, 0)} relations with each other (Diplomacy).`;
  return `<p title="${esc(tip)}"><b>${icon('scales')}Counterweight</b> <span class="tn tn-${cw.tone}">${cw.tone !== 'pos' ? icon('warning', { size: 12 }) : ''}${word}</span>`
    + ` · output ${Number.isFinite(cw.lead) ? `${num(cw.lead, 2)}×` : 'far ahead of'} ${nextName ? esc(nextName) : 'the next nation'} <small>(line ${num(CW_LEAD, 1)}×)</small>`
    + ` · ${num(cw.share * 100, 1)}% of the continent <small>(line ${num(CW_SHARE * 100, 0)}%)</small>`
    + `</p>`;
}
const DANGER_CSS = '.vd-segs{display:inline-flex;gap:2px;vertical-align:middle}.vd-seg{display:inline-block;width:16px;height:8px;border:1px solid var(--neg);border-radius:2px}.vd-seg.on{background:var(--neg)}'
  + '.vd-gap{display:grid;grid-template-columns:130px 1fr 60px;gap:6px;align-items:center;font-size:12px}.vd-gb{position:relative;height:8px;background:#ffffff12;border-radius:3px;overflow:hidden}.vd-gb i{position:absolute;top:0;bottom:0}.vd-gb .vd-z{position:absolute;top:0;bottom:0;width:2px;margin-left:-1px;background:#ffffffa0;z-index:1}'
  + '.tn-bg-neg{background:var(--neg)}.tn-bg-pos{background:var(--pos)}.vd-danger{margin:10px 0;padding:8px 10px;border:1px solid #ffffff1f;border-radius:6px}';

let el = null;
let last = '';
let vYears = null;   // bible s.19.1 ▲▼ over 5 years: [{ year, m, total }] of the player (worker history, not saved)
let mctx = null, danger = null, dangerWeek = -99, dangerBusy = false, histCheck = null, causes = null;

const CAUSE_ACTS = new Set(['bank.crisis', 'bank.panic', 'bond.default', 'bond.partial_default', 'bond.reschedule', 'bond.default_spell', 'event.revolution', 'event.regime_fall']);

/**
 * causesOf(records, meId) -> up to 5 crisis records (bible s.19.2 "Your century's causes": the largest Why? trails):
 * continent-wide panics first, then your own panics and defaults, newest first within each.
 */
export function causesOf(records, meId) {
  const mineOrAll = (r) => r.kind === 'bank' && r.act === 'crisis' ? 0 : r.actor?.id === meId ? 1 : 2;
  return (records ?? []).filter((r) => CAUSE_ACTS.has(`${r.kind}.${r.act}`) && mineOrAll(r) < 2)
    .sort((a, b) => mineOrAll(a) - mineOrAll(b) || b.week - a.week).slice(0, 5);
}

function causesHtml(list, tables, startYear) {
  if (!list) return '';
  const name = reasonNamer(tables);
  const body = list.length ? list.map((r) => { const t = reasonText(r, { name }); const ref = r.i != null ? `reason:${r.week}:${r.i}` : null;
    return `<p class="vd-cause">${icon(t.icon ?? 'info')}<small>${startYear + Math.floor(r.week / 52)}</small> ${esc(t.text)}${ref ? ` <button type="button" data-why="${esc(ref)}">${icon('why')}Why?</button>` : ''}</p>`; }).join('')
    : `<p>${icon('check')}No panics or defaults so far.</p>`;
  return `<div class="sect-h" title="so far: continent-wide panics, then your own panics and defaults">${icon('why')}Your century's causes</div>${body}`;
}

const HC_FMT = { pct: (v) => `${num(v * 100, v < 0.1 ? 1 : 0)}%`, x: (v) => `${num(v, 1)}×`, n: (v) => num(v, 0) };
const HC_ST = { ok: ['pos', 'check', 'in range'], off: ['neg', 'cross', 'out of range'], pending: ['warn', 'timer', 'judged in 1900'], none: ['neutral', 'info', 'not measured'] };

/** historyHtml(h) -> the History check panel (bible s.19.2, "for testers and the curious"): target rows with you, the continent and a check / cross. */
export function historyHtml(h, { folded = false } = {}) {
  if (!h?.rows?.length) return '';
  const f = (r, v) => (v == null || !Number.isFinite(v) ? DASH : (HC_FMT[r.unit] ?? HC_FMT.n)(v));
  const rows = h.rows.map((r) => {
    const [tn, ic, word] = HC_ST[r.status] ?? HC_ST.none;
    return `<tr><th scope="row">${esc(r.label)}</th><td><small>${esc(r.real)}</small></td><td><small>${esc(r.pass)}</small></td>`
      + `<td class="n">${f(r, r.you)}</td><td class="n">${f(r, r.cont)}</td><td><span class="chip tn tn-${tn}">${icon(ic)}${esc(word)}</span></td><td><small>${esc(r.note ?? '')}</small></td></tr>`;
  }).join('');
  const html = `<div class="sect-h">${icon('scroll')}History check <small>${h.from ? `recorded ${h.from}–${h.to}` : 'no year recorded yet'} · the bible's history targets; the game should reach them on its own</small></div>`
    + `<div style="overflow-x:auto">${table({ sortId: 'vd-hc', cls: 'vd-hc', cols: [{ key: 'a', sort: true, label: 'Target' }, { key: 'b', sort: true, label: 'Real 1836–1900' }, { key: 'c', sort: true, label: 'Pass for Aurelith' }, { key: 'd', sort: true, label: 'You', num: true }, { key: 'e', sort: true, label: 'Continent', num: true }, { key: 'f', sort: true, label: 'Check' }, { key: 'g', label: 'Notes' }], rows: rowsFromHtml(7, rows) })}</div>`;
  // bible s.22: on a Sealed ledger (Ironman) game the panel sits behind a "More" fold to keep the ending clean
  return folded ? `<details class="vd-more"><summary>${icon('scroll')}More: History check</summary>${html}</details>` : html;
}

/** debugOn() -> true with ?debug=1 in the URL: the History check is a tester's table, not the player's. */
export const debugOn = () => typeof location !== 'undefined' && /[?&]debug=1\b/.test(location.search ?? '');

export function mount(target, ctx) {
  el = target; mctx = ctx ?? null; danger = null; dangerWeek = -99; histCheck = null;
  if (typeof document !== 'undefined' && !document.getElementById('css-vd-danger')) { const st = document.createElement('style'); st.id = 'css-vd-danger'; st.textContent = DANGER_CSS; document.head.append(st); }
  el.innerHTML = `<section class="screen verdict" data-screen="verdict"><h2 title="Scored at the end of every year from the last five years; final at the end of 1900. The first scores come at the end of the first year.">${icon('verdict', { size: 20 })}The Verdict of 1900</h2><div class="vd-body"></div></section>`;
  last = ''; causes = null;
  el.querySelector?.('section')?.addEventListener?.('click', (e) => { const b = e.target.closest('[data-why]'); if (b && mctx?.why) { mctx.bus?.emit?.('whyLink', { ref: b.dataset.why }); mctx.why(b.dataset.why); } });
}

// verdict.rank is 1-based in core (P6 s.6.3: 1 = first; explain 'Rank (1 = first)'); 0 = not ranked yet. Shown as is
// (REVIEW-W2 item 7: the screen used to add 1, so the leader read "rank 2").
const ranked = (r) => ok(r) && r >= 1;

const name = (ctx, nid) => ctx.tables?.nations?.rows?.find((r) => r.id === nid)?.name ?? nid;

export function update(snap, ctx) {
  if (!el) return;
  const ids = ctx.store?.static?.ids?.nations ?? [];
  const v = viewOf(snap, ctx.me, ids);
  if (mctx?.detail && !dangerBusy && (snap?.week ?? 0) - dangerWeek >= 4) { dangerBusy = true; Promise.all([mctx.detail('losses', null, {}), mctx.detail('historyCheck', null, {}).catch(() => null), mctx.detail('reasons', null, { kinds: ['bank', 'bond', 'event'], limit: 400 }).catch(() => null), mctx.detail('series', null, { yearVerdict: ctx.me }).catch(() => null)]).then(([d, hc, rs, vy]) => { danger = d; histCheck = hc; vYears = Array.isArray(vy) ? vy : null; causes = rs ? causesOf(rs, mctx.meId ?? mctx.store?.static?.ids?.nations?.[mctx.me]) : null; dangerWeek = snap?.week ?? 0; last = ''; dangerBusy = false; if (el && mctx.store?.snap) update(mctx.store.snap, { ...mctx, ...ctx }); }).catch(() => { dangerBusy = false; }); }
  // as the engine's hegemon test (diplomacy.monthEnd) counts: every nation, the unclaimed land included (finding for Raymond)
  const cwv = counterweight(snap.arrays?.gdpGold ?? snap.arrays?.outputYear, ctx.me, ids.map((_, n) => n));   // gold: nations' own money cannot be compared
  const key = JSON.stringify([vYears?.length, cwv && [cwv.tone, Math.round(cwv.share * 1000), Math.round((Number.isFinite(cwv.lead) ? cwv.lead : 99) * 100)], danger, histCheck, causes?.map((r) => `${r.week}.${r.i}`), v.me, v.all.map((r) => [r.total, r.rank, r.grade]), v.over, v.final, v.scored, ids.length]);
  if (key === last) return;
  last = key;
  const me = v.me, nid = ids[ctx.me];
  const end = endText(v.over, v.endLine);
  const head = end
    ? `<p class="note tn ${v.over.kind === 'verdict' ? 'tn-info' : 'tn-neg'}">${icon(v.over.kind === 'verdict' ? 'laurel' : 'warning')}${esc(end)}</p>`
    : '';
  const total = `<div class="vd-total">${icon('laurel', { size: 24 })}<b>Total</b> ${value(me.total, 'score', { icon: 'laurel', explain: `verdict:${nid}:total` })} <small>of 100</small>${trendChip(verdictTrend(vYears, -1))} ${gradeChip(me.grade)}`
    + ` ${ranked(me.rank) ? `<span class="num">${icon('crown')}rank ${num(me.rank)} of ${num(v.all.filter((r) => ranked(r.rank)).length || ids.length)}</span>` : notYet()}`
    + ` <span class="num ex" data-explain="standing:${esc(nid)}" tabindex="0">${icon('laurel')}Prestige ${ok(me.standing) ? num(me.standing, 0) : DASH}</span></div>`;
  const moveBtn = (k) => { const g = MOVED_BY[k]; return g ? ` <button type="button" class="vd-go" data-open="${g.open}"${g.args ? ` data-args='${JSON.stringify(g.args)}'` : ''} title="the screen that moves ${esc(k === 'pros' ? 'Prosperity' : k)}">${icon(g.icon, { size: 12 })}${esc(g.label)}</button>` : ''; };
  const scoreRows = MEASURES.map((m, j) => {
    const x = me.measures[j], st = measureStanding(v.all, ctx.me, j);
    const best = st.top.map((t) => `${name(ctx, t.id)} ${num(t.v, 0)}`).join(', ');
    return { key: m.key, cells: {
      m: `<span title="${esc(`${m.about}. ${num(m.w * 100)}% of the total${best ? `. Best rivals: ${best}` : ''}`)}">${icon(m.icon)}${esc(m.name)}</span>`,
      w: `<small>${num(m.w * 100)}%</small>`,
      s: `${value(x, 'score', { icon: null, explain: `verdict:${nid}:${m.key}` })}${pctBar(x, { max: 100, marks: [50] })}`,
      r: st.rank ? `<span class="num" title="${st.tied ? `tied with ${num(st.tied)}` : ''}">${icon('crown', { size: 12 })}${num(st.rank)} of ${num(st.of)}</span>` : DASH,
      t: trendChip(verdictTrend(vYears, j)) || DASH,
      go: moveBtn(m.key) } };
  });
  const cards = table({ sortId: 'vd-score', cols: [{ key: 'm', label: 'Score', icon: 'scales' }, { key: 'w', label: 'Weight', num: true }, { key: 's', label: 'Out of 100', num: true }, { key: 'r', label: 'Rank', icon: 'crown' }, { key: 't', label: 'Trend', icon: 'trend' }, { key: 'go', label: '' }], rows: scoreRows });
  const rankedRows = v.all.filter((r) => ranked(r.rank));
  const median = MEASURES.map((_, j) => { const xs = rankedRows.map((r) => r.measures[j]).filter(ok).sort((a, b) => a - b); return xs.length ? xs[Math.floor(xs.length / 2)] : null; });
  const radar = v.has ? `<div class="vd-rad">${radarSvg(me.measures, median, MEASURES.map((m) => m.name))}<p><small>${icon('verdict', { size: 12 })}<b style="color:var(--gold)">You</b> against the continent median (dashed).</small></p></div>` : '';
  const profName = (p) => ctx.tables?.professions?.rows?.find((r) => r.id === p)?.name ?? p;
  const dz = dangerHtml(danger, profName, nid) + counterweightHtml(cwv, cwv && cwv.next >= 0 ? name(ctx, ctx.store.static?.ids?.nations?.[cwv.next]) : '');
  const marks = ok(me.marks) ? `<p>${me.marks > 0 ? chip('warn', `${num(me.marks)} Stability points lost`, { icon: 'warning' }) : chip('pos', 'No Stability marks', { icon: 'check' })}</p>` : '';
  // P10 final check: the unclaimed pseudo-nation is not ranked (core rank 0) and is left out of the table
  const rows = v.all.filter((r) => ranked(r.rank) || r.n === ctx.me).map((r) => ({ key: r.id, cls: r.n === ctx.me ? 'me' : null, cells: {
    rank: ranked(r.rank) ? `${icon('crown')}${num(r.rank)}` : DASH,
    nation: `${icon('flag')}${esc(name(ctx, r.id))}${r.n === ctx.me ? ' <small>(you)</small>' : ''}`,
    total: value(r.total, 'score', { icon: 'laurel', explain: `verdict:${r.id}:total` }),
    grade: gradeChip(r.grade),
  } }));
  const tbl = v.has ? table({ sortId: 'verdict-rank', cols: [{ key: 'rank', sort: true, label: 'Rank', icon: 'crown', num: true }, { key: 'nation', sort: true, label: 'Nation', icon: 'flag' },
    { key: 'total', sort: true, label: 'Total', icon: 'laurel', num: true }, { key: 'grade', sort: true, label: 'Grade', icon: 'verdict' }], rows, caption: 'All nations' }) : '';
  el.querySelector('.vd-body').innerHTML = v.has
    ? `${head}${total}${dz}${radar}<div class="vd-score">${cards}</div>${marks}${tbl}${causesHtml(causes, ctx.tables, v.year != null ? v.year - Math.floor((snap?.week ?? 0) / 52) : 1836)}${debugOn() ? historyHtml(histCheck, { folded: (snap?.cont?.setup?.difficulty ?? -1) === 3 }) : ''}`
    : `${head}${dz}<p>${notYet('Verdict scores')} ${v.present ? 'The first scores come at the end of the first year.' : 'Scores are not running in this game yet.'}</p>`
      + `<p>${lockChip('not yet')} ${esc(MEASURES.map((m) => m.name).join(' · '))}</p>${debugOn() ? historyHtml(histCheck, { folded: (snap?.cont?.setup?.difficulty ?? -1) === 3 }) : ''}`;
}

export function unmount() { if (el) el.innerHTML = ''; el = null; last = ''; }
