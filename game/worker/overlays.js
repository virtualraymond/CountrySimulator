// Map overlays (P9 U1; specs/P9-screens.md s.9). Read-only on the world; numbers from world fields and exported
// core helpers only (P9 R2). Answered through `detail { what: 'overlay', id, args }`.
//
//   OVERLAYS                         the 24 overlays in 7 groups (UI s.3.1; Spheres -> Orbits), with `data` = has data now
//   overlay(env, id, args) -> { id, group, compare, header, legend: [{ band, word, icon }], states: [{ v, band, label, mark }],
//                               arrows?, legs?, note?, locked? }
//   bandOf(r) -> 'cheap'|'low'|'normal'|'high'|'dear' (same left-closed boundaries as ui/kit/fmt.js band())

import { fxRate } from '../core/trade/tariffs.js';
import { listServices } from '../core/state.js';
import { MODE, MODE_IDS } from '../core/trade/legs.js';
import { railNet } from '../core/trade/rail.js';
import { isRegionEnd } from '../core/trade/traders.js';
import { PHASE_IDS } from '../core/finance/banks.js';
import { spreadOf } from './snapshot.js';

/** [id, group, player name, phase that fills it (null = data now)] in menu order; V cycles inside a group. */
const LIST = [
  ['political', 'nation', 'Political', null], ['relations', 'nation', 'Relations', 'P5'], ['orbits', 'nation', 'Orbits', 'P5'],
  ['terrain', 'land', 'Terrain', null], ['resources', 'land', 'Resources', null], ['weather', 'land', 'Weather and harvest', 'P8'],
  ['prices', 'market', 'Prices', null], ['freight', 'market', 'Freight', null], ['shortages', 'market', 'Shortages', null], ['flows', 'market', 'Flows', null],
  ['confidence', 'money', 'Confidence', null], ['foreign', 'money', 'Foreign capital', 'P5'],
  ['output', 'economy', 'Output', 'P5'], ['industry', 'economy', 'Industry', null], ['railways', 'economy', 'Railways', null],
  ['living', 'people', 'Living standards', 'P4'], ['wages', 'people', 'Wages', 'P4'], ['jobless', 'people', 'Jobless', 'P4'],
  ['workers', 'people', 'Workers', 'P4'], ['literacy', 'people', 'Literacy', 'P4'], ['cottagers', 'people', 'Cottager share', 'P4'],
  ['migration', 'people', 'Migration', 'P4'], ['health', 'people', 'Health and housing', 'P4'],
  ['unrest', 'politics', 'Unrest', 'P5'],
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
  { band: 'ceiling', word: 'at the ceiling: hatching + lid', icon: 'lid' }, { band: 'floor', word: 'at the floor: dots + pallet', icon: 'pallet' },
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
    const dep = r.deposits ?? r.resources ?? null;
    const list = dep && typeof dep === 'object' ? Object.entries(dep).filter(([, v]) => v > 0) : [];
    const allowed = Array.isArray(r.allowed) ? r.allowed : [];
    return { v: list.length || allowed.length, band: list.length || allowed.length ? 'raw' : 'none',
      label: list.length ? list.map(([k, v]) => `${k} ${v}`).join(', ') : allowed.join(', ') || '—',
      mark: null, deposits: Object.fromEntries(list), allowed };
  });
  return { id: 'resources', group: 'land', compare: 'Deposits (and buildings only this state may hold)',
    legend: [{ band: 'raw', word: 'has deposits', icon: 'g-raw' }, { band: 'none', word: 'none', icon: '—' }], states };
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
  return { id: 'shortages', group: 'market', compare: 'Goods at the price ceiling (rationed)',
    legend: [{ band: 'short', word: 'short: good icon + fill %', icon: 'lid' }, { band: 'vital', word: 'food or fuel short', icon: 'warning' },
      { band: 'none', word: 'nothing short', icon: '—' }], states };
}

function flows(env) {
  const { sim } = env, w = sim.world, t = sim.tables, nG = w.dims.nGoods;
  const arrows = [];
  for (const r of w.trade?.routes ?? []) {
    if (!(r.flow > 0) || r.blocked) continue;
    const dstP = isRegionEnd(r.dst) ? null : w.markets.price[r.dst * nG + r.good];
    arrows.push({ key: r.key, src: r.src, dst: r.dst, good: t.goods.rows[r.good].id, flow: r.flow, value: r.flow * (r.landed ?? dstP ?? 0), sea: r.sea ? 1 : 0 });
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
    legend: PHASE_IDS.map((p) => ({ band: `ph:${p}`, word: p, icon: `ph-${p}` })).concat([{ band: 'fail', word: 'a bank failure in the last year', icon: 'broken-bank' }]), states };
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

const BUILD = { prices, political, terrain, resources, freight, shortages, flows, confidence, industry, railways };

/** overlay(env, id, args) -> overlay data (s.9); a phase not built yet -> { locked: true, phase }. */
export function overlay(env, id, args = {}) {
  const o = OVERLAYS.find((x) => x.id === id);
  if (!o) throw new Error(`overlay: unknown id "${id}" (known: ${OVERLAYS.map((x) => x.id).join(', ')})`);
  if (!o.data) return { id, group: o.group, locked: true, phase: o.phase, legend: [], states: [], note: `Not yet: ${o.phase} fills this overlay.` };
  const out = BUILD[id](env, args ?? {});
  const explain = out.explain; delete out.explain;
  if (explain) out.states.forEach((x, s) => { x.explain = explain(s); });
  return { name: o.name, ...out };
}
