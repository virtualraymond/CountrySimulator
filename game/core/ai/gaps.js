// AI use of the Phase 10 commands (INDEX s.7 gaps closed by core/fiscal: state_build, nudge, lend_abroad; specs/P7-ai.md
// s.4.2 surplus order steps 4-5, s.8 Works desk; tables/ai_personalities.md s.3.5, s.3.6). Commands only, checked
// with the handlers' own rules first, so the AI raises no 'command-rejected'.
//
// Works desk (works.js calls these after scoring):
//   stateBuild: the desk's best option passes its bar (1.2; 0.8 when the band is over / surplus or the works programme
//     is on = surplus step 4 "fund the best Works project above 0.8"), the Economic system lets the state build it,
//     (no slider gate: state works pay as they buy), the band is not short / freeze, n has nothing queued and govRoom:
//     state_build { state, type, size = investment.sizeOf (the private rule on the return; audit M8) } (rail lines:
//     projectSize(scale, R x hurdle, hurdle) with R as the return ratio; PROVISIONAL).
//   nudge subsidy: a type on the archetype chain (build weight > 1) whose return is under the hurdle by at most 3 points
//     and whose site inputs or good are short (shortage signal > 0), cost 5% x its private buildings' weekly revenue
//     <= 5% of S (tbl-ai 3.5): nudge { subsidy, type, on: true } adds the type to the full-subsidy list (treasury covers its losses;
//     the 5% cost test stays as the AI's spending gate; PROVISIONAL).
//   nudge licence: a type whose main good sat at the floor 26+ weeks (ai.tw.floor) while a private site of it is being
//     built: nudge { licence, type, rate 0.05 } for 52 weeks.
//   One nudge a desk run.
// (The AI lend step, surplus order step 5, is gone: no state-to-state loans, V3WAY-17DEC s.7. lend_abroad is refused.)

import { projectSize, sizeOf, staffCap, minSizeOf, limitRoom, queuedLevels, siteLimit, INVEST } from '../finance/investment.js';
import { mintingWeek } from '../fiscal/index.js';
import { labourParams } from '../labour/params.js';
import { joblessOf } from '../labour/market.js';
import { freePeasants } from '../labour/plots.js';
import { HELD, ports, portCapacity } from '../trade/legs.js';
import { HOOKS } from '../hooks.js';
import { eosMult } from '../scale.js';
import { recipeOf } from '../production.js';
import { listServices, baseOf } from '../state.js';
import { atS } from '../services.js';
import * as stateBuild from '../fiscal/statebuild.js';
import * as rail from '../trade/rail.js';
import * as levies from '../fiscal/levies.js';
import { CONSTRUCTION, serviceOf } from '../finance/construction.js';
import { LINE, N_LINE } from '../fiscal/consts.js';
import { HOLDER } from '../money.js';
import * as people from '../people.js';
import { bureauOf } from '../politics/bureaucracy.js';
import { buildWeight } from './personality.js';
import { BAND } from './score.js';
import { aiReason } from './reasons.js';
import { issue, mainGood, nid, capitalState } from './util.js';

export const GAPS = Object.freeze({ SUBSIDY_RATE: 0.05, SUBSIDY_WEEKS: 260, SUBSIDY_GAP: 0.03, SUBSIDY_SPEND: 0.05,
  LICENCE_RATE: 0.05, LICENCE_WEEKS: 52, FLOOR_WEEKS: 26, LEND_MARGIN: 0.01, FREIGHT_STEP: 3 });

const legSizeOf = (ctx, l) => rail.legSize(ctx.world, ctx.tables, l) || 1;

