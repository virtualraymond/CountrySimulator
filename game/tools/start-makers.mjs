#!/usr/bin/env node
// Start makers sized to their buyers (design/economy-arc.md "Start makers are sized to their buyers", Raymond 19 Dec 2026).
//   node tools/start-makers.mjs [--weeks 13] [--dry]
// Why: since buildings cost Victoria 3's construction points, the two-year settle builds an eighth of what it used to, so
// the makers it used to build (tea, sugar, ranches, furniture, ports and the rest) were missing from the settled start:
// goods at the price cap, peasants with no works to go to, ports out of shipping. Victoria 3's 1836 history places them
// (common/history/buildings: 476 ranch levels, 261 tea, 205 tobacco, 162 furniture, 316 port levels in the whole world).
// Rule, per nation and good, over a short run of the start (investment, population, politics and AI held, as start-markets):
//   use = households' own orders of the good (market orders, never market totals) + what every start building buys of it a
//   week at full staff (its method's inputs times its economy of scale) - what overseas imports bring the nation;
//   made = every start building's output of it at full staff, economy of scale counted;
//   short = use - made; when positive the nation gets the fewest levels of the good's maker (the best start method it knows)
//   that make it at full staff, shared to its states by their use (largest remainder) within each state's level limit
//   (crop, slots, deposits); what its map cannot hold is first covered by the other nations' output beyond their own use,
//   and the rest goes to the continent's states with room, by their room.
// New levels are staffed in full from the state's jobless of each profession first, then by moving cottagers (with their
// share of the group's cash) into it, as tools/start-shipyards.mjs does. Households' orders follow the supply share of
// each good of a need (Victoria 3), so the run repeats until nothing is short. Ports come last: they make shipping, and
// imports drive shipping, so each port state's shipping orders are measured once the other makers are in and the port
// gets the levels that make 1.2x them (the AI's Victoria 3 infrastructure target, core/ai/gaps.js FREIGHT.DESIRED).
// Run after start-shipyards and start-universities, before start-markets, start-taxes and start-settle. Idempotent (it only adds).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadTables } from '../data/load.js';
import { createSim, runWeek, STAGES } from '../core/tick.js';
import { Book } from '../core/market/clearing.js';
import { HOLDER } from '../core/money.js';
import { plotGood as plotGoodOf } from '../core/households.js';
import { isRegionEnd } from '../core/trade/traders.js';
import { limitRoom, LIMIT } from '../core/finance/investment.js';
import { FREIGHT } from '../core/ai/gaps.js';
import { recipeOf } from '../core/production.js';
import { makeBuilding } from '../core/state.js';
import { labourParams } from '../core/labour/params.js';
import { cottageRate, freePeasants } from '../core/labour/plots.js';
import { linesOf, workers, joblessOf } from '../core/labour/market.js';
import { perLevel, eosStart, apportion } from './start-size.mjs';
import { startMethodOf, techsOf } from './start-methods.js';
import { ruleSetStartOnly } from './start-guard.mjs';

const GAME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HELD = ['investment', 'population', 'politics', 'ai'];
const EPS = 1e-6, sig = (x) => +x.toPrecision(6);

/**
 * measure(T, weeks) -> { world, hh, imp, plot, ship }: a short held run of the start (as tools/start-markets.mjs). Averages
 * over its second half: hh F64 nS x nG households' own orders a week; imp F64 nN x nG overseas imports a week into each
 * nation (routes' shipments from an overseas region); plot F64 nS x nG what peasant plots make, which no start row holds
 * (their grain, and the homespun fabric their free peasants can spin); ship F64 nS shipping ordered a week.
 */
