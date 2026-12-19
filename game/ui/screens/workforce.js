// Workforce (P9 U9; specs/P9-screens.md s.8 T16, design ui_screens.md s.12). Eleven rows in professions table order.
// National columns are plain sums over your states of the P4 SP arrays (heads `pHead`, openings `pOpen`, jobless
// `pJobless`); the wage columns are one state's values (`pWage`, `pRealWage`, `pLiving`, `pLiteracy`), the capital by
// default, picked with the state buttons. P10: "On plots" beside Jobless (`pOnPlot`: at work on a family plot, not
// jobless; owner Q1) and the living-standard level 0..99 (`pWl`; worlds without it: the basket position `pLiving`). Extra lines under Cottagers (surplus sold, farm levels: owed by P4) and
// Servants (who employs them; their wage next to the Farmhands' wage). Every field read with ?. (R8).
//
// Pure builders (Node-testable): workforceModel(tables, snap, statik, me, state), workforceHtml(model).

import { esc, attrs } from '../kit/html.js';
import { icon, iconTier } from '../kit/icons.js';
import { notYet, value, goodChip } from '../kit/chips.js';
import { num, pct, money, MINUS } from '../kit/fmt.js';
import { kHeads } from './topbar.js';
import { channelChips } from '../kit/peasants.js';
import { sortRows, nextSort, sortMark, sortAttrs, SORT_CSS } from '../kit/sort.js';
import { typeName, stateName, goodName } from '../kit/pricetip.js';
import { ownStatesOf } from '../kit/own.js';

/** Sort keys of the professions table (also used for the per-state rows of an open profession). */
export const WF_SORT = Object.freeze({ name: (r) => r.name, heads: (r) => r.heads, jobless: (r) => r.jobless, onPlot: (r) => r.onPlot, open: (r) => r.open,
  wage: (r) => r.wage, real: (r) => r.real, living: (r) => r.living, fed: (r) => r.fed, literacy: (r) => r.literacy });

export const id = 'workforce';

/** Profession glyphs (professions ids), drawn in the profession colour --pf-<row index>. */
export const PF_GLYPH = Object.freeze({
  cottagers: '🏡', farmers: '🌾', servants: '🧹', hands: '⚒', operatives: '🧵', mechanics: '🔧', bookkeepers: '📒', bureaucrats: '🏛', clergymen: '⛪', officers: '🎖',
  merchants: '💼', professionals: '🎓', proprietors: '🏭', gentry: '🎩',
});
export const pfIcon = (pid, name, p) => iconTier(`pf-${pid}`) === 'art' ? icon(`pf-${pid}`, { size: 22, label: name }) : `<span class="ic ic-glyph" role="img" aria-label="${esc(name)}" style="color:var(--pf-${p})">${PF_GLYPH[pid] ?? '👷'}</span>`;

/** sp(a, nS, nP) -> the array only when it really is state x profession (length nS x nP), else undefined (R8). */
const sp = (a, nS, nP) => (a && nP > 0 && a.length === nS * nP ? a : undefined);

/**
 * shortages(rows, open, jobless, statik, own, names, nP) -> [{ p, name, open, jobless, at, near: { s, name, hops, jobless } | null }]
 * (bible s.12 "short of Mechanics: 1,200 jobs open; nearest trained workers in Ostosten"): professions whose openings in
 * your states exceed their jobless there; `at` = your state with the most openings, `near` = the closest state by land
 * legs (any owner) holding at least 1 jobless of that profession. At most 3, the largest gap first.
 */
export function shortages(rows, open, jobless, statik, own, names, nP, hireable = 0) {
  if (!open || !jobless || !own.length) return { short: [], covered: [] };
  const nS = statik?.stateNation?.length ?? 0, adj = Array.from({ length: nS }, () => []);
  for (const l of statik?.legs ?? []) if (l.from >= 0 && l.to >= 0 && l.from < nS && l.to < nS) { adj[l.from].push(l.to); adj[l.to].push(l.from); }
  const out = [];
  for (const r of rows) {
    const p = r.p, gap = (r.open ?? 0) - (r.jobless ?? 0);
    if (!(gap >= 1) || r.id === 'gentry' || r.id === 'proprietors') continue;
    let at = own[0];
    for (const s of own) if (open[s * nP + p] > open[at * nP + p]) at = s;
    let near = null;
    const seen = new Uint8Array(nS), q = [[at, 0]]; seen[at] = 1;
    while (q.length) {
      const [s, h] = q.shift();
      if (s !== at && jobless[s * nP + p] >= 1) { near = { s, name: names[s] ?? String(s), hops: h, jobless: jobless[s * nP + p] }; break; }
      for (const t of adj[s]) if (!seen[t]) { seen[t] = 1; q.push([t, h + 1]); }
    }
    out.push({ p, id: r.id, name: r.name, education: r.education ?? '', open: r.open, jobless: r.jobless, gap, at, atName: names[at] ?? String(at), near });
  }
  out.sort((a, b) => b.gap - a.gap);
  // peasants in subsistence farming can take jobs that need no schooling; one pool, the largest gap first
  let pool = Math.max(0, hireable || 0);
  const short = [], covered = [];
  for (const x of out) {
    if (x.id === 'hands' && pool > 0) {
      const take = Math.min(pool, x.gap); pool -= take;
      if (x.gap - take < 1) { covered.push(x); continue; }
      x.jobless = (x.jobless ?? 0) + take; x.gap -= take; x.peasants = take;
    }
    short.push(x);
  }
  return { short: short.slice(0, 3), covered };
}

function shortHtml(list, covered = []) {
  const warn = (list ?? []).map((x) => `<div class="wf-sh tn tn-warn" title="${esc(x.near ? `Nearest unemployed ${x.name}: ${x.near.name}, ${x.near.hops === 1 ? 'next door' : `${x.near.hops} states away`} (${kHeads(x.near.jobless)} unemployed).` : `No unemployed ${x.name} anywhere on the continent.`)}">${icon('warning', { size: 14 })}<span class="wf-sh-t"><b>Short of ${esc(x.name)}</b> ${esc(kHeads(x.open))} jobs, ${esc(kHeads(x.jobless ?? 0))} to fill them${x.peasants ? ' (peasants included)' : ''} · ${esc(x.atName)}</span><button type="button" data-open="map" data-args='${esc(JSON.stringify({ overlay: 'jobless', prof: x.id }))}' title="See unemployed ${esc(x.name)} on the map">${icon('map', { size: 13 })}Map</button></div>`).join('');
  const open = (covered ?? []).reduce((a, x) => a + (x.open ?? 0), 0);
  const neutral = covered?.length ? `<div class="wf-sh tn tn-neutral" title="${esc(covered.map((x) => `${x.name}: ${kHeads(x.open)} jobs open`).join('; '))}">${icon('info', { size: 14 })}<span class="wf-sh-t">${esc(kHeads(open))} jobs open; peasants can fill them</span></div>` : '';
  return warn || neutral ? `<div class="wf-short">${warn}${neutral}</div>` : '';
}

