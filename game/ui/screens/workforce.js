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
import { num, pct, money } from '../kit/fmt.js';
import { kHeads } from './topbar.js';
import { peasantGaugeHtml, PEAS_CSS } from '../kit/peasants.js';
import { sortRows, nextSort, sortMark, sortAttrs, SORT_CSS } from '../kit/sort.js';

/** Sort keys of the professions table (also used for the per-state rows of an open profession). */
export const WF_SORT = Object.freeze({ name: (r) => r.name, heads: (r) => r.heads, jobless: (r) => r.jobless, onPlot: (r) => r.onPlot, open: (r) => r.open,
  wage: (r) => r.wage, real: (r) => r.real, living: (r) => r.living, fed: (r) => r.fed, literacy: (r) => r.literacy });

export const id = 'workforce';

/** Profession glyphs (professions ids), drawn in the profession colour --pf-<row index>. */
export const PF_GLYPH = Object.freeze({
  cottagers: '🏡', farmhands: '🌾', servants: '🧹', hands: '⚒', operatives: '🧵', mechanics: '🔧', bookkeepers: '📒',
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
    if (/^none/.test(x.education) && x.id !== 'cottagers' && pool > 0) {
      const take = Math.min(pool, x.gap); pool -= take;
      if (x.gap - take < 1) { covered.push(x); continue; }
      x.jobless = (x.jobless ?? 0) + take; x.gap -= take; x.peasants = take;
    }
    short.push(x);
  }
  return { short: short.slice(0, 3), covered };
}

function shortHtml(list, covered = []) {
  const warn = (list ?? []).map((x) => `<p class="tn tn-warn" title="${esc(x.near ? `Nearest unemployed ${x.name}: ${x.near.name}, ${x.near.hops === 1 ? 'next door' : `${x.near.hops} states away`} (${kHeads(x.near.jobless)} unemployed).` : `No unemployed ${x.name} anywhere on the continent.`)}">${icon('warning')}<span class="wf-sh-t"><b>Short of ${esc(x.name)}:</b> ${esc(kHeads(x.open))} jobs open, ${esc(kHeads(x.jobless ?? 0))} to fill them${x.peasants ? ' (peasants included)' : ''} · most in ${esc(x.atName)}</span><button type="button" data-open="map" data-args='${esc(JSON.stringify({ overlay: 'jobless', prof: x.id }))}' title="See unemployed ${esc(x.name)} on the map">${icon('map')}Map</button></p>`).join('');
  const open = (covered ?? []).reduce((a, x) => a + (x.open ?? 0), 0);
  const neutral = covered?.length ? `<p class="tn tn-neutral" title="${esc(covered.map((x) => `${x.name}: ${kHeads(x.open)} jobs open`).join('; '))}">${icon('info')}<span class="wf-sh-t">${esc(kHeads(open))} jobs open; peasants can fill them</span></p>` : '';
  return warn || neutral ? `<div class="wf-short">${warn}${neutral}</div>` : '';
}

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
  const stateNames = stateIds.map((sid) => tables?.states?.rows?.find((r) => r.id === sid)?.name ?? sid);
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