/** worksStateBuild(ctx, n, best, bar, audit) -> true when a state_build was issued. best = { R, c } of works.run. */
export function worksStateBuild(ctx, n, best, bar, audit = null) {
  const denied = why => { if (audit) audit.orderHold = why; return false; };
  const { world } = ctx, F = world.fiscal, ai = world.ai;
  if (!F || !best || !(best.R >= bar)) return false;
  if (ai.band[n] === BAND.SHORT || ai.band[n] === BAND.FREEZE) return denied('budget_band');
  if ((F.queue ?? []).some((q) => q.nation === n)) return denied('waiting_queue');
  if (!govRoom(ctx, n)) return denied('government_capacity');
  const c = best.c, u = c.perUnit;
  // investment audit M8 (a), 16 Dec 2026: sized by the private rule on the return (investment.sizeOf: projectSize(scale,
  // ret, hurdle), at least MIN_SIZE, a new line at most its import gap, under the level limit); was the benefit ratio R
  let size = c.leg !== undefined ? Math.max(0.5, projectSize(c.scale, best.R * u.hurdle, u.hurdle)) : sizeOf(c);
  const args = { state: ctx.tables.states.rows[c.state].id, type: c.type, size };
  if (c.leg !== undefined) {   // P10 rail lines: the candidate's leg; state_build counts track levels
    args.leg = ctx.tables.legs.rows[c.leg].id;
    args.size = size = Math.max(0.1, Math.min(size, c.maxSize) / legSizeOf(ctx, c.leg));
  } else {                     // owner decision (c) of 16 Dec 2026: no more than the free workers can staff (rule 1)
    args.size = size = staffCap(c, size);
    if (size < minSizeOf(c)) return denied('minimum_size');
  }
  const why = stateBuild.check(ctx, n, args);
  if (why) return denied(why);
  if (!issue(ctx, n, 'state_build', args)) return denied('order_rejected');
  aiReason(ctx, n, 'works', 'build', { target: { type: 'building', id: c.type, state: args.state }, amount: size,
    because: [{ factor: 'benefit_ratio', value: best.R }, { factor: 'bar', value: bar }, { factor: 'cost_unit', value: u.cost }] });
  return true;
}

/**
 * Construction sector growth, Victoria 3's rule (Raymond, 18 Dec 2026, "use vic3 rule"; buildings-construction.md). V3 sizes
 * the sector by money, not by the queue (common/ai_strategies/00_default_strategy.txt wanted_construction_output, in V3
 * construction points a week): 2 + 8 x GDP / 2M (at most 10; the free construction every V3 country gets from GDP, which
 * our nations lack, so the sector must make it), + (investment_pool_income - 7,500) / 750, + fixed_income / 5,000 (at most
 * 200), + total_population / 2M (at most 100), + 10 from 2M people. V3 ranks and strategies add nothing (no ranks here).
 * Money: V3 pm_wooden_buildings (common/production_methods/13_construction.txt) makes 2 construction a level
 * (country_construction_add = 2) from 25 fabric + 75 wood (goods_input_*_add) at base cost 20 each
 * (common/goods/00_goods.txt), so a V3 point is 1,000 of goods at base prices, and that is all a V3 building costs. Our
 * building pays its points at the sector's goods (the service base price) plus its site materials, so our full bill of a
 * point is that base price + the mean site materials a point (buildings.json build.materials ÷ crewWeeks over the rows
 * with a V3 tier, at base prices). A V3 pound is
 * (our full bill a point ÷ 1,000) of our money.
 * People: the same level employs 1,000 (800 laborers + 100 clerks + 100 bureaucrats, level_scaled), so 500 a V3 point; a
 * V3 person is (our sector staff a point ÷ 500) of our people.
 * Pool income: investment_pool_income is the money added to the pool for investment a week. Ours is the owners'
 * dividends net of covers (flows.payoutBase) less what was paid to their households as income (flows.divHH, the V3
 * split, finance/dividends.js) and the income tax the pool paid, averaged over POOL_EMA (our smoothing, not V3's).
 * Government income is the treasury's weekly taxes and minting.
 */
