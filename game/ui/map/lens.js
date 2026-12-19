// Map lens card (18 Dec 2026, design: ai-and-ui.md "Map modes"): one card per map mode that answers its question,
// names every colour with how many states wear it, ranks the states that matter and carries the buttons that act on them.
// Pure HTML strings: Node-testable (tests/p9-u2-u3.test.js).
//
//   LENS                          per-mode spec: q (the question), list ('mine' | 'nations' | 'none'), sort ('asc' | 'desc'),
//                                 acts(env) -> primary buttons, rowAct(env, st, sid) -> one button on a ranked row
//   valueText(reply, st) -> short text of a state's value ('' when it has none), the same on map labels and in the list
//   ordered(reply) -> true when the legend bands run low to high (drawn as one ramp)
//   bandCounts(reply, stateNation?) -> Map band -> number of states, or of nations when stateNation is given (each owner counted once)
//   rankRows(reply, env) -> [{ s, sid, name, st, text }] ranked worst / most relevant first
//   lensCardHtml(reply, env) -> the whole card
//
// env: { overlay, name, icon, controls (HTML), stateIds, stateNames, stateNation, nationIds, nationNames, me, tables, good, goodName,
//        type, nationColour, legendHtml (the key), note }

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { money, pct, num, ok, ARROW, MINUS, DASH } from '../kit/fmt.js';
import { stapleBuilding, orderArgs } from '../kit/acts.js';
import { bandFill } from './overlays.js';

const ROWS = 6;
const nm = (tables, t, id) => tables?.[t]?.rows?.find((r) => r.id === id)?.name ?? id;
const open = (label, ic, screen, args = null, title = '') => ({ label, icon: ic, screen, args, title });
const build = (label, type, state = null, title = '') => ({ label, icon: 'crane', build: { type, ...(state ? { state } : {}) }, title });

export const signedPct = (p) => (Math.abs(p) < 0.005 ? `${ARROW.flat}±0%` : `${p > 0 ? ARROW.up : ARROW.down}${pct(Math.abs(p))}`);   // the arrow is the sign

/** valueText(reply, st) -> the state's value as the player reads it. */
export function valueText(reply, st) {
  if (!st || (st.band === 'none' && !ok(st.v))) return '';
  const v = st.v;
  switch (reply?.id) {
    case 'prices': return ok(st.pct) ? `${money(v)} ${signedPct(st.pct)}` : '';
    case 'wages': return ok(v) ? `${money(v)}${ok(st.pct) ? ` ${signedPct(st.pct)}` : ''}` : '';
    case 'freight': return ok(v) ? money(v) : '';
    case 'shortages': return st.goods?.length ? `${st.goods.length} short` : '';
    case 'bottlenecks': return ok(v) && v > 0 ? `${num(v, 0)} turned away` : '';
    case 'confidence': return ok(v) ? `${num(v, 0)} · ${String(st.band).slice(3)}` : '';
    case 'industry': return ok(st.idleShare) && st.idleShare > 0 ? `${pct(st.idleShare)} idle` : ok(v) ? `${num(v, 0)} levels` : '';
    case 'room':
      if (st.band === 'room:absent') return 'none here';
      if (st.band === 'room:full') return `${num(st.levels ?? 0, 0)}/${num(st.cap ?? 0, 0)} full`;
      return `${num(st.levels ?? 0, 0)}${ok(st.cap) ? `/${num(st.cap, 0)}` : ''} · ${ok(st.ret) ? `${pct(st.ret)} a yr` : DASH}`;
    case 'jobless': return ok(v) ? `${pct(v)} jobless` : '';
    case 'living': return ok(v) ? `SoL ${num(v, 0)}` : '';
    case 'literacy': case 'cottagers': case 'foreign': return ok(v) ? pct(v) : '';
    case 'migration': return ok(v) ? `${v > 0 ? '+' : v < 0 ? MINUS : ''}${pct(Math.abs(v))}` : '';
    case 'workers': return ok(v) ? `${pct(v)}` : '';
    case 'famine': return ok(v) ? `${pct(v)} starving` : typeof st.label === 'string' ? st.label : '';
    case 'weather': return ok(v) ? `${num(v, 2)}×` : '';
    case 'health': return ok(v) ? num(v, 0) : '';
    case 'unrest': return ok(v) && st.band !== 'none' ? `${num(v, 0)}% radical` : '';   // only states in turmoil
    case 'relations': return ok(v) ? `${v > 0 ? '+' : v < 0 ? MINUS : ''}${num(Math.abs(v), 0)}` : st.label === 'you' ? 'you' : '';
    case 'orbits': return st.mark === 'flag' ? 'leader' : ok(v) && st.band !== 'none' ? `leverage ${num(v, 0)}` : '';
    case 'output': return ok(v) ? money(v) : '';
    case 'resources': case 'terrain': return st.label && st.label !== DASH ? String(st.label) : '';
    default: return '';
  }
}

