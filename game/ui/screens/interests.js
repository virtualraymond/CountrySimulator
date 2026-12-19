// Government, elections and opposition. Reform a coalition as a single order.
import { PARTIES, blocMask, legitimacyLevel, legitimacyBreakdown, alternatives, relevant } from '../../core/politics/elections.js';
import { esc } from '../kit/html.js';
import { sortRows, nextSort, sortAttrs, sortMark, SORT_CSS } from '../kit/sort.js';
import { icon, iconTier } from '../kit/icons.js';
import { notYet, chip, value, lockChip } from '../kit/chips.js';
import { stateMood } from './radicals.js';
import { pctBar } from '../kit/bar.js';
import { tone } from '../kit/tone.js';
import { num, pct, kHeads } from '../kit/fmt.js';
import { G as IG_ORDER, CLOUT, NLG, L } from '../../core/politics/consts.js';
import { lawModel, lawArt, igMedal, stanceMark, POLITICS_CSS, ensureStyle, applyBanners } from './laws.js';

export const id = 'interests';

/** Voice share under which an Interest is marginal (P5-politics CLOUT.MARGINAL). */
export const MARGINAL = CLOUT.MARGINAL;

const glyph = (g, label, colourVar = null, size = 16) =>
  `<span class="ic ic-glyph" role="img" aria-label="${esc(label)}" style="font-size:${Math.round(size * 0.85)}px${colourVar ? `;color:var(${colourVar})` : ''}">${g}</span>`;

/**
 * Mood words (R9 table: Hostile · Angry · Uneasy · Content · Pleased) for politics.mood (−2 defiant, −1 angry,
 * 0 content, +1 pleased). "Uneasy" needs the approval score, which the snapshot does not carry yet.
 */
export function moodOf(v, approval) {
  if (approval >= 10) return { k:'pleased', word:'Loyal', kind:'pos', icon:'check', face:'☺' };
  if (!Number.isFinite(v)) return null;
  if (v <= -2) return { k: 'hostile', word: 'Angry', kind: 'neg', icon: 'warning', face: '😠' };
  if (v === -1) return { k: 'angry', word: 'Unhappy', kind: 'neg', icon: 'cross', face: '☹' };
  if (v >= 1) return { k: 'pleased', word: 'Happy', kind: 'pos', icon: 'check', face: '☺' };
  return { k: 'content', word: 'Neutral', kind: 'neutral', icon: null, face: '😐' };
}

/** What a mood does now (P5-politics s.5.5; strength grows with voice up to 25%). Words only: the numbers are P5's. */
export const MOOD_EFFECT = Object.freeze({
  millmasters: { pleased: 'private investment and bank confidence rise', angry: 'private investment falls, credit tightens' },
  squires: { pleased: 'farm output and bank confidence rise', angry: 'farm taxes fall, credit tightens' },
  leagues: { pleased: 'works and mine output rise', angry: 'strikes start sooner' },
  grange: { pleased: 'farm output rises', angry: 'grain held back from market' },
  reform_clubs: { pleased: 'research accelerates', angry: 'turmoil rises faster' },
  petty_bourgeoisie: { pleased: 'backs the laws it wants harder (support x1.25)', angry: 'stalls the laws it opposes harder' },
  armed_forces: { pleased: 'backs the laws it wants harder (support x1.25)', angry: 'stalls the laws it opposes harder' },
  devout: { pleased: 'backs the laws it wants harder (support x1.25)', angry: 'stalls the laws it opposes harder' },
});

/**
 * members(tables, snap, statik, me, ig, leanYears) -> [{ id, name, lean, heads, members, drift }] professions leaning to the
 * Interest: the engine's yearly leanings (snapshot `lean`, nation x profession x interest, %) when present, else the
 * table's; drift = points moved since the first year held (bible s.11 'leaning drift per profession'). Pure.
 */
export function membersOf(tables, snap, statik, me, ig, leanYears = null) {
  const profs = tables?.professions?.rows ?? [];
  const sn = statik?.stateNation ?? [], nS = sn.length, nP = statik?.ids?.professions?.length ?? 0;
  const ph = snap?.arrays?.pHead;
  const head = ph && nP > 0 && nS > 0 && ph.length === nS * nP ? ph : null;
  const pIdx = new Map((statik?.ids?.professions ?? []).map((p, i) => [p, i]));
  const NG = IG_ORDER.length, gi = IG_ORDER.indexOf(ig.id), L = snap?.arrays?.lean;
  const live = L && gi >= 0 && nP > 0 && L.length >= (me + 1) * nP * NG;
  const first = Array.isArray(leanYears) && leanYears.length > 1 ? leanYears[0] : null;
  const out = [];
  for (const p of profs) {
    const pl = pIdx.get(p.id);
    const lean = live && pl !== undefined ? L[(me * nP + pl) * NG + gi] : ig.leanings?.[p.id];
    const drift = live && first && pl !== undefined && Number.isFinite(first.v?.[pl * NG + gi]) ? lean - first.v[pl * NG + gi] : null;
    if (!(lean > 0.05) && typeof lean === 'number' || lean === undefined) continue;
    let heads;
    const pi = pIdx.get(p.id);
    if (head && pi !== undefined) { heads = 0; for (let s = 0; s < nS; s++) if (sn[s] === me) heads += head[s * nP + pi]; }
    out.push({ id: p.id, name: p.name ?? p.id, lean, drift, since: first?.year ?? null, live: !!live, heads, members: Number.isFinite(heads) && typeof lean === 'number' ? heads * lean / 100 : undefined });
  }
  out.sort((a, b) => (b.members ?? -1) - (a.members ?? -1) || (b.lean ?? 101) - (a.lean ?? 101));
  return out;
}

/** interestModel(tables, snap, me, statik) -> { cards: [{ id, name, short, story, backers, voice, mood, marginal, laws, members }], hasVoice, hasMood, hasLaw }. */
export function interestModel(tables, snap, me = 0, statik = null) {
  const rows = tables?.interest_groups?.rows ?? [];
  const nI = rows.length;
  const voice = snap?.arrays?.voice, mood = snap?.arrays?.mood;
  const hasVoice = !!voice && voice.length >= (me + 1) * nI;
  const hasMood = !!mood && mood.length >= (me + 1) * nI;
  const lm = lawModel(tables, snap, me);
  const a = snap?.arrays;
  const parliament = a?.cabinet && a.party && a.law && a.voice ? { ...a, clout:a.voice, members:snap.government?.allegiance?.reduce((t,x)=>t+x.people,0), ideology:a.ideology ?? {[me]:snap.government?.positions}, ruler:snap.government?.ruler } : null;
  const cards = rows.map((r, g) => {
    const v = hasVoice ? voice[me * nI + g] : undefined;
    const laws = lm.groups.map((gr, lg) => {
      const cur = gr.cur != null ? gr.steps[gr.cur] : null;
      let best = 0;
      gr.steps.forEach((st, k) => { if ((st.stances?.[r.id] ?? 0) > (gr.steps[best].stances?.[r.id] ?? 0)) best = k; });
      return { lg, group: gr, cur, stance: cur ? (cur.stances?.[r.id] ?? 0) : null, best: gr.steps[best] };
    });
    return {
      id: r.id, name: r.name ?? r.id, short: r.short ?? '', story: r.story ?? '', backers: r.backers ?? '', row: r,
      voice: v, mood: hasMood ? mood[me * nI + g] : undefined, rank: a?.rank?.[me*nI+g], party: a?.party?.[me*nI+g], approval: a?.approval?.[me*nI+g],
      marginal: parliament ? !relevant(parliament,me*nI+g) : Number.isFinite(v) && v < MARGINAL,
      laws, members: membersOf(tables, snap, statik, me, r, leanYrs),
    };
  });
  const rl = snap?.arrays?.ruling;
  const ruling = rl && rl.length > me && rl[me] >= 0 && rl[me] < nI ? rl[me] : -1;
  return { cards, parliament, me, week:snap?.week ?? 0, hasVoice, hasMood, hasLaw: lm.hasLaw, ruling, ...turmoilOf(snap, statik, me) };
}