export const SECTOR = Object.freeze({
  V3_CP_COST: 1000, V3_CP_STAFF: 500,                    // V3 pounds and people a V3 construction point (see above)
  GDP_MIN: 2, GDP_MAX: 10, GDP_PER: 2e6, GDP_K: 8,       // add 2 + 8 x GDP ÷ 2M, at most 10
  POOL_FREE: 7500, POOL_PER: 750,                        // investment_pool_income: - 7,500, ÷ 750
  POOL_EMA: 1 / 13,                                      // weekly weight of the pool income average (ours: a quarter)
  INCOME_PER: 5000, INCOME_MAX: 200,                     // fixed_income ÷ 5,000, at most 200
  POP_PER: 2e6, POP_MAX: 100, POP_KICK: 2e6, KICK: 10,   // total_population ÷ 2M (at most 100); + 10 from 2M
  CRITICAL: 0.75, EXCESSIVE: 1.05,                       // MONEY_SPENDING_CONSTRUCTION_CRITICAL / _EXCESSIVE_THRESHOLD
  GOV_BASE: 1, GOV_PER_CP: INVEST.SITES_PER_CP,          // CONSTRUCTION_MAX_NUM_GOVERNMENT_BUILDING_CONSTRUCTIONS_BASE / _SCALED, in our units (INVEST)
  PLACE_BASE: 1000, PLACE_CAPITAL: 250, PLACE_NO_STAFF: 0.01,   // GOVERNMENT_BUILDING_BASE_VALUE, _STATE_CAPITAL_FACTOR, _NO_AVAILABLE_WORKFORCE_FACTOR
  PLACE_FIRST_POP: 250000, PLACE_FIRST: 1.5,             // GOVERNMENT_BUILDING_STATE_POP_CONSTRUCTION_SECTOR_IMPORTANCE_THRESHOLD / _MULT
});

/** sectorLevel(tables) -> { perLevel: points a level makes a week, staff: people a level employs (pop units) } of the base method. */
function sectorLevel(tables) {
  const mrow = tables.methods?.rows?.find((r) => r.building === CONSTRUCTION);
  return { perLevel: (mrow?.outputs?.[0]?.qty ?? 0) * 12 / 52, staff: (mrow?.staff ?? []).reduce((t, x) => t + (x.qty ?? 0), 0) };
}

/** v3People(tables) -> V3 people one of our people stands for: 500 a point of ours ÷ our staff a point. */
function v3People(tables) {
  const { perLevel, staff } = sectorLevel(tables);
  return staff > 0 ? SECTOR.V3_CP_STAFF * perLevel / staff : 0;
}

/** siteMaterials(tables) -> [{ g, q }]: the mean site materials a construction point over the buildings with a V3 tier. */
const matCache = new WeakMap();
function siteMaterials(tables) {
  let out = matCache.get(tables);
  if (out) return out;
  const rows = (tables.buildings?.rows ?? []).filter((r) => r.build?.v3 && r.build.crewWeeks > 0), acc = new Map();
  for (const r of rows) for (const m of r.build.materials ?? []) {
    const g = tables.goods.index.get(m.good);
    if (g !== undefined) acc.set(g, (acc.get(g) ?? 0) + m.qty / r.build.crewWeeks / rows.length);
  }
  out = [...acc].map(([g, q]) => ({ g, q }));
  matCache.set(tables, out);
  return out;
}

/**
 * notePoolIn(world): weekly, after taxes and the month-end return (investment stage). invest.poolIn[n] moves POOL_EMA
 * toward this week's pool income: payoutBase - divHH (dividend income paid to the owners' households) - the pool's
 * income tax. Created at this week's value.
 */
export function notePoolIn(world) {
  const inv = world.invest, nN = world.nations?.ownersCash?.length ?? 0;
  if (!inv || !nN || !world.flows?.payoutBase) return;
  const fresh = !(inv.poolIn?.length === nN);
  if (fresh) inv.poolIn = new Float64Array(nN);
  for (let n = 0; n < nN; n++) {
    const x = poolInWeek(world, n);
    inv.poolIn[n] = fresh ? x : inv.poolIn[n] + (x - inv.poolIn[n]) * SECTOR.POOL_EMA;
  }
}

