// Production: buildings x methods from the tables; inputs, outputs, jobs. No wear and no standing charges beyond inputs and wages (Victoria 3).
// Contract: core/market/CONTRACTS.md. Owner: package B (production).
//
// Units. Full tables (buildings.md): flows per level per MONTH; weekly = monthly x 12 / 52; capacity in levels;
// staff in staff units per level (a head count, not a flow: never scaled). Test model (maps/testmodel): one
// implicit recipe per building type, outPerJobWeek per job per WEEK, inputsPerUnit per unit of output, capacity
// in jobs, 1 worker per job. compileRecipes turns both into the same weekly Recipe.
//
// Where it runs: plan / payWages in the production stage; postSells / postBuys / noteBuy / noteSale
// inside clearing (per state x good, and per state x service); settle at the end of the clearing stage.

import { HOLDER, pay, issueSubsistence } from './money.js';

/** parRate(world, a, b) -> one unit of a's money in b's (trade/tariffs.js fxRate, repeated to keep production's imports): owners abroad (foreign investment) count in their own money. */
const parRate = (world, a, b) => (a === b || !world.nations.par ? 1 : world.nations.par[a] / world.nations.par[b]);
import * as stocks from './market/stocks.js';
import { coverOf, OUTPUT_WINDOW, PRICE } from './market/clearing.js';   // (import cycle: read at call time only)
import { CLS } from './market/rationing.js';
import { at, listServices, mothCap, openCap } from './state.js';
import * as households from './households.js';
import * as dividends from './finance/dividends.js';
import * as firms from './finance/firms.js';
import { HOOKS, INCOME } from './hooks.js';
import { dig } from './map/reserves.js';
import * as fiscalTaxes from './fiscal/taxes.js';
import { serviceDue } from './finance/banks.js';
import { P10, depositShare, labourParams, PEASANT_MARKET_SHARE } from './labour/params.js';
import { cottageOf, subsistOf, plotWorkers } from './labour/plots.js';
import { CONSTRUCTION, serviceOf, noteSectorBid, siteRate } from './finance/construction.js';
import { composeRow, stapleMaker } from './pm.js';
import { eosMult } from './scale.js';

export const WEEKS_PER_MONTH = 52 / 12;
const MONTH_TO_WEEK = 12 / 52;
/**
 * Stock market (18 Dec 2026; replaces the 16 Dec reference oversupply rule and its lost-unsold goods). Output follows staff,
 * and staff follows what sells (salesShare, labour decide): every building plans to run all its open levels (run 1, capped only by its budget line and its mothballed
 * levels). A building keeps what it made and did not sell on its own shelf (building.held); it posts the whole shelf, and its
 * ask rises as the shelf runs down (core/market/clearing.js). Unsold goods are never destroyed
 * (services, which cannot be stored, still lose unsold capacity). Inputs are bought into an INPUT STOCK (building.inStock,
 * about INPUT_WEEKS of use, refilled over INPUT_REFILL weeks) and output is limited by what the stock holds. SALES_EMA: weight
 * of this week in building.sales (average weekly sales of the main output; a statistic: the warm-up freezes it, the reason
 * records' held_weeks read it).
 */
export const GLUT = Object.freeze({ SALES_EMA: 0.25 });
/** Input stock target (weeks of full-run use) and the weeks over which a shortfall is refilled. */
export const INPUT_WEEKS = 4;
export const INPUT_REFILL = 4;
/** Payout buffer (PROVISIONAL): a building keeps 4 weeks of its costs as working cash. */
export const BUFFER_WEEKS = 4;
/** An input delivered under this share of what a week needs counts as short (the Why? walk and the building page say so at the same cut-off). */
export const SHORT_FILL = 0.95;
/** Local carting (markets.md s.1.2): 0.01 x bulk haulage units per unit sold, halved with a railway in the state. */
export const CARTING_PER_BULK = 0.01;
export const CARTING_SERVICE = 'haulage';
export const RAIL_SERVICE = 'railfreight';
/** Thresholds for reason records and alerts (CONTRACTS.md s.6). */
export const RUN_NOTE = 0.05;
/** Orders scale to the scarcest other input: 25% headroom, never below 10% (collapse stage 1 A). */
/** An input worth at most this share of the outputs at base is a supply (markMinor; warm-up priming only). */
export const MINOR_INPUT = 0.15;
/** Output share while a building retools after a method change (commands set_method; PM-DESIGN s.3: 50%). */
export const RETOOL_SHARE = 0.5;
/**
 * Learning ramp after a production method switch (DEPEASANTING s.8): output starts at RAMP_START and climbs linearly to 1
 * over rampMonths(k) months, k = the nation's know-how = the share of that building type's levels already on the method.
 */
export const RAMP_START = 0.5;
export const rampMonths = (k) => 3 + 9 * (1 - Math.min(1, Math.max(0, k)));
/** rampFactor(bd, week) -> output factor of a building in its learning ramp (1 when none). */
export function rampFactor(bd, week) {
  const r = bd.ramp;
  if (!r) return 1;
  return RAMP_START + (1 - RAMP_START) * Math.min(1, Math.max(0, (week - r.w0) / Math.max(1, r.len)));
}

/**
 * @typedef {{ kind: 'good'|'service', idx: number }} ItemRef  goods index or service index (listServices order)
 * @typedef {{
 *   id: string, type: string, typeIdx: number,          // method id ('<type>#default' in the test model)
 *   inputs:  { item: ItemRef, perCap: number, costShare: number }[], // units per unit of capacity per week at full run
 *   outputs: { item: ItemRef, perCap: number }[],
 *   staff:   { prof: number, perCap: number }[],        // prof = professions index, -1 = generic worker (test model)
 *   runGoods: { item: ItemRef, perCap: number }[],      // public buildings (no methods): their materials, bought weekly for running capacity
 *   yieldApplies: boolean,                              // farms: x state farmYield (test model) / fertility
 * }} Recipe
 * costShare_i = base price x perCap of input i over that sum for all inputs (markets.md s.2 "share of input cost").
 */

const recipeCache = new WeakMap();
const EMPTY = (type) => Object.freeze({
  id: `${type}#none`, type, typeIdx: -1, inputs: [], outputs: [], staff: [], runGoods: [], yieldApplies: false,
});

function resolver(tables) {
  const svc = listServices(tables);
  const svcIdx = new Map(svc.map((sv, k) => [sv.id, k]));
  const base = (it) => (it.kind === 'service' ? (svc[it.idx].basePrice ?? 1) : (tables.goods.rows[it.idx].basePrice ?? 1));
  const item = (id, where) => {
    if (svcIdx.has(id)) return { kind: 'service', idx: svcIdx.get(id) };
    const g = tables.goods.index.get(id);
    if (g === undefined) throw new Error(`production: ${where} names unknown good or service "${id}"`);
    return { kind: 'good', idx: g };
  };
  const prof = (id, where) => {
    const p = tables.professions?.index.get(id);
    if (p === undefined) throw new Error(`production: ${where} names unknown profession "${id}"`);
    return p;
  };
  return { item, prof, base };
}

function withShares(inputs, base) {
  let tot = 0;
  for (const x of inputs) tot += base(x.item) * x.perCap;
  for (const x of inputs) x.costShare = tot > 0 ? base(x.item) * x.perCap / tot : 1 / inputs.length;
  return inputs;
}

/**
 * markMinor(inputs, outputs, base) -> inputs with `minor` = the input's value at base is at most MINOR_INPUT of the
 * outputs' value at base (supplies: tools in a timber camp or a mine, timber in a tool works). Read only by
 * legacy warm-up tooling. Production uses local prices, regardless of cost share.
 */
function markMinor(inputs, outputs, base) {
  let ob = 0;
  for (const o of outputs) ob += base(o.item) * o.perCap;
  for (const x of inputs) x.minor = base(x.item) * x.perCap <= MINOR_INPUT * ob;
  return inputs;
}

function freezeRecipe(r) {
  for (const k of ['inputs', 'outputs', 'staff', 'runGoods']) {
    for (const x of r[k]) { if (x.item) Object.freeze(x.item); Object.freeze(x); }
    Object.freeze(r[k]);
  }
  return Object.freeze(r);
}

/**
 * compileRecipes(tables) -> { byId: Map<string, Recipe>, list: Recipe[] } (cached per tables object).
 * Item ids resolve to a service first (listServices), else a good.
 * Full tables: one recipe per methods row; a building type with no methods rows (public buildings) gets
 * '<type>#default': its staff as staff, its materials as running goods (runGoods), no output.
 * Test model (buildings rows with `output`): '<type>#default'.
 */
