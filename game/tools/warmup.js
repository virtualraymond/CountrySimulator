// The 1836 start: warm-up tool (specs/P8-map-start.md s.6; specs/P10-employment.md s.11, part E; R4 rule 11).
//
//   node tools/warmup.js [--years 60] [--from 10] [--out data/aurelith] [--report WARMUP-REPORT.md] [--no-write]
//                        [--staff-mult X] [--force] [--no-verify]
// --force: freeze and write even when stage A did not pass (startMeta.converged = false, the report says so; exit code
// stays 1). For checking the createWorld path end to end only; the spec's tool fails instead.
// --no-verify: skip stage B (diagnostics only).
//
// Stage A (P10 s.11.3): the seed tables (seedBuildings, seedMoney, states people) on the full map run credit-free from
// 1776 with the real STAGES and the P10 game rules (per-building wages and staff, reserves and dividends, wealth
// levels, subsistence family plots); the budgets run (owner rule 4 of 16 Dec 2026: fiscal.weekly at the finance stage,
// taxes and spending, state buildings the treasury's; owner decision (b): a deficit is borrowed with bonds by the real
// bond rules, bought by the owners' pool, tools/stagea.js); banks / firms / investment / population / politics / ai
// are no-ops (private cover = owners), harvest quality 1 and overseas prices at reference (cycleOn 0). Between
// weeks the tool (never the game) grows building capacity monthly by each type's return in its nation against the
// investors' hurdle h_A (step 2, owner rule 1: placed where the good sells and staff exist; no building shrinks but by
// the game's idle decay), opens new lines where a state imports the good (step 3, owner rule 2), moves
// people between wage professions (step 4) and, only as a sanity guard, rescales money when the year's price index
// leaves [0.5, 1.5] (step 5). From year `--from` it runs the s.11.2 pass test each year end (owner Q7: T1 investment
// direction and T3-T7; T2, returns against the hurdle, is reported, not tested); two passing years in a row freeze
// (step 6): lots in transit land, old loans are rebased (P8 s.6.5), the stage A bonds become each nation's start
// debt (startNations debt / debtRate / debtWeeks) and the start tables are written (ids, 6 significant figures). Not passed by --years: exit 1, nothing written, the worst cells reported.
//
// Stage B (step 7): the written tables are reloaded through createWorld and the real game runs one year (seed 1;
// finance, fiscal, pop, investment and AI on; harvest off; every ledger check every week) as
// scenarios/p8_start_year.json, with the tables' map; B1-B6 are measured through the scenario tool's hooks. Failing
// B writes startMeta.verified = false, lists the failures in the report and exits 1. The tool tunes nothing to pass B.
//
// Ledger: the Phase 2 checks every week in stage A (a break stops stage A: nothing is frozen, even with --force; the
// report is written from the last whole year with the break and each nation's treasury, debt and owners' pool at it; exit 1). Capacity moves are not money or goods;
// the rescale is booked as `injected` (start + injected = end).
//
// The staff multiplier (P8 s.6.6, issue D4): STAFF_MULT = Σ_s Σ_p 0.96 x L_sp ÷ Σ seed staff units (Farmhands,
// Hands, Operatives, Mechanics, Bookkeepers; 0.1 steps), used in stage A and written into startMeta.

