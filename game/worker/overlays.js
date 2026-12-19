// Map overlays (P9 U1; specs/P9-screens.md s.9). Read-only on the world; numbers from world fields and exported
// core helpers only (P9 R2). Answered through `detail { what: 'overlay', id, args }`.
//
//   OVERLAYS                         the 24 overlays in 7 groups (UI s.3.1; Spheres -> Orbits), with `data` = has data now
//   overlay(env, id, args) -> { id, group, compare, header, legend: [{ band, word, icon }], states: [{ v, band, label, mark }],
//                               arrows?, legs?, note?, locked? }
//   bandOf(r) -> 'cheap'|'low'|'normal'|'high'|'dear' (same left-closed boundaries as ui/kit/fmt.js band())

import { fxRate } from '../core/trade/tariffs.js';
import { listServices, openCap } from '../core/state.js';
import { MODE, MODE_IDS, HELD } from '../core/trade/legs.js';
import { recipeOf } from '../core/production.js';
import { limitRoom, queuedLevels } from '../core/finance/investment.js';
import { railNet } from '../core/trade/rail.js';
import { isRegionEnd } from '../core/trade/traders.js';
import { PHASE_IDS } from '../core/finance/banks.js';
import { spreadOf } from './snapshot.js';
import { labourParams, lamOfWl, BASKET_WL } from '../core/labour/params.js';
import { workers, joblessOf } from '../core/labour/market.js';
import * as people from '../core/people.js';
import { COL as PCOL, NCOL_MONTH, POP } from '../core/pop/params.js';
import { DIPLO, UNREST } from '../core/politics/consts.js';
import { turmoilLevel } from '../core/politics/unrest.js';
import { eventsOff } from '../core/stages/politics.js';
import { investorView } from './build-plan.js';
import { stateStarvation } from '../core/pop/starve.js';
import { LIMIT } from '../core/map/land.js';

/** [id, group, player name, phase that fills it (null = data now)] in menu order; V cycles inside a group. */
const LIST = [
  ['political', 'nation', 'Political', null], ['relations', 'nation', 'Relations', null], ['orbits', 'nation', 'Power Blocs', null],
  ['terrain', 'land', 'Terrain', null], ['resources', 'land', 'Resources', null], ['weather', 'land', 'Weather and harvest', null],
  ['prices', 'market', 'Prices', null], ['freight', 'market', 'Freight', null], ['bottlenecks', 'market', 'Freight bottlenecks', null], ['shortages', 'market', 'Shortages', null], ['flows', 'market', 'Flows', null],
  ['confidence', 'money', 'Confidence', null], ['foreign', 'money', 'Foreign capital', null],
  ['output', 'economy', 'Output', null], ['industry', 'economy', 'Industry', null], ['room', 'economy', 'Room and return', null], ['railways', 'economy', 'Railways', null],
  ['living', 'people', 'Standard of Living', null], ['wages', 'people', 'Wages', null], ['jobless', 'people', 'Unemployment', null],
  ['workers', 'people', 'Workers', null], ['literacy', 'people', 'Literacy', null], ['cottagers', 'people', 'Peasant share', null],
  ['migration', 'people', 'Migration', null], ['health', 'people', 'Health and housing', null], ['famine', 'people', 'Famine', null],
  ['unrest', 'politics', 'Turmoil', null],
];
export const OVERLAY_GROUPS = Object.freeze(['nation', 'land', 'market', 'money', 'economy', 'people', 'politics']);
export const OVERLAYS = Object.freeze(LIST.map(([id, group, name, phase]) => Object.freeze({ id, group, name, phase, data: phase == null })));

/** Price band of a ratio r = price ÷ reference (s.6 band(); boundaries left-closed). */
export function bandOf(r) {
  if (!Number.isFinite(r)) return 'none';
  return r < 0.75 ? 'cheap' : r < 0.9 ? 'low' : r < 1.15 ? 'normal' : r < 1.3 ? 'high' : 'dear';
}
const PX_LEGEND = [
  { band: 'cheap', word: 'cheap (under 0.75×)', icon: '▼' }, { band: 'low', word: 'low (0.75–0.9×)', icon: '▼' },
  { band: 'normal', word: 'normal (0.9–1.15×)', icon: '·' }, { band: 'high', word: 'high (1.15–1.3×)', icon: '▲' },
  { band: 'dear', word: 'dear (1.3× and up)', icon: '▲' }, { band: 'none', word: 'no market', icon: '—' },
  { band: 'ceiling', word: 'rationed: hatching + lid', icon: 'lid' }, { band: 'floor', word: 'glut: dots + pallet', icon: 'pallet' },
];

const goodIdx = (t, g) => {
  if (g == null) return 0;
  if (/^\d+$/.test(String(g))) return Number(g);
  const i = t.goods.index.get(g);
  if (i == null) throw new Error(`overlay: unknown good "${g}"`);
  return i;
};

/** median(sorted) -> middle value (odd) or mean of the two middle values (even) (s.9.2). */
export function median(v) {
  const k = v.length >> 1;
  return v.length % 2 ? v[k] : (v[k - 1] + v[k]) / 2;
}

function prices(env, args) {
  const { sim, me } = env, w = sim.world, t = sim.tables, nS = w.dims.nStates, nG = w.dims.nGoods;
  const g = goodIdx(t, args.good), ref = args.ref === 'capital' ? 'capital' : 'median';
  const m = w.markets;
  const conv = new Array(nS).fill(null);
  const inM = [];
  // P10 final check: before the first week clears (a new game or a tutorial at week 0) supply and demand are all 0, so
  // every state read "no market"; until then a state with a price counts as a market.
  let cleared = false;
  for (let i = 0; i < nS * nG && !cleared; i++) cleared = m.supply[i] + m.demand[i] > 0;   // any good, any state
  for (let s = 0; s < nS; s++) {
    const i = s * nG + g;
    if (cleared ? !(m.supply[i] + m.demand[i] > 0) : !(m.price[i] > 0)) continue;
    conv[s] = m.price[i] * fxRate(w, w.states.nation[s], me);   // in the player's money
    inM.push(conv[s]);
  }
  const sorted = inM.slice().sort((a, b) => a - b);
  const med = sorted.length ? median(sorted) : null;
  let refValue = med, usedRef = ref, note = null;
  if (ref === 'capital') {
    const capS = t.states.index.get(t.nations.rows[me]?.capital) ?? -1;
    if (capS >= 0 && conv[capS] != null) refValue = conv[capS];
    else { usedRef = 'median'; note = 'Your capital has no market for this good: compared with the continent median.'; }
  }
  const states = [];
  for (let s = 0; s < nS; s++) {
    if (conv[s] == null || !(refValue > 0)) { states.push({ v: null, band: 'none', label: '—', mark: null, note: 'no market' }); continue; }
    const r = conv[s] / refValue, b = m.band[s * nG + g];
    states.push({ v: conv[s], r, band: bandOf(r), label: conv[s], pct: r - 1,
      mark: b > 0 ? 'ceiling' : b < 0 ? 'floor' : null, foreign: w.states.nation[s] !== me });
  }
  const gid = t.goods.rows[g].id;
  const sp = spreadOf(sim)[gid] ?? null;
  const k = sp && sp.min > 0 ? sp.max / sp.min : null;
  const old = env.hist?.yearSpread(gid) ?? [];
  const year = (w.startYear ?? 1836) + Math.floor(w.week / 52);
  const k0row = old.find((x) => x.year === year - 10) ?? null;
  return { id: 'prices', group: 'market', good: gid, ref: usedRef, median: med, reference: refValue, note,
    compare: usedRef === 'median' ? 'Against the continent median this week' : 'Against your capital',
    header: { good: gid, median: med, spread: k, spread0: k0row && k0row.min > 0 ? k0row.max / k0row.min : null, year0: k0row ? year - 10 : null,
      converted: states.some((x) => x.foreign) ? 'converted at today\'s rates' : null },
    legend: PX_LEGEND, states, explain: (s) => `price:${t.states.rows[s].id}:${gid}` };
}