/** profNote(r, model) -> the hover on a profession's name: its schooling, plus the Cottagers and Servants notes. */
function profNote(r, model) {
  const parts = [];
  if (r.education) parts.push(`Needs: ${r.education}`);
  if (r.id === 'cottagers') parts.push("Peasants work one plot of subsistence farming per state (its size is their workers). They sell none of it: the family eats what it grows and the surplus spoils. Farm buildings they invest in show on each state's Buildings list.");
  if (r.id === 'servants') {
    const fh = model.rows.find((q) => q.id === 'farmhands');
    parts.push(`Servants work for Aristocrats, Capitalists and well-off pops.${Number.isFinite(r.wage) ? ` Wage ${money(r.wage)} a week` : ''}${Number.isFinite(fh?.wage) ? ` against Farm Laborers ${money(fh.wage)}` : ''}.`);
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
  const nm = (id) => tables?.goods?.rows?.find((r) => r.id === id)?.name ?? id;
  return ` <small class="tn tn-warn">${icon('up-arrow', { size: 11 })}${esc(nm(dear.good))} ${esc(num(dear.ratio, 1))}× normal${other ? `: ${esc(pct(other.share))} on ${esc(nm(other.good))}` : ''}</small>`;
}

const bar = (v, top, colour) => (Number.isFinite(v) && top > 0 ? `<span class="wf-bar" style="--c:${colour}"><i style="width:${Math.max(0, Math.min(100, v / top * 100)).toFixed(1)}%"></i></span>` : '');

/** subRows(r, model, cols) -> the nested per-state rows of one profession (shown when it is open). */
function subRows(r, model, open, sort = null) {
  if (!r.byState?.length) return '';
  const top = Math.max(0, ...r.byState.map((x) => (Number.isFinite(x.heads) ? x.heads : 0)));
  const list = sort?.key && sort.key !== 'name' ? sortRows(r.byState, sort, WF_SORT) : r.byState;
  return list.map((x) => {
    const sid = model.stateIds[x.s] ?? '';
    return `<tr class="wf-sub${open ? ' on' : ''}" data-of="${esc(r.id)}"><th scope="row"><button type="button" class="wf-st" ${attrs({ 'data-open': 'state', 'data-args': JSON.stringify({ state: sid, tab: 'workforce' }) })}>${icon('state', { size: 13 })}${esc(model.stateNames?.[x.s] ?? sid)}</button></th>`
      + `<td class="n">${bar(x.heads, top, `var(--pf-${r.p})`)}${heads(x.heads)}</td><td class="n">${su(x.jobless, `jobless:${sid}`)}</td><td class="n">${plotSu(x.onPlot, `plots:${sid}`)}</td><td class="n">${su(x.open)}</td>`
      // night 3: a state with none of this profession showed living 99 and wages for nobody; say so instead
      + (!(x.heads >= 0.05) ? `<td class="n" colspan="5" style="white-space:normal"><span style="color:var(--dim)">none here</span></td></tr>` : '')
      + (!(x.heads >= 0.05) ? '' : ownerProf(r) && !(x.wage > 0) ? `<td class="n" colspan="2"><span style="color:var(--dim)">${/land/.test(r.education) ? 'rent' : 'dividends'}</span></td>`
        : `<td class="n">${value(x.wage, 'money', { explain: `wage:${sid}:${r.p}` })}</td><td class="n">${value(x.real, 'money', { explain: `realwage:${sid}:${r.p}` })}</td>`)
      + (!(x.heads >= 0.05) ? '' : `<td class="n">${model.levels ? value(x.living, 'qty', { icon: 'level', explain: `needs:${sid}:${r.p}` }) : value(x.living, 'ratio', { icon: null, explain: `needs:${sid}:${r.p}` })}</td><td class="n">${fedHtml(x.fed)}</td><td class="n">${value(x.literacy, 'pct', { icon: null, explain: `literacy:${sid}:${r.p}` })}</td></tr>`);
  }).join('');
}

/**
 * linksRow(r, info, tables, cols) -> priority 5 (population, jobs and consumption): under an open profession, where it
 * works (building types by staff employed / needed at full capacity, each opening that type's planner) and what it
 * buys (its households' top goods by spending last week, each opening the market). info = the 'hhbuy' prof detail.
 */
export function linksRow(r, info, tables, cols, model = null) {
  if (!info && !r.byState?.length) return `<tr class="wf-extra wf-links-row"><td></td><td colspan="${cols - 1}">${icon('timer')}loading where they work and what they buy…</td></tr>`;
  const tn = (id) => tables?.buildings?.rows?.find((x) => x.id === id)?.name ?? id;
  const gn = (id) => tables?.goods?.rows?.find((x) => x.id === id)?.name ?? id;
  const work = (info?.employers ?? []).slice(0, 6).map((e) => `<button type="button" class="lk" ${attrs({ 'data-open': 'planner', 'data-args': JSON.stringify({ type: e.type }) })} title="${esc(`${num(e.sites)} sites; ${kHeads(e.employed)} of ${kHeads(e.full)} workers at full capacity`)}">${esc(tn(e.type))} <b>${esc(kHeads(e.employed))}</b>${e.full > e.employed * 1.1 ? `<small> / ${esc(kHeads(e.full))}</small>` : ''}</button>`).join(' · ');
  const buy = (info?.rows ?? []).slice(0, 6).map((g) => `<button type="button" class="lk" ${attrs({ 'data-open': 'market', 'data-args': JSON.stringify({ good: g.good }) })}>${goodChip(g.good, gn(g.good))} <small>${esc(pct(g.share))}</small></button>`).join(' ');
  // where the jobs are and where the jobless are (per-state openings and jobless, staff units): a mismatch to fix by
  // migration, training or building where the people are
  const bs = (r.byState ?? []).filter((x) => Number.isFinite(x.open) || Number.isFinite(x.jobless));
  const nm = (x) => model?.stateNames?.[x.s] ?? model?.stateIds?.[x.s] ?? String(x.s);
  const sl = (x) => `<button type="button" class="lk" ${attrs({ 'data-open': 'state', 'data-args': JSON.stringify({ state: model?.stateIds?.[x.s], tab: 'workforce' }) })}>${esc(nm(x))}</button>`;
  const opens = bs.filter((x) => x.open > 0.5).sort((a, b) => b.open - a.open).slice(0, 3);
  const idle = bs.filter((x) => x.jobless > 0.5).sort((a, b) => b.jobless - a.jobless).slice(0, 3);
  const gap = opens.length || idle.length ? `<div>${icon('hire')}<b>Jobs open</b>: ${opens.length ? opens.map((x) => `${sl(x)} ${esc(kHeads(x.open))}`).join(', ') : 'none'}`
    + ` <b>· Unemployed</b>: ${idle.length ? idle.map((x) => `${sl(x)} ${esc(kHeads(x.jobless))}`).join(', ') : 'none'}`
    + (opens.length && idle.length && opens[0].s !== idle[0].s ? ` <small>${icon('info', { size: 12 })}vacancies and unemployed are in different states: people move with migration (Population), or build where they live.</small>` : '') + `</div>` : '';
  const mapBtn = (ov, label, ic) => `<button type="button" class="lk" ${attrs({ 'data-open': 'map', 'data-args': JSON.stringify({ overlay: ov, prof: r.id }) })}>${icon(ic, { size: 13 })}${esc(label)}</button>`;
  const maps = `<div>${icon('map')}<b>On the map</b>: ${mapBtn('wages', `See ${r.name ?? r.id} wages`, 'coin')} · ${mapBtn('jobless', 'See unemployment', 'worker')} · ${mapBtn('living', 'See standard of living', 'basket')}</div>`;
  return `<tr class="wf-extra wf-links-row"><td></td><td colspan="${cols - 1}">${gap}${maps}`
    + (!info ? `<div>${icon('timer')}loading where they work and what they buy…</div></td></tr>`
      : `<div>${icon('building')}<b>Works in</b> (workers employed): ${work || '<span>no buildings employ them</span>'}</div>`
      + (info.needs?.length ? `<div>${icon('basket')}<b${model?.stateIds?.[model.at] ? ` class="ex" tabindex="0" data-explain="mix:${esc(model.stateIds[model.at])}" title="which goods fill each need here, and why they switch"` : ''}>Needs met</b> (bought ÷ planned last week): ${info.needs.map((x) => `<span class="wf-need${x.fill < 0.9 ? ' short' : ''}" title="${esc(x.goods.map((g) => `${tables?.goods?.rows?.find((r) => r.id === g.good)?.name ?? g.good} ${pct(g.share)}`).join(', ') || 'nothing got')}">${esc(x.name)} <b>${esc(pct(x.fill))}</b>${x.goods[0] ? ` <small>${esc(tables?.goods?.rows?.find((r) => r.id === x.goods[0].good)?.name ?? x.goods[0].good)} ${esc(pct(x.goods[0].share))}</small>` : ''}${switchNote(x, tables)}</span>`).join(' · ')}</div>` : '')
      + `<div>${icon('basket')}<b>Buys</b> (share of their spending last week, ${esc(money(info.value ?? 0))} in all): ${buy || '<span>nothing bought last week</span>'}</div></td></tr>`);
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
  return `<div class="sect-h">${icon('grain')}Leaving the land</div><div class="wf-land"><div class="wf-land-bar"><i style="left:30%"></i><i style="left:60%"></i><b style="width:${(now * 100).toFixed(1)}%"></b></div>`
    + `<span><b class="tn-${word[0]}">${esc(pct(now))}</b> of your workforce works the land (farms, plantations, timber, fish and subsistence farming): ${esc(word[1])}${esc(trend)}</span>${spark}</div>`;
}

/** ownerProf(row) -> true for professions that own rather than earn (Proprietors, Gentry: education "by ownership"). */
export const ownerProf = (r) => /^by ownership/.test(r?.education ?? '');

export function workforceHtml(model, open = new Set(), sort = null, info = new Map(), tables = null, land = null, peas = null) {
  const sid = model.stateIds[model.at] ?? '';
  const picker = model.own.length ? `<div class="wf-pick"><span>${icon('state')}Wages in</span>${model.own.map((s) => `<button type="button" ${attrs({ class: s === model.at ? 'on' : null, 'data-s': s })}>${esc(model.stateNames?.[s] ?? model.stateIds[s] ?? s)}</button>`).join('')}</div>` : '';
  const cols = 10;
  const plotsEx = model.nid ? `plots:${model.nid}` : null;
  const topH = Math.max(0, ...model.rows.map((r) => (Number.isFinite(r.heads) ? r.heads : 0)));
  const topJ = Math.max(0, ...model.rows.map((r) => (Number.isFinite(r.jobless) ? r.jobless : 0)));
  const h = (k, ic, label, n = true) => `<th scope="col"${n ? ' class="n"' : ''} ${sortAttrs('workforce', k, sort, label)}>${icon(ic)}${esc(label)}${sortMark(sort, k)}</th>`;
  const th = `<tr>${h('name', 'worker', 'Profession', false)}${h('heads', 'people', 'People')}${h('jobless', 'worker', 'Unemployed')}${h('onPlot', 'plot', 'In subsistence farming')}${h('open', 'building', 'Vacancies')}`
    + `${h('wage', 'coin', 'Wage a week')}${h('real', 'coin', 'Real wage')}${h('living', model.levels ? 'level' : 'basket', 'Standard of living')}${h('fed', 'grain', 'Fed')}${h('literacy', 'book', 'Literacy')}</tr>`;
  const body = sortRows(model.rows, sort, WF_SORT).map((r) => {
    const isOpen = open.has(r.id);
    return `<tr data-prof="${esc(r.id)}" class="wf-row${isOpen ? ' open' : ''}" style="--gc:var(--pf-${r.p})"><th scope="row"><span class="wf-pn">`
    + `${r.byState?.length ? `<button type="button" class="wf-chev" data-toggle-prof="${esc(r.id)}" aria-expanded="${isOpen}" title="${isOpen ? 'hide' : 'show'} each state">${isOpen ? '⌄' : '›'}</button>` : ''}`
    + `<span class="medal wf-md">${pfIcon(r.id, r.name, r.p)}</span><span title="${esc(profNote(r, model))}">${esc(r.name)}</span></span></th>`
    + `<td class="n">${bar(r.heads, topH, `var(--pf-${r.p})`)}${heads(r.heads)}${headChgHtml(r.p)}</td><td class="n">${bar(r.jobless, topJ, 'var(--neg)')}${su(r.jobless, `jobless:${sid}`)}</td><td class="n">${plotSu(r.onPlot, plotsEx)}</td><td class="n">${su(r.open)}${openRatioHtml(r.open, r.jobless)}</td>`
    // night 3: these five cells are for the state picked; with none of this profession there they read living 99 and a wage
    + (pickedNone(r, model) ? `<td class="n" colspan="5" style="white-space:normal"><span style="color:var(--dim)" title="Open the row (›) for each state">${icon('info', { size: 12 })}none in ${esc(model.stateNames?.[model.at] ?? 'the state picked')}</span></td>` : '')
    + (pickedNone(r, model) ? '' : ownerProf(r) && !(r.wage > 0)   // night 3: owners showed "£0.00" wage and real wage; they live on dividends or rent
      ? `<td class="n" colspan="2"><span style="color:var(--dim)" title="No wage: ${esc(r.name)} live on ${/land/.test(r.education) ? 'rent from their land' : 'dividends from what they own'}. Their standard of living shows how well.">${icon('info', { size: 12 })}${/land/.test(r.education) ? 'rent' : 'dividends'}, no wage</span></td>`
      : `<td class="n">${value(r.wage, 'money', { explain: `wage:${sid}:${r.p}` })}${wageChgHtml(r.p)}</td><td class="n">${value(r.real, 'money', { explain: `realwage:${sid}:${r.p}` })}</td>`)
    + (pickedNone(r, model) ? '' : `<td class="n">${model.levels ? value(r.living, 'qty', { icon: 'level', explain: `needs:${sid}:${r.p}` }) : value(r.living, 'ratio', { icon: null, explain: `needs:${sid}:${r.p}` })}</td><td class="n">${fedHtml(r.fed)}</td><td class="n">${value(r.literacy, 'pct', { icon: null, explain: `literacy:${sid}:${r.p}` })}</td>`)
    + `</tr>${isOpen ? linksRow(r, info.get(r.id), tables, cols, model) : ''}${subRows(r, model, isOpen, sort)}`;
  }).join('');
  const note = model.hasPeople ? '' : `<p class="note tn tn-neutral">${icon('lock')}Professions: not yet (the labour system is not running).</p>`;
  return `${note}<div class="sect-h" title="People, unemployed, subsistence farmers and vacancies across your states; wages, standard of living, fed and literacy for the state picked. Workers in subsistence farming are at work, not unemployed. Open a profession (›) for each of your states.">${icon('worker')}Professions</div>`
    + `${shortHtml(model.short, model.covered)}${picker}<div class="wf-wrap"><table class="kt wf"><thead>${th}</thead><tbody>${body}</tbody></table></div>`
    + `<p class="wf-links">${icon('map')}On the map: <button type="button" data-open="map" data-args='${esc(JSON.stringify({ overlay: 'jobless', prof: '' }))}'>${icon('worker')}See unemployment</button><button type="button" data-open="map" data-args='${esc(JSON.stringify({ overlay: 'living', prof: '' }))}'>${icon('basket')}See standard of living</button><button type="button" data-open="map" data-args='${esc(JSON.stringify({ overlay: 'wages', prof: 'hands' }))}'>${icon('coin')}See wages</button></p>`
    + peasantGaugeHtml(peas)
    + landHtml(land?.now, land?.years)
    + `<div class="sect-h">${icon('laws')}Laws that move these numbers</div><p class="wf-links"><button type="button" data-open="laws">${icon('laws')}Open Laws: Education System, Welfare, Labor Rights, Trade Unions</button></p>`;
}

const WF_CSS = `
.wf-wrap { overflow-x: auto; container-type: inline-size; }
.wf-wrap table.wf th, .wf-wrap table.wf td { padding-left: 6px; padding-right: 6px; } .wf-wrap table.wf th { white-space: normal; line-height: 1.15; }
.wf-short p { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin: 4px 0; } .wf-short .wf-sh-t { flex: 1 1 320px; min-width: 0; } .wf-short p > button { flex: none; }
.wf-wrap table.kt.wf td.wf-note[colspan] { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 0; }   /* the explanation stays one line; its cell title holds the rest */
table.kt.wf thead th { top: 0; background-color: #2b312f; }
table.kt.wf tbody th { position: static; }
@container (max-width: 760px) {
  table.kt.wf :is(th, td) { padding-inline: 3px; font-size: 12px; }
  table.kt.wf th .ic { display: none; }
  table.wf .wf-bar { display: none; }
  .wf-pn { gap: 3px; } .wf-md { width: 22px; height: 22px; font-size: 12px; }
  table.kt.wf tbody th[scope=row] { white-space: normal; }
}
@container (max-width: 1280px) {
  table.kt.wf :is(th, td) { padding-inline: 4px; }
  table.wf .wf-ed { white-space: normal; min-width: 92px; overflow-wrap: anywhere; }
  table.wf .wf-bar { width: 30px; margin-right: 3px; }
}
@container (max-width: 1070px) {
  table.kt.wf th { white-space: normal; letter-spacing: normal; }
  table.wf .wf-bar { display: none; }
  table.kt.wf th:first-child { position: sticky; left: 0; background-color: #36444f; }
}
table.kt.wf th[scope=row] { font-weight: 600; }
.wf-pn { display: inline-flex; gap: 6px; align-items: center; }
.wf-row { cursor: pointer; }
.wf-chev { width: 18px; height: 22px; padding: 0; justify-content: center; background: none; border: none; box-shadow: none; color: var(--gold); font-size: 17px; }
.wf-md { width: 28px; height: 28px; font-size: 15px; overflow: hidden; }
.wf-bar { display: inline-block; width: 54px; height: 7px; margin-right: 6px; border-radius: 4px; background: #0008; box-shadow: inset 0 1px 2px #000; overflow: hidden; vertical-align: middle; }
.wf-bar i { display: block; height: 100%; background: linear-gradient(180deg, color-mix(in srgb, var(--c) 100%, #fff 25%), var(--c)); }
.wf-extra td { color: var(--dim); font-size: 12.5px; white-space: normal; }
table.kt tbody tr.wf-sub { display: none; background: linear-gradient(180deg, #1c262d, #162026); font-size: 12.5px; }
table.kt tbody tr.wf-sub.on { display: table-row; }
table.kt tbody tr.wf-sub th { padding-left: 34px; }
.wf-st { padding: 1px 8px; font-size: 12.5px; background: linear-gradient(180deg, #33455a, #3e4751); }
tr.wf-row.open { background: var(--row-hi); }
.wf-pick { display: flex; gap: 4px; align-items: center; flex-wrap: wrap; margin: 4px 0 6px; }
.wf-pick > span { color: var(--dim); display: inline-flex; gap: 4px; align-items: center; margin-right: 4px; }
.wf-pick button { padding: 2px 9px; font-size: 12.5px; }
.wf-sm { margin-left: auto; font: italic 11.5px var(--serif); color: var(--dim); font-variant: normal; letter-spacing: 0; }
.wf-links { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.wf-or { display: block; font-size: 11px; line-height: 1.1; margin-top: 1px; padding: 0 3px; }
.wf-ed { color: var(--dim); font-size: 12px; min-width: 130px; max-width: 200px; line-height: 1.2; }
/* night 3: the education cell and the full-width note rows (Cottagers, Servants) were nowrap and widened the table past the panel */
.wf-wrap table.kt.wf td.wf-ed, .wf-wrap table.kt.wf td[colspan] { white-space: normal; }
.lw-dim { color: var(--dim); font-size: 12.5px; }
.wf-links-row td > div { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; margin: 2px 0; color: #e8dcc0; }
.wf-land { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; font-size: 13px; margin: 4px 0 8px; } .wf-land-bar { position: relative; width: 160px; height: 10px; background: #00000050; border: 1px solid #ffffff30; } .wf-land-bar b { position: absolute; left: 0; top: 0; bottom: 0; background: var(--gold); } .wf-land-bar i { position: absolute; top: -3px; bottom: -3px; width: 1px; background: #fff9; z-index: 1; } .wf-land .tn-pos { color: #a8e0a0; } .wf-land .tn-neg { color: #ffb0a0; } .wf-land .tn-warn { color: var(--warn); }
.wf-links-row b { color: var(--gold-hi); font-weight: 600; } .wf-need.short b { color: var(--warn); } .wf-need small { color: var(--dim); } .wf-links-row .lk b { color: #f4ecd6; }
tr.wf-row.flash { animation: wfflash 1.6s ease-out; } @keyframes wfflash { from { box-shadow: inset 0 0 0 2px var(--gold-hi); } to { box-shadow: none; } }
.scr-workforce > .sect-h:first-child { margin-top: 0; }
`;
let openProfs = new Set(), wfSort = { key: null, dir: -1 };
const profInfo = new Map();   // profession id -> 'hhbuy' prof detail (priority 5), refreshed each 4 weeks
let infoWeek = -1, focusProf = null, mountCtx = null, landYears = [], landWeek = -99;
/** Wage change over the weeks held (up to 52) in the state the wage columns show: wageChg[p] (bible s.12 "wage ▲▼ a year"). */
let peasData = null, peasWeek = -99;
let wageChg = null, wageAt = -1, wageWeek = -99, wageWeeks = 0;

let el = null, ctxRef = null, pickState = null, onClick = null, lastKey = null;

export function captureVisit() { return { sort: wfSort, open: [...openProfs], pickState }; }
export function restoreVisit(v) { if (!v) return; wfSort = v.sort ?? wfSort; openProfs = new Set(v.open ?? []); pickState = v.pickState ?? pickState; lastKey = null; }

export function mount(target, ctx) {
  el = target; ctxRef = ctx; mountCtx = ctx; lastKey = null;
  if (typeof document !== 'undefined') {
    let s = document.getElementById('css-workforce');
    if (!s) { s = document.createElement('style'); s.id = 'css-workforce'; document.head.append(s); }
    s.textContent = WF_CSS + PEAS_CSS + SORT_CSS;
  }
  if (ctx.args?.state != null) { const i = ctx.store.idx?.('states', ctx.args.state); if (i >= 0) pickState = i; }
  if (ctx.args?.prof) { openProfs.add(ctx.args.prof); focusProf = ctx.args.prof; }
  el.innerHTML = '<section class="scr-workforce"></section>';
  onClick = (e) => {
    const so = e.target.closest('[data-sort-scope="workforce"]');
    if (so) { wfSort = nextSort(wfSort, so.dataset.sort, so.dataset.sort !== 'name'); lastKey = null; update(ctxRef.store.snap, ctxRef); return; }
    const t = e.target.closest('[data-toggle-prof]');
    if (t) { const k = t.dataset.toggleProf; if (openProfs.has(k)) openProfs.delete(k); else openProfs.add(k); lastKey = null; update(ctxRef.store.snap, ctxRef); return; }
    const pr = e.target.closest('tr.wf-row');   // a click anywhere on a profession row opens/closes its states
    if (pr && pr.querySelector('.wf-chev') && !e.target.closest('button, a, input, select, [data-explain], [data-open]')) {
      const k = pr.dataset.prof; if (openProfs.has(k)) openProfs.delete(k); else openProfs.add(k); lastKey = null; update(ctxRef.store.snap, ctxRef); return; }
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
  const land = { now: snap.arrays?.farmShare?.[ctx.me], years: landYears };
  el.firstElementChild.innerHTML = workforceHtml(model, openProfs, wfSort, profInfo, ctx.tables, land, peasData);
  if (focusProf) { const row = el.querySelector(`tr[data-prof="${String(focusProf).replace(/[^a-z0-9_-]/gi, '')}"]`); if (row) { row.scrollIntoView({ block: 'center' }); row.classList.add('flash'); focusProf = null; } }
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
