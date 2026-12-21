// AI nations: state, scheduler and work-unit cap (specs/P7-ai.md s.3, s.9; package P7a).
// The AI never moves money or goods: each desk only issues the player's commands (ctx.issue -> sim.inbox, applied at
// stage 0 next week, src 'ai'). No DOM, no Math.random (noise comes from the 'ai:<id>' stream, P7b), no wall clock
// in any decision: the cap counts work units; the time spent is kept outside the world (AI_TIMING, for reports).
//
// P7a desks: Treasury (weekly), Central bank ((w + n) % 4 === 0), Trade watch (weekly), Trade review
// ((w + n) % 13 === 0), Cabinet crisis window (weekly while banks.panic, plus open event cards, R9).
// P7b (wave 2): Works ((w + n) % 4 === 0) and the yearly Cabinet ((w + 4n) % 52 === 0), after the crisis window.

import { ARCH_IDS, DEFAULT_ARCH, diffIndex, dialsOf, blendLead, rulingGroup } from './personality.js';
import { priceIndex, goldOf } from './util.js';
import * as treasury from './treasury.js';
import * as central from './central.js';
import * as trade from './trade.js';
import * as cabinet from './cabinet.js';
import * as blocs from './blocs.js';
import * as works from './works.js';
import { worksPaused } from '../fiscal/statebuild.js';
import { worksConstruction, worksFreight } from './gaps.js';
import * as movements from './movements.js';
import * as nationalize from './nationalize.js';

export const BAND_NONE = -128;        // ai.band before the first Treasury run
export const U_MAX = 400;              // work units a week (PROV; ~6 ms on the reference laptop)
export const PRICE_RING = 16;          // month-end price index ring (12 months back for priceRise)
export const GOLD_RING = 4;            // month-end gold ring (3 months back for goldLost)
export const CACHE_OPTS = 48;          // shortlist cache (P7b Works): 6 states x 8 types, 2 values each

/** Outside the world (never saved, never read by a rule): wall-clock time of the AI stage, for reports. */
export const AI_TIMING = { ms: 0, weeks: 0, last: 0, maxUnits: 0 };

export { monthNo } from './util.js';

/**
 * initAi(world, tables, rng): world.ai (s.9), createSim last (INDEX s.2). isAI[n] = n !== setup.player (R10);
 * difficulty from setup (sealed plays as hard); archetype from the nations row `archetype` (test maps: granary_crown);
 * fiscal.auto[n] = 0 for every nation (R21: AI nations act through commands).
 */
export function initAi(world, tables, rng) {
  const nN = world.dims.nNations, nG = world.dims.nGoods, nS = world.dims.nStates;
  const i16 = (k = 1) => new Int16Array(nN * k), f64 = (k = 1) => new Float64Array(nN * k);
  const arch = new Int8Array(nN);
  for (let n = 0; n < nN; n++) {
    const id = tables.nations.rows[n]?.archetype;
    const a = ARCH_IDS.indexOf(ARCH_IDS.includes(id) ? id : DEFAULT_ARCH);
    arch[n] = a;
  }
  const ai = world.ai = {
    isAI: new Uint8Array(nN),
    difficulty: diffIndex(world.setup?.difficulty ?? 1),
    arch,
    lead: new Int8Array(nN).fill(-1), leadPrev: new Int8Array(nN).fill(-1), leadSince: new Int32Array(nN),
    band: new Int8Array(nN).fill(BAND_NONE), bandLo: f64(), bandHi: f64(), bandS: f64(),   // BAND_NONE: first run records the band
    spendRing: f64(13), spend52: f64(52),
    spendWeeks: 0,                                         // weeks in spendRing so far (0..13; spendS averages over them)
    surplusWeeks: i16(), shortWeeks: i16(),
    lastStep: new Int32Array(nN).fill(-1000000),
    lastGuaranteeNote: new Int32Array(nN).fill(-1000000),  // V3WAY s.1: last 'Food guarantees cost N% of revenue' note (one a quarter)
    lastTax: new Int32Array(nN).fill(-1000000),            // P7b: last AI tax step (debt guard, adoption: one a quarter)
    repayPace: f64().fill(-1), repayKeep: f64(),           // last set_repay issued (-1 none yet)
    worksOn: new Uint8Array(nN), worksWeeks: i16(),
    worksHold: new Uint8Array(nN),                         // works stopped by a frozen band: held off until cash >= band low
    qIn: f64(4),                                           // priceRise, lendGrowth, jobless, goldLost (last quarter end)
    priceRing: f64(PRICE_RING), goldRing: f64(GOLD_RING),
    stuckWeeks: i16(), stuck: new Uint8Array(nN),
    limMonth: new Int32Array(nN).fill(world.startYear * 12 - 1),   // last month end the lending limit was set for
    cardDone: new Uint8Array(nN),                          // crisis card issued in the current Panic
    // P7b: Works plan (best scored option; P10 gaps.js queues it as state_build when the law allows), exceptions aimed at a hegemon or the player (tbl-ai 3.6).
    planR: f64(), planType: Array(nN).fill(null), planState: new Int32Array(nN).fill(-1),
    aimed: [],                                             // { n, good, at, why: 'hegemon' | 'player' }
    embargoes: [],                                         // { n, target }: embargoes the AI placed (only these it renews / lifts)
    tw: { ceil: i16(nG), below: i16(nG), banWeeks: i16(nG), banCool: i16(nG), floor: i16(nG), loss: i16(nG) },
    gw: { low: new Int16Array(nS), ok: new Int16Array(nS) },   // guarantee watch per state (staple fill)
    cacheWeek: new Int32Array(nN).fill(-1), cache: f64(CACHE_OPTS * 2),
    units: 0,                                              // work units used last week
    deferred: [],
    recent: Array.from({ length: nN }, () => []),
    intents: Array.from({ length: nN }, () => []),
    override: {},                                          // scenario-only inputs (empty in games)
  };
  syncSetup(world, tables);
  for (let n = 0; n < nN; n++) {
    const p = priceIndex(world, tables, n), G = goldOf(world, n);
    ai.priceRing.fill(p, n * PRICE_RING, (n + 1) * PRICE_RING);
    ai.goldRing.fill(G, n * GOLD_RING, (n + 1) * GOLD_RING);
    ai.qIn[n * 4 + 2] = 0.06;                              // jobless stand-in before P4 (term = 0)
    ai.lead[n] = rulingGroup(world, tables, n);
  }
  if (world.fiscal?.auto) world.fiscal.auto.fill(0);
}