function political(env) {
  const { sim } = env, w = sim.world, t = sim.tables;
  const states = [];
  for (let s = 0; s < w.dims.nStates; s++) {
    const n = w.states.nation[s];
    states.push({ v: n, band: n >= 0 ? `nation:${n}` : 'none', label: t.states.rows[s].name ?? t.states.rows[s].id,
      mark: n >= 0 && t.nations.rows[n]?.capital === t.states.rows[s].id ? 'flag' : null });
  }
  return { id: 'political', group: 'nation', compare: 'Who owns each state',
    legend: t.nations.rows.map((r, n) => ({ band: `nation:${n}`, word: r.name ?? r.id, icon: 'flag' })), states };
}

function terrain(env) {
  const { sim } = env, t = sim.tables;
  const states = t.states.rows.map((r) => ({ v: r.terrain ?? null, band: r.terrain ? `terrain:${r.terrain}` : 'none', label: r.terrain ?? '—', mark: null }));
  const kinds = [...new Set(states.map((x) => x.v).filter(Boolean))];
  return { id: 'terrain', group: 'land', compare: 'Terrain of each state',
    legend: kinds.length ? kinds.map((k) => ({ band: `terrain:${k}`, word: k, icon: `terrain-${k}` })) : [{ band: 'none', word: 'no terrain on this map', icon: '—' }],
    states, note: kinds.length ? null : 'This map has no terrain column.' };
}

function resources(env) {
  const { sim } = env, t = sim.tables;
  const states = t.states.rows.map((r) => {
    // deposits come as a list of { good, known, ... } (Aurelith) or a { good: amount } map; plantation crops and buildings only this state may hold
    const dep = r.deposits ?? r.resources ?? null;
    const list = Array.isArray(dep) ? dep.filter((d) => (d.known ?? d.total ?? d.reserve ?? 0) > 0).map((d) => [d.good, d.known ?? d.total ?? d.reserve])
      : dep && typeof dep === 'object' ? Object.entries(dep).filter(([, v]) => v > 0) : [];
    const crops = Array.isArray(r.crops) ? r.crops : [];
    const allowed = Array.isArray(r.allowed) ? r.allowed : [];
    // a deposit by its good's name; a crop by the building it lets the state hold (the crop key is a land kind, not a good: pasture is a Stock run)
    const gName = (g) => t.goods?.rows?.find((x) => x.id === g)?.name ?? g;
    const cName = (c) => t.goods?.rows?.find((x) => x.id === c)?.name ?? t.buildings?.rows?.find((b) => LIMIT[b.id]?.[2] === c)?.name ?? null;
    const mines = [...list.map(([g]) => gName(g)), ...allowed], farms = crops.map(cName).filter(Boolean);   // a crop no building grows yet is nothing to build
    return { v: list.length + crops.length + allowed.length, band: list.length || allowed.length ? 'raw' : crops.length ? 'crops' : 'none',
      label: [mines.join(', '), farms.join(', ')].filter(Boolean).join(' · ') || '—', mark: null, deposits: Object.fromEntries(list), crops, allowed };
  });
  return { id: 'resources', group: 'land', compare: 'What each state can hold',
    legend: [{ band: 'raw', word: 'has mines', icon: 'g-raw' }, { band: 'crops', word: 'crops only', icon: 'grain' }, { band: 'none', word: 'neither', icon: '—' }], states };
}

function freight(env, args) {
  const { sim } = env, w = sim.world, t = sim.tables, svc = listServices(t), nK = svc.length;
  const want = args.service ?? 'haulage';
  const k = svc.findIndex((r) => r.id === want);
  if (k < 0) throw new Error(`overlay freight: unknown service "${want}" (haulage, railfreight, shipping)`);
  const sv = w.services, states = [];
  let lo = Infinity, hi = -Infinity;
  for (let s = 0; s < w.dims.nStates; s++) { const p = sv.price[s * nK + k]; lo = Math.min(lo, p); hi = Math.max(hi, p); }
  for (let s = 0; s < w.dims.nStates; s++) {
    const i = s * nK + k, p = sv.price[i];
    const depth = hi > lo ? (p - lo) / (hi - lo) : 0.5;
    states.push({ v: p, depth, band: `depth:${Math.min(4, Math.floor(depth * 5))}`, label: p, mark: sv.band[i] < 0 ? 'below_cost' : null });
  }
  const legs = [];
  const L = w.legs, NM = MODE_IDS.length;
  if (L) {
    const rows = t.legs?.rows ?? [];
    rows.forEach((r, l) => {
      let used = 0; const modes = [];
      for (const m of [MODE.ROAD, MODE.RIVER, MODE.CANAL, MODE.RAIL]) { const u = L.used[l * NM + m]; used += u; if (u > 0) modes.push(MODE_IDS[m]); }
      legs.push({ i: l, from: t.states.index.get(r.from), to: t.states.index.get(r.to), used, modes, closed: L.closed[l] });
    });
  }
  return { id: 'freight', group: 'market', service: want, compare: `${svc[k].name ?? want} price in each state (light = cheap, dark = dear)`,
    legend: [{ band: 'depth:0', word: 'cheapest', icon: 'coin' }, { band: 'depth:4', word: 'dearest', icon: 'coin' },
      { band: 'below_cost', word: 'running below cost', icon: 'warning' }], states, legs };
}

/** Freight bottleneck kinds (legs.HELD slots): what is short, and the building that adds it. */
const BN = [
  { kind: 'haulage', word: 'Haulage short', build: 'wagonyard' },
  { kind: 'railfreight', word: 'Rail freight short', build: 'railway' },
  { kind: 'shipping', word: 'Shipping short', build: 'port' },
  { kind: 'port', word: 'Port full', build: 'port' },
];

/**
 * bottlenecks(env): where freight turns goods away and how many levels would fix it, recent average a week.
 * Per state and kind: goods held back (world.legs.held); for haulage / rail freight / shipping the freight points wanted
 * but not sold (world.legs.shortPts) over one level's output (the method used there, else the type's default); for a
 * coast with no port, one level. Levels that stand idle (built, not open) are counted:
 * staffing them comes before building. states[s].needs, the top need as the label; list = every need, most goods first.
 * legs: river / canal / rail legs over capacity (world.legs.over), the rest sent by road.
 */
