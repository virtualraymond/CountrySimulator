// Detail requests (P9 U1; specs/P9-screens.md s.4). Read-only on the world; every reply is plain JSON (no typed
// arrays, no live world objects).
//
//   answerDetail(env, { what, id, args }) -> data
//     env = { sim, hist, me }   (hist: worker/history.js; me: the player's nation index)

import { DETAIL_KINDS } from './protocol.js';
import { explain, PREVIEWS } from './explain/index.js';
import { overlay } from './overlays.js';
import { whyTrail } from './why.js';
import { HOLDER } from '../core/money.js';
import { MODE_IDS } from '../core/trade/legs.js';

/** plain(x) -> a JSON-safe deep copy (typed arrays -> arrays, Maps -> objects, non-finite -> null). */
export function plain(x) {
  return JSON.parse(JSON.stringify(x, (k, v) => {
    if (ArrayBuffer.isView(v)) return Array.from(v);
    if (v instanceof Map) return Object.fromEntries(v);
    if (v instanceof Set) return [...v];
    if (typeof v === 'number' && !Number.isFinite(v)) return null;
    return v;
  }));
}

const stateIdx = (t, x) => {
  if (/^\d+$/.test(String(x))) return Number(x);
  const i = t.states.index.get(x);
  if (i == null) throw new Error(`detail: unknown state "${x}"`);
  return i;
};
const buildingIdx = (w, x) => {
  if (/^\d+$/.test(String(x))) { const i = Number(x); if (!w.buildings[i]) throw new Error(`detail: no building ${i}`); return i; }
  const i = w.buildings.findIndex((b) => b.id === x);
  if (i < 0) throw new Error(`detail: unknown building "${x}"`);
  return i;
};

function building(env, id) {
  const { sim } = env, w = sim.world, t = sim.tables, b = buildingIdx(w, id), bd = w.buildings[b];
  const rec = plain(bd);
  rec.index = b;
  rec.heldByGood = t.goods.rows.map((r) => bd.held?.[r.id] ?? 0);   // goods order
  rec.loans = (w.credit?.loans ?? []).filter((L) => L.bType === HOLDER.BUILDING && L.bId === b)
    .map((L) => ({ id: L.id, bank: L.bank, kind: L.kind, principal: L.principal, arrears: L.arrears, rate: L.rate, weekly: L.weekly,
      missedMonths: L.missedMonths ?? 0, foreign: L.foreign ? 1 : 0 }));
  rec.owners = { nation: bd.ownerNation ?? w.states.nation[bd.state], type: bd.ownerType ?? 'owners' };
  return rec;
}

function state(env, id) {
  const { sim } = env, w = sim.world, t = sim.tables, s = stateIdx(t, id), nG = w.dims.nGoods, m = w.markets;
  const buildings = [];
  w.buildings.forEach((b, i) => { if (b.state === s) buildings.push({ index: i, id: b.id, type: b.type, method: b.method, capacity: b.capacity,
    built: b.built, run: b.run, profit: b.acct.profit, closed: b.closed ? 1 : 0, mothballed: b.mothballed ? 1 : 0 }); });
  const sites = (w.sites ?? []).filter((x) => x.state === s && !x.done && !x.abandoned)
    .map((x) => ({ id: x.id, type: x.type, size: x.size, frac: x.crewWeeks > 0 ? x.workDone / x.crewWeeks : 1, weeks: x.weeks, stall: x.stall }));
  const goods = [];
  for (let g = 0; g < nG; g++) {
    const i = s * nG + g;
    goods.push({ good: t.goods.rows[g].id, value: m.price[i] * (m.demand[i] + m.supply[i]), made: w.flows.made[i], demand: m.demand[i], band: m.band[i] });
  }
  const top = goods.slice().sort((a, b) => b.value - a.value || a.good.localeCompare(b.good)).slice(0, 5);
  return { index: s, id: t.states.rows[s].id, nation: w.states.nation[s], buildings, sites, topGoods: top,
    short: goods.filter((x) => x.band > 0).map((x) => x.good), glut: goods.filter((x) => x.band < 0).map((x) => x.good) };
}

function route(env, key) {
  const { sim } = env, w = sim.world;
  const r = (w.trade?.routes ?? []).find((x) => String(x.key) === String(key));
  if (!r) throw new Error(`detail: no route "${key}"`);
  const out = plain(r);
  out.modeIds = Array.from(r.modes ?? [], (m) => MODE_IDS[m] ?? '?');
  return out;
}

function tech(env, id) {
  const { sim } = env, w = sim.world, t = sim.tables;
  const i = t.techs?.index?.get(id);
  if (i == null) return { id, known: [], row: null, cost: null, note: 'This map has no tech table.' };
  const nT = t.techs.rows.length, known = [];
  for (let n = 0; n < w.dims.nNations; n++) if (w.nations.tech?.[n * nT + i]) known.push(t.nations.rows[n].id);
  const R = w.research;
  const cost = R?.cost ? Array.from({ length: w.dims.nNations }, (_, n) => R.cost[n * nT + i] ?? null) : null;
  return { id, row: plain(t.techs.rows[i]), known, cost };
}

function preview(env, args) {
  const kind = args?.kind;
  if (kind === 'crisis') return explain(env, `crisis:${args.args?.nation}:${args.args?.card}`);
  const fn = PREVIEWS[kind];
  if (!fn) return { title: kind, icon: 'lock', lines: [], pending: true, hint: `Not yet: no preview for "${kind}".` };
  return fn(env, args.args ?? {});
}

function reasons(env, args = {}) {
  const t = env.sim.tables;
  const norm = (x) => (x == null ? undefined : typeof x === 'object' ? x : { id: t.nations.index.get(x) ?? x });
  return plain(env.hist?.reasons({ ...args, actor: norm(args.actor), target: norm(args.target) }) ?? []);
}

/** answerDetail(env, msg) -> plain data for the `detail` reply (throws on a bad request). */
export function answerDetail(env, { what, id, args } = {}) {
  if (!DETAIL_KINDS.includes(what)) throw new Error(`detail: unknown kind "${what}" (known: ${DETAIL_KINDS.join(', ')})`);
  switch (what) {
    case 'explain': return plain(explain(env, id));
    case 'why': return plain(whyTrail(env, id ?? args?.ref));
    case 'series': return plain(env.hist.series(args ?? {}));
    case 'overlay': return plain(overlay(env, id, args ?? {}));
    case 'building': return building(env, id);
    case 'state': return state(env, id);
    case 'route': return route(env, id);
    case 'preview': return plain(preview(env, args ?? { kind: id }));
    case 'tech': return tech(env, id);
    case 'reasons': return reasons(env, args ?? {});
    default: throw new Error(`detail: "${what}" not answered`);
  }
}
