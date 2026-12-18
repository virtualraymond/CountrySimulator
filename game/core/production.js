// Production: buildings x methods from the tables; inputs, outputs, jobs; upkeep; idle decay.
// Contract: core/market/CONTRACTS.md. Owner: package B (production and upkeep).
//
// Units. Full tables (buildings.md): flows per level per MONTH; weekly = monthly x 12 / 52; capacity in levels;
// staff in staff units per level (a head count, not a flow: never scaled). Test model (maps/testmodel): one
// implicit recipe per building type, outPerJobWeek per job per WEEK, inputsPerUnit per unit of output, capacity
// in jobs, 1 worker per job, no upkeep, decay = wearWeek. compileRecipes turns both into the same weekly Recipe.
//
// Where it runs: plan / payWages / decay in the production stage; postSells / postBuys / noteBuy / noteSale
// inside clearing (per state x good, and per state x service); settle at the end of the clearing stage.

import { HOLDER, pay } from './money.js';
import { pow } from './dmath.js';
import * as stocks from './market/stocks.js';
import { CLS } from './market/rationing.js';
import { at, listServices, mothCap } from './state.js';
import * as households from './households.js';
import * as firms from './finance/firms.js';
import { HOOKS, INCOME } from './hooks.js';
import { dig } from './map/reserves.js';
import * as fiscalTaxes from './fiscal/taxes.js';
import { serviceDue } from './finance/banks.js';
import { P10, depositShare, labourParams } from './labour/params.js';
import { cottageOf } from './labour/plots.js';
import { CONSTRUCTION, serviceOf, noteSectorBid } from './finance/construction.js';
import { composeRow } from './pm.js';

export const WEEKS_PER_MONTH = 52 / 12;
const MONTH_TO_WEEK = 12 / 52;
/** Idle decay per month of idle capacity (decided): 0.4%; railways, canals and other works 0.25%. */
export const DECAY_MONTH = 0.004;
export const DECAY_MONTH_WORKS = 0.0025;
// monthly share -> weekly share, compounded so that 52/12 weeks lose exactly the monthly share (as the test maps).
export const monthShareToWeek = (m) => 1 - pow(1 - m, MONTH_TO_WEEK);
/**
 * isWorks(buildingsRow): full-table buildings that decay at the works rate (implementation choice): the
 * Transport group except wagon yards (railways, ports, canals when added) and every public building.
 */
export function isWorks(row) {
  return (row.group === 'Transport' && row.id !== 'wagonyard') || row.public === true;
}
/**
 * Oversupply: the REFERENCE RULE (owner answer of 16 Dec 2026 to the market audit's Q1 and the firms audit's Q1;
 * replaces the glut cut of markets.md s.1.3 and the service glut rule of answer F). There is no glut output cut:
 * every building (goods and services) plans to run all its open levels (run 1, capped only by its budget line and its
 * mothballed levels) and offers all it makes; the price falls with over-capacity (the state price rule reads the whole
 * offer), and profits, wages and jobs fall instead through the labour rules. A building keeps no working stock: what it
 * offers in a week and does not sell is lost that week (lostUnsold: flows.used and the visible flows.spoiled line,
 * acct.unsold), as the reference game's unsold output; older held stock (start tables, saves, goods withheld by
 * HOOKS.offerMult) is still offered back by stocks.offerQty's share, so it drains. SALES_EMA: weight of this week in
 * building.sales (average weekly sales of the main output; a statistic: the warm-up freezes it, the reason records'
 * held_weeks read it).
 */
export const GLUT = Object.freeze({ SALES_EMA: 0.25 });
/** Payout buffer (PROVISIONAL): a building keeps 4 weeks of its costs as working cash. */
export const BUFFER_WEEKS = 4;
/** Local carting (markets.md s.1.2): 0.1 x bulk haulage units per unit sold, halved with a railway in the state. */
export const CARTING_PER_BULK = 0.1;
export const CARTING_SERVICE = 'haulage';
export const RAIL_SERVICE = 'railfreight';
/** Thresholds for reason records and alerts (CONTRACTS.md s.6). */
export const RUN_NOTE = 0.05;
/** Orders scale to the scarcest other input: 25% headroom, never below 10% (collapse stage 1 A). */
/** An input worth at most this share of the outputs at base is a supply (markMinor; warm-up priming only). */
export const MINOR_INPUT = 0.15;
export const WORN_SHARE = 0.4;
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
 *   upkeepStaff: { prof: number, perCap: number }[],    // paid for running capacity (capacity x run)
 *   upkeepGoods: { item: ItemRef, perCap: number }[],   // bought weekly for running capacity
 *   decayWeek: number,                                  // share of IDLE capacity lost per week
 *   yieldApplies: boolean,                              // farms: x state farmYield (test model) / fertility
 * }} Recipe
 * costShare_i = base price x perCap of input i over that sum for all inputs (markets.md s.2 "share of input cost").
 */

