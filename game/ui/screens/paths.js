// National paths (P9 U13, s.8 T24; P6-paths s.5). Reads arrays.archetype, fork, goal (N×3 progress 0..1) and
// verdict (Destiny = column 5); goal texts are static labels from the GOALS table (core/progress/paths.js, P content).
// The fork is chosen once with `choose_path { set }` between the first week of 1851 and the end of 1865 (P6 s.9).

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { chip, notYet, value, lockChip } from '../kit/chips.js';
import { pctBar } from '../kit/bar.js';
import { pct, num, ok } from '../kit/fmt.js';
import { GOALS, FORK_FROM, FORK_TO } from '../../core/progress/paths.js';

export const id = 'paths';

/** Fork names (P6-paths s.5 table: Set A name, Set B name). Static labels. */
export const FORK_NAMES = Object.freeze({
  merchant_admiralty: ['Carrying trade', 'Overseas lending'],
  forge_kingdom: ['Heavy industry', 'Machinery export'],
  granary_crown: ['Food exporter', 'Farm machinery'],
  planters_republic: ['Emancipation and mills', 'Staple exporter'],
  bullion_state: ['Smelters', 'Banker to the continent'],
  lyceum_realm: ['Licensing inventions', 'High-skill exports'],
  frontier_union: ['Settler railway', 'Resource exporter'],
  teeming_empire: ['Mass manufacturing', 'Schooling drive'],
  counting_house_republic: ['Finance at home', 'Investment abroad'],
});

const label = (tables, table, id) => tables?.[table]?.rows?.find((r) => r.id === id)?.name ?? String(id).replace(/_/g, ' ');

/** nowText(goal, p) -> where the nation stands now (p = value ÷ goal, so value = p × goal; night 3: "41% done" alone hid it). */
export function nowText(g, p) {
  if (!ok(p) || !(g.x > 0) || g.kind === 'law_not') return '';
  const v = p * g.x;
  switch (g.kind) {
    case 'made_share': case 'svc_share': case 'foreign': case 'deposits_share': case 'literacy': return `now ${pct(v)}`;
    case 'techs': case 'firsts': case 'works': return `now ${num(Math.round(v))}`;
    case 'pop_ratio': case 'wage_g': return `now ${v.toFixed(2)}×`;
    default: return '';
  }
}

/** goalText(goal, tables) -> plain sentence for one goal (static). */
export function goalText(g, tables = null) {
  const share = (x) => pct(x);
  switch (g.kind) {
    case 'made_share': return `Make ${share(g.x)} of the continent's ${label(tables, 'goods', g.good)}`;
    case 'svc_share': return `Sell ${share(g.x)} of the continent's ${label(tables, 'services', g.service)}`;
    case 'foreign': return `Lend abroad ${share(g.x)} of a year's output`;
    case 'deposits_share': return `Hold ${share(g.x)} of the continent's bank deposits`;
    case 'techs': return `Own ${num(g.x)} techs`;
    case 'firsts': return `Be first to ${num(g.x)} techs`;
    case 'literacy': return `Reach ${share(g.x)} literacy`;
    case 'pop_ratio': return `Grow your people ${num(g.x)} times over`;
    case 'wage_g': return `Raise workers' real income ${num(g.x)} times`;
    case 'works': return `Finish ${num(g.x)} great work${g.x === 1 ? '' : 's'}`;
    case 'law_not': return `End ${label(tables, 'laws', g.step)} (${String(g.group).replace(/_/g, ' ')})`;
    default: return g.kind;
  }
}

/**
 * Bible s.20 "National paths screen: archetype, starting bottleneck …" (night 3). The archetype table carries the AI
 * stances only, so the starting position comes from the design table (lon/design/drafts/v2/progress.md, archetype
 * table: Starts with / Bottleneck / First builds). Display text only; no rule reads it.
 */
export const START = Object.freeze({
  merchant_admiralty: ['Ports, fishing, free trade', 'Thin hinterland, dear inland freight', 'Harbours, canneries, shops in ports'],
  forge_kingdom: ['Coal, iron, one steel works', 'Food and housing for mill towns', 'Mines, rail spur, Tenements'],
  granary_crown: ['Rich farms, open migration', 'Grain gluts, no buyers', 'Roads to ports, mills, granaries'],
  planters_republic: ['Cotton, rubber, Bonded tenancy', 'Low literacy, export dependence', 'Gins, wharves, ports'],
  bullion_state: ['Rich mines, big treasury', 'Depleting seams, weak factories', 'Deep mines, smelters, banks'],
  lyceum_realm: ['High literacy, universities', 'Few hands, light taxes', 'Universities, light industry'],
  frontier_union: ['Vast cheap land, few people', 'People and rails', 'Wagon roads, farms, timber camps'],
  teeming_empire: ['Many hands, little capital', 'Low literacy, low wages', 'Textiles, furniture, schools'],
  counting_house_republic: ['One rich capital, early banking', 'No land, food imports', 'Shops, exchange, Lodging'],
});

/** startHtml(archId) -> the starting position lines, or '' for an archetype not in the table. */
export function startHtml(archId) {
  const s = START[archId];
  if (!s) return '';
  return `<p class="pt-start"><small>${icon('check', { size: 12 })}Strong in: ${esc(s[0])}</small><br>`
    + `<small>${icon('warning', { size: 12 })}<b>Bottleneck:</b> ${esc(s[1])}</small><br>`
    + `<small>${icon('crane', { size: 12 })}First builds: ${esc(s[2])}</small></p>`;
}