/** workforceModel(tables, snap, statik, me, state) -> rows of the table plus the state the wage columns show. */
export function workforceModel(tables, snap, statik, me = 0, state = null) {
  const rows = tables?.professions?.rows ?? [];
  const ids = statik?.ids?.professions ?? rows.map((r) => r.id);
  const stateNation = statik?.stateNation ?? [];
  const nS = stateNation.length, nP = ids.length;
  const own = ownStatesOf(stateNation, me);
  const cap = statik?.capital?.[me];
  const at = Number.isInteger(state) && own.includes(state) ? state : own.includes(cap) ? cap : own[0] ?? -1;
  const A = snap?.arrays ?? {};
  const head = sp(A.pHead, nS, nP), open = sp(A.pOpen, nS, nP), jobless = sp(A.pJobless, nS, nP), onPlot = sp(A.pOnPlot, nS, nP);
  const wage = sp(A.pWage, nS, nP), real = sp(A.pRealWage, nS, nP), lit = sp(A.pLiteracy, nS, nP);
  const wl = sp(A.pWl, nS, nP), living = wl ?? sp(A.pLiving, nS, nP), fed = sp(A.pFed, nS, nP);
  const sum = (a, p) => { if (!a) return undefined; let t = 0; for (const s of own) t += a[s * nP + p]; return t; };
  const one = (a, p) => (a && at >= 0 ? a[at * nP + p] : undefined);
  const list = ids.map((pid, p) => {
    const r = rows.find((q) => q.id === pid) ?? {};
    const at1 = (a, s) => (a ? a[s * nP + p] : undefined);
    const byState = own.map((s) => ({ s, heads: at1(head, s), open: at1(open, s), jobless: at1(jobless, s), onPlot: at1(onPlot, s),
      wage: at1(wage, s), real: at1(real, s), living: at1(living, s), fed: at1(fed, s), literacy: at1(lit, s) }));
    return { id: pid, p, name: r.name ?? pid, education: r.education ?? '', heads: sum(head, p), open: sum(open, p), jobless: sum(jobless, p),
      onPlot: sum(onPlot, p), wage: one(wage, p), real: one(real, p), living: one(living, p), fed: one(fed, p), literacy: one(lit, p), byState };
  });
  const hireable = onPlot ? own.reduce((t, s) => { for (let p = 0; p < nP; p++) t += onPlot[s * nP + p] || 0; return t; }, 0) : 0;
  const stateIds = statik?.ids?.states ?? [];
  const stateNames = stateIds.map((sid) => stateName(tables, sid));
  return { rows: list, own, at, stateIds, stateNames, hasPeople: !!head, levels: !!wl, plots: !!onPlot, nid: statik?.ids?.nations?.[me] ?? null,
    ...(() => { const r = shortages(list, open, jobless, statik, own, stateNames, nP, hireable); return { short: r.short, covered: r.covered }; })() };
}

const heads = (v, explain = null) => (Number.isFinite(v) ? `<span class="num"${explain ? ` data-explain="${esc(explain)}"` : ''}>${icon('people', { label: 'people' })}${esc(kHeads(v))}</span>` : notYet());

const su = (v, explain = null) => (Number.isFinite(v) ? `<span class="num"${explain ? ` data-explain="${esc(explain)}"` : ''}>${icon('worker', { label: 'workers (a staff unit is 1,000)' })}${esc(kHeads(v))}</span>` : notYet());

/** pickedNone(row, model) -> true when the state picked has none of this profession (its cells would describe nobody). Night 3. */
export function pickedNone(r, model) {
  const x = (r?.byState ?? []).find((b) => b.s === model?.at);
  return !!x && Number.isFinite(x.heads) && x.heads < 0.05;
}

/**
 * openRatioHtml(open, jobless) -> bible s.12 "openings vs jobseekers" under the Openings cell (both in staff units):
 * "2.4 per jobless" (warn: more openings than people looking, a shortage), "0.1 per jobless" (neutral), "no jobless"
 * when openings wait with nobody looking, '' when there are no openings. Pure (night 3).
 */
export function openRatioHtml(open, jobless) {
  if (!(Number.isFinite(open) && open > 0.05)) return '';
  if (!(Number.isFinite(jobless) && jobless > 0.05)) return `<small class="wf-or tn tn-warn" title="vacancies wait and nobody of this profession is looking">no unemployed</small>`;
  const r = open / jobless;
  return `<small class="wf-or tn tn-${r > 1 ? 'warn' : 'neutral'}" title="vacancies for each unemployed worker of this profession">${num(r, r < 10 ? 1 : 0)} per unemployed</small>`;
}

/** fedHtml(v) -> bible s.12 'share of needs met' (staple needs met: own plot food + bought ÷ ration), warn under 95%, neg under 80%. Pure (night 3). */
export function fedHtml(v) {
  if (!Number.isFinite(v)) return notYet();
  const tone = v < 0.8 ? 'neg' : v < 0.95 ? 'warn' : 'pos';
  // bible s.0.1 colour is never alone: "61%" in red and "93%" in amber had no word (the State header says "hungry" / "short")
  const word = v < 0.8 ? ' hungry' : v < 0.95 ? ' short' : '';
  return `<span class="num tn-${tone}" title="share of its staple food needs met this week (subsistence food and food bought, against the ration)">${esc(pct(v))}${word ? `<small>${word}</small>` : ''}</span>`;
}

const plotSu = (v, explain = null) => (Number.isFinite(v) ? `<span class="num"${explain ? ` data-explain="${esc(explain)}"` : ''}>${icon('plot', { label: 'on subsistence farming' })}${esc(kHeads(v))}</span>` : notYet());

// Destination names use the same profession IDs as the simulation.
export const qualificationNote = {
  hands: 'No qualification required.',
  farmers: 'Wealth up to 30 counts. Peasants and Laborers qualify 2× faster.',
  operatives: 'Literacy above 10%. Laborers qualify 2× faster.',
  bookkeepers: 'Literacy increases qualifications. Laborers qualify 2× faster.',
  mechanics: 'Literacy above 20%. Wealth helps. Machinists qualify 5× faster and Clerks 4×.',
  professionals: 'Literacy above 20%. Wealth helps. Clerks and Aristocrats qualify 5× faster.',
  bureaucrats: 'Literacy above 20%. Clerks and Clergymen qualify 5× faster.',
  clergymen: 'Literacy above 20%. Academics and Aristocrats qualify 5× faster. Total Separation halves growth.',
  officers: 'Literacy above 20%. Aristocrats qualify 5× faster.',
  merchants: 'Wealth above 5. Clerks qualify 5× faster and Farmers 4×.',
  proprietors: 'Wealth above 10 and a Financial District vacancy. Literacy helps. Shopkeepers and Engineers qualify 5× faster.',
  gentry: 'Wealth of at least 15 and a Manor House vacancy. Farmers and Clergymen qualify 5× faster, Officers 3× and Bureaucrats 2×.',
};