export function compileRecipes(tables) {
  let out = recipeCache.get(tables);
  if (out) return out;
  const { item, prof, base } = resolver(tables);
  const sm = tables.startMeta?.rows?.[0]?.staffMult;
  const staffMult = typeof sm === 'number' && sm > 0 ? sm : 1;
  const byId = new Map(), list = [], build = new Map();   // build: building type -> (methods-shaped row) => Recipe (the mixes of method groups compile through it, lazily: recipeById)
  const add = (r) => { freezeRecipe(r); byId.set(r.id, r); list.push(r); };
  const methodsOf = new Map();
  for (const m of tables.methods?.rows ?? []) {
    if (!methodsOf.has(m.building)) methodsOf.set(m.building, []);
    methodsOf.get(m.building).push(m);
  }
  (tables.buildings?.rows ?? []).forEach((b, typeIdx) => {
    // test model; its public rows (P6-paths s.4.1: no output, one worker per job) take the same branch
    if (typeof b.output === 'string' || (!tables.methods && b.public === true)) {
      const where = `building "${b.id}"`;
      const per = b.outPerJobWeek ?? 0;
      const inputs = Object.keys(b.inputsPerUnit ?? {}).sort()
        .map((id) => ({ item: item(id, where), perCap: per * b.inputsPerUnit[id] }));
      add({
        id: `${b.id}#default`, type: b.id, typeIdx,
        inputs: withShares(inputs, base),
        outputs: typeof b.output === 'string' ? [{ item: item(b.output, where), perCap: per }] : [],
        // staffProf (P4-labour s.11: test buildings name their profession); -1 = generic worker (Farmhands)
        staff: [{ prof: tables.professions?.index?.get(b.staffProf) ?? -1, perCap: 1 }], runGoods: [],
        yieldApplies: !!b.yieldApplies,
      });
      return;
    }
    const yieldApplies = /arable|pasture/i.test(b.limit ?? '');
    const where = `building "${b.id}"`;
    // P8-start s.6.6 (issue D4): one global staff multiplier from the start tables (startMeta row staffMult, written by
    // tools/warmup.js; 1 without it). A level of a method building employs staffMult x its staff AND makes, uses and
    // keeps up staffMult x as much (output per worker and the wage share of value added stay as buildings.md has them;
    // scaling the staff alone would put every level at a loss). Public buildings (no methods) are not scaled.
    const staffOf = (arr, w, k = 1) => (arr ?? []).map((x) => ({ prof: prof(x.profession, w), perCap: x.qty * k }));
    const goodsOf = (arr, w, k = 1) => (arr ?? []).map((x) => ({ item: item(x.good, w), perCap: x.qty * MONTH_TO_WEEK * k }));
    const ms = methodsOf.get(b.id) ?? [];
    if (!ms.length) {
      add({
        id: `${b.id}#default`, type: b.id, typeIdx, inputs: [], outputs: [],
        staff: staffOf(b.staff, where),
        // Without method rows these offices produce Simple Organization's 10 bureaucracy.
        // Its recipe uses no paper. Paper starts with filing cabinets (07_government.txt).
        runGoods: b.id === 'government_offices' ? [] : goodsOf(b.materials, where),
        yieldApplies,
      });
      return;
    }
    const make = (m) => {
      const w = `method "${m.id}"`;
      const outputs = goodsOf(m.outputs, w, staffMult);
      return {
        id: m.id, type: b.id, typeIdx,
        inputs: markMinor(withShares(goodsOf(m.inputs, w, staffMult), base), outputs, base),
        outputs,
        staff: staffOf(m.staff, w, staffMult),
        runGoods: [],
        yieldApplies,
      };
    };
    build.set(b.id, make);
    // a technique runs its groups' step-0 options too (Victoria 3's default where a group has no empty option: sheep ranching,
    // hand-rolling), so its plain id compiles as its default mix
    for (const m of ms) { const c = tables.methodsteps ? composeRow(tables, m.id) : null; add(make(c && c.id === m.id ? c : m)); }
  });
  out = { byId, list, byType: new Map(), build };   // byType: recipeOf's fallback per type (filled on use)
  recipeCache.set(tables, out);
  return out;
}

/**
 * recipeOf(tables, building) -> Recipe: building.method, else '<type>#default', else the type's first method
 * (tables order), else an empty recipe (a type no longer in the tables makes and pays nothing; its held stock
 * still sells, so a save from older tables keeps its stock ledger whole).
 */
/**
 * recipeById(tables, id) -> Recipe | undefined: a methods row's recipe, else the mix of method groups the id names
 * (core/pm.js: technique + the deltas of power, labour and secondary steps; compiled on first use, then kept, so the
 * same id is always the same object), else an old method id's alias. Unknown id: undefined.
 */
export function recipeById(tables, id) {
  const rc = compileRecipes(tables);
  let r = rc.byId.get(id);
  if (r !== undefined || !tables.methodsteps) return r;
  const row = composeRow(tables, id);
  const make = row ? rc.build.get(row.building) : null;
  if (!make) return undefined;
  r = rc.byId.get(row.id);
  if (r === undefined) { r = make(row); freezeRecipe(r); rc.byId.set(row.id, r); }
  rc.byId.set(id, r);
  return r;
}

export function recipeOf(tables, building) {
  const rc = compileRecipes(tables), m = building.method;
  // P10 speed-cold (the same recipe): a named method is looked up as before; the fallback for a type ('<type>#default',
  // else the type's first method) is found once per type and kept (no '<type>#default' string per call). EMPTY is
  // not kept (a fresh frozen record per call, as before).
  if (m != null) { const r = rc.byId.get(m) ?? (tables.methodsteps ? recipeById(tables, m) : undefined); if (r !== undefined) return r; }
  let r = rc.byType.get(building.type);
  if (r === undefined) {
    r = rc.byId.get(`${building.type}#default`) ?? rc.list.find((x) => x.type === building.type) ?? null;
    rc.byType.set(building.type, r);
  }
  return r ?? EMPTY(building.type);
}

/**
 * Per-week index (ctx.scratch.prod): recipe per building and, per state x item, the buildings that sell or
 * buy it, in dense building order. Rebuilt by beginWeek; built on first use if beginWeek did not run.
 */
function prep(ctx) {
  if (ctx.scratch.prod) return ctx.scratch.prod;
  const { world, tables } = ctx;
  const nS = world.dims.nStates, nG = world.dims.nGoods;
  const svc = listServices(tables), nK = svc.length;
  const B = world.buildings;
  const recipes = B.map((b) => recipeOf(tables, b));
  const lists = (n) => Array.from({ length: n }, () => []);
  // Earth has 49,216 state-good pairs but only a few thousand buildings.
  // Allocate a posting list only when the first building uses that cell.
  const sellG = new Array(nS * nG), sellK = lists(nS * nK), buyG = new Array(nS * nG), buyK = lists(nS * nK);
  const kCart = svc.findIndex((sv) => sv.id === CARTING_SERVICE);
  const kRail = svc.findIndex((sv) => sv.id === RAIL_SERVICE);
  const rail = new Uint8Array(nS);
  const cell = (it, s) => (it.kind === 'good' ? s * nG + it.idx : s * nK + it.idx);
  const plotGood = households.plotGood(tables);
  const cottageG = labourParams(tables).test ? -1 : (tables.goods.index.get('fabric') ?? -1);
  for (let b = 0; b < B.length; b++) {
    const r = recipes[b], s = B[b].state;
    if (B[b].plot) {                                                                   // plots (P4-labour s.6)
      if (plotGood >= 0) (sellG[s * nG + plotGood] ??= []).push(b);                            // dues are sold as grain (DEPEASANTING s.5)
      if (cottageG >= 0) (sellG[s * nG + cottageG] ??= []).push(b);                            // cottage industry: fabric (s.4)
      continue;
    }
    for (const o of r.outputs) {
      ((o.item.kind === 'good' ? sellG : sellK)[cell(o.item, s)] ??= []).push(b);
      if (o.item.kind === 'service' && o.item.idx === kRail && B[b].capacity > 0) rail[s] = 1;
    }
    r.inputs.forEach((x, i) => ((x.item.kind === 'good' ? buyG : buyK)[cell(x.item, s)] ??= []).push([b, i, x.perCap]));
    r.runGoods.forEach((x, k) => ((x.item.kind === 'good' ? buyG : buyK)[cell(x.item, s)] ??= []).push([b, RUN_TAG(k), x.perCap]));
    if (kCart >= 0) buyK[s * nK + kCart].push([b, -2, 0]);
  }
  if (!ctx.scratch.carting || ctx.scratch.carting.length !== B.length) ctx.scratch.carting = new Float64Array(B.length);
  const pub = Uint8Array.from(ctx.tables.buildings?.rows ?? [], (row) => (row.public === true ? 1 : 0));   // public rows by type index
  ctx.scratch.prod = { plots: households.plotOf(world), recipes, sellG, sellK, buyG, buyK, rail, kCart, nK, pub, factors: new Map() };
  return ctx.scratch.prod;
}