/** forkState(year, fork, archetype) -> { open, chosen, why } for the choose buttons (pure; tests). */
export function forkState(year, fork, archetype) {
  if (!(archetype >= 0)) return { open: false, chosen: false, why: 'This nation has no national path.' };
  if (fork >= 0) return { open: false, chosen: true, why: `Chosen: set ${fork === 1 ? 'B' : 'A'}.` };
  if (!(year >= FORK_FROM)) return { open: false, chosen: false, why: `The fork opens in the first week of ${FORK_FROM}.` };
  if (year > FORK_TO) return { open: false, chosen: false, why: `The fork closed at the end of ${FORK_TO}.` };
  return { open: true, chosen: false, why: `Choose before the end of ${FORK_TO}; until then set A counts.` };
}

let el = null, ctxRef = null, last = '';

export function mount(target, ctx) {
  el = target; ctxRef = ctx; last = '';
  el.innerHTML = `<section class="screen paths" data-screen="paths"><h2>${icon('paths', { size: 20 })}National path</h2><div class="pt-body"></div></section>`;
  el.addEventListener('click', onClick);
}

function onClick(e) {
  const b = e.target.closest('[data-fork]');
  if (!b || b.disabled || !ctxRef) return;
  const meId = ctxRef.store?.id('nations', ctxRef.me) ?? ctxRef.meId;
  ctxRef.send({ kind: 'choose_path', nation: meId, args: { set: b.dataset.fork } });
}

export function update(snap, ctx) {
  if (!el) return;
  ctxRef = ctx;
  const A = snap?.arrays ?? {}, me = ctx.me;
  const nRows = ctx.tables?.nations?.rows ?? [];
  const nid = ctx.store?.id('nations', me);
  const archId = nRows.find((r) => r.id === nid)?.archetype ?? null;
  const arch = A.archetype?.[me];
  const fork = A.fork?.[me];
  const year = snap?.date?.year;
  const goal = A.goal;
  const key = JSON.stringify([nid, arch, fork, year, goal ? Array.from(goal.slice(me * 3, me * 3 + 3)) : null, A.verdict?.[me * 6 + 5]]);
  if (key === last) return;
  last = key;
  const body = el.querySelector('.pt-body');
  if (arch === undefined) { body.innerHTML = `<p>${notYet('national paths')} Paths come with the progress stage (Phase 6).</p>`; return; }
  const sets = GOALS[archId];
  if (!sets || !(arch >= 0)) { body.innerHTML = `<p>${chip('info', 'No national path', { icon: 'info' })} ${esc(label(ctx.tables, 'nations', nid))} has no archetype, so its Destiny counts great works only.</p>`; return; }
  const fs = forkState(year, fork, arch);
  const names = FORK_NAMES[archId] ?? ['Set A', 'Set B'];
  const active = fork === 1 ? 1 : 0;
  const goalsHtml = (set) => `<ol>${sets[set].map((g, i) => {
    // night 3: goals are scored at year ends (as the Verdict); before the first one "0.0% done" read as a real zero
    const p = set === active && (snap?.week ?? 0) >= 52 ? goal?.[me * 3 + i] : undefined;
    const done = ok(p) && p >= 1;
    return `<li>${icon(done ? 'check' : 'paths')}${esc(goalText(g, ctx.tables))}`
      + (set === active ? ` ${!((snap?.week ?? 0) >= 52) ? `<small class="na">${icon('timer', { size: 12 })}first scored at the end of ${esc(String(year ?? 'the first year'))}</small>` : ok(p) ? `${pctBar(p)} ${done ? chip('pos', 'met: 25 points', { icon: 'check' }) : `<span class="num">${icon('trend')}${pct(p)} <small>done${nowText(g, p) ? `, ${esc(nowText(g, p))}` : ''} (15 points × share; 25 when met)</small></span>`}` : notYet()}` : '')
      + `</li>`;
  }).join('')}</ol>`;
  const card = (set) => `<div class="pt-set${set === active ? ' on' : ''}"><h3>${icon(set === active ? 'check' : 'paths')}Set ${set === 0 ? 'A' : 'B'}: ${esc(names[set])}`
    + `${set === active ? ` <small>${fork >= 0 ? 'chosen' : 'counts until you choose'}</small>` : ''}</h3>${goalsHtml(set)}`
    + `<button type="button" data-fork="${set === 0 ? 'A' : 'B'}"${fs.open ? '' : ` disabled title="${esc(fs.why ?? '')}"`}>${fs.open ? icon('paths') : icon('lock')}Choose set ${set === 0 ? 'A' : 'B'}</button></div>`;
  body.innerHTML = `<p>${icon('flag')}<b>${esc(label(ctx.tables, 'archetypes', archId))}</b> · ${esc(label(ctx.tables, 'nations', nid))}</p>${startHtml(archId)}`
    + `<p>${fs.open ? chip('info', 'The fork is open', { icon: 'timer' }) : fs.chosen ? chip('pos', 'Path chosen', { icon: 'check' }) : lockChip('fork closed')} ${esc(fs.why)}</p>`
    + `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:10px">${card(0)}${card(1)}</div>`
    + `<p>${icon('laurel')}Destiny ${value(A.verdict?.[me * 6 + 5], 'qty', { icon: 'laurel', explain: `verdict:${nid}:destiny` })} <small>of 100 (goals plus 12.5 per great work)</small></p>`;
}

export function unmount() { if (el) { el.removeEventListener('click', onClick); el.innerHTML = ''; } el = null; ctxRef = null; last = ''; }