export function measure(T, weeks = 13) {
  const sim = createSim({ tables: T, tablesHash: 'start-makers', seed: '1', startYear: 1836 }), world = sim.world;
  const nS = world.dims.nStates, nG = world.dims.nGoods, nN = world.dims.nNations;
  if (world.harvest) world.harvest.on = 0;
  const stages = STAGES.map((s) => (HELD.includes(s.id) ? { ...s, run() {} } : s));
  const hh = new Float64Array(nS * nG), plot = new Float64Array(nS * nG), imp = new Float64Array(nN * nG), ship = new Float64Array(nS);
  const kShip = T.services.rows.findIndex((r) => r.id === 'shipping'), nK = T.services.rows.length;
  const plotGood = plotGoodOf(T);
  const from = Math.floor(weeks / 2), n = weeks - from;
  const orig = Book.prototype.addBuyAt;
  let on = false;
  Book.prototype.addBuyAt = function (type, id, qty, ...rest) {
    if (on && type === HOLDER.HOUSEHOLDS && !this.isService && qty > 0 && this.state >= 0) hh[this.state * nG + this.item] += qty / n;
    return orig.call(this, type, id, qty, ...rest);
  };
  try {
    for (let w = 0; w < weeks; w++) {
      on = w >= from;
      runWeek(sim, { stages });
      if (w === 0 && world.continent.overseas) world.continent.overseas.cycleOn = 0;
      if (!on) continue;
      const gF = T.goods.index.get('fabric') ?? -1;
      for (const bd of world.buildings) {
        if (!bd.plot) continue;
        // the plot's grain as grown; its homespun at what the free peasants can spin (the families spin only what sells,
        // so what they made is held down where fabric is short of buyers, plots.js cottageOf)
        const spin = (cottageRate(T) ?? 0) * freePeasants(world, T, bd.state);
        for (const [g, q] of [[plotGood, bd.acct.made], [gF, spin]]) if (g >= 0 && q > 0) plot[bd.state * nG + g] += q / n;
      }
      for (const r of world.trade.routes) {
        if (!isRegionEnd(r.src) || isRegionEnd(r.dst)) continue;
        const q = r.avg ?? 0;
        if (q > 0) imp[world.states.nation[r.dst] * nG + r.good] += q / n;
      }
      if (kShip >= 0) for (let s = 0; s < nS; s++) ship[s] += (world.services.demand[s * nK + kShip] ?? 0) / n;
    }
  } finally { Book.prototype.addBuyAt = orig; }
  return { world, hh, imp, plot, ship };
}

/** flows(T, rows) -> { use, made } F64 nS x nG: start rows' inputs and outputs a week at full staff, economy of scale counted. */
export function flows(T, rows) {
  const nG = T.goods.rows.length, nS = T.states.rows.length;
  const use = new Float64Array(nS * nG), made = new Float64Array(nS * nG), memo = new Map();
  for (const r of rows) {
    if (!(r.levels > 0)) continue;   // a row with no method (public buildings) runs its type's default (makeBuilding)
    const s = T.states.index.get(r.state), k = eosStart(T, r) * r.levels;
    const key = `${r.method}|${r.state}`;
    let pl = memo.get(key);
    if (!pl) {
      // inputs, and a public building's running materials (recipe runGoods: bought and used the same week)
      pl = { in: T.goods.rows.map((g) => perLevel(T, r, g.id, 'inputs') + perLevel(T, r, g.id, 'runGoods')), out: T.goods.rows.map((g) => perLevel(T, r, g.id, 'outputs')) };
      memo.set(key, pl);
    }
    for (let g = 0; g < nG; g++) { use[s * nG + g] += k * pl.in[g]; made[s * nG + g] += k * pl.out[g]; }
  }
  return { use, made };
}

const real = (st) => st.nation && st.nation !== 'unclaimed';
const limitKey = (type) => (LIMIT[type]?.[0] === 'slot' ? `slot:${LIMIT[type][1]}` : `type:${type}`);
const withRows = (T, b, h) => ({ ...T,
  startBuildings: { ...T.startBuildings, rows: b, index: new Map(b.map((r, i) => [r.id, i])) },
  startHouseholds: { ...T.startHouseholds, rows: h, index: new Map(h.map((r, i) => [r.id, i])) } });

/** makerOf(T, nation, good) -> { type, method } of the building whose start method (the best the nation knows) makes `good` as
 * its main output, the one making most a level when several do; null when the nation knows none. */
export function makerOf(T, nation, good) {
  const techs = techsOf(T.nations.rows[T.nations.index.get(nation)]), ms = T.methods.rows;
  let best = null;
  for (const type of new Set(ms.filter((m) => m.outputs?.[0]?.good === good).map((m) => m.building))) {
    const ref = ms.find((m) => m.building === type && m.outputs?.[0]?.good === good);
    const id = startMethodOf(ms, type, techs, ref.id);
    const m = id && ms[T.methods.index.get(id)];
    if (m && m.outputs[0].good === good && (!best || m.outputs[0].qty > best.qty)) best = { type, method: id, qty: m.outputs[0].qty };
  }
  return best && { type: best.type, method: best.method };
}

