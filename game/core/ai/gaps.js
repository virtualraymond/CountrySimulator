// AI use of the Phase 10 commands (INDEX s.7 gaps closed by core/fiscal: state_build, nudge, lend_abroad; specs/P7-ai.md
// s.4.2 surplus order steps 4-5, s.8 Works desk; tables/ai_personalities.md s.3.5, s.3.6). Commands only, checked
// with the handlers' own rules first, so the AI raises no 'command-rejected'.
//
// Works desk (works.js calls these after scoring):
//   stateBuild: the desk's best option passes its bar (1.2; 0.8 when the band is over / surplus or the works programme
//     is on = surplus step 4 "fund the best Works project above 0.8"), the Economic system lets the state build it,
//     (no slider gate: state works pay as they buy), the band is not short / freeze and n has nothing queued:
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

import { projectSize, sizeOf, staffCap, minSizeOf, limitRoom, queuedLevels, crewPerUnit, buildWeeks } from '../finance/investment.js';
import { HELD, CAPACITY } from '../trade/legs.js';
import { recipeOf } from '../production.js';
import { listServices } from '../state.js';
import * as stateBuild from '../fiscal/statebuild.js';
import * as rail from '../trade/rail.js';
import * as levies from '../fiscal/levies.js';
import { CONSTRUCTION, serviceOf } from '../finance/construction.js';
import { LINE, N_LINE } from '../fiscal/consts.js';
import { HOLDER } from '../money.js';
import { buildWeight } from './personality.js';
import { BAND } from './score.js';
import { aiReason } from './reasons.js';
import { issue, mainGood, nid } from './util.js';

export const GAPS = Object.freeze({ SUBSIDY_RATE: 0.05, SUBSIDY_WEEKS: 260, SUBSIDY_GAP: 0.03, SUBSIDY_SPEND: 0.05,
  LICENCE_RATE: 0.05, LICENCE_WEEKS: 52, FLOOR_WEEKS: 26, LEND_MARGIN: 0.01, FREIGHT_STEP: 3 });

const legSizeOf = (ctx, l) => rail.legSize(ctx.world, ctx.tables, l) || 1;

/** worksStateBuild(ctx, n, best, bar, spendS) -> true when a state_build was issued. best = { R, c } of works.run. */
export function worksStateBuild(ctx, n, best, bar) {
  const { world } = ctx, F = world.fiscal, ai = world.ai;
  if (!F || !best || !(best.R >= bar)) return false;
  if (ai.band[n] === BAND.SHORT || ai.band[n] === BAND.FREEZE) return false;
  if ((F.queue ?? []).some((q) => q.nation === n)) return false;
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
    if (size < minSizeOf(c)) return false;
  }
  if (stateBuild.check(ctx, n, args)) return false;
  if (!issue(ctx, n, 'state_build', args)) return false;
  aiReason(ctx, n, 'works', 'build', { target: { type: 'building', id: c.type, state: args.state }, amount: size,
    because: [{ factor: 'benefit_ratio', value: best.R }, { factor: 'bar', value: bar }, { factor: 'cost_unit', value: u.cost }] });
  return true;
}

/**
 * worksConstruction(ctx, n) -> true when a state_build of construction sector levels was issued. The sector grows with the
 * shortfall (Raymond, 18 Dec 2026; buildings-construction.md): while the nation's sites want more points than its sector
 * makes, the AI keeps ordering sector levels. Construction points are national, so the gap is the nation's: the points
 * wanted last week less the points sold (services.demand / sold hold the nation's figures in each of its states). A level
 * short of materials still adds points (it makes at least half, the input rule), so levels are counted at the share of
 * their full output they make now, never under one half. Orders are priority items, so sector sites come first among the
 * government's projects, inside the Economic System law's state share. Pace: the sector levels queued or being built stay
 * within what that share of last week's points builds at a site's full rate, so the sector grows as fast as its share
 * allows and an order made for a backlog that later clears stays small.
 */
export function worksConstruction(ctx, n) {
  const { world, tables } = ctx, F = world.fiscal, sv = world.services;
  const k = serviceOf(tables);
  if (!F || !sv || k < 0 || world.week < 1) return false;
  if (world.ai.band[n] === BAND.SHORT || world.ai.band[n] === BAND.FREEZE) return false;
  const nK = sv.band.length / world.dims.nStates;
  const mrow = tables.methods?.rows?.find((r) => r.building === CONSTRUCTION);
  const perLevel = (mrow?.outputs?.[0]?.qty ?? 0) * 12 / 52;   // one level makes its base method's points a month
  const own = [];
  for (let s = 0; s < world.dims.nStates; s++) if (world.states.nation[s] === n) own.push(s);
  if (!own.length || !(perLevel > 0)) return false;
  const i0 = own[0] * nK + k, sold = sv.sold ? sv.sold[i0] : sv.supply[i0], g = sv.demand[i0] - sold;
  if (!(g > 1e-6)) return false;
  let levels = 0;
  for (const bd of world.buildings) if (bd.type === CONSTRUCTION && !bd.closed && world.states.nation[bd.state] === n) levels += Math.max(0, bd.capacity - (bd.moth ?? 0));
  const each = perLevel * (levels > 0 ? Math.min(1, Math.max(0.5, sold / (levels * perLevel))) : 1);   // what a new level adds
  let coming = 0;
  for (const q of F.queue ?? []) if (q.nation === n && q.type === CONSTRUCTION) coming += q.size ?? 0;
  for (const x of world.sites ?? []) if (!x.done && !x.abandoned && x.nation === n && x.type === CONSTRUCTION) coming += x.size ?? 0;
  const row = tables.buildings.rows[tables.buildings.index.get(CONSTRUCTION)];
  const cw = row ? crewPerUnit(row) : 0, rate = cw > 0 ? cw / Math.max(1, buildWeeks(cw)) : 0;   // points a sector site takes a week
  const share = world.lawFx?.stateBuild?.[n] ?? 1;
  const pace = rate > 0 ? Math.max(1, Math.floor(share * sold / rate)) : 1;   // sector sites the state share keeps at full rate
  const size = Math.min(Math.ceil(g / each) - coming, pace - coming);
  if (!(size >= 1)) return false;
  const lab = world.households?.labour;
  own.sort((a, b) => (lab ? lab[b] - lab[a] : 0) || a - b);
  for (const s of own) {
    const args = { state: tables.states.rows[s].id, type: CONSTRUCTION, size, priority: true };
    if (stateBuild.check(ctx, n, args) || !issue(ctx, n, 'state_build', args)) continue;
    aiReason(ctx, n, 'works', 'build', { target: { type: 'building', id: CONSTRUCTION, state: args.state }, amount: size,
      because: [{ factor: 'points_short', value: g }] });
    return true;
  }
  return false;
}