/** turmoilOf(snap, statik, me) -> { rad, loy }: people in your states who are radical / loyalist (heads as pHead), null when unknown. Pure. */
export function turmoilOf(snap, statik, me) {
  const A = snap?.arrays ?? {}, sn = statik?.stateNation;
  const nS = sn?.length ?? 0, nP = statik?.ids?.professions?.length ?? 0;
  if (!nS || !nP || A.pHead?.length !== nS * nP) return { rad: null, loy: null };
  const groups = A.radG?.length === nS * nP && A.loyG?.length === nS * nP;
  let rad = 0, loy = 0, people = 0;
  for (let s = 0; s < nS; s++) {
    if (sn[s] !== me) continue;
    if (groups) {
      const m = stateMood(A, s, nP);
      people += m.people; rad += m.rad; loy += m.loy;
    } else {
      // State-only snapshots store both shares as percentages.
      let h = 0;
      for (let p = 0; p < nP; p++) h += A.pHead[s * nP + p] || 0;
      people += h;
      rad += h * A.unrest?.[s] / 100;
      loy += h * A.loyal?.[s] / 100;
    }
  }
  return { people, rad: Number.isFinite(rad) ? rad : null, loy: Number.isFinite(loy) ? loy : null };
}

/** splitGov(model, sort) -> { lead, gov, opp, marg }: the ruling group, then the groups content with you (Mood >= 0) make the
 * government side; the groups against you the opposition; marginal ones apart. Pure. */
export function splitGov(model, sort = null) {
  const byVoice = (a, b) => (b.voice ?? -1) - (a.voice ?? -1);
  const ord = (L) => (sort?.key ? sortRows(L.sort(byVoice), sort, IG_SORT) : L.sort(byVoice));
  const lead = model.ruling >= 0 ? model.cards[model.ruling] : null;
  const rest = model.cards.filter((c) => c !== lead);
  const main = rest.filter((c) => !c.marginal);
  const mask = model.parliament?.cabinet[model.me];
  const inside = c => mask & (1 << model.cards.indexOf(c));
  const sup = mask ? main.filter(inside) : model.hasMood ? main.filter((c) => (c.mood ?? 0) >= 0) : [];
  const opp = mask ? main.filter(c => !inside(c)) : model.hasMood ? main.filter((c) => (c.mood ?? 0) < 0) : main;
  return { lead, gov: (lead ? [lead] : []).concat(ord(sup)), opp: ord(opp), marg: ord(rest.filter((c) => c.marginal)) };
}

function moodHtml(c, me, g) {
  const m = moodOf(c.mood,c.approval);
  if (!m) return notYet();
  return m.kind === 'neutral'
    ? `<span class="chip tn tn-neutral ig-mood" data-explain="mood:${me}:${g}">${m.icon ? icon(m.icon) : ''}${m.word}</span>`
    : chip(m.kind, m.word, { icon: m.icon, explain: `mood:${me}:${g}` });
}

function effHtml(c) {
  const m = moodOf(c.mood,c.approval);
  if (!m) return '';
  if (m.k === 'pleased' || m.k === 'angry' || m.k === 'hostile') {
    return `<span class="ig-eff">${icon(m.kind === 'pos' ? 'check' : 'warning', { size: 13 })}${esc(m.word)}: ${esc(MOOD_EFFECT[c.id]?.[m.k === 'pleased' ? 'pleased' : 'angry'] ?? '')}${m.k === 'hostile' ? '; may act against you (defiant)' : ''}</span>`;
  }
  return `<span class="ig-eff ig-dim">${icon('info', { size: 13 })}Neutral · No active economic effect.</span>`;
}

/** The laws in force an Interest feels most strongly about (V3 trait / want icons). */
function lawIcons(c) {
  const L = c.laws.filter((x) => x.cur && x.stance).sort((a, b) => Math.abs(b.stance) - Math.abs(a.stance) || b.stance - a.stance).slice(0, 5);
  if (!L.length) return '';
  return `<span class="ig-laws">${L.map((x) => {
    const m = stanceMark(x.stance);
    return `<span class="ig-law ig-${m.kind}" title="${esc(`${x.group.name}: ${x.cur.name} (${m.word})`)}">${lawArt(x.cur, x.group, 34)}<b>${m.sign}</b></span>`;
  }).join('')}</span>`;
}

function portrait(c) {
  const aid = `pt-${c.id}`;
  const face = iconTier(aid) === 'art' ? icon(aid, { size: 64, label: `${c.name} leader` })
    : `<span class="ig-pt-x" role="img" aria-label="${esc(`${c.name} leader`)}">${icon('worker', { size: 34 })}</span>`;
  return `<span class="ig-pt" title="${esc(`Leader of the ${c.name}`)}">${face}${igMedal(c.row ?? { id: c.id, name: c.name }, 22)}</span>`;
}

/**
 * topWants(laws) -> the 3 law groups they care most about (|stance| largest), each { group, best, cur, met } (bible s.11
 * "top 3 wants with ▲ if met and ▼ if not"): met = the step in force is the one they like best.
 */
export function topWants(laws = []) {
  return laws.filter((x) => x.best && Math.abs(x.stance ?? 0) > 0).sort((a, b) => Math.abs(b.stance) - Math.abs(a.stance)).slice(0, 3)
    .map((x) => ({ group: x.group, best: x.best, cur: x.cur, met: x.best === x.cur }));
}

function topWantsHtml(laws) {
  const ws = topWants(laws);
  if (!ws.length) return '';
  return `<ul class="ig-wants">${ws.map((x) => `<li class="tn ${x.met ? 'tn-pos' : 'tn-neg'}"><b>${x.met ? '▲' : '▼'}</b> ${esc(x.group.name)}: ${x.met ? `${esc(x.best.name)} (in force)` : `want ${esc(x.best.name)}, now ${esc(x.cur?.name ?? '—')}`}</li>`).join('')}</ul>`;
}

function details(c, me, g, model) {
  const about = `<div class="ig-col"><h4 class="sect-h">${icon('info')}About</h4><p class="ig-story">${esc(c.story)}</p>`
    + `<p class="ig-back">${icon('people')}<small>${esc(c.backers)}</small></p>`
    + `<p>${icon('scroll')}<span class="ig-want" data-explain="wants:${me}:${g}" tabindex="0">Their top demand</span></p>${topWantsHtml(c.laws)}`
    + `<p class="ig-act"><button type="button" data-open="laws">${icon('laws')}Open Laws</button> <small class="ig-hint">Concede or pay patronage on a running enactment in Laws</small></p></div>`;
  const stances = `<div class="ig-col"><h4 class="sect-h">${icon('scales')}Stance on the laws</h4>`
    + (model.hasLaw ? `<div class="ig-st">${c.laws.map((x) => {
      const m = stanceMark(x.stance);
      const t = tone(m.kind, { sign: m.sign });
      return `<div class="ig-st-r"><small>${esc(x.group.name)}</small><span class="ig-st-l">${x.cur ? lawArt(x.cur, x.group, 22) : ''}${esc(x.cur?.name ?? '—')}</span>`
        + `<span class="ig-st-m ${t.cls}" title="${esc(m.word)}"><b>${m.sign}</b></span><span class="ig-st-b" title="the step they like best">${x.best === x.cur ? icon('check', { size: 12, label: 'their favourite' }) : `${icon('scales', { size: 12, label: 'they want' })}${esc(x.best?.name ?? '')}`}</span></div>`;
    }).join('')}</div>` : `<p>${notYet()}</p>`) + `</div>`;
  const anyHeads = c.members.some((p) => Number.isFinite(p.heads));
  const mem = `<div class="ig-col"><h4 class="sect-h">${icon('worker')}Members by profession</h4>`
    + (c.members.length ? `<div class="ig-mem">${c.members.map((p) => `<div class="ig-mem-r">${icon(`pf-${p.id}`, { size: 26, label: p.name })}<span>${esc(p.name)}</span>`
      + `<small>${typeof p.lean === 'number' ? `${num(p.lean)}% lean${Number.isFinite(p.drift) && Math.abs(p.drift) >= 0.5 ? ` <span class="tn ${p.drift > 0 ? 'tn-pos' : 'tn-neg'}" title="points since ${esc(String(p.since))}">${p.drift > 0 ? '▲' : '▼'}${num(Math.abs(p.drift), 0)}</span>` : ''}` : 'by their assets'}</small><b title="people of this profession who back them">${Number.isFinite(p.members) ? kHeads(p.members) : ''}</b></div>`).join('')}</div>`
      + `<p class="ig-dim"><small>${anyHeads ? (c.members.some((p) => p.live) ? 'People in your states × this year\'s leanings (they shift yearly with wages and land; ▲▼ = points since the first year shown).' : 'People in your states × the table leanings.') : 'Table leanings; population counts: not yet.'}</small></p>` : `<p>${notYet()}</p>`) + `</div>`;
  return `<div class="ig-more" id="ig-more-${esc(c.id)}">${about}${stances}${mem}</div>`;
}

/**
 * voiceTrend(values) -> the change in voice over the recorded weeks (bible s.11 "clout over time"; history holds a year):
 * { d (share points, last - first), weeks } or null with under 2 recorded weeks. Pure.
 */