/** beginWeek(ctx): reset every building's acct to zeros; ctx.scratch.carting = Float64Array(nBuildings). */
export function beginWeek(ctx) {
  const B = ctx.world.buildings;
  for (const bd of B) {
    if (bd.retool > 0) bd.retool -= 1;               // learning ramp: weeks left (display; this week counts)
    if (bd.ramp && ctx.world.week >= bd.ramp.w0 + bd.ramp.len) delete bd.ramp;
    if (bd.runFill) bd.runFill.length = 0;  // only this week's active material slots
    const a = bd.acct;
    a.made = 0; a.sold = 0; a.mainSold = 0; a.revenue = 0; a.wages = 0; a.inputs = 0; a.profit = 0;
    a.madeVal = 0;   // this week's output at the expected price (investors' sell-through: revenue ÷ madeVal)
    a.eaten = 0;   // P4-labour: plot food eaten by the Cottagers
    if (bd.plot) { a.revDues = 0; a.revFood = 0; a.revFab = 0; a.soldFab = 0; a.madeF = 0; a.subsist = 0; }   // plot sales: dues / families' grain, homespun; subsistence income
    a.dividend = 0; a.retained = 0; a.svc = 0;   // P10 s.6.1
    if (bd.plot) a.spoiled = 0;  // Legacy save field
  }
  ctx.scratch.carting = new Float64Array(B.length);
  ctx.scratch.prod = null;
  prep(ctx);
}

/** The first output that is a good (the main output: building.sales and the held_weeks reason), else null. */
const mainOutput = (r) => r.outputs.find((o) => o.item.kind === 'good') ?? null;

/** The first output of a building with no good output when it is a service (a carrier, a shop), else null. */
export const mainService = (r) => (r.outputs.length && r.outputs[0].item.kind === 'service' && !mainOutput(r) ? r.outputs[0] : null);

/**
 * plan(ctx): for each building (dense order) set building.run, the share of its capacity it plans to run this week.
 * Reference oversupply rule (owner answer of 16 Dec 2026; GLUT above): no glut cut, so every private building, goods
 * and services, runs 1; public buildings run at their line's level (HOOKS.runCap, P5-budget R11); mothballed levels
 * (owner answer E) run 0: run <= open capacity ÷ capacity; mothballed whole, closed: 0; plots 1. Labour then sets the
 * staffed run (labour.needs keeps this plan as runPlan). Reason when run has moved by >= 0.05 since the last recorded
 * run (building.runNoted; CONTRACTS.md s.6), because: held_weeks = held / average weekly sales. No random draws.
 */
export function plan(ctx) {
  const { world, tables } = ctx;
  const { recipes } = prep(ctx);
  const B = world.buildings;
  for (let b = 0; b < B.length; b++) {
    const bd = B[b], r = recipes[b], main = mainOutput(r);
    if (bd.mothballed || bd.closed) { bd.run = 0; continue; } // Phase 3 firms: mothballed / scrapped stay idle
    if (bd.plot) { bd.run = bd.capacity > 0 ? 1 : 0; continue; } // plots run 1 (P4-labour s.3)
    let run = 1, hw = 0;
    const cap = HOOKS.runCap(world, b);              // P5-budget line caps (1 = none)
    if (main) {                                      // held_weeks: the reason's measure only (no cut)
      const held = stocks.heldOf(tables, bd, main.item.idx), S = bd.sales ?? 0;
      hw = held > 0 ? (S > 0 ? held / S : 1e9) : 0;
    }
    if (cap < run) run = Math.max(0, cap);
    // owner answer E (16 Dec 2026): mothballed levels run 0 (run is a share of the whole capacity)
    if (bd.moth > 0) { const mo = mothCap(bd); if (mo > 0) run = Math.min(run, (bd.capacity - mo) / bd.capacity); }
    const noted = bd.runNoted ?? 1;
    if (Math.abs(run - noted) >= RUN_NOTE) {
      const rec = {
        kind: 'produce', actor: { type: 'building', id: bd.id }, act: run < noted ? 'cut' : 'raise',
        amount: run, because: [{ factor: 'held_weeks', value: hw }],
      };
      if (main) rec.target = { type: 'good', id: tables.goods.rows[main.item.idx].id };
      ctx.reason(rec);
      bd.runNoted = run;
    }
    bd.run = run;
  }
}

/** Delivered share of input slot i: the share of its full need that arrived (collapse stage 1 A). No record = 1. */
const delivered = (bd, i) => bd.inFill?.[i] ?? 1;

/** A building short of an input still makes MIN_THROUGHPUT of its output (Victoria 3's shortage penalty: at most half is
 * lost); the rest follows the lowest input share. Without the floor a loop of industries (timber -> tools -> timber) starves
 * itself to zero. design/markets-trade.md (Raymond, 18 Dec 2026). */
export const MIN_THROUGHPUT = 0.5;

/** Order tags of a public building's materials (running goods): slot k posts as RUN_TAG(k) = -3 - k (-1 unused, -2 carting);
 *  RUN_SLOT(tag) is k again. noteBuy writes bd.runFill[k], the share of this week's order that arrived. */
export const RUN_TAG = (k) => -3 - k;
export const RUN_SLOT = (tag) => -3 - tag;

/** baseOf(world, P, s, idx, isService) -> the local base price of good or service idx in state s (today's price when no base). */
function baseOf(world, P, s, idx, isService) {
  if (isService) { const sv = world.services, i = s * P.nK + idx; return sv?.base?.[i] || sv?.price?.[i] || 0; }
  const i = s * world.dims.nGoods + idx;
  return world.markets.base?.[i] || world.markets.price[i];
}

/**
 * Input factor = MIN_THROUGHPUT + (1 - MIN_THROUGHPUT) x the lowest share of its full need over the recipe's input slots
 * (goods and services; 1 with none). A goods slot's share = the input stock / this week's need (perCap x capacity x run x scale), at most 1; a service slot
 * (cannot be stored) = last week's delivered share. scale: the construction sector's share of its capacity in use.
 * shortages = the slots under 95%. Sets bd.inFactor and, for goods slots, bd.inFill[slot] (the stock share).
 */
export function inputFactor(world, tables, bd, r, scale = 1) {
  const shortages = [];
  let factor = 1;
  const running = bd.capacity * bd.run * scale * eosMult(world, tables, bd);   // x economy of scale (scale.js): goods scale with throughput
  for (let i = 0; i < r.inputs.length; i++) {
    const x = r.inputs[i];
    if (!(x.perCap > 0)) continue;
    let d;
    if (x.item.kind === 'good') {
      const need = x.perCap * running;
      d = need > 0 ? Math.min(1, stocks.inOf(tables, bd, x.item.idx) / need) : 1;
      if (bd.inFill) bd.inFill[i] = d;
    } else d = delivered(bd, i);
    if (d < factor) factor = d;
    if (d < SHORT_FILL) shortages.push(i);
  }
  factor = MIN_THROUGHPUT + (1 - MIN_THROUGHPUT) * factor;
  bd.inFactor = factor;
  return { factor, shortages };
}

const itemId = (tables, it) => (it.kind === 'good' ? tables.goods.rows[it.idx].id : listServices(tables)[it.idx].id);

/**
 * useInputs(ctx, bd, r, scale, factor): production takes need x factor out of each goods input slot's stock, once a week
 * (flows.used at the building's state), at most what the stock holds: what the floor makes beyond the stock is waived, not owed.
 * A building that made less than it could keeps the rest of its stock.
 */
function useInputs(ctx, bd, r, scale, factor) {
  const { world, tables } = ctx;
  if (!(factor > 0)) return;
  const running = bd.capacity * bd.run * scale * eosMult(world, tables, bd);   // x economy of scale (scale.js)
  for (const x of r.inputs) {
    if (x.item.kind !== 'good' || !(x.perCap > 0)) continue;
    const take = Math.min(x.perCap * running * factor, stocks.inOf(tables, bd, x.item.idx));
    if (!(take > 0)) continue;
    stocks.takeIn(world, tables, bd, x.item.idx, take);
    world.flows.used[at(world, bd.state, x.item.idx)] += take;
  }
}

/** stopped(world, b) -> building b makes nothing this week (a strike: HOOKS.outMult 0, design/unrest-diplomacy.md): it uses
 *  and buys no inputs, and its striking staff draw no wages (labour/market.js payWages). */
export const stopped = (world, b) => HOOKS.outMult(world, world.buildings[b].state, b) === 0;

function postingFactor(ctx, P, bd, r, b) {
  // A building's output, and what its inputs are used for, is settled once a week: a multi-output method straddles
  // several markets' clearing, and a building with inputs is asked by each output.
  // night 3: the cache holds inputFactor's object; returning it made output x object = NaN -> 0 for the second good of a
  // multi-output method (stock.* meat + wool; latent on Aurelith, no stock buildings)
  const hit = P.factors.get(bd);
  if (hit) return hit.factor;
  const scale = r.inputs.length && isSector(ctx.tables, bd) ? cpUse(ctx, P, bd.state) : 1;
  const f = inputFactor(ctx.world, ctx.tables, bd, r, scale);
  if (r.inputs.length) { P.factors.set(bd, f); if (!stopped(ctx.world, b)) useInputs(ctx, bd, r, scale, f.factor); }
  const short = f.factor < SHORT_FILL;
  bd.acct.shortInputs = f.shortages;
  if (short !== bd.short) {
    bd.short = short;
    const because = f.shortages.map(i => ({
      factor: 'input_fill', value: delivered(bd, i), id: itemId(ctx.tables, r.inputs[i].item),
    }));
    const rec = { kind: 'produce', actor: { type: 'building', id: bd.id }, act: short ? 'short' : 'supplied', amount: f.factor, because };
    if (short && f.shortages.length) rec.target = { type: r.inputs[f.shortages[0]].item.kind, id: because[0].id };
    ctx.reason(rec);
  }
  return f.factor;
}