function poolInWeek(world, n) {
  return (world.flows.payoutBase?.[n] ?? 0) - (world.flows.divHH?.[n] ?? 0) - (world.households?.ownTax?.[n] ?? 0);
}

/**
 * wantedConstruction(ctx, n) -> { want, made, cp, f, poolIn, terms: { gdp, pool, income, pop } } or null, all points in
 * ours: V3's wanted construction a week for nation n (above), the points its sector can make now (V3's actual
 * output: open levels x staffing x the input factor, so a level short of materials makes less; siteLimit's cp) and its
 * open capacity (siteLimit's cap). f is our money a V3 pound, poolIn the pool income a week used.
 */
export function wantedConstruction(ctx, n) {
  const { world, tables } = ctx, sv = world.services, F = world.fiscal;
  const k = serviceOf(tables);
  if (!sv || k < 0) return null;
  const nS = world.dims.nStates, nK = sv.band.length / nS;
  let s0 = -1, nOwn = 0, pop = 0;
  for (let s = 0; s < nS; s++) if (world.states.nation[s] === n) { if (s0 < 0) s0 = s; nOwn++; pop += world.households?.pop?.[s] ?? 0; }
  if (s0 < 0) return null;
  const K = sv.base[s0 * nK + k];                        // the sector's goods a point, at base prices where it is made
  if (!(K > 0) || !(sectorLevel(tables).perLevel > 0)) return null;
  let bill = K;
  for (const m of siteMaterials(tables)) bill += m.q * baseOf(world, tables, s0, m.g);
  const S = SECTOR, f = bill / S.V3_CP_COST;   // our money a V3 pound
  const gdp = Math.min(S.GDP_MAX, S.GDP_MIN + S.GDP_K * Math.max(0, world.nations.outputYear?.[n] ?? 0) / f / S.GDP_PER);
  const poolIn = world.invest?.poolIn?.length > n ? world.invest.poolIn[n] : poolInWeek(world, n);
  const pool = Math.max(0, poolIn / f - S.POOL_FREE) / S.POOL_PER;
  const incomeWeek = (F?.taxAvg?.[n] ?? 0) + mintingWeek(world, n, nOwn);
  const income = Math.min(S.INCOME_MAX, Math.max(0, incomeWeek) / f / S.INCOME_PER);
  const people = pop * v3People(tables);
  const popT = Math.min(S.POP_MAX, people / S.POP_PER) + (people >= S.POP_KICK ? S.KICK : 0);
  const lim = siteLimit(ctx, n);   // made: V3's actual output (open, staffed levels at their materials' input factor)
  const terms = { gdp, pool, income, pop: popT };
  return { want: terms.gdp + terms.pool + terms.income + terms.pop, made: lim.cp, cp: lim.cap, f, poolIn, terms };
}

/**
 * govRoom(ctx, n) -> true while nation n's AI may add a government construction: those queued or being built (each order or
 * state site counts one, whatever its levels) stay under GOV_BASE + GOV_PER_CP x the points its sector makes a week (V3
 * CONSTRUCTION_MAX_NUM_GOVERNMENT_BUILDING_CONSTRUCTIONS_*). Every AI state order passes it: works, sector and freight.
 */
export function govRoom(ctx, n) {
  const { world } = ctx;
  let gov = 0;
  for (const q of world.fiscal?.queue ?? []) if (q.nation === n) gov++;
  for (const x of world.sites ?? []) if (stateBuild.isStateSite(x) && world.states.nation[x.state] === n) gov++;
  return gov < SECTOR.GOV_BASE + SECTOR.GOV_PER_CP * siteLimit(ctx, n).cp;
}