export function voiceTrend(values) {
  const v = (values ?? []).filter(Number.isFinite);
  if (v.length < 2) return null;
  return { d: v[v.length - 1] - v[0], weeks: v.length };
}
const trendHtml = (t) => (!t ? '' : Math.abs(t.d) < 0.005 ? `<small class="ig-dim" title="clout over the last ${t.weeks} weeks">± steady</small>`
  : `<small class="tn ${t.d > 0 ? 'tn-pos' : 'tn-neg'}" title="clout over the last ${t.weeks} weeks">${t.d > 0 ? '▲ +' : '▼ −'}${esc(num(Math.abs(t.d) * 100, 1))} pts</small>`);
const trends = {};   // g -> voice values (series detail, refreshed every 4 weeks)
/**
 * voiceChartHtml(years, igs) -> bible s.11 "clout over 20 years": one line per Interest (its group colour) of its voice at
 * each year's last month end, the last 20 years; a note until two years are known. Pure.
 */
export function voiceChartHtml(years, igs) {
  const ys = (years ?? []).slice(-20);
  const head = `<div class="sect-h">${icon('ig')}Clout over the years <small>one point a year, last 20 years (this session only: the history is not saved)</small></div>`;
  if (ys.length < 2) return `${head}<p class="lw-dim">${icon('timer')}The chart starts once two year ends have passed.</p>`;
  const W = 560, H = 150, L = 34, R = 8, T = 8, B = 20;
  const top = Math.max(0.1, ...ys.flatMap((y) => y.v.filter(Number.isFinite)));
  const x = (i) => L + (i * (W - L - R)) / (ys.length - 1), yv = (v) => T + (1 - v / top) * (H - T - B);
  const grid = [0, 0.5, 1].map((f) => `<line x1="${L}" x2="${W - R}" y1="${yv(f * top).toFixed(1)}" y2="${yv(f * top).toFixed(1)}" stroke="#ffffff18"/><text x="${L - 4}" y="${(yv(f * top) + 3).toFixed(1)}" text-anchor="end" font-size="9" fill="var(--muted, #999)">${Math.round(f * top * 100)}%</text>`).join('');
  const lines = igs.map((g, k) => {
    const pts = ys.map((y, i) => (Number.isFinite(y.v[k]) ? `${x(i).toFixed(1)},${yv(y.v[k]).toFixed(1)}` : null)).filter(Boolean);
    return pts.length >= 2 ? `<polyline fill="none" stroke="var(--ig-${esc(g.id)}, var(--neutral))" stroke-width="2" points="${pts.join(' ')}"><title>${esc(g.name)}</title></polyline>` : '';
  }).join('');
  const yrs = `<text x="${L}" y="${H - 5}" font-size="9" fill="var(--muted, #999)">${ys[0].year}</text><text x="${W - R}" y="${H - 5}" font-size="9" text-anchor="end" fill="var(--muted, #999)">${ys.at(-1).year}</text>`;
  const leg = `<div class="ig-pleg">${igs.map((g) => `<span><i style="background:var(--ig-${esc(g.id)})"></i>${esc(g.name)}</span>`).join('')}</div>`;
  return `${head}<svg viewBox="0 0 ${W} ${H}" width="100%" style="max-width:${W}px" role="img" aria-label="Interest Group clout by year">${grid}${lines}${yrs}</svg>${leg}`;
}

let trendWeek = -99, trendBusy = false, voiceYrs = null, leanYrs = null;   // voiceYrs / leanYrs: [{ year, v }] (bible s.11 clout over 20 years; leaning drift per profession)

function card(c, me, g, model, open) {
  const isOpen = open?.has?.(c.id);
  const marg = (c.rank === 2 ? chip('pos','Powerful') : '') + (c.marginal ? chip('warn', 'Marginalized: cannot enact', { icon: 'warning' }) : '')
    + (g === model.ruling ? chip('pos', 'Leads the government', { icon: 'crown' }) : '');
  return `<article class="ig-card${c.marginal ? ' marginal' : ''}" style="--igc:var(--ig-${esc(c.id)})" data-ig="${esc(c.id)}">`
    + `<div class="ig-row" data-ig-x="${esc(c.id)}">${igMedal(c.row ?? { id: c.id, name: c.name }, 54)}`
    + `<div class="ig-main"><h3>${esc(c.name)}</h3><small>${c.party >= 0 ? PARTIES[c.party]+' Party · ' : ''}${Number.isFinite(c.approval) ? 'Approval '+c.approval.toFixed(1) : ''}</small>${lawIcons(c)}<div class="ig-sub">${moodHtml(c, me, g)} ${marg}</div>${effHtml(c)}</div>`
    + `<div class="ig-voice"><span class="ig-vlab">${icon('ig', { size: 13 })}Clout</span>${value(c.voice, 'pct', { icon: null, explain: `voice:${me}:${g}` })}`
    + `${Number.isFinite(c.voice) ? pctBar(c.voice, { max: 0.5, marks: [MARGINAL] }) : ''}${trendHtml(voiceTrend(trends[g]))}</div>`
    + `<button type="button" class="ig-x${isOpen ? ' on' : ''}" data-ig-x="${esc(c.id)}" aria-expanded="${!!isOpen}" aria-controls="ig-more-${esc(c.id)}" title="details">${isOpen ? '▾' : '▸'}</button>`
    + `${portrait(c)}</div>${isOpen ? details(c, me, g, model) : ''}</article>`;
}

/** seatsOf(cards, n) -> [{ id, name, seats }] by largest remainder over voice (pure). */
export function seatsOf(cards, n = 100) {
  const L = cards.filter((c) => Number.isFinite(c.voice) && c.voice > 0).sort((a, b) => b.voice - a.voice);
  const tot = L.reduce((t, c) => t + c.voice, 0);
  if (!tot) return [];
  const raw = L.map((c) => ({ id: c.id, name: c.name, q: (c.voice / tot) * n }));
  raw.forEach((r) => { r.seats = Math.floor(r.q); });
  let left = n - raw.reduce((t, r) => t + r.seats, 0);
  for (const r of [...raw].sort((a, b) => (b.q - b.seats) - (a.q - a.seats))) { if (left <= 0) break; r.seats++; left--; }
  return raw.map(({ id, name, seats }) => ({ id, name, seats }));
}

/** parliamentSvg(seats) -> a half-circle of seats, groups left to right in voice order (V3 government screen). */
export function parliamentSvg(seats, { w = 360 } = {}) {
  const n = seats.reduce((t, s) => t + s.seats, 0);
  if (!n) return '';
  const rows = 5, R = w / 2 - 8, r0 = R * 0.42, cy = R + 6, cx = w / 2;
  const radii = Array.from({ length: rows }, (_, i) => r0 + (R - r0) * (i / (rows - 1)));
  const tot = radii.reduce((t, r) => t + r, 0);
  const per = radii.map((r) => Math.round((n * r) / tot));
  per[rows - 1] += n - per.reduce((t, k) => t + k, 0);
  const spots = [];
  radii.forEach((r, i) => { for (let k = 0; k < per[i]; k++) { const a = Math.PI * (1 - (per[i] === 1 ? 0.5 : k / (per[i] - 1))); spots.push({ a, x: cx + r * Math.cos(a), y: cy - r * Math.sin(a) }); } });
  spots.sort((p, q) => q.a - p.a);   // left to right
  const dot = Math.max(3, (R - r0) / rows * 0.42);
  let k = 0, out = '';
  for (const g of seats) for (let j = 0; j < g.seats; j++, k++) {
    const p = spots[k]; if (!p) break;
    out += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${dot.toFixed(1)}" fill="var(--ig-${esc(g.id)}, var(--neutral))"><title>${esc(`${g.name}: ${g.seats} seats`)}</title></circle>`;
  }
  return `<svg class="ig-parl" viewBox="0 0 ${w} ${(cy + 6).toFixed(0)}" role="img" aria-label="parliament seats by clout">${out}</svg>`;
}

/** rulerHtml(model, gov, lead) -> the head-of-state card: portrait, nation, kind of government, the group leading it. */
function rulerHtml(gov, lead, hasRuler=false) {
  const flag = gov.id && iconTier(`fl-${gov.id}`) !== 'missing' ? icon(`fl-${gov.id}`, { size: 54, label: 'flag' }) : `<span class="ig-flag" style="background:${esc(gov.colour ?? 'var(--gold-lo)')}"></span>`;
  const face = gov.id && iconTier(`ru-${gov.id}`) === 'art' ? `<span class="ig-rpt">${icon(`ru-${gov.id}`, { size: 112, label: 'head of state' })}</span>` : `<span class="ig-rpt">${flag}</span>`;
  return `<div class="ig-ruler2 frame-card">${face}<div class="ig-rt"><small class="ig-dim">${esc(gov.kind ?? 'Head of State')}</small><h3>${esc(gov.name ?? 'Your nation')}</h3>`
    + (lead ? `<p>${igMedal(lead.row ?? { id: lead.id, name: lead.name }, 30)}<span>${hasRuler?'Ruler’s group':'Led by'} <b class="kw">${esc(lead.name)}</b></span></p>` : '<p class="ig-dim">No group leads the government yet</p>')
    + `</div></div>`;
}