function bottlenecks(env) {
  const { sim } = env, w = sim.world, t = sim.tables, nS = w.dims.nStates, L = w.legs;
  const held = L?.held, sp = L?.shortPts, N = HELD.N, me = Number.isInteger(env.me) && env.me >= 0 ? env.me : null;
  const bName = (id) => t.buildings?.rows?.[t.buildings.index?.get(id)]?.name ?? id;
  const svc = listServices(t);
  // one level's output of each freight service, per state (a building of the type there, else the type's default method)
  const perLevel = (s, j) => {
    const k = svc.findIndex((r) => r.id === BN[j].kind);
    let best = 0;
    for (const b of w.buildings) {
      if (b.state !== s || b.type !== BN[j].build) continue;
      const o = recipeOf(t, b).outputs.find((x) => x.item.kind === 'service' && x.item.idx === k);
      if (o && o.perCap > best) best = o.perCap;
    }
    if (!(best > 0)) {
      const o = recipeOf(t, { type: BN[j].build }).outputs.find((x) => x.item.kind === 'service' && x.item.idx === k);
      best = o?.perCap ?? 0;
    }
    return best;
  };
  const idleOf = (s, type) => {
    let idle = 0;
    for (const b of w.buildings) if (b.state === s && b.type === type && !b.closed) idle += Math.max(0, (b.levels ?? 0) - openCap(b));
    return Math.floor(idle + 1e-6);
  };
  // levels already coming (sites under construction, the government queue): they count against the need, so a Build
  // click shows at once next week and is not ordered twice
  const coming = new Map();
  const add = (s, type, n) => { const k = `${s}:${type}`; coming.set(k, (coming.get(k) ?? 0) + n); };
  for (const x of w.sites ?? []) if (x && !x.done && !x.abandoned && !x.retool) add(x.state, x.type, x.size || 0);
  for (const q of w.fiscal?.queue ?? []) add(q.state, q.type, q.size || 0);
  const states = [], list = [];
  for (let s = 0; s < nS; s++) {
    const needs = [];
    if (held) for (let j = 0; j < N; j++) {
      const goods = held[s * N + j];
      if (!(goods >= 0.5)) continue;
      let short = 0, levels = 0;
      if (j === HELD.port) { short = goods; levels = 1; }   // goods sent where no port stands
      else {
        short = sp ? sp[s * 3 + j] : 0;
        const per = perLevel(s, j);
        levels = per > 0 ? Math.max(1, Math.ceil(short / per)) : 1;
      }
      const idle = idleOf(s, BN[j].build);
      const already = coming.get(`${s}:${BN[j].build}`) ?? 0, want = levels;
      levels = Math.max(0, want - already);
      // the state's level limit (resources, coast): what an order can really get; the rest is no room
      const rx = { world: w, tables: t }, lr = limitRoom(rx, s, BN[j].build);
      const room = lr === Infinity ? Infinity : Math.max(0, Math.floor(lr - queuedLevels(rx, s, BN[j].build) + 1e-9));
      const blocked = Math.max(0, levels - room);
      levels = Math.min(levels, room);
      const n = { state: t.states.rows[s].id, name: t.states.rows[s].name ?? t.states.rows[s].id, s, kind: BN[j].kind, word: BN[j].word, build: BN[j].build, buildName: bName(BN[j].build),
        goods, short, levels, want, coming: already, blocked, room: room === Infinity ? null : room, idle, mine: me != null && w.states.nation[s] === me };
      needs.push(n); list.push(n);
    }
    needs.sort((a, b) => b.goods - a.goods);
    const goods = needs.reduce((x, n) => x + n.goods, 0);
    const note = needs.length ? needs.map((n) => `${n.word}: ${Math.round(n.goods)} goods a week turned away`
      + (n.kind !== 'port' && n.short >= 0.5 ? ` (${Math.round(n.short)} ${n.kind === 'haulage' ? 'haulage' : n.kind === 'railfreight' ? 'rail freight' : 'shipping'} a week short)` : '')
      + (n.levels === 0 ? (n.blocked > 0 ? ` → no room for more ${n.buildName} levels here` : ` → enough ${n.buildName} levels are coming (${n.coming} being built or queued)`) : ` → build ${n.levels} more ${n.buildName} level${n.levels === 1 ? '' : 's'}${n.coming > 0 ? ` (${n.coming} already coming)` : ''}`)
      + `${n.blocked > 0 ? `; ${n.blocked} more would be needed but ${n.buildName} has no room left in this state (level limit)` : ''}`
      + `${n.idle > 0 ? ` (first staff the ${n.idle} idle level${n.idle === 1 ? '' : 's'})` : ''}`).join('\n') : 'no goods turned away';
    states.push({ v: goods, band: 'none', label: needs[0] ? (needs[0].levels > 0 ? `+${needs[0].levels} ${needs[0].buildName}` : needs[0].blocked > 0 ? `${needs[0].buildName}: no room` : `${needs[0].buildName} coming`) : '', mark: null, note, needs });
  }
  const top = Math.max(0, ...states.map((x) => x.v));
  for (const x of states) if (x.v >= 0.5) x.band = x.v >= top / 3 ? 'jl-neg' : 'jl-warn';
  list.sort((a, b) => b.goods - a.goods);
  // the player's own states are the ones they can build in: list those (all states when no nation is played)
  const own = me == null ? list : list.filter((n) => n.mine), foreign = list.length - own.length;
  const legs = [];
  if (L?.over) {
    const NM = MODE_IDS.length, rows = t.legs?.rows ?? [];
    rows.forEach((r, l) => {
      let over = 0; const modes = [];
      for (const m of [MODE.RIVER, MODE.CANAL, MODE.RAIL]) { const o = L.over[l * NM + m]; if (o > 0) { over += o; modes.push(MODE_IDS[m]); } }
      if (over > 0) legs.push({ i: l, from: t.states.index.get(r.from), to: t.states.index.get(r.to), used: over, modes, closed: L.closed[l] });
    });
  }
  return { id: 'bottlenecks', group: 'market', compare: 'Goods turned away for lack of freight (a week, recent average), and the levels to build',
    legend: [{ band: 'jl-neg', word: 'many goods turned away', icon: 'warning' }, { band: 'jl-warn', word: 'some goods turned away', icon: 'wagon' },
      { band: 'none', word: 'none turned away', icon: '—' }, { band: 'rail', word: 'orange line: river, canal or rail full, the rest goes by road', icon: 'rail' }],
    freeFreight: w.trade?.freeFreight === true,   // debug switch (legs.freeFreight; the Freight screen shows it)
    eventsOff: w.politics ? eventsOff(w.politics) : null,   // debug switch (debug_political_events; null: no politics)
    states, legs, list: own.slice(0, 12).map(({ s, ...n }) => n), listTotal: own.length, foreign,
    note: own.length ? (foreign ? `${foreign} more in other nations' states (not listed: you cannot build there).` : null)
      : list.length ? 'None of your states turns goods away; other nations\' states do.' : 'No goods turned away for lack of freight.' };
}

function shortages(env) {
  const { sim } = env, w = sim.world, t = sim.tables, nG = w.dims.nGoods, m = w.markets;
  const held = new Set((w.invest?.held ?? []).filter(Boolean).filter((h) => h.why === 'shortage' || h.because === 'shortage').map((h) => h.good));
  const states = [];
  for (let s = 0; s < w.dims.nStates; s++) {
    const short = [];
    for (let g = 0; g < nG; g++) {
      const i = s * nG + g;
      if (m.band[i] > 0) {
        const row = t.goods.rows[g];
        short.push({ good: row.id, fill: m.fill[i], vital: row.need === 'staple' || row.need === 'energy', hardHat: held.has(row.id) });
      }
    }
    states.push({ v: short.length, band: short.some((x) => x.vital) ? 'vital' : short.length ? 'short' : 'none',
      label: short.length ? short.map((x) => x.good).join(', ') : '—', mark: short.length ? 'lid' : null, goods: short });
  }
  return { id: 'shortages', group: 'market', compare: 'Goods rationed (every stock in the state empty)',
    legend: [{ band: 'short', word: 'short: good icon + fill %', icon: 'lid' }, { band: 'vital', word: 'food or fuel short', icon: 'warning' },
      { band: 'none', word: 'nothing short', icon: '—' }], states };
}

