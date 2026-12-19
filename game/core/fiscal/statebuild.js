// State works queue (INDEX s.7 gap "state_build", P5-budget "state works queue"; capital.md s.1, s.6 line "State works",
// buildings.md s.9; tables/laws.md Economic system) and named state projects (levee, irrigation: harvest cards H08 C,
// H09 C, events.md). Phase 10 scope-gaps.
//
// state_build { state, type, size?, priority? } queues a TREASURY project; the queue is the nation's plan (max 8).
// Every week (6.3b): an item whose state or type is no longer allowed is dropped (reason 'state_build_dropped'); every item
// nothing holds starts, in queue order (no budget slider, no cash check, no one-start limit). Started sites are
// TREASURY-owned, purpose 'state', no equity, no loan. One way to pay for construction: like a private site, a government site
// buys the construction points and goods it uses each week at that week's price; the treasury pays TREASURY -> SITE what the
// site's cash is short of when it posts the buy (payShortfall), booked on line STATE_WORKS. A deficit is the 6.4 deficit issue.
// The finished building opens TREASURY-owned (firms.openVintage).
// Law (laws.md Economic system; politics FX.stateBuild, Victoria 3's numbers): the state's guaranteed share of the nation's
// construction: Traditionalism 0.75, Laissez-faire 0.25, Interventionism 0.5, Command Economy 0.9. The state may build any type
// under every step; infrastructure (INFRA_TYPES, public rows, canal / levee rows) never counts toward the share.
// The share is a guarantee with private priority, not a hard cap: the nation's construction = the build cost of its live sites
// (state and private). Only while private construction is live or waiting (a live private site, or investors' unfunded queue
// world.invest.unfunded > 0) does a queued project wait at its start once the state's non-infrastructure share of that total
// is already at the cap; with no private construction the state may use all of it. Private construction never refuses the
// order itself: it is queued and waits (not dropped). No politics: open.
//
// Named projects (no building row exists for a levee or irrigation): { nation, state, kind, weeks, perWeek } paid
// weekly TREASURY -> the state's households (the crews' wages, basis 'heads'), booked STATE_WORKS; done ->
// world.fiscal.levee[s] = 1 / irrigation[s] += 1 (per state; read by core/events/harvest.js). PROVISIONAL: no materials, no
// labour market hire; cost = design pounds x local Farmhand wage / the full-map Farmhand wage (28.8 a year).

import { HOLDER, pay } from '../money.js';
import * as people from '../people.js';
import * as investment from '../finance/investment.js';
import { cpPrice } from '../finance/construction.js';
import { unitBuildCost, heldPrice, sellHeldTo } from '../finance/firms.js';
import { normShares, syncOwner, heldShares, findShare, newShare, levelsOfBuilding } from '../finance/shares.js';
import { buildingOpen } from '../research/gates.js';
import * as rail from '../trade/rail.js';
import { fx as principleFx } from '../politics/principles.js';
import { buildMultOf } from '../politics/bureaucracy.js';
import { isFixedType } from '../trade/centre.js';
import { LINE, INFRA_TYPES } from './consts.js';
import { lineOf, bookSpend, bookSite, stateOwnedRow } from './budget.js';