/** freeHands(world, tables, s) -> workers state s could give a new sector level: jobless and plot hands, free peasants. */
function freeHands(world, tables, s) {
  const LP = labourParams(tables), H = world.households, p = LP.ha;
  if (p < 0 || !H?.employed || !world.labour) return Infinity;
  return joblessOf(world, LP, s, p) + (H.onPlot?.[s * LP.nP + p] ?? 0) + (LP.WP?.[p] && LP.co >= 0 ? freePeasants(world, tables, s) : 0);
}

/**
 * worksConstruction(ctx, n) -> true when a state_build of one construction sector level was issued. V3's rule (above):
 * while the points the sector made are under EXCESSIVE x wanted, the AI adds a level, a priority item when under CRITICAL x
 * wanted. Pace: govRoom, and the works desk orders it before its other projects (V3 queues the critical need first). Place, V3's government building score: PLACE_BASE, +
 * PLACE_CAPITAL in the capital, x PLACE_NO_STAFF where the free hands cannot staff a level, x PLACE_FIRST in a state over
 * PLACE_FIRST_POP (V3 people) with no sector yet; material prices play no part. The queue of sites plays no part either.
 */
export function worksConstruction(ctx, n) {
  const { world, tables } = ctx, F = world.fiscal, S = SECTOR;
  if (!F || world.week < 1) return false;
  if (world.ai.band[n] === BAND.SHORT || world.ai.band[n] === BAND.FREEZE) return false;
  const w = wantedConstruction(ctx, n);
  if (!w || !(w.made < S.EXCESSIVE * w.want)) return false;
  if (!govRoom(ctx, n)) return false;
  const { staff } = sectorLevel(tables), person = v3People(tables);
  const has = new Set();
  for (const bd of world.buildings) if (bd.type === CONSTRUCTION && !bd.closed && bd.capacity > 0) has.add(bd.state);
  for (const q of F.queue ?? []) if (q.type === CONSTRUCTION) has.add(q.state);
  for (const x of world.sites ?? []) if (x.type === CONSTRUCTION && !x.done && !x.abandoned) has.add(x.state);
  const cap = capitalState(world, tables, n), score = [];
  for (let s = 0; s < world.dims.nStates; s++) {
    if (world.states.nation[s] !== n) continue;
    let v = S.PLACE_BASE + (s === cap ? S.PLACE_CAPITAL : 0);
    if (freeHands(world, tables, s) < staff) v *= S.PLACE_NO_STAFF;
    const people = (world.households?.pop?.[s] ?? 0) * person;
    if (!has.has(s) && people > S.PLACE_FIRST_POP) v *= S.PLACE_FIRST;
    score.push({ s, v });
  }
  score.sort((a, b) => b.v - a.v || a.s - b.s);
  const priority = w.made < S.CRITICAL * w.want;
  if ((F.queue ?? []).filter((q) => q.nation === n).length >= stateBuild.SB.AI_QUEUE) return false;   // the AI's own queue limit
  for (const { s } of score) {
    const args = { state: tables.states.rows[s].id, type: CONSTRUCTION, size: 1, priority };
    if (stateBuild.check(ctx, n, args) || !issue(ctx, n, 'state_build', args)) continue;
    aiReason(ctx, n, 'works', 'build', { target: { type: 'building', id: CONSTRUCTION, state: args.state }, amount: 1,
      because: [{ factor: 'construction_wanted', value: w.want }, { factor: 'construction_made', value: w.made }] });
    return true;
  }
  return false;
}

/** V3 MONEY_SPENDING_INFRASTRUCTURE_CRITICAL_THRESHOLD / _DESIRED_THRESHOLD: carriers' capacity ÷ what is asked of them. */
export const FREIGHT = Object.freeze({ CRITICAL: 0.8, DESIRED: 1.2 });