function flows(env) {
  const { sim } = env, w = sim.world, t = sim.tables, nG = w.dims.nGoods;
  const arrows = [];
  for (const r of w.trade?.routes ?? []) {
    if (!(r.flow > 0) || r.blocked) continue;
    const dstP = isRegionEnd(r.dst) ? null : w.markets.price[r.dst * nG + r.good];
    arrows.push({ key: r.key, src: r.src, dst: r.dst, good: t.goods.rows[r.good].id, flow: r.flow, shipped: r.avg ?? 0, value: r.flow * (r.landed ?? dstP ?? 0), sea: r.sea ? 1 : 0 });
  }
  arrows.sort((a, b) => b.value - a.value || String(a.key).localeCompare(String(b.key)));
  return { id: 'flows', group: 'market', compare: 'Trade routes: width = flow × landed cost',
    legend: [{ band: 'arrow', word: 'route (good icon at the head)', icon: 'trade' }, { band: 'sea', word: 'by sea', icon: 'ship' }],
    states: w.states.nation ? Array.from(w.states.nation, () => ({ v: null, band: 'none', label: '', mark: null })) : [], arrows };
}

function confidence(env) {
  const { sim } = env, w = sim.world, t = sim.tables;
  if (!w.fin || !w.banks) return { id: 'confidence', group: 'money', locked: true, note: 'Finance is off in this game.', legend: [], states: [] };
  const B = w.banks;
  const failed = new Set((env.hist?.reasons({ kinds: ['bank'], acts: ['fail'], from: w.week - 52, limit: 200 }) ?? []).map((r) => r.actor?.id));
  const states = [];
  for (let s = 0; s < w.dims.nStates; s++) {
    const n = w.states.nation[s];
    if (n < 0) { states.push({ v: null, band: 'none', label: '—', mark: null }); continue; }
    const ph = PHASE_IDS[B.phase[n]] ?? '?';
    const isCap = t.nations.rows[n]?.capital === t.states.rows[s].id;
    states.push({ v: B.conf[n], band: `ph:${ph}`, label: isCap ? ph : '', mark: isCap ? (failed.has(n) ? 'broken-bank' : `ph-${ph}`) : null });
  }
  return { id: 'confidence', group: 'money', compare: 'Credit phase of each nation',
    legend: PHASE_IDS.map((p) => ({ band: `ph:${p}`, word: p, icon: `ph-${p}` })).concat([{ band: 'fail', word: 'a bank failure in the last year', icon: 'broken-bank' }]), states,
    // night 3: map hover ledgers (bible s.3.1 "hover shows confidence, phase, bank rate")
    explain: (s) => (w.states.nation[s] >= 0 ? `conf:${t.nations.rows[w.states.nation[s]].id}` : null) };
}

function industry(env, args) {
  const { sim } = env, w = sim.world;
  const cap = new Float64Array(w.dims.nStates), idle = new Float64Array(w.dims.nStates), n = new Int32Array(w.dims.nStates);
  for (const b of w.buildings) {
    if (b.closed) continue;
    cap[b.state] += b.capacity; idle[b.state] += b.capacity * (1 - b.run); n[b.state]++;
  }
  const states = [];
  for (let s = 0; s < w.dims.nStates; s++) {
    const share = cap[s] > 0 ? idle[s] / cap[s] : 0;
    if (args.idleOnly && !(share > 0)) { states.push({ v: null, band: 'none', label: '', mark: null }); continue; }
    states.push({ v: cap[s], idleShare: share, count: n[s], band: share > 0.05 ? 'idle' : n[s] ? 'running' : 'none', label: cap[s], mark: share > 0.05 ? 'warning' : null });
  }
  return { id: 'industry', group: 'economy', compare: 'Building capacity; idle share',
    legend: [{ band: 'running', word: 'running', icon: 'gear-run' }, { band: 'idle', word: 'idle over 5%', icon: 'warning' }], states };
}

/**
 * room(env, args) -> UI rework steps 3-5 "Room and return" for one building type (args.type): per state of the player's nation
 * the levels built, the cap (levels it has room for) and the return investors expect a year (the construction table's numbers,
 * worker/build-plan.js investorView). Bands: room:up (return at or above what investors need), room:mid (positive, below it),
 * room:down (nothing or a loss), room:full (levels = cap), room:absent (the state has none of the deposit or land it needs, cap 0), room:none (no figure: the state builds it, or no data).
 */
function room(env, args) {
  const { sim } = env, w = sim.world, t = sim.tables, type = args.type ?? null, nS = w.dims.nStates;
  const states = Array.from({ length: nS }, () => ({ v: null, band: 'none', label: '', mark: null }));
  const row = type ? t.buildings?.rows[t.buildings.index.get(type)] : null;
  const compare = 'Levels built / room, and the return investors expect a year';
  const LEG = (hurdle) => [
    { band: 'room:up', word: hurdle != null ? `return at or above the ${Math.round(hurdle * 1000) / 10}% investors need` : 'return above what investors need', icon: '▲' },
    { band: 'room:mid', word: 'positive, but below what investors need', icon: '●' },
    { band: 'room:down', word: 'no return or a loss', icon: '▼' },
    { band: 'room:full', word: 'no room (levels = cap)', icon: '✕' },
    { band: 'room:absent', word: 'none of the deposit or land it needs', icon: '∅' },
    { band: 'room:none', word: 'no figure (the state builds it)', icon: '—' }];
  if (!row) return { id: 'room', group: 'economy', compare, legend: LEG(null), states, note: 'Pick a building in Buildings or Construction to see room and return per state.' };
  const lv = new Float64Array(nS);
  for (const b of w.buildings) if (b.type === type && !b.closed && !b.plot) lv[b.state] += b.levels || b.built || 0;
  const iv = investorView(sim, env.me, type);
  const hs = [];
  for (const r of iv?.states ?? []) {
    const s = t.states.index.get(r.state);
    if (s == null) continue;
    const ret = Number.isFinite(r.ret) ? r.ret : Number.isFinite(r.ownRet) ? r.ownRet : null;
    const cap = Number.isFinite(r.cap) ? r.cap : null, left = Number.isFinite(r.room) ? r.room : null;
    const full = cap != null && (left ?? 0) < 1;
    if (Number.isFinite(r.hurdle)) hs.push(r.hurdle);
    const band = cap === 0 && lv[s] === 0 ? 'room:absent' : full ? 'room:full' : ret == null ? 'room:none' : ret >= (Number.isFinite(r.hurdle) ? r.hurdle : 0.05) ? 'room:up' : ret > 0 ? 'room:mid' : 'room:down';
    states[s] = { v: ret, band, label: '', mark: null, levels: lv[s], cap, room: left, ret, hurdle: Number.isFinite(r.hurdle) ? r.hurdle : null };
  }
  hs.sort((a, b) => a - b);
  return { id: 'room', group: 'economy', compare: `${row.name ?? type}: ${compare}`, type, typeName: row.name ?? type, legend: LEG(hs.length ? hs[hs.length >> 1] : null), states };
}