import { writeFile, readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { loadTables } from '../data/load.js';
import { createSim, runWeek, STAGES } from '../core/tick.js';
import { createWorld, dateOf, makeBuilding, listServices } from '../core/state.js';
import { createLedger } from '../core/ledger.js';
import { PHASE2_CHECKS } from '../core/trade/checks.js';
import { recipeOf } from '../core/production.js';
import { labourParams, P10 } from '../core/labour/params.js';
import { profOf, needs, match } from '../core/labour/market.js';
import { wageWeek } from '../core/households.js';
import { isRegionEnd, regionOf } from '../core/trade/traders.js';
import { parseVolume } from '../core/trade/overseas.js';
import { projectCost, hurdle, INVEST } from '../core/finance/investment.js';
import { loanRate, bankRateOf, BANK, BANKING } from '../core/finance/banks.js';
import { HOLDER } from '../core/money.js';
import { START_TABLES } from '../tables/schemas/index.js';
import { plotGood } from '../core/households.js';
import * as bonds from '../core/finance/bonds.js';
import { stageAFiscal, stageAStages } from './stagea.js';
import { LedgerError } from '../core/ledger.js';

const GAME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Tool constants (P8 s.6, P10 s.11). PROV where the spec says so. */
export const WARM = Object.freeze({
  SEED: 'warmup-1836', START_YEAR: 1776, YEARS: 60, FROM: 10, PASS_YEARS: 2,
  ROOM_FULL: 0.96, ROOM_CAP: 0.02, PROFIT_WEEKS: 13, LOAN_WEEKS: 52,
  // P10 s.11.3 step 2 with the owner's rule 1 of 16 Dec 2026 (reference): monthly, per nation n and type t, ret_nt =
  // Σ_b 52 x mean13(π_b) ÷ Σ_b K_b x cost(t, s_b) over the type's buildings in n; g = clamp(GROW_K x (ret_nt - h_A), 0,
  // GROW_MAX); the growth g x Σ K_b is placed pro rata to capacity over the buildings whose good sells (month mean
  // run >= GROW_RUN) and that have labour room, each at most its room (<= ROOM_CAP) and its level limit. No building
  // shrinks by the step: a losing one loses capacity only by the game's idle decay (0.4% a month at run 0)
  GROW_K: 0.2, GROW_MAX: 0.02, GROW_RUN: 0.75,
  // step 3: a start-method type absent from a state (under NEW_DEAD levels there: a line that shrank to almost
  // nothing counts as absent; one above it is not topped up, so a losing line cannot be re-opened every month) opens
  // NEW_LEVEL levels when (owner rule 2) the state's own buyers ordered more of its main output this month than the
  // state made off the family plots (services: demand > supply), its return >= h_A + NEW_GAP (owner rule 1: the
  // type's ret_nt in the nation when the nation has it, else the investment new-line rule NEW_LINE x 52 x marginWeek
  // ÷ cost at the month's mean prices) and its main profession has room; at most one new line per state a month
  NEW_LEVEL: 0.25, NEW_GAP: 0.02, NEW_DEAD: 0.01,
  // step 5: money rescale only when the year's price index leaves [PI_LO, PI_HI], damped to 1 ± RESCALE_MAX
  PI_LO: 0.5, PI_HI: 1.5, RESCALE_MAX: 0.1,
  // s.11.1-11.2 pass test
  T_GAP: 0.02, T1_DOWN: 0.01, T1_UP: 0.005, UNCON_FULL: 0.98, UNCON_SHARE: 0.005, T2_MEAN: 0.02, T2_MAX: 0.04,
  CAP_MOVE: 0.02, PRICE_MOVE: 0.03, UNEMP_LO: 0.02, UNEMP_HI: 0.08, UNEMP_STATE: 0.12, PLOT_MAX: 0.25,
  WAGE_LATE: 13, WAGE_CHANGED: 0.10, WAGE_LN: 0.03, WL_MOVE: 2.475 /* 99-level scale; was 1.0 on 40 */, RES_LOW: 0.10,
  // stage B (s.11.3 step 7). B6's largest weekly wage step is the game's WAGE_STEP: the spec's 4% was its own step
  // size, which the owner's "use the reference rule" decision replaced by the reference 10% (core/labour/params.js)
  B_SEED: 1, B1_LOW: 0.02, B1_HIGH: 0.04, B1_SHARE: 0.01, B1_SITES: 0.01, B2_RISE: 0.03, B2_LO: 0.02, B2_HI: 0.10,
  B3_CONF: 45, B4_CLOSED: 0.01, B5_TREASURY: 0.10, B5_DEBT: 0.05, B6_STEP: P10.WAGE_STEP, B6_LN: 0.05, B6_WL: 4.95,  // 99-level scale; was 2 on 40
  LOAN_SHARE: 0.5, SERVICE_SHARE: 0.5, SIG: 6, WORST: 20,
  // people moves between wage professions (PROVISIONAL, see movePeople): a month moves MOVE_RATE of each gap, only
  // from professions with more than MOVE_JOBLESS of their workers jobless
  MOVE_RATE: 0.1, MOVE_JOBLESS: 0.04,
  // priming (see runWarmup): in years 1..PRIME_YEARS minor inputs (production.markMinor) do not limit output; over
  // the next PRIME_RAMP years their floor fill falls linearly from 1 to 0 (real rules from then on)
  PRIME_YEARS: 6, PRIME_RAMP: 2,
  // stage A's stand-in for the banks (households.setBudgets, world.warm.dissave): a non-owner group spends down
  // cash above HOARD_WEEKS of its weekly income at DISSAVE a week
  HOARD_WEEKS: 8, DISSAVE: 0.05,
  MOVE_COTTAGERS: true,
  MOVE_PROFS: ['farmhands', 'hands', 'operatives', 'mechanics', 'bookkeepers', 'merchants', 'professionals'],
  STAFF_PROFS: ['farmhands', 'hands', 'operatives', 'mechanics', 'bookkeepers'],
  // stages off in stage A and the budgets (owner rule 4 of 16 Dec 2026): tools/stagea.js
});
/** Seed building type -> its level limit (s.4.5 / C8): a states slots key or a deposit good; ports: harbour cap. */
// potfarm shares the arable slots with farm; sugarp and tobaccop share the subtropical (cotton) slots with cottonp
// (PROVISIONAL: buildings.md "subtropical arable"; the states table has no separate sugar / tobacco slot). Types that
// need a slot the states table does not have (stock: pasture, vineyard: warm-dry arable) open no new lines.
const LIMIT = { farm: ['slot', 'arable'], potfarm: ['slot', 'arable'], timbercamp: ['slot', 'forest'], fishery: ['slot', 'fish'],
  cottonp: ['slot', 'cotton'], sugarp: ['slot', 'cotton'], tobaccop: ['slot', 'cotton'],
  rubberp: ['slot', 'rubber'], coalmine: ['dep', 'coal'], ironmine: ['dep', 'iron'], goldmine: ['dep', 'gold'],
  silvermine: ['dep', 'silver'], sulfurpit: ['dep', 'sulphur'], derrick: ['dep', 'oil'], coppermine: ['dep', 'copper'],
  stock: ['none'], vineyard: ['none'] };
const HARBOUR_CAP = [0, 1, 3, 5];

const sig = (x) => (Number.isFinite(x) ? Number(x.toPrecision(WARM.SIG)) : x);
const mk = (name, rows) => Object.freeze({ table: name, schemaVersion: 1, rows, index: new Map(rows.map((r, i) => [r.id, i])) });
const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
const pct = (x, d = 1) => (Number.isFinite(x) ? `${(100 * x).toFixed(d)}%` : 'n/a');
const isPublicType = (tables, type) => tables.buildings.rows[tables.buildings.index.get(type)]?.public === true;

/**
 * limitOf(tables, bd, buildings?) -> the most levels building bd may have (Infinity when unlimited). With the world's
 * buildings given, a shared slot (arable, subtropical) is net of the other buildings of the state that use it.
 */
export function limitOf(tables, bd, buildings = null) {
  const row = tables.states.rows[bd.state];
  if (bd.type === 'port') return HARBOUR_CAP[row.harbour ?? 0] ?? 0;
  if (bd.type === 'shipyard') return (row.harbour ?? 0) > 0 ? Infinity : 0;
  if (bd.type === 'brickworks') return (row.pop ?? 0) / 100;          // buildings.md: 1 per 100k people (pop in thousands)
  const l = LIMIT[bd.type];
  if (!l) return Infinity;
  if (l[0] === 'none') return 0;
  let lim = l[0] === 'slot' ? row.slots?.[l[1]] ?? 0 : (row.deposits ?? []).find((d) => d.good === l[1])?.known ?? 0;
  if (buildings && l[0] === 'slot') {
    for (const o of buildings) if (o !== bd && o.state === bd.state && !o.plot && LIMIT[o.type]?.[1] === l[1] && LIMIT[o.type]?.[0] === 'slot') lim -= o.capacity;
  }
  return Math.max(0, lim);
}

/**
 * stageTables(tables, staffMult) -> the stage A tables: seed buildings as startBuildings, states hhCash and nations
 * ownersCash from seedMoney, heads from states `people` (startHouseholds heads only), startMeta { staffMult }; no
 * frozen start tables (so rural flags and plot land come from the seed heads, P10 s.8.1).
 */
export function stageTables(tables, staffMult) {
  const sm = tables.seedMoney.rows;
  const hh = new Map(sm.filter((r) => r.state).map((r) => [r.state, r.hhCash]));
  const ow = new Map(sm.filter((r) => r.nation).map((r) => [r.nation, r.ownersCash]));
  const states = tables.states.rows.map((r) => ({ ...r, hhCash: hh.get(r.id) ?? 0 }));
  const nations = tables.nations.rows.map((r) => ({ ...r, ownersCash: ow.get(r.id) ?? 0 }));
  const heads = [];
  for (const r of tables.states.rows) for (const [p, h] of Object.entries(r.people ?? {})) heads.push({ id: `${r.id}:${p}`, heads: h });
  const t = { ...tables };
  for (const n of START_TABLES) delete t[n];
  Object.assign(t, {
    states: mk('states', states), nations: mk('nations', nations), startBuildings: tables.seedBuildings,
    startHouseholds: mk('startHouseholds', heads), startMeta: mk('startMeta', [{ id: 'aurelith', staffMult }]),
  });
  return t;
}

/** staffMultOf(tables) -> { mult, L, units }: Σ 0.96 L ÷ seed staff units over WARM.STAFF_PROFS, 0.1 steps (s.6.6). */
export function staffMultOf(tables) {
  const t = stageTables(tables, 1), world = createWorld(t, { startYear: WARM.START_YEAR });
  const LP = labourParams(t), nP = LP.nP, nS = world.dims.nStates;
  const ps = WARM.STAFF_PROFS.map((id) => LP.ids.indexOf(id)).filter((p) => p >= 0);
  let L = 0, units = 0;
  for (let s = 0; s < nS; s++) for (const p of ps) L += WARM.ROOM_FULL * world.labour.supply[s * nP + p];
  for (const bd of world.buildings) {
    if (bd.plot) continue;
    for (const x of recipeOf(t, bd).staff) if (ps.includes(profOf(LP, x.prof))) units += x.perCap * bd.capacity;
  }
  return { mult: Math.max(1, Math.round(10 * L / units) / 10), L, units };
}

/**
 * hurdleA(tables) -> { h, rate, conf }: the stage A hurdle (P10 s.11.1). rate = the cheapest start loan rate of a
 * finance-on world of the stage tables (banks.loanRate at each nation's start bank rate and confidence), h =
 * investment.hurdle(rate) ÷ (CONF_BASE + CONF_K x conf ÷ 100): the investors' return is ret x that factor
 * (investment.expectedProfit), so ret = h is exactly their indifference point.
 */
export function hurdleA(tables) {
  const sim = createSim({ tables, seed: WARM.SEED, startYear: WARM.START_YEAR, finance: true, fiscal: false, pop: false });
  const w = sim.world, nN = w.dims.nNations;
  let rate = Infinity, conf = BANK.CONF_START;
  for (let n = 0; n < nN; n++) {
    if ((w.nations.banking?.[n] ?? BANKING.CHARTERED) === BANKING.NONE) continue;
    const c = w.banks?.conf?.[n] ?? BANK.CONF_START, r = loanRate(bankRateOf(w, n), c);
    if (r < rate) { rate = r; conf = c; }
  }
  if (!Number.isFinite(rate)) rate = loanRate(BANK.CONTINENT_RATE, BANK.CONF_START);
  return { h: hurdle(rate) / (INVEST.CONF_BASE + INVEST.CONF_K * conf / 100), rate, conf };
}

/** cashTotals(world) -> per nation own-currency cash of all its holders (households, owners, treasury, traders, buildings). */
function cashTotals(world) {
  const nN = world.dims.nNations, nat = world.states.nation, H = world.households, nP = H.cash.length / world.dims.nStates;
  const D = new Float64Array(nN);
  for (let g = 0; g < H.cash.length; g++) D[nat[Math.floor(g / nP)]] += H.cash[g];
  for (let n = 0; n < nN; n++) D[n] += world.nations.ownersCash[n] + world.nations.treasury[n] + world.trade.cash[n];
  for (const bd of world.buildings) D[nat[bd.state]] += bd.cash;
  return D;
}

/**
 * rescale(world, k) -> injected money per nation (P10 s.11.3 step 5, a sanity guard only): every Aurelith holder's
 * cash and every building wage bw x k. The money-valued memories that are compared with them move with them so no
 * rule reads the rescale as a change: the derived state wages, the servants' month and noted wages, the start
 * Farmhand wage (the bw floor), households' income EMA / last income / this week's income, spending reference, and
 * each building's revenue and cost EMAs (margin unchanged, reserve share unchanged). The stage A bonds (owner decision
 * (b)) are money claims: their face and the debt, and the bond book's revenue / output / service memories and the
 * budget's month spending (repayment buffer) and tax / interest rings move with the money too.
 */
function rescale(world, k) {
  const before = cashTotals(world), H = world.households, L = world.labour;
  for (let g = 0; g < H.cash.length; g++) H.cash[g] *= k;
  for (const a of [world.nations.ownersCash, world.nations.treasury, world.trade.cash, world.trade.startCash]) for (let i = 0; i < a.length; i++) a[i] *= k;
  for (const bd of world.buildings) {
    bd.cash *= k;
    if (bd.plot) continue;
    if (bd.wage > 0) bd.wage *= k;
    if (bd.revE != null) bd.revE *= k;
    if (bd.costE != null) bd.costE *= k;
  }
  for (const a of [L.wage, L.wageMonth, L.noted, L.w0Fa, H.spendRef, H.incomeLast, H.incomeAcc, H.incE]) if (a) for (let i = 0; i < a.length; i++) a[i] *= k;
  const nat = world.nations, F = world.fiscal;
  for (const b of world.credit?.bonds ?? []) b.face *= k;
  for (const a of [nat.debt, nat.revRing, nat.outRing, nat.revSum, nat.outSum, nat.revenueYear, nat.outputYear, nat.serviceYear,
    F?.spendMonth, F?.taxRing, F?.taxYear, F?.taxPrev, F?.intRing, F?.interestYear, F?.interestPrev]) if (a) for (let i = 0; i < a.length; i++) a[i] *= k;
  const after = cashTotals(world);
  return after.map((x, n) => x - before[n]);
}

/**
 * roomOf(world, LP) -> F64 G: labour room per (state, profession) for the capacity step (P8 s.6.2, kept by P10
 * s.11.3 "labour room, as today"): clamp((0.96 x L - E) / L, -0.02, +0.02). PROVISIONAL: the jobless of the
 * profession's substitutes (P4-labour s.4.2 donor table) count as room too. Workers on family plots count as room
 * (they still look for wage work, P10 s.8.4).
 */
export function roomOf(world, LP) {
  const nP = LP.nP, nS = world.dims.nStates, L = world.labour, H = world.households, room = new Float64Array(nS * nP);
  for (let s = 0; s < nS; s++) {
    const o = s * nP;
    for (let p = 0; p < nP; p++) {
      const l = L.supply[o + p];
      let free = WARM.ROOM_FULL * l - H.employed[o + p];
      for (const q of LP.donors[p]) free += Math.max(0, WARM.ROOM_FULL * L.supply[o + q] - H.employed[o + q]);
      const base = l > 0 ? l : free > 0 ? free : 0;
      room[o + p] = base > 0 ? Math.min(WARM.ROOM_CAP, Math.max(-WARM.ROOM_CAP, free / base)) : -WARM.ROOM_CAP;
    }
  }
  return room;
}

/** roomOfBuilding(tables, LP, room, bd) -> perCap-weighted mean room over the building's production staff lines. */
function roomOfBuilding(tables, LP, room, bd) {
  let st = 0, rm = 0;
  for (const x of recipeOf(tables, bd).staff) { st += x.perCap; rm += x.perCap * room[bd.state * LP.nP + profOf(LP, x.prof)]; }
  return st > 0 ? rm / st : 0;
}

const lineCache = new WeakMap();
/** lineTypes(tables) -> [{ type, method, recipe }] for building types that may open a new line (start method, else the seed's method). */
function lineTypes(tables) {
  let out = lineCache.get(tables);
  if (out) return out;
  out = [];
  const seedMethod = new Map();
  for (const r of tables.startBuildings?.rows ?? []) if (r.method && !seedMethod.has(r.type)) seedMethod.set(r.type, r.method);
  for (const b of tables.buildings.rows) {
    if (b.public === true || b.id === 'railway') continue;
    const ms = (tables.methods?.rows ?? []).filter((m) => m.building === b.id);
    const start = ms.filter((m) => m.start).sort((a, c) => a.order - c.order)[0];
    const seeded = (tables.startBuildings?.rows ?? []).some((r) => r.type === b.id);
    // the seed's own method (makeBuilding's rule: start method, else the lowest order), e.g. textile water frames
    const method = start?.id ?? seedMethod.get(b.id) ?? (seeded ? [...ms].sort((a, c) => a.order - c.order)[0]?.id : null);
    if (!method) continue;
    const recipe = recipeOf(tables, { type: b.id, method });
    if (!recipe.outputs.length) continue;
    out.push({ type: b.id, method, recipe });
  }
  lineCache.set(tables, out);
  return out;
}

/**
 * costFn(world, tables, price, fill) -> (type, s) => cost of one level (P10 s.11.1: investment.projectCost at the
 * given mean prices and fills; crews at today's Hands wage). Cached per call.
 */
function costFn(world, tables, price, fill) {
  const ctx = { world: { ...world, invest: { avgPrice: price, fillLast: fill } }, tables };
  const cache = new Map();
  return (type, s) => {
    const k = `${type}|${s}`;
    let c = cache.get(k);
    if (c === undefined) { c = projectCost(ctx, type, s, 1); cache.set(k, c); }
    return c;
  };
}

/**
 * marginWeekAt(world, tables, s, recipe, price) -> profit per level per week at full run (investment.marginWeek's
 * rule) at the given goods prices (`price(item)`) and the state's wages.
 */
function marginWeekAt(world, tables, s, r, price) {
  const nG = world.dims.nGoods, row = tables.states.rows[s], fert = row.farmYield ?? row.fertility ?? 1;
  let m = 0;
  for (const o of r.outputs) {
    let q = o.perCap;
    if (o.item.kind === 'good') q *= world.mods?.output?.[s * nG + o.item.idx] ?? 1;
    if (r.yieldApplies) q *= fert;
    m += q * price(o.item);
  }
  for (const x of r.inputs) m -= x.perCap * price(x.item);
  for (const x of r.upkeepGoods) m -= x.perCap * price(x.item);
  for (const x of r.staff) m -= x.perCap * wageWeek(world, tables, s, x.prof);
  for (const x of r.upkeepStaff) m -= x.perCap * wageWeek(world, tables, s, x.prof);
  return m;
}

/**
 * newLines(world, tables, LP, room, Mo, hA, lines): P10 s.11.3 step 3, after the monthly capacity step. For each
 * state, every type with a start method (else the method its seed buildings use) whose level limit leaves room, not
 * yet in the state (or below NEW_LEVEL there), with new-line return NEW_LINE x 52 x marginWeek ÷ cost (investment
 * rule at the month's mean prices) >= h_A + NEW_GAP and labour room for its main staff profession > 0: the best return
 * opens NEW_LEVEL levels (makeBuilding; no money moves; capacity is not money or goods). At most one a state a month.
 */
function newLines(world, tables, LP, room, Mo, hA, lines, retNT = new Map()) {
  if (!(Mo.weeks > 0)) return;
  const nS = world.dims.nStates, nG = world.dims.nGoods, nK = listServices(tables).length, nP = LP.nP;
  const types = lineTypes(tables), cost = costFn(world, tables, Mo.meanP, Mo.meanF);
  const capOf = new Map();
  for (const bd of world.buildings) if (!bd.plot) { const k = `${bd.state}|${bd.type}`; capOf.set(k, (capOf.get(k) ?? 0) + bd.capacity); }
  for (let s = 0; s < nS; s++) {
    const price = (it) => (it.kind === 'good' ? Mo.meanP[s * nG + it.idx] : Mo.k[s * nK + it.idx] / Mo.weeks);
    // owner rule 2: the state's own buyers ordered more of the item this month than the state made (off the plots)
    const imports = (it) => (it.kind === 'good' ? Mo.buy[s * nG + it.idx] > Mo.make[s * nG + it.idx] : Mo.kd[s * nK + it.idx] > Mo.ks[s * nK + it.idx]);
    const n = world.states.nation[s];
    let best = null;
    for (const t of types) {
      const have = capOf.get(`${s}|${t.type}`) ?? 0;
      if (have >= WARM.NEW_DEAD) continue;
      if (!imports(t.recipe.outputs[0].item)) continue;
      const lim = limitOf(tables, { type: t.type, state: s, plot: false }, world.buildings);
      if (!(lim > 1e-6)) continue;
      const c = cost(t.type, s);
      if (!(c > 0)) continue;
      const rn = retNT.get(`${n}|${t.type}`);                   // owner rule 1: the type's return in the nation
      const ret = rn !== undefined ? rn : INVEST.NEW_LINE * 52 * marginWeekAt(world, tables, s, t.recipe, price) / c;
      if (!(ret >= hA + WARM.NEW_GAP)) continue;
      let main = t.recipe.staff[0], mx = -1;
      for (const x of t.recipe.staff) if (x.perCap > mx) { mx = x.perCap; main = x; }
      if (!main || !(room[s * nP + profOf(LP, main.prof)] > 0)) continue;
      if (!best || ret > best.ret) best = { t, ret, size: Math.min(WARM.NEW_LEVEL - have, lim) };
    }
    if (!best || !(best.size > 1e-6)) continue;
    const id = `${tables.states.rows[s].id}:${best.t.type}`;
    const old = world.buildings.find((bd) => bd.state === s && bd.type === best.t.type && !bd.plot);
    if (old) { old.capacity += best.size; old.built = Math.max(old.built, old.capacity); }
    else {
      const bd = makeBuilding(tables, { id: world.buildings.some((x) => x.id === id) ? `${id}:w${world.week}` : id, type: best.t.type, state: s, capacity: best.size, method: best.t.method });
      bd.ownerGroup = -1; bd.staffFill = 1; bd.upkeepFill = 1; bd.acct.upkeepWages = 0; bd.acct.eaten = 0;
      world.buildings.push(bd);       // labour.needs gives it the P10 fields next week (bw = state mean, staff 0, hires)
    }
    lines.push({ week: world.week, state: tables.states.rows[s].id, type: best.t.type, size: best.size, ret: best.ret });
  }
}

/**
 * capacityStep(world, tables, LP, bs, room, cost, hA, moves, dec) -> Map('n|type' -> ret_nt): P10 s.11.3 step 2 with
 * the owner's rule 1 of 16 Dec 2026 (see WARM.GROW_K). Monthly. ret_nt over the nation's moving buildings of the type
 * with a 13-week ring; g = clamp(GROW_K x (ret_nt - h_A), 0, GROW_MAX); growth G = g x Σ K placed pro rata over the
 * buildings whose good sells (month mean run >= GROW_RUN), with labour room and under the level limit, each at most
 * its room. dec(type) -> the year's split record (up; held back by run / room / limit; down stays 0: no shrinking).
 */
export function capacityStep(world, tables, LP, bs, room, cost, hA, moves, dec) {
  const by = new Map();
  world.buildings.forEach((bd, b) => {
    if (!moves(bd) || !(bd.capacity > 0) || !(bs.n13[b] > 0)) return;
    const c = cost(bd.type, bd.state);
    if (!(c > 0)) return;
    const k = `${world.states.nation[bd.state]}|${bd.type}`;
    const e = by.get(k) ?? { num: 0, den: 0, cap: 0, list: [] };
    by.set(k, e);
    let sp = 0;
    for (let j = 0; j < WARM.PROFIT_WEEKS; j++) sp += bs.ring13[b][j];
    e.num += 52 * sp / bs.n13[b]; e.den += bd.capacity * c; e.cap += bd.capacity; e.list.push(b);
  });
  const ret = new Map();
  for (const [k, e] of by) {
    const r = e.num / e.den;
    ret.set(k, r);
    const g = clamp(WARM.GROW_K * (r - hA), 0, WARM.GROW_MAX);
    const D = dec(world.buildings[e.list[0]].type);
    const elig = [];
    let capE = 0;
    for (const b of e.list) {
      const bd = world.buildings[b];
      if (!(g > 0)) break;
      if (bs.runM[b] / Math.max(1, bs.wkM[b]) < WARM.GROW_RUN) { D.run += bd.capacity * g; continue; }
      const rm = roomOfBuilding(tables, LP, room, bd), lim = limitOf(tables, bd, world.buildings);
      if (!(rm > 0)) { D.room += bd.capacity * g; continue; }
      if (!(bd.capacity < lim)) { D.limit += bd.capacity * g; continue; }
      elig.push({ b, rm }); capE += bd.capacity;
    }
    const share = capE > 0 ? g * e.cap / capE : 0;
    for (const { b, rm } of elig) {
      const bd = world.buildings[b], c0 = bd.capacity;
      let gb = share;
      if (rm < gb) { D.room += c0 * (gb - rm); gb = rm; }
      const lim = limitOf(tables, bd, world.buildings);
      if (c0 * (1 + gb) > lim) D.limit += c0 * (1 + gb) - lim;
      bd.capacity = Math.min(lim, c0 * (1 + gb));
      D.up += bd.capacity - c0;
    }
    for (const b of e.list) world.buildings[b].built = world.buildings[b].capacity;
  }
  return ret;
}

/**
 * movePeople(world, LP, moved): monthly, after the capacity step (P10 s.11.3 step 4: kept; the old move of jobless
 * wage workers to the Cottagers is removed: family plots are a game rule now). PROVISIONAL (P8 economy closure): map.md
 * says the people of s.8 are the warm-up's seed like the buildings. Per state, over the wage professions of
 * MOVE_PROFS: surplus_q = jobless (plot workers included: they look for wage work) above MOVE_JOBLESS of q's workers;
 * need_p = openings nobody filled + the jobless p lacks to reach (1 - ROOM_FULL) of its workers. MOVE_RATE x min(need,
 * surplus) su a month move from the largest surplus first; heads = su ÷ PART. Cottagers move only with
 * MOVE_COTTAGERS, and then only to jobs paying more than their plot. Households' cash stays with its group; heads move.
 */
export function movePeople(world, LP, moved) {
  const nP = LP.nP, nS = world.dims.nStates, L = world.labour, H = world.households, co = LP.co;
  const ps = WARM.MOVE_PROFS.map((id) => LP.ids.indexOf(id)).filter((p) => p >= 0 && LP.PART[p] > 0);
  const slack = 1 - WARM.ROOM_FULL;
  for (let s = 0; s < nS; s++) {
    const o = s * nP, sur = new Float64Array(nP);
    for (const q of ps) sur[q] = Math.max(0, L.supply[o + q] - H.employed[o + q] - WARM.MOVE_JOBLESS * L.supply[o + q]);
    if (WARM.MOVE_COTTAGERS && co >= 0 && LP.PART[co] > 0) sur[co] = Math.max(0, H.heads[o + co] * LP.PART[co]);   // Cottagers are not a wage profession (supply 0): heads x PART
    for (const p of ps) {
      const jobless = L.supply[o + p] - H.employed[o + p];
      let U = Math.max(0, L.openUp[o + p] + L.openProd[o + p] - L.hired[o + p]) + Math.max(0, slack * L.supply[o + p] - jobless);
      if (!(U > 1e-9) || sur[p] > 0) continue;
      const donors = [...ps, ...(co >= 0 ? [co] : [])]
        .filter((q) => q !== p && sur[q] > 1e-9 && (q !== co || L.wage[o + co] < L.wage[o + p]))
        .sort((a, b) => sur[b] - sur[a]);
      for (const q of donors) {
        if (!(U > 1e-9)) break;
        const su = WARM.MOVE_RATE * Math.min(U, sur[q]);
        const hq = su / LP.PART[q], hp = su / LP.PART[p];
        if (!(hq > 0) || hq > H.heads[o + q]) continue;
        // a plot worker who moves profession leaves the plot first (never more on a plot than workers)
        if (q !== co && H.onPlot) {
          const left = L.supply[o + q] - su;
          if (H.onPlot[o + q] > left) H.onPlot[o + q] = Math.max(0, left);
        }
        H.heads[o + q] -= hq; H.heads[o + p] += hp;
        sur[q] -= su; U -= su; moved.heads += hq;
      }
    }
  }
}

/**
 * overseasUse(world, tables, yearlyUse): the regions' SELLING side sized on Aurelith's use (PROVISIONAL, Phase 10
 * economy closure; see P8 notes): side -1 cells = share x yearly use, after week 0 and at each year end; the freeze
 * writes them into startOverseas. The buying side keeps the output rule.
 */
function overseasUse(world, tables, yearlyUse) {
  const o = world.continent.overseas;
  if (!o) return;
  const nG = world.dims.nGoods;
  (tables.overseas_regions?.rows ?? []).forEach((row, r) => {
    for (const t of row.trade ?? []) {
      const g = tables.goods.index.get(t.good);
      if (g === undefined || t.refPrice == null || t.side === 'buys') continue;
      const i = r * nG + g;
      if (o.side[i] >= 0) continue;
      o.normal[i] = parseVolume(t.volume) * Math.max(0, yearlyUse[g]);
    }
  });
}

/**
 * typeReturns(world, tables, bs, costOf, hA, capStartOf, priv) -> per type rows (P10 s.11.1):
 * { type, cap, cap0, dcap, ret, share, limit, uncon, wrong }. ret_t = Σ 52 x mean weekly profit ÷ Σ cap x cost_{t,s}
 * over the type's private buildings (railways excluded); a building's mean is over the weeks it existed this year.
 */
function typeReturns(world, tables, bs, costOf, hA, capStartOf, moves) {
  const by = new Map();
  let capAll = 0;
  world.buildings.forEach((bd, b) => {
    if (!moves(bd)) return;
    const t = by.get(bd.type) ?? { type: bd.type, cap: 0, cap0: 0, num: 0, den: 0, limit: 0, n: 0, byN: new Map() };
    by.set(bd.type, t);
    const c = costOf(bd.type, bd.state), wk = bs.wkY[b] ?? 0;
    t.cap += bd.capacity; t.cap0 += capStartOf(b); t.n++;
    capAll += bd.capacity;
    if (wk > 0 && c > 0) {
      t.num += 52 * bs.profY[b] / wk; t.den += bd.capacity * c;
      const n = world.states.nation[bd.state], e = t.byN.get(n) ?? { num: 0, den: 0, cap: 0, cap0: 0 };   // per nation (owner rule 1)
      e.num += 52 * bs.profY[b] / wk; e.den += bd.capacity * c; e.cap += bd.capacity; e.cap0 += capStartOf(b); t.byN.set(n, e);
    }
    t.limit += limitOf(tables, bd, world.buildings);
  });
  const out = [];
  for (const t of by.values()) {
    t.ret = t.den > 0 ? t.num / t.den : NaN;
    t.dcap = (t.cap - t.cap0) / Math.max(t.cap0, t.cap, 1e-12);
    t.share = capAll > 0 ? t.cap / capAll : 0;
    t.uncon = t.cap < WARM.UNCON_FULL * t.limit && t.share >= WARM.UNCON_SHARE;
    t.wrong = t.uncon && Number.isFinite(t.ret)
      && ((t.ret >= hA + WARM.T_GAP && t.dcap < -WARM.T1_DOWN) || (t.ret <= hA - WARM.T_GAP && t.dcap > WARM.T1_UP));
    out.push(t);
  }
  out.sort((a, b) => b.cap - a.cap || (a.type < b.type ? -1 : 1));
  return out;
}

/** The yearly pass test (P10 s.11.2; owner Q7: T1, T3-T7 tested, T2 reported). Returns { pass, ...parts, worst }. */
function testYear(Y, prev, tables, hA) {
  const worst = [], nG = tables.goods.rows.length;
  // T1 no wrong-way growth
  const wrong = Y.types.filter((t) => t.wrong);
  for (const t of wrong) worst.push({ what: `T1 ${t.type} ret ${t.ret.toFixed(4)} capacity ${pct(t.dcap, 2)}`, value: t.ret - hA, limit: t.ret >= hA ? WARM.T_GAP : -WARM.T_GAP });
  // T2 returns converge (reported)
  let wsum = 0, gap = 0, maxUp = -Infinity;
  for (const t of Y.types) {
    if (!t.uncon || !Number.isFinite(t.ret) || t.ret < hA - WARM.T_GAP) continue;
    wsum += t.cap; gap += t.cap * Math.abs(t.ret - hA); maxUp = Math.max(maxUp, t.ret - hA);
  }
  const t2 = { mean: wsum > 0 ? gap / wsum : NaN, max: maxUp };
  t2.ok = wsum > 0 && t2.mean <= WARM.T2_MEAN && t2.max <= WARM.T2_MAX;
  // T3 stationary: capacity and prices (the price level is reported, not tested)
  const capOk = Y.capMove <= WARM.CAP_MOVE * Y.capTotal;
  if (!capOk) worst.push({ what: 'T3 capacity moved', value: Y.capMove / Y.capTotal, limit: WARM.CAP_MOVE });
  let priceBad = 0, transitBad = 0, nTraded = 0, nTransit = 0;   // transit: no local orders and no local output all year
  for (let i = 0; i < Y.meanPrice.length; i++) {
    if (!Y.traded[i] || !prev) continue;
    nTraded++;
    const transit = !(Y.local?.[i] > 0);
    if (transit) nTransit++;
    const d = Math.abs(Y.meanPrice[i] - prev.meanPrice[i]), lim = WARM.PRICE_MOVE * Y.base[i];
    if (d > lim) { priceBad++; if (transit) transitBad++; worst.push({ what: `T3 price ${tables.states.rows[Math.floor(i / nG)].id}:${tables.goods.rows[i % nG].id}`, value: d / Y.base[i], limit: WARM.PRICE_MOVE }); }
  }
  // T4 jobs
  const uOk = Y.unempAll >= WARM.UNEMP_LO && Y.unempAll <= WARM.UNEMP_HI;
  if (!uOk) worst.push({ what: 'T4 continent unemployment', value: Y.unempAll, limit: Y.unempAll < WARM.UNEMP_LO ? WARM.UNEMP_LO : WARM.UNEMP_HI });
  let jobsBad = 0, plotsBad = 0;
  Y.unemp.forEach((u, s) => {
    if (Number.isFinite(u) && u > WARM.UNEMP_STATE) { jobsBad++; worst.push({ what: `T4 jobs ${tables.states.rows[s].id}`, value: u, limit: WARM.UNEMP_STATE }); }
    const ps = Y.plotShare[s];
    if (Y.rural[s] && Number.isFinite(ps) && ps > WARM.PLOT_MAX) { plotsBad++; worst.push({ what: `T4 plots ${tables.states.rows[s].id}`, value: ps, limit: WARM.PLOT_MAX }); }
  });
  // T5 wages settled
  const wageOk = Y.wageLate <= WARM.WAGE_CHANGED && Y.wageLn <= WARM.WAGE_LN;
  if (!wageOk) worst.push({ what: 'T5 wages (changed in last 13 weeks / mean |ln bw|)', value: Math.max(Y.wageLate - WARM.WAGE_CHANGED, Y.wageLn - WARM.WAGE_LN), limit: 0 });
  // T6 levels settled
  const wlOk = Y.wlMove <= WARM.WL_MOVE;
  if (!wlOk) worst.push({ what: 'T6 wealth levels moved', value: Y.wlMove, limit: WARM.WL_MOVE });
  // T7 reserves
  const resOk = Y.resLow <= WARM.RES_LOW;
  if (!resOk) worst.push({ what: 'T7 capacity with reserve under half', value: Y.resLow, limit: WARM.RES_LOW });
  worst.sort((a, b) => Math.abs(b.value - b.limit) - Math.abs(a.value - a.limit));
  const t1 = wrong.length === 0, t3 = capOk && priceBad === 0, t4 = uOk && jobsBad === 0 && plotsBad === 0;
  return { pass: !!prev && t1 && t3 && t4 && wageOk && wlOk && resOk, t1, wrong: wrong.map((t) => t.type), t2, t3, capOk, priceBad, transitBad, nTraded, nTransit,
    t4, uOk, jobsBad, plotsBad, t5: wageOk, t6: wlOk, t7: resOk, worst: worst.slice(0, WARM.WORST) };
}

/**
 * runWarmup({ years, from, log }) -> { converged, sim, tables (stage A), years, history, staff, injected, profit52,
 * hA, types, ... }. Deterministic: same tables -> same run.
 */
export async function runWarmup({ years = WARM.YEARS, from = WARM.FROM, log = () => {}, sources, staffMult = null } = {}) {
  const { tables: loaded, hash } = await loadTables(sources ?? [pathToFileURL(path.join(GAME, 'data/tables/')), pathToFileURL(path.join(GAME, 'data/aurelith/'))]);
  const staff = staffMultOf(loaded);
  if (staffMult != null) staff.mult = staffMult;          // --staff-mult (diagnostic override)
  const tables = stageTables(loaded, staff.mult);
  const HA = hurdleA(tables), hA = HA.h;
  log(`stage A hurdle h_A = hurdle(${HA.rate.toFixed(4)}) ÷ ${(INVEST.CONF_BASE + INVEST.CONF_K * HA.conf / 100).toFixed(2)} = ${hA.toFixed(4)}`);
  const sim = createSim({ tables, tablesHash: hash, seed: WARM.SEED, startYear: WARM.START_YEAR, finance: false, pop: false });
  const world = sim.world;
  if (world.harvest) world.harvest.on = 0;                     // harvest quality 1
  stageAFiscal(world, tables);
  const stages = stageAStages();
  const ledger = createLedger(PHASE2_CHECKS);
  const LP = labourParams(tables), nP = LP.nP, nG = world.dims.nGoods, nS = world.dims.nStates;
  const ps = WARM.STAFF_PROFS.map((id) => LP.ids.indexOf(id)).filter((p) => p >= 0);
  const isPublic = (bd) => isPublicType(tables, bd.type) || bd.ownerType === HOLDER.TREASURY;
  const priv = (bd) => !bd.plot && !isPublic(bd);
  const moves = (bd) => priv(bd) && bd.type !== 'railway';
  const nCell = world.markets.price.length;
  // per building (dense index; stage A only appends buildings): 13-week profit ring, weeks in it, 52-week profit ring
  // (loan rebase), this year's profit sum and weeks, capacity / bw at the year start, last bw and the week it changed
  const bs = { ring13: [], n13: [], ring52: [], profY: [], wkY: [], cap0: [], bw0: [], bwLast: [], bwWeek: [], runM: [], wkM: [] };
  const ensure = () => {
    while (bs.ring13.length < world.buildings.length) {
      const bd = world.buildings[bs.ring13.length];
      bs.ring13.push(new Float64Array(WARM.PROFIT_WEEKS)); bs.n13.push(0); bs.ring52.push(new Float64Array(WARM.LOAN_WEEKS));
      bs.profY.push(0); bs.wkY.push(0); bs.cap0.push(0); bs.bw0.push(bd.wage ?? 0); bs.bwLast.push(bd.wage ?? 0);
      bs.bwWeek.push(-1e9); bs.runM.push(0); bs.wkM.push(0);
    }
  };
  ensure();
  world.buildings.forEach((bd, b) => { bs.cap0[b] = bd.capacity; });
  const injected = new Float64Array(world.dims.nNations);
  const history = [], lines = [], moved = { heads: 0 };
  let prev = null, passRun = 0, converged = false, lastYear = null, stopped = null;
  // owner rule 4 (budgets in stage A): per nation treasury, owners' pool and the fiscal totals (taxes revTotal, spending
  // lines spendTotal, both cumulative), marked at stage A start and each year start for the report
  const nN = world.dims.nNations;
  const budgetMark = () => {
    const F = world.fiscal, kT = F.revTotal.length / nN, kL = F.spendTotal.length / nN;
    const sumOf = (a, k) => Array.from({ length: nN }, (_, n) => { let x = 0; for (let j = 0; j < k; j++) x += a[n * k + j]; return x; });
    return { treasury: Float64Array.from(world.nations.treasury), owners: Float64Array.from(world.nations.ownersCash), tax: sumOf(F.revTotal, kT), spend: sumOf(F.spendTotal, kL),
      debt: Float64Array.from(world.nations.debt ?? new Float64Array(nN)) };
  };
  const budget0 = budgetMark();
  const newYear = () => ({
    budget: budgetMark(),
    // weekly low / high of price ÷ base per cell (reported: the within-year price swing behind T3), local orders per cell
    pLo: new Float64Array(nCell).fill(Infinity), pHi: new Float64Array(nCell).fill(-Infinity), local: new Float64Array(nCell),
    pv: 0, bv: 0, sumPrice: new Float64Array(nCell), sumFill: new Float64Array(nCell), traded: new Uint8Array(nCell),
    joblessW: 0, labourW: 0, jobS: new Float64Array(nS), labS: new Float64Array(nS), plotS: new Float64Array(nS),
    weeks: 0, rev: 0, wag: 0, lines: lines.length, use: new Float64Array(nG),
    wl0: Uint8Array.from(world.households.wl),
    dec: new Map(),        // per type: capacity moved by the step (up / down), new lines, and growth held back (run / room / limit)
  });
  let Y = newYear();
  const nKc = world.services.price.length, gPlot = plotGood(tables);
  const newMonth = () => ({ p: new Float64Array(nCell), f: new Float64Array(nCell), k: new Float64Array(nKc), weeks: 0,
    buy: new Float64Array(nCell), make: new Float64Array(nCell), kd: new Float64Array(nKc), ks: new Float64Array(nKc) });
  let Mo = newMonth();
  const totalWeeks = years * 52;
  for (let w = 0; w < totalWeeks; w++) {
    // PROVISIONAL priming (P8 economy closure): in the first PRIME_YEARS a minor input does not limit output; the
    // floor then falls to 0 over PRIME_RAMP years, before the tests start.
    const floor = Math.min(1, Math.max(0, 1 - (w / 52 - WARM.PRIME_YEARS) / WARM.PRIME_RAMP));
    world.warm = { minorFloor: floor, dissave: { weeks: WARM.HOARD_WEEKS, rate: WARM.DISSAVE } };
    let r;
    try { r = runWeek(sim, { stages, ledger }); } catch (e) {
      // a ledger break stops stage A (nothing is frozen); the report is still written from the last whole year, with
      // the break and each nation's treasury, bond debt, owners' pool and yearly output at that week
      if (!(e instanceof LedgerError)) throw e;
      const na = world.nations;
      stopped = { week: world.week, year: Math.floor(w / 52) + 1, message: e.message,
        nations: Array.from({ length: world.dims.nNations }, (_, n) => ({ treasury: na.treasury[n], debt: na.debt?.[n] ?? 0, owners: na.ownersCash[n], output: na.outputYear?.[n] ?? 0 })) };
      log(`stage A stopped: ${e.message}`);
      break;
    }
    if (world.week === 1 && world.continent.overseas) {
      world.continent.overseas.cycleOn = 0;   // prices at reference
      const use = new Float64Array(nG);
      for (let i = 0; i < world.markets.demand.length; i++) use[i % nG] += 52 * world.markets.demand[i];
      overseasUse(world, tables, use);
    }
    ensure();
    const slot13 = w % WARM.PROFIT_WEEKS, slot52 = w % WARM.LOAN_WEEKS;
    world.buildings.forEach((bd, b) => {
      if (bd.plot) return;
      Y.rev += bd.acct.revenue; Y.wag += bd.acct.wages + (bd.acct.upkeepWages ?? 0);
      bs.ring13[b][slot13] = bd.acct.profit; bs.n13[b] = Math.min(WARM.PROFIT_WEEKS, bs.n13[b] + 1);
      bs.ring52[b][slot52] = bd.acct.profit;
      bs.profY[b] += bd.acct.profit; bs.wkY[b] += 1;
      bs.runM[b] += bd.run; bs.wkM[b] += 1;
      if (bd.wage !== bs.bwLast[b]) { bs.bwWeek[b] = w; bs.bwLast[b] = bd.wage; }
    });
    // yearly and monthly sums
    const m = world.markets, made = world.flows.made, H = world.households;
    for (let i = 0; i < made.length; i++) {
      Y.pv += m.price[i] * made[i]; Y.bv += m.base[i] * made[i];
      Y.sumPrice[i] += m.price[i]; Y.sumFill[i] += m.fill[i] ?? 1;
      { const r = m.price[i] / m.base[i]; if (r < Y.pLo[i]) Y.pLo[i] = r; if (r > Y.pHi[i]) Y.pHi[i] = r; }
      Y.local[i] += (m.buyLocal ? m.buyLocal[i] : m.demand[i]) + made[i];
      Y.use[i % nG] += m.demand[i];
      if (made[i] > 0 || m.demand[i] > 0) Y.traded[i] = 1;
      Mo.p[i] += m.price[i]; Mo.f[i] += m.fill[i] ?? 1;
      Mo.buy[i] += m.buyLocal ? m.buyLocal[i] : m.demand[i]; Mo.make[i] += made[i];
    }
    for (const bd of world.buildings) if (bd.plot && bd.acct.made > 0 && gPlot >= 0) Mo.make[bd.state * nG + gPlot] -= bd.acct.made;   // plots: subsistence, off the market
    for (let i = 0; i < world.services.price.length; i++) { Mo.k[i] += world.services.price[i]; Mo.kd[i] += world.services.demand[i]; Mo.ks[i] += world.services.supply[i]; }
    Mo.weeks++;
    for (let s = 0; s < nS; s++) {
      Y.joblessW += H.jobless[s]; Y.labourW += H.labour[s];
      Y.jobS[s] += H.jobless[s]; Y.labS[s] += H.labour[s]; Y.plotS[s] += H.onPlotS?.[s] ?? 0;
    }
    Y.weeks++;
    // monthly capacity step (P10 s.11.3 step 2), new lines (step 3), people moves (step 4)
    if (r.date.monthEnd) {
      Mo.meanP = Mo.p.map((x) => x / Mo.weeks); Mo.meanF = Mo.f.map((x) => x / Mo.weeks);
      const room = roomOf(world, LP), cost = costFn(world, tables, Mo.meanP, Mo.meanF);
      const retNT = capacityStep(world, tables, LP, bs, room, cost, hA, moves, (type) => {
        const D = Y.dec.get(type) ?? { up: 0, down: 0, lines: 0, run: 0, room: 0, limit: 0 };
        Y.dec.set(type, D);
        return D;
      });
      const nl = lines.length;
      newLines(world, tables, LP, room, Mo, hA, lines, retNT);
      for (const x of lines.slice(nl)) { const D = Y.dec.get(x.type) ?? { up: 0, down: 0, lines: 0, run: 0, room: 0, limit: 0 }; D.lines += x.size; Y.dec.set(x.type, D); }
      movePeople(world, LP, moved);
      ensure();
      bs.runM.fill(0); bs.wkM.fill(0);
      Mo = newMonth();
    }
    // year end (week % 52 = 51): measures, tests, rescale guard
    if (r.date.weekOfYear === 51) {
      const year = Math.floor(w / 52) + 1;
      const pi = Y.bv > 0 ? Y.pv / Y.bv : 1;
      const meanPrice = Y.sumPrice.map((x) => x / Y.weeks), meanFill = Y.sumFill.map((x) => x / Y.weeks);
      const costY = costFn(world, tables, meanPrice, meanFill);
      const types = typeReturns(world, tables, bs, costY, hA, (b) => bs.cap0[b] ?? 0, moves);
      for (const t of types) {
        t.dec = Y.dec.get(t.type) ?? { up: 0, down: 0, lines: 0, run: 0, room: 0, limit: 0 };
        t.decay = (t.cap - t.cap0) - t.dec.up - t.dec.down - t.dec.lines;     // the game's own idle decay (production.decay)
      }
      let capMove = 0, capTotal = 0, privCap = 0, resLowCap = 0, wCap = 0, wLn = 0, nPriv = 0, nLate = 0;
      const resLowBy = new Map();   // T7: capacity with reserve under half, per type
      world.buildings.forEach((bd, b) => {
        if (moves(bd)) { capMove += Math.abs(bd.capacity - (bs.cap0[b] ?? 0)); capTotal += bd.capacity; }
        if (!priv(bd) || !(bd.capacity > 0)) return;
        privCap += bd.capacity; nPriv++;
        const Rs = P10.RES_WEEKS * Math.max(0, bd.costE ?? 0);
        if (!(Rs > 0) || bd.cash / Rs < P10.RES_RIDE) { resLowCap += bd.capacity; resLowBy.set(bd.type, (resLowBy.get(bd.type) ?? 0) + bd.capacity); }
        if (bs.bwWeek[b] >= w - (WARM.WAGE_LATE - 1)) nLate++;
        if (bs.bw0[b] > 0 && bd.wage > 0) { wCap += bd.capacity; wLn += bd.capacity * Math.abs(Math.log(bd.wage / bs.bw0[b])); }
      });
      const H = world.households;
      let hw = 0, dwl = 0;
      for (let g = 0; g < H.wl.length; g++) { const h = H.heads[g]; if (h > 0) { hw += h; dwl += h * Math.abs(H.wl[g] - Y.wl0[g]); } }
      const yr = {
        year, pi, meanPrice, traded: Y.traded, base: world.markets.base, types, capMove, capTotal,
        unempAll: Y.labourW > 0 ? Y.joblessW / Y.labourW : NaN,
        unemp: Array.from(Y.jobS, (x, s) => (Y.labS[s] > 0 ? x / Y.labS[s] : NaN)),
        plotShare: Array.from(Y.plotS, (x, s) => (Y.labS[s] > 0 ? x / Y.labS[s] : NaN)),
        rural: Uint8Array.from(H.rural ?? new Uint8Array(nS)),
        wageLate: nPriv > 0 ? nLate / nPriv : 0, wageLn: wCap > 0 ? wLn / wCap : 0, wlMove: hw > 0 ? dwl / hw : 0,
        resLow: privCap > 0 ? resLowCap / privCap : 0,
        budget: { start: budget0, year: Y.budget, end: budgetMark() },
        pLo: Y.pLo, pHi: Y.pHi, local: Y.local, resLowBy, privCap,
      };
      let res = null;
      if (year >= from) {
        res = testYear(yr, prev, tables, hA);
        passRun = res.pass ? passRun + 1 : 0;
      }
      overseasUse(world, tables, Y.use.map((x) => 52 * x / Math.max(1, Y.weeks)));
      let inj = 0;
      if (pi < WARM.PI_LO || pi > WARM.PI_HI) {
        const d = rescale(world, clamp(1 / pi, 1 / (1 + WARM.RESCALE_MAX), 1 + WARM.RESCALE_MAX));
        d.forEach((x, n) => { injected[n] += x; inj += x; });
      }
      history.push({ year, pi, injected: inj, test: res, unempAll: yr.unempAll, capTotal, capMove, wageLate: yr.wageLate, wageLn: yr.wageLn,
        wlMove: yr.wlMove, resLow: yr.resLow, wrong: types.filter((t) => t.wrong).map((t) => t.type) });
      const plotAll = Y.plotS.reduce((a, x) => a + x, 0) / Math.max(1e-9, Y.labourW);
      const t = res;
      log(`year ${year} (${dateOf(world.week - 1, WARM.START_YEAR).year}): PI ${pi.toFixed(3)}${inj ? ` rescaled (injected ${inj.toFixed(0)})` : ''}, capacity ${capTotal.toFixed(0)} moved ${pct(capMove / capTotal, 2)}, unemployment ${pct(yr.unempAll)} (max state ${pct(Math.max(...yr.unemp.filter(Number.isFinite)))}), on plots ${pct(plotAll)}, wages changed late ${pct(yr.wageLate)} |ln bw| ${yr.wageLn.toFixed(3)}, |Δwl| ${yr.wlMove.toFixed(2)}, reserve<0.5 ${pct(yr.resLow)}, wrong-way ${history.at(-1).wrong.length}, new lines ${lines.length - Y.lines}, heads moved ${moved.heads.toFixed(0)}`
        + (t ? ` | T1 ${t.t1 ? 'ok' : 'x'} T2 ${t.t2.ok ? 'ok' : 'x'}(${t.t2.mean.toFixed(3)}/${t.t2.max.toFixed(3)}) T3 ${t.t3 ? 'ok' : `x(cap ${t.capOk ? 'ok' : 'x'}, prices ${t.priceBad})`} T4 ${t.t4 ? 'ok' : `x(${t.uOk ? '' : 'all '}${t.jobsBad} states, plots ${t.plotsBad})`} T5 ${t.t5 ? 'ok' : 'x'} T6 ${t.t6 ? 'ok' : 'x'} T7 ${t.t7 ? 'ok' : 'x'}${t.pass ? ' PASS' : ''}` : ''));
      lastYear = { ...yr, plotS: Y.plotS.map((x) => x / Y.weeks), labS: Y.labS.map((x) => x / Y.weeks), test: res };
      prev = yr;
      // year-start marks for the next year
      Y = newYear();
      world.buildings.forEach((bd, b) => { bs.cap0[b] = bd.capacity; bs.bw0[b] = bd.wage ?? 0; bs.bwLast[b] = bd.wage ?? 0; bs.profY[b] = 0; bs.wkY[b] = 0; });
      if (passRun >= WARM.PASS_YEARS) { converged = true; break; }
    }
  }
  const profit52 = world.buildings.map((bd, b) => (bs.ring52[b] ? bs.ring52[b].reduce((a, x) => a + x, 0) : 0));
  return { converged, stopped, sim, tables, loaded, years: history.length, history, staff, injected, profit52, ps, LP, lines, moved, hA, HA, lastYear };
}

/** freeze(run) -> { tables: { name: rows }, loans: { nation: { bankLoans, service, profit } } } (P8 s.6.4, P10 s.11.3 step 6). */
export function freeze(run) {
  const { sim, tables, profit52 } = run, world = sim.world;
  // the last month end moved people between professions (movePeople) after the week's labour match: one more match
  // (the game's own rule, as the start pass runs it) so the written staff fits the written heads and reloads as written
  { const ctx = { world, tables, scratch: {}, date: { weekOfMonth: 0, monthEnd: false }, reason() {}, alert() {}, week: world.week };
    needs(ctx); match(ctx); }
  const nS = world.dims.nStates, nG = world.dims.nGoods, nN = world.dims.nNations, LP = run.LP, nP = LP.nP;
  const sid = (s) => tables.states.rows[s].id, gid = (g) => tables.goods.rows[g].id, nid = (n) => tables.nations.rows[n].id;
  // (1) trader goods: held + route waiting (in the source stock) + land lots landing at their destination
  const tHeld = new Float64Array(nN * nS * nG);
  tHeld.set(world.trade.held);
  for (const r of world.trade.routes) if (r.waiting > 0 && !isRegionEnd(r.src)) tHeld[(r.nation * nS + r.src) * nG + r.good] += r.waiting;
  let landed = 0, abroad = 0;
  for (const lot of world.trade.lots) {
    if (isRegionEnd(lot.dst)) { abroad += lot.qty; continue; }  // bound overseas: not part of the start (reported)
    tHeld[(lot.nation * nS + lot.dst) * nG + lot.good] += lot.qty; landed += lot.qty;
  }
  // (2) loan rebase (P8 s.6.5)
  const D = cashTotals(world), isPublic = (bd) => isPublicType(tables, bd.type);
  const wB = world.buildings.map((bd, b) => (!bd.plot && !isPublic(bd) ? bd.capacity * Math.max(0, profit52[b]) : 0));
  const wN = new Float64Array(nN), loan = new Float64Array(world.buildings.length), loansN = new Float64Array(nN), profitN = new Float64Array(nN);
  world.buildings.forEach((bd, b) => { wN[world.states.nation[bd.state]] += wB[b]; if (!bd.plot) profitN[world.states.nation[bd.state]] += profit52[b]; });
  const RATE = run.HA.rate;                                   // the cheapest start loan rate (P10 s.11.1)
  world.buildings.forEach((bd, b) => {
    const n = world.states.nation[bd.state];
    const banking = tables.nations.rows[n].banking !== 'banking.no_banking';   // no banks, no old loans
    // PROVISIONAL (Phase 10): s.6.5's own check (service <= 50% of profit) caps each building's loan
    const cap = WARM.SERVICE_SHARE * Math.max(0, profit52[b]) / (RATE + 0.10);
    loan[b] = banking && wN[n] > 0 ? sig(Math.min(WARM.LOAN_SHARE * D[n] * wB[b] / wN[n], cap)) : 0;
    loansN[n] += loan[b];
  });
  const loans = {};
  for (let n = 0; n < nN; n++) loans[nid(n)] = { bankLoans: loansN[n], service: (RATE + 0.10) * loansN[n], profit: profitN[n] };
  // (3) tables
  const startBuildings = [];
  world.buildings.forEach((bd, b) => {
    if (bd.plot) return;
    const held = {};
    for (const [k, v] of Object.entries(bd.held)) if (v > 0) held[k] = sig(v);
    const p10 = Array.isArray(bd.emp) ? { wage: sig(bd.wage), emp: bd.emp.map((x) => sig(Math.max(0, x))), hireRate: sig(bd.hireRate ?? P10.HIRE_START) } : {};
    startBuildings.push({ id: bd.id, state: sid(bd.state), type: bd.type, ...(bd.method ? { method: bd.method } : {}),
      levels: sig(bd.capacity), built: sig(bd.built), cash: sig(bd.cash), held, ...(bd.sales != null ? { sales: sig(bd.sales) } : {}), loan: loan[b], ...p10 });
  });
  const H = world.households, L = world.labour, startHouseholds = [];
  for (let s = 0; s < nS; s++) for (let p = 0; p < nP; p++) {
    const g = s * nP + p;
    // P10 s.3.2: wealth level, income EMA, plot workers (wlNorm is not written: owner Q6 sets the expected level by
    // profession and literacy, not a memory)
    startHouseholds.push({ id: `${sid(s)}:${LP.ids[p]}`, heads: sig(H.heads[g]), cash: sig(H.cash[g]), wage: sig(L.wage[g]), spendRef: sig(H.spendRef[g]),
      wl: H.wl[g], incE: sig(H.incE[g]), onPlot: sig(H.onPlot?.[g] ?? 0) });
  }
  const startStates = [];
  for (let s = 0; s < nS; s++) startStates.push({ id: sid(s), rural: !!H.rural?.[s], plotP0: sig(L.plotP0?.[s] ?? 0) });
  const startMarkets = [], m = world.markets;
  for (let s = 0; s < nS; s++) for (let g = 0; g < nG; g++) {
    const i = s * nG + g, row = { id: `${sid(s)}:${gid(g)}`, price: sig(m.price[i]), lastPrice: sig(m.lastPrice[i]) };
    if (world.stocks.store[i] > 0) row.store = sig(world.stocks.store[i]);
    const th = {};
    for (let n = 0; n < nN; n++) { const q = tHeld[(n * nS + s) * nG + g]; if (q > 0) th[nid(n)] = sig(q); }
    if (Object.keys(th).length) row.traderHeld = th;
    startMarkets.push(row);
  }
  const svcIds = tables.services.rows.map((r) => r.id), nK = svcIds.length, sv = world.services;
  for (let s = 0; s < nS; s++) for (let k = 0; k < nK; k++) startMarkets.push({ id: `${sid(s)}:${svcIds[k]}`, price: sig(sv.price[s * nK + k]), lastPrice: sig(sv.lastPrice[s * nK + k]) });
  // stage A bonds (owner decision (b) of 16 Dec 2026) -> start debt per nation: face, face-weighted coupon and weeks to
  // redemption (bonds.init makes one owners-held 10-year bond of them)
  const dF = new Float64Array(nN), dR = new Float64Array(nN), dW = new Float64Array(nN);
  for (const b of world.credit?.bonds ?? []) {
    if (!(b.face > 0)) continue;
    const left = b.term > 0 ? Math.max(1, b.start + b.term - world.week) : 520;
    dF[b.issuer] += b.face; dR[b.issuer] += b.face * b.rate; dW[b.issuer] += b.face * left;
  }
  const startNations = [];
  for (let n = 0; n < nN; n++) {
    startNations.push({ id: nid(n), ownersCash: sig(world.nations.ownersCash[n]), treasury: sig(world.nations.treasury[n]), traderCash: sig(world.trade.cash[n]), bankLoans: sig(loansN[n]),
      ...(dF[n] > 0 ? { debt: sig(dF[n]), debtRate: sig(dR[n] / dF[n]), debtWeeks: Math.round(dW[n] / dF[n]) } : {}) });
  }
  const flows = new Map();
  const endId = (x) => (isRegionEnd(x) ? tables.overseas_regions.rows[regionOf(x)].id : sid(x));
  for (const r of world.trade.routes) {
    if (!(r.flow > 0)) continue;
    const id = `${endId(r.src)}>${endId(r.dst)}:${gid(r.good)}`;
    flows.set(id, (flows.get(id) ?? 0) + r.flow);
  }
  const startFlows = [...flows].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([id, q]) => ({ id, qtyWeek: sig(q) }));
  const o = world.continent.overseas, startOverseas = [];
  tables.overseas_regions.rows.forEach((reg, R) => {
    startOverseas.push({ id: reg.id, purse: sig(o.purse[R]), normalPurse: sig(o.normalPurse[R]) });
    for (let g = 0; g < nG; g++) {
      const i = R * nG + g;
      if (!o.side[i]) continue;
      startOverseas.push({ id: `${reg.id}:${gid(g)}`, pool: sig(o.pool[i]), price: sig(o.price[i]), normal: sig(o.normal[i]) });
    }
  });
  const last = run.history.at(-1);
  const startMeta = [{ id: 'aurelith', staffMult: run.staff.mult, years: run.years, priceIndex: sig(last?.pi ?? 1), seed: WARM.SEED, startYear: 1836,
    converged: run.converged, hurdle: sig(run.hA) }];
  return { tables: { startBuildings, startHouseholds, startMarkets, startNations, startFlows, startOverseas, startMeta, startStates }, loans, landed, abroad };
}