/** svcPerLevel(T, row, service) -> the row's weekly output of a service per level at its method. */
export function svcPerLevel(T, row, svc) {
  const s = T.states.index.get(row.state), k = T.services.rows.findIndex((r) => r.id === svc);
  const r = recipeOf(T, makeBuilding(T, { id: row.id, type: row.type, state: s, capacity: 1, method: row.method }));
  return (r.outputs ?? []).reduce((a, x) => a + (x.item.kind === 'service' && x.item.idx === k ? x.perCap : 0), 0);
}

/** gain(T, type, had, add) -> economy-of-scale weighted levels that `add` new levels bring to a state already holding `had`. */
const gain = (T, type, had, add) => (had + add) * eosStart(T, { type, levels: had + add }) - had * eosStart(T, { type, levels: had });

/**
 * place(T, ctx, maker, want, states, weights, used, had, out) -> Map(state index -> levels): the fewest whole levels of `maker`
 * that make `want` a week (out: one level's output before economy of scale), shared to `states` by `weights` (largest
 * remainder) within each state's level limit (net of `used`, the levels this run already placed by limit key). had(s):
 * the maker's levels already in s.
 */
function place(T, ctx, maker, want, states, weights, used, had, out) {
  const key = limitKey(maker.type);
  const caps = states.map((s) => { const r = limitRoom(ctx, s, maker.type) - (used.get(`${s}|${key}`) ?? 0); return Number.isFinite(r) ? Math.max(0, Math.floor(r + 1e-9)) : 1e9; });
  const room = caps.reduce((a, c) => a + c, 0);
  let L = Math.min(room, Math.max(1, Math.ceil(want / out - 1e-9))), lv = [];
  for (;;) {
    lv = apportion(L, weights, caps);
    const made = states.reduce((a, s, i) => a + out * gain(T, maker.type, had(s), lv[i]), 0);
    if (made >= want - 1e-9 || L >= room) break;
    L += 1;
  }
  const res = new Map();
  states.forEach((s, i) => { if (lv[i] > 0) { res.set(s, lv[i]); used.set(`${s}|${key}`, (used.get(`${s}|${key}`) ?? 0) + lv[i]); } });
  return res;
}

/**
 * planMakers(T, bRows, m) -> { plan: [{ state, type, method, levels, good }], unmet: Map(good -> a week) }: the levels each
 * nation's short goods need (see the header), from a measure() of the start held in bRows. Ports are not planned here.
 */
