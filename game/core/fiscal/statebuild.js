// State works queue (INDEX s.7 gap "state_build", P5-budget "state works queue"; capital.md s.1, s.6 line "State works",
// buildings.md s.9; tables/laws.md Economic system) and named state projects (levee, irrigation: harvest cards H08 C,
// H09 C, events.md). Phase 10 scope-gaps.
//
// state_build { state, type, size?, priority? } queues a TREASURY project; the queue is the nation's plan (max 8).
// Month end (6.3b, after the works programme): an item whose state or type is no longer allowed is dropped (reason
// 'state_build_dropped'); the head of each nation's queue starts when the STATE_WORKS slider is
// above 0 and the treasury, after the 13-week buffer, covers the first month's cash (pay as you go, capital.md open
// point 8: no bond is sold for it; a deficit later is the 6.4 deficit issue). One start a month per nation (PROV).
// Started sites are TREASURY-owned, purpose 'state', no equity, no loan, and are funded every month end with
//   want_i = level x max(0, 1.2 x weeks of next month x cost_i / weeks_i - cash_i)     (works.fund rule x the slider)
// paid TREASURY -> SITE and booked on line STATE_WORKS. The finished building opens TREASURY-owned (firms.openVintage).
// Law (laws.md Economic system; politics FX.stateBuild, Victoria 3's numbers): the state's guaranteed share of the nation's
// construction: Traditionalism 0.75, Laissez-faire 0.25, Interventionism 0.5, Command Economy 0.9. The state may build any type
// under every step; infrastructure (INFRA_TYPES, public rows, canal / levee rows) never counts toward the share.
// The share is a guarantee with private priority, not a hard cap: the nation's construction = the build cost of its live sites
// (state and private). Only while private construction is live or waiting (a live private site, or investors' unfunded queue
// world.invest.unfunded > 0) is a new project refused at check time ('law_share') once the state's non-infrastructure share of
// that total is already at the cap; with no private construction the state may use all of it. A queued one waits at month end
// (not dropped). No privatisation command exists. No politics: open.
//
// Named projects (no building row exists for a levee or irrigation): { nation, state, kind, weeks, perWeek } paid
// weekly TREASURY -> the state's households (the crews' wages, basis 'heads'), booked STATE_WORKS; done ->
// world.fiscal.levee[s] = 1 / irrigation[s] += 1 (per state; read by core/events/harvest.js). PROVISIONAL: no materials, no
// labour market hire; cost = design pounds x local Farmhand wage / the full-map Farmhand wage (28.8 a year).

import { HOLDER, pay } from '../money.js';
import { MONTH_WEEKS } from '../state.js';
import * as people from '../people.js';
import * as investment from '../finance/investment.js';
import { unitBuildCost } from '../finance/firms.js';
import { buildingOpen } from '../research/gates.js';
import * as rail from '../trade/rail.js';
import { LINE, FISCAL, INFRA_TYPES } from './consts.js';
import { levelOf, bookSpend, bookSite, bufferOf, isPublicRow } from './budget.js';

export const SB = Object.freeze({
  MAX_QUEUE: 8,              // queued projects per nation (PROV)
  DEFAULT_SIZE: 1,           // capacity units when the command gives none (PROV)
  INFRA_EXTRA: Object.freeze(['canal', 'levee', 'school', 'harbour']),   // infrastructure rows by id (laws.md Market economy list)
  // named projects (events.md H08 C, H09 C): design pounds at the full-map Farmhand wage, weeks of work
  IRRIGATION_COST: 300000, IRRIGATION_WEEKS: 52,
  LEVEE_COST: 100000, LEVEE_WEEKS: 26,       // PROV: no design number; a third of an irrigation level, half a year at priority
  FULL_WF: 28.8 / 52,                        // full-map Farmhand wage a week (FISCAL.HEAD_FARMHAND_YEAR / 52)
});

const nid = (ctx, n) => ctx.tables.nations.rows[n]?.id ?? n;

/** ensureState(world): queue fields on world.fiscal (created lazily so saves made before Phase 10 load). */
export function ensureState(world) {
  const F = world.fiscal, nN = world.dims.nNations;
  F.queue ??= [];                                   // { nation, state, type, size, week, priority }
  F.projects ??= [];                                // { nation, state, kind, weeks, perWeek, cost }
  if (!F.statePaid || F.statePaid.length !== nN) F.statePaid = new Float64Array(nN);
  if (!F.stateStarted || F.stateStarted.length !== nN) F.stateStarted = new Int32Array(nN);
  const nS = world.dims.nStates;                    // named works in place: levee 0/1, irrigation levels
  if (!F.levee || F.levee.length !== nS) F.levee = new Uint8Array(nS);
  if (!F.irrigation || F.irrigation.length !== nS) F.irrigation = new Uint8Array(nS);
  return F;
}