/** yieldOf(world, tables, s) -> farm yield: world.states.fertility (P8-start s.7: base + land works), else the row. */
export function yieldOf(world, tables, s) {
  const f = world.states.fertility;
  if (f) return f[s];
  const row = tables.states.rows[s];
  return row.farmYield ?? row.fertility ?? 1;
}

/**
 * initStocks(world, tables): the start of the stock market (18 Dec 2026), after the start goods load. Every building's shelf
 * of each output = its normal cover (c*) x its weekly output at full run (replacing the start held), its normal weekly output
 * outAvg = that output, its input stock = INPUT_WEEKS of its full-run use; a market's normal sales (markets.flowAvg) = its
 * sellers' normal output, at least what its own buyers asked in the last start book (markets.buyLocal). Goods that cannot be
 * kept start with an empty shelf. Plots keep their own stock rules. Stock helpers only, so the ledger seals whole.
 */
export function initStocks(world, tables) {
  if (settledStart(tables)) { loadStocks(world, tables); return; }
  const cover = coverOf(tables), never = stocks.neverStored(tables), fa = world.markets.flowAvg;
  for (const bd of world.buildings) {
    if (bd.plot) continue;
    const r = recipeOf(tables, bd), open = openCap(bd) * eosMult(world, tables, bd);   // goods per week: x economy of scale (scale.js)
    for (const o of r.outputs) {
      if (o.item.kind !== 'good') continue;
      const g = o.item.idx, id = tables.goods.rows[g].id;
      let F = o.perCap * open;
      if (r.yieldApplies) F *= yieldOf(world, tables, bd.state);
      if (!(F >= 0)) F = 0;
      const old = stocks.heldOf(tables, bd, g);
      if (old > 0) stocks.takeHeld(world, tables, bd, g, old);
      if (!never[g]) stocks.addHeld(world, tables, bd, g, cover[g] * F);
      (bd.outAvg ??= {})[id] = F;
      fa[at(world, bd.state, g)] += F;
    }
    for (const x of r.inputs) {
      if (x.item.kind !== 'good' || never[x.item.idx] || !(x.perCap > 0)) continue;
      const old = stocks.inOf(tables, bd, x.item.idx);
      if (old > 0) stocks.takeIn(world, tables, bd, x.item.idx, old);
      stocks.addIn(world, tables, bd, x.item.idx, INPUT_WEEKS * x.perCap * open);
    }
  }
  const bl = world.markets.buyLocal;
  if (bl) for (let i = 0; i < fa.length; i++) if (bl[i] > fa[i]) fa[i] = bl[i];
}

/** settledStart(tables) -> true when the start was written from a running game (tools/start-settle.mjs: startMeta
 * settledWeeks): it carries its own stock market, which loads as written instead of the normal-cover start above. */
export function settledStart(tables) { return (tables.startMeta?.rows?.[0]?.settledWeeks ?? 0) > 0; }

/** loadStocks(world, tables): a settled start's stock market as the run left it: every building's input stock, normal
 * output and normal sales (startBuildings inStock / outAvg / soldAvg; shelves are its held, loaded by createWorld) and every
 * market's normal sales (startMarkets flowAvg). */
function loadStocks(world, tables) {
  const fa = world.markets.flowAvg;
  (tables.startBuildings?.rows ?? []).forEach((r, b) => {
    const bd = world.buildings[b];
    if (!bd || bd.plot) return;
    bd.outAvg = { ...(r.outAvg ?? {}) };
    bd.soldAvg = { ...(r.soldAvg ?? {}) };
    for (const [id, q] of Object.entries(r.inStock ?? {})) {
      const g = tables.goods.index.get(id);
      if (g === undefined) throw new Error(`createWorld: start building "${r.id}" stocks unknown input "${id}"`);
      stocks.addIn(world, tables, bd, g, q);
    }
  });
  if (fa) for (const r of tables.startMarkets?.rows ?? []) {
    if (!(r.flowAvg > 0)) continue;
    const k = r.id.lastIndexOf(':'), s = tables.states.index.get(r.id.slice(0, k)), g = tables.goods.index.get(r.id.slice(k + 1));
    if (s !== undefined && g !== undefined) fa[at(world, s, g)] = r.flowAvg;
  }
}

/**
 * initPlotStocks(world, tables): the plots, made after initStocks (labour init), start like every seller (Raymond 18 Dec
 * 2026: plots sell like any seller): a shelf of c* weeks of their week's grain and homespun, outAvg and flowAvg set, so
 * their ask starts at the normal price.
 */
export function initPlotStocks(world, tables) {
  if (settledStart(tables)) {
    // a settled start: each state's plot shelf, normal output and sales as the run left them (startStates plotHeld /
    // plotOutAvg / plotSoldAvg); the markets' normal sales already count them (loadStocks)
    const rows = new Map((tables.startStates?.rows ?? []).map((r) => [r.id, r]));
    for (const bd of world.buildings) {
      if (!bd.plot) continue;
      const r = rows.get(tables.states.rows[bd.state].id);
      for (const [id, q] of Object.entries(r?.plotHeld ?? {})) stocks.addHeld(world, tables, bd, tables.goods.index.get(id), q);
      bd.outAvg = { ...(r?.plotOutAvg ?? {}) };
      bd.soldAvg = { ...(r?.plotSoldAvg ?? {}) };
    }
    return;
  }
  const cover = coverOf(tables), fa = world.markets.flowAvg, gS = households.plotGood(tables), gC = tables.goods.index.get('fabric');
  for (const bd of world.buildings) {
    if (!bd.plot) continue;
    for (const [g, F] of [[gS, households.plotMade(world, tables, bd)], [gC, gC === undefined ? 0 : cottageOf(world, tables, bd.state).made]]) {
      if (g === undefined || g < 0 || !(F > 0)) continue;
      stocks.addHeld(world, tables, bd, g, cover[g] * F);
      (bd.outAvg ??= {})[tables.goods.rows[g].id] = F;
      if (fa) fa[at(world, bd.state, g)] += F;
    }
  }
}

/**
 * normalOut(bd, id, made) -> the building's normal weekly output of good id (the 13-week average of what it added to its
 * shelf) BEFORE this week, and moves the average toward `made` (a new building starts at its first week's output).
 */
function normalOut(bd, id, made) {
  const avg = bd.outAvg ?? (bd.outAvg = {});
  const F = avg[id] ?? made;
  avg[id] = F + (made - F) / OUTPUT_WINDOW;
  return F;
}

/**
 * normalSales(bd, id, F) -> the building's normal weekly sales of good id (building.soldAvg: the 13-week average of what it
 * sold, markets-trade.md), which its ask reads; a building with no sales record starts at its normal output F, so a new
 * building does not dump its first output. noteSold(bd, id, got) moves it toward this week's sales (clearing.noteSales).
 */
function normalSales(bd, id, F) {
  const s = bd.soldAvg ?? (bd.soldAvg = {});
  return s[id] ?? (s[id] = F);
}
export function noteSold(bd, id, got) {
  const s = bd.soldAvg ?? (bd.soldAvg = {});
  s[id] = s[id] == null ? got : s[id] + (got - s[id]) / OUTPUT_WINDOW;
}

/** Weeks over which a producer plans to bring its shelf back to normal cover (as input stocks refill, INPUT_REFILL). */
export const SHELF_REFILL = 4;

/**
 * salesPlan(world, tables, bd, g, full) -> the weekly output of good g a producer plans: its normal weekly sales (soldAvg) plus
 * refilling its shelf to normal cover over SHELF_REFILL weeks, between 0 and `full` (its output at full staff). No sales
 * record yet: full. A unit beyond what sells stays on the shelf and earns nothing, so a producer makes only what sells
 * (design/buildings-construction.md, Raymond 18 Dec 2026; Victoria 3 has no stocks, so its full-output valuation cannot be kept).
 */
export function salesPlan(world, tables, bd, g, full) {
  const S = bd.soldAvg?.[tables.goods.rows[g].id];
  if (S == null || !(full > 0)) return Math.max(0, full);
  const Q = S + (coverOf(tables, g) * S - stocks.heldOf(tables, bd, g)) / SHELF_REFILL;
  return Math.max(0, Math.min(full, Q));
}