export function planMakers(T, bRows, m) {
  const nG = T.goods.rows.length, nS = T.states.rows.length, ctx = { world: m.world, tables: T };
  const { use, made } = flows(T, bRows);
  const byNation = new Map();
  T.states.rows.forEach((st, s) => { if (real(st)) { if (!byNation.has(st.nation)) byNation.set(st.nation, []); byNation.get(st.nation).push(s); } });
  const levelsOf = new Map();   // `${s}|${type}` -> start levels there
  for (const r of bRows) { const k = `${T.states.index.get(r.state)}|${r.type}`; levelsOf.set(k, (levelsOf.get(k) ?? 0) + (r.levels ?? 0)); }
  const used = new Map(), plan = [], unmet = new Map(), left = new Map(), spare = new Map();   // good -> short the nations' maps cannot hold; other nations' output beyond their own use
  const add = (res, maker, g) => { for (const [s, L] of res) { plan.push({ state: T.states.rows[s].id, type: maker.type, method: maker.method, levels: L, good: T.goods.rows[g].id }); levelsOf.set(`${s}|${maker.type}`, (levelsOf.get(`${s}|${maker.type}`) ?? 0) + L); } };
  for (let g = 0; g < nG; g++) {
    const good = T.goods.rows[g].id;
    // Urban services and passenger trips are joint local outputs. Size once for the larger gap.
    if (good === 'transportation') continue;
    if (good === 'consumer_services') {
      for (const states of byNation.values()) for (const s of states) {
        const method = 'urban_centre.basic', type = 'urban_centre', state = T.states.rows[s].id;
        let want = 0;
        for (const id of ['consumer_services','transportation']) {
          const i = s*nG + T.goods.index.get(id);
          const per = perLevel(T,{id:'plan',type,state,method},id,'outputs');
          want = Math.max(want,(m.hh[i]+use[i]-made[i])/per);
        }
        if (want > EPS) add(new Map([[s,Math.ceil(want)]]),{type,method},g);
      }
      continue;
    }
    for (const [nation, states] of byNation) {
      const n = T.nations.index.get(nation);
      const u = states.map((s) => m.hh[s * nG + g] + use[s * nG + g]);
      const short = u.reduce((a, x) => a + x, 0) - (m.imp[n * nG + g] ?? 0) - states.reduce((a, s) => a + made[s * nG + g] + m.plot[s * nG + g], 0);
      if (!(short > EPS)) { spare.set(g, (spare.get(g) ?? 0) - short); continue; }
      const maker = makerOf(T, nation, good);
      if (!maker) { unmet.set(good, (unmet.get(good) ?? 0) + short); continue; }
      const out = perLevel(T, { id: 'plan', type: maker.type, state: T.states.rows[states[0]].id, method: maker.method }, good, 'outputs');
      if (!(out > 0)) continue;
      const res = place(T, ctx, maker, short, states, u, used, (s) => levelsOf.get(`${s}|${maker.type}`) ?? 0, out);
      add(res, maker, g);
      const got = [...res].reduce((a, [s, L]) => a + out * gain(T, maker.type, (levelsOf.get(`${s}|${maker.type}`) ?? 0) - L, L), 0);
      if (got < short - EPS) left.set(g, (left.get(g) ?? 0) + short - got); else spare.set(g, (spare.get(g) ?? 0) + got - short);
    }
  }
  // what a nation's map cannot hold: the continent's states with room, by their room, each on its own nation's method
  for (const [g, lack] of left) {
    const short = lack - (spare.get(g) ?? 0);   // other nations' spare output covers it first (they export it)
    if (!(short > EPS)) continue;
    const good = T.goods.rows[g].id, cand = [];
    for (const [nation, states] of byNation) { const mk = makerOf(T, nation, good); if (mk) for (const s of states) cand.push({ s, mk }); }
    if (!cand.length) { unmet.set(good, (unmet.get(good) ?? 0) + short); continue; }
    const type = cand[0].mk.type, out = perLevel(T, { id: 'plan', type, state: T.states.rows[cand[0].s].id, method: cand[0].mk.method }, good, 'outputs');
    const room = cand.map(({ s, mk }) => { const r = limitRoom(ctx, s, mk.type) - (used.get(`${s}|${limitKey(mk.type)}`) ?? 0); return Number.isFinite(r) ? Math.max(0, r) : 0; });
    const res = place(T, ctx, { type, method: cand[0].mk.method }, short, cand.map((c) => c.s), room, used, (s) => levelsOf.get(`${s}|${type}`) ?? 0, out);
    for (const [s, L] of res) {
      const mk = cand.find((c) => c.s === s).mk;
      plan.push({ state: T.states.rows[s].id, type: mk.type, method: mk.method, levels: L, good });
      levelsOf.set(`${s}|${mk.type}`, (levelsOf.get(`${s}|${mk.type}`) ?? 0) + L);
    }
    const got = [...res].reduce((a, [s, L]) => a + out * gain(T, type, (levelsOf.get(`${s}|${type}`) ?? 0) - L, L), 0);
    if (got < short - EPS) unmet.set(good, (unmet.get(good) ?? 0) + short - got);
  }
  return { plan, unmet };
}

/**
 * planPorts(T, bRows, m) -> [{ state, type: 'port', method, levels }]: the levels each harbour state's port lacks to make
 * FREIGHT.DESIRED (1.2) x the shipping ordered there (m.ship), economy of scale counted: the AI's own Victoria 3 target
 * (core/ai/gaps.js freightNeeds), so the start opens where the AI wants its ports and their 400 points go to growth.
 */
export function planPorts(T, bRows, m, log = () => {}) {
  const plan = [];
  T.states.rows.forEach((st, s) => {
    if (!real(st) || !((st.harbour ?? 0) > 0) || !(m.ship[s] > EPS)) return;
    const rows = bRows.filter((r) => r.type === 'port' && r.state === st.id);
    const method = rows[0]?.method ?? startMethodOf(T.methods.rows, 'port', techsOf(T.nations.rows[T.nations.index.get(st.nation)]));
    if (!method) return;
    const out = svcPerLevel(T, { id: 'plan', type: 'port', state: st.id, method }, 'shipping');
    const had = rows.reduce((a, r) => a + (r.levels ?? 0), 0);
    const madeNow = out * had * eosStart(T, { type: 'port', levels: had });
    log(`ports: ${st.id} shipping ordered ${m.ship[s].toFixed(1)}/wk, port makes ${madeNow.toFixed(1)} at full staff`);
    const want = FREIGHT.DESIRED * m.ship[s];
    if (!(out > 0) || madeNow >= want - EPS) return;
    let L = 1;
    while (madeNow + out * gain(T, 'port', had, L) < want - EPS) L += 1;
    plan.push({ state: st.id, type: 'port', method, levels: L });
  });
  return plan;
}