/** Bands that are marks or lines, not a step of the colour scale. */
const SPECIAL = /^(none|ceiling|floor|arrow|sea|rail|below_cost|fail)$/;
const STEP = /^(depth:|lv:|jl-|cheap$|low$|normal$|high$|dear$)/;

/** ordered(reply): the bands are steps of one scale (one ramp, low to high). */
export function ordered(reply) {
  const b = (reply?.legend ?? []).map((e) => String(e.band)).filter((x) => !SPECIAL.test(x));
  return b.filter((x) => STEP.test(x)).length >= 3;
}

export function bandCounts(reply, stateNation = null) {
  const m = new Map();
  if (stateNation) {   // a mode about nations counts nations: a nation's states all wear its colour, so count each owner once
    const seen = new Map();
    (reply?.states ?? []).forEach((st, s) => {
      const b = st?.band ?? 'none', n = stateNation[s];
      if (b === 'none' || !(n >= 0)) return;   // unclaimed land has no nation to count
      if (!seen.has(b)) seen.set(b, new Set());
      seen.get(b).add(n);
    });
    for (const [b, ns] of seen) m.set(b, ns.size);
    return m;
  }
  for (const st of reply?.states ?? []) { const b = st?.band ?? 'none'; m.set(b, (m.get(b) ?? 0) + 1); }
  return m;
}