function railways(env) {
  const { sim } = env, w = sim.world, t = sim.tables;
  const rows = t.legs?.rows ?? [], lv = w.legs ? railNet(w, t).levels : null;   // P10 rail lines: owned + map levels
  const legs = rows.map((r, l) => ({ i: l, from: t.states.index.get(r.from), to: t.states.index.get(r.to), rail: lv?.[l] ?? 0,
    used: w.legs ? w.legs.used[l * MODE_IDS.length + MODE.RAIL] : 0 })).filter((x) => x.rail > 0);
  return { id: 'railways', group: 'economy', compare: 'Railway lines (levels) and traffic',
    legend: [{ band: 'rail', word: 'railway line', icon: 'rail' }],
    states: Array.from({ length: w.dims.nStates }, () => ({ v: null, band: 'none', label: '', mark: null })), legs,
    note: legs.length ? null : 'No railways yet.' };
}

// ---- priority 6 (context-sensitive maps): the People lenses from the P4 / P10 labour arrays (state x profession).
const profIdx = (t, p) => (p == null || p === '' ? -1 : typeof p === 'number' ? p : (t.professions?.rows ?? []).findIndex((r) => r.id === p));
const peopleOff = (id, note) => ({ id, group: 'people', locked: true, note, legend: [], states: [] });

/** jobless(env, { prof? }): jobless share of the workforce per state (all professions, or one), bands at 5% and 15%. */
function jobless(env, args) {
  const { sim } = env, w = sim.world, t = sim.tables;
  if (!w.labour?.wage) return peopleOff('jobless', 'The labour system is not running in this game.');
  const LP = labourParams(t), nS = w.dims.nStates, p0 = profIdx(t, args.prof);
  const states = [];
  for (let s = 0; s < nS; s++) {
    let jl = 0, wk = 0;
    for (let p = 0; p < LP.nP; p++) { if ((p0 >= 0 && p !== p0) || !LP.WP[p]) continue; jl += joblessOf(w, LP, s, p); wk += workers(w, LP, s, p); }
    if (!(wk > 0)) { states.push({ v: null, band: 'none', label: '—', mark: null, note: 'no workers' }); continue; }
    // every profession: the topbar's own rate (people.jobless / people.labourForce, core/fiscal/budget.js unemp); one profession: its jobless / its workers
    const r = p0 < 0 && people.labourForce(w, s) > 0 ? people.jobless(w, s) / people.labourForce(w, s) : jl / wk;
    states.push({ v: r, band: r > 0.15 ? 'jl-neg' : r > 0.05 ? 'jl-warn' : 'jl-ok', label: r, unit: 'pct', mark: r > 0.15 ? 'warning' : null, foreign: w.states.nation[s] !== env.me });
  }
  const pn = p0 >= 0 ? t.professions.rows[p0].name : null;
  return { id: 'jobless', group: 'people', prof: p0 >= 0 ? t.professions.rows[p0].id : null,
    compare: `Unemployed share of ${pn ? pn : 'all wage workers'} in each state (peasants work their family plot and are never unemployed)`,
    legend: [{ band: 'jl-ok', word: 'under 5%', icon: '·' }, { band: 'jl-warn', word: '5–15%', icon: '▲' }, { band: 'jl-neg', word: 'over 15%', icon: 'warning' }, { band: 'none', word: 'no workers', icon: '—' }],
    states, explain: (s) => `jobless:${t.states.rows[s].id}` };
}

/** wages(env, { prof }): the going wage of one profession per state against the continent median (price bands). */
function wages(env, args) {
  const { sim } = env, w = sim.world, t = sim.tables, me = env.me;
  if (!w.labour?.wage) return peopleOff('wages', 'The labour system is not running in this game.');
  const LP = labourParams(t), nS = w.dims.nStates;
  let p = profIdx(t, args.prof);
  if (p < 0) p = (t.professions?.rows ?? []).findIndex((r) => r.id === 'hands');
  if (p < 0) p = 0;
  const conv = new Array(nS).fill(null), vals = [];
  for (let s = 0; s < nS; s++) {
    if (!(workers(w, LP, s, p) > 0)) continue;
    const v = w.labour.wage[s * LP.nP + p];
    if (!(v > 0)) continue;
    conv[s] = v * fxRate(w, w.states.nation[s], me); vals.push(conv[s]);
  }
  const med = vals.length ? median(vals.slice().sort((a, b) => a - b)) : null;
  const states = conv.map((v, s) => (v == null || !(med > 0) ? { v: null, band: 'none', label: '—', mark: null, note: 'none of them here' }
    : { v, r: v / med, band: bandOf(v / med), label: v, pct: v / med - 1, mark: null, foreign: w.states.nation[s] !== me }));
  const row = t.professions.rows[p];
  return { id: 'wages', group: 'people', prof: row.id, median: med, compare: `${row.name}: going wage a week against the continent median`,
    legend: PX_LEGEND.slice(0, 6).map((x) => ({ ...x, word: x.word.replace('no market', `no ${row.name.toLowerCase()}`) })),
    states, explain: (s) => `wage:${t.states.rows[s].id}:${p}` };
}

/** living(env, { prof? }): standard of living (V3 points 1..99) per state (head-weighted over professions, or one), 5 bands. */
function living(env, args) {
  const { sim } = env, w = sim.world, t = sim.tables, H = w.households;
  const L = H?.wl ?? null;
  if (!L) return peopleOff('living', 'Standard of Living is not tracked in this game.');
  const nS = w.dims.nStates, nP = L.length / nS, p0 = profIdx(t, args.prof);
  const states = [];
  for (let s = 0; s < nS; s++) {
    let a = 0, h = 0;
    for (let p = 0; p < nP; p++) { if (p0 >= 0 && p !== p0) continue; const hd = H.heads?.[s * nP + p] ?? 1; a += people.solOf(w, s * nP + p) * hd; h += hd; }   // V3WAY s.4: standard of living (hunger lowers it)
    if (!(h > 0)) { states.push({ v: null, band: 'none', label: '—', mark: null }); continue; }
    const v = a / h, k = Math.max(0, Math.min(4, Math.floor(lamOfWl(v))));   // band = basket reached (V3 wealth 5 / 10 / 15 / 25)
    states.push({ v, band: `lv:${k}`, label: v, mark: v < BASKET_WL[0] ? 'warning' : null, foreign: w.states.nation[s] !== env.me });
  }
  const pn = p0 >= 0 ? t.professions.rows[p0].name : null;
  return { id: 'living', group: 'people', prof: p0 >= 0 ? t.professions.rows[p0].id : null,
    compare: `Standard of Living (Victoria 3 points, 1–99) of ${pn ?? 'everyone (weighted by people)'}; Pop Needs levels at 5 / 10 / 15 / 25`,
    legend: [{ band: 'lv:0', word: 'below Subsistence (under 5)', icon: 'warning' }, { band: 'lv:1', word: 'Subsistence (5–9)', icon: '·' },
      { band: 'lv:2', word: 'Basic (10–14)', icon: '·' }, { band: 'lv:3', word: 'Comfortable (15–24)', icon: '▲' }, { band: 'lv:4', word: 'Prosperous (25+)', icon: '▲' }],
    states, explain: (s) => (states[s].v == null ? null : p0 >= 0 ? `needs:${t.states.rows[s].id}:${t.professions.rows[p0].id}` : `needs:${t.states.rows[s].id}`) };
}