/** isInfra(tables, type) -> an infrastructure type (always open to state works under every Economic system step). */
export function isInfra(tables, type) {
  return INFRA_TYPES.includes(type) || SB.INFRA_EXTRA.includes(type) || isPublicRow(tables, type);
}

/** lawAllows(world, tables, n, type) -> true: every Economic system step lets the state build any type (the share limits it, shareAllows). */
export function lawAllows() { return true; }

/**
 * shareAllows(ctx, n, type, cost) -> the state's non-infrastructure share of the nation's live construction (build cost of
 * live sites, state + private) is under FX.stateBuild, or no private construction is live or waiting. Infrastructure: always true.
 */
export function shareAllows(ctx, n, type) {
  const { world, tables } = ctx, cap = world.lawFx?.stateBuild?.[n];
  if (cap === undefined || !world.politics || cap >= 1 || isInfra(tables, type)) return true;
  let all = 0, state = 0, priv = world.invest?.unfunded?.[n] > 0;
  for (const site of world.sites ?? []) {
    if (site.done || site.abandoned || site.owner !== n) continue;
    const c = site.cost ?? 0;
    all += c;
    if (site.ownerType === HOLDER.TREASURY && site.purpose === 'state') { if (!isInfra(tables, site.type)) state += c; }
    else priv = true;
  }
  return !priv || state < cap * all - 1e-9;
}

/** isStateSite(site) -> a live TREASURY site of the state works queue. */
/**
 * privatize(ctx, n): month end, Laissez-faire only (FX.privatize; V3 forced privatisation). Sells ONE state-owned (TREASURY),
 * non-infrastructure building to the owners' pool at book (capacity x base unit build cost): the pool pays the treasury, the
 * building turns private (ownerType OWNERS, as firms.bankrupt moves ownership). Best return first (profitMonth per level).
 * Skipped when the pool cannot pay. Whole buildings are sold (a level cannot be split off). Money moves, none is created.
 */
export function privatize(ctx, n) {
  const { world, tables } = ctx;
  if (!(world.lawFx?.privatize?.[n] > 0) || !world.politics) return;
  let best = -1, bestR = -Infinity;
  for (let b = 0; b < world.buildings.length; b++) {
    const bd = world.buildings[b];
    if (bd.ownerType !== HOLDER.TREASURY || (bd.ownerNation ?? world.states.nation[bd.state]) !== n || isInfra(tables, bd.type)) continue;
    if (bd.closed || !(bd.capacity > 0)) continue;
    const r = (bd.profitMonth ?? 0) / bd.capacity;
    if (r > bestR) { bestR = r; best = b; }
  }
  if (best < 0) return;
  const bd = world.buildings[best];
  const price = bd.capacity * unitBuildCost(world, tables, bd.type, bd.state, { base: true });
  if (!(price > 0) || !(world.nations.ownersCash[n] >= price)) return;
  pay(world, HOLDER.OWNERS, n, HOLDER.TREASURY, n, price);
  bd.ownerType = HOLDER.OWNERS; bd.ownerNation = n; bd.book = price;
  ctx.reason({ kind: 'invest', actor: { type: 'nation', id: nid(ctx, n) }, act: 'privatized', target: { type: 'building', id: bd.type },
    where: { state: bd.state }, amount: price, because: [{ factor: 'return', value: bestR }] });
}

export const isStateSite = (site) => !site.done && !site.abandoned && site.ownerType === HOLDER.TREASURY && site.purpose === 'state';

/**
 * check(ctx, n, a) -> reject code or null for state_build args { state, type, size?, leg? }: unknown_state, not_own,
 * unknown_type, locked (gate), law_share (state share of construction over the cap), range (size), full (queue). P10 rail lines: a railway is laid on a
 * leg at the state (leg id or index; none given: the leg with the most unmet traffic), size in track levels; bad_leg
 * (not at the state, no rail allowed, closed), no_leg (no leg at the state can take rail).
 */