/**
 * addMakers(T, bRows, hRows, plan) -> { levels, staffed, moved, thin }: adds the plan's levels to bRows (a new row when the
 * state has none of the type) and staffs them from hRows, both changed in place: each new line's workers come from the
 * state's jobless of the profession first, then from its cottagers (heads and their share of the group's cash move), who
 * keep at least KEEP of the state's people (tools/start-staff.mjs); short of that, the state's new lines share what is left.
 */
export const KEEP = 0.3;
export function addMakers(T, bRows, hRows, plan) {
  const bRow = new Map(bRows.map((r) => [r.id, r])), hRow = new Map(hRows.map((r) => [r.id, r]));
  const nationOf = (sid) => T.states.rows[T.states.index.get(sid)].nation;
  const added = new Map();   // row id -> levels added
  let levels = 0;
  for (const p of plan) {
    const id = `${p.state}:${p.type}`;
    let row = bRow.get(id);
    if (!row) {   // a new row takes the wage and hiring of the nation's own buildings of the type, else of the state's
      const near = bRows.find((r) => r.type === p.type && nationOf(r.state) === nationOf(p.state) && r.wage > 0) ?? bRows.find((r) => r.state === p.state && r.wage > 0);
      row = { id, state: p.state, type: p.type, method: p.method, levels: 0, built: 0, cash: 0, held: {}, sales: 0, loan: 0, wage: near?.wage ?? 0, emp: [], hireRate: near?.hireRate ?? 0.05 };
      bRow.set(id, row); bRows.push(row);
    }
    row.levels = sig((row.levels ?? 0) + p.levels); row.built = sig((row.built ?? 0) + p.levels);
    added.set(id, (added.get(id) ?? 0) + p.levels); levels += p.levels;
  }
  const T2 = withRows(T, bRows, hRows);
  const world = createSim({ tables: T2, tablesHash: 'start-makers', seed: 1 }).world;
  const LP = labourParams(T2), nP = LP.nP, H = world.households, co = LP.co, sid = (s) => T.states.rows[s].id;
  // what the new levels lack, per state: [{ row, i, p, d }]
  const lack = new Map();
  for (const bd of world.buildings) {
    if (bd.plot || !added.has(bd.id)) continue;
    const row = bRow.get(bd.id);
    row.emp ??= [];
    linesOf(T2, LP, bd).forEach((ln, i) => {
      for (let q = 0; q <= i; q++) row.emp[q] ??= 0;
      const d = ln.perCap * bd.capacity - row.emp[i];
      if (d > EPS) { if (!lack.has(bd.state)) lack.set(bd.state, []); lack.get(bd.state).push({ row, i, p: ln.p, d }); }
    });
  }
  let staffed = 0, moved = 0, thin = 0;
  for (const [s, list] of lack) {
    const cott = hRow.get(`${sid(s)}:${LP.ids[co]}`);
    let pop = 0;
    for (let p = 0; p < nP; p++) pop += H.heads[s * nP + p];
    const perHead = (p) => {   // workers a head of profession p (the cottagers' share, by the professions' part, where it has none)
      const g = s * nP + p, gc = s * nP + co;
      if (H.heads[g] > EPS) return workers(world, LP, s, p) / H.heads[g];
      return H.heads[gc] > EPS ? workers(world, LP, s, co) / H.heads[gc] * LP.PW[p] / LP.PW[co] : 0;
    };
    const want = new Float64Array(nP), job = new Float64Array(nP), need = new Float64Array(nP);
    for (const x of list) want[x.p] += x.d;
    let needAll = 0;
    for (let p = 0; p < nP; p++) {
      if (!(want[p] > EPS)) continue;
      job[p] = Math.min(want[p], Math.max(0, joblessOf(world, LP, s, p)));
      const r = perHead(p);
      need[p] = p === co || !(r > 0) ? 0 : (want[p] - job[p]) / r;
      needAll += need[p];
    }
    const spare = Math.max(0, (cott?.heads ?? 0) - KEEP * pop), f = needAll > spare ? spare / needAll : 1;
    if (f < 1) thin += 1;
    const got = new Float64Array(nP);
    for (let p = 0; p < nP; p++) {
      got[p] = job[p];
      const h = need[p] * f;
      if (!(h > EPS) || !cott) continue;
      const id = `${sid(s)}:${LP.ids[p]}`;
      let to = hRow.get(id);
      if (!to) { to = { ...cott, id, heads: 0, cash: 0, onPlot: 0 }; hRow.set(id, to); hRows.push(to); }
      const cash = cott.cash * h / cott.heads;
      to.heads = sig(to.heads + h); to.cash = sig((to.cash ?? 0) + cash);
      cott.heads = sig(cott.heads - h); cott.cash = sig(cott.cash - cash);
      moved += h; got[p] += h * perHead(p);
    }
    for (const x of list) {
      const e = want[x.p] > 0 ? x.d * Math.min(1, got[x.p] / want[x.p]) : 0;
      if (!(e > EPS)) continue;
      x.row.emp[x.i] = sig(x.row.emp[x.i] + e);
      staffed += e;
    }
  }
  return { levels, staffed, moved, thin };
}