// ---- bible s.3.1 lenses whose data the engine now has (overnight 17 Dec): literacy, unrest, relations, cottagers
const headsOf = (w, s, nP) => { let h = 0; for (let p = 0; p < nP; p++) h += w.households?.heads?.[s * nP + p] || 0; return h; };
const depth = (f) => `depth:${Math.max(0, Math.min(4, Math.floor(f * 5)))}`;
const LIT_STEPS = [0.05, 0.15, 0.30, 0.60];   // 1836 literacy is a few % in most states: finer steps low down

/** literacy(env): people-weighted literacy per state, gold depth in fifths, % label. */
function literacy(env) {
  const { sim } = env, w = sim.world, t = sim.tables, H = w.households;
  if (!H?.heads) return peopleOff('literacy', 'Literacy is not tracked in this game.');
  const nS = w.dims.nStates, nP = H.heads.length / nS, states = [];
  for (let s = 0; s < nS; s++) {
    let h = 0, l = 0;
    for (let p = 0; p < nP; p++) { const x = H.heads[s * nP + p] || 0; if (x > 0) { h += x; l += x * people.literacy(w, s, p); } }
    if (!(h > 0)) { states.push({ v: null, band: 'none', label: '—', mark: null }); continue; }
    const v = l / h, k = LIT_STEPS.filter((x) => v >= x).length; states.push({ v, band: `depth:${k}`, label: v, unit: 'pct', mark: null, foreign: w.states.nation[s] !== env.me });
  }
  return { id: 'literacy', group: 'people', compare: 'Share of people who can read (schools and universities raise it)',
    legend: ['under 5%', '5–15%', '15–30%', '30–60%', '60% or more'].map((word, k) => ({ band: `depth:${k}`, word, icon: k >= 3 ? 'book' : '·' })), states,
    explain: (s) => `literacy:${t.states.rows[s].id}` };
}

/** unrest(env): turmoil as V3 shows it, a state status: only states past the first turmoil step (UNREST.CROSS, 25 / 50 / 75, where
 *  its penalties start and grow) are coloured and labelled; calm states stay blank (design/unrest-diplomacy.md, Turmoil). */
function unrest(env) {
  const { sim } = env, w = sim.world, t = sim.tables, un = w.politics?.unrest;
  if (!un) return { id: 'unrest', group: 'politics', locked: true, note: 'Turmoil is not tracked in this game.', legend: [], states: [] };
  const [c1, c2, c3] = UNREST.CROSS;
  const states = Array.from({ length: w.dims.nStates }, (_, s) => { const v = un[s] ?? 0, k = turmoilLevel(v);
    return k ? { v, band: k >= 2 ? 'jl-neg' : 'jl-warn', label: `${Math.round(v)}%`, mark: k >= 3 ? 'warning' : null, foreign: w.states.nation[s] !== env.me }
      : { v, band: 'none', label: '', mark: null, foreign: w.states.nation[s] !== env.me }; });
  return { id: 'unrest', group: 'politics', compare: `States in turmoil: radicals ${c1}% or more of the people (taxes wasted, construction slower, fewer migrants)`,
    legend: [{ band: 'jl-warn', word: `in turmoil (${c1}–${c2}%)`, icon: '▲' }, { band: 'jl-neg', word: `high turmoil (${c2}%+)`, icon: 'warning' }, { band: 'jl-neg', word: `extreme (${c3}%+)`, icon: 'warning' }],
    states, explain: (s) => `unrest:${t.states.rows[s].id}` };
}

/** relations(env): each state coloured by its owner's relations with you (-100..100), the Diplomacy screen's words. */
function relations(env) {
  const { sim } = env, w = sim.world, t = sim.tables, D = w.diplo, me = env.me, nN = w.dims.nNations;
  if (!D?.rel) return { id: 'relations', group: 'nation', locked: true, note: 'Relations are not tracked in this game.', legend: [], states: [] };
  const word = (r) => (r < -40 ? 0 : r < -10 ? 1 : r < 30 ? 2 : r < 60 ? 3 : 4);
  const states = Array.from({ length: w.dims.nStates }, (_, s) => {
    const n = w.states.nation[s];
    if (n === me) return { v: null, band: `nation:${n}`, label: 'you', mark: null };
    if (!(n >= 0) || t.nations.rows[n]?.playable === false) return { v: null, band: 'none', label: '—', mark: null, note: 'unclaimed' };
    const r = D.rel[me * nN + n]; return { v: r, band: `lv:${word(r)}`, label: Math.round(r), mark: r < -40 ? 'warning' : null, foreign: true };
  });
  return { id: 'relations', group: 'nation', compare: 'Relations of each state’s owner with you (−100 to +100)',
    legend: [{ band: 'lv:0', word: 'Hostile (below −40)', icon: 'warning' }, { band: 'lv:1', word: 'Cool', icon: '▼' }, { band: 'lv:2', word: 'Neutral', icon: '·' },
      { band: 'lv:3', word: 'Cordial (30+)', icon: '▲' }, { band: 'lv:4', word: 'Friendly (60+)', icon: '▲' }, { band: `nation:${me}`, word: 'your nation', icon: 'flag' }], states,
    explain: (s) => (states[s].foreign ? `relations:${t.nations.rows[me].id}:${t.nations.rows[w.states.nation[s]].id}` : null) };
}

/** cottagers(env): Cottagers as a share of farm people (Cottagers + Laborers + Farmers) per state, gold depth. */
function cottagers(env) {
  const { sim } = env, w = sim.world, t = sim.tables, H = w.households;
  const ids = (t.professions?.rows ?? []).map((r) => r.id), co = ids.indexOf('cottagers'), fa = ids.indexOf('hands'), fm = ids.indexOf('farmers');
  if (!H?.heads || co < 0 || fa < 0) return peopleOff('cottagers', 'Peasants are not tracked in this game.');
  const nS = w.dims.nStates, nP = H.heads.length / nS;
  const states = Array.from({ length: nS }, (_, s) => { const c = H.heads[s * nP + co] || 0, f = (H.heads[s * nP + fa] || 0) + (fm >= 0 ? H.heads[s * nP + fm] || 0 : 0);
    if (!(c + f > 0.001)) return { v: null, band: 'none', label: '—', mark: null, note: 'no farm people' };
    const v = c / (c + f); return { v, band: depth(v), label: v, unit: 'pct', mark: null, foreign: w.states.nation[s] !== env.me }; });
  return { id: 'cottagers', group: 'people', compare: 'Peasants as a share of farm people (the land law decides who may leave)',
    legend: [0, 1, 2, 3, 4].map((k) => ({ band: `depth:${k}`, word: `${k * 20}–${k * 20 + 20}%`, icon: '·' })), states,
    explain: (s) => (states[s].v != null ? `plots:${t.states.rows[s].id}` : null) };
}