/**
 * freightNeeds(ctx, n) -> [{ s, type, ratio, size }] for nation n's states: each carrier type's capacity a week against what
 * is asked of it there, as Victoria 3 compares infrastructure made with infrastructure used. Wagon yard: haulage its levels
 * can make ÷ haulage wanted. Port: shipping made ÷ shipping wanted (its only limit, legs.portCapacity), or 0 where goods
 * are sent and no port stands. Railway: rail freight made ÷ wanted. Listed only below DESIRED; size = levels that bring
 * the ratio to DESIRED.
 */
export function freightNeeds(ctx, n) {
  const { world, tables } = ctx, L = world.legs, nS = world.dims.nStates, svc = listServices(tables), nK = svc.length;
  const k = (id) => svc.findIndex((r) => r.id === id);
  const kH = k('haulage'), kS = k('shipping'), kR = k('railfreight');
  const perLevel = (type, kk) => recipeOf(tables, { type }).outputs.find((x) => x.item.kind === 'service' && x.item.idx === kk)?.perCap ?? 0;
  const made = new Float64Array(nS * nK);
  for (const bd of world.buildings) {
    // Plan against installed levels. The separate access check still needs an open port.
    if ((bd.into != null && bd.into >= 0) || !(bd.capacity > 0) || world.states.nation[bd.state] !== n) continue;
    for (const o of recipeOf(tables, bd).outputs) {
      if (o.item.kind === 'service') made[bd.state * nK + o.item.idx] += o.perCap * bd.capacity * HOOKS.blocOut(world, tables, bd) * eosMult(world, tables, bd);   // x Power Bloc principles
    }
  }
  const P = ports(world, tables), sv = world.services, D = FREIGHT.DESIRED, out = [];   // a port's goods limit is its shipping (portCapacity)
  const levelsFor = (m, u, per) => (per > 0 ? Math.ceil((D * u - m) / per) : 1);
  for (let s = 0; s < nS; s++) {
    if (world.states.nation[s] !== n) continue;
    const want = (kk) => (kk >= 0 ? sv.demand[atS(world, s, kk)] ?? 0 : 0), have = (kk) => (kk >= 0 ? made[s * nK + kk] : 0);
    const uH = want(kH);
    if (uH > 0 && have(kH) < D * uH) out.push({ s, type: 'wagonyard', ratio: have(kH) / uH, size: levelsFor(have(kH), uH, perLevel('wagonyard', kH)) });
    const uP = (L.portUsed?.[s] ?? 0) + (L.held?.[s * HELD.N + HELD.port] ?? 0), mP = portCapacity(P.levels[s]), uS = want(kS);
    const rP = uP > 0 && !(mP > 0) ? 0 : Infinity, rS = uS > 0 ? have(kS) / uS : Infinity;   // rP 0: goods sent where no port stands
    if (Math.min(rP, rS) < D) {
      const size = rS < D ? levelsFor(have(kS), uS, perLevel('port', kS)) : 1;
      out.push({ s, type: 'port', ratio: Math.min(rP, rS), size });
    }
    const uR = want(kR);
    if (uR > 0 && have(kR) < D * uR) out.push({ s, type: rail.RAIL_TYPE, ratio: have(kR) / uR, size: 1 });
  }
  return out;
}

/**
 * worksFreight(ctx, n) -> true when a freight carrier (port, wagon yard, railway track) was ordered. Victoria 3's rule for
 * infrastructure (Raymond, 17 Dec 2026: the AI builds carriers where freight is short): a carrier is wanted where its capacity
 * is under DESIRED x what is asked of it (freightNeeds), and is a priority order, ahead of the nation's other government
 * projects, under CRITICAL. Worst ratio first; at most FREIGHT_STEP (3) levels an order, sized to the room left under the
 * level limit; none of the type queued or being built in the state; one order a run (the desk runs every 4 weeks), none
 * while the nation's queue is half full, and govRoom.
 */