const lawOpen = open('Open Politics', 'laws', 'laws');
const LENS = {
  political: { q: 'Who owns each state. Click a state to open it; right-click for actions.', list: 'none',
    acts: () => [open('Open Diplomacy', 'diplomacy', 'diplomacy')] },
  relations: { q: 'How each nation feels about you. Hostile neighbours block pacts and trade.', list: 'nations', sort: 'asc',
    acts: () => [open('Open Diplomacy', 'diplomacy', 'diplomacy')] },
  orbits: { q: 'Which Power Bloc each nation belongs to, and how much leverage its leader holds over it.', list: 'nations', sort: 'desc',
    acts: () => [open('Open Diplomacy', 'diplomacy', 'diplomacy')] },
  terrain: { q: 'What land each state has: it decides what can be farmed or mined.', list: 'none',
    acts: () => [open('Construction', 'crane', 'planner')] },
  resources: { q: 'Which mines and plantations each state can hold: they can only go where the land allows.', list: 'mine', order: 'most first',
    rowAct: (env, st, sid) => ({ label: 'Build', icon: 'crane', screen: 'planner', args: { state: sid }, title: `Pick a building to construct in ${nm(env.tables, 'states', sid)}` }),
    acts: () => [open('Construction', 'crane', 'planner')] },
  weather: { q: 'How this year’s harvest compares with a normal year.', list: 'mine', sort: 'asc',
    acts: () => [open('Food security', 'grain', 'population', { tab: 'food' })] },
  prices: { q: 'Where the good is cheap or dear. Dear means short: supply it or build its makers.', list: 'mine', sort: 'desc',
    rowAct: (env, st, sid) => (st.band === 'high' || st.band === 'dear' || st.mark === 'ceiling') && env.good
      ? { label: 'Guarantee', icon: 'shield', order: orderArgs('guarantee', sid, env.good), title: `The treasury keeps ${env.goodName ?? env.good} coming into ${nm(env.tables, 'states', sid)} for 26 weeks` } : null,
    acts: (env) => {
      const out = env.good ? [open(`Open ${env.goodName ?? env.good}`, `g-${env.good}`, 'good', { good: env.good })] : [];
      const t = env.good ? stapleBuilding(env.tables, env.good) : null;
      if (t) out.push(open(`Build ${nm(env.tables, 'buildings', t)}`, 'crane', 'planner', { type: t }, `Where a ${nm(env.tables, 'buildings', t)} would pay best`));
      return out;
    } },
  freight: { q: 'What moving goods costs in each state. Dear freight makes everything dearer.', list: 'mine', sort: 'desc',
    acts: (env) => [open('Open Freight', 'wagon', 'freight'), build('Build railway', 'railway')] },
  bottlenecks: { q: 'Where goods are turned away for lack of freight, and what to build.', list: 'none',
    acts: () => [open('Open Freight', 'wagon', 'freight')] },
  shortages: { q: 'Where goods ran out this week. Food or fuel short means hunger and cold.', list: 'mine', sort: 'desc', empty: 'No good ran out in your states this week.',
    rowAct: (env, st, sid) => {
      const g = [...(st.goods ?? [])].sort((a, b) => (b.vital ? 1 : 0) - (a.vital ? 1 : 0) || (a.fill ?? 1) - (b.fill ?? 1))[0]?.good;
      return g ? { label: `Guarantee ${nm(env.tables, 'goods', g)}`, icon: 'shield', order: orderArgs('guarantee', sid, g), title: `The treasury keeps ${nm(env.tables, 'goods', g)} coming into ${nm(env.tables, 'states', sid)} for 26 weeks` } : null;
    },
    acts: () => [open('Open Market', 'market', 'market')] },
  flows: { q: 'The biggest trade routes: arrow width is the value carried.', list: 'none',
    acts: () => [open('Open Trade', 'trade', 'trade')] },
  confidence: { q: 'Each nation’s credit phase. Panic and depression stop lending.', list: 'nations', sort: 'asc',
    acts: () => [open('Open Budget', 'money', 'money')] },
  foreign: { q: 'How much of each state’s industry foreigners own.', list: 'mine', sort: 'desc',
    acts: () => [open('Open Budget', 'money', 'money')] },
  output: { q: 'Where your goods are made: value made this week at local prices.', list: 'mine', sort: 'desc',
    acts: () => [open('Buildings', 'building', 'building')] },
  industry: { q: 'Where your industry stands, and where it sits idle.', list: 'mine', sort: 'desc',
    acts: () => [open('Buildings', 'building', 'building')] },
  room: { q: 'Where this building pays best and has room to grow.', list: 'mine', sort: 'desc',
    rowAct: (env, st, sid) => (env.type && st.room > 0 && (st.band === 'room:up' || st.band === 'room:mid') ? { label: 'Build', icon: 'crane', build: { type: env.type, state: sid }, title: `Queue one level in ${nm(env.tables, 'states', sid)}` } : null),
    acts: (env) => (env.type ? [open('Plan it', 'crane', 'planner', { type: env.type })] : [open('Pick a building', 'building', 'building')]) },
  railways: { q: 'Your railway lines and the traffic they carry.', list: 'none',
    acts: () => [build('Build railway', 'railway'), open('Open Freight', 'wagon', 'freight')] },
  living: { q: 'How well people live. Falling below expectations can turn people radical. Check Food Security for starvation.', list: 'mine', sort: 'asc',
    acts: () => [open('Open Population', 'people', 'population')] },
  wages: { q: 'What this profession earns against the continent.', list: 'mine', sort: 'asc',
    acts: () => [open('Open Workforce', 'worker', 'workforce')] },
  jobless: { q: 'Where wage workers have no job. Build where idle hands are.', list: 'mine', sort: 'desc',
    rowAct: (env, st, sid) => (st.band !== 'jl-ok' ? { label: 'Build', icon: 'crane', screen: 'planner', args: { state: sid }, title: `Pick a building to construct in ${nm(env.tables, 'states', sid)}: it hires from here` } : null),
    acts: () => [open('Open Workforce', 'worker', 'workforce')] },
  workers: { q: 'The biggest profession in each state.', list: 'mine', sort: 'desc',
    acts: () => [open('Open Workforce', 'worker', 'workforce')] },
  literacy: { q: 'Who can read. The Schools institution raises it; skilled jobs need it.', list: 'mine', sort: 'asc',
    rowAct: (env, st, sid) => ({ label: 'Schools', icon: 'book', screen: 'money', args: { tab: 'budget', highlight: 'schools' }, title: `Raise the Schools institution's level: it costs Bureaucracy, and raises literacy in every state, ${nm(env.tables, 'states', sid)} included` }),
    acts: () => [open('Open Schools institution', 'book', 'money', { tab: 'budget', highlight: 'schools' })] },
  cottagers: { q: 'How much of the farm population is still peasants. The land law decides who may leave.', list: 'mine', sort: 'desc',
    acts: () => [lawOpen] },
  migration: { q: 'Where people are arriving and leaving.', list: 'mine', sort: 'asc',
    acts: () => [open('Open Population', 'people', 'population')] },
  health: { q: 'Disease pressure from crowding and slums. Housing and food lower it.', list: 'mine', sort: 'desc',
    rowAct: (env, st, sid) => (st.band !== 'jl-ok' ? { label: 'Tenements', icon: 'crane', build: { type: 'tenements', state: sid }, title: `Queue tenements in ${nm(env.tables, 'states', sid)}: housing takes people out of slums` } : null),
    acts: () => [open('Open Population', 'people', 'population')] },
  famine: { q: 'Who is starving (food security under 40%). A famine: 35% starving and 15% severely; people die and flee.', list: 'mine', sort: 'desc',
    acts: () => [open('Food security', 'grain', 'population', { tab: 'food' })] },
  unrest: { q: 'States in turmoil: a quarter or more of the people radical. Taxes are wasted, building slows, migrants stay away.', list: 'mine', sort: 'desc',
    rowAct: (env, st, sid) => (st.band !== 'none' ? { label: 'Why?', icon: 'why', why: `explain:unrest:${sid}`, title: 'What turned people radical here' } : null),
    acts: () => [open('Radicals and Loyalists', 'unrest', 'radicals'), lawOpen] },
};
export { LENS };