/**
 * salesShare(world, tables, bd) -> the share of full staff a building needs to make what sells (0..1): over its goods outputs,
 * the largest salesPlan ÷ that output at full staff (joint outputs: the best-selling one sets it). 1 for a building with a
 * service output (services cannot be stored; unsold capacity is lost already) or with no goods output.
 */
export function salesShare(world, tables, bd) {
  const r = recipeOf(tables, bd), s = bd.state, nG = world.dims.nGoods;
  let best = 0, any = false;
  for (const o of r.outputs) {
    if (o.item.kind !== 'good') return 1;
    let full = o.perCap * bd.capacity * eosMult(world, tables, bd) * world.mods.output[s * nG + o.item.idx];
    if (r.yieldApplies) full *= yieldOf(world, tables, s);
    if (!(full > 0)) continue;
    any = true;
    best = Math.max(best, salesPlan(world, tables, bd, o.item.idx, full) / full);
  }
  return any ? Math.min(1, best) : 1;
}

/**
 * postSells(ctx, book, s, g): for each building in state s whose recipe outputs good g (dense order):
 *   inputFactor = the lowest share of its inputs' stock over its need (1 with none);
 *   made = perCap x capacity x run x inputFactor x world.mods.output[s,g] (x yield if yieldApplies);
 *   stocks.addHeld(made); flows.made += made; acct.made += made;
 *   book.addSell({ type: BUILDING, id: b, qty: its whole shelf, F: its normal weekly sales, a: its normal price, trend,
 *                  out: its normal weekly output (sell orders) }).
 * Every unit made goes onto the building's shelf first and leaves it only through the clearing (sold);
 * what it does not sell stays held. HOOKS.offerMult withholds a share of the shelf from the book (it stays held).
 */
export function postSells(ctx, book, s, g) {
  const { world, tables } = ctx;
  const P = prep(ctx);
  const list = P.sellG[s * world.dims.nGoods + g];
  if (!list) return;
  const i = at(world, s, g);
  const id = tables.goods.rows[g].id;
  const mod = world.mods.output[i];
  for (const b of list) {
    const bd = world.buildings[b], r = P.recipes[b];
    if (bd.plot) { plotSell(ctx, book, b, g); continue; }
    const o = r.outputs.find((x) => x.item.kind === 'good' && x.item.idx === g);
    const factor = postingFactor(ctx, P, bd, r, b);
    let made = o.perCap * bd.capacity * bd.run * factor * mod * eosMult(world, tables, bd);   // x economy of scale (scale.js)
    if (r.yieldApplies) made *= yieldOf(world, tables, s);
    const om = HOOKS.outMult(world, s, b);           // P5-politics unrest / laws (1 = none)
    if (om !== 1) made *= om;
    const bm = HOOKS.blocOut(world, tables, bd);     // Power Bloc principles: agriculture, private works (politics/principles.js; 1 = none)
    if (bm !== 1) made *= bm;
    if (bd.ramp) made *= rampFactor(bd, world.week);  // a method switch: output ramps from 50% to 100% (DEPEASANTING s.8)
    made = dig(ctx, b, s, g, made);                  // P8-map reserves (specs/P8-map-start.md s.8.3; unchanged without one)
    if (made > 0) {
      stocks.addHeld(world, tables, bd, g, made);
      world.flows.made[i] += made;
      bd.acct.made += made;
      bd.acct.madeVal = (bd.acct.madeVal ?? 0) + made * (world.markets.pe?.[i] ?? 0);
    } else made = 0;
    const O = normalOut(bd, id, made), F = normalSales(bd, id, O);
    let offer = stocks.heldOf(tables, bd, g);
    const fm = HOOKS.offerMult(world, s, b);         // P5-politics: goods withheld stay held (conserved)
    if (fm !== 1) offer *= fm;
    book.addSellAt(HOLDER.BUILDING, b, offer, -1, F, bd.anchor?.[id] ?? 0, bd.trend?.[id] ?? 0, O);
  }
}

/**
 * plotSell(ctx, book, b, g): a plot (P4-labour s.6.1) realises made = plotYield x capacity x yield x mods into held
 * stock and offers its whole shelf like any seller (Raymond 18 Dec 2026, Victoria 3's subsistence buildings with our
 * stockpiles): unsold grain stays on the shelf, its ask falling as the shelf grows. The families buy their food on the market; the dues share of the grain's proceeds is the Gentry's (settlePlot).
 */
function plotSell(ctx, book, b, g) {
  const { world, tables } = ctx;
  const bd = world.buildings[b], i = at(world, bd.state, g);
  if (g !== households.plotGood(tables)) { cottageSell(ctx, book, b, g); return; }
  const made = Math.max(0, households.plotMade(world, tables, bd));
  if (made > 0) {
    stocks.addHeld(world, tables, bd, g, made);
    world.flows.made[i] += made;
    bd.acct.made += made;
  }
  const held = stocks.heldOf(tables, bd, g);
  const id = tables.goods.rows[g].id, O = normalOut(bd, id, made);
  if (held > 0) book.addSellAt(HOLDER.BUILDING, b, held, -1, normalSales(bd, id, O), 0, 0, O);
}

/**
 * cottageSell(ctx, book, b, g): the plot's second output (DEPEASANTING s.4): homespun fabric made by the free peasant
 * workers in spare time from their own flax and wool (no inputs), offered at the state price; the buyers pay and the
 * cash goes to the plot families (settlePlot). Unsold fabric stays on the plot's shelf and is offered again next week, its ask
 * falling as the shelf grows: the same stock rule as every seller (Raymond 18 Dec 2026).
 */
function cottageSell(ctx, book, b, g) {
  const { world, tables } = ctx;
  const bd = world.buildings[b], i = at(world, bd.state, g);
  const made = cottageOf(world, tables, bd.state, ctx.scratch.prod.plots[bd.state]).made;
  if (made > 0) {
    stocks.addHeld(world, tables, bd, g, made);
    world.flows.made[i] += made;
    bd.acct.madeF = (bd.acct.madeF ?? 0) + made;
  }
  const held = stocks.heldOf(tables, bd, g);
  const id = tables.goods.rows[g].id, O = normalOut(bd, id, made);
  if (held > 0) book.addSellAt(HOLDER.BUILDING, b, held, -1, normalSales(bd, id, O), 0, 0, O);
}

/** Output value and input cost per unit of capacity per week at the state's EXPECTED prices (pe: every decision reads it). */
function valueParts(world, P, r, s) {
  const nG = world.dims.nGoods;
  const price = (it) => (it.kind === 'good' ? world.markets.pe[s * nG + it.idx] : world.services.pe[s * P.nK + it.idx]);
  let out = 0, inp = 0;
  for (const x of r.outputs) out += x.perCap * price(x.item);
  for (const x of r.inputs) inp += x.perCap * price(x.item);
  return { out, inp, price };
}

/**
 * cpUse(ctx, P, s) -> the share of its staffed capacity the construction sector of state s runs this week (Raymond, 17 Dec 2026
 * night: no construction, no goods cost). The points wanted in s are last week's recorded demand for the service (world.services.demand)
 * or this week's live sites' weekly rate if more; week 0 has no record: the full capacity. wanted / what the sector's staffed
 * capacity can make, at most 1: every sector building of the state gets the same share (shared by capacity). The sector orders its
 * materials for that share only and offers that share of its points; wages are paid to the staff it has all the same.
 */
function cpUse(ctx, P, s) {
  const cache = P.cpUse ?? (P.cpUse = new Map());
  let u = cache.get(s);
  if (u !== undefined) return u;
  const { world, tables } = ctx, k = serviceOf(tables);
  u = 1;
  // Construction points are national (Raymond, 17 Dec 2026; services.clearConstruction): the share of the nation's sector
  // capacity wanted by the nation's sites (or last week's national demand), the same in each of its states.
  const nat = world.states?.nation, n = nat ? nat[s] : -1;
  const ss = [];
  if (n >= 0) { for (let t = 0; t < nat.length; t++) if (nat[t] === n) ss.push(t); } else ss.push(s);
  if (k >= 0 && world.services && world.week >= 1) {
    let cap = 0;
    for (const t of ss) for (const b of P.sellK[t * P.nK + k]) {
      const bd = world.buildings[b], o = P.recipes[b].outputs.find((x) => x.item.kind === 'service' && x.item.idx === k);
      if (o) cap += o.perCap * bd.capacity * bd.run;
    }
    let want = world.services.demand[s * P.nK + k] ?? 0;   // national: clearConstruction writes it to every state of the nation
    let sites = 0;
    for (const site of world.sites ?? []) {
      if (!ss.includes(site.state) || site.done || site.abandoned || site.retool || !(site.crewWeeks > 0)) continue;
      sites += siteRate(site);
    }
    want = Math.max(want, sites);
    u = cap > 0 ? Math.min(1, want / cap) : 0;
  }
  for (const t of ss) cache.set(t, u);
  return u;
}

/** isSector(tables, bd) -> the building is the construction sector (its service exists in the tables). */
const isSector = (tables, bd) => bd.type === CONSTRUCTION && serviceOf(tables) >= 0;