const signed=x=>(x>0?'+':'')+Number(x.toFixed(2));
const ranges=[[0,24],[25,49],[50,74],[75,89],[90,100]];

export function legitimacyMeter(P,n,b,cards,members) {
  const kind=['','Monarchy','Presidential Republic','Parliamentary Republic'][P.governance?.[n]] ?? 'Government';
  const franchise=['Autocracy','Wealth Voting','Universal Suffrage'][P.law[n*NLG+L.FRANCHISE]];
  const labels={clout:'Government clout · '+(b.power*100).toFixed(2)+'%'+' \u00d7 '+b.cloutWeight,votes:'Election votes · '+pct(b.votes),
    head:'Head of state · '+(cards[b.head]?.name ?? ''),size:'Government size · '+b.entities.length+' of '+b.allowed,
    taxes:'Tax pressure',confidence:'Electoral confidence',imposition:'Fulfilled law imposition'};
  const line=(name,x)=>`<span class="po-line"><span>${esc(name)}</span><b class="${x<0?'po-bad':x>0?'po-good':''}">${signed(x)}</b></span>`;
  const reasons=Object.entries(labels).map(([k,name])=>line(name,b.parts[k])).join('');
  const clashes=b.conflicts.map(c=>line(c.group ?? c.law,-c.points)+
    '<small>'+esc(c.law)+' · '+c.positions.map(([g,x])=>esc(cards[g]?.name)+' '+signed(x)).join(' / ')+'</small>').join('');
  const modifiers=[[kind,b.modifiers.government],[franchise,b.modifiers.power]].map(([name,m])=>
    '<div>'+signed(m*100)+'% from '+esc(name)+'</div>').join('');
  const nested=`<details data-po-id="conflict" data-gov-detail="conflict"><summary>Ideological incompatibility <b>${signed(b.parts.incoherence)}</b></summary>
    <div class="po-inset">${clashes || 'No conflicts in government.'}<hr>${modifiers}
    <small>Each law group counts its largest disagreement. The party leader moderates other members’ positions.</small></div></details>`;
  const segments=ranges.map(([lo,hi])=>{
    const level=legitimacyLevel(lo), active=b.level===level;
    const effects=[lo===0?'A supporting movement is required to pass laws.':'',
      level.speed?signed(level.speed*100)+'% enactment speed':'',
      level.opposition?signed(level.opposition)+' opposition approval':'',
      level.radicals?'+'+Math.round(level.radicals*100)+'% radicals from movements':'',
      level.loyalists?'+'+Math.round(level.loyalists*100)+'% loyalists from movements':'',
      active && b.gain && members ? kHeads(Math.abs(b.gain)*members)+' members move toward '+(b.gain>0?'loyalty':'radicalism')+' per month before limits.':
        lo<50?'Below 50, each missing point moves 0.06% of members toward radicalism monthly.':
        lo>=75?'Each point above 74 moves 0.05% of members toward loyalty monthly.':'No monthly change from legitimacy.'];
    return `<div class="po-segment" style="flex:${Math.min(100,hi+1)-lo}">
      <button type="button" data-band="${lo}" aria-label="${level.name} government, ${lo} to ${hi}" aria-expanded="false" class="${active?'active':''}" style="--fill:${Math.max(0,Math.min(100,(b.score-lo)*100/(Math.min(100,hi+1)-lo)))}%"></button>
      <div class="po-tip"><button type="button" data-po-close aria-label="Close explanation">×</button><strong>${level.name} Government ${active?'<em>Currently active</em>':''}</strong>
      <p>${lo}–${hi} legitimacy · Currently ${b.score}</p><hr>
      ${effects.filter(Boolean).map(x=>'<div>'+x+'</div>').join('')}
      <hr><b>Why your score is ${b.score}</b>${reasons}${nested}
      ${line('Total before rounding and limits',b.total)}
      <small>Legitimacy stays between 0 and 100.</small></div></div>`;
  }).join('');
  return `<div class="po-meter"><strong>${b.level.name} Government ${b.score}</strong>
    <div class="po-track">${segments}</div>
    <small>Legitimacy · Select a band to inspect its effects</small></div>`;
}

/** standingHtml(model, split) -> the government's share of clout (a bar in each group's colour) and the nation's radicals and loyalists. */
function standingHtml(model, split, me) {
  const tot = model.cards.reduce((t, c) => t + (Number.isFinite(c.voice) ? c.voice : 0), 0);
  const govV = split.gov.reduce((t, c) => t + (Number.isFinite(c.voice) ? c.voice : 0), 0);
  const bar = tot > 0 ? `<div class="ig-seg ig-seg-s">${split.gov.filter((c) => c.voice > 0).map((c) => `<span style="flex:${(c.voice / tot).toFixed(4)};--igc:var(--ig-${esc(c.id)})" title="${esc(`${c.name}: ${pct(c.voice)}`)}"></span>`).join('')}<span class="ig-seg-o" style="flex:${Math.max(0, 1 - govV / tot).toFixed(4)}" title="${esc(`opposition and marginalized: ${pct(tot - govV)}`)}"></span></div>` : '';
  const P=model.parliament, mask=proposal ?? P?.cabinet[me];
  const meter=mask ? legitimacyMeter(P,me,legitimacyBreakdown(P,me,mask),model.cards,P.members) : '';
  const rl = (cls, ic, word, v, tip) => `<button type="button" data-open="radicals" class="ig-rl ${cls}" title="${esc(tip)}">${icon(ic, { size: 18 })}<span>${word}</span><b>${v == null ? notYet() : kHeads(v) + (model.people > 0 ? ' · ' + pct(v / model.people) : '')}</b></button>`;
  return `<div class="ig-stand frame-card">${meter}<div class="ig-stand-h"><b>Government clout</b><span class="num">${model.hasVoice ? pct(govV) : '—'}</span></div>${bar}`
    + rl('ig-neg', 'unrest', 'Radicals', model.rad, 'People in your states who are radical: they raise turmoil')
    + rl('ig-pos', 'check', 'Loyalists', model.loy, 'People in your states who are loyal to the government')
    + `</div>`;
}

/** govLawsHtml(lead) -> two folds: the laws the ruling group wants changed, and the laws in force it backs; each opens its law group. */
function cabinetLaws(model,mask) {
  const groups=model.cards[0]?.laws ?? [], yes=[], no=[];
  const current=model.parliament.cabinet[model.me];
  for (const {group,lg} of groups) for (const [i,step] of group.steps.entries()) {
    if (i===group.cur || step.needs.length || !step.votes) continue;
    const backs=members=>step.votes.some((v,g)=>v>0 && (members & (1<<g)));
    const forLaw=backs(mask), change=backs(current)===forLaw ? '' : forLaw ? ' + Gains support' : ' − Loses support';
    const names=model.cards.filter((c,g)=>step.votes[g]>0 && (mask & (1<<g))).map(c=>c.name);
    (forLaw ? yes : no).push(`<li><button type="button" class="ig-lwl" data-open="laws" data-args="${esc(JSON.stringify({lg}))}">${lawArt(step,group,24)}<span>${esc(step.name)}</span><small>${esc(names.join(', ')+change)}</small></button></li>`);
  }
  const fold=(name,list)=>`<details class="ig-fold" data-gov-detail="${name}"><summary>${name} (${list.length})</summary><ul>${list.join('')}</ul></details>`;
  return fold('Laws with government support',yes)+fold('Laws without government support',no);
}