/**
 * syncSetup(world, tables): isAI and difficulty from world.setup (R10), unless a scenario fixed them (ai.override).
 * A nation whose row is `playable: false` (the unclaimed pseudo-nation, P8 s.0 / s.4.1) is never run by the AI.
 */
export function syncSetup(world, tables = null) {
  const ai = world.ai, o = ai.override ?? {};
  if (Array.isArray(o.nations)) {
    ai.isAI.fill(0);
    for (const n of o.nations) ai.isAI[n] = 1;
  } else {
    const player = world.setup?.player ?? -1;
    for (let n = 0; n < ai.isAI.length; n++) ai.isAI[n] = n === player ? 0 : 1;
  }
  const rows = tables?.nations?.rows;
  if (rows) for (let n = 0; n < ai.isAI.length; n++) if (rows[n]?.playable === false) ai.isAI[n] = 0;
  ai.difficulty = diffIndex(typeof o.difficulty === 'number' ? o.difficulty : world.setup?.difficulty ?? 1);
}

/** aiStream(world, n) -> the nation's own noise stream 'ai:<id>' (P7b scoring; one draw per fully scored option). */
export function aiStream(ctx, n) {
  const id = ctx.tables.nations.rows[n]?.id ?? n;
  return ctx.rng.stream(`ai:${id}`);
}

/**
 * record(ctx): weekly bookkeeping for every nation (AI or not; no decisions, no commands): spending rings; at month
 * ends the price and gold rings; at quarter ends (months 3/6/9/12) the late inputs qIn; the rate-stuck counter.
 */
function record(ctx) {
  const { world, tables, date } = ctx, ai = world.ai, nN = world.dims.nNations;
  recordSpend(world);
  for (let n = 0; n < nN; n++) {
    const c = world.central;
    if (c && c.on[n] && (c.rate[n] <= 0.02 + 1e-12 || c.rate[n] >= 0.10 - 1e-12)) {
      if (ai.stuckWeeks[n] < 32000) ai.stuckWeeks[n] += 1;
    } else { ai.stuckWeeks[n] = 0; ai.stuck[n] = 0; }
  }
  if (!date.monthEnd) return;
  const m = date.year * 12 + date.month;
  for (let n = 0; n < nN; n++) {
    ai.priceRing[n * PRICE_RING + (m % PRICE_RING)] = priceIndex(world, tables, n);
    ai.goldRing[n * GOLD_RING + (m % GOLD_RING)] = goldOf(world, n);
  }
  if (date.month % 3 !== 2) return;                          // quarter end: March, June, September, December
  for (let n = 0; n < nN; n++) {
    const P = ai.priceRing[n * PRICE_RING + (m % PRICE_RING)];
    const P12 = ai.priceRing[n * PRICE_RING + ((m - 12) % PRICE_RING + PRICE_RING) % PRICE_RING];
    const G = ai.goldRing[n * GOLD_RING + (m % GOLD_RING)];
    const G3 = ai.goldRing[n * GOLD_RING + ((m - 3) % GOLD_RING + GOLD_RING) % GOLD_RING];
    ai.qIn[n * 4] = P12 > 0 ? P / P12 - 1 : 0;
    ai.qIn[n * 4 + 1] = central.lendGrowthOf(world, n);
    ai.qIn[n * 4 + 2] = central.joblessIn(world, n);
    ai.qIn[n * 4 + 3] = G3 > 0 ? Math.max(0, 1 - G / G3) : 0;
  }
}