/**
 * postBuys(ctx, book, s, idx, isService): building orders for good (or service) idx in state s:
 *   inputs:  goods: qty = use + (INPUT_WEEKS x use - input stock) / INPUT_REFILL, use = perCap x capacity x run (at least 0;
 *            goods that cannot be kept: just use), tag = input slot, cls BUILDING; services: qty = use;
 *            bid = value added per unit of this input = (output value - other inputs' cost) / perCap at the
 *            state's expected prices (the most it could pay for the input and still cover its materials);
 *   running goods (public buildings): qty = perCap x capacity x run, tag = -1, bid = value added of the running capacity / qty;
 *   carting (service 'haulage' only): qty = ctx.scratch.carting[b] (0.01 x bulk per unit sold, halved when the
 *            state has a railway; markets s.1.2), tag = -2, bid as running goods.
 * A building always orders its full need (17 Dec 2026: the stage 1 rule that cut orders to the scarcest input trapped
 * itself, as nothing extra was shipped to a building that ordered less; a shortage now costs throughput only). Sets inFill[slot] = 0 when ordered; settleBook's noteBuy then writes got / ordered, so an input
 * that finds no seller (no noteBuy call) counts as unfilled.
 */
export function postBuys(ctx, book, s, idx, isService, preview = false) {
  const { world } = ctx;
  const P = prep(ctx);
  const list = isService ? P.buyK[s * P.nK + idx] : P.buyG[s * world.dims.nGoods + idx];
  if (!list) return;
  for (const [b, tag, perCap] of list) {
    const bd = world.buildings[b], r = P.recipes[b];
    if (tag !== -2 && stopped(world, b)) {
      if (preview) continue;
      if (tag >= 0) bd.inFill[tag] = 1;
      else if (tag <= RUN_TAG(0)) (bd.runFill ??= [])[RUN_SLOT(tag)] = 0;
      continue;
    }
    const running = bd.capacity * bd.run * eosMult(world, ctx.tables, bd);   // x economy of scale (scale.js): inputs scale with throughput
    let qty = tag === -2 ? (preview ? (bd.lastCarting ?? 0) : ctx.scratch.carting[b]) : perCap * running;
    if (tag === -2 && !preview) delete bd.lastCarting;
    const sec = tag >= 0 && isSector(ctx.tables, bd);
    if (sec) qty *= cpUse(ctx, P, s);                    // the construction sector buys materials only for the points wanted from it
    const currentUse = qty;   // exclude stock replenishment from investment demand
    if (tag >= 0 && !isService && qty > 0 && !stocks.neverStored(ctx.tables)[idx]) {   // input stock: refill about 4 weeks of use over 4 weeks
      qty = Math.max(0, qty + (INPUT_WEEKS * qty - stocks.inOf(ctx.tables, bd, idx)) / INPUT_REFILL);
    }
    if (!(qty > 0)) {                                    // nothing ordered, nothing missing
      if (preview) continue;
      if (tag >= 0) bd.inFill[tag] = 1;
      else if (tag <= RUN_TAG(0)) (bd.runFill ??= [])[RUN_SLOT(tag)] = 1;
      continue;
    }
    const v = valueParts(world, P, r, s);
    let bid = tag >= 0
      ? (v.out - (v.inp - perCap * v.price(r.inputs[tag].item))) / perCap
      : (v.out - v.inp) * running / qty;
    // the construction sector is the treasury's and the treasury pays all of it (buildings-construction.md): it buys the goods
    // its points use at whatever the market asks, up to Victoria 3's price ceiling, not by what a point earns (a point's price
    // is those same goods, so a value-added bid would sit at the going price and drop out of every rise)
    if (sec && !isService) bid = PRICE.CEIL * (world.markets.base?.[s * world.dims.nGoods + idx] || world.markets.price[s * world.dims.nGoods + idx]);
    // Public buildings sell nothing, so a value-added bid is 0 and they never bought their materials (pricing audit, Raymond
    // 19 Dec 2026). As Victoria 3 (government buildings' goods are a government expense, paid at the market price) they buy
    // at what the market asks, up to the price ceiling; whoever owns the building pays through its usual cover: the
    // treasury for state buildings, the owners for the trade centre (markets-trade.md "Traders do the routing").
    else if (P.pub[r.typeIdx]) bid = PRICE.CEIL * baseOf(world, P, s, idx, isService);
    if (!(bid > 0)) bid = 0;
    if (!preview && tag <= RUN_TAG(0)) (bd.runFill ??= [])[RUN_SLOT(tag)] = 0;   // a material counts as missing until noteBuy says what came
    if (!preview && tag >= 0 && isService) bd.inFill[tag] = 0;   // a service input counts as unfilled until noteBuy
    if (sec && !isService) noteSectorBid(world, s, idx, bid);   // sites bid the same for this good (investment.postSiteBuys)
    book.addBuyAt(HOLDER.BUILDING, b, qty, bid, CLS.BUILDING, -1, r.typeIdx, tag, currentUse);
  }
}

/**
 * postServiceSells(ctx, book, s, k): buildings in s whose recipe outputs service k offer
 * perCap x capacity x run x input factor. Nothing is made or stored until sold (services never stored).
 */
export function postServiceSells(ctx, book, s, k) {
  const { world } = ctx;
  const P = prep(ctx);
  for (const b of P.sellK[s * P.nK + k]) {
    const bd = world.buildings[b], r = P.recipes[b];
    const o = r.outputs.find((x) => x.item.kind === 'service' && x.item.idx === k);
    const factor = postingFactor(ctx, P, bd, r, b);
    const q = o.perCap * bd.capacity * bd.run * factor * eosMult(world, ctx.tables, bd) * (isSector(ctx.tables, bd) ? cpUse(ctx, P, s) : 1) * HOOKS.blocOut(world, ctx.tables, bd);   // x Power Bloc principles on ports, wagon yards, railways
    if (q > 0) bd.acct.madeVal = (bd.acct.madeVal ?? 0) + q * (world.services.pe?.[s * P.nK + k] ?? 0);
    book.addSellAt(HOLDER.BUILDING, b, q, -1, q);   // a service shelf is this week's capacity; its normal output is that capacity
  }
}

/** noteBuy(ctx, b, tag, ordered, got, cost): inFill[tag] = got / ordered for a service input (tag >= 0; a goods input's share is
 *  the stock share inputFactor sets); acct.inputs (inputs, running goods, carting) += cost. */
export function noteBuy(ctx, b, tag, ordered, got, cost) {
  const bd = ctx.world.buildings[b];
  if (tag === -2 && got > 0) bd.lastCarting = got;
  if (tag >= 0 && prep(ctx).recipes[b].inputs[tag]?.item.kind === 'service') bd.inFill[tag] = ordered > 0 ? Math.min(1, got / ordered) : 1;
  else if (tag <= RUN_TAG(0)) (bd.runFill ??= [])[RUN_SLOT(tag)] = ordered > 0 ? Math.min(1, got / ordered) : 1;
  bd.acct.inputs += cost;
}

/** noteSale(ctx, b, idx, isService, got, revenue): acct.sold, acct.revenue; goods: scratch.carting[b] += carting need. */
export function noteSale(ctx, b, idx, isService, got, revenue) {
  const { world, tables } = ctx;
  const bd = world.buildings[b];
  bd.acct.sold += got;
  bd.acct.revenue += revenue;
  if (isService) return;
  if (bd.plot) {                                     // plot sales, paid out by settlePlot: grain (dues share to the Gentry, the rest to the families), homespun (families)
    if (idx === households.plotGood(tables)) {
      const dues = ctx.scratch.hh?.dues?.[bd.state] ?? 0;
      bd.acct.revDues = (bd.acct.revDues ?? 0) + revenue * dues;
      bd.acct.revFood = (bd.acct.revFood ?? 0) + revenue * (1 - dues);
    } else { bd.acct.revFab = (bd.acct.revFab ?? 0) + revenue; bd.acct.soldFab = (bd.acct.soldFab ?? 0) + got; }
    return;
  }
  const P = prep(ctx);
  const main = mainOutput(P.recipes[b]);
  if (main && main.item.idx === idx) bd.acct.mainSold = (bd.acct.mainSold ?? 0) + got;
  const bulk = tables.goods.rows[idx].bulk;
  if (P.kCart < 0 || typeof bulk !== 'number' || !(bulk > 0)) return;
  ctx.scratch.carting[b] += CARTING_PER_BULK * bulk * got * (P.rail[bd.state] ? 0.5 : 1);
}