function govLawsHtml(lead) {
  if (!lead) return '';
  const want = lead.laws.filter((x) => x.cur && x.best && x.best !== x.cur && (x.best.stances?.[lead.id] ?? 0) > (x.stance ?? 0));
  const keep = lead.laws.filter((x) => x.cur && (x.stance ?? 0) > 0);
  const row = (x, to) => `<li><button type="button" class="ig-lwl" data-open="laws" data-args="${esc(JSON.stringify({ lg: x.lg }))}" title="Open ${esc(x.group.name)} in Laws">${lawArt(to ? x.best : x.cur, x.group, 24)}<span>${esc(x.group.name)}</span><small>${to ? `${esc(x.cur.name)} → <b>${esc(x.best.name)}</b>` : esc(x.cur.name)}</small></button></li>`;
  const fold = (t, L, to) => `<details class="ig-fold"${to && L.length ? ' open' : ''}><summary>${t} <b>(${L.length})</b></summary>${L.length ? `<ul>${L.map((x) => row(x, to)).join('')}</ul>` : '<p class="ig-dim">none</p>'}</details>`;
  return fold(`Laws the ${esc(lead.name)} want`, want, true) + fold(`Laws in force they back`, keep, false);
}

/** parlHtml(model, me) -> parliament: 100 seats shared by clout (illustrative), each count opening its voice ledger. */
function parlHtml(model, me) {
  const seats = seatsOf(model.cards);
  if (!seats.length) return '';
  return `<div class="ig-parlw frame-card"><h4 class="sect-h">${icon('verdict')}Parliament <small class="ig-dim">100 seats shared by clout (illustrative)</small></h4>${parliamentSvg(seats)}`
    + `<div class="ig-pleg">${seats.map((g) => { const k = model.cards.findIndex((c) => c.id === g.id), ex = me != null && k >= 0 ? ` class="ex" data-explain="voice:${esc(me)}:${k}" tabindex="0"` : '';
      return `<span><i style="background:var(--ig-${esc(g.id)})"></i>${esc(g.name)} <b${ex}>${g.seats}</b></span>`; }).join('')}</div></div>`;
}

const IG_SORT = { name: (c) => c.name, voice: (c) => c.voice, mood: (c) => c.mood };
let igSort = { key: null, dir: -1 };   // the sort strip, kept for the session
const sortStrip = (sort) => `<p class="ig-sortbar"><span class="ig-dim">Sort</span>${[['voice', 'Clout'], ['mood', 'Mood'], ['name', 'Name']].map(([k, l]) => `<button type="button" class="sm" ${sortAttrs('interests', k, sort, l)}>${l}${sortMark(sort, k)}</button>`).join('')}</p>`;

let proposal = null, confirmMask = null;
export function coalitionHtml(model) {
  const {parliament:P,me:n,week,cards} = model;
  if (!P) return '';
  const current = P.cabinet[n], mask = proposal ?? current, due = P.election[n];
  const b=legitimacyBreakdown(P,n,mask), before=legitimacyBreakdown(P,n,current);
  const {score:points,parts,level}=b, draft=mask!==current;
  const group=g=>esc(cards[g]?.name ?? 'Unaffiliated');
  const names=m=>cards.flatMap((c,i)=>m & (1<<i) ? [esc(c.name)] : []).join(', ');
  const signed=x=>(x>0?'+':'')+Number(x.toFixed(2));
  const effects=x=>{
    const l=x.level;
    const law=l.threshold===0 ? 'Movement required for laws' : 'Enactment speed '+signed(l.speed*100)+'%';
    const movement=l.radicals ? ' · Movement radicals +'+Math.round(l.radicals*100)+'%' :
      l.loyalists ? ' · Movement loyalists +'+Math.round(l.loyalists*100)+'%' : '';
    const loyalty=x.gain ? (Math.abs(x.gain)*100).toFixed(2)+'% of members toward '+(x.gain>0?'loyalty':'radicalism')+' monthly' : 'No monthly loyalty change';
    return '<b>'+l.name+'</b> · '+law+' · Opposition approval '+signed(l.opposition)+movement+'<br>'+loyalty;
  };
  const changesHead=draft && b.head!==P.headGroup?.[n];
  const ruler=changesHead ? null : P.ruler, head=group(b.head);
  const identity=ruler ? ' · '+esc(ruler.ideology?.replaceAll('_',' ') ?? '')+' · '+Math.max(0,week-ruler.since)+' weeks in office' : '';
  const titles=['','Monarch','President','Prime Minister'];
  const office=(titles[P.governance?.[n]] || 'Head of state')+(ruler ? ' #'+ruler.serial : '');
  const info='<p><b>'+(changesHead ? 'Proposed ' : '')+office+'</b> · '+head+identity+'</p>'+
    (P.law[n*NLG+L.FRANCHISE] ? '<small>Electoral confidence '+pct(P.confidence?.[n] ?? 1)+' · Voting power −'+pct(-parts.confidence/100)+' · Wealth strength +'+pct(-parts.confidence/100)+'</small>' : '');
  const labels={clout:'Government clout ('+pct(b.power)+')',votes:'Votes ('+pct(b.votes)+')',
    head:'Head of state · '+group(b.head)+' (up to +'+b.bonus+')',
    taxes:'Taxes',size:'Cabinet size · '+b.entities.length+' of '+b.allowed,confidence:'Electoral confidence',
    imposition:'Imposed law fulfilled',incoherence:'Ideological incompatibility'};
  const breakdown=Object.entries(parts).map(([k,v])=>'<div class="ig-point"><span>'+labels[k]+'</span><b>'+signed(v)+'</b></div>').join('');
  const conflicts=b.conflicts.map(c=>'<p>'+esc(c.law)+' · '+signed(-c.points)+'<br><small>Stance gap × '+c.weight+' law weight × 2.5 × '+Number(c.mult.toFixed(2))+'<br>'+
    c.positions.map(([g,s])=>group(g)+' '+signed(s)).join(' · ')+'</small></p>').join('');
  const sources='<details data-gov-detail="points"><summary>Legitimacy breakdown · '+signed(b.total)+' → '+points+'</summary>'+breakdown+
    b.entities.slice(b.allowed).map(m=>'<small>−20 · '+names(m)+'</small><br>').join('')+conflicts+'</details>';
  const losses=Object.entries(parts).filter(([,x])=>x<0).sort((a,b)=>a[1]-b[1]);
  const cause=losses.length ? '<p class="ig-cost">'+losses.map(([k,x])=>labels[k]+' '+signed(x)).join(' · ')+'</p>' : '';
  const limit=b.total<0 ? 'The total is '+signed(b.total)+'. Legitimacy cannot fall below 0.' :
    b.total>100 ? 'The total is '+signed(b.total)+'. Legitimacy is capped at 100.' : '';
  const impact=(draft?'<p>Current · '+effects(before)+'</p>':'')+'<p>'+(draft?'Proposed · ':'')+effects(b)+'</p>'+
    cause+'<small>'+limit+(b.next ? ' '+(b.next.threshold-Math.min(0,Math.round(b.total))-points)+' more points to '+b.next.name : '')+'</small>';
  const time = due < 0 ? (P.law[n*NLG+L.FRANCHISE] ? 'Campaign begins at month end' : 'Autocracy · No elections')
    : (P.campaigning[n] ? 'Campaign underway' : 'Next election')+' · '+Math.max(0,due-week)+' weeks to vote';
  const free = P.freeReform[n] > week;
  const editing=proposal!=null;
  const options=editing ? alternatives(P,n,week) : [], selected=options.find(x=>x.mask===mask);
  const removed=current & ~mask;
  const warning=free ? 'One free reform · '+(P.freeReform[n]-week)+' weeks left' :
    removed && selected ? 'Removing '+names(removed)+' pushes 25% of their supporters toward radicalism (about '+pct(selected.cost)+' of the population).' :
    'Removing a group pushes 25% of its supporters toward radicalism.';
  const suggestions=options.filter(x=>x.mask!==current).slice(0,3).map(x=>
    '<button type="button" class="ig-party" aria-pressed="'+(mask===x.mask)+'" data-coalition="'+x.mask+'"><b>'+x.points+' / 100</b><span>'+names(x.mask)+'</span><small>'+pct(x.cost)+' exposed to radicalisation</small></button>').join('');
  const warn=points<25 && draft;
  const buttons=editing
    ? '<button type="button" data-exit-reform>Cancel</button><button type="button" data-coalition="'+current+'">Reset</button>'
      +'<button type="button" class="ig-confirm" data-reform="'+mask+'" '+(warn?'data-warn="1" ':'')+(!selected || !draft ? 'disabled' : '')+'>'+(warn && confirmMask===mask?'Confirm illegitimate government':'Confirm')+'</button>'
    : '<button type="button" class="ig-confirm" data-coalition="'+current+'">Reform Government</button>';
  const why='<details data-gov-detail="levels"><summary>What changes with legitimacy?</summary>'
    +'<p>Your laws decide the weight of clout, election results and the ruler’s support. High taxes, extra parties and disagreement can lower the score.</p>'
    +'<p>Below 50, each missing point pushes 0.06% of interest group members toward radicalism each month. From 75, each point above 74 moves 0.05% toward loyalty.</p>'
    +[[0,24,'Illegitimate','Laws need a supporting movement'],[25,49,'Unacceptable','Laws progress 25% slower'],
      [50,74,'Contested','No monthly loyalty change'],[75,89,'Legitimate','Movements generate 25% more loyalists'],
      [90,100,'Righteous','Laws progress 25% faster']].map(([lo,hi,name,rule])=>
      '<div class="ig-band'+(level.threshold===lo?' active':'')+'"><b>'+lo+'–'+hi+' '+name+'</b><span>'+rule+'</span></div>').join('')+'</details>';
  return '<div class="ig-coal"><div class="ig-act"><strong>'+time+'</strong>'+buttons+'</div>'+info
    +'<div class="ig-score"><span>Legitimacy</span><b>'+before.score+(draft ? ' → '+points : '')+'/100</b></div>'
    +'<small>Legitimacy measures how well your government represents the country. It affects lawmaking and public loyalty.</small>'
    +(mask ? impact+sources+why : '<p>Add a party or independent from the opposition.</p>')
    +(editing ? '<p><small>'+warning+'</small></p>'+(suggestions?'<h4 class="sect-h">Quick reform</h4><div class="ig-parties">'+suggestions+'</div>':'') : '')
    +`<div class="ig-act"><button data-open="money" data-args='{"tab":"budget"}'>Review taxes</button><button data-open="laws" data-args='{"tab":"movements"}'>Movements</button></div></div>`;
}