/**
 * recordSpend(world): record's weekly spending rings (spendRing for the Treasury desk's S, spend52), every nation.
 * Phase 10 AI check: weeks recorded, so the first 12 weeks' band uses the mean of the weeks seen (old saves: full ring).
 */
function recordSpend(world) {
  const ai = world.ai, nN = world.dims.nNations, w = world.week, out = world.flows.treasuryOut;
  ai.spendWeeks = ai.spendWeeks == null ? 13 : Math.min(13, ai.spendWeeks + 1);
  for (let n = 0; n < nN; n++) {
    const sp = out?.[n] ?? 0;
    ai.spendRing[n * 13 + (w % 13)] = sp;
    ai.spend52[n * 52 + (w % 52)] = sp;
  }
}

/**
 * runBudgetDesks(ctx, nations, opts): the warm-up's stage A AI (owner Q7 of 16 Dec 2026: every nation's budget is run
 * by the Treasury desk's deficit and surplus orders, as for AI nations in a game; tools/stagea.js). The weekly
 * spending rings (recordSpend), then for each nation listed, in order: the Treasury desk (treasury.run with opts) and,
 * with opts.cards, the Cabinet's crisis window (cabinet.crisis: the answers to the budget's M09 default
 * cards, as an AI nation's; no bank panic without banks). No other desk, no work-unit cap. Commands only (next week).
 */
export function runBudgetDesks(ctx, nations, opts = {}) {
  const { world, tables } = ctx;
  if (!world.ai) return;
  recordSpend(world);
  for (const n of nations) runDesksFor(ctx, n, dialsOf(world, tables, n), opts);
}

/** runDesksFor(ctx, n, dials, opts) -> work units: the Treasury desk (treasury.run with opts), then with opts.cards the Cabinet's crisis window. */
function runDesksFor(ctx, n, d, opts) {
  let units = treasury.run(ctx, n, d, opts) ?? 1;
  if (opts.cards) units += cabinet.crisis(ctx, n, d) ?? 0;
  return units;
}

/**
 * The unclaimed lands' budget desks in a game (owner answer Q9 of 16 Dec 2026: "run by the AI treasury desk, as in
 * stage A"): the stage A set (tools/stagea.js STAGE_A.DESKS): no works programme switch, no loans abroad, the M09
 * card answers on, and (owner answer to REVIEW-MONEY-FLOW R2-Q5 (b), 16 Dec 2026) tariff 'direct': the W2 (a) tariff
 * step sets the law itself (setTariff), as in stage A; the pseudo-nation has no Cabinet to run a law campaign.
 */
export const UNCLAIMED_DESKS = Object.freeze({ works: false, lend: false, cards: true, tariff: 'direct' });
const unclaimed = (tables, n) => tables.nations.rows[n]?.playable === false;

/**
 * The player's optional auto-budget (bible s.9.1; fiscal set_auto_budget): the Treasury desk with the works switch, no
 * tariff step (a law is the player's call), no loans abroad, no card answers (the player answers the M09 cards).
 */
export const AUTO_BUDGET_DESKS = Object.freeze({ works: true, lend: false, cards: false, tariff: 'off' });