/**
 * sizeMakers(T, bRows, hRows, { weeks, passes, log }) -> { plan, unmet }: the whole rule on rows changed in place: makers
 * of short goods, measured and added again until a pass adds nothing (households' orders follow supply), then ports the same way.
 */
export function sizeMakers(T, bRows, hRows, { weeks = 13, passes = 6, log = () => {} } = {}) {
  const all = [];
  let unmet = new Map();
  for (const [what, planOf] of [['makers', (m) => planMakers(T, bRows, m)], ['ports', (m) => ({ plan: planPorts(T, bRows, m, log), unmet })]]) {
    for (let k = 0; k < passes; k++) {
      const m = measure(withRows(T, bRows, hRows), weeks);
      const r = planOf(m);
      unmet = r.unmet;
      if (!r.plan.length) break;
      const a = addMakers(T, bRows, hRows, r.plan);
      all.push(...r.plan);
      const by = new Map();
      for (const p of r.plan) by.set(p.type, (by.get(p.type) ?? 0) + p.levels);
      log(`${what} pass ${k + 1}: ${a.levels} levels (${[...by].map(([t, L]) => `${t} ${L}`).join(', ')}); staffed ${a.staffed.toFixed(1)} workers, ${a.moved.toFixed(1)} heads of cottagers moved${a.thin ? `, ${a.thin} states short of peasants` : ''}`);
    }
  }
  return { plan: all, unmet };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  ruleSetStartOnly(GAME, 'start-makers');
  const DRY = process.argv.includes('--dry');
  const wi = process.argv.indexOf('--weeks'), WEEKS = wi > 0 ? Number(process.argv[wi + 1]) : 13;
  const dir = (d) => pathToFileURL(path.join(GAME, d) + path.sep);
  const read = (name) => { const f = path.join(GAME, 'data/aurelith', name), raw = fs.readFileSync(f, 'utf8'); return { f, raw, table: JSON.parse(raw) }; };
  const write = ({ f, raw, table }) => {
    const head = raw.replace(/\r\n/g, '\n').split('\n').filter((l) => !/^\s{4}\{/.test(l));
    const open = head.findIndex((l) => /"rows":\s*\[/.test(l)), rows = table.rows;
    const out = [...head.slice(0, open + 1), ...rows.map((r, i) => '    ' + JSON.stringify(r) + (i < rows.length - 1 ? ',' : '')), ...head.slice(open + 1)];
    fs.writeFileSync(f, out.join('\n').replace(/\n/g, raw.includes('\r\n') ? '\r\n' : '\n'));
  };
  const SB = read('startBuildings.json'), SH = read('startHouseholds.json');
  const { tables: T } = await loadTables([dir('data/tables'), dir('data/aurelith')]);
  SH.table.rows = T.startHouseholds.rows.map((r) => ({ ...r }));   // as the game reads them (old Farm Laborers rows folded into Laborers)
  const { plan, unmet } = sizeMakers(T, SB.table.rows, SH.table.rows, { weeks: WEEKS, log: (s) => console.log(`start-makers: ${s}`) });
  const tot = new Map();
  for (const p of plan) tot.set(p.type, (tot.get(p.type) ?? 0) + p.levels);
  console.log(`start-makers: added ${[...tot].sort((a, b) => b[1] - a[1]).map(([t, L]) => `${t} ${L}`).join(', ') || 'nothing'}`);
  if (unmet.size) console.log(`start-makers: no maker the nation knows or room on the map for ${[...unmet].map(([g, q]) => `${g} ${q.toFixed(0)}/wk`).join(', ')}`);
  if (!DRY) { write(SB); write(SH); console.log('start-makers: wrote startBuildings.json and startHouseholds.json'); }
}