// Parties move as a unit. The two columns and clout bar show the proposal
// while the simulation continues to use the confirmed cabinet.
export function cabinetColumns(model,mask,sort=null) {
  if (mask==null) return splitGov(model,sort);
  const gov=[], opp=[], marg=[];
  model.cards.forEach((c,i)=>((mask & (1<<i)) ? gov : c.marginal ? marg : opp).push(c));
  const byClout=(a,b)=>b.voice-a.voice;
  gov.sort(byClout); opp.sort(byClout); marg.sort(byClout);
  const lead=gov[0] ?? null;
  return {lead,gov,opp:sort?.key ? sortRows(opp,sort,IG_SORT) : opp,marg};
}

export function interestsHtml(model, me = 0, { open = null, gov = null, sort = null } = {}) {
  const note = model.hasVoice ? '' : `<p class="note tn tn-neutral">${icon('lock')}Clout and approval are unavailable.</p>`;
  const idx = new Map(model.cards.map((c, g) => [c.id, g]));
  const P=model.parliament, n=model.me, editing=P && proposal!=null;
  const sp = cabinetColumns(model,editing ? proposal : null, sort), g = gov ?? {};
  const shown=editing ? {...model,ruling:idx.get(sp.lead?.id) ?? -1} : model;
  const draw = (list) => {
    let seen=0;
    return list.map(c=>{
      const i=idx.get(c.id), row=card(c,me,i,shown,open);
      if (!P || c.marginal) return row;
      const bloc=blocMask(P,n,i);
      if (seen & bloc) return '';
      seen|=bloc;
      const members=list.filter(x=>bloc & (1<<idx.get(x.id)));
      const inside=!!((proposal ?? P.cabinet[n]) & bloc);
      const blocked=!!(bloc & ~P.cabinet[n] & P.insurrection?.[n]);
      const title=c.party>=0 ? PARTIES[c.party]+' Party' : 'Independent';
      const result=c.party>=0 ? P.campaigning[n] ? ' · Momentum ×'+P.momentum[n*model.cards.length+i].toFixed(2) : ' · '+pct(members.reduce((s,x)=>s+P.votes[n*model.cards.length+idx.get(x.id)],0))+' votes' : '';
      const action=editing ? '<button type="button" data-coalition="'+(proposal^bloc)+'" '+(blocked?'disabled':'')+'>'+ (blocked?'Insurrection':inside?'Remove →':'← Add')+'</button>' : '';
      return '<div class="ig-bloc"><header><strong>'+esc(title+result)+'</strong>'+action+'</header>'+
        members.map(x=>x===c ? row : card(x,me,idx.get(x.id),shown,open)).join('')+'</div>';
    }).join('');
  };
  const ruler=P ? (editing && P.governance[n]===3 ? sp.lead : model.cards[P.headGroup?.[n]]) : sp.lead;
  const left = `<section class="ig-pane ig-govp"><header class="ig-ph"><h3>${esc(g.name ?? 'Your nation')}</h3><span>${icon('crown', { size: 18 })}${editing?'Proposed government':'Government'}</span></header>`
    + `<div class="ig-top">${rulerHtml(g, ruler, !!P)}${standingHtml(model, sp, me)}</div>${coalitionHtml(model)}`
    + '<div class="ig-voting">Only governing parties and independents vote on laws. Movements can still influence the outcome.</div>'
    + `<div class="ig-list">${draw(sp.gov) || '<p class="ig-dim ig-pad">Add a group from the opposition.</p>'}</div>`
    + `<div class="ig-folds">${P && model.cards[0]?.laws.some(x=>x.group.steps.some(st=>st.votes)) ? cabinetLaws(model,proposal ?? P.cabinet[n]) : govLawsHtml(sp.lead)}</div>`
    + `<button type="button" class="ig-reform" data-open="laws" data-args="{}">${icon('laws')}Enact a Law</button></section>`;
  const margHtml = sp.marg.length ? `<details class="ig-marg"${sp.marg.some((c) => open?.has?.(c.id)) ? ' open' : ''}><summary>${icon('warning')}Marginalized Interest Groups (${sp.marg.length}) <small class="ig-dim">Cannot back an enactment</small></summary>${draw(sp.marg)}</details>` : '';
  const right = `<section class="ig-pane ig-oppp"><header class="ig-ph"><h3></h3>${sortStrip(sort)}<span>${icon('warning', { size: 18 })}Opposition</span></header>`
    + `${parlHtml(model, me)}<div class="ig-voting">Opposition groups have no law vote. They can still win elections, join movements and react to laws.</div><div class="ig-list">${draw(sp.opp) || '<p class="ig-dim ig-pad">No group opposes you</p>'}</div>${margHtml}</section>`;
  return `<h2 class="ig-h2">${icon('interests', { size: 20 })}Interest Groups</h2>${note}<div class="ig-v3">${left}${right}</div>`;
}