export function check(ctx, n, a) {
  const { world, tables } = ctx;
  const s = typeof a.state === 'number' ? a.state : tables.states.index.get(a.state);
  if (s === undefined || s < 0 || s >= world.dims.nStates) return 'unknown_state';
  if (world.states.nation[s] !== n) return 'not_own';
  if (!tables.buildings?.index?.has(a.type)) return 'unknown_type';
  if (!buildingOpen(world, tables, n, a.type)) return 'locked';
  if (a.size !== undefined && !(typeof a.size === 'number' && Number.isFinite(a.size) && a.size > 0)) return 'range';
  const row = tables.buildings.rows[tables.buildings.index.get(a.type)];
  if (!(investment.crewPerUnit(row) > 0)) return 'unknown_type';      // a row with no build rule cannot be a site
  if (a.type === rail.RAIL_TYPE && rail.linesOn(world, tables)) {
    if (a.leg !== undefined) {
      const l = rail.legIndex(tables, a.leg);
      if (l < 0 || !rail.legsAt(world, tables, s).some((x) => x.leg === l)) return 'bad_leg';
    } else if (!rail.bestLegAt(world, tables, s)) return 'no_leg';
  }
  const F = ensureState(world);
  if (F.queue.filter((q) => q.nation === n).length >= SB.MAX_QUEUE) return 'full';
  // the level limit: built levels, live sites and the projects already waiting in the queue all take room
  if (!(a.type === rail.RAIL_TYPE && rail.linesOn(world, tables))
    && investment.limitRoom(ctx, s, a.type) - investment.queuedLevels(ctx, s, a.type) + 1e-9 < (a.size ?? SB.DEFAULT_SIZE)) return 'no_room';
  if (!shareAllows(ctx, n, a.type)) return 'law_share';
  return null;
}

/** enqueue(ctx, n, a, ai = false): push (priority: before the nation's other items); ai: issued by the AI (item.ai = 1). */
export function enqueue(ctx, n, a, ai = false) {
  const { world, tables } = ctx, F = ensureState(world);
  const s = typeof a.state === 'number' ? a.state : tables.states.index.get(a.state);
  const item = { nation: n, state: s, type: a.type, size: a.size ?? SB.DEFAULT_SIZE, week: world.week, priority: a.priority ? 1 : 0 };
  if (ai) item.ai = 1;
  if (a.type === rail.RAIL_TYPE && rail.linesOn(world, tables)) {   // P10 rail lines: size = track levels on item.leg
    const x = a.leg !== undefined ? rail.legsAt(world, tables, s).find((y) => y.leg === rail.legIndex(tables, a.leg)) : rail.bestLegAt(world, tables, s);
    if (x) { item.leg = x.leg; item.end = x.end; }
  }
  if (item.priority) {
    const at = F.queue.findIndex((q) => q.nation === n);
    if (at < 0) F.queue.push(item); else F.queue.splice(at, 0, item);
  } else F.queue.push(item);
}

// ---------------------------------------------------------------- player orders on the waiting queue (17 Dec 2026)
// state_build_move { index, dir: 'up' | 'down', state?, type? } swaps n's index-th waiting project with its neighbour among
// n's own items; state_build_cancel { index, state?, type? } removes it. index counts n's own waiting items (0 = next to
// start, the order the Construction screen lists). state / type, when given, must match the item (the queue moved since
// the player looked: 'stale'). Cancelling costs nothing: a waiting project has been paid nothing (pay as you go);
// started sites are not in the queue and cannot be cancelled here (design/ai-and-ui.md).

/** queueAt(F, n, index) -> position in F.queue of n's index-th own item, or -1. */
function queueAt(F, n, index) {
  for (let i = 0, k = 0; i < F.queue.length; i++) if (F.queue[i].nation === n && k++ === index) return i;
  return -1;
}

/** checkQueueOrder(ctx, n, a, move) -> reject code or null: range (index, dir), no_project, stale, edge (move past an end). */
export function checkQueueOrder(ctx, n, a, move = false) {
  const { world, tables } = ctx, F = ensureState(world);
  if (!Number.isInteger(a.index) || a.index < 0) return 'range';
  if (move && a.dir !== 'up' && a.dir !== 'down') return 'range';
  const at = queueAt(F, n, a.index);
  if (at < 0) return 'no_project';
  const q = F.queue[at];
  if (a.type !== undefined && a.type !== q.type) return 'stale';
  if (a.state !== undefined) {
    const s = typeof a.state === 'number' ? a.state : tables.states.index.get(a.state);
    if (s !== q.state) return 'stale';
  }
  if (move && queueAt(F, n, a.dir === 'up' ? a.index - 1 : a.index + 1) < 0) return 'edge';
  return null;
}