/** sortKey(reply, st): the number a lens ranks by. */
function sortKey(reply, st) {
  if (reply.id === 'shortages') return (st.goods ?? []).reduce((a, g) => a + (g.vital ? 10 : 1) + (1 - (g.fill ?? 1)), 0);
  if (reply.id === 'prices' || reply.id === 'wages') return st.pct;
  if (reply.id === 'industry') return (st.idleShare ?? 0) * 1e6 + (st.v ?? 0);
  if (reply.id === 'room') return st.room > 0 ? st.ret ?? -1 : -2;
  return st.v;
}

export function rankRows(reply, env) {
  const spec = LENS[reply?.id];
  if (!spec || spec.list === 'none' || reply.locked) return [];
  const states = reply.states ?? [];
  let rows = states.map((st, s) => ({ s, st, sid: env.stateIds?.[s], n: env.stateNation?.[s] }))
    .filter((r) => r.st && r.sid != null && ok(sortKey(reply, r.st)));
  if (spec.list === 'mine') rows = rows.filter((r) => r.n === env.me);
  if (spec.list === 'nations') {
    const seen = new Set();
    rows = rows.filter((r) => r.n >= 0 && r.n !== env.me && !seen.has(r.n) && seen.add(r.n));
  }
  if (reply.id === 'shortages') rows = rows.filter((r) => r.st.goods?.length);
  if (reply.id === 'room' || reply.id === 'unrest') rows = rows.filter((r) => r.st.band !== 'none');   // unrest: only states in turmoil (V3 state status)
  const k = (r) => sortKey(reply, r.st);
  rows.sort((a, b) => (spec.sort === 'asc' ? k(a) - k(b) : k(b) - k(a)));
  return rows.map((r) => ({ ...r, name: spec.list === 'nations' ? env.nationNames?.[r.n] ?? env.nationIds?.[r.n] ?? '' : env.stateNames?.[r.s] ?? r.sid, text: valueText(reply, r.st) }))
    .filter((r) => r.text);   // a state with nothing to say here is not listed
}