/** The desks in run order per nation (s.3): due(w, n, ctx) and cost(ctx, n, dials) (work-unit estimate). */
const DESKS = Object.freeze([
  { id: 'treasury', due: () => true, cost: () => 1, run: treasury.run },
  { id: 'central', due: (w, n) => (w + n) % 4 === 0, cost: () => 1, run: central.run },
  { id: 'trade_watch', due: () => true, cost: () => 1, run: trade.watch },
  { id: 'trade_review', due: (w, n) => (w + n) % 13 === 0, cost: trade.reviewCost, run: trade.review },
  { id: 'works', due: (w, n) => (w + n) % 4 === 0, cost: works.cost, run: works.run },
  { id: 'crisis', due: () => true, cost: cabinet.crisisCost, run: cabinet.crisis },
  { id: 'cabinet', due: (w, n) => (w + 4 * n) % 52 === 0, cost: cabinet.yearCost, run: cabinet.year },
  { id: 'blocs', due: (w, n) => (w + n) % 4 === 1, cost: blocs.cost, run: blocs.run },   // Power Blocs: form, invite, ask, leave, monthly
  { id: 'movements', due: (w, n) => (w + n) % 4 === 2, cost: movements.cost, run: movements.run },   // Authority on political movements, monthly
  { id: 'nationalize', due: (w, n) => (w + n) % 4 === 3, cost: nationalize.cost, run: nationalize.run },   // Command Economy buys private levels out (V3), monthly
]);
const DESK_BY_ID = new Map(DESKS.map((d) => [d.id, d]));

/**
 * runAiStage(ctx): stage 10. record -> deferred desk runs (FIFO) -> nations 0..nN-1 (AI only): lead copy, then
 * Treasury -> Central -> Trade watch -> Trade review -> Works -> Cabinet crisis window -> yearly Cabinet. A desk run that would pass U_MAX is
 * pushed to ai.deferred and runs first next week. Deterministic: only work units decide.
 */
export function runAiStage(ctx) {
  const { world, tables } = ctx, ai = world.ai;
  if (!ai) return;
  const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
  syncSetup(world, tables);
  record(ctx);
  const nN = world.dims.nNations, w = world.week;
  let units = 0;
  const dialsCache = new Array(nN);
  const dials = (n) => (dialsCache[n] ??= dialsOf(world, tables, n));
  for (let n = 0; n < nN; n++) if (ai.isAI[n]) blendLead(ctx, n);

  const queue = ai.deferred.splice(0);
  const later = [];
  for (const job of queue) {
    const desk = DESK_BY_ID.get(job.desk);
    if (!desk || !ai.isAI[job.n]) continue;
    const est = desk.cost(ctx, job.n, dials(job.n));
    if (later.length || units + est > U_MAX) { later.push(job); continue; }
    units += desk.run(ctx, job.n, dials(job.n)) ?? est;
  }
  for (let n = 0; n < nN; n++) {
    if (!ai.isAI[n]) continue;
    for (const desk of DESKS) {
      if (!desk.due(w, n, ctx)) continue;
      if (later.some((j) => j.n === n && j.desk === desk.id)) continue;   // already waiting from last week
      const est = desk.cost(ctx, n, dials(n));
      if (units + est > U_MAX) { later.push({ n, desk: desk.id }); continue; }
      units += desk.run(ctx, n, dials(n)) ?? est;
    }
  }
  // owner answer Q9 of 16 Dec 2026: the unclaimed lands' budget (the playable: false pseudo-nation, never an AI nation)
  // is run by the Treasury desk and the Cabinet's card answers, as in the warm-up's stage A (runBudgetDesks with
  // UNCLAIMED_DESKS); outside the work-unit cap (one desk run and its open cards a week)
  for (let n = 0; n < nN; n++) if (unclaimed(tables, n)) units += runDesksFor(ctx, n, dials(n), UNCLAIMED_DESKS);
  // the player's auto-budget (set_auto_budget): outside the work-unit cap, like the unclaimed lands' desk
  if (ai.autoBudget) for (let n = 0; n < nN; n++) if (ai.autoBudget[n] && !ai.isAI[n] && !unclaimed(tables, n)) units += runDesksFor(ctx, n, dials(n), AUTO_BUDGET_DESKS);
  // Auto-build reviews sector growth and freight every four weeks outside the work-unit cap. Without
  // auto-budget the Treasury desk does not run for the player, so the cash band the desk obeys is read here
  if (ai.autoBuild) for (let n = 0; n < nN; n++) {
    if (!ai.autoBuild[n] || ai.isAI[n] || unclaimed(tables, n) || (w + n) % 4 !== 0) continue;
    if (!ai.autoBudget?.[n]) ai.band[n] = treasury.bandNow(world, n, dials(n));
    if (worksPaused(world, n) || world.fiscal?.forced[n]) continue;
    // Profitable levels already filled the player's points in the investment stage.
    if (ai.autoBuild[n] !== 2) worksConstruction(ctx, n);
    worksFreight(ctx, n);
  }
  ai.deferred = later;
  ai.units = units;
  if (t0) {
    const ms = performance.now() - t0;
    AI_TIMING.ms += ms; AI_TIMING.weeks += 1; AI_TIMING.last = ms;
  }
  if (units > AI_TIMING.maxUnits) AI_TIMING.maxUnits = units;
}