/** output(env): goods made this week × local price per state, in your money (fxRate), gold depth by rank in fifths. */
function output(env) {
  const { sim } = env, w = sim.world, t = sim.tables, me = env.me, nS = w.dims.nStates, nG = w.dims.nGoods, made = w.flows?.made, px = w.markets?.price;
  if (!made || !px) return { id: 'output', group: 'economy', locked: true, note: 'Output is not tracked in this game.', legend: [], states: [] };
  const v = Array.from({ length: nS }, (_, s) => { let a = 0; for (let g = 0; g < nG; g++) a += (made[s * nG + g] || 0) * (px[s * nG + g] || 0); return a * fxRate(w, w.states.nation[s], me); });
  const sorted = v.filter((x) => x > 0).sort((a, b) => a - b);
  const rank = (x) => (sorted.length ? sorted.filter((y) => y <= x).length / sorted.length : 0);
  const states = v.map((x, s) => (x > 0 ? { v: x, band: `depth:${Math.min(4, Math.floor(rank(x) * 5 - 1e-9))}`, label: x, unit: 'money', mark: null, foreign: w.states.nation[s] !== me }
    : { v: null, band: 'none', label: '—', mark: null, note: 'nothing made' }));
  return { id: 'output', group: 'economy', compare: 'Goods made this week at local prices, in your money (darker = more, by fifths of the continent)',
    legend: ['lowest fifth', 'second', 'middle', 'fourth', 'top fifth'].map((word, k) => ({ band: `depth:${k}`, word, icon: k === 4 ? '▲' : '·' })), states };
}

/** migration(env): last month's net movement (in + immigrants + returns − out − emigrants) as a share of people. */
function migration(env) {
  const { sim } = env, w = sim.world, P = w.pop, H = w.households;
  if (!P?.on || !P.month || !H?.heads) return peopleOff('migration', 'Migration is not tracked in this game.');
  const nS = w.dims.nStates, nP = H.heads.length / nS;
  const states = Array.from({ length: nS }, (_, s) => {
    const o = s * NCOL_MONTH, m = P.month;
    const net = m[o + PCOL.IN] + m[o + PCOL.IMMIG] + m[o + PCOL.RET] - m[o + PCOL.OUT] - m[o + PCOL.EMIG], h = headsOf(w, s, nP);
    if (!(h > 0)) return { v: null, band: 'none', label: '—', mark: null };
    const r = net / h, k = r < -0.002 ? 0 : r < -0.0005 ? 1 : r <= 0.0005 ? 2 : r <= 0.002 ? 3 : 4;
    return { v: r, band: `lv:${k}`, label: r, unit: 'pct', mark: null, foreign: w.states.nation[s] !== env.me };
  });
  return { id: 'migration', group: 'people', compare: 'Net movement last month as a share of the people (arrivals and returns less leavers)',
    legend: [{ band: 'lv:0', word: 'losing over 0.2%', icon: '▼' }, { band: 'lv:1', word: 'losing 0.05–0.2%', icon: '▼' }, { band: 'lv:2', word: 'about steady', icon: '·' },
      { band: 'lv:3', word: 'gaining 0.05–0.2%', icon: '▲' }, { band: 'lv:4', word: 'gaining over 0.2%', icon: '▲' }], states,
    explain: (s) => (states[s].v != null ? `migration:${sim.tables.states.rows[s].id}` : null) };
}

// ---------------------------------------------------------------- 17 Dec 2026: the five lenses that said "Not yet"
// (their phases P4, P5 and P8 are built). Bible screens s.3.1 rows Orbits, Weather and harvest, Foreign capital,
// Workers, Health and housing. Read-only.

const sname = (t, s) => t.states.rows[s].id;
const nname = (t, n) => t.nations.rows[n].name ?? t.nations.rows[n].id;

/** orbits(env): each nation in the orbit of the nation with the most sway over it, when that sway is SWAY_ORBIT+ (60). */
function orbits(env) {
  const { sim } = env, w = sim.world, t = sim.tables, D = w.diplo, nN = w.dims.nNations;
  if (!D?.sway) return { id: 'orbits', group: 'nation', locked: true, note: 'Sway is not tracked in this game.', legend: [], states: [] };
  const lead = new Int16Array(nN).fill(-1), top = new Float64Array(nN), leaders = new Set();
  for (let n = 0; n < nN; n++) for (let m = 0; m < nN; m++) {
    if (m === n) continue;
    const v = D.sway[m * nN + n];
    if (v > top[n]) { top[n] = v; lead[n] = m; }
  }
  for (let n = 0; n < nN; n++) if (lead[n] >= 0 && top[n] >= DIPLO.SWAY_ORBIT) leaders.add(lead[n]);
  const states = [];
  for (let s = 0; s < w.dims.nStates; s++) {
    const n = w.states.nation[s];
    if (!(n >= 0)) { states.push({ v: null, band: 'none', label: '—', mark: null, note: 'unclaimed' }); continue; }
    const inOrbit = lead[n] >= 0 && top[n] >= DIPLO.SWAY_ORBIT;
    states.push({ v: top[n], band: inOrbit ? `nation:${lead[n]}` : 'none', label: Math.round(top[n]), unit: 'qty',
      mark: leaders.has(n) ? 'flag' : null,
      note: inOrbit ? `in the Power Bloc of ${nname(t, lead[n])}` : `own course (top sway ${Math.round(top[n])}${lead[n] >= 0 ? `: ${nname(t, lead[n])}` : ''})`,
      leader: inOrbit ? t.nations.rows[lead[n]].id : null, foreign: n !== env.me });
  }
  return { id: 'orbits', group: 'nation', compare: `In the Power Bloc of the nation with the most sway over it (${DIPLO.SWAY_ORBIT}+ of 100: imports, bonds held, customs union)`,
    legend: [{ band: 'none', word: `own course (sway under ${DIPLO.SWAY_ORBIT})`, icon: '—' },
      ...[...leaders].sort((a, b) => a - b).map((m) => ({ band: `nation:${m}`, word: `Power Bloc of ${nname(t, m)}`, icon: 'crown' }))], states };
}

/** weather(env): this year's harvest multiplier per state (q, 1 = normal), or the spring outlook before it is drawn. */
function weather(env) {
  const { sim } = env, w = sim.world, H = w.harvest;
  if (!H?.on || !H.q) return { id: 'weather', group: 'land', locked: true, note: 'Weather is off in this game.', legend: [], states: [] };
  const LV = (q) => (q < 0.85 ? 0 : q < 0.95 ? 1 : q < 1.05 ? 2 : q < 1.15 ? 3 : 4);
  const DIS = ['', 'flood', 'drought', 'frost'];
  const drawn = H.year >= 0;
  const states = Array.from({ length: w.dims.nStates }, (_, s) => {
    const q = drawn ? H.q[s] : 1 + 0.1 * (H.outlook?.[s] ?? 0), d = DIS[H.disaster?.[s] ?? 0] ?? '';
    return { v: q, band: `lv:${LV(q)}`, label: q, unit: 'ratio', mark: d ? 'warning' : null, note: d || null, foreign: w.states.nation[s] !== env.me };
  });
  return { id: 'weather', group: 'land',
    compare: drawn ? `Harvest this year against a normal year (1.0)${H.regime ? `; ${H.regime === 1 ? 'a wet' : 'a dry'} run of years` : ''}` : 'Spring outlook (the harvest is drawn in April)',
    legend: [{ band: 'lv:0', word: 'poor (under 0.85)', icon: '▼' }, { band: 'lv:1', word: 'below normal', icon: '▼' }, { band: 'lv:2', word: 'normal', icon: '·' },
      { band: 'lv:3', word: 'good', icon: '▲' }, { band: 'lv:4', word: 'bumper (1.15+)', icon: '▲' }], states };
}