/** actHtml(a): a lens button; opens a screen, queues a build, places an order or asks Why?. */
export function actHtml(a, cls = 'lc-act') {
  if (!a) return '';
  const t = a.title ? ` title="${esc(a.title)}"` : '';
  const body = `${icon(a.icon)}<span>${esc(a.label)}</span>`;
  if (a.build) return `<button type="button" class="${cls}" data-build-direct="${esc(JSON.stringify(a.build))}"${t}>${body}</button>`;
  if (a.order) return `<button type="button" class="${cls}" data-order='${esc(JSON.stringify(a.order))}'${t}>${body}</button>`;
  if (a.why) return `<button type="button" class="${cls}" data-lc-why="${esc(a.why)}"${t}>${body}</button>`;
  return `<button type="button" class="${cls}" data-open="${esc(a.screen)}"${a.args ? ` data-args='${esc(JSON.stringify(a.args))}'` : ''}${t}>${body}</button>`;
}

/** keyHtml(reply, entries, nationColour, stateNation): ordered bands as one ramp (low → high), the rest as rows; every band with how many
 *  states wear it, or how many nations in a mode about nations (its card lists nations); a last line says which. */
export function keyHtml(reply, entries, nationColour = [], stateNation = null) {
  const perNation = LENS[reply?.id]?.list === 'nations' && !!stateNation;
  const unit = perNation ? 'nation' : 'state';
  const units = (n) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  const foot = `<div class="lc-unit">Numbers: ${perNation ? 'nations' : 'states'} in each colour</div>`;
  if (reply?.id === 'flows' || reply?.id === 'railways') entries = entries.filter((e) => e.band !== 'none');   // line modes: states carry no colour
  const counts = bandCounts(reply, perNation ? stateNation : null);
  const cnt = (b) => counts.get(b) ?? 0;
  const sw = (b) => `background:${esc(bandFill(b, nationColour))}`;
  if (ordered(reply)) {
    const steps = entries.filter((e) => STEP.test(e.band));   // only the scale's own steps; a category (your states, no data) is a row below
    const rest = entries.filter((e) => !steps.includes(e));
    const ramp = `<div class="lc-ramp" role="list">${steps.map((e) => `<div class="lc-step${cnt(e.band) ? '' : ' zero'}" role="listitem" data-band="${esc(e.band)}" title="${esc(`${e.word}: ${units(cnt(e.band))}`)}">`
      + `<i style="${sw(e.band)}">${cnt(e.band) || ''}</i>${stepWords(e.word)}</div>`).join('')}</div>`;
    return ramp + rest.map((e) => keyRow(e, cnt(e.band), nationColour)).join('') + foot;
  }
  return `<div class="lc-cats">${entries.map((e) => keyRow(e, cnt(e.band), nationColour)).join('')}</div>${foot}`;
}
/** stepWords('low (0.75–0.9×)') -> the word, then its range in small type. */
function stepWords(w) {
  const m = /^(.*?)\s*\((.*)\)$/.exec(String(w));
  return m ? `<span>${esc(m[1])}<small>${esc(m[2])}</small></span>` : `<span>${esc(w)}</span>`;
}
function keyRow(e, n, nationColour) {
  const pat = e.band === 'ceiling' ? ' lg-hatch' : e.band === 'floor' ? ' lg-dots' : /^(arrow|sea|rail|below_cost|fail)$/.test(e.band) ? ' lg-line' : '';
  const style = pat ? '' : ` style="background:${esc(bandFill(e.band, nationColour))}"`;
  return `<div class="lc-k" data-band="${esc(e.band)}"><span class="lg-sw${pat}"${style} aria-hidden="true"></span>${e.icon ? icon(e.icon, { size: 14 }) : `<b class="lg-g">${esc(e.glyph ?? '')}</b>`}<span class="w">${esc(e.word)}</span>${n ? `<b class="n">${n}</b>` : ''}</div>`;
}