const CSS = `.scr-interests{container-type:inline-size;--for:#86c46e;--against:#d9695a}
.ig-wants{list-style:none;margin:4px 0 6px;padding:0;font-size:12.5px;display:flex;flex-direction:column;gap:2px}.ig-wants li{background:none}
.ig-v3 .ig-stand:has(.po-meter){overflow:visible;position:relative;z-index:2}
.ig-stand .po-tip{left:auto;right:0;width:min(390px,58cqw)}
@container (max-width:600px){.ig-stand .po-tip{width:100%}}
.ig-v3{display:grid;grid-template-columns:minmax(0,1.45fr) minmax(0,1fr);gap:14px;align-items:start}
.ig-pane{border:1px solid var(--gold-lo);border-radius:3px;background:linear-gradient(180deg,#1a2630ee,#111a21f4),var(--bn-parliament,none) center/cover;box-shadow:inset 0 0 0 1px #f6e3a612,0 4px 12px #0008;padding-bottom:12px}
.ig-ph{display:flex;flex-wrap:wrap;align-items:center;gap:10px;min-height:38px;padding:4px 14px;border-bottom:1px solid var(--gold-lo);background:linear-gradient(180deg,#34485a,#1f2c37)}
.ig-ph h3{margin:0;font:600 22px var(--title);color:#f4ecd6;text-shadow:0 1px 2px #000;border-bottom:1px solid #f4ecd655}
.ig-ph>span{margin-left:auto;display:inline-flex;gap:6px;align-items:center;font:600 17px var(--title);font-variant:small-caps;letter-spacing:.04em;color:#cfc6ae}
.ig-ph .ig-sortbar{margin:0 0 0 8px;font-size:12px}
.ig-top{display:grid;grid-template-columns:minmax(0,1.45fr) minmax(0,1fr);gap:10px;padding:12px}
.ig-ruler2{display:flex;gap:12px;align-items:center;padding:10px 12px;border:1px solid var(--gold);background:linear-gradient(180deg,#22313d,#17222b)}
.ig-rpt{display:grid;place-items:center;width:112px;height:112px;flex:none;border-radius:50%;overflow:hidden;border:3px solid var(--gold);box-shadow:0 0 0 1px #000,0 3px 8px #000b;background:radial-gradient(circle at 50% 35%,#4a6176,#26323b)}
.ig-rpt>.ic-art{width:112px!important;height:112px!important;object-fit:cover}
.ig-rt{display:flex;flex-direction:column;gap:6px;min-width:0}.ig-rt h3{margin:0;font:600 20px var(--serif);color:#f4ecd6}.ig-rt p{display:flex;gap:8px;align-items:center;margin:0}
.ig-stand{padding:10px 12px;display:flex;flex-direction:column;gap:6px;background:linear-gradient(180deg,#1d2a34,#141e26)}
.ig-stand-h{display:flex;align-items:baseline}.ig-stand-h b{font:600 15px var(--title);color:#e8dfc6}.ig-stand-h .num{margin-left:auto;font:600 19px var(--serif);color:#f4ecd6}
.ig-seg-s{height:12px}.ig-seg-o{background:#2a333a!important}
.ig-rl{background:none;border:0;padding:0;text-align:left;font:inherit;cursor:pointer;display:flex;gap:8px;align-items:center;margin:2px 0 0}.ig-rl:hover span{text-decoration:underline}.ig-rl span{flex:1}.ig-rl b{color:#f4ecd6;font-variant-numeric:tabular-nums}
.ig-voting{margin:10px 12px;padding:8px 10px;border-left:3px solid var(--gold);font-size:13px;line-height:1.45;background:#0c182480}
.ig-bloc>header,.ig-score,.ig-band{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px}
.ig-bloc>header{background:linear-gradient(90deg,#31475a,#1e303d);padding:6px 10px;border-bottom:1px solid var(--gold-lo);color:#f2dfb1;font-size:13px}
.ig-bloc>header button,.ig-confirm{border-color:var(--gold);background:linear-gradient(#406559,#25433b);color:#fff3d0}
.ig-score{font:600 18px var(--title);color:#f3dfaa;margin:10px 0 6px}
.ig-score b{font-variant-numeric:tabular-nums;font-size:22px}
.ig-band{padding:5px;font-size:12px;border-top:1px solid #ffffff1a}
.ig-band.active{background:#345748;color:#fff3d0}
.ig-cost{color:#ffcc93}.ig-coal details{margin:8px 0;padding:6px;border-block:1px solid var(--gold-lo)}
.ig-coal summary{cursor:pointer;color:var(--gold)}
.ig-coal p{margin:6px 0;font-size:13px;line-height:1.4}
.ig-point{display:flex;justify-content:space-between;gap:8px;font-size:13px}
.ig-meter{height:8px;position:relative;margin:12px 5px 4px;background:linear-gradient(90deg,#b45149 25%,#ca8942 25% 50%,#c7ae65 50% 75%,#609b82 75% 90%,#9ac89a 90%)}
.ig-meter i{position:absolute;top:-4px;height:16px;width:3px;background:white;box-shadow:0 0 3px black}
.ig-scale{display:grid;grid-template-columns:25% 25% 25% 15% 10% 0;font-size:11px;margin:0 10px}
.ig-scale span{transform:translateX(-6px)}
.ig-coal{margin:8px 12px;padding:10px;border:1px solid var(--gold-lo);background:#101a24bd}
.ig-parties{display:grid;grid-template-columns:repeat(auto-fit,minmax(155px,1fr));gap:4px;margin:8px 0}
.ig-party{overflow-wrap:anywhere;display:flex;flex-direction:column;align-items:start;text-align:left;white-space:normal;height:auto;padding:6px;font-size:13px}
.ig-party[aria-pressed=true]{border-color:#dbbd76;background:#344d49}.ig-party[aria-pressed=true] span:before{content:'✓ ';color:#ffdb92}
.ig-coal small{font-size:12px;color:#c1c7c9}.ig-coal .ig-act{justify-content:space-between;margin-bottom:4px}
.ig-list{display:flex;flex-direction:column;padding:0 6px}.ig-pad{padding:10px 14px}
.ig-folds{padding:8px 12px 0}.ig-fold{border-top:1px solid #ffffff14}
.ig-fold summary{cursor:pointer;padding:7px 4px;font:500 15px var(--serif);color:#cfc6ae}.ig-fold summary b{color:#f4ecd6}
.ig-fold ul{list-style:none;margin:0 0 6px;padding:0;display:flex;flex-direction:column;gap:2px}
.ig-lwl{display:grid;grid-template-columns:28px minmax(0,1fr) auto;gap:8px;align-items:center;width:100%;text-align:left;padding:3px 8px;background:#ffffff06}
.ig-lwl small{color:var(--dim)}.ig-lwl small b{color:#f3d98c}
.ig-reform{display:flex;margin:14px auto 0;min-width:260px;justify-content:center;gap:6px;font:600 16px var(--title)}
.ig-oppp .ig-parlw{margin:12px}
.ig-seg{display:flex;height:22px;border:1px solid #000;border-radius:3px;overflow:hidden;box-shadow:0 0 0 1px var(--gold-lo)}
.ig-seg span{display:flex;min-width:2px;background:linear-gradient(180deg,color-mix(in srgb,var(--igc) 85%,#fff),color-mix(in srgb,var(--igc) 70%,#000));border-right:1px solid #0008}
.ig-flag{display:block;width:72px;height:48px;flex:none;border:2px solid var(--gold-lo);box-shadow:inset 0 0 10px #0008,0 2px 4px #000a;background-image:linear-gradient(100deg,#0000 20%,#ffffff26 32%,#0000 45%,#0000004d 65%,#0000 85%)!important}
.ig-gov p{display:flex;gap:8px;align-items:center;margin:0}
.ig-parlw{padding:0 12px 12px}.ig-parlw .sect-h{margin:0 -12px 8px}
.ig-parl{display:block;width:100%;max-width:380px;height:auto;margin:0 auto}
.ig-pleg{display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:6px;font-size:13px}.ig-pleg span{display:inline-flex;gap:5px;align-items:center}.ig-pleg i{width:11px;height:11px;border-radius:50%;box-shadow:0 0 0 1px #000a}
.scr-interests .ig-h2{display:none}
.ig-pos{color:var(--for)}.ig-neg{color:var(--against)}
.ig-cols{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
.ig-ch{display:flex;gap:8px;align-items:center;margin:0 0 4px;padding:5px 10px;font:600 17px var(--title);font-variant:small-caps;letter-spacing:.05em;color:#e8dfc6;
 background:linear-gradient(90deg,#4a5660,#374148 70%,transparent);border-bottom:1px solid var(--gold-lo)}.ig-ch small{color:var(--dim);font-size:13px}
.ig-opp .ig-ch{background:linear-gradient(90deg,#4a2c2a,#2c1f1f 70%,transparent)}
.ig-card{position:relative;margin:0 0 2px;border-bottom:1px solid #ffffff14;background:linear-gradient(90deg,color-mix(in srgb,var(--igc) 14%,transparent),transparent 45%),linear-gradient(180deg,#ffffff08,#0000);}
.ig-card:hover{background:linear-gradient(90deg,color-mix(in srgb,var(--igc) 22%,transparent),transparent 55%),#ffffff08}
.ig-card.marginal{opacity:.62}
.ig-row{display:flex;gap:12px;align-items:center;padding:8px 10px;min-height:84px}
.ig-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}
.ig-main h3{margin:0;font:600 19px var(--serif);color:#f4ecd6;text-shadow:0 1px 2px #000;letter-spacing:0}
.ig-sub{display:flex;gap:6px;align-items:center;flex-wrap:wrap}.ig-eff{display:flex;gap:4px;align-items:center;font-size:12.5px;color:#cfc6ae}
.ig-laws{display:flex;gap:2px;flex-wrap:wrap}.ig-law{position:relative;display:inline-grid}.ig-law b{position:absolute;right:-2px;bottom:-3px;font-size:9px;padding:0 2px;border-radius:3px;background:#000c}
.ig-law.ig-pos b{color:var(--for)}.ig-law.ig-neg b{color:var(--against)}.ig-law.ig-neg .lw-art{filter:saturate(.6) brightness(.85)}
.ig-voice{display:flex;flex-direction:column;align-items:flex-end;gap:3px;width:104px;flex:none}.ig-voice .num{font:600 19px var(--serif);color:#f4ecd6}
.ig-voice .pb{width:96px}.ig-voice .pb i{background:var(--igc)}.ig-vlab{display:inline-flex;gap:3px;align-items:center;font-size:11.5px;color:var(--dim)}
.ig-x{width:26px;height:26px;padding:0;border-radius:50%;justify-content:center;flex:none;font-size:13px}
.ig-pt{position:relative;display:inline-grid;place-items:center;width:68px;height:68px;flex:none;border-radius:50%;overflow:visible;
 background:radial-gradient(circle at 50% 35%,#4a6176,#363f46);border:2px solid var(--gold);box-shadow:0 0 0 1px #000,0 0 0 4px color-mix(in srgb,var(--igc) 50%,transparent),inset 0 2px 4px #0008}
.ig-pt>.ic-art{width:64px!important;height:64px!important;border-radius:50%;object-fit:cover}.ig-pt-x{color:#9fb2c2;display:grid;place-items:center}
.ig-pt>.ig-med{position:absolute;right:-6px;bottom:-4px}
.ig-more{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.3fr) minmax(0,1fr);gap:12px;padding:4px 12px 12px 76px;background:#0000002a;border-top:1px solid #ffffff10}
.ig-v3 .ig-more{grid-template-columns:1fr 1fr;padding-left:12px}.ig-v3 .ig-more>.ig-col:nth-child(2){grid-column:1/-1;order:3}.ig-v3 .ig-st{display:grid;grid-template-columns:1fr 1fr;gap:1px 10px}
.ig-col .sect-h{margin:8px 0 4px;font-size:13.5px}.ig-col p{margin:4px 0;display:flex;gap:5px;align-items:center;flex-wrap:wrap}
.ig-story{color:#cfc6ae;font-style:italic}.ig-back small,.ig-dim{color:var(--dim)}
.ig-want{text-decoration:underline;text-decoration-color:var(--gold);text-underline-offset:3px;color:#f3d98c;cursor:help}
.ig-st{display:flex;flex-direction:column;gap:1px;font-size:12.5px}
.ig-st-r{display:grid;grid-template-columns:104px minmax(0,1fr) 26px minmax(0,.9fr);gap:6px;align-items:center;padding:1px 4px;background:#ffffff06}
.ig-st-r small{color:var(--dim)}.ig-st-l{display:flex;gap:4px;align-items:center;min-width:0}.ig-st-m{display:inline-flex;justify-content:center;border-radius:3px;font-size:11px}
.ig-st-b{display:flex;gap:3px;align-items:center;color:#cfc6ae;font-size:12px}
.ig-mem{display:flex;flex-direction:column;gap:2px}.ig-mem-r{display:grid;grid-template-columns:28px 1fr auto 60px;gap:6px;align-items:center;font-size:13px}
.ig-mem-r small{color:var(--dim)}.ig-mem-r b{text-align:right;font-variant-numeric:tabular-nums}
.ig-act{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.ig-marg{margin-top:12px;border-top:1px solid var(--gold-lo)}.ig-marg summary{cursor:pointer;display:flex;gap:6px;align-items:center;padding:6px 10px;font:600 15px var(--title);font-variant:small-caps;color:#e8b86a}
@container (max-width:1000px){.ig-v3{grid-template-columns:1fr}}
@container (max-width:600px){.ig-top,.ig-v3 .ig-more{grid-template-columns:1fr}.ig-row{flex-wrap:wrap}.ig-pt{display:none}.ig-main{min-width:130px}}
@container (min-width:1001px) and (max-width:1220px){.ig-top{grid-template-columns:1fr}}
@media (max-width:1150px){.ig-cols,.ig-v3,.ig-top{grid-template-columns:1fr}}`;