/**
 * settle(ctx): end of the clearing stage, each building in dense order (P10 s.6.1, owner decisions Q2 and Q4 of
 * 16 Dec 2026; replaces the 4-week buffer payout):
 *   costs = wages + inputs; acct.profit = revenue - costs; revE / costE EMAs (MARGIN_EMA); R* = RES_WEEKS x costE;
 *   month end (fiscal): buildingTax, tax_b = what it paid; svc = Σ banks.serviceDue of the building's loans (0
 *   without finance); π_net = profit - svc - tax_b;
 *   avail = cash - svc < 0: the owners (treasury for a state-owned building) pay -avail in: a negative dividend
 *   (reference rule, owner Q2); the owners' pool has a floor at 0 (firms.cover, firms audit Q4 (b): what they cannot
 *   pay mothballs a level at once and leaves the loan service to arrears and the default path);
 *   else dividend = max((1 - k) x π_net if π_net > 0, avail - R*) clamped to [0, avail], k = the share that fills an
 *   empty reserve in 26 / 52 / 78 weeks at return 25% / 15% / 5% (profit ÷ costs), within 25-50% (reference).
 *   acct.dividend (negative = paid in by the owners), acct.retained = π_net - dividend, acct.svc = svc.
 *   A private dividend is split as in Victoria 3 (finance/dividends.js): the owning professions' pool share to the
 *   owners' pool, the rest to their household groups as income; a state-owned one as V3's government dividends (the
 *   law's reinvestment to the pool, the efficiency share to the treasury; dividends.js).
 * Income-tax base (firms audit Q6 (a)): per nation, HOOKS.noteIncome(UPPER) once a week with the owners' dividends less
 * the covers they paid in, floor 0.
 * Reasons: 'finance' reserve_low / reserve_full on the reserve share crossing 0.5 down / 1.0 up; 'cover' once a month
 * per building whose owners paid in that month. Alert 'owners-overdrawn' at month end for every nation below 0.
 */
const isActive0 = (bd) => !bd.closed && !bd.mothballed && bd.capacity > 0;
export function settle(ctx) {
  const { world, tables } = ctx;
  const B = world.buildings;
  const monthEnd = !!ctx.date?.monthEnd;
  // Owner answer of 16 Dec 2026 (firms audit Q6 (a)): the UPPER income-tax base is the owners' dividends net of the
  // covers they paid in, per nation per week, floor 0 (noted once per nation after the loop)
  const nN = world.dims.nNations, upDiv = new Float64Array(nN), upCover = new Float64Array(nN);
  for (let b = 0; b < B.length; b++) {
    const bd = B[b], a = bd.acct;
    const n = world.states.nation[bd.state];
    if (bd.plot) { settlePlot(ctx, b); continue; }
    // a building with inputs and no output (Government offices, University: Victoria 3 methods whose product is not a good) has no seller to ask
    // for its input factor: use this week's paper and refresh inFill / inFactor here, so a shortage costs throughput (public.js inFactorOf)
    { const r = prep(ctx).recipes[b]; if (r.inputs.length && !r.outputs.length && isActive0(bd)) postingFactor(ctx, prep(ctx), bd, r, b); }
    const costs = a.wages + a.inputs;
    a.profit = a.revenue - costs;
    // Average weekly sales of the main output (a statistic: the held_weeks reason, the warm-up's start tables).
    const sold = a.mainSold ?? 0;
    bd.sales = bd.sales == null ? sold : bd.sales + GLUT.SALES_EMA * (sold - bd.sales);
    if (bd.revE == null || bd.costE == null) { bd.revE = a.revenue; bd.costE = costs; }
    else { bd.revE += P10.MARGIN_EMA * (a.revenue - bd.revE); bd.costE += P10.MARGIN_EMA * (costs - bd.costE); }
    const Rs = P10.RES_WEEKS * Math.max(0, bd.costE);
    let tax = 0, svc = 0, net = 0, div = 0;
    const owned = world.fin || world.fiscal;
    const S = owned ? firms.normShares(world, bd) : null;
    if (S && S.length > 1) {                          // several shares (Raymond, 18 Dec 2026): each settles its own slice by its levels
      const r = settleShares(ctx, b, S, Rs, monthEnd, upDiv, upCover);
      tax = r.tax; svc = r.svc; net = r.net; div = r.div;
    } else {
    if (world.fiscal) {                               // P5-budget: profit tax on the month's profit
      bd.profitMonth = (bd.profitMonth ?? 0) + a.profit;
      if (monthEnd) { const c0 = bd.cash; fiscalTaxes.buildingTax(ctx, b); tax = c0 - bd.cash; }
    }
    if (world.fin && world.credit) for (const id of bd.loanIds ?? []) { const l = firms.loanById(world, id); if (l) svc += serviceDue(world, tables, l); }
    net = a.profit - svc - tax;
    // owners: with finance, or with budgets but no finance (tools/warmup.js stage A, owner rule 4 of 16 Dec 2026: the
    // real budgets run, so state-owned buildings are the treasury's, losses booked on their budget line)
    const own = owned ? firms.ownerOf(world, bd) : { type: HOLDER.OWNERS, id: n };
    const avail = bd.cash - svc;
    if (bd.bankHeld && world.fin && world.credit) {   // held by the bank: no cover, no dividend; its loss is lent on its loan, its profit repays it
      div = firms.heldSettle(ctx, b, avail, Rs);
    } else if (avail < 0) {
      const amount = owned ? firms.cover(ctx, b, -avail) : -avail;
      if (!owned) pay(world, HOLDER.OWNERS, n, HOLDER.BUILDING, b, amount);
      if (own.type === HOLDER.OWNERS) upCover[own.id] += amount * parRate(world, world.states.nation[bd.state], own.id);
      div = -amount;
      bd.coverMonth = (bd.coverMonth ?? 0) + amount;
      bd.lossMonth = (bd.lossMonth ?? 0) + a.profit;
    } else {
      const roi = bd.costE > 0 ? (bd.revE - bd.costE) / bd.costE : 0;
      if (net > 0) div = (1 - depositShare(Rs, net, roi)) * net;
      div = Math.min(Math.max(div, avail - Rs, 0), avail);
      const c0 = bd.cash;
      if (div > 0) {
        if (own.type === HOLDER.OWNERS) upDiv[own.id] += dividends.payDividend(ctx, b, own.id, div);   // in the owners' money
        else if (own.type === HOLDER.TREASURY) dividends.payGovDividend(ctx, b, own.id, div);
        else pay(world, HOLDER.BUILDING, b, own.type, own.id, div);
      }
      const W = world.labour?.wk;                     // P10 s.12.3 statistics for the 'employment' check and the keys
      if (W) {
        const want = Math.min(Math.max(net > 0 ? (1 - depositShare(Rs, net, roi)) * net : 0, avail - Rs, 0), avail);
        W.splitErr = Math.max(W.splitErr ?? 0, Math.abs((c0 - bd.cash) - want));
        if (world.week - (bd.opened ?? -52) >= 1 && bd.cash > Rs + svc + 1e-9 * Math.max(1, Rs)) W.overCap = (W.overCap ?? 0) + 1;
      }
    }
    }
    a.dividend = div; a.retained = net - div; a.svc = svc;
    const res = Rs > 0 ? bd.cash / Rs : 0, last = bd.resNote ?? res;   // first settle: no crossing
    if ((last >= P10.RES_RIDE && res < P10.RES_RIDE) || (last < 1 && res >= 1)) {
      ctx.reason({ kind: 'finance', actor: { type: 'building', id: bd.id }, act: res < P10.RES_RIDE ? 'reserve_low' : 'reserve_full',
        amount: res, because: [{ factor: 'margin', value: bd.revE > 0 ? (bd.revE - bd.costE) / bd.revE : -1 }, { factor: 'costs_week', value: bd.costE }] });
    }
    bd.resNote = res;
    if (monthEnd && bd.coverMonth > 0) {
      ctx.reason({
        kind: 'finance', actor: { type: 'owners', id: tables.nations.rows[n].id }, act: 'cover',
        target: { type: 'building', id: bd.id }, amount: bd.coverMonth, because: [{ factor: 'loss', value: bd.lossMonth }],
      });
      bd.coverMonth = 0; bd.lossMonth = 0;
    }
  }
  for (let k = 0; k < nN; k++) {
    const base = upDiv[k] - upCover[k];
    if (base > 0) HOOKS.noteIncome(world, INCOME.UPPER, k, base);
  }
  if (monthEnd) {
    const oc = world.nations.ownersCash;
    for (let n = 0; n < oc.length; n++) {
      if (oc[n] < 0) ctx.alert({ kind: 'owners-overdrawn', nation: tables.nations.rows[n].id, amount: oc[n] });
    }
  }
}

/**
 * settleShares(ctx, b, S, Rs, monthEnd, upDiv, upCover) -> { tax, svc, net, div }: the owners' side of settle for a building with several
 * shares (Raymond, 18 Dec 2026). The building's own operations (wages, inputs, profit, reserve target Rs) are unchanged and
 * whole. Then: the month's tax on the private levels (taxes.buildingTax, paid by the private shares by levels); the cash drift since
 * last week is split over the shares by levels; each share, on its slice (profit, Rs and the loss are its levels' fraction of the
 * building's), pays its own loan service (its loans), and then with today's rule: bank-held share: heldSettle; avail < 0: cover from its
 * holder (a treasury share: the treasury, its budget line); else the dividend to its holder. The shares' cash follows every payment.
 */