/** profNote(r, model) -> the hover on a profession's name: its schooling, plus the Cottagers and Servants notes. */
function profNote(r, model) {
  const parts = [];
  if (qualificationNote[r.id]) parts.push(qualificationNote[r.id]);
  else if (r.education) parts.push(`Needs: ${r.education}`);
  if (r.id === 'cottagers') parts.push("Peasants work one plot of subsistence farming per state (its size is their workers). They sell none of it: the family eats what it grows and the surplus spoils. Farm buildings they invest in show on each state's Buildings list.");
  if (r.id === 'servants') {
    const fh = model.rows.find((q) => q.id === 'hands');
    parts.push(`Servants work for Aristocrats, Capitalists and well-off pops.${Number.isFinite(r.wage) ? ` Wage ${money(r.wage)} a week` : ''}${Number.isFinite(fh?.wage) ? ` against Laborers ${money(fh.wage)}` : ''}.`);
  }
  return parts.join('. ').replace(/\.\./g, '.');
}

/**
 * switchNote(need, tables) -> ' (Grain 1.7× normal: 30% on Potatoes)' when a good of the need is 1.3× normal or dearer
 * and another good carries part of the need (bible s.12 "switches with reason"), else ''.
 */
export function switchNote(x, tables) {
  const dear = (x.prices ?? []).filter((p) => p.ratio >= 1.3).sort((a, b) => b.ratio - a.ratio)[0];
  if (!dear) return '';
  const other = (x.prices ?? []).filter((p) => p.good !== dear.good && p.share > 0.05).sort((a, b) => b.share - a.share)[0];
  if (!(dear.share > 0) && !other) return '';   // a good nobody buys here (not made yet): its price says nothing
  const nm = (id) => goodName(tables, id);
  return ` <small class="tn tn-warn">${icon('up-arrow', { size: 11 })}${esc(nm(dear.good))} ${esc(num(dear.ratio, 1))}× normal${other ? `: ${esc(pct(other.share))} on ${esc(nm(other.good))}` : ''}</small>`;
}

const bar = (v, top, colour) => (Number.isFinite(v) && top > 0 ? `<span class="wf-bar" style="--c:${colour}"><i style="width:${Math.max(0, Math.min(100, v / top * 100)).toFixed(1)}%"></i></span>` : '');

/** subRows(r, model) -> the per-state lines of one unfolded profession: state, people, unemployed, wage. */
function subRows(r, model, sort = null) {
  if (!r.byState?.length) return '';
  const list = sort?.key && sort.key !== 'name' ? sortRows(r.byState, sort, WF_SORT) : r.byState;
  const lines = list.map((x) => {
    const sid = model.stateIds[x.s] ?? '';
    const none = !(x.heads >= 0.05);
    const wage = none ? '<span class="lw-dim">none here</span>' : ownerProf(r) && !(x.wage > 0) ? `<span class="lw-dim">${/land/.test(r.education) ? 'rent' : 'dividends'}</span>` : value(x.wage, 'money', { explain: `wage:${sid}:${r.p}` });
    return `<div class="wf-gr wf-sr"><button type="button" class="wf-st" ${attrs({ 'data-open': 'state', 'data-args': JSON.stringify({ state: sid, tab: 'population' }) })}>${icon('state', { size: 13 })}${esc(model.stateNames?.[x.s] ?? sid)}</button>`
      + `<span class="n">${heads(x.heads)}</span><span class="n">${su(x.jobless, `jobless:${sid}`)}</span><span class="n">${wage}</span></div>`;
  }).join('');
  return `<div class="wf-bs"><div class="wf-gr wf-sr wf-bsh"><span>By state</span><span class="n">People</span><span class="n">Jobless</span><span class="n">Wage</span></div>${lines}</div>`;
}

/**
 * linksRow(r, info, tables, cols, model) -> priority 5 (population, jobs and consumption), shown inside an unfolded profession: where the
 * jobs and the jobless are, one compact chip row of map views, where it works (building types by staff employed / needed at full capacity,
 * each opening that type's planner) and what it buys (its households' top goods by spending last week, each opening the market).
 * info = the 'hhbuy' prof detail.
 */
export function linksRow(r, info, tables, cols, model = null) {
  const tn = (id) => typeName(tables, id);
  const gn = (id) => goodName(tables, id);
  const work = (info?.employers ?? []).slice(0, 6).map((e) => `<button type="button" class="lk" ${attrs({ 'data-open': 'planner', 'data-args': JSON.stringify({ type: e.type }) })} title="${esc(`${num(e.sites)} sites; ${kHeads(e.employed)} of ${kHeads(e.full)} workers at full capacity`)}">${esc(tn(e.type))} <b>${esc(kHeads(e.employed))}</b>${e.full > e.employed * 1.1 ? `<small> / ${esc(kHeads(e.full))}</small>` : ''}</button>`).join(' · ');
  const buy = (info?.rows ?? []).slice(0, 6).map((g) => `<button type="button" class="lk" ${attrs({ 'data-open': 'market', 'data-args': JSON.stringify({ good: g.good }) })}>${goodChip(g.good, gn(g.good))} <small>${esc(pct(g.share))}</small></button>`).join(' ');
  const bs = (r.byState ?? []).filter((x) => Number.isFinite(x.open) || Number.isFinite(x.jobless));
  const nm = (x) => model?.stateNames?.[x.s] ?? model?.stateIds?.[x.s] ?? String(x.s);
  const sl = (x) => `<button type="button" class="lk" ${attrs({ 'data-open': 'state', 'data-args': JSON.stringify({ state: model?.stateIds?.[x.s], tab: 'population' }) })}>${esc(nm(x))}</button>`;
  const opens = bs.filter((x) => x.open > 0.5).sort((a, b) => b.open - a.open).slice(0, 3);
  const idle = bs.filter((x) => x.jobless > 0.5).sort((a, b) => b.jobless - a.jobless).slice(0, 3);
  const mismatch = opens.length && idle.length && opens[0].s !== idle[0].s ? ` <span class="tn tn-info" title="Vacancies and unemployed are in different states: people move with migration (Population), or build where they live.">${icon('info', { size: 12 })}apart</span>` : '';
  const gap = opens.length || idle.length ? `<div>${icon('hire', { size: 14 })}<b>Jobs open</b> ${opens.length ? opens.map((x) => `${sl(x)} ${esc(kHeads(x.open))}`).join(', ') : 'none'} <b>· Unemployed</b> ${idle.length ? idle.map((x) => `${sl(x)} ${esc(kHeads(x.jobless))}`).join(', ') : 'none'}${mismatch}</div>` : '';
  const mapBtn = (ov, label, ic) => `<button type="button" class="wf-chip" ${attrs({ 'data-open': 'map', 'data-args': JSON.stringify({ overlay: ov, prof: r.id }) })}>${icon(ic, { size: 12 })}${esc(label)}</button>`;
  const maps = `<div class="wf-chips">${icon('map', { size: 14 })}<b>On the map</b>${mapBtn('wages', 'Wages', 'coin')}${mapBtn('jobless', 'Unemployment', 'worker')}${mapBtn('living', 'Standard of living', 'basket')}</div>`;
  if (!info) return `<div class="wf-links">${gap}${maps}<div>${icon('timer', { size: 13 })}loading where they work and what they buy…</div></div>`;
  return `<div class="wf-links">${gap}${maps}<div>${icon('building', { size: 14 })}<b>Works in</b> ${work || '<span class="lw-dim">no buildings employ them</span>'}</div>`
    + (info.needs?.length ? `<div>${icon('basket', { size: 14 })}<b${model?.stateIds?.[model.at] ? ` class="ex" tabindex="0" data-explain="mix:${esc(model.stateIds[model.at])}" title="which goods fill each need here, and why they switch"` : ''}>Needs met</b> ${info.needs.map((x) => `<span class="wf-need${x.fill < 0.9 ? ' short' : ''}" title="${esc(x.goods.map((g) => `${tables?.goods?.rows?.find((r2) => r2.id === g.good)?.name ?? g.good} ${pct(g.share)}`).join(', ') || 'nothing got')}">${esc(x.name)} <b>${esc(pct(x.fill))}</b>${x.goods[0] ? ` <small>${esc(tables?.goods?.rows?.find((r2) => r2.id === x.goods[0].good)?.name ?? x.goods[0].good)} ${esc(pct(x.goods[0].share))}</small>` : ''}${switchNote(x, tables)}</span>`).join(' · ')}</div>` : '')
    + `<div title="share of their spending last week, ${esc(money(info.value ?? 0))} in all">${icon('basket', { size: 14 })}<b>Buys</b> ${buy || '<span class="lw-dim">nothing bought last week</span>'}</div></div>`;
}