/** foreign(env): share of each state's building book value owned from another nation; flag of the largest owner. */
function foreign(env) {
  const { sim } = env, w = sim.world, t = sim.tables, nS = w.dims.nStates;
  const tot = new Float64Array(nS), abroad = new Float64Array(nS), by = Array.from({ length: nS }, () => new Map());
  for (const b of w.buildings) {
    if (b.closed || b.plot || !(b.book > 0) || !(b.state >= 0)) continue;
    const home = w.states.nation[b.state], o = b.ownerNation;
    tot[b.state] += b.book;
    if (o >= 0 && o !== home) { abroad[b.state] += b.book; by[b.state].set(o, (by[b.state].get(o) ?? 0) + b.book); }
  }
  const K = (x) => (x <= 0 ? 0 : x < 0.1 ? 1 : x < 0.25 ? 2 : x < 0.5 ? 3 : 4);
  const states = Array.from({ length: nS }, (_, s) => {
    if (!(tot[s] > 0)) return { v: null, band: 'none', label: '—', mark: null, note: 'no buildings' };
    const sh = abroad[s] / tot[s];
    let big = -1, bv = 0;
    for (const [o, v] of by[s]) if (v > bv) { bv = v; big = o; }
    return { v: sh, band: `depth:${K(sh)}`, label: sh, unit: 'pct', mark: sh > 0 ? 'flag' : null, owner: big >= 0 ? t.nations.rows[big].id : null,
      note: big >= 0 ? `largest foreign owner: ${nname(t, big)}` : null, foreign: w.states.nation[s] !== env.me };
  });
  return { id: 'foreign', group: 'money', compare: 'Share of the buildings here (book value) owned from another nation',
    legend: [{ band: 'depth:0', word: 'none', icon: '·' }, { band: 'depth:1', word: 'under 10%', icon: '·' }, { band: 'depth:2', word: '10–25%', icon: '·' },
      { band: 'depth:3', word: '25–50%', icon: 'flag' }, { band: 'depth:4', word: '50%+', icon: 'flag' }], states };
}

/** workersLens(env): the largest profession in each state (its colour) with its share of the workforce. */
function workersLens(env) {
  const { sim } = env, w = sim.world, t = sim.tables;
  if (!w.labour?.wage) return peopleOff('workers', 'The labour system is not running in this game.');
  const LP = labourParams(t), rows = t.professions.rows;
  const states = Array.from({ length: w.dims.nStates }, (_, s) => {
    let all = 0, best = -1, bv = 0;
    for (let p = 0; p < LP.nP; p++) { const v = workers(w, LP, s, p); all += v; if (v > bv) { bv = v; best = p; } }
    if (!(all > 0) || best < 0) return { v: null, band: 'none', label: '—', mark: null, note: 'no workers' };
    return { v: bv / all, band: `pf:${best}`, label: bv / all, unit: 'pct', mark: null, prof: rows[best].id,
      note: `${rows[best].name ?? rows[best].id} the largest`, foreign: w.states.nation[s] !== env.me };
  });
  const seen = [...new Set(states.map((x) => x.band).filter((b) => b.startsWith('pf:')))].sort();
  return { id: 'workers', group: 'people', compare: 'The largest profession in each state, with its share of the workforce',
    legend: seen.map((b) => { const p = Number(b.slice(3)); return { band: b, word: rows[p].name ?? rows[p].id, icon: 'worker' }; }), states,
    explain: (s) => `jobless:${sname(t, s)}` };
}

/** health(env): disease pressure 0–100 per state (under 40 neutral, 40–70 warn, over 70 neg); warning on slums. */
function health(env) {
  const { sim } = env, w = sim.world, P = w.pop;
  if (!P?.pressure) return peopleOff('health', 'The population model is off in this game.');
  const states = Array.from({ length: w.dims.nStates }, (_, s) => {
    const v = P.pressure[s], sl = P.month ? P.month[s * NCOL_MONTH + PCOL.SLUM] : 0;
    return { v, band: v > 70 ? 'jl-neg' : v > 40 ? 'jl-warn' : 'jl-ok', label: v, unit: 'qty', mark: sl > 0.1 ? 'warning' : null,
      note: sl > 0 ? `${Math.round(sl * 100)}% of city people in slums` : null, foreign: w.states.nation[s] !== env.me };
  });
  return { id: 'health', group: 'people', compare: 'Disease pressure (0–100): crowding, slums, sanitation and ports',
    legend: [{ band: 'jl-ok', word: 'under 40', icon: '·' }, { band: 'jl-warn', word: '40–70', icon: '▲' }, { band: 'jl-neg', word: 'over 70', icon: 'warning' }], states,
    explain: (s) => (Number.isFinite(states[s].v) && sim.world.states.nation[s] >= 0 ? `disease:${sim.tables.states.rows[s].id}` : null) };
}

/** famine(env): fed share per state (people.fedState): 95% or more none, 80-95% warn, under 80% neg; a state in famine (35% of its people starving, 15% severely: Victoria 3) is marked "fed N%". */
function famine(env) {
  const { sim } = env, w = sim.world, t = sim.tables, H = w.households;
  if (!H?.heads) return peopleOff('famine', 'Households are not tracked in this game.');
  const states = Array.from({ length: w.dims.nStates }, (_, s) => {
    const st = stateStarvation(w, s);
    if (!(st.heads > 0)) return { v: null, band: 'none', label: '—', mark: null };
    // the top bar's measure (Victoria 3): the share of people starving (food security under 40%); famine as the game declares it
    const v = st.starving / st.heads, sev = st.severe / st.heads, inFamine = people.famine(w, s) > 0;
    return { v, band: inFamine ? 'jl-neg' : v > 0.005 ? 'jl-warn' : 'jl-ok', label: v, unit: 'pct',
      mark: inFamine ? 'warning' : null, note: `${Math.round(v * 100)}% of people starving, ${Math.round(sev * 100)}% severely${inFamine ? ': famine' : ''}`, foreign: w.states.nation[s] !== env.me };
  });
  return { id: 'famine', group: 'people', compare: 'Share of people starving (food security under 40%) in each state; states in famine are marked',
    legend: [{ band: 'jl-ok', word: 'nobody starving', icon: '·' }, { band: 'jl-warn', word: 'some starving', icon: '▲' }, { band: 'jl-neg', word: `famine: ${Math.round(POP.FAM_SHARE * 100)}% starving, ${Math.round(POP.FAM_SEVERE * 100)}% severely`, icon: 'warning' }], states,
    explain: (s) => (w.states.nation[s] >= 0 ? `fed:${t.states.rows[s].id}` : null) };
}

const BUILD = { famine, orbits, weather, foreign, workers: workersLens, health, prices, political, terrain, resources, freight, bottlenecks, shortages, flows, confidence, industry, room, railways, jobless, wages, living, literacy, unrest, relations, cottagers, output, migration };

/** overlay(env, id, args) -> overlay data (s.9); a phase not built yet -> { locked: true, phase }. */
export function overlay(env, id, args = {}) {
  const o = OVERLAYS.find((x) => x.id === id);
  if (!o) throw new Error(`overlay: unknown id "${id}" (known: ${OVERLAYS.map((x) => x.id).join(', ')})`);
  if (!o.data) return { id, group: o.group, locked: true, phase: o.phase, legend: [], states: [], note: `Not yet: ${o.phase} fills this map mode.` };
  const out = BUILD[id](env, args ?? {});
  const explain = out.explain; delete out.explain;
  if (explain) out.states.forEach((x, s) => { x.explain = explain(s); });
  return { name: o.name, ...out };
}