function settleShares(ctx, b, S, Rs, monthEnd, upDiv, upCover) {
  const { world, tables } = ctx;
  const bd = world.buildings[b], a = bd.acct, W = world.labour?.wk;
  const lvAll = S.reduce((x, s) => x + s.lv, 0) || 1;
  const priv = S.filter((s) => s.type !== HOLDER.TREASURY);
  const lvPriv = priv.reduce((x, s) => x + s.lv, 0);
  let tax = 0;
  const taxOf = new Map();
  if (world.fiscal) {
    bd.profitMonth = (bd.profitMonth ?? 0) + a.profit;
    if (monthEnd) {
      const c0 = bd.cash; fiscalTaxes.buildingTax(ctx, b); tax = c0 - bd.cash;
      for (const s of priv) { const t = lvPriv > 0 ? tax * s.lv / lvPriv : 0; taxOf.set(s, t); s.cash -= t; }
    }
  }
  firms.reconcileCash(bd);
  let svcAll = 0, divAll = 0;
  for (const s of S) {
    const f = s.lv / lvAll;
    let svc = 0;
    if (world.fin && world.credit) for (const id of s.loanIds) { const l = firms.loanById(world, id); if (l) svc += serviceDue(world, tables, l); }
    svcAll += svc;
    const profit = f * a.profit, Rsh = f * Rs, net = profit - svc - (taxOf.get(s) ?? 0);
    const avail = s.cash - svc;
    let div = 0;
    if (s.heldBy != null && world.fin && world.credit) {
      div = firms.heldSettle(ctx, b, avail, Rsh, s);
    } else if (avail < 0) {
      const amount = firms.cover(ctx, b, -avail, s);
      if (s.type === HOLDER.OWNERS) upCover[s.id] += amount * parRate(world, world.states.nation[bd.state], s.id);
      div = -amount;
      bd.coverMonth = (bd.coverMonth ?? 0) + amount;
      bd.lossMonth = (bd.lossMonth ?? 0) + profit;
    } else {
      const roi = bd.costE > 0 ? (bd.revE - bd.costE) / bd.costE : 0;
      if (net > 0) div = (1 - depositShare(Rsh, net, roi)) * net;
      div = Math.min(Math.max(div, avail - Rsh, 0), avail);
      if (div > 0) {
        if (s.type === HOLDER.OWNERS) upDiv[s.id] += dividends.payDividend(ctx, b, s.id, div);   // in the owners' money
        else if (s.type === HOLDER.TREASURY) dividends.payGovDividend(ctx, b, s.id, div);
        else pay(world, HOLDER.BUILDING, b, s.type, s.id, div);
        s.cash -= div;
      }
    }
    s.div = div;
    divAll += div;
  }
  if (W && world.week - (bd.opened ?? -52) >= 1 && bd.cash > Rs + svcAll + 1e-9 * Math.max(1, Rs)) W.overCap = (W.overCap ?? 0) + 1;
  return { tax, svc: svcAll, net: a.profit - svcAll - tax, div: divAll };
}

/**
 * settlePlot(ctx, b): every week, no buffer (P4-labour s.6.1, P10 s.8.3; Victoria 3's subsistence buildings with our
 * stockpiles, Raymond 18 Dec 2026). The plot pays out all its sales: the dues share of its grain proceeds to the Gentry
 * (DEPEASANTING s.5), the families' grain and the homespun to the plot groups by plot share, as income (taxed like any
 * income). Each plot worker then gets subsistence income (plots.subsistOf), new money (money.issueSubsistence), income but
 * untaxed (V3). labour.plotRev[s] = the families' sales per plot worker (read next week by plotWage). Without plot
 * workers, everything to the Cottagers; cash an older save's plot still holds goes out by plot share.
 */
function settlePlot(ctx, b) {
  const { world, tables } = ctx;
  const bd = world.buildings[b], a = bd.acct, s = bd.state;
  a.profit = a.revenue;
  const co = households.cottagersOf(tables);
  if (co < 0) return;
  const nP = households.nProfOf(world), LP = labourParams(tables), H = world.households, L = world.labour;
  if (a.revDues > 0 && LP.ge >= 0 && bd.cash > 0) pay(world, HOLDER.BUILDING, b, HOLDER.HOUSEHOLDS, s * nP + LP.ge, Math.min(a.revDues, bd.cash));
  const coOwn = ctx.scratch.lab?.coOwn?.[s] ?? 0;
  const sh = households.plotShares(world, tables, LP, s, coOwn), Pw = plotWorkers(world, tables, s, coOwn);
  let last = -1, tot = 0;
  for (let p = 0; p < nP; p++) if (sh[p] > 0) { last = p; tot += sh[p]; }
  const fam = Math.min(Math.max(0, bd.cash), Math.max(0, (a.revFood ?? 0) + (a.revFab ?? 0)));
  const si = Pw > 0 ? subsistOf(world, tables, s) : 0, n = world.states.nation[s];
  let famLeft = fam;
  const toGroup = (p, part) => {
    const g = s * nP + p;
    const x = Math.max(0, Math.min(p === last || last < 0 ? famLeft : fam * part, famLeft, bd.cash));   // the last group takes the remainder (no rounding overdraft)
    famLeft -= x;
    if (x > 0) { pay(world, HOLDER.BUILDING, b, HOLDER.HOUSEHOLDS, g, x); H.incomeAcc[g] += x; HOOKS.noteIncome(world, INCOME.LOWER, s, x); }
    const y = si * Pw * part;
    if (y > 0) {
      // Only the market portion is spendable. In-kind needs are accounted for separately.
      const cash = LP.needs.packages && p === co ? y * PEASANT_MARKET_SHARE : y;
      issueSubsistence(world, n, HOLDER.HOUSEHOLDS, g, cash);
      H.incomeAcc[g] += cash;
      a.subsist += cash;
    }
  };
  if (last < 0) toGroup(co, 1);
  else for (let p = 0; p < nP; p++) if (sh[p] > 0) toGroup(p, sh[p] / tot);
  if (L?.plotRev && Pw > 0) L.plotRev[s] = fam / Pw;
  if (!(bd.cash > 0)) return;
  if (last < 0) { pay(world, HOLDER.BUILDING, b, HOLDER.HOUSEHOLDS, s * nP + co, bd.cash); return; }
  const cash = bd.cash;
  for (let p = 0; p < nP; p++) {
    if (!(sh[p] > 0)) continue;
    const x = p === last ? bd.cash : Math.min(cash * sh[p] / tot, bd.cash);
    if (x > 0) pay(world, HOLDER.BUILDING, b, HOLDER.HOUSEHOLDS, s * nP + p, x);
  }
}

/**
 * remapBuildings(records, maps, tables) -> records: the save remapper for world.buildings (saves/envelope.js
 * REMAP_LISTS.buildings). maps.states / maps.goods map old dense indices to new ones (-1 = removed).
 * A building in a removed state is dropped (that state's stock cells go with it); held goods whose id is no
 * longer in the goods table are dropped (their stock cells go too); a method no longer in the tables becomes
 * the recipe recipeOf falls back to, and its inFill restarts.
 */
export function remapBuildings(records, maps, tables) {
  const { byId } = compileRecipes(tables);
  const out = [];
  for (const r of records) {
    const s = maps.states ? maps.states[r.state] : r.state;
    if (!(s >= 0)) continue;
    const held = {}, inStock = {}, outAvg = {}, soldAvg = {};
    for (const id of Object.keys(r.held ?? {}).sort()) if (tables.goods.index.has(id)) held[id] = r.held[id];
    for (const id of Object.keys(r.inStock ?? {}).sort()) if (tables.goods.index.has(id)) inStock[id] = r.inStock[id];
    for (const id of Object.keys(r.outAvg ?? {}).sort()) if (tables.goods.index.has(id)) outAvg[id] = r.outAvg[id];
    for (const id of Object.keys(r.soldAvg ?? {}).sort()) if (tables.goods.index.has(id)) soldAvg[id] = r.soldAvg[id];
    let method = r.method, inFill = (r.inFill ?? []).slice();
    if (method != null && !byId.has(method)) {
      const fb = recipeOf(tables, { type: r.type, method: null });
      method = byId.has(fb.id) ? fb.id : null;
      inFill = [];
    }
    out.push({ ...r, state: s, method, held, inStock, outAvg, soldAvg, inFill, acct: { ...r.acct } });
  }
  return out;
}

/** stapleBuilding(tables, g) -> the building type whose default recipe makes goods index g (first output first): pm.js stapleMaker over the compiled recipes. The famine page and the Why? walks use it. */
export const stapleBuilding = (tables, g) => stapleMaker(tables, tables.goods.rows[g]?.id, (t, type) => recipeOf(t, { type }).outputs.map((o) => ({ good: o.item.kind === 'good' ? t.goods.rows[o.item.idx]?.id : null, qty: o.perCap })));