/** moveQueued(ctx, n, a): swap n's a.index-th item with the one before (up) or after (down) it among n's items. */
export function moveQueued(ctx, n, a) {
  const F = ensureState(ctx.world);
  const i = queueAt(F, n, a.index), j = queueAt(F, n, a.dir === 'up' ? a.index - 1 : a.index + 1);
  if (i < 0 || j < 0) return;
  [F.queue[i], F.queue[j]] = [F.queue[j], F.queue[i]];
}

/** cancelQueued(ctx, n, a): remove n's a.index-th waiting item; nothing was paid, nothing is refunded. */
export function cancelQueued(ctx, n, a) {
  const F = ensureState(ctx.world), at = queueAt(F, n, a.index);
  if (at < 0) return;
  const [q] = F.queue.splice(at, 1);
  ctx.reason({ kind: 'invest', actor: { type: 'nation', id: nid(ctx, n) }, act: 'state_build_cancelled', target: { type: 'building', id: q.type },
    where: { state: q.state }, amount: q.size });
}

/** firstMonth(cost, weeks, wk) -> the works rule's first month of cash: 1.2 x wk x cost / weeks. */
export const firstMonth = (cost, weeks, wk) => FISCAL.FUND_MARGIN * wk * cost / Math.max(1, weeks);

/**
 * startQueued(ctx, n, nextMonth): month end. Head of n's queue: dropped (alert) when the state is no longer n's;
 * an AI item (q.ai: issued by the AI) is checked by the private investment rules again (investment.queuedCheck, audit M8: dropped when
 * held, waits for a site slot or the start limit, size re-capped); started when level(STATE_WORKS) > 0 and treasury -
 * buffer >= first month's cash.
 */
export function startQueued(ctx, n, nextMonth, monthWeeks) {
  const { world, tables } = ctx, F = ensureState(world);
  const at = F.queue.findIndex((q) => q.nation === n);
  if (at < 0) return;
  const q = F.queue[at];
  if (world.states.nation[q.state] !== n || !buildingOpen(world, tables, n, q.type)) {
    F.queue.splice(at, 1);
    ctx.reason({ kind: 'invest', actor: { type: 'nation', id: nid(ctx, n) }, act: 'state_build_dropped', target: { type: 'building', id: q.type },
      where: { state: q.state }, amount: q.size });
    return;
  }
  if (!(levelOf(world, n, LINE.STATE_WORKS) > 0) || F.forced[n]) return;
  if (q.ai === 1 && world.invest) {                         // investment audit M8 (a): an AI item meets the private rules again
    const chk = investment.queuedCheck(ctx, n, q);
    if (chk.wait) return;
    if (chk.drop) {
      F.queue.splice(at, 1);
      ctx.reason({ kind: 'invest', actor: { type: 'nation', id: nid(ctx, n) }, act: 'state_build_dropped', target: { type: 'building', id: q.type },
        where: { state: q.state }, amount: q.size, because: [{ factor: chk.drop, value: 1 }] });
      return;
    }
    q.size = chk.size;
  }
  const row = tables.buildings.rows[tables.buildings.index.get(q.type)];
  const weeks = investment.buildWeeks(investment.crewPerUnit(row));
  if (q.ai !== 1 && !(q.leg >= 0)) {                       // the room may have been taken while it waited (private builds): fit it, or drop it
    const fit = Math.floor(investment.limitRoom(ctx, q.state, q.type) + 1e-9);
    if (fit < 1) {
      F.queue.splice(at, 1);
      ctx.reason({ kind: 'invest', actor: { type: 'nation', id: nid(ctx, n) }, act: 'state_build_dropped', target: { type: 'building', id: q.type },
        where: { state: q.state }, amount: q.size, because: [{ factor: 'no_room', value: 1 }] });
      return;
    }
    if (fit < q.size) q.size = fit;
  }
  const size = q.leg >= 0 ? q.size * rail.legSize(world, tables, q.leg) : q.size;   // P10 rail lines: levels x leg size
  if (!(size > 0)) { F.queue.splice(at, 1); return; }
  const cost = investment.projectCost(ctx, q.type, q.state, size);
  if (!shareAllows(ctx, n, q.type)) return;           // over the state's share of construction: waits
  const need = firstMonth(cost, weeks, MONTH_WEEKS[nextMonth]);
  const room = world.nations.treasury[n] - bufferOf(world, n, monthWeeks);
  if (!(room >= need)) return;
  F.queue.splice(at, 1);
  const i = investment.startSite(ctx, { state: q.state, type: q.type, owner: n, ownerType: HOLDER.TREASURY, purpose: 'state',
    size, cost, equity: 0, loan: 0, bank: -1, priority: !!q.priority, leg: q.leg, end: q.end });
  F.stateStarted[n] += 1;
  ctx.reason({ kind: 'invest', actor: { type: 'nation', id: nid(ctx, n) }, act: 'state_build', target: { type: 'building', id: q.type },
    where: { state: q.state }, amount: q.size, site: i,
    because: [{ factor: 'cost', value: cost }, { factor: 'treasury_room', value: room }, { factor: 'first_month', value: need }] });
}