export function worksFreight(ctx, n) {
  const { world, tables } = ctx, F = world.fiscal, L = world.legs;
  if (!F || !L?.held || world.week < 1) return false;
  if (world.ai.band[n] === BAND.SHORT || world.ai.band[n] === BAND.FREEZE) return false;
  const busy = (s, type) => (F.queue ?? []).some((q) => q.nation === n && q.state === s && q.type === type)
    || (world.sites ?? []).some((x) => !x.done && !x.abandoned && x.state === s && x.type === type);
  if ((F.queue ?? []).filter((q) => q.nation === n).length >= stateBuild.SB.AI_QUEUE / 2) return false;   // leave the queue room
  if (!govRoom(ctx, n)) return false;   // V3's cap on government constructions (SECTOR.GOV_*)
  const wants = freightNeeds(ctx, n).sort((a, b) => a.ratio - b.ratio || a.s - b.s);
  for (const w of wants) {
    const s = w.s;
    if (busy(s, w.type)) continue;
    let size = Math.max(1, Math.min(w.size, GAPS.FREIGHT_STEP));   // in steps: the first levels open sooner
    if (w.type !== rail.RAIL_TYPE) {
      const room = limitRoom(ctx, s, w.type) - queuedLevels(ctx, s, w.type);
      size = Math.min(size, Math.floor(room + 1e-9));
      if (!(size >= 1)) continue;
    }
    const priority = w.ratio < FREIGHT.CRITICAL;
    const args = { state: tables.states.rows[s].id, type: w.type, size, freight: true, priority };
    if (stateBuild.check(ctx, n, args) || !issue(ctx, n, 'state_build', args)) continue;
    aiReason(ctx, n, 'works', 'build', { target: { type: 'building', id: w.type, state: args.state }, amount: size,
      because: [{ factor: 'freight_capacity_ratio', value: w.ratio }, { factor: 'priority', value: priority ? 1 : 0 }] });
    return true;
  }
  return false;
}

/**
 * worksBureaucracy(ctx, n) -> true when a Government offices level was ordered because Bureaucracy is short (used above produced: tax and
 * dividend waste, core/politics/bureaucracy.js). One level, in the state with the most people that has none queued or being built;
 * the same rules as worksFreight (band, queue room, govRoom). Reason 'build' with the balance.
 */
export function worksBureaucracy(ctx, n) {
  const { world, tables } = ctx, F = world.fiscal;
  if (!F || world.week < 1 || !tables.buildings?.index?.has(GOV_TYPE)) return false;
  if (world.ai.band[n] === BAND.SHORT || world.ai.band[n] === BAND.FREEZE) return false;
  const bu = bureauOf(world, tables, n);
  if (!(bu.balance < 0)) return false;
  if ((F.queue ?? []).filter((q) => q.nation === n).length >= stateBuild.SB.AI_QUEUE / 2) return false;
  if (!govRoom(ctx, n)) return false;
  const busy = (s) => (F.queue ?? []).some((q) => q.nation === n && q.state === s && q.type === GOV_TYPE)
    || (world.sites ?? []).some((x) => !x.done && !x.abandoned && x.state === s && x.type === GOV_TYPE);
  const heads = people.stateSums(world).heads;
  const order = [];
  for (let s = 0; s < world.dims.nStates; s++) if (world.states.nation[s] === n && !busy(s)) order.push(s);
  order.sort((a, b) => heads[b] - heads[a] || a - b);
  for (const s of order) {
    const args = { state: tables.states.rows[s].id, type: GOV_TYPE, size: 1 };
    if (stateBuild.check(ctx, n, args) || !issue(ctx, n, 'state_build', args)) continue;
    aiReason(ctx, n, 'works', 'build', { target: { type: 'building', id: GOV_TYPE, state: args.state }, amount: 1,
      because: [{ factor: 'bureaucracy_produced', value: bu.produced }, { factor: 'bureaucracy_used', value: bu.used }, { factor: 'bureaucracy_short', value: -bu.balance }] });
    return true;
  }
  return false;
}
const GOV_TYPE = 'government_offices';