/** reloadCheck(tablesWithStart, frozen) -> mismatches (createWorld from the written tables vs the frozen rows, 6 s.f.). */
export function reloadCheck(tables, frozen) {
  const w = createWorld(tables), out = [];
  const nG = w.dims.nGoods, close = (a, b) => Math.abs(a - b) <= 5e-6 * Math.max(1, Math.abs(a), Math.abs(b));
  frozen.startBuildings.forEach((r, b) => {
    const bd = w.buildings[b];
    if (!bd || bd.id !== r.id) { out.push(`building ${r.id}: order`); return; }
    if (!close(bd.capacity, r.levels) || !close(bd.cash, r.cash) || !close(bd.built, r.built)) out.push(`building ${r.id}: levels / cash / built`);
    if (r.wage != null && !close(bd.wage, r.wage)) out.push(`building ${r.id}: wage`);
    if (Array.isArray(r.emp) && (!Array.isArray(bd.emp) || bd.emp.length !== r.emp.length || r.emp.some((x, l) => !close(bd.emp[l], x)))) out.push(`building ${r.id}: staff`);
    for (const [g, q] of Object.entries(r.held)) if (!close(bd.held[g] ?? 0, q)) out.push(`building ${r.id}: held ${g}`);
  });
  for (const r of frozen.startMarkets) {
    const k = r.id.lastIndexOf(':'), s = tables.states.index.get(r.id.slice(0, k)), g = tables.goods.index.get(r.id.slice(k + 1));
    if (g === undefined) continue;
    if (!close(w.markets.price[s * nG + g], r.price)) out.push(`market ${r.id}: price`);
  }
  const nP = w.households.cash.length / w.dims.nStates;
  frozen.startHouseholds.forEach((r, g) => {
    if (!close(w.households.cash[g], r.cash) || !close(w.labour.wage[g], r.wage) || !close(w.households.heads[g], r.heads)) out.push(`households ${r.id}`);
    if (w.households.wl[g] !== r.wl || !close(w.households.onPlot[g], r.onPlot) || !close(w.households.incE[g], r.incE)) out.push(`households ${r.id}: wl / onPlot / incE`);
  });
  if (frozen.startHouseholds.length !== w.households.cash.length || nP < 1) out.push('households: shape');
  frozen.startStates.forEach((r, s) => {
    if (!!w.households.rural[s] !== r.rural || !close(w.labour.plotP0[s], r.plotP0)) out.push(`state ${r.id}: rural / plot land`);
  });
  bonds.init(w, tables);                                       // the start debt is loaded by the bond book (finance on)
  frozen.startNations.forEach((r, n) => {
    if (!close(w.nations.ownersCash[n], r.ownersCash) || !close(w.nations.treasury[n], r.treasury) || !close(w.trade.cash[n], r.traderCash)) out.push(`nation ${r.id}: cash`);
    if (!close(w.nations.debt[n], r.debt ?? 0)) out.push(`nation ${r.id}: debt`);
  });
  return out;
}