export const SB = Object.freeze({
  AI_QUEUE: 8,               // the AI's own limit on its waiting projects; the player's queue has no cap, as in Victoria 3 (PROV)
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
  if (!F.worksPaused || F.worksPaused.length !== nN) F.worksPaused = new Uint8Array(nN);   // 1 = manual pause, 2 = empty treasury already reported
  if (!F.worksAutoPause || F.worksAutoPause.length !== nN) F.worksAutoPause = new Uint8Array(nN);   // pause it when the treasury reaches 0
  return F;
}

/** isInfra(tables, type) -> an infrastructure type (always open to state works under every Economic system step). */
export function isInfra(tables, type) {
  return INFRA_TYPES.includes(type) || SB.INFRA_EXTRA.includes(type) || stateOwnedRow(tables, type);   // the construction sector counts: the state builds it freely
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
  // With auto-build the point allocator enforces the split. Start manual orders
  // first so an automatic replacement cannot take the place of a finishing site.
  if (world.ai?.autoBuild?.[n] && world.setup?.player === n) return true;
  let all = 0, state = 0, priv = world.invest?.unfunded?.[n] > 0;
  for (const site of world.sites ?? []) {
    if (site.done || site.abandoned || site.owner !== n) continue;
    const c = site.cost ?? 0;
    all += c;
    if (site.ownerType === HOLDER.TREASURY && site.purpose === 'state') { if (!isInfra(tables, site.type)) state += c; }
    else priv = true;
  }
  // Never hold back a replacement when the next week's points would go
  // unused. The allocator still protects private demand at clearing.
  return !priv || state < cap * all - 1e-9 || governmentGap(ctx, n) > 1e-9;
}

// The same two passes as queueSiteService: guarantee the state its law share,
// then let it take points private sites cannot use. Count remaining work at actual pace.
export function governmentGap(ctx, n) {
  const { world, tables } = ctx;
  // cpUse orders inputs against staffed output. Planning against last week's
  // input-limited output would cut orders first and apply the shortage again at production.
  const { staffed } = investment.siteLimit(ctx, n);
  const share = world.politics ? world.lawFx?.stateBuild?.[n] ?? 0 : 0;
  let gov = 0, priv = 0;
  for (const x of world.sites) {
    if (x.done || x.abandoned || world.states.nation[x.state] !== n) continue;
    const ask = investment.sitePlan(world, tables, x);
    if (isStateSite(x)) gov += ask;
    else priv += investment.affordablePoints(x, ask, cpPrice(world, tables, x.state));
  }
  return Math.max(0, Math.max(staffed * share, staffed - priv) - gov);
}

/**
 * Forced privatisation under Laissez-Faire (Raymond, 19 Dec 2026; V3 common/laws/01_economic_system.txt law_laissez_faire
 * country_force_privatization_bool = yes). Price per level, V3 common/defines/00_defines.txt PRIVATIZATION_PER_LEVEL_COST =
 * 250 a construction point (MIN_FAKE_CONSTRUCTION_COST = 100 points at least). A V3 construction point is 1,000 of goods at
 * base prices (ai/gaps.js SECTOR.V3_CP_COST), so the price is 250 / 1,000 of the level's build cost at base prices.
 */
export const PRIVATIZE = Object.freeze({ PER_POINT: 250, POINT_COST: 1000, MIN_POINTS: 100 });

/** privatizationPrice(world, tables, bd) -> the fixed price of one level of building bd (our money, base prices). */
export function privatizationPrice(world, tables, bd) {
  const row = tables.buildings.rows[tables.buildings.index.get(bd.type)];
  const pts = row?.build?.crewWeeks ?? 0;
  const lv = levelsOfBuilding(bd);
  const perLevel = lv > 0 ? unitBuildCost(world, tables, bd.type, bd.state, { base: true }) * bd.capacity / lv : 0;
  const floor = pts > 0 && pts < PRIVATIZE.MIN_POINTS ? PRIVATIZE.MIN_POINTS / pts : 1;
  return PRIVATIZE.PER_POINT / PRIVATIZE.POINT_COST * perLevel * floor;
}

// Read-only for the snapshot. A single share mirrors the building, but a minority treasury holding lives in shares.
export function saleOffer(world, tables, bd, n) {
  const share = bd.shares?.length > 1 ? findShare(bd, HOLDER.TREASURY, n)
    : bd.ownerType === HOLDER.TREASURY && (bd.ownerNation ?? world.states.nation[bd.state]) === n && !bd.bankHeld ? bd : null;
  if (bd.closed || bd.plot || bd.into != null || !(bd.capacity > 0) || isFixedType(bd.type) || isInfra(tables, bd.type)) return;
  // The order belongs to the building and covers later state construction even after a full sale.
  const levels = share === bd ? levelsOfBuilding(bd) : share?.lv ?? 0;
  const forced = world.lawFx?.privatize?.[n] > 0;
  const blocked = !world.politics || world.lawFx?.privateInvest?.[n] === 0;
  const price = levels ? privatizationPrice(world, tables, bd) : 0;
  const wait = !levels ? '' : share.loanIds?.length && levels === 1 ? 'The last level secures a loan.'
    : !(bd.revE > bd.costE) ? 'Waiting for a profit.'
    : !(price > 0) || world.nations.ownersCash[n] < price ? 'Waiting for investment funds.' : '';
  return { levels, price, wait, forced, blocked, on: !blocked && (forced || bd.saleNation === n) };
}

/**
 * privatize(ctx, n): month end, listed buildings (all under Laissez-faire), before the owners' new projects (fiscal runs before
 * investment.plan): the owners' pool buys the state's (TREASURY) levels of non-infrastructure buildings, level by level, best
 * profit per level first among those earning more than they cost (revE > costE), as far as its cash reaches, at
 * privatizationPrice. The treasury is paid; the levels move from the treasury's share to the owners' (with their slice of the
 * building's cash and book); a treasury share keeps its last level while it carries a loan. Money moves, none is created.
 */
export function privatize(ctx, n) {
  const { world, tables } = ctx;
  if (!world.politics || world.lawFx?.privateInvest?.[n] === 0) return;
  const forced = world.lawFx?.privatize?.[n] > 0;
  const tShareOf = (bd) => normShares(world, bd).find((s) => s.type === HOLDER.TREASURY && s.id === n && s.heldBy == null);
  const list = [];
  for (let b = 0; b < world.buildings.length; b++) {
    const bd = world.buildings[b];
    if (!forced && (bd.saleNation !== n || world.states.nation[bd.state] !== n)) continue;
    if (bd.closed || bd.plot || !(bd.capacity > 0) || isInfra(tables, bd.type) || !(bd.revE > bd.costE)) continue;
    if (bd.ownerType !== HOLDER.TREASURY && !((bd.shares?.length ?? 0) > 1)) continue;
    if (!tShareOf(bd)) continue;
    list.push([b, (bd.revE - bd.costE) / Math.max(1, levelsOfBuilding(bd))]);
  }
  list.sort((x, y) => y[1] - x[1]);
  for (const [b, r] of list) {
    const bd = world.buildings[b], T = tShareOf(bd), price = privatizationPrice(world, tables, bd);
    if (!T || !(price > 0)) continue;
    const k = Math.min(T.lv - (T.loanIds.length ? 1 : 0), Math.floor(Math.max(0, world.nations.ownersCash[n]) / price));
    if (!(k > 0)) continue;
    pay(world, HOLDER.OWNERS, n, HOLDER.TREASURY, n, k * price);
    const S = bd.shares, f = k / T.lv;
    let O = findShare(bd, HOLDER.OWNERS, n);
    if (!O) { O = newShare(HOLDER.OWNERS, n, 0); S.push(O); }
    const c = T.cash * f, bk = T.book * f;
    T.lv -= k; T.cash -= c; T.book -= bk;
    O.lv += k; O.cash += c; O.book += k * price;
    if (T.lv === 0) S.splice(S.indexOf(T), 1);
    syncOwner(bd, world.week);
    ctx.reason({ kind: 'invest', actor: { type: 'nation', id: nid(ctx, n) }, act: 'privatized', target: { type: 'building', id: bd.type },
      where: { state: bd.state }, amount: k * price, because: [{ factor: 'levels', value: k }, { factor: 'price_level', value: price }, { factor: 'return', value: r }] });
  }
}

/**
 * buyHeld(ctx, n, id) -> reject code or null. The player's buy_held { building }: the treasury of nation n buys the bank-held building id
 * at its sale price (firms.heldPrice: min(debt owed, replacement)); the price repays the bank's loan, the unpaid rest is written off then.
 * Rejects: unknown_building, not_own_building (not in n's states), not_for_sale (not bank-held), locked (the type is not open to the state:
 * the same gate as state_build), law, no_funds (treasury below the price). Booked as spending on the building type's budget line.
 */
export function buyHeld(ctx, n, id) {
  const { world, tables } = ctx;
  const b = world.buildings.findIndex((x) => x.id === id);
  if (b < 0) return 'unknown_building';
  const bd = world.buildings[b];
  if (bd.plot || world.states.nation[bd.state] !== n) return 'not_own_building';
  normShares(world, bd);
  if (!(bd.bankHeld || heldShares(bd).length) || bd.closed) return 'not_for_sale';
  if (!buildingOpen(world, tables, n, bd.type)) return 'locked';
  if (!lawAllows(world, tables, n, bd.type)) return 'law';
  const { price } = heldPrice(world, tables, b);
  if (!(price > 0)) return 'not_for_sale';
  if (!(world.nations.treasury[n] >= price)) return 'no_funds';
  sellHeldTo(ctx, b, { type: HOLDER.TREASURY, id: n }, price);
  const line = lineOf(tables, bd);
  if (world.fiscal && line >= 0) bookSpend(world, n, line, price, bd.state);
  return null;
}

export const isStateSite = (site) => !site.done && !site.abandoned && site.ownerType === HOLDER.TREASURY && site.purpose === 'state';

/**
 * check(ctx, n, a) -> reject code or null for state_build args { state, type, size?, leg? }: unknown_state, not_own,
 * unknown_type, locked (gate), range (size), full (queue), no_room (built levels, government sites and queue fill the
 * level limit; private sites under construction do not count, so they never refuse the order: it waits or is fitted at start). P10 rail lines: a railway is laid on a
 * leg at the state (leg id or index; none given: the leg with the most unmet traffic), size in track levels; bad_leg
 * (not at the state, no rail allowed, closed), no_leg (no leg at the state can take rail).
 */
export function check(ctx, n, a) {
  const { world, tables } = ctx;
  const s = typeof a.state === 'number' ? a.state : tables.states.index.get(a.state);
  if (s === undefined || s < 0 || s >= world.dims.nStates) return 'unknown_state';
  if (world.states.nation[s] !== n) return 'not_own';
  if (!tables.buildings?.index?.has(a.type)) return 'unknown_type';
  if (isFixedType(a.type)) return 'fixed';                             // one trade centre per state, never built (markets-trade.md)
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
  // the level limit: built levels, government sites and the projects already waiting in the queue take room; private sites
  // under construction do not refuse the order (it is queued; at its start it is fitted to the room left)
  if (!(a.type === rail.RAIL_TYPE && rail.linesOn(world, tables))
    && orderRoom(ctx, s, a.type) + 1e-9 < (a.size ?? SB.DEFAULT_SIZE)) return 'no_room';
  return null;   // the state's share of construction (law) never refuses: the project waits in the queue (startNext)
}

/** privateSiteLevels(ctx, s, type) -> levels of live non-government sites in state s under the same level limit as `type`. */
export function privateSiteLevels(ctx, s, type) {
  const key = (t) => (investment.LIMIT[t]?.[0] === 'slot' ? `slot:${investment.LIMIT[t][1]}` : `type:${t}`), k = key(type);
  let n = 0;
  for (const site of ctx.world.sites ?? []) {
    if (site.done || site.abandoned || site.state !== s || site.purpose === 'state' || key(site.type) !== k) continue;
    n += site.size ?? 0;
  }
  return n;
}

/** orderRoom(ctx, s, type) -> levels a new government order may queue in state s: the level limit's room (private sites under
 *  construction given back) less the levels already waiting in the queue. */
export function orderRoom(ctx, s, type) {
  return investment.limitRoom(ctx, s, type) + privateSiteLevels(ctx, s, type) - investment.queuedLevels(ctx, s, type);
}

/** enqueue(ctx, n, a, ai = false): push (priority: before the nation's other items); ai: issued by the AI (item.ai = 1). */
export function enqueue(ctx, n, a, ai = false) {
  const { world, tables } = ctx, F = ensureState(world);
  const s = typeof a.state === 'number' ? a.state : tables.states.index.get(a.state);
  const item = { nation: n, state: s, type: a.type, size: a.size ?? SB.DEFAULT_SIZE, week: world.week, priority: a.priority ? 1 : 0 };
  // A later Alt order preempts earlier batches, including ones already under way.
  if (!ai && a.front) item.front = F.frontSerial = (F.frontSerial ?? 0) + 1;
  if (ai) item.ai = 1;
  if (ai && a.freight) item.freight = 1;   // ordered for a freight shortfall (ai/gaps.js worksFreight): skips the private recheck
  if (a.type === rail.RAIL_TYPE && rail.linesOn(world, tables)) {   // P10 rail lines: size = track levels on item.leg
    const x = a.leg !== undefined ? rail.legsAt(world, tables, s).find((y) => y.leg === rail.legIndex(tables, a.leg)) : rail.bestLegAt(world, tables, s);
    if (x) { item.leg = x.leg; item.end = x.end; }
  }
  if (item.priority || item.front) {
    const at = F.queue.findIndex((q) => q.nation === n && (item.front || !q.front));
    if (at < 0) F.queue.push(item); else F.queue.splice(at, 0, item);
  } else F.queue.push(item);
}

// ---------------------------------------------------------------- player orders on the waiting queue (17 Dec 2026)
// state_build_move { index, dir: 'up' | 'down' | 'top' | 'bottom', state?, type? } swaps n's index-th waiting project with its
// neighbour among n's own items, or moves it first / last among them (Victoria 3's alt-click); state_build_cancel { index, state?, type? } removes it. index counts n's own waiting items (0 = next to
// start, the order the Construction screen lists). state / type, when given, must match the item (the queue moved since
// the player looked: 'stale'). Cancelling costs nothing: a waiting project has been paid nothing (pay as you go);
// started projects use state_site_cancel because they have left the queue and may hold unspent funds.

/** queueAt(F, n, index) -> position in F.queue of n's index-th own item, or -1. */
function queueAt(F, n, index) {
  for (let i = 0, k = 0; i < F.queue.length; i++) if (F.queue[i].nation === n && k++ === index) return i;
  return -1;
}

/** checkQueueOrder(ctx, n, a, move) -> reject code or null: range (index, dir), no_project, stale, edge (move past an end). */
export function checkQueueOrder(ctx, n, a, move = false) {
  const { world, tables } = ctx, F = ensureState(world);
  if (!Number.isInteger(a.index) || a.index < 0) return 'range';
  if (move && !['up', 'down', 'top', 'bottom'].includes(a.dir)) return 'range';
  const at = queueAt(F, n, a.index);
  if (at < 0) return 'no_project';
  const q = F.queue[at];
  if (a.type !== undefined && a.type !== q.type) return 'stale';
  if (a.state !== undefined) {
    const s = typeof a.state === 'number' ? a.state : tables.states.index.get(a.state);
    if (s !== q.state) return 'stale';
  }
  if (move && queueAt(F, n, a.dir === 'up' || a.dir === 'top' ? a.index - 1 : a.index + 1) < 0) return 'edge';   // already first / last
  return null;
}

/** moveQueued(ctx, n, a): swap n's a.index-th item with the one before (up) or after (down) it among n's items, or move it
 *  before the first (top) or after the last (bottom) of n's items; other nations' items keep their places. */
export function moveQueued(ctx, n, a) {
  const F = ensureState(ctx.world);
  if (a.dir === 'top' || a.dir === 'bottom') {
    const own = []; for (let i = 0; i < F.queue.length; i++) if (F.queue[i].nation === n) own.push(i);
    if (a.index < 0 || a.index >= own.length) return;
    const items = own.map((i) => F.queue[i]), [x] = items.splice(a.index, 1);
    if (a.dir === 'top') items.unshift(x); else items.push(x);
    own.forEach((i, k) => { F.queue[i] = items[k]; });
    return;
  }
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

// At year end the site array is compacted and indices can be reused. Each nation starts at most one
// state project per month. Its first week stays stable as age advances, including for sites in old saves.
export const siteStart = (world, site) => world.week - site.age;

export function canCancelSite(world, n, site) {
  return isStateSite(site) && site.owner === n && world.states.nation[site.state] === n;
}

/** Cancel a started state project (a.all: with every other level of the same building under construction in its state), or
 *  return a rejection code. State sites have no loans or private equity. */
export function cancelSite(ctx, n, a) {
  const { world, tables } = ctx;
  if (!Number.isInteger(a.site) || a.site < 0 || !Number.isInteger(a.started)) return 'range';
  const site = world.sites?.[a.site];
  if (!site || site.done || site.abandoned) return 'site_gone';
  if (!canCancelSite(world, n, site)) return 'not_state_project';
  const state = typeof a.state === 'number' ? a.state : tables.states.index.get(a.state);
  if (state !== site.state || a.type !== site.type || a.started !== siteStart(world, site)) return 'stale';

  // a.all: every level of this building the government has under construction in this state (each level is its own site)
  const list = a.all ? world.sites.map((x, i) => [x, i]).filter(([x]) => canCancelSite(world, n, x) && x.state === site.state && x.type === site.type && !x.retool)
    : [[site, a.site]];
  let refund = 0, amount = 0;
  for (const [x, i] of list) {
    const back = Math.max(0, x.cash);
    if (back > 0) pay(world, HOLDER.SITE, i, HOLDER.TREASURY, n, back);
    x.done = x.abandoned = x.cancelled = true;
    refund += back; amount += x.size;
  }
  ctx.reason({ kind: 'invest', actor: { type: 'nation', id: nid(ctx, n) }, act: 'state_build_cancelled',
    target: { type: 'building', id: site.type }, where: { state }, amount, site: a.site, refund });
  return null;
}

/**
 * startQueued(ctx, n): every week. Each item of n's queue, in queue order: dropped (alert) when the state is no longer n's or
 * the type is no longer open; an AI item (q.ai: issued by the AI) is checked by the private investment rules again
 * (investment.queuedCheck, audit M8: dropped when held, waits for a site slot or the start limit, size re-capped); started
 * when nothing holds it (no pause, no forced budget). There is no budget slider and no cash check: a government site buys the
 * construction points and goods it uses each week at that week's price and the treasury pays (payShortfall). Private construction
 * never blocks the queue: an item held by it (the state's share of construction is full, or private sites under construction fill
 * its room) is passed over and the next one is tried.
 */
export function startQueued(ctx, n, { frontOnly = false } = {}) {
  const { world, tables } = ctx, F = ensureState(world);
  for (let at = 0; at < F.queue.length;) {
    const q = F.queue[at];
    if ((frontOnly && !q.front) || q.nation !== n || heldByPrivate(ctx, n, q)) { at++; continue; }
    if (world.states.nation[q.state] !== n || !buildingOpen(world, tables, n, q.type)) {
      F.queue.splice(at, 1);
      ctx.reason({ kind: 'invest', actor: { type: 'nation', id: nid(ctx, n) }, act: 'state_build_dropped', target: { type: 'building', id: q.type },
        where: { state: q.state }, amount: q.size });
      continue;
    }
    if (F.forced[n] || worksPaused(world, n)) { at++; continue; }
    if (q.ai === 1 && world.invest) {                         // investment audit M8 (a): an AI item meets the private rules again
      const chk = investment.queuedCheck(ctx, n, q);
      if (chk.wait) { at++; continue; }
      if (chk.drop) {
        F.queue.splice(at, 1);
        ctx.reason({ kind: 'invest', actor: { type: 'nation', id: nid(ctx, n) }, act: 'state_build_dropped', target: { type: 'building', id: q.type },
          where: { state: q.state }, amount: q.size, because: [{ factor: chk.drop, value: 1 }] });
        continue;
      }
      q.size = chk.size;
    }
    if (q.ai !== 1 && !(q.leg >= 0)) {                       // the room may have been taken while it waited (private builds): fit it, or drop it
      const fit = Math.floor(investment.limitRoom(ctx, q.state, q.type) + 1e-9);
      if (fit < 1) {
        F.queue.splice(at, 1);
        ctx.reason({ kind: 'invest', actor: { type: 'nation', id: nid(ctx, n) }, act: 'state_build_dropped', target: { type: 'building', id: q.type },
          where: { state: q.state }, amount: q.size, because: [{ factor: 'no_room', value: 1 }] });
        continue;
      }
      if (fit < q.size) q.size = fit;
    }
    const size = q.leg >= 0 ? q.size * rail.legSize(world, tables, q.leg) : q.size;   // P10 rail lines: levels x leg size
    if (!(size > 0)) { F.queue.splice(at, 1); continue; }
    F.queue.splice(at, 1);
    startOrder(ctx, n, q, size);
  }
}

// Start a checked order. Auto-build chooses each level at start time, after the waiting queue.
export function startOrder(ctx, n, q, size) {
  const F = ctx.world.fiscal;
  // Every level is its own construction, as in Victoria 3 (Raymond, 18 Dec 2026; buildings-construction.md): an order of
  // several levels starts that many one-level sites, next to each other in the pool's order, so each has its own progress
  // and opens when it is built. Railway track too: one site per unit of leg size, each laying its share of the track
  // levels when built (rail.finishSite lays size / leg size), so the sum is the order.
  const levels = Math.max(1, Math.round(size)), each = q.leg >= 0 ? size / levels : 1;
  let i = -1, cost = 0;
  for (let k = 0; k < levels; k++) {
    const c = investment.projectCost(ctx, q.type, q.state, each);
    const j = investment.startSite(ctx, { state: q.state, type: q.type, owner: n, ownerType: HOLDER.TREASURY, purpose: 'state',
      size: each, cost: c, equity: 0, loan: 0, bank: -1, priority: !!q.priority, leg: q.leg, end: q.end });
    if (q.front) ctx.world.sites[j].front = q.front;
    if (i < 0) i = j;
    cost += c;
  }
  F.stateStarted[n] += 1;
  ctx.reason({ kind: 'invest', actor: { type: 'nation', id: nid(ctx, n) }, act: 'state_build', target: { type: 'building', id: q.type },
    where: { state: q.state }, amount: q.size, site: i, because: [{ factor: 'cost', value: cost }] });
  return i;
}

/** heldByPrivate(ctx, n, q) -> true while private construction holds queue item q: the state's share of construction is full
 *  for its type, or (player items, not rail) private sites under construction take all the room it could start in. */
function heldByPrivate(ctx, n, q) {
  if (ctx.world.states.nation[q.state] !== n) return false;           // dropped at its turn
  if (!shareAllows(ctx, n, q.type)) return true;
  if (q.ai === 1 || q.leg >= 0) return false;
  return investment.limitRoom(ctx, q.state, q.type) + 1e-9 < 1 && privateSiteLevels(ctx, q.state, q.type) > 0;
}

/**
 * waitReason(ctx, n, q) -> why waiting item q has not started (the Construction queue shows it): 'paused' (the player paused
 * government construction, or a forced budget), 'share' (the law's share of construction is full while private construction is
 * live), 'private_site' (a private site under construction holds the room it needs); null when nothing holds it (it starts at
 * the next week's step).
 */
export function waitReason(ctx, n, q) {
  const F = ensureState(ctx.world);
  if (worksPaused(ctx.world, n) || F.forced[n]) return 'paused';
  if (!shareAllows(ctx, n, q.type)) return 'share';
  if (heldByPrivate(ctx, n, q)) return 'private_site';
  return null;
}

/** stateFunded(ctx, site) -> true when the treasury pays this site's purchases as it makes them: a live government site
 *  (TREASURY-owned, purpose 'state'), not a retool or a foreclosed one, and government construction is not paused. */
export function stateFunded(ctx, site) {
  if (!site || site.done || site.abandoned || site.retool || site.foreclosed) return false;
  if (site.ownerType !== HOLDER.TREASURY || site.purpose !== 'state') return false;
  return !worksPaused(ctx.world, site.owner);
}

/**
 * payShortfall(ctx, i, amount) -> paid. One way to pay for construction: a government site buys the construction points, goods
 * and own-crew wages it uses each week at that week's price, and the treasury pays TREASURY -> SITE exactly what the site's cash
 * is short of (the caller passes that shortfall), so the site never holds an advance. Booked as spending on STATE_WORKS (and
 * "sites", paid first under a revenue cap). The treasury may go negative (an ordinary deficit); auto-pause then stops it.
 */
export function payShortfall(ctx, i, amount) {
  const { world } = ctx, site = world.sites[i];
  if (!(amount > 1e-9) || !stateFunded(ctx, site)) return 0;
  const n = site.owner, F = ensureState(world);
  if (F.worksAutoPause[n]) amount = Math.min(amount, Math.max(0, world.nations.treasury[n]));   // auto-pause: never below 0
  if (!(amount > 1e-9)) { autoPause(ctx, n); return 0; }
  pay(world, HOLDER.TREASURY, n, HOLDER.SITE, i, amount);
  F.statePaid[n] += amount;
  bookSpend(world, n, LINE.STATE_WORKS, amount, site.state);
  bookSite(world, n, amount);
  autoPause(ctx, n);
  return amount;
}

// Only a manual pause persists. Receipts can arrive between the weekly check and a purchase.
export function worksPaused(world, n) {
  const F = world.fiscal;
  return F?.worksPaused?.[n] === 1 || (!!F?.worksAutoPause?.[n] && world.nations.treasury[n] <= 0);
}

/** Report an empty treasury once per interruption. The notification marker never blocks a payment. */
export function autoPause(ctx, n) {
  const { world } = ctx, F = ensureState(world);
  if (F.worksPaused[n] === 1) return;
  if (!worksPaused(world, n)) { F.worksPaused[n] = 0; return; }
  if (F.worksPaused[n] === 2) return;
  F.worksPaused[n] = 2;
  ctx.reason({ kind: 'budget', actor: { type: 'nation', id: nid(ctx, n) }, act: 'works_autopause', amount: world.nations.treasury[n] });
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
  ensureState(world);
  for (const p of F.projects) {
    if (worksPaused(world, p.nation) && world.states.nation[p.state] === p.nation) { keep.push(p); continue; }   // paused: no pay, no progress
    if (world.states.nation[p.state] === p.nation) {
      const cash = world.nations.treasury[p.nation];
      const speed = (world.politics?.buildMult?.[p.state] ?? 1) * (1 + principleFx(world, p.nation, 'buildSpeed')) * buildMultOf(world, p.nation);   // turmoil slows state works (politics.buildMult); Construction principle and a Bureaucracy surplus (efficient_bureaucracy state_construction_mult) speed them
      // A split instalment must not add a full extra wage bill at completion.
      const bill = p.splitPay && speed > p.weeks ? p.perWeek * (p.weeks / speed) : p.perWeek;
      const due = F.worksAutoPause[p.nation] ? Math.min(cash, bill) : bill;
      if (due < bill) p.splitPay = true;
      const paid = people.hhPayIn(world, HOLDER.TREASURY, p.nation, p.state, due, 'heads');
      // Splitting the last payment across households can leave a floating-point residue.
      if (paid === cash) world.nations.treasury[p.nation] = 0;
      autoPause(ctx, p.nation);
      bookSpend(world, p.nation, LINE.STATE_WORKS, paid, p.state);
      bookSite(world, p.nation, paid);
      ensureState(world).statePaid[p.nation] += paid;
      p.weeks = paid >= bill && p.weeks <= speed ? 0 : p.weeks - speed * (paid / p.perWeek);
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