/** weeklyRevenue(world, n, type) -> Σ last week's revenue of n's private buildings of the type. */
function weeklyRevenue(world, n, type) {
  let r = 0;
  for (const b of world.buildings) {
    if (b.type !== type || b.closed || world.states.nation[b.state] !== n || (b.ownerType ?? HOLDER.OWNERS) !== HOLDER.OWNERS) continue;
    r += Math.max(0, b.acct?.revenue ?? 0);
  }
  return r;
}

/** worksNudge(ctx, n, d, all, S) -> true when one nudge was issued (subsidy first, then licence). */
export function worksNudge(ctx, n, d, all, S) {
  const { world, tables } = ctx;
  if (!world.fiscal) return false;
  const F = levies.ensureLevies(world), mine = F.nudges.filter((x) => x.nation === n);
  // subsidy
  let pick = null;
  for (const c of all) {
    const u = c.perUnit, gap = u.hurdle - u.ret;
    if (!(gap > 0 && gap <= GAPS.SUBSIDY_GAP) || !(u.signal > 0) || !(buildWeight(d.arch, c.type) > 1)) continue;
    if (mine.some((x) => x.type === c.type) || levies.fullSubsidyOf(world, n).includes(c.type)) continue;
    if (!pick || gap < pick.gap) pick = { c, gap };
  }
  // Phase 10 tuning (PROVISIONAL): a subsidy is spending (surplus order step 6), so none while the cash band is
  // short or frozen; the licence fee below is revenue and stays open
  const banded = world.ai.band[n] === BAND.SHORT || world.ai.band[n] === BAND.FREEZE;
  if (pick && !banded) {
    const cost = GAPS.SUBSIDY_RATE * weeklyRevenue(world, n, pick.c.type);
    const args = { kind: 'subsidy', type: pick.c.type, on: true };
    if (cost <= GAPS.SUBSIDY_SPEND * S && !levies.checkNudge(ctx, n, args) && issue(ctx, n, 'nudge', args)) {
      aiReason(ctx, n, 'works', 'nudge', { target: { type: 'building', id: pick.c.type }, amount: GAPS.SUBSIDY_RATE,
        because: [{ factor: 'below_hurdle', value: pick.gap }, { factor: 'shortage', value: pick.c.perUnit.signal }, { factor: 'cost_week', value: cost }] });
      return true;
    }
  }
  // licence fee; none while the cash band is in surplus (owner answer to REVIEW-MONEY-FLOW Q1, 16 Dec 2026: the surplus
  // order cancels licence fees, treasury.js step 3e, and the desk adds no new revenue in a surplus)
  const nG = world.dims.nGoods, floor = world.ai.tw?.floor;
  if (!floor || world.ai.band[n] === BAND.SURPLUS) return false;
  const types = new Set();
  for (const site of world.sites ?? []) {
    if (site.done || site.abandoned || site.retool || site.owner !== n || (site.ownerType ?? HOLDER.OWNERS) !== HOLDER.OWNERS) continue;
    types.add(site.type);
  }
  for (const type of [...types].sort()) {
    const g = mainGood(tables, { type });
    if (g < 0 || floor[n * nG + g] < GAPS.FLOOR_WEEKS || mine.some((x) => x.type === type)) continue;
    const args = { kind: 'licence', type, rate: GAPS.LICENCE_RATE, weeks: GAPS.LICENCE_WEEKS };
    if (levies.checkNudge(ctx, n, args) || !issue(ctx, n, 'nudge', args)) continue;
    aiReason(ctx, n, 'works', 'nudge', { target: { type: 'building', id: type }, amount: -GAPS.LICENCE_RATE,
      because: [{ factor: 'floor_weeks', value: floor[n * nG + g] }] });
    return true;
  }
  return false;
}