/**
 * stageB(outDir, hA) -> { pass, tests, scenario, ... } (P10 s.11.3 step 7): scenarios/p8_start_year.json on the
 * written tables (its map set to outDir), run through the scenario tool (seed 1; finance, fiscal, pop, investment and
 * AI on; harvest off; every ledger check every week). B1-B6 are read from the world through the tool's hooks; the
 * scenario's own expectations (B2-B5 as pseudo paths) are reported with it.
 */
export async function stageB(outDir) {
  const { runScenarioSpec } = await import('./scenario.js');
  const spec = JSON.parse(await readFile(path.join(GAME, 'scenarios/p8_start_year.json'), 'utf8'));
  spec.map = path.relative(path.join(GAME, 'maps'), outDir).split(path.sep).join('/');
  spec.seed = WARM.B_SEED; spec.years = 1;
  const M = { bwMax: 0, bwMaxAt: null, months: [], sites: [], seen: new WeakSet(), bw: new WeakMap(), profY: new WeakMap() };
  let tables = null;
  const unempOf = (w) => { const H = w.households; let j = 0, l = 0; for (let s = 0; s < H.labour.length; s++) { j += H.jobless[s]; l += H.labour[s]; } return l > 0 ? j / l : 0; };
  const onStart = (run) => {
    const w = run.sim.world; tables = run.sim.tables;
    M.u0 = unempOf(w);
    M.wl0 = Uint8Array.from(w.households.wl);
    M.treasury0 = Float64Array.from(w.nations.treasury);
    M.debt0 = Array.from(w.nations.debt ?? [], (d, n) => (w.nations.outputYear?.[n] > 0 ? d / w.nations.outputYear[n] : 0));
    for (const bd of w.buildings) if (!bd.plot) { M.bw.set(bd, { start: bd.wage, last: bd.wage }); }
    for (const st of w.sites ?? []) M.seen.add(st);
  };
  const onWeek = (run, out) => {
    const w = run.sim.world;
    for (const bd of w.buildings) {
      if (bd.plot) continue;
      const r = M.bw.get(bd);
      if (!r) { M.bw.set(bd, { start: bd.wage, last: bd.wage, born: w.week }); continue; }
      if (r.last > 0 && bd.wage > 0) {
        const st = Math.abs(bd.wage / r.last - 1);
        if (st > M.bwMax) { M.bwMax = st; M.bwMaxAt = `${bd.id} week ${w.week - 1}`; }
      }
      r.last = bd.wage;
      const p = M.profY.get(bd) ?? { sum: 0, n: 0 };
      p.sum += bd.acct.profit; p.n++; M.profY.set(bd, p);
    }
    for (const st of w.sites ?? []) {
      if (M.seen.has(st)) continue;
      M.seen.add(st);
      M.sites.push({ type: st.type, state: st.state, size: st.size, private: (st.ownerType ?? HOLDER.OWNERS) === HOLDER.OWNERS && (st.purpose ?? 'private') === 'private', week: w.week - 1 });
    }
    if (out.date.monthEnd) M.months.push(unempOf(w));
  };
  const res = await runScenarioSpec(spec, { onStart, onWeek });
  const w = res.sim.world, nN = w.dims.nNations, nat = w.states.nation;
  const priv = (bd) => !bd.plot && !isPublicType(tables, bd.type) && bd.ownerType !== HOLDER.TREASURY;
  // in-game hurdle: per banking nation hurdle(loan rate at its bank rate and confidence) ÷ the investors' factor,
  // private-capacity weighted (the investors' rule, investment.candidates; types are continent-wide)
  const capN = new Float64Array(nN);
  for (const bd of w.buildings) if (priv(bd)) capN[nat[bd.state]] += bd.capacity;
  let hNum = 0, hDen = 0;
  for (let n = 0; n < nN; n++) {
    if ((w.nations.banking?.[n] ?? BANKING.CHARTERED) === BANKING.NONE || !(capN[n] > 0)) continue;
    const c = w.banks.conf[n];
    hNum += capN[n] * hurdle(loanRate(bankRateOf(w, n), c)) / (INVEST.CONF_BASE + INVEST.CONF_K * c / 100); hDen += capN[n];
  }
  const h = hDen > 0 ? hNum / hDen : NaN;
  // B1: in-game returns per type (game costs: investment.projectCost on world.invest)
  const ctx = { world: w, tables };
  const by = new Map();
  let capAll = 0;
  for (const bd of w.buildings) {
    if (!priv(bd) || bd.type === 'railway') continue;
    const t = by.get(bd.type) ?? { type: bd.type, cap: 0, num: 0, den: 0, limit: 0, sites: 0, low: 0 };
    by.set(bd.type, t);
    const p = M.profY.get(bd), c = projectCost(ctx, bd.type, bd.state, 1);
    t.cap += bd.capacity; capAll += bd.capacity; t.limit += limitOf(tables, bd, w.buildings);
    if (p?.n > 0 && c > 0) { t.num += 52 * p.sum / p.n; t.den += bd.capacity * c; }
  }
  for (const st of M.sites) {
    if (!st.private) continue;
    const t = by.get(st.type) ?? { type: st.type, cap: 0, num: 0, den: 0, limit: 0, sites: 0 };
    by.set(st.type, t);
    t.sites += st.size;
  }
  const types = [...by.values()].map((t) => ({ ...t, ret: t.den > 0 ? t.num / t.den : NaN, share: capAll > 0 ? t.cap / capAll : 0,
    uncon: t.cap < WARM.UNCON_FULL * t.limit })).sort((a, b) => b.cap - a.cap);
  const b1Low = types.filter((t) => Number.isFinite(t.ret) && t.ret <= h - WARM.B1_LOW && t.sites > 0);
  const b1High = types.filter((t) => t.uncon && Number.isFinite(t.ret) && t.ret >= h + WARM.B1_HIGH && t.share >= WARM.B1_SHARE && t.sites < WARM.B1_SITES * t.cap);
  // B2 jobs (every month end)
  const b2Bad = M.months.map((u, i) => ({ u, i })).filter(({ u }) => u > M.u0 + WARM.B2_RISE || u < WARM.B2_LO || u > WARM.B2_HI);
  // B3 banks
  const failures = res.sim.world.alerts.filter((a) => a.kind === 'bank-failure').length;
  const nations = tables.nations.rows.map((row, n) => {
    const banking = (w.nations.banking?.[n] ?? BANKING.CHARTERED) !== BANKING.NONE;
    const rev = w.nations.revenueYear?.[n] ?? 0, out = w.nations.outputYear?.[n] ?? 0;
    const debt = out > 0 ? (w.nations.debt?.[n] ?? 0) / out : 0;
    return { id: row.id, playable: row.playable !== false, banking, conf: w.banks?.conf?.[n], panic: !!w.banks?.panic?.[n],
      t0: M.treasury0[n], t1: w.nations.treasury[n], rev, debt0: M.debt0[n] ?? 0, debt1: debt, ownersCash: w.nations.ownersCash[n],
      deposits: w.banks?.deposits?.[n], loans: w.banks?.loans?.[n] };
  });
  const b3Bad = nations.filter((x) => x.playable && x.banking && (!(x.conf >= WARM.B3_CONF) || x.panic));
  // B4 firms: mothballed + closed (bankrupt share, scrapped) of private capacity (built)
  let cl = 0, bt = 0;
  for (const bd of w.buildings) { if (!priv(bd)) continue; bt += bd.built; if (bd.closed || bd.mothballed) cl += bd.built; }
  const closed = bt > 0 ? cl / bt : 0;
  // B5 budgets
  const b5Bad = nations.filter((x) => x.playable && (x.t1 - x.t0 < -WARM.B5_TREASURY * x.rev || x.debt1 - x.debt0 > WARM.B5_DEBT));
  // B6 calm
  let wc = 0, wl = 0;
  for (const bd of w.buildings) {
    const r = M.bw.get(bd);
    if (!priv(bd) || !r || r.born != null || !(r.start > 0) || !(bd.wage > 0)) continue;
    wc += bd.capacity; wl += bd.capacity * Math.abs(Math.log(bd.wage / r.start));
  }
  const H = w.households;
  let hw = 0, dwl = 0;
  for (let g = 0; g < H.wl.length; g++) { const hh = H.heads[g]; if (hh > 0) { hw += hh; dwl += hh * Math.abs(H.wl[g] - M.wl0[g]); } }
  const b6 = { maxStep: M.bwMax, at: M.bwMaxAt, lnMean: wc > 0 ? wl / wc : 0, wlMean: hw > 0 ? dwl / hw : 0 };
  const tests = {
    B1: { pass: b1Low.length === 0 && b1High.length === 0, low: b1Low.map((t) => t.type), high: b1High.map((t) => t.type) },
    B2: { pass: b2Bad.length === 0, months: M.months, start: M.u0, bad: b2Bad },
    B3: { pass: failures === 0 && b3Bad.length === 0, failures, bad: b3Bad.map((x) => x.id) },
    B4: { pass: closed <= WARM.B4_CLOSED, closed },
    B5: { pass: b5Bad.length === 0, bad: b5Bad.map((x) => x.id) },
    B6: { pass: b6.maxStep <= WARM.B6_STEP + 1e-9 && b6.lnMean <= WARM.B6_LN && b6.wlMean <= WARM.B6_WL, ...b6 },
  };
  return { pass: Object.values(tests).every((t) => t.pass), tests, h, types, nations, sites: M.sites, scenario: res };
}