/** fundState(ctx, n, nextMonth): month end. want_i = level x max(0, first month - cash_i); TREASURY -> SITE; line STATE_WORKS. */
export function fundState(ctx, n, nextMonth) {
  const { world } = ctx, F = ensureState(world), sites = world.sites ?? [];
  const lv = Math.max(0, levelOf(world, n, LINE.STATE_WORKS)), wk = MONTH_WEEKS[nextMonth];
  if (!(lv > 0)) return;
  for (let i = 0; i < sites.length; i++) {
    const site = sites[i];
    if (site.owner !== n || !isStateSite(site)) continue;
    const want = lv * Math.max(0, firstMonth(site.cost ?? 0, site.weeks, wk) - site.cash);
    if (!(want > 0)) continue;
    pay(world, HOLDER.TREASURY, n, HOLDER.SITE, i, want);
    F.statePaid[n] += want;
    bookSpend(world, n, LINE.STATE_WORKS, want);
    bookSite(world, n, want);                               // "sites": paid first under a revenue cap (budget.capToRevenue)
  }
}

// ---------------------------------------------------------------- named projects (levee, irrigation)

/** projectCost(world, s, kind) -> design pounds x Wf(s) / full-map Wf (PROVISIONAL scale to local wages). */
export function namedCost(world, s, kind) {
  const base = kind === 'irrigation' ? SB.IRRIGATION_COST : SB.LEVEE_COST;
  const wf = world.fiscal?.wf?.[s] > 0 ? world.fiscal.wf[s] : SB.FULL_WF;
  return base * wf / SB.FULL_WF;
}

/** addProject(ctx, n, s, kind): queue a named project (levee | irrigation) paid over its weeks. Returns its cost. */
export function addProject(ctx, n, s, kind) {
  const { world } = ctx;
  if (!world.fiscal) return 0;
  const F = ensureState(world);
  const weeks = kind === 'irrigation' ? SB.IRRIGATION_WEEKS : SB.LEVEE_WEEKS;
  const cost = namedCost(world, s, kind);
  F.projects.push({ nation: n, state: s, kind, weeks, perWeek: cost / weeks, cost });
  ctx.reason({ kind: 'budget', actor: { type: 'nation', id: nid(ctx, n) }, act: kind, where: { state: s }, amount: cost,
    because: [{ factor: 'weeks', value: weeks }, { factor: 'wage_farmhand', value: world.fiscal.wf[s] }] });
  return cost;
}

/** runProjects(ctx): weekly. Each project pays perWeek to its state's households (crew wages) until done. */
export function runProjects(ctx) {
  const { world } = ctx, F = world.fiscal;
  if (!F?.projects?.length) return;
  const keep = [];
  for (const p of F.projects) {
    if (world.states.nation[p.state] === p.nation) {
      const paid = people.hhPayIn(world, HOLDER.TREASURY, p.nation, p.state, p.perWeek, 'heads');
      bookSpend(world, p.nation, LINE.STATE_WORKS, paid);
      bookSite(world, p.nation, paid);
      ensureState(world).statePaid[p.nation] += paid;
      p.weeks -= 1;
    } else p.weeks = 0;                                     // the state changed hands: the works stop
    if (p.weeks > 0) { keep.push(p); continue; }
    if (world.states.nation[p.state] !== p.nation) continue;
    const nS = world.dims.nStates;
    if (p.kind === 'levee') F.levee[p.state] = 1;
    else F.irrigation[p.state] = Math.min(255, F.irrigation[p.state] + 1);
    ctx.reason({ kind: 'budget', actor: { type: 'nation', id: nid(ctx, p.nation) }, act: `${p.kind}_done`, where: { state: p.state }, amount: p.cost });
  }
  F.projects = keep;
}