export function lensCardHtml(reply, env) {
  const spec = LENS[env.overlay] ?? { q: '', list: 'none', acts: () => [] };
  const head = `<header class="lc-h">${icon(env.icon ?? 'map', { size: 22 })}<div class="lc-t"><b>${esc(env.name ?? '')}${env.goodName && env.overlay === 'prices' ? `: ${esc(env.goodName)}` : env.typeName ? `: ${esc(env.typeName)}` : ''}</b>`
    + `<span>${esc(spec.q)}</span></div>`
    + `<button type="button" class="lc-x" data-grp="1" title="Choose another map mode">${icon('map', { size: 16 })}<span>Modes</span></button>`
    + (env.overlay !== 'political' ? `<button type="button" class="lc-x" data-ov="political" title="Back to the political map" aria-label="Close the map mode">${icon('cross', { size: 14 })}</button>` : '')
    + '</header>';
  if (!reply) return `<div class="lc">${head}<div class="lc-note">${icon('timer')}Loading the map mode…</div></div>`;
  if (reply.locked) return `<div class="lc">${head}<div class="lc-note">${icon('lock', { label: 'locked' })}${esc(reply.note ?? 'Not yet')}</div></div>`;
  const controls = env.controls ? `<div class="lc-c">${env.controls}</div>` : '';
  const summary = env.summary ? `<div class="lc-s">${env.summary}</div>` : '';
  const key = env.key ? `<section class="lc-key" aria-label="key"><div class="lc-cmp">${esc(reply.compare ?? '')}</div>${env.key}</section>` : '';
  const rows = rankRows(reply, env);
  const word = spec.list === 'nations' ? 'Nations' : 'Your states';
  const order = spec.order ?? (spec.sort === 'asc' ? 'lowest first' : 'highest first');
  const list = spec.list === 'none' ? '' : `<section class="lc-list" aria-label="${esc(word)}"><div class="lc-lh">${esc(word)} <small>${esc(rows.length ? order : '')}</small></div>`
    + (rows.length ? rows.slice(0, ROWS).map((r) => `<div class="lc-r" data-lc-state="${esc(r.sid)}" data-s="${r.s}"${spec.list === 'nations' ? ` data-lc-nation="${esc(env.nationIds?.[r.n] ?? '')}"` : ''} tabindex="0" role="button" title="${esc(spec.list === 'nations' ? `Open ${r.name}` : `Open ${r.name}`)}">`
      + `<span class="lg-sw" style="background:${esc(bandFill(r.st.band, env.nationColour))}" aria-hidden="true"></span><span class="lc-rb"><span class="nm">${esc(r.name)}</span><span class="v">${esc(r.text || DASH)}</span></span>`
      + `${spec.rowAct ? actHtml(spec.rowAct(env, r.st, r.sid), 'lc-ra') : ''}</div>`).join('')
      + (rows.length > ROWS ? `<div class="lc-more">and ${rows.length - ROWS} more: hover the map for each</div>` : '')
      : `<div class="lc-more">${esc(spec.empty ?? (spec.list === 'nations' ? 'No other nations to show.' : 'Nothing to show in your states.'))}</div>`) + '</section>';
  const acts = (spec.acts?.(env) ?? []).map((a) => actHtml(a)).join('');
  const note = reply.note && reply.id !== 'prices' ? `<div class="lc-note">${icon('info')}${esc(reply.note)}</div>` : '';
  return `<div class="lc">${head}${controls}${summary}${key}${env.extra ?? ''}${list}${note}${acts ? `<footer class="lc-f">${acts}</footer>` : ''}</div>`;
}