// Economic-model questions still open after the owner rules of 16 Dec 2026 (P10 task rule: no provisional answer; the
// owner decides). The four questions of the first report were answered by those rules (1 type return in the nation,
// 2 new lines only where the state imports, 3 subsistence plots, 4 budgets in stage A); the four of the second report
// by the owner's decisions (a)-(c) of the same day (no plot dues, stage A bonds, AI state builds under rules 1-2).
// Questions 7-8 were raised by the 60-year run on those rules (stage A stops at year 31 on a budget debt spiral).
const OPEN_QUESTIONS = [
  '## Open model questions (owner decision needed; nothing provisional was picked)', '',
  'Answered (owner, 16 Dec 2026; specs/P10-employment.md, top blocks): the capacity step judges a type by its return in the nation and never shrinks a building (idle decay only); new lines open only where the state imports the good; plot output is subsistence, eaten at home and kept off the market; stage A runs the budgets; family plots owe no dues (land tax only; the start wage floor takes none off); stage A deficits are borrowed with bonds by the real bond rules (bought by the owners\' pool, no banks in stage A), so 1836 may open with debt; the AI\'s state building projects follow the private investment rules (type return in the nation above the hurdle, sells, staff, new lines only where the state imports). Still open:', '',
  'Raised by the runs (the tests that still fail, and what stops stage A at year 31):',
  '1. **T3 price stationarity per cell against the weekly price swing.** Most traded cells swing between near the floor and the ceiling within a year (see the T3 prices line under Prices vs base), so the yearly means of many cells differ by more than 3% of base from one year to the next even with capacity, wages and levels settled (T3 capacity, T5, T6 pass). Part of them are transit cells (traders only: lots land, the stock sinks the price to the floor, traders buy it out, the price jumps); the rest swing with the glut rule\'s run planning on stocks. Capacity is not what moves them. Options: (a) keep T3 per cell (it cannot pass with this market model); (b) test prices per good, value-weighted over states (or leave out transit cells); (c) make prices reported only, as the price level already is (owner: the economy is judged by building equilibrium); (d) damp the market (trader lots, run planning): a model change. Recommendation: (c), with (b) shown in the report.',
  '2. **T4 plots ≤ 25% of labour against subsistence plots (rule 3).** Plots are now subsistence farms, as in the reference game, where subsistence work is the main job of many 1836 states. Poor rural states keep up to 95% of their labour on plots: their families eat their own crop, have little cash, so their states import little (no new lines, rule 2) and their buildings do not sell more (no growth, rule 1). Options: (a) keep the 25% cap (cannot pass while rules 1-3 hold); (b) drop the plot cap from T4 (plot workers are at work, Q1) and report the shares; (c) a higher cap. Recommendation: (b).',
  '3. **T4 jobs ≤ 12% per state with no migration in stage A.** Urban states (no plot land) and rural states whose plots are full (cap 4 x P0) keep their jobless: population is off in stage A, so nobody moves between states, and rules 1-2 grow buildings only where the good sells and new lines only where the state imports. Options: (a) keep the per-state test (needs migration); (b) run the population stage\'s migration in stage A; (c) test unemployment per nation or continent only. Recommendation: (b) if migration is meant to clear it in game, else (c).',
  '4. **T7 reserves against "no building shrinks but by idle decay" (rule 1).** The seed tables give some service types far more capacity than their market takes (port, wagonyard, shops in most nations; see the T7 line): they lose money every year, run on owners and empty reserves, and idle decay (0.4% a month of the idle share) takes decades to shrink them. Options: (a) keep T7 as is (passes only after decades of decay); (b) test T7 on types at or above the hurdle only (losing types are expected to have low reserves); (c) right-size the seed service capacity to demand before stage A (a data change). Recommendation: (c) then (b).',
  '5. **T1 is continent-wide, rule 1 is per nation; growth held because the good does not sell counts as unconstrained.** A type can be under the hurdle continent-wide and over it in one nation, so that nation grows it (new lines too), and T1 flags it (see the per-nation returns under "Why the wrong-way types"). A profitable type whose good does not sell (month run < 0.75) is held by rule 1 and loses capacity to idle decay, and T1 flags that too. Options: (a) keep T1 continent-wide; (b) T1 per (nation, type), and a type held back by the sells gate counts as constrained. Recommendation: (b), it tests the rule the owner set.',
  '6. **Rule 2 cannot open a line for a good nobody can buy yet.** No state makes potatoes, so nobody orders them (buy orders exist only for goods on the market) and no potato farm line ever opens (an earlier run opened them by return alone). Options: (a) keep (a missing good stays missing until the game\'s own investors or techs add it); (b) count the households\' unmet staple need as orders for a missing staple. Recommendation: (a) for now; it matters only for goods absent at the seed.',
  '7. **Stage A budgets have no rule that closes a deficit or spends a surplus (owner rule 4 and decision (b)).** Stage A runs fiscal.weekly with the automatic rules only (fiscal.auto: repay in good years, taxes up only in a tax crisis, debt > 0.8 x output; reschedule on a failed default test); the rules that balance a rule-run nation in the game are the AI treasury desk\'s deficit and surplus orders (core/ai/treasury.js), and the AI is off in stage A. Yorsevholm collects about 600 a year and spends about 1,100-1,400 (administration, education, poor relief) from year 1: it borrows every week, its service passes 40% of revenue in year 7, it reschedules every year (20% cut, +3 points of premium each, 30-year memory), its premium reaches about 50% by year 22, and once the debt passes 0.5 x output the debt-step premium (+1 point per 0.1 x output above it) makes every new bond dearer as the debt grows, so the debt compounds faster than exponentially (year 30: 3.1 million, 76 x yearly output; week 1591: 4.0e10). In year 31 its weekly coupons (about 1.8e11) break the money-nation check on rounding (2.7e-4), which stops stage A. Wensolmark follows (debt 1.1 x output at year 30). Surplus nations hoard instead (year 30 treasuries: ulith 73k, rosrosmark 59k, tirholm 52k). Options: (a) run the AI treasury desk (deficit order: tax steps; surplus order: repayment, lines, tax cuts) for every nation in stage A, as for AI nations in a game; (b) a stage A balance rule: each year the slider lines are set so spending = revenue; (c) keep (stage A stops at year 31; no start can be written). Recommendation: (a), the game\'s own rule for rule-run nations; the 1836 budgets would then open as an AI keeps them.',
  '8. **The owners\' pool goes below zero without limit in stage A.** A building with no reserve passes its loss to its owners in full (owner Q2); stage A has no banks and no firms stage (no mothballing after 26 loss weeks), and rule 1 shrinks nothing but by idle decay, so a type that loses money while its good still sells (wagonyard ret -0.49 at full run, port, shops, tenements in most nations) is paid for by the owners for ever: at year 30 rosrosmark\'s pool is -213k (about -20k a year), tirholm -48k, cascoren -1k. That money is spent as wages and ends as household cash and taxes (rosrosmark\'s treasury 59k). Options: (a) run the firms stage\'s loss weeks and mothballing in stage A (a mothballed building runs 0, so idle decay shrinks it; nothing shrinks faster than decay, rule 1 holds); (b) stop the cover at the owners\' cash (unpaid losses become lay-offs); (c) keep. Recommendation: (a), the game\'s own rule; stage B (B4) then starts from buildings that already passed it.', ''];