let el = null, lastKey = null, ctxRef = null, onClick = null;
const open = new Set();

function draw(snap, ctx) {
  const model = interestModel(ctx.tables, snap, ctx.me, ctx.store?.static);
  const band=el.querySelector('[data-band][aria-expanded=true]')?.dataset.band;
  const expanded=Array.from(el.querySelectorAll('details[data-gov-detail][open]'),x=>x.dataset.govDetail);
  el.firstElementChild.innerHTML = interestsHtml(model, ctx.me, { open, gov: govOf(ctx), sort: igSort }) + voiceChartHtml(voiceYrs, ctx.tables?.interest_groups?.rows ?? []);
  if (band) el.querySelector('[data-band="'+band+'"]')?.setAttribute('aria-expanded','true');
  for (const x of el.querySelectorAll('details[data-gov-detail]')) x.open=expanded.includes(x.dataset.govDetail);
}

/** govOf(ctx) -> the nation's id, name, kind of government (from its name) and map colour. */
const KINDS = [['Free City', 'Free city: ruled by its council'], ['Commonwealth', 'Commonwealth'], ['Grand Duchy', 'Grand duchy'], ['Electorate', 'Electorate'],
  ['Empire', 'Empire'], ['Union', 'Federal union'], ['Republic', 'Republic'], ['Principality', 'Principality'], ['Kingdom', 'Kingdom']];
function govOf(ctx) {
  const id = ctx.meId, rows = ctx.tables?.nations?.rows ?? [];
  const r = rows.find((x) => x.id === id) ?? rows[ctx.me];
  const name = r?.name ?? id;
  const kind = KINDS.find(([w]) => String(name).startsWith(w))?.[1] ?? null;
  return { id, name, kind, colour: ctx.store?.static?.nationColour?.[ctx.me] };
}

export function mount(target, ctx) {
  el = target; lastKey = null; ctxRef = ctx; trendWeek = -99;
  ensureStyle('css-politics', POLITICS_CSS);
  ensureStyle('css-interests', CSS + SORT_CSS + '.ig-sortbar{display:flex;gap:6px;align-items:center;margin:6px 0}');
  el.innerHTML = '<section class="scr-interests"></section>';
  applyBanners(el.firstElementChild);
  if (ctx?.args?.ig) open.add(ctx.args.ig);
  proposal = confirmMask = null;
  onClick = (e) => {
    const b = e.target.closest('[data-coalition],[data-reform],[data-exit-reform]');
    if (b && ctxRef) {
      if (b.hasAttribute('data-exit-reform')) proposal=confirmMask=null;
      else if (b.hasAttribute('data-reform')) {
        const mask=Number(b.dataset.reform);
        if (b.dataset.warn && confirmMask!==mask) confirmMask=mask;
        else {
          ctxRef.send({kind:'reform_government',args:{mask,confirmed:confirmMask===mask}});
          proposal=confirmMask=null;
        }
      } else { proposal=Number(b.dataset.coalition); confirmMask=null; }
      draw(ctxRef.store.snap,ctxRef); return;
    }
    const so = e.target.closest('[data-sort-scope="interests"]');
    if (so && ctxRef) { igSort = nextSort(igSort, so.dataset.sort, so.dataset.sort !== 'name'); draw(ctxRef.store.snap, ctxRef); return; }
    const x = e.target.closest('[data-ig-x]');
    if (!x || !ctxRef) return;
    const inner = e.target.closest('button, a, input, select, [data-open], [data-explain]');
    if (inner && inner !== x && x.contains(inner)) return;   // the row's own buttons and explain targets keep their action
    const k = x.dataset.igX;
    if (open.has(k)) open.delete(k); else open.add(k);
    draw(ctxRef.store.snap, ctxRef);
  };
  el.addEventListener('click', onClick);
}

function loadTrends(ctx) {
  const wk = ctx.store?.week ?? 0, nI = ctx.tables?.interest_groups?.rows?.length ?? 0;
  if (trendBusy || !nI || wk - trendWeek < 4) return;
  trendBusy = true; trendWeek = wk;
  Promise.all(Array.from({ length: nI }, (_, g) => ctx.detail('series', null, { field: 'voice', axis: 'NI', index: ctx.me * nI + g, weeks: 52 })
    .then((r) => { trends[g] = r?.values?.[0] ?? null; }).catch(() => {})).concat(ctx.detail('series', null, { yearVoice: ctx.me }).then((r) => { voiceYrs = Array.isArray(r) ? r : null; }).catch(() => {}))
    .concat(ctx.detail('series', null, { yearLean: ctx.me }).then((r) => { leanYrs = Array.isArray(r) ? r : null; }).catch(() => {})))
    .then(() => { trendBusy = false; lastKey = null; if (el && ctxRef) draw(ctxRef.store.snap, ctxRef); });
}

export function update(snap, ctx) {
  if (!el) return;
  ctxRef = ctx;
  loadTrends(ctx);
  const model = interestModel(ctx.tables, snap, ctx.me);
  const law = snap?.arrays?.law;
  const key = JSON.stringify([model.cards.map((c) => [c.voice, c.mood]), model.ruling, model.parliament?.cabinet[ctx.me], snap?.week, snap?.arrays?.unrest ? Array.from(snap.arrays.unrest) : null, law ? Array.from(law) : null, open.size ? snap?.week : 0]);
  if (key === lastKey) return;
  lastKey = key;
  draw(snap, ctx);
}

export function unmount() {
  if (el && onClick) el.removeEventListener('click', onClick);
  if (el) el.innerHTML = '';
  el = null; ctxRef = null; onClick = null;
}