const recipeCache = new WeakMap();
const EMPTY = (type) => Object.freeze({
  id: `${type}#none`, type, typeIdx: -1, inputs: [], outputs: [], staff: [], upkeepStaff: [], upkeepGoods: [],
  decayWeek: 0, yieldApplies: false,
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
  for (const k of ['inputs', 'outputs', 'staff', 'upkeepStaff', 'upkeepGoods']) {
    for (const x of r[k]) { if (x.item) Object.freeze(x.item); Object.freeze(x); }
    Object.freeze(r[k]);
  }
  return Object.freeze(r);
}

/**
 * compileRecipes(tables) -> { byId: Map<string, Recipe>, list: Recipe[] } (cached per tables object).
 * Item ids resolve to a service first (listServices), else a good.
 * Full tables: one recipe per methods row; a building type with no methods rows (public buildings) gets
 * '<type>#default': its staff as staff, its materials as upkeep goods, no output.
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
        staff: [{ prof: tables.professions?.index?.get(b.staffProf) ?? -1, perCap: 1 }], upkeepStaff: [], upkeepGoods: [],
        decayWeek: b.wearWeek ?? monthShareToWeek(DECAY_MONTH),
        yieldApplies: !!b.yieldApplies,
      });
      return;
    }
    const decayWeek = monthShareToWeek(isWorks(b) ? DECAY_MONTH_WORKS : DECAY_MONTH);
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
        staff: staffOf(b.staff, where), upkeepStaff: staffOf(b.upkeep?.staff, where),
        upkeepGoods: goodsOf(b.upkeep?.materials, where).concat(goodsOf(b.materials, where)),
        decayWeek, yieldApplies,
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
        upkeepStaff: staffOf(b.upkeep?.staff, where, staffMult),
        upkeepGoods: goodsOf(b.upkeep?.materials, where, staffMult),
        decayWeek, yieldApplies,
      };
    };
    build.set(b.id, make);
    for (const m of ms) add(make(m));
  });
  out = { byId, list, byType: new Map(), build };   // byType: recipeOf's fallback per type (filled on use)
  recipeCache.set(tables, out);
  return out;
}

/**
 * recipeOf(tables, building) -> Recipe: building.method, else '<type>#default', else the type's first method
 * (tables order), else an empty recipe (a type no longer in the tables makes and pays nothing; its held stock
 * still sells and spoils, so a save from older tables keeps its stock ledger whole).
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
  const sellG = lists(nS * nG), sellK = lists(nS * nK), buyG = lists(nS * nG), buyK = lists(nS * nK);
  const kCart = svc.findIndex((sv) => sv.id === CARTING_SERVICE);
  const kRail = svc.findIndex((sv) => sv.id === RAIL_SERVICE);
  const rail = new Uint8Array(nS);
  const cell = (it, s) => (it.kind === 'good' ? s * nG + it.idx : s * nK + it.idx);
  const plotGood = households.plotGood(tables);
  const cottageG = labourParams(tables).test ? -1 : (tables.goods.index.get('cloth') ?? -1);
  for (let b = 0; b < B.length; b++) {
    const r = recipes[b], s = B[b].state;
    if (B[b].plot) {                                                                   // plots (P4-labour s.6)
      if (plotGood >= 0) sellG[s * nG + plotGood].push(b);                            // dues are sold as grain (DEPEASANTING s.5)
      if (cottageG >= 0) sellG[s * nG + cottageG].push(b);                            // cottage industry: fabric (s.4)
      continue;
    }
    for (const o of r.outputs) {
      (o.item.kind === 'good' ? sellG : sellK)[cell(o.item, s)].push(b);
      if (o.item.kind === 'service' && o.item.idx === kRail && B[b].capacity > 0) rail[s] = 1;
    }
    r.inputs.forEach((x, i) => (x.item.kind === 'good' ? buyG : buyK)[cell(x.item, s)].push([b, i, x.perCap]));
    for (const x of r.upkeepGoods) (x.item.kind === 'good' ? buyG : buyK)[cell(x.item, s)].push([b, -1, x.perCap]);
    if (kCart >= 0) buyK[s * nK + kCart].push([b, -2, 0]);
  }
  if (!ctx.scratch.carting || ctx.scratch.carting.length !== B.length) ctx.scratch.carting = new Float64Array(B.length);
  ctx.scratch.prod = { recipes, sellG, sellK, buyG, buyK, rail, kCart, nK, factors: new Map() };
  return ctx.scratch.prod;
}

/** beginWeek(ctx): reset every building's acct to zeros; ctx.scratch.carting = Float64Array(nBuildings). */
export function beginWeek(ctx) {
  const B = ctx.world.buildings;
  for (const bd of B) {
    if (bd.retool > 0) bd.retool -= 1;               // learning ramp: weeks left (display; this week counts)
    if (bd.ramp && ctx.world.week >= bd.ramp.w0 + bd.ramp.len) delete bd.ramp;
    const a = bd.acct;
    a.made = 0; a.sold = 0; a.mainSold = 0; a.revenue = 0; a.wages = 0; a.inputs = 0; a.upkeep = 0; a.profit = 0;
    a.upkeepWages = 0; a.eaten = 0;   // P4-labour: upkeep staff wages (inside upkeep), plot food eaten by the Cottagers
    if (bd.plot) { a.revDues = 0; a.revFab = 0; a.madeF = 0; }   // DEPEASANTING: plot sales of dues grain / cottage fabric this week
    a.dividend = 0; a.retained = 0; a.svc = 0;   // P10 s.6.1
    if (bd.plot) a.spoiled = 0;                  // subsistence plot (owner rule 3, 16 Dec 2026): surplus spoiled this week
    else a.unsold = 0;                           // reference oversupply rule: goods offered and not sold this week (lost)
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

/**
 * decay(ctx): stage 2f (moved from stage 1 by P4-labour s.4.3): lost = capacity x (1 - run x upkeepFill) x decayWeek
 * (the unmanned upkeep share of running capacity wears at the idle rate; upkeepFill 1 without upkeep staff = the
 * Phase 1 rule). Plots never decay.
 * At month end: one reason per building that lost capacity that month; alert 'building-worn' when capacity
 * fell below 40% of built during that month (scrap rule is buildings.md's; Phase 3 acts on it).
 */
export function decay(ctx) {
  const { world } = ctx;
  const { recipes } = prep(ctx);
  const B = world.buildings;
  const monthEnd = !!ctx.date?.monthEnd;
  for (let b = 0; b < B.length; b++) {
    const bd = B[b];
    if (bd.plot) continue;
    const lost = bd.capacity * (1 - bd.run * (bd.upkeepFill ?? 1)) * recipes[b].decayWeek;
    // owner answer E: mothballed levels are idle (run 0 on them), so they wear at the idle rate inside `lost`
    if (bd.moth > 0) bd.moth = Math.max(0, bd.moth - bd.moth * recipes[b].decayWeek);
    if (lost > 0) { bd.capacity -= lost; bd.decayMonth += lost; }
    if (monthEnd && bd.decayMonth > 0) {
      ctx.reason({
        kind: 'decay', actor: { type: 'building', id: bd.id }, act: 'decay', amount: bd.decayMonth,
        because: [{ factor: 'idle_share', value: 1 - bd.run * (bd.upkeepFill ?? 1) }],
      });
      const limit = WORN_SHARE * bd.built;
      if (bd.capacity < limit && bd.capacity + bd.decayMonth >= limit) {
        ctx.alert({ kind: 'building-worn', building: bd.id, type: bd.type, capacity: bd.capacity, built: bd.built });
      }
      bd.decayMonth = 0;
    }
  }
}

/** Delivered share of input slot i: the share of its full need that arrived (collapse stage 1 A). No record = 1. */
const delivered = (bd, i) => bd.inFill?.[i] ?? 1;

/** A building short of an input still makes MIN_THROUGHPUT of its output (Victoria 3's shortage penalty: at most half is lost);
 * the rest follows what was delivered. Without the floor a loop of industries (timber -> tools -> timber) starves itself to zero. */
export const MIN_THROUGHPUT = 0.5;

/** Input factor = MIN_THROUGHPUT + (1 - MIN_THROUGHPUT) x the lowest delivered share over the recipe's input slots (goods and services); 1 with none.
 * shortages = the slots delivering under 95%. Slots read this week's fill if their book has cleared, else last week's. */
export function inputFactor(world, tables, bd, r) {
  const shortages = [];
  let factor = 1;
  for (let i = 0; i < r.inputs.length; i++) {
    if (!(r.inputs[i].perCap > 0)) continue;
    const d = delivered(bd, i);
    if (d < factor) factor = d;
    if (d < 0.95) shortages.push(i);
  }
  factor = MIN_THROUGHPUT + (1 - MIN_THROUGHPUT) * factor;
  bd.inFactor = factor;
  return { factor, shortages };
}

const itemId = (tables, it) => (it.kind === 'good' ? tables.goods.rows[it.idx].id : listServices(tables)[it.idx].id);

function postingFactor(ctx, P, bd, r) {
  // Multi-output methods can straddle another market's clearing.
  // night 3: the cache holds inputFactor's object; returning it made output x object = NaN -> 0 for the second good of a
  // multi-output method (stock.* meat + wool; latent on Aurelith, no stock buildings)
  if (P.factors.has(bd)) return P.factors.get(bd).factor;
  const f = inputFactor(ctx.world, ctx.tables, bd, r);
  if (r.outputs.length > 1) P.factors.set(bd, f);
  const short = f.factor < 0.95;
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
 * postSells(ctx, book, s, g): for each building in state s whose recipe outputs good g (dense order):
 *   heldBefore = stocks.heldOf; inputFactor = the lowest delivered share of its inputs (1 with none);
 *   made = perCap x capacity x run x inputFactor x world.mods.output[s,g] (x yield if yieldApplies);
 *   stocks.addHeld(made); flows.made += made; acct.made += made;
 *   book.addSell({ type: BUILDING, id: b, qty: stocks.offerQty(heldBefore, made, price / base) }).
 * Every unit made goes into held stock first and leaves it only through settleBook or spoilage.
 */
export function postSells(ctx, book, s, g) {
  const { world, tables } = ctx;
  const P = prep(ctx);
  const list = P.sellG[s * world.dims.nGoods + g];
  if (!list.length) return;
  const i = at(world, s, g);
  const ratio = world.markets.price[i] / (world.markets.base ? world.markets.base[i] : (tables.goods.rows[g].basePrice ?? 1)); // P8 s.8.4 local base
  const mod = world.mods.output[i];
  for (const b of list) {
    const bd = world.buildings[b], r = P.recipes[b];
    if (bd.plot) { plotSell(ctx, book, b, g); continue; }
    const o = r.outputs.find((x) => x.item.kind === 'good' && x.item.idx === g);
    const factor = postingFactor(ctx, P, bd, r);
    const heldBefore = stocks.heldOf(tables, bd, g);
    let made = o.perCap * bd.capacity * bd.run * factor * mod;
    if (r.yieldApplies) made *= yieldOf(world, tables, s);
    const om = HOOKS.outMult(world, s, b);           // P5-politics unrest / laws (1 = none)
    if (om !== 1) made *= om;
    if (bd.ramp) made *= rampFactor(bd, world.week);  // a method switch: output ramps from 50% to 100% (DEPEASANTING s.8)
    made = dig(ctx, b, s, g, made);                  // P8-map reserves (specs/P8-map-start.md s.8.3; unchanged without one)
    if (made > 0) {
      stocks.addHeld(world, tables, bd, g, made);
      world.flows.made[i] += made;
      bd.acct.made += made;
    } else made = 0;
    let offer = stocks.offerQty(heldBefore, made, ratio);
    const fm = HOOKS.offerMult(world, s, b);         // P5-politics: goods withheld stay held (conserved)
    if (fm !== 1) offer *= fm;
    book.addSellAt(HOLDER.BUILDING, b, offer, -1);
  }
}

/**
 * plotSell(ctx, book, b, g): a plot (P4-labour s.6.1) realises made = plotYield x capacity x yield x mods into held
 * stock; the plot families eat their planned share (households.setBudgets: sc.eat; takeHeld, flows.used, acct.eaten).
 * Owner decision 16 Dec 2026 (rule 3, reference subsistence): plot output never reaches the market; nothing is
 * offered, and whatever is left in the plot's hands (the surplus, and any stock an older save held) spoils
 * (flows.used and flows.spoiled, acct.spoiled). Goods are conserved: made = eaten + spoiled.
 */
function plotSell(ctx, book, b, g) {
  const { world, tables } = ctx;
  const bd = world.buildings[b], i = at(world, bd.state, g);
  if (g !== households.plotGood(tables)) { cottageSell(ctx, book, b, g); return; }
  const made = households.plotMade(world, tables, bd);
  // DEPEASANTING s.5: dues (a share of the product) are offered as grain at the state price; the families (1 - dues)
  // eat their plan and the rest spoils as before (rule 3). Goods are conserved: made = eaten + spoiled + offered
  const dues = ctx.scratch.hh?.dues?.[bd.state] ?? 0;
  let offer = 0;
  if (made > 0) {
    stocks.addHeld(world, tables, bd, g, made);
    world.flows.made[i] += made;
    bd.acct.made += made;
    const net = made * (1 - dues);
    let eaten = Math.min(net, ctx.scratch.hh?.eat?.[bd.state] ?? 0);
    if (net - eaten <= 1e-9 * made) eaten = net;        // Σ of the groups' shares: no float crumbs left to spoil
    if (eaten > 0) {
      stocks.takeHeld(world, tables, bd, g, eaten);
      world.flows.used[i] += eaten;
      bd.acct.eaten += eaten;
    }
    offer = Math.min(made * dues, stocks.heldOf(tables, bd, g));
  }
  const left = stocks.heldOf(tables, bd, g) - offer;
  if (left > 0) {
    stocks.takeHeld(world, tables, bd, g, left);
    world.flows.used[i] += left;
    world.flows.spoiled[i] += left;
    bd.acct.spoiled = (bd.acct.spoiled ?? 0) + left;
  }
  if (offer > 0) book.addSellAt(HOLDER.BUILDING, b, offer, -1);
}

/**
 * cottageSell(ctx, book, b, g): the plot's second output (DEPEASANTING s.4): homespun fabric made by the free peasant
 * workers in spare time from their own flax and wool (no inputs), offered at the state price; the buyers pay and the
 * cash goes to the peasants (settlePlot). Unsold fabric is lost (loseUnsold).
 */
function cottageSell(ctx, book, b, g) {
  const { world, tables } = ctx;
  const bd = world.buildings[b], i = at(world, bd.state, g);
  const made = cottageOf(world, tables, bd.state).made;
  if (made > 0) {
    stocks.addHeld(world, tables, bd, g, made);
    world.flows.made[i] += made;
    bd.acct.madeF = (bd.acct.madeF ?? 0) + made;
  }
  const held = stocks.heldOf(tables, bd, g);
  if (held > 0) book.addSellAt(HOLDER.BUILDING, b, held, -1);
}

/** Output value and input cost per unit of capacity per week at the state's current prices. */
function valueParts(world, P, r, s) {
  const nG = world.dims.nGoods;
  const price = (it) => (it.kind === 'good' ? world.markets.price[s * nG + it.idx] : world.services.price[s * P.nK + it.idx]);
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
      sites += Math.min(site.crewWeeks / Math.max(1, site.weeks), Math.max(0, site.crewWeeks - site.workDone));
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
 *   inputs:  qty = perCap x capacity x run, tag = input slot, cls BUILDING,
 *            bid = value added per unit of this input = (output value - other inputs' cost) / perCap at the
 *            state's current prices (the most it could pay for the input and still cover its materials);
 *   upkeep:  qty = perCap x capacity x run, tag = -1, bid = value added of the running capacity / qty;
 *   carting (service 'haulage' only): qty = ctx.scratch.carting[b] (0.1 x bulk per unit sold, halved when the
 *            state has a railway; markets s.1.2), tag = -2, bid as upkeep.
 * A building always orders its full need (17 Dec 2026: the stage 1 rule that cut orders to the scarcest input trapped
 * itself, as nothing extra was shipped to a building that ordered less; a shortage now costs throughput only). Sets inFill[slot] = 0 when ordered; settleBook's noteBuy then writes got / ordered, so an input
 * that finds no seller (no noteBuy call) counts as unfilled.
 */
export function postBuys(ctx, book, s, idx, isService) {
  const { world } = ctx;
  const P = prep(ctx);
  const list = isService ? P.buyK[s * P.nK + idx] : P.buyG[s * world.dims.nGoods + idx];
  for (const [b, tag, perCap] of list) {
    const bd = world.buildings[b], r = P.recipes[b];
    const running = bd.capacity * bd.run;
    let qty = tag === -2 ? ctx.scratch.carting[b] : perCap * running;
    const sec = tag >= 0 && isSector(ctx.tables, bd);
    if (sec) qty *= cpUse(ctx, P, s);                    // the construction sector buys materials only for the points wanted from it
    if (tag === -1) qty *= HOOKS.upkeepFund(world, b);  // upkeep materials paid by the line (P5-budget; 1 = all)
    if (!(qty > 0)) { if (sec) bd.inFill[tag] = 1; continue; }   // nothing ordered, nothing missing
    const v = valueParts(world, P, r, s);
    let bid = tag >= 0
      ? (v.out - (v.inp - perCap * v.price(r.inputs[tag].item))) / perCap
      : (v.out - v.inp) * running / qty;
    if (!(bid > 0)) bid = 0;
    if (tag >= 0) bd.inFill[tag] = 0;
    if (sec && !isService) noteSectorBid(world, s, idx, bid);   // sites bid the same for this good (investment.postSiteBuys)
    book.addBuyAt(HOLDER.BUILDING, b, qty, bid, CLS.BUILDING, -1, r.typeIdx, tag);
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
    const factor = postingFactor(ctx, P, bd, r);
    const q = o.perCap * bd.capacity * bd.run * factor * (isSector(ctx.tables, bd) ? cpUse(ctx, P, s) : 1);
    book.addSellAt(HOLDER.BUILDING, b, q, -1);
  }
}

/**
 * loseUnsold(ctx, book): reference oversupply rule (GLUT above; owner answer of 16 Dec 2026). After a GOODS book of
 * (state s, good g) has cleared and settled: every building that offered goods (postSells) and did not sell them
 * all loses the rest this week: unsold = offer - sold (book sQty - sGot), at most what it still holds;
 * stocks.takeHeld, flows.used and flows.spoiled at (s, g) += unsold (the visible sink), acct.unsold += unsold.
 * Goods conserved (made = sold + lost + still held). Withheld goods (HOOKS.offerMult) were not offered: they stay.
 * Services books: nothing (a service is never stored). Trade sectors' landed goods are not buildings' (kept).
 */
export function loseUnsold(ctx, book) {
  if (book.isService) return;
  const { world, tables } = ctx;
  const s = book.state, g = book.item, i = at(world, s, g);
  const { sType, sId, sQty, sGot } = book;
  for (let j = 0; j < book.nSell; j++) {
    if (sType[j] !== HOLDER.BUILDING) continue;
    const bd = world.buildings[sId[j]];
    // Raymond, 17 Dec 2026 (evening): no stockpiles. Every building loses what it offered and did not sell, as under the
    // 16 Dec reference rule; the keep-in-stock rule of earlier that day is withdrawn (it fed a six-year boom off year-one stock).
    const lost = Math.min(sQty[j] - sGot[j], stocks.heldOf(tables, bd, g));
    if (!(lost > 0)) continue;
    stocks.takeHeld(world, tables, bd, g, lost);
    world.flows.used[i] += lost;
    world.flows.spoiled[i] += lost;
    bd.acct.unsold = (bd.acct.unsold ?? 0) + lost;
  }
}

/** noteBuy(ctx, b, tag, ordered, got, cost): inFill[tag] = got / ordered (tag >= 0); acct.upkeep (tag -1) or acct.inputs (inputs, carting) += cost. */
export function noteBuy(ctx, b, tag, ordered, got, cost) {
  const bd = ctx.world.buildings[b];
  if (tag >= 0) bd.inFill[tag] = ordered > 0 ? Math.min(1, got / ordered) : 1;
  if (tag === -1) bd.acct.upkeep += cost;
  else bd.acct.inputs += cost;
}

/** noteSale(ctx, b, idx, isService, got, revenue): acct.sold, acct.revenue; goods: scratch.carting[b] += carting need. */
export function noteSale(ctx, b, idx, isService, got, revenue) {
  const { world, tables } = ctx;
  const bd = world.buildings[b];
  bd.acct.sold += got;
  bd.acct.revenue += revenue;
  if (isService) return;
  if (bd.plot) {                                     // plot sales: dues grain (Gentry) or cottage fabric (peasants), paid out by settlePlot
    if (idx === households.plotGood(tables)) bd.acct.revDues = (bd.acct.revDues ?? 0) + revenue;
    else bd.acct.revFab = (bd.acct.revFab ?? 0) + revenue;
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
 *   costs = wages + inputs + upkeep; acct.profit = revenue - costs; revE / costE EMAs (MARGIN_EMA); R* = RES_WEEKS x costE;
 *   month end (fiscal): buildingTax, tax_b = what it paid; svc = Σ banks.serviceDue of the building's loans (0
 *   without finance); π_net = profit - svc - tax_b;
 *   avail = cash - svc < 0: the owners (treasury for a state-owned building) pay -avail in: a negative dividend
 *   (reference rule, owner Q2); the owners' pool has a floor at 0 (firms.cover, firms audit Q4 (b): what they cannot
 *   pay mothballs a level at once and leaves the loan service to arrears and the default path);
 *   else dividend = max((1 - k) x π_net if π_net > 0, avail - R*) clamped to [0, avail], k = the share that fills an
 *   empty reserve in 26 / 52 / 78 weeks at return 25% / 15% / 5% (profit ÷ costs), within 25-50% (reference).
 *   acct.dividend (negative = paid in by the owners), acct.retained = π_net - dividend, acct.svc = svc.
 * Income-tax base (firms audit Q6 (a)): per nation, HOOKS.noteIncome(UPPER) once a week with the owners' dividends less
 * the covers they paid in, floor 0.
 * Reasons: 'finance' reserve_low / reserve_full on the reserve share crossing 0.5 down / 1.0 up; 'cover' once a month
 * per building whose owners paid in that month. Alert 'owners-overdrawn' at month end for every nation below 0.
 */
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
    const costs = a.wages + a.inputs + a.upkeep;
    a.profit = a.revenue - costs;
    // Average weekly sales of the main output (a statistic: the held_weeks reason, the warm-up's start tables).
    const sold = a.mainSold ?? 0;
    bd.sales = bd.sales == null ? sold : bd.sales + GLUT.SALES_EMA * (sold - bd.sales);
    if (bd.revE == null || bd.costE == null) { bd.revE = a.revenue; bd.costE = costs; }
    else { bd.revE += P10.MARGIN_EMA * (a.revenue - bd.revE); bd.costE += P10.MARGIN_EMA * (costs - bd.costE); }
    const Rs = P10.RES_WEEKS * Math.max(0, bd.costE);
    let tax = 0;
    if (world.fiscal) {                               // P5-budget: land / profit tax on the month's profit
      bd.profitMonth = (bd.profitMonth ?? 0) + a.profit;
      if (monthEnd) { const c0 = bd.cash; fiscalTaxes.buildingTax(ctx, b); tax = c0 - bd.cash; }
    }
    let svc = 0;
    if (world.fin && world.credit) for (const id of bd.loanIds ?? []) { const l = firms.loanById(world, id); if (l) svc += serviceDue(world, tables, l); }
    const net = a.profit - svc - tax;
    // owners: with finance, or with budgets but no finance (tools/warmup.js stage A, owner rule 4 of 16 Dec 2026: the
    // real budgets run, so state-owned buildings are the treasury's, losses booked on their budget line)
    const owned = world.fin || world.fiscal;
    const own = owned ? firms.ownerOf(world, bd) : { type: HOLDER.OWNERS, id: n };
    const avail = bd.cash - svc;
    let div = 0;
    if (bd.bankHeld && world.fin && world.credit) {   // held by the bank: no cover, no dividend; its loss is lent on its loan, its profit repays it
      div = firms.heldSettle(ctx, b, avail, Rs);
    } else if (avail < 0) {
      const amount = owned ? firms.cover(ctx, b, -avail) : -avail;
      if (!owned) pay(world, HOLDER.OWNERS, n, HOLDER.BUILDING, b, amount);
      if (own.type === HOLDER.OWNERS) upCover[own.id] += amount;
      div = -amount;
      bd.coverMonth = (bd.coverMonth ?? 0) + amount;
      bd.lossMonth = (bd.lossMonth ?? 0) + a.profit;
    } else {
      const roi = bd.costE > 0 ? (bd.revE - bd.costE) / bd.costE : 0;
      if (net > 0) div = (1 - depositShare(Rs, net, roi)) * net;
      div = Math.min(Math.max(div, avail - Rs, 0), avail);
      const c0 = bd.cash;
      if (div > 0) {
        pay(world, HOLDER.BUILDING, b, own.type, own.id, div);
        if (own.type === HOLDER.OWNERS) upDiv[own.id] += div;
      }
      const W = world.labour?.wk;                     // P10 s.12.3 statistics for the 'employment' check and the keys
      if (W) {
        const want = Math.min(Math.max(net > 0 ? (1 - depositShare(Rs, net, roi)) * net : 0, avail - Rs, 0), avail);
        W.splitErr = Math.max(W.splitErr ?? 0, Math.abs((c0 - bd.cash) - want));
        if (world.week - (bd.opened ?? -52) >= 1 && bd.cash > Rs + svc + 1e-9 * Math.max(1, Rs)) W.overCap = (W.overCap ?? 0) + 1;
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
 * settlePlot(ctx, b): every week, no buffer (P4-labour s.6.1, P10 s.8.3). Owner rule 3 (16 Dec 2026): a subsistence
 * plot sells nothing, so its revenue is 0; owner decision (a) of 16 Dec 2026: family plots owe no dues (land tax
 * only). The rule only pays out cash an older save's plot still holds: HOUSEHOLDS[s, g] by each group's plot share
 * (plain pay, not income); without plot workers, all to the Cottagers.
 */
function settlePlot(ctx, b) {
  const { world, tables } = ctx;
  const bd = world.buildings[b], a = bd.acct, s = bd.state;
  a.profit = a.revenue;
  const co = households.cottagersOf(tables);
  if (!(bd.cash > 0) || co < 0) return;
  const nP = households.nProfOf(world), LP = labourParams(tables);
  // DEPEASANTING: the dues grain's proceeds go to the aristocrat group (Gentry) of the state, the cottage fabric's to the
  // peasant group (counted as its income); buyers paid, so money is conserved
  if (a.revDues > 0 && LP.ge >= 0) pay(world, HOLDER.BUILDING, b, HOLDER.HOUSEHOLDS, s * nP + LP.ge, Math.min(a.revDues, bd.cash));
  if (a.revFab > 0 && bd.cash > 0) {
    const x = Math.min(a.revFab, bd.cash);
    pay(world, HOLDER.BUILDING, b, HOLDER.HOUSEHOLDS, s * nP + co, x);
    world.households.incomeAcc[s * nP + co] += x;
    HOOKS.noteIncome(world, INCOME.LOWER, s, x);
  }
  if (!(bd.cash > 0)) return;
  const sh = households.plotShares(world, tables, LP, s, ctx.scratch.lab?.coOwn?.[s] ?? 0);
  let last = -1, tot = 0;
  for (let p = 0; p < nP; p++) if (sh[p] > 0) { last = p; tot += sh[p]; }
  if (last < 0) { pay(world, HOLDER.BUILDING, b, HOLDER.HOUSEHOLDS, s * nP + co, bd.cash); return; }
  const cash = bd.cash;
  for (let p = 0; p < nP; p++) {
    if (!(sh[p] > 0)) continue;
    const x = p === last ? bd.cash : cash * sh[p] / tot;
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
    const held = {};
    for (const id of Object.keys(r.held ?? {}).sort()) if (tables.goods.index.has(id)) held[id] = r.held[id];
    let method = r.method, inFill = (r.inFill ?? []).slice();
    if (method != null && !byId.has(method)) {
      const fb = recipeOf(tables, { type: r.type, method: null });
      method = byId.has(fb.id) ? fb.id : null;
      inFill = [];
    }
    out.push({ ...r, state: s, method, held, inFill, acct: { ...r.acct } });
  }
  return out;
}