function reportOf(run, fr, wrote, reload, B, ms) {
  const { tables, sim } = run, world = sim.world, last = run.history.at(-1), Yl = run.lastYear;
  const nS = world.dims.nStates, nG = world.dims.nGoods, hA = run.hA;
  const L = [];
  L.push('# Warm-up report (tools/warmup.js; specs/P10-employment.md s.11, specs/P8-map-start.md s.6)', '');
  L.push(`Generated by \`node tools/warmup.js\`. Seed \`${WARM.SEED}\`, stage A from ${WARM.START_YEAR}, ${run.years} years, ${(ms / 1000).toFixed(0)} s. ${run.converged ? `**Stage A passed** (2 passing years in a row from year ${WARM.FROM}); start tables written: ${wrote ? 'yes' : 'no (--no-write)'}.` : `**Stage A did not pass**${wrote ? ': tables written anyway with --force (startMeta.converged = false; for checking the start path only)' : ': nothing written'}.`}${B ? ` Stage B: **${B.pass ? 'passed' : 'FAILED'}** (startMeta.verified = ${B.pass}).` : ''}`, '');
  if (run.stopped) L.push(`**Stage A stopped by a ledger break in year ${run.stopped.year} (week ${run.stopped.week})**: ${run.stopped.message}. Nothing was frozen. The tables below are the last whole year (year ${run.years}); the nations at the break are under "Budgets per nation" (open question 7).`, '');
  L.push(`Owner decisions of 16 Dec 2026 ("use the reference rule") apply: the pass test is T1 (investment direction) with T3-T7; T2 (returns against the hurdle) is reported, not tested (Q7). Plot workers are at work, not unemployed (Q1).`, '');
  L.push('## Hurdle and staff multiplier', '');
  L.push(`h_A = investment.hurdle(${run.HA.rate.toFixed(4)}) ÷ (${INVEST.CONF_BASE} + ${INVEST.CONF_K} x ${run.HA.conf / 100}) = **${hA.toFixed(4)}** (cheapest start loan rate from banks.js at confidence ${run.HA.conf}).`, '');
  L.push(`STAFF_MULT = Σ 0.96 x L ÷ seed staff units = ${run.staff.L.toFixed(0)} ÷ ${run.staff.units.toFixed(0)} -> **${run.staff.mult}** (written to \`startMeta.staffMult\`).`, '');
  L.push('## Stage A years', '', '| year | PI | injected | capacity | moved | unemployment | wages changed late | mean |ln bw| | |Δwl| | reserve < 0.5 | wrong-way types | test |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const h of run.history) {
    const t = h.test;
    L.push(`| ${h.year} | ${h.pi.toFixed(4)} | ${h.injected.toFixed(0)} | ${h.capTotal.toFixed(1)} | ${pct(h.capMove / h.capTotal, 2)} | ${pct(h.unempAll)} | ${pct(h.wageLate)} | ${h.wageLn.toFixed(3)} | ${h.wlMove.toFixed(2)} | ${pct(h.resLow)} | ${h.wrong.join(' ') || '-'} | ${t ? `${t.pass ? 'PASS' : 'fail'} (T1 ${t.t1 ? 'ok' : 'x'}, T2 ${t.t2.ok ? 'ok' : 'x'}, T3 ${t.t3 ? 'ok' : `x: cap ${t.capOk ? 'ok' : 'x'}, prices ${t.priceBad}`}, T4 ${t.t4 ? 'ok' : `x: ${t.uOk ? '' : 'continent, '}${t.jobsBad} states, plots ${t.plotsBad}`}, T5 ${t.t5 ? 'ok' : 'x'}, T6 ${t.t6 ? 'ok' : 'x'}, T7 ${t.t7 ? 'ok' : 'x'})` : '-'} |`);
  }
  L.push('', `Money injected by the rescale guard, per nation (own currency): ${tables.nations.rows.map((r, n) => `${r.id} ${run.injected[n].toFixed(0)}`).join(', ')}.`, '');
  if (last?.test && !last.test.pass) {
    L.push('## Worst cells (last year)', '', '| cell | value | limit |', '| --- | --- | --- |');
    for (const c of last.test.worst) L.push(`| ${c.what} | ${c.value.toFixed(4)} | ${c.limit} |`);
    L.push('');
  }
  if (Yl) {
    const t2 = Yl.test?.t2;
    L.push('## Returns per type (stage A, last year)', '');
    L.push(`ret_t = Σ 52 x mean weekly profit ÷ Σ capacity x cost per level (investment.projectCost at the year's mean prices and fills); h_A = ${hA.toFixed(4)}. T1 flags an unconstrained type (capacity < 98% of its limit and ≥ 0.5% of private capacity) with ret ≥ h_A + 0.02 that shrank > 1%, or ret ≤ h_A - 0.02 that grew > 0.5%.${t2 ? ` T2 (reported): capacity-weighted mean |ret - h_A| = ${t2.mean.toFixed(4)} (target ≤ ${WARM.T2_MEAN}), max (ret - h_A) = ${t2.max.toFixed(4)} (target ≤ ${WARM.T2_MAX}).` : ''}`, '');
    L.push('Δ capacity split (levels over the year): step up / step down (owner rule 1: the type\'s return in its nation, placed where it sells and has staff; step down is always 0), new lines (owner rule 2: where the state imports), idle decay (the game\'s production.decay, the rest); growth the step wanted but held back: month run < 0.75, labour room, level limit.', '');
    L.push('| type | capacity | share | Δ capacity | ret | ret - h_A | unconstrained | T1 | step up | step down | new lines | idle decay | held: run | held: room | held: limit |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    const f3 = (x) => (Math.abs(x) < 5e-4 ? '0' : x.toFixed(3));
    for (const t of Yl.types) L.push(`| ${t.type} | ${t.cap.toFixed(2)} | ${pct(t.share, 2)} | ${pct(t.dcap, 2)} | ${Number.isFinite(t.ret) ? t.ret.toFixed(4) : 'n/a'} | ${Number.isFinite(t.ret) ? (t.ret - hA).toFixed(4) : 'n/a'} | ${t.uncon ? 'yes' : 'no'} | ${t.wrong ? '**wrong way**' : 'ok'} | ${f3(t.dec.up)} | ${f3(t.dec.down)} | ${f3(t.dec.lines)} | ${f3(t.decay)} | ${f3(t.dec.run)} | ${f3(t.dec.room)} | ${f3(t.dec.limit)} |`);
    L.push('');
    if (Yl.resLowBy && Yl.privCap > 0) {
      const rl = [...Yl.resLowBy].sort((a, b) => b[1] - a[1]).filter((x) => x[1] / Yl.privCap >= 0.001);
      L.push(`T7: ${pct(Yl.resLow, 1)} of private capacity ends the year with a reserve under half (limit 10%); by type, share of private capacity: ${rl.map(([t, c]) => `${t} ${pct(c / Yl.privCap, 1)}`).join(', ')}.`, '');
    }
    const wrongT = Yl.types.filter((t) => t.wrong);
    if (wrongT.length) {
      L.push('### Why the wrong-way types move the wrong way (from the split above)', '');
      for (const t of wrongT) {
        // owner rule 1 judges the type per nation; T1 judges it continent-wide: the nations' own returns and moves
        const perN = [...(t.byN ?? [])].filter(([, e]) => e.den > 0).sort((a, b) => b[1].cap - a[1].cap).map(([n, e]) => `${tables.nations.rows[n].id} ${(e.num / e.den).toFixed(3)} (${e.cap0 > 0 ? pct((e.cap - e.cap0) / e.cap0, 1) : 'new'})`).join(', ');
        if (t.ret >= hA) {
          const held = [['month run under 0.75: the glut rule kept output below capacity', t.dec.run], ['no labour room for its staff', t.dec.room], ['level limit', t.dec.limit]].filter((x) => x[1] > 5e-4).map((x) => `${x[1].toFixed(3)} levels (${x[0]})`);
          L.push(`- **${t.type}** earns ${t.ret.toFixed(4)} (≥ h_A + 0.02) but shrank ${pct(t.dcap, 2)}: idle decay took ${(-t.decay).toFixed(3)} levels while the step grew it only ${t.dec.up.toFixed(3)}${held.length ? `; growth the return asked for but was held back: ${held.join(', ')}` : ''}. Its buildings stand idle (glut or no staff) where they are, and the growth found few buildings that sell and have staff. Per nation (return, Δ capacity): ${perN}.`);
        } else {
          L.push(`- **${t.type}** earns ${t.ret.toFixed(4)} (≤ h_A - 0.02) but grew ${pct(t.dcap, 2)}: ${[t.dec.lines > 5e-4 ? `new lines added ${t.dec.lines.toFixed(3)} levels (step 3 opens a line where the state imports the good and the return promised ≥ h_A + 0.02 that month; the type's return then fell)` : '', t.dec.up > 5e-4 ? `the step grew it ${t.dec.up.toFixed(3)} levels in nations whose own return was over the hurdle that month` : ''].filter(Boolean).join(' and ') || 'idle decay was smaller than the year\'s other moves'}. Per nation (return, Δ capacity): ${perN}.`);
        }
      }
      L.push('');
    }
  }
  // prices vs base (reported, owner decision 1)
  const H = world.households, LP = run.LP;
  const ratios = [];
  const traded = Yl?.traded;
  for (let i = 0; i < world.markets.price.length; i++) if (traded ? traded[i] : world.flows.made[i] > 0) ratios.push({ i, r: (Yl ? Yl.meanPrice[i] : world.markets.price[i]) / world.markets.base[i] });
  ratios.sort((a, b) => a.r - b.r);
  const q = (f) => ratios.length ? ratios[Math.min(ratios.length - 1, Math.floor(f * ratios.length))].r : NaN;
  L.push('## Prices vs base (reported, not tested)', '');
  L.push(`Last year's mean price ÷ local base over ${ratios.length} traded (state, good) cells: price index (output-weighted) ${last?.pi.toFixed(4)}; quantiles 10% ${q(0.1).toFixed(3)}, 25% ${q(0.25).toFixed(3)}, median ${q(0.5).toFixed(3)}, 75% ${q(0.75).toFixed(3)}, 90% ${q(0.9).toFixed(3)}.`, '');
  const byGood = new Map();
  for (const x of ratios) { const g = x.i % nG, e = byGood.get(g) ?? { n: 0, s: 0 }; e.n++; e.s += x.r; byGood.set(g, e); }
  L.push('Per good (mean of price ÷ base over the states that trade it): ' + [...byGood].sort((a, b) => a[0] - b[0]).map(([g, e]) => `${tables.goods.rows[g].id} ${(e.s / e.n).toFixed(3)}`).join(', ') + '.', '');
  // T3 price cells and the within-year swing (weekly high - low of price ÷ base over the last year)
  const tl = Yl?.test;
  if (Yl?.pLo && tl) {
    const sw = ratios.map((x) => Yl.pHi[x.i] - Yl.pLo[x.i]).filter(Number.isFinite).sort((a, b) => a - b);
    const qs = (f) => (sw.length ? sw[Math.min(sw.length - 1, Math.floor(f * sw.length))] : NaN);
    L.push(`T3 prices: ${tl.priceBad} of ${tl.nTraded} traded cells moved more than 3% of base between the last two yearly means; ${tl.transitBad} of them are transit cells (${tl.nTransit} cells with no local orders and no local output all year: traders only). Within the last year the weekly price ÷ base swings (high - low) by: median ${qs(0.5).toFixed(3)}, 75% ${qs(0.75).toFixed(3)}, 90% ${qs(0.9).toFixed(3)}; ${sw.filter((x) => x > 0.5).length} cells swing by more than half the base.`, '');
  }
  // unemployment and plot shares per state
  L.push('## Unemployment and family plots per state (stage A, last year means)', '', '| state | nation | rural | labour (su) | unemployment | on plots | plot land P0 |', '| --- | --- | --- | --- | --- | --- | --- |');
  for (let s = 0; s < nS; s++) {
    const row = tables.states.rows[s];
    L.push(`| ${row.id} | ${tables.nations.rows[world.states.nation[s]].id} | ${H.rural?.[s] ? 'yes' : 'no'} | ${(Yl?.labS[s] ?? H.labour[s]).toFixed(1)} | ${pct(Yl?.unemp[s])} | ${pct(Yl?.plotShare[s])} | ${(world.labour.plotP0?.[s] ?? 0).toFixed(1)} |`);
  }
  L.push('');
  // budgets per nation (owner rule 4: the budgets run in stage A; owner decision (b): bonds bought by the owners' pool; no banks)
  const Bg = Yl?.budget;
  if (Bg) {
    L.push('## Budgets per nation (stage A; owner rule 4: fiscal on; owner decision (b): deficits borrowed with bonds, bought by the owners\' pool; no banks)', '');
    L.push('Own currency. Taxes and spending are the fiscal totals (revTotal, spendTotal incl. state-owned building lines and interest) over the last stage A year; debt = bonds outstanding (the 1836 start debt at the freeze); owners\' pool = the private owners\' cash (stage A has no banks).', '');
    L.push('| nation | treasury stage A start | treasury last year start | treasury end | taxes (year) | spending (year) | taxes - spending | debt last year start | debt end | debt ÷ output | owners\' pool end |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    tables.nations.rows.forEach((r, n) => {
      const tax = Bg.end.tax[n] - Bg.year.tax[n], sp = Bg.end.spend[n] - Bg.year.spend[n], out = world.nations.outputYear?.[n] ?? 0;
      L.push(`| ${r.id} | ${Bg.start.treasury[n].toFixed(0)} | ${Bg.year.treasury[n].toFixed(0)} | ${Bg.end.treasury[n].toFixed(0)} | ${tax.toFixed(0)} | ${sp.toFixed(0)} | ${(tax - sp).toFixed(0)} | ${Bg.year.debt[n].toFixed(0)} | ${Bg.end.debt[n].toFixed(0)} | ${out > 0 ? (Bg.end.debt[n] / out).toFixed(3) : 'n/a'} | ${Bg.end.owners[n].toFixed(0)} |`);
    });
    L.push('');
    if (run.stopped) {
      L.push(`At the ledger break (year ${run.stopped.year}, week ${run.stopped.week}):`, '', '| nation | treasury | bond debt | debt ÷ yearly output | owners\' pool |', '| --- | --- | --- | --- | --- |');
      run.stopped.nations.forEach((x, n) => L.push(`| ${tables.nations.rows[n].id} | ${x.treasury.toExponential(3)} | ${x.debt.toExponential(3)} | ${x.output > 0 ? (x.debt / x.output).toFixed(3) : 'n/a'} | ${x.owners.toExponential(3)} |`));
      L.push('');
    }
  }
  if (run.lines.length) L.push(`New lines opened in stage A: ${run.lines.length} (last: ${run.lines.slice(-8).map((x) => `${x.state}:${x.type} y${Math.floor(x.week / 52) + 1}`).join(', ')}).`, '');
  if (fr) {
    L.push('## Freeze', '', `Lots landed as trader stock: ${fr.landed.toFixed(1)} units; lots bound overseas left out: ${fr.abroad.toFixed(1)} units.`, '');
    L.push(`Loan rebase (P8 s.6.5): bankLoans = 0.5 x holders' cash, capped per building at service ≤ 50% of its profit; yearly service at (start rate ${run.HA.rate.toFixed(4)} + 10%):`, '', '| nation | bankLoans | service | profit | check |', '| --- | --- | --- | --- | --- |');
    for (const [id, x] of Object.entries(fr.loans)) L.push(`| ${id} | ${x.bankLoans.toFixed(0)} | ${x.service.toFixed(0)} | ${x.profit.toFixed(0)} | ${x.service <= 0.5 * Math.max(0, x.profit) + 1e-6 ? 'ok' : '**warn: over 50%**'} |`);
    L.push('', `Rows: ${Object.entries(fr.tables).map(([k, v]) => `${k} ${v.length}`).join(', ')}.`, '');
    L.push(`Reload check (createWorld from the written tables = frozen rows, 6 significant figures, incl. building wages and staff, wealth levels, plot workers, rural flags): ${reload == null ? 'not run' : reload.length ? `**${reload.length} mismatches**: ${reload.slice(0, 10).join('; ')}` : 'ok'}.`, '');
  }
  if (B) {
    const T = B.tests;
    L.push('## Stage B: one game year from the written start (scenarios/p8_start_year.json)', '');
    L.push(`Seed ${WARM.B_SEED}; finance, fiscal, population, investment and AI on (the unclaimed pseudo-nation is never an AI); harvest off; ledger "all" every week. In-game hurdle h = ${B.h.toFixed(4)} (per banking nation, private-capacity weighted).`, '');
    L.push('| test | result | detail |', '| --- | --- | --- |');
    L.push(`| B1 investment direction | ${T.B1.pass ? 'pass' : '**fail**'} | sites in types with ret ≤ h - 0.02: ${T.B1.low.join(' ') || 'none'}; unconstrained types with ret ≥ h + 0.04 and share ≥ 1% starting < 1% of capacity: ${T.B1.high.join(' ') || 'none'} |`);
    L.push(`| B2 jobs | ${T.B2.pass ? 'pass' : '**fail**'} | start ${pct(T.B2.start, 2)}; month ends ${T.B2.months.map((u) => pct(u, 1)).join(' ')} |`);
    L.push(`| B3 banks | ${T.B3.pass ? 'pass' : '**fail**'} | bank failures ${T.B3.failures}; nations under 45 or in Panic: ${T.B3.bad.join(' ') || 'none'} |`);
    L.push(`| B4 firms | ${T.B4.pass ? 'pass' : '**fail**'} | mothballed + closed ${pct(T.B4.closed, 2)} of private capacity |`);
    L.push(`| B5 budgets | ${T.B5.pass ? 'pass' : '**fail**'} | failing: ${T.B5.bad.join(' ') || 'none'} |`);
    L.push(`| B6 calm | ${T.B6.pass ? 'pass' : '**fail**'} | largest weekly bw step ${pct(T.B6.maxStep, 2)} (${T.B6.at ?? '-'}; limit ${pct(WARM.B6_STEP, 0)}); capacity-weighted |Δln bw| ${T.B6.lnMean.toFixed(4)} (≤ ${WARM.B6_LN}); head-weighted |Δwl| ${T.B6.wlMean.toFixed(3)} (≤ ${WARM.B6_WL}) |`);
    L.push('', '### Nations in the stage B year (own currency)', '', '| nation | playable | treasury week 0 | treasury week 51 | change ÷ revenue | revenue (year) | debt ÷ output start | end | bank conf | Panic | deposits | loans |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const x of B.nations) L.push(`| ${x.id} | ${x.playable ? 'yes' : 'no'} | ${x.t0.toFixed(0)} | ${x.t1.toFixed(0)} | ${x.rev > 0 ? ((x.t1 - x.t0) / x.rev).toFixed(3) : 'n/a'} | ${x.rev.toFixed(0)} | ${x.debt0.toFixed(3)} | ${x.debt1.toFixed(3)} | ${x.banking ? (x.conf ?? 0).toFixed(1) : 'no banks'} | ${x.panic ? 'yes' : 'no'} | ${x.deposits != null ? x.deposits.toFixed(0) : '-'} | ${x.loans != null ? x.loans.toFixed(0) : '-'} |`);
    L.push('', '### In-game returns and sites per type (stage B year)', '', '| type | capacity | share | ret | ret - h | private sites started (levels) |', '| --- | --- | --- | --- | --- | --- |');
    for (const t of B.types) if (t.cap > 0 || t.sites > 0) L.push(`| ${t.type} | ${t.cap.toFixed(2)} | ${pct(t.share, 2)} | ${Number.isFinite(t.ret) ? t.ret.toFixed(4) : 'n/a'} | ${Number.isFinite(t.ret) ? (t.ret - B.h).toFixed(4) : 'n/a'} | ${t.sites.toFixed(2)} |`);
    L.push('', '### Scenario output', '', '```', B.scenario.text.split('\n').filter((l) => /^\s*(\[PASS\]|\[FAIL\])|^RESULT|^week|^\s+st |^\s*\d+ \w{3} \d{4}/.test(l)).join('\n'), '```', '');
  }
  if (!run.converged) L.push(...OPEN_QUESTIONS);
  return L.join('\n');
}

async function writeTables(out, frTables) {
  for (const [name, rows] of Object.entries(frTables)) {
    const body = `{\n  "table": "${name}",\n  "schemaVersion": 1,\n  "generatedBy": "tools/warmup.js (specs/P10-employment.md s.11.3)",\n  "rows": [\n${rows.map((r) => '    ' + JSON.stringify(r)).join(',\n')}\n  ]\n}\n`;
    await writeFile(path.join(out, `${name}.json`), body);
  }
}

async function main() {
  const argv = process.argv.slice(2), opt = { years: WARM.YEARS, from: WARM.FROM, out: path.join(GAME, 'data/aurelith'), report: path.join(GAME, 'WARMUP-REPORT.md'), write: true, verify: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--years') opt.years = Number(argv[++i]);
    else if (a === '--from') opt.from = Number(argv[++i]);
    else if (a === '--out') opt.out = path.resolve(argv[++i]);
    else if (a === '--report') opt.report = path.resolve(argv[++i]);
    else if (a === '--no-write') opt.write = false;
    else if (a === '--staff-mult') opt.staffMult = Number(argv[++i]);
    else if (a === '--force') opt.force = true;
    else if (a === '--no-verify') opt.verify = false;
    else throw new Error(`warmup: unknown option ${a}`);
  }
  const t0 = Date.now();
  const run = await runWarmup({ years: opt.years, from: opt.from, staffMult: opt.staffMult ?? null, log: (s) => console.log(s) });
  let fr = null, reload = null, wrote = false, B = null;
  if (run.converged || (opt.force && !run.stopped)) {
    fr = freeze(run);
    if (opt.write) {
      await writeTables(opt.out, fr.tables);
      const mf = JSON.parse(await readFile(path.join(opt.out, 'manifest.json'), 'utf8'));
      mf.tables = [...mf.tables.filter((n) => !START_TABLES.includes(n)), ...START_TABLES];
      await writeFile(path.join(opt.out, 'manifest.json'), JSON.stringify(mf, null, 2) + '\n');
      wrote = true;
      const { tables } = await loadTables([pathToFileURL(path.join(GAME, 'data/tables/')), pathToFileURL(opt.out + path.sep)]);
      reload = reloadCheck(tables, fr.tables);
      if (opt.verify) {
        console.log('stage B: one game year from the written start ...');
        B = await stageB(opt.out);
        const T = B.tests;
        console.log(`stage B: ${B.pass ? 'PASS' : 'FAIL'} | ${Object.entries(T).map(([k, t]) => `${k} ${t.pass ? 'ok' : 'x'}`).join(', ')} | scenario ${B.scenario.pass ? 'PASS' : 'FAIL'}`);
        fr.tables.startMeta[0].verified = B.pass;
        await writeTables(opt.out, { startMeta: fr.tables.startMeta });
      }
    }
  }
  await writeFile(opt.report, reportOf(run, fr, wrote, reload, B, Date.now() - t0));
  console.log(`warmup: stage A ${run.converged ? 'passed' : run.stopped ? `STOPPED by a ledger break in year ${run.stopped.year}` : 'NOT passed'} after ${run.years} whole years; staff multiplier ${run.staff.mult}; report ${path.relative(GAME, opt.report)}${wrote ? '; start tables written' : ''}${reload?.length ? `; RELOAD MISMATCHES ${reload.length}` : ''}${B ? `; stage B ${B.pass ? 'passed' : 'FAILED'}` : ''}`);
  process.exitCode = run.converged && !(reload?.length) && (!B || B.pass) ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e.stack || String(e)); process.exitCode = 2; });
}