/** workforceHtml(model, open) -> the screen (open = Set of profession ids whose per-state rows show). */
/**
 * landHtml(now, years) -> bible s.12 "Leaving the land": the share of the nation's workforce on the land (staff of farms,
 * plantations, timber camps and fisheries, plus family plots, of the labour force; worker snapshot farmShare) on a 0-100% bar with the target band (leaders below 30%, laggards above
 * 60%), and its year-end values so far (worker history yearFarm). Empty when the share is not known.
 */
export function landHtml(now, years = []) {
  if (!(typeof now === 'number' && Number.isFinite(now))) return '';
  const word = now < 0.3 ? ['pos', 'leader: under 30%'] : now > 0.6 ? ['neg', 'laggard: over 60%'] : ['warn', 'between 30% and 60%'];
  const pts = (years ?? []).filter((y) => Number.isFinite(y.v));
  const first = pts[0];
  const trend = first && pts.length > 1 ? ` · ${first.year}: ${pct(first.v)}, ${pts[pts.length - 1].year}: ${pct(pts[pts.length - 1].v)}` : '';
  const spark = pts.length > 1 ? (() => {
    const W = 120, H = 26, x = (i) => (i / (pts.length - 1)) * W, y = (v) => H - v * H;
    return `<svg class="wf-land-sp" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-label="farm share by year"><rect x="0" y="${y(0.6)}" width="${W}" height="${y(0.3) - y(0.6)}" fill="#ffffff10"/><polyline fill="none" stroke="var(--gold-hi)" stroke-width="1.5" points="${pts.map((p, i) => `${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ')}"/></svg>`;
  })() : '';
  return `<div class="wf-land"><div class="wf-land-bar"><i style="left:30%"></i><i style="left:60%"></i><b style="width:${(now * 100).toFixed(1)}%"></b></div>`
    + `<span><b class="tn-${word[0]}">${esc(pct(now))}</b> of your workforce works the land (farms, plantations, timber, fish and subsistence farming): ${esc(word[1])}${esc(trend)}</span>${spark}</div>`;
}

/** ownerProf(row) -> true for professions that own rather than earn (Proprietors, Gentry: education "by ownership"). */
export const ownerProf = (r) => /^by ownership/.test(r?.education ?? '');

/** wfold(id, ic, title, body, shut, sub) -> a foldable section (chevron + title); `shut` is the Set of folded ids, kept across refreshes. */
export function wfold(id, ic, title, body, shut = new Set(), sub = '') {
  const s = shut.has(id);
  return `<section class="wf-sec${s ? ' shut' : ''}"><button type="button" class="wf-sech" data-wf-fold="${esc(id)}" aria-expanded="${!s}"><b class="wf-ch">${s ? '›' : '⌄'}</b>${icon(ic, { size: 15 })}<span>${esc(title)}</span>${sub ? `<small>${sub}</small>` : ''}</button>${s ? '' : `<div class="wf-secb">${body}</div>`}</section>`;
}

export const WF_TABS = Object.freeze([['professions', 'Professions', 'worker'], ['pool', 'Peasant pool', 'plot']]);
/** startTab(args) -> 'pool' for { tab: 'pool' | 'peasants' }, else 'professions'. */
export const startTab = (args) => (args?.tab === 'pool' || args?.tab === 'peasants' ? 'pool' : 'professions');

const tile = (ic, big, label, tip, cls = '') => `<div class="st wf-t${cls ? ` ${cls}` : ''}" title="${esc(tip)}"><b>${icon(ic, { size: 16 })}${big}</b><span>${esc(label)}</span></div>`;

/** headHtml(model, peas) -> the head plate: jobless large, then vacancies, peasants left on the land and the average wage. */
export function headHtml(model, peas = null) {
  const rows = model.rows ?? [];
  const sum = (k) => { let t = 0, any = false; for (const r of rows) if (Number.isFinite(r[k])) { any = true; t += r[k]; } return any ? t : null; };
  const jobless = sum('jobless'), open = sum('open');
  const plots = Number.isFinite(peas?.nation?.peasants) ? peas.nation.peasants : rows.find((r) => r.id === 'cottagers')?.onPlot ?? sum('onPlot');
  let wn = 0, wd = 0;
  for (const r of rows) { if (ownerProf(r)) continue; for (const x of r.byState ?? []) if (x.wage > 0 && x.heads > 0) { wn += x.wage * x.heads; wd += x.heads; } }
  const kh = (v) => (Number.isFinite(v) ? esc(kHeads(v)) : '—');
  return `<div class="wf-head"><div class="wf-big" title="People without work in your states (those on a family plot count as working)">${icon('worker', { size: 30 })}<b>${kh(jobless)}</b><span>jobless</span></div><div class="wf-tiles">`
    + tile('building', kh(open), 'vacancies', 'Jobs open in your buildings that nobody has taken')
    + tile('plot', kh(plots), 'peasants on the land', 'Peasants still living off a family plot (staff units: 1 = 1,000 workers)')
    + tile('coin', wd > 0 ? esc(money(wn / wd)) : '—', 'average wage', 'Wage a week, averaged over every wage-earning worker in your states')
    + `</div></div>`;
}

/** tabsHtml(tab) -> the tab bar. */
export function tabsHtml(tab) {
  return `<nav class="wf-tabs" role="tablist">${WF_TABS.map(([k, n, ic]) => `<button type="button" role="tab" class="wf-tab${k === tab ? ' on' : ''}" data-wf-tab="${k}" aria-selected="${k === tab}">${icon(ic, { size: 14 })}${n}</button>`).join('')}</nav>`;
}

/** profRowHtml(r, model, isOpen, info, tables, sort) -> one profession: four figures; unfolded, the rest, its map chips and its states. */
function profRowHtml(r, model, isOpen, info, tables, sort) {
  const sid = model.stateIds[model.at] ?? '';
  const none = pickedNone(r, model);
  const owner = ownerProf(r) && !(r.wage > 0);
  const head = `<div class="wf-gr wf-rh"><span class="wf-nm"><b class="wf-ch">${isOpen ? '⌄' : '›'}</b><span class="medal wf-md">${pfIcon(r.id, r.name, r.p)}</span><span class="wf-pname" title="${esc(profNote(r, model))}">${esc(r.name)}</span></span>`
    + `<span class="n">${heads(r.heads)}${headChgHtml(r.p)}</span><span class="n">${su(r.jobless, `jobless:${sid}`)}</span>`
    + (none ? `<span class="n wf-span2 lw-dim" title="Unfold the row for each state">${icon('info', { size: 12 })}none in ${esc(model.stateNames?.[model.at] ?? 'the state picked')}</span>`
      : `<span class="n">${owner ? `<span class="lw-dim" title="No wage: ${esc(r.name)} live on ${/land/.test(r.education) ? 'rent from their land' : 'dividends from what they own'}">${icon('info', { size: 12 })}${/land/.test(r.education) ? 'rent' : 'dividends'}</span>` : `${value(r.wage, 'money', { explain: `wage:${sid}:${r.p}` })}${wageChgHtml(r.p)}`}</span>`
      + `<span class="n">${model.levels ? value(r.living, 'qty', { icon: null, explain: `needs:${sid}:${r.p}` }) : value(r.living, 'ratio', { icon: null, explain: `needs:${sid}:${r.p}` })}</span>`) + `</div>`;
  if (!isOpen) return `<div class="wf-r" data-prof="${esc(r.id)}" style="--gc:var(--pf-${r.p})">${head}</div>`;
  const kv = (ic, label, v) => `<div class="wf-kc"><span>${icon(ic, { size: 13 })}${esc(label)}</span><b>${v}</b></div>`;
  const body = `<div class="wf-more"><div class="wf-kv">`
    + kv('building', 'Vacancies', `${su(r.open)}${openRatioHtml(r.open, r.jobless)}`) + kv('plot', 'In subsistence farming', plotSu(r.onPlot, model.nid ? `plots:${model.nid}` : null))
    + (none ? '' : kv('coin', 'Real wage', owner ? '<span class="lw-dim">—</span>' : value(r.real, 'money', { explain: `realwage:${sid}:${r.p}` })) + kv('grain', 'Fed', fedHtml(r.fed)) + kv('book', 'Literacy', value(r.literacy, 'pct', { icon: null, explain: `literacy:${sid}:${r.p}` })))
    + `</div>${qualificationNote[r.id] ? `<p class="lw-dim">${esc(qualificationNote[r.id])}</p>` : ''}${linksRow(r, info, tables, 0, model)}${subRows(r, model, sort)}</div>`;
  return `<div class="wf-r open" data-prof="${esc(r.id)}" style="--gc:var(--pf-${r.p})">${head}${body}</div>`;
}

/** professionsHtml(model, open, sort, info, tables, land, shut) -> the Professions tab. */
function professionsHtml(model, open, sort, info, tables, land, shut) {
  const picker = model.own.length ? `<div class="wf-pick" title="The wage, standard of living and fed columns show one state; pick it here"><span>${icon('state', { size: 13 })}Wages in</span>${model.own.map((s) => `<button type="button" ${attrs({ class: s === model.at ? 'on' : null, 'data-s': s })}>${esc(model.stateNames?.[s] ?? model.stateIds[s] ?? s)}</button>`).join('')}</div>` : '';
  const h = (k, ic, label, title, n = true) => `<span${n ? ' class="n"' : ''} ${sortAttrs('workforce', k, sort, title)}>${icon(ic, { size: 12 })}${esc(label)}${sortMark(sort, k)}</span>`;
  const th = `<div class="wf-gr wf-th">${h('name', 'worker', 'Profession', 'Profession', false)}${h('heads', 'people', 'People', 'People')}${h('jobless', 'worker', 'Jobless', 'Unemployed')}${h('wage', 'coin', 'Wage', 'Wage a week')}${h('living', model.levels ? 'level' : 'basket', 'Living', 'Standard of living')}</div>`;
  const note = model.hasPeople ? '' : `<p class="lw-dim">${icon('lock')}Professions: not yet (the labour system is not running).</p>`;
  const rows = sortRows(model.rows, sort, WF_SORT).map((r) => profRowHtml(r, model, open.has(r.id), info.get(r.id), tables, sort)).join('');
  const short = shortHtml(model.short, model.covered);
  return (short ? wfold('short', 'warning', 'Short of workers', short, shut) : '')
    + wfold('profs', 'worker', 'Professions', `${note}${picker}${th}${rows}`, shut, `${model.rows.length}`)
    + (Number.isFinite(land?.now) ? wfold('land', 'grain', 'Leaving the land', landHtml(land.now, land.years), shut) : '')
    + wfold('maps', 'map', 'On the map', `<div class="wf-chips">`
      + `<button type="button" class="wf-chip" data-open="map" data-args='${esc(JSON.stringify({ overlay: 'jobless', prof: '' }))}'>${icon('worker', { size: 12 })}Unemployment</button>`
      + `<button type="button" class="wf-chip" data-open="map" data-args='${esc(JSON.stringify({ overlay: 'living', prof: '' }))}'>${icon('basket', { size: 12 })}Standard of living</button>`
      + `<button type="button" class="wf-chip" data-open="map" data-args='${esc(JSON.stringify({ overlay: 'wages', prof: 'hands' }))}'>${icon('coin', { size: 12 })}Wages</button></div>`, shut)
    + `<div class="wf-foot"><button type="button" data-open="laws" title="Education System, Welfare, Labor Rights, Trade Unions">${icon('laws', { size: 14 })}Laws that move these numbers</button></div>`;
}

/** POOL_SORT: sort keys of the peasant pool rows. */
export const POOL_SORT = Object.freeze({ name: (r) => r.name, peasants: (r) => r.peasants, crowd: (r) => (r.P0 > 0 ? r.peasants / r.P0 : null), gap: (r) => r.wage - r.threshold });

function poolRowHtml(r, label, isOpen, tot = false) {
  const gap = r.wage - r.threshold, can = gap >= 0, frac = r.P0 > 0 ? r.peasants / r.P0 : null;
  const top = Math.max(r.wage, r.threshold, 1e-9) * 1.15;
  const crowd = frac == null ? '—' : `${esc(num(frac, 2))}${frac > 1 ? ` <b class="tn tn-warn" title="Overcrowded: each peasant earns less than the full product of the plot">▲</b>` : ''}`;
  const head = `<div class="wf-gr wf-prh"><span class="wf-nm"><b class="wf-ch">${isOpen ? '⌄' : '›'}</b>${icon(tot ? 'flag' : 'state', { size: 14 })}<b>${esc(label)}</b></span>`
    + `<span class="n num" title="Peasant workers on the plots, counting wage workers parked there (staff units; 1 = 1,000 workers). Plot land is ${esc(num(r.P0, 1))}.">${esc(num(r.peasants, 1))}</span>`
    + `<span class="n num" title="Crowding: peasants over plot land. Above 1 the plot is overcrowded and each peasant earns less; below 1 each earns the full product.">${crowd}</span>`
    + `<span class="n num ${can ? 'tn tn-pos' : 'tn tn-neutral'}" title="${can ? 'Laborer wages beat the threshold: peasants are free to leave for wage jobs' : 'Laborer wages are below the threshold: peasants stay on the land'}">${icon(can ? 'check' : 'lock', { size: 12 })}<b class="sg">${can ? '▲' : '▼'}</b>${esc(can ? '+' : MINUS)}${esc(money(Math.abs(gap)))}</span></div>`;
  if (!isOpen) return `<div class="wf-r${tot ? ' tot' : ''}" data-pool="${esc(label)}">${head}</div>`;
  const bar = `<span class="wf-track" title="White tick: the leave threshold (${esc(money(r.threshold))}). Gold bar: the going laborer wage (${esc(money(r.wage))}). Peasants leave once the wage reaches the tick."><b style="width:${Math.min(100, (r.wage / top) * 100).toFixed(1)}%"></b><i style="left:${Math.min(100, (r.threshold / top) * 100).toFixed(1)}%"></i></span>`;
  return `<div class="wf-r open${tot ? ' tot' : ''}" data-pool="${esc(label)}">${head}<div class="wf-more"><div class="wf-kv">`
    + `<div class="wf-kc" title="Peasant income a week: plot product at the 13-week staple price after dues, plus cottage cash."><span>${icon('coin', { size: 13 })}Peasant income</span><b>${esc(money(r.income))}</b></div>`
    + `<div class="wf-kc" title="A peasant takes a wage job only if it pays at least 1.1 times peasant income."><span>${icon('worker', { size: 13 })}Leave at</span><b>${esc(money(r.threshold))} <small>vs</small> ${esc(money(r.wage))}</b></div></div>${bar}</div></div>`;
}

/** poolHtml(d, open, sort, shut) -> the Peasant pool tab from the 'depeasant' detail: the nation, then one row per state. */
export function poolHtml(d, open = new Set(), sort = null, shut = new Set()) {
  if (!d?.states?.length) return `<p class="lw-dim">${icon('timer')}Reading the land…</p>`;
  const h = (k, ic, label, title, n = true) => `<span${n ? ' class="n"' : ''} ${sortAttrs('workforce-pool', k, sort, title)}>${icon(ic, { size: 12 })}${esc(label)}${sortMark(sort, k)}</span>`;
  const th = `<div class="wf-gr wf-pth">${h('name', 'state', 'State', 'State', false)}${h('peasants', 'plot', 'Peasants', 'Peasants left on the land')}${h('crowd', 'people', 'Crowding', 'Peasants over plot land')}${h('gap', 'worker', 'Gap', 'Laborer wage minus the leave threshold')}</div>`;
  const rows = sortRows(d.states, sort, POOL_SORT).map((s) => poolRowHtml(s, s.name, open.has(s.name))).join('');
  const chans = d.nation?.channel ? d.states.flatMap((s) => s.channels ?? []).reduce((a, c) => (a.some((x) => x.id === c.id) ? a : [...a, c]), []).sort((a, b) => b.value - a.value) : [];
  const quota = d.states.some((s) => s.quota) ? `<div class="tn tn-info" title="Serfdom's quota is holding some peasants back: only part of the pool may leave each week.">${icon('lock', { size: 13 })}quota holds some back</div>` : '';
  return wfold('pool', 'plot', 'Peasant pool', `${th}${poolRowHtml(d.nation, 'Nation', open.has('Nation'), true)}${rows}`, shut, 'who is left on the land')
    + wfold('turn', 'trend', 'Turning point', `<div class="wf-chips" title="The leave threshold rises toward the wage by crowding easing as people leave, a higher food price, or the pool running out">${channelChips(chans)}</div>${quota}`, shut);
}

/** workforceHtml(model, open, sort, info, tables, land, peas, ui) -> the screen: head plate, tabs and the chosen tab (open = Set of profession ids). */
export function workforceHtml(model, open = new Set(), sort = null, info = new Map(), tables = null, land = null, peas = null, ui = {}) {
  const { tab = 'professions', shut = new Set(), poolOpen = new Set(), poolSort = null } = ui;
  return headHtml(model, peas) + tabsHtml(tab)
    + (tab === 'pool' ? poolHtml(peas, poolOpen, poolSort, shut) : professionsHtml(model, open, sort, info, tables, land, shut));
}

const WF_CSS = `
.scr-workforce { min-width: 0; max-width: 100%; overflow-x: hidden; }
.scr-workforce .wf-head { display: grid; gap: 6px; margin: 0 0 8px; }
.scr-workforce .wf-big { display: flex; align-items: center; gap: 8px; padding: 6px 10px; background: var(--row); border: 1px solid #6f603866; border-left: 3px solid var(--gold); }
.scr-workforce .wf-big b { font: 700 26px var(--serif); color: var(--gold-hi); } .scr-workforce .wf-big span { color: var(--dim); font-size: 13px; } .scr-workforce .wf-big .ic { color: var(--gold); }
.scr-workforce .wf-tiles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
.scr-workforce .wf-t { min-height: 52px; align-content: center; } .scr-workforce .wf-t .ic { color: var(--gold); } .scr-workforce .wf-t span { white-space: normal; line-height: 1.15; }
.wf-tabs { display: flex; gap: 2px; margin: 0 0 8px; border-bottom: 1px solid #ffffff22; } .wf-tab { padding: 3px 9px; font-size: 13px; background: none; border: none; box-shadow: none; } .wf-tab.on { color: var(--gold-hi); box-shadow: inset 0 -2px 0 var(--gold); }
.wf-sec { margin: 0 0 6px; } .wf-sech { display: flex; align-items: center; gap: 6px; width: 100%; padding: 4px 6px; background: #ffffff0a; border: none; border-bottom: 1px solid #ffffff22; box-shadow: none; color: #e8dcc0; font: 600 13.5px var(--serif); text-align: left; }
.wf-sech:hover { color: var(--gold-hi); } .wf-sech small { margin-left: auto; font: italic 11.5px var(--serif); color: var(--dim); } .wf-ch { color: var(--gold); width: 12px; font-size: 15px; }
.wf-secb { padding: 6px 2px 2px; min-width: 0; }
.wf-gr { display: grid; grid-template-columns: minmax(0, 2fr) repeat(4, minmax(0, 1fr)); gap: 4px; align-items: center; } .wf-pth, .wf-prh { grid-template-columns: minmax(0, 1.5fr) repeat(3, minmax(0, 1fr)); } .wf-sr { grid-template-columns: minmax(0, 1.6fr) repeat(3, minmax(0, 1fr)); font-size: 12.5px; }
.wf-gr .n { text-align: right; white-space: nowrap; } .wf-gr .num { white-space: nowrap; } .wf-span2 { grid-column: span 2; white-space: normal !important; font-size: 12px; }
.wf-th, .wf-pth { padding: 2px 6px; font-size: 11.5px; color: var(--dim); border-bottom: 1px solid #ffffff22; } .wf-th > span, .wf-pth > span { display: inline-flex; gap: 2px; align-items: center; justify-content: flex-end; padding: 2px; } .wf-th > span:first-child, .wf-pth > span:first-child { justify-content: flex-start; }
.wf-r { background: var(--row); margin: 2px 0; border-left: 3px solid var(--gc, transparent); cursor: pointer; } .wf-r:hover { background: var(--row-hi); } .wf-r.open { background: var(--row-hi); } .wf-r.tot { border-left-color: var(--gold); }
.wf-rh, .wf-prh { padding: 4px 6px; } .wf-nm { display: flex; align-items: center; gap: 4px; min-width: 0; } .wf-pname { min-width: 0; white-space: normal; overflow-wrap: anywhere; font-weight: 600; }
.wf-md { width: 24px; height: 24px; font-size: 13px; overflow: hidden; flex: none; }
.wf-more { display: grid; gap: 6px; padding: 4px 8px 8px 20px; cursor: default; min-width: 0; }
.wf-kv { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 3px 10px; } .wf-kc { display: flex; justify-content: space-between; align-items: center; gap: 6px; padding: 2px 6px; background: #0003; font-size: 12.5px; } .wf-kc > span { color: var(--dim); display: inline-flex; gap: 3px; align-items: center; }
.wf-or { display: block; font-size: 11px; line-height: 1.1; margin-top: 1px; padding: 0 3px; }
.wf-links { display: grid; gap: 4px; font-size: 12.5px; color: #e8dcc0; } .wf-links > div { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; } .wf-links b { color: var(--gold-hi); font-weight: 600; } .wf-links .lk b { color: #f4ecd6; }
.wf-need.short b { color: var(--warn); } .wf-need small { color: var(--dim); }
.wf-chips { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; } .wf-chip { padding: 1px 8px; font-size: 12px; border-radius: 10px; display: inline-flex; gap: 3px; align-items: center; }
.wf-bs { display: grid; gap: 1px; } .wf-bsh { color: var(--dim); font-size: 11.5px; } .wf-st { padding: 1px 6px; font-size: 12px; background: linear-gradient(180deg, #33455a, #3e4751); min-width: 0; white-space: normal; overflow-wrap: anywhere; }
.wf-short { display: grid; gap: 3px; } .wf-sh { display: flex; gap: 6px; align-items: center; } .wf-sh .wf-sh-t { flex: 1 1 0; min-width: 0; font-size: 12.5px; } .wf-sh > button { flex: none; padding: 1px 8px; font-size: 12px; }
.wf-pick { display: flex; gap: 4px; align-items: center; flex-wrap: wrap; margin: 0 0 6px; } .wf-pick > span { color: var(--dim); display: inline-flex; gap: 4px; align-items: center; margin-right: 4px; font-size: 12.5px; } .wf-pick button { padding: 2px 9px; font-size: 12.5px; }
.wf-foot { margin: 8px 0 0; } .wf-foot button { padding: 2px 8px; font-size: 12px; }
.wf-track { position: relative; display: block; height: 10px; background: #00000050; border: 1px solid #ffffff30; } .wf-track b { position: absolute; top: 0; bottom: 0; left: 0; background: var(--gold); } .wf-track i { position: absolute; top: -3px; bottom: -3px; width: 2px; background: #fff; z-index: 1; }
.wf-land { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; font-size: 12.5px; } .wf-land-bar { position: relative; width: 140px; height: 10px; background: #00000050; border: 1px solid #ffffff30; } .wf-land-bar b { position: absolute; left: 0; top: 0; bottom: 0; background: var(--gold); } .wf-land-bar i { position: absolute; top: -3px; bottom: -3px; width: 1px; background: #fff9; z-index: 1; } .wf-land .tn-pos { color: #a8e0a0; } .wf-land .tn-neg { color: #ffb0a0; } .wf-land .tn-warn { color: var(--warn); }
.wf-r.flash { animation: wfflash 1.6s ease-out; } @keyframes wfflash { from { box-shadow: inset 0 0 0 2px var(--gold-hi); } to { box-shadow: none; } }
.lw-dim { color: var(--dim); font-size: 12.5px; }
`;
let openProfs = new Set(), poolOpen = new Set(), shutSecs = new Set(), wfSort = { key: null, dir: -1 }, poolSort = { key: null, dir: -1 }, wfTab = 'professions';
const profInfo = new Map();   // profession id -> 'hhbuy' prof detail (priority 5), refreshed each 4 weeks
let infoWeek = -1, focusProf = null, mountCtx = null, landYears = [], landWeek = -99;
/** Wage change over the weeks held (up to 52) in the state the wage columns show: wageChg[p] (bible s.12 "wage ▲▼ a year"). */
let peasData = null, peasWeek = -99;
let wageChg = null, wageAt = -1, wageWeek = -99, wageWeeks = 0;

let el = null, ctxRef = null, pickState = null, onClick = null, lastKey = null;

export function captureVisit() { return { sort: wfSort, open: [...openProfs], pickState, tab: wfTab, shut: [...shutSecs], poolOpen: [...poolOpen], poolSort }; }
export function restoreVisit(v) { if (!v) return; wfSort = v.sort ?? wfSort; openProfs = new Set(v.open ?? []); pickState = v.pickState ?? pickState; shutSecs = new Set(v.shut ?? []); poolOpen = new Set(v.poolOpen ?? []); poolSort = v.poolSort ?? poolSort; lastKey = null; }

const flip = (set, key) => { if (set.has(key)) set.delete(key); else set.add(key); };

export function mount(target, ctx) {
  el = target; ctxRef = ctx; mountCtx = ctx; lastKey = null;
  wfTab = startTab(ctx.args);
  if (typeof document !== 'undefined') {
    let s = document.getElementById('css-workforce');
    if (!s) { s = document.createElement('style'); s.id = 'css-workforce'; document.head.append(s); }
    s.textContent = WF_CSS + SORT_CSS;
  }
  if (ctx.args?.state != null) { const i = ctx.store.idx?.('states', ctx.args.state); if (i >= 0) pickState = i; }
  if (ctx.args?.prof) { openProfs.add(ctx.args.prof); focusProf = ctx.args.prof; wfTab = 'professions'; }
  el.innerHTML = '<section class="scr-workforce"></section>';
  const redo = () => { lastKey = null; update(ctxRef.store.snap, ctxRef); };
  onClick = (e) => {
    const tb = e.target.closest('[data-wf-tab]');
    if (tb) { wfTab = tb.dataset.wfTab; redo(); return; }
    const fd = e.target.closest('[data-wf-fold]');
    if (fd) { flip(shutSecs, fd.dataset.wfFold); redo(); return; }
    const so = e.target.closest('[data-sort-scope="workforce"]');
    if (so) { wfSort = nextSort(wfSort, so.dataset.sort, so.dataset.sort !== 'name'); redo(); return; }
    const sp = e.target.closest('[data-sort-scope="workforce-pool"]');
    if (sp) { poolSort = nextSort(poolSort, sp.dataset.sort, sp.dataset.sort !== 'name'); redo(); return; }
    const b = e.target.closest('.wf-pick [data-s]');
    if (b) { pickState = Number(b.dataset.s); redo(); return; }
    if (e.target.closest('button, a, input, select, [data-explain], [data-open]')) return;
    const pr = e.target.closest('.wf-rh');   // a click anywhere on a profession row unfolds it
    if (pr) { flip(openProfs, pr.closest('[data-prof]').dataset.prof); redo(); return; }
    const pp = e.target.closest('.wf-prh');
    if (pp) flip(poolOpen, pp.closest('[data-pool]').dataset.pool), redo();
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
  const land = { now: snap.arrays?.farmShare?.[ctx.me], years: landYears };
  el.firstElementChild.innerHTML = workforceHtml(model, openProfs, wfSort, profInfo, ctx.tables, land, peasData, { tab: wfTab, shut: shutSecs, poolOpen, poolSort });
  if (focusProf) { const row = el.querySelector(`[data-prof="${String(focusProf).replace(/[^a-z0-9_-]/gi, '')}"]`); if (row) { row.scrollIntoView({ block: 'center' }); row.classList.add('flash'); focusProf = null; } }
  fetchInfo(snap.week, model.at);
  fetchHeads(mountCtx?.detail ?? ctx.detail, model.own, snap.week);
}

/** wageChange(values) -> last ÷ first − 1 over a series (first finite, positive), or null. Exported for tests. */
export function wageChange(values) {
  const v = (values ?? []).filter((x) => Number.isFinite(x) && x > 0);
  return v.length >= 2 ? v[v.length - 1] / v[0] - 1 : null;
}

function wageChgHtml(p) {
  const d = wageChg?.[p];
  if (d == null || Math.abs(d) < 0.005) return '';
  return ` <small class="wf-chg tn ${d > 0 ? 'tn-pos' : 'tn-neg'}" title="change over the last ${wageWeeks} weeks">${d > 0 ? '▲' : '▼'}${esc(pct(Math.abs(d)))}</small>`;
}

/** headSums(values, k, nP) -> per profession, the weekly sum over the k own states of a series list ordered state-major. Pure. */
export function headSums(values, k, nP) {
  const out = [];
  for (let p = 0; p < nP; p++) {
    const len = Math.min(...Array.from({ length: k }, (_, j) => values?.[j * nP + p]?.length ?? 0));
    const s = [];
    for (let t = 0; t < len; t++) { let v = 0; for (let j = 0; j < k; j++) v += values[j * nP + p][t]; s.push(v); }
    out.push(s);
  }
  return out;
}

/** People ▲▼ over the weeks held, summed over your states (bible s.12 "trend"): headChg[p]. */
let headChg = null, headWeek = -99, headKey = '';
function headChgHtml(p) {
  const d = headChg?.[p];
  if (d == null || Math.abs(d) < 0.005) return '';
  return ` <small class="wf-chg tn ${d > 0 ? 'tn-pos' : 'tn-neg'}" title="people in this profession, change over the last ${wageWeeks || 'few'} weeks in all your states">${d > 0 ? '▲' : '▼'}${esc(pct(Math.abs(d)))}</small>`;
}
function fetchHeads(detail, own, week) {
  const nP = ctxRef?.tables?.professions?.rows?.length ?? 0, key = own.join(',');
  if (!detail || !nP || !own.length || (key === headKey && week - headWeek < 4)) return;
  headKey = key; headWeek = week;
  detail('series', null, { field: 'pHead', indices: own.flatMap((s) => Array.from({ length: nP }, (_, p) => s * nP + p)), weeks: 52 })
    .then((r) => { headChg = headSums(r?.values, own.length, nP).map(wageChange); lastKey = null; if (ctxRef?.store?.snap) update(ctxRef.store.snap, ctxRef); })
    .catch(() => { headChg = null; });
}

function fetchWages(detail, at, week) {
  const nP = ctxRef?.tables?.professions?.rows?.length ?? 0;
  if (!nP || !(at >= 0) || (at === wageAt && week - wageWeek < 4)) return;
  wageAt = at; wageWeek = week;
  detail('series', null, { field: 'pWage', indices: Array.from({ length: nP }, (_, p) => at * nP + p), weeks: 52 })
    .then((r) => { wageChg = (r?.values ?? []).map(wageChange); wageWeeks = r?.values?.[0]?.length ?? 0; lastKey = null; if (ctxRef?.store?.snap) update(ctxRef.store.snap, ctxRef); })
    .catch(() => { wageChg = null; });
}

function fetchInfo(week, at = -1) {
  const detail = mountCtx?.detail ?? ctxRef?.detail;
  if (!detail) return;
  if (week - infoWeek >= 4) { profInfo.clear(); infoWeek = week; }
  fetchWages(detail, at, week);
  if (week - peasWeek >= 4) {   // the peasant pool gauge (DEPEASANTING s.9): refreshed each 4 weeks
    peasWeek = week;
    detail('depeasant', null, {}).then((d) => { if (d?.states) { peasData = d; lastKey = null; if (ctxRef?.store?.snap) update(ctxRef.store.snap, ctxRef); } }).catch(() => {});
  }
  if (week - landWeek >= 13) {
    landWeek = week;
    detail('series', null, { yearFarm: ctxRef?.me ?? 0 }).then((d) => { if (Array.isArray(d)) { landYears = d; lastKey = null; if (ctxRef?.store?.snap) update(ctxRef.store.snap, ctxRef); } }).catch(() => {});
  }
  for (const id of openProfs) {
    if (profInfo.has(id)) continue;
    profInfo.set(id, null);
    detail('hhbuy', null, { prof: id }).then((d) => { profInfo.set(id, d); lastKey = null; if (ctxRef?.store?.snap) update(ctxRef.store.snap, ctxRef); })
      .catch(() => profInfo.delete(id));
  }
}

export function unmount() {
  if (el && onClick) el.removeEventListener('click', onClick);
  if (el) el.innerHTML = '';
  el = null; ctxRef = null; mountCtx = null; onClick = null;
}