/**
 * worksFreight(ctx, n) -> true when at least one freight carrier was ordered (Raymond, 17 Dec 2026: the AI builds ports,
 * wagon yards and railways where freight is short, as worksConstruction does for the construction sector). Per own state,
 * from the freight averages traders keep (world.legs.held: goods turned away a week; world.legs.shortPts: freight points
 * wanted but not sold): haulage short -> wagon yard, levels = points short / one level's output; shipping short or a full
 * port -> port, levels = the larger of points short / one level's output and orders over capacity / 40 a level; rail
 * freight short -> one railway track level on the state's best leg. At least one good a week must be turned away, none of
 * the type queued or being built in the state, at most FREIGHT_STEP (3) levels an order (the first levels open sooner),
 * sized to the room left under the level limit. One order a run, the most goods turned away first, and none while the
 * nation's queue is half full (the works desk keeps room).
 */
export function worksFreight(ctx, n) {
  const { world, tables } = ctx, F = world.fiscal, L = world.legs;
  if (!F || !L?.held || !L?.shortPts || world.week < 1) return false;
  if (world.ai.band[n] === BAND.SHORT || world.ai.band[n] === BAND.FREEZE) return false;
  const H = HELD, N = H.N, svc = listServices(tables);
  const perLevel = (type, id) => {
    const k = svc.findIndex((r) => r.id === id);
    const o = k < 0 ? null : recipeOf(tables, { type }).outputs.find((x) => x.item.kind === 'service' && x.item.idx === k);
    return o?.perCap ?? 0;
  };
  const busy = (s, type) => (F.queue ?? []).some((q) => q.nation === n && q.state === s && q.type === type)
    || (world.sites ?? []).some((x) => !x.done && !x.abandoned && x.state === s && x.type === type);
  if ((F.queue ?? []).filter((q) => q.nation === n).length >= stateBuild.SB.MAX_QUEUE / 2) return false;   // leave the queue room
  const wants = [];
  for (let s = 0; s < world.dims.nStates; s++) {
    if (world.states.nation[s] !== n) continue;
    const held = (j) => L.held[s * N + j], pts = (j) => L.shortPts[s * 3 + j];
    if (held(H.haulage) >= 1) { const p = perLevel('wagonyard', 'haulage'); wants.push({ s, type: 'wagonyard', size: p > 0 ? Math.ceil(pts(H.haulage) / p) : 1, why: held(H.haulage) }); }
    if (held(H.shipping) >= 1 || held(H.port) >= 1) {
      const p = perLevel('port', 'shipping');
      const size = Math.max(p > 0 ? Math.ceil(pts(H.shipping) / p) : 0, Math.ceil(held(H.port) / CAPACITY.portPerLevel), 1);
      wants.push({ s, type: 'port', size, why: held(H.shipping) + held(H.port) });
    }
    if (held(H.railfreight) >= 1) wants.push({ s, type: rail.RAIL_TYPE, size: 1, why: held(H.railfreight) });
  }
  // one order a run (the desk runs every 4 weeks): the most goods turned away first
  wants.sort((a, b) => b.why - a.why || a.s - b.s);
  for (const w of wants) {
    const s = w.s;
    if (busy(s, w.type)) continue;
    let size = Math.max(1, Math.min(w.size, GAPS.FREIGHT_STEP));   // in steps: the first levels open sooner
    if (w.type !== rail.RAIL_TYPE) {
      const room = limitRoom(ctx, s, w.type) - queuedLevels(ctx, s, w.type);
      size = Math.min(size, Math.floor(room + 1e-9));
      if (!(size >= 1)) continue;
    }
    const args = { state: tables.states.rows[s].id, type: w.type, size, freight: true };
    if (stateBuild.check(ctx, n, args) || !issue(ctx, n, 'state_build', args)) continue;
    aiReason(ctx, n, 'works', 'build', { target: { type: 'building', id: w.type, state: args.state }, amount: size,
      because: [{ factor: 'freight_turned_away', value: w.why }] });
    return true;
  }
  return false;
}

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
