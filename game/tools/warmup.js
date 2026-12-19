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
// investors' hurdle h_A (step 2, owner rule 1: placed in states whose own return clears h_A and staff exist; no building shrinks but by
// auto-downsize), opens new lines where a state imports the good (step 3, owner rule 2), moves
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
// Owner answers of 16 Dec 2026 to the third report's questions 1-8 (specs/P10-employment.md, top owner block): before
// stage A the seed is right-sized to its markets (rightSize, Q4); stage A runs every nation's budget by the AI Treasury
// desk and Cabinet card answers (Q7), the firms rule's mothballing (Q8) and the population stage's migration (Q3)
// (tools/stagea.js); the households' unmet need for a missing staple counts in rule 2's imports test (Q6); the pass
// test judges T1 per (nation, type) (Q5), T3 on capacity only (prices reported, Q1), T4 without a plot cap (shares
// reported, Q2) and T7 over the (nation, type)s at or above h_A (Q4).
// Owner answers of 16 Dec 2026 to the convergence round's E-H and the unclaimed lands (same block): mothballing is per
// level and a mothballed level reopens (reopenStep, E); service buildings' sales EMA is frozen into the start (J, kept
// as data); T1 counts a pair held by any growth gate as constrained (t1Wrong, G); the
// unclaimed lands' spending is capped at revenue with no borrowing (core/fiscal capToRevenue, bonds.weekly).
// Owner answers of 16 Dec 2026 to the market and investment audits: the reference oversupply rule (every building plans
// run 1; the glut rule and F are gone); K of a type's return = its OPEN levels (replaces I); the nation's return decides
// whether a type grows, the state's own return where (capacityStep, reopenStep; replaces the sells gate); mothballed
// levels reopen before new levels grow; the level limit is core's investment.levelLimit (limitOf).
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
import { createWorld, dateOf, makeBuilding, listServices, mothCap, openCap } from '../core/state.js';
import { harvestRow } from '../core/events/harvest.js';
import { reopenLevel } from '../core/finance/firms.js';
import { createLedger } from '../core/ledger.js';
import { PHASE2_CHECKS } from '../core/trade/checks.js';
import { recipeOf } from '../core/production.js';
import { labourParams, P10, DISSAVE as HH_DISSAVE } from '../core/labour/params.js';
import { profOf, needs, match, floorOf, linesOf, expectedWeek } from '../core/labour/market.js';
import { wageWeek } from '../core/households.js';
import { isRegionEnd, regionOf } from '../core/trade/traders.js';
import { parseVolume } from '../core/trade/overseas.js';
import { projectCost, hurdle, INVEST, levelLimit, SITE_OWN_FIELDS } from '../core/finance/investment.js';
import { loanRate, bankRateOf, BANK, BANKING, initFinance, bankBookRow } from '../core/finance/banks.js';
import { HOLDER } from '../core/money.js';
import { START_TABLES } from '../tables/schemas/index.js';
import { plotGood } from '../core/households.js';
import { archMixOf } from '../core/labour/plots.js';
import { hasArable } from '../core/map/land.js';
import { peasantHeadsOf } from './slot-rules.js';
import * as bonds from '../core/finance/bonds.js';
import { stageAInit, stageAStages, syncPeopleToHeads, topUpPools } from './stagea.js';
import { startMethodOf, stateTechs, withStartMethods } from './start-methods.js';
import { LedgerError } from '../core/ledger.js';
import { unmetStaple } from '../core/households.js';
import { initFiscal } from '../core/fiscal/index.js';
import { N_TAX, N_TAX_SLOTS, N_BAND, LINE, N_LINE, TAX, RATE, TAX_IDS, BAND_IDS, LINE_IDS } from '../core/fiscal/consts.js';
import { TARIFF_LAW_IDS } from '../core/trade/tariffs.js';
import { initPop } from '../core/pop/state.js';
import { createRng } from '../core/rng.js';
import { CEILING } from '../core/market/shortage.js';
import { fallbackBill } from '../core/finance/construction.js';
import { LAW_SCHOOL, PLACES_PER_LEVEL, CHILD_SHARE, eduStep } from '../core/progress/public.js';

const GAME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Tool constants (P8 s.6, P10 s.11). PROV where the spec says so. */
export const WARM = Object.freeze({
  SEED: 'warmup-1836', START_YEAR: 1776, YEARS: 60, FROM: 10, PASS_YEARS: 2,
  // DEPEASANTING s.1: the start is seeded (pops, plot land, capital) and not converged; stage A only settles prices, stocks, debts
  SETTLE_YEARS: 3, FARM_SHARE: 0.125, CAPITAL_FARM: 0.4, PEASANT_HEADS: 20000,
  ROOM_FULL: 0.96, ROOM_CAP: 0.02, PROFIT_WEEKS: 13, LOAN_WEEKS: 52,
  // P10 s.11.3 step 2 with the owner's rule 1 of 16 Dec 2026 (reference): monthly, per nation n and type t, ret_nt =
  // Σ_b 52 x mean13(π_b) ÷ Σ_b K_b x cost(t, s_b) over the type's buildings in n; g = clamp(GROW_K x (ret_nt - h_A), 0,
  // GROW_MAX); the growth g x Σ K_b is placed pro rata to capacity over the buildings of the states whose own return
  // ret_st >= h_A, with no mothballed level of the type left there (investment audit answers, 16 Dec 2026: replaces the
  // sells gate, month run >= GROW_RUN; K = open levels) and that have labour room, each at most its room (<= ROOM_CAP)
  // and its level limit. GROW_RUN is kept as data only (old reports). No building
  // shrinks by the step: a losing one loses capacity only by the game's auto-downsize (a level after six empty months)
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
  // s.11.1-11.2 pass test, with the owner's answers of 16 Dec 2026 (Q1: prices reported, PRICE_MOVE only reports the
  // cells that moved; Q2: plot shares reported, PLOT_MAX only reports the states over it; Q5: T1 per (nation, type),
  // UNCON_SHARE of the nation's private capacity; Q4: T7 over the (nation, type)s at or above h_A)
  T_GAP: 0.02, T1_DOWN: 0.01, T1_UP: 0.005, UNCON_FULL: 0.98, UNCON_SHARE: 0.005, T2_MEAN: 0.02, T2_MAX: 0.04,
  CAP_MOVE: 0.02, PRICE_MOVE: 0.03, UNEMP_LO: 0.02, UNEMP_HI: 0.08, UNEMP_STATE: 0.12, PLOT_MAX: 0.25,
  // owner Q4 (16 Dec 2026), a data step before stage A (rightSize): the seed world runs RIGHT_WEEKS weeks as stage A and
  // each market's demand is measured over the last RIGHT_MEASURE of them; a market whose buildings would run under
  // INVEST.SELLS_RUN at full output ("does not sell") is cut to its demand
  RIGHT_WEEKS: 26, RIGHT_MEASURE: 13,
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
  // cash above HOARD_WEEKS of its weekly cash income at DISSAVE a week (the game's own rule since REVIEW-MONEY-FLOW Q4 (a))
  HOARD_WEEKS: HH_DISSAVE.weeks, DISSAVE: HH_DISSAVE.rate,
  MOVE_COTTAGERS: true,
  // fitStart: the share of a profession's workers the start buildings may need, the most a building grows, the whole level that may
  // overshoot the offer, and the Engel order of the rounding
  FIT_FILL: 0.95, FIT_UP: 1.5, FIT_OVER: 0.10, FIT_ORDER: ['farm', 'fishery', 'garment', 'timbercamp', 'coalmine'],
  MEASURE_FROM: 8, MEASURE_END: 34,
  SIZE_WEEKS: 52, SIZE_MEASURE: 8, SIZE_MIN: 0.1, SIZE_ROUNDS: 6, SIZE_ROUND: 0,
  // COLLAPSE-STAGE2: balanceSupply's rounds before stage A; at the freeze, the rounds and weeks of the game year that measures the building sites' orders
  BAL_ROUNDS: 6, BUILD_ROUNDS: 2, BUILD_WEEKS: 52, GAME_SEED: '1', FREIGHT: ['haulage', 'shipping'],
  SETTLE_MULT: 1, FREE_PROFS: ['servants', 'merchants', 'professionals'],
  MOVE_PROFS: ['hands', 'farmers', 'operatives', 'mechanics', 'bookkeepers', 'merchants', 'professionals'],
  STAFF_PROFS: ['hands', 'farmers', 'operatives', 'mechanics', 'bookkeepers', 'bureaucrats'],
  // stages off in stage A and the budgets (owner rule 4 of 16 Dec 2026): tools/stagea.js
});
const sig = (x) => (Number.isFinite(x) ? Number(x.toPrecision(WARM.SIG)) : x);
const mk = (name, rows) => Object.freeze({ table: name, schemaVersion: 1, rows, index: new Map(rows.map((r, i) => [r.id, i])) });
const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
const pct = (x, d = 1) => (Number.isFinite(x) ? `${(100 * x).toFixed(d)}%` : 'n/a');
const isPublicType = (tables, type) => tables.buildings.rows[tables.buildings.index.get(type)]?.public === true;

/**
 * limitOf(tables, bd, buildings?) -> the most levels building bd may have (Infinity when unlimited). With the world's
 * buildings given, a shared slot (arable, subtropical) is net of the other buildings of the state that use it. The rule
 * lives in core since the investment audit (B3, 16 Dec 2026): investment.levelLimit, used by the game's candidates too.
 */
export const limitOf = levelLimit;

/**
 * stageTables(tables, staffMult) -> the stage A tables: seed buildings as startBuildings, states hhCash and nations
 * ownersCash from seedMoney, heads from states `people` (startHouseholds heads only), startMeta { staffMult }; no
 * frozen start tables (so rural flags and plot land come from the seed heads, P10 s.8.1).
 */
/**
 * seedPeople(tables) -> { states: rows with `people` re-mixed, startStates } (DEPEASANTING s.1; design/economy-arc.md: the
 * 1836 start is pre-industrial, 20M peasants a state on average spread by arable land): each state's peasants are its share
 * of PEASANT_HEADS x states by arable land (tools/slot-rules.js peasantHeadsOf); its other
 * people are the seed's (all but its peasants): Farm laborers FARM_SHARE of the seed's people (the capital CAPITAL_FARM x),
 * the owners as seeded, the rest the town and middle professions in the seed's own proportions. Each state with peasants
 * gets plot land P0 = c x its start peasant workers (workers = heads x PART; c, the plot crowding, per archetype).
 */
export function seedPeople(tables) {
  const LP = labourParams(tables), rows = tables.states.rows;
  const tot = (r) => Object.values(r.people ?? {}).reduce((a, x) => a + x, 0);
  const startStates = [], heads = peasantHeadsOf(rows, WARM.PEASANT_HEADS);
  const states = rows.map((r, s) => {
    const T = tot(r), cap = r.capital === true || r.kind === 'capital', mix = archMixOf(tables, s);
    if (!mix || !(T > 0)) return r;
    const peas = heads[s], T0 = T - (r.people.cottagers ?? 0), farm = Math.min(T0, WARM.FARM_SHARE * (cap ? WARM.CAPITAL_FARM : 1) * T);
    const keep = ['proprietors', 'gentry'];                      // the owners' heads stay as seeded
    const others = Object.entries(r.people).filter(([p]) => p !== 'cottagers' && !keep.includes(p));
    const kept = keep.reduce((a, p) => a + (r.people[p] ?? 0), 0);
    const oT = others.reduce((a, [, x]) => a + x, 0), R = Math.max(0, T0 - farm - kept);
    const people = { cottagers: peas };
    for (const p of keep) if (r.people[p] != null) people[p] = r.people[p];
    for (const [p, x] of others) people[p] = oT > 0 ? R * x / oT : R / others.length;
    people.hands = (people.hands ?? 0) + farm;                     // the farm labour is Laborers since 18 Dec 2026
    startStates.push({ id: r.id, rural: peas > 0, plotP0: mix.c * peas * LP.PART[LP.co] });
    return { ...r, people };
  });
  return { states, startStates };
}

/**
 * refreshPlots(tables) -> tables: plot land P0 = c x the state's peasant workers, read from the people the start has NOW
 * (DEPEASANTING s.1 defines c as P0 over the start's peasants). seedPeople sets it from the seed's peasants; the
 * sizing steps (sizeToRun) then move the staff of cut buildings onto the plots, so the seeded P0 left those states'
 * peasants at several times their plot places (Elelard 355%). Called after the sizing, before stage A.
 */
export function refreshPlots(tables) {
  const LP = labourParams(tables), byId = new Map(tables.startStates.rows.map((r) => [r.id, r]));
  tables.states.rows.forEach((r, s) => {
    const mix = archMixOf(tables, s), peas = r.people?.cottagers ?? 0;
    if (!mix || !(peas > 0)) return;
    byId.set(r.id, { ...(byId.get(r.id) ?? { id: r.id }), rural: true, plotP0: mix.c * peas * LP.PART[LP.co] });
  });
  return { ...tables, startStates: mk('startStates', [...byId.values()]) };
}

/**
 * fitStart(tables, log) -> tables (DEPEASANTING s.1, calibrating the start, no game rule): per state the private start
 * buildings are sized to the seeded workforce. Each profession of WARM.STAFF_PROFS offers FIT_FILL of its workers
 * (supply x PART is the world's labour supply) less what the public buildings need; the buildings' levels are scaled
 * (a damped fixed point on the ratio offer / need of the professions each staffs, FIT_UP at most) and then rounded to whole levels
 * in the Engel order (food, clothing, fuel, then the rest): each building takes the whole level that keeps the state's
 * staff need inside the offer, and a building whose first level fits is never left out (a level over by less than
 * FIT_OVER of the offer is allowed). Needs seedPeople's mix already in `tables`.
 */
export function fitStart(tables, log = () => {}, template = null, templateMult = 1, up = WARM.FIT_UP) {
  if (template) tables = { ...tables, startBuildings: mk('startBuildings', withStartMethods(tables, template)) };
  const world = createWorld(tables, { startYear: WARM.START_YEAR });
  const LP = labourParams(tables), nP = LP.nP, nS = world.dims.nStates;
  const ps = WARM.STAFF_PROFS.map((id) => LP.ids.indexOf(id)).filter((p) => p >= 0), isP = new Set(ps);
  const rowOf = new Map(tables.startBuildings.rows.map((r) => [r.id, r]));
  const out = new Map(), by = Array.from({ length: nS }, () => []);
  for (const bd of world.buildings) { if (!bd.plot && rowOf.has(bd.id)) by[bd.state].push(bd); }
  const rank = (t) => { const i = WARM.FIT_ORDER.indexOf(t); return i < 0 ? WARM.FIT_ORDER.length : i; };
  let before = 0, after = 0;
  for (let s = 0; s < nS; s++) {
    const offer = new Float64Array(nP), pub = new Float64Array(nP);
    for (const p of ps) offer[p] = WARM.FIT_FILL * world.labour.supply[s * nP + p];
    const bs = [];
    for (const bd of by[s]) {
      const row = rowOf.get(bd.id), lv = row.levels ?? row.jobs ?? 1, a = new Float64Array(nP);
      const base = lv * templateMult / (tables.startMeta?.rows?.[0]?.staffMult ?? 1);   // the template's levels in this start's level size
      for (const x of recipeOf(tables, bd).staff) { const p = profOf(LP, x.prof); if (isP.has(p)) a[p] += x.perCap * bd.capacity / Math.max(1e-9, lv); }
      if (isPublicType(tables, bd.type) || bd.type === 'railway') { for (const p of ps) offer[p] -= a[p] * lv; out.set(bd.id, lv); continue; }
      bs.push({ bd, row, lv, a, x: base, base });
    }
    for (const p of ps) offer[p] = Math.max(0, offer[p]);
    for (let it = 0; it < 12; it++) {
      const need = new Float64Array(nP);
      for (const b of bs) for (const p of ps) need[p] += b.a[p] * b.x;
      for (const b of bs) {
        let w = 0, g = 0;
        for (const p of ps) if (b.a[p] > 0) { const r = need[p] > 0 ? offer[p] / need[p] : 1; w += b.a[p]; g += b.a[p] * Math.log(Math.max(0.05, r)); }
        if (w > 0) b.x = Math.min(up * b.base, b.x * Math.exp(0.7 * g / w));
      }
    }
    // whole levels: the nearest level to each building's fitted size, then (Engel order) levels are added while every
    // profession it staffs is under the offer, and taken off (last in the order first) while a profession is over it by FIT_OVER
    bs.sort((m, n) => rank(m.row.type) - rank(n.row.type) || m.row.id.localeCompare(n.row.id));
    for (const b of bs) b.n = Math.round(b.x);
    const used = new Float64Array(nP);
    const add = (b, k) => { b.n += k; for (const p of ps) used[p] += k * b.a[p]; };
    for (const b of bs) for (const p of ps) used[p] += b.a[p] * b.n;
    for (let i = bs.length - 1; i >= 0; i--) { const b = bs[i]; while (b.n > 0 && ps.some((p) => b.a[p] > 0 && used[p] > offer[p] * (1 + WARM.FIT_OVER) + 1e-9)) add(b, -1); }
    for (const b of bs) while (b.n < Math.ceil(b.x) && ps.every((p) => b.a[p] === 0 || used[p] + b.a[p] <= offer[p] * (1 + WARM.FIT_OVER) + 1e-9)) add(b, 1);
    for (const b of bs) { out.set(b.bd.id, b.n); before += b.base; after += b.n; }
  }
  const sb = tables.startBuildings.rows.filter((r) => out.get(r.id) !== 0).map((r) => {
    const n = out.get(r.id);
    return n === undefined ? r : { ...r, levels: n, ...(typeof r.built === 'number' ? { built: n } : {}) };
  });
  log(`fit start (DEPEASANTING s.1): private levels ${before.toFixed(0)} -> ${after} (whole levels, staff need within ${WARM.FIT_FILL * 100}% of the seeded workers)`);
  return { ...tables, startBuildings: mk('startBuildings', sb) };
}

/**
 * jobsMeasure(tables, hash, weeks) -> Float64 employed workers per (state, profession): the start world of `tables` run
 * `weeks` weeks as stage A starts (settle: no mothballing), the mean over the last RIGHT_MEASURE weeks.
 */
function jobsMeasure(tables, hash, weeks = WARM.RIGHT_WEEKS) {
  const { sim, world, stages } = stageASim(tables, hash, true);
  const emp = new Float64Array(world.households.employed.length);
  for (let w = 0; w < weeks; w++) {
    primeWeek(world, w); runWeek(sim, { stages }); afterFirstWeek(world, tables);
    if (w >= weeks - WARM.RIGHT_MEASURE) for (let i = 0; i < emp.length; i++) emp[i] += world.households.employed[i] / WARM.RIGHT_MEASURE;
  }
  return { emp, supply: Float64Array.from(world.labour.supply), world };
}

/**
 * seedJobs(tables, hash, log) -> tables: the seeded people of the professions no start building staffs (servants, merchants,
 * professionals) are cut to the jobs their market gives (measured on the fitted start, RIGHT_WEEKS weeks): the heads
 * without a job there join the staffed professions of their state, in proportion to what the fitted buildings need of each.
 * A seeding step (the people are seeded, not converged); the peasants and the nation's shares are untouched.
 */
export function seedJobs(tables, hash, log = () => {}) {
  const LP = labourParams(tables), nP = LP.nP, nS = tables.states.rows.length;
  const J = jobsMeasure(tables, hash), world = J.world;
  const ps = WARM.STAFF_PROFS.map((id) => LP.ids.indexOf(id)).filter((p) => p >= 0);
  const free = WARM.FREE_PROFS.map((id) => LP.ids.indexOf(id)).filter((p) => p >= 0);
  const need = new Float64Array(nS * nP);
  for (const bd of world.buildings) { if (bd.plot) continue; for (const x of recipeOf(tables, bd).staff) { const p = profOf(LP, x.prof); if (ps.includes(p)) need[bd.state * nP + p] += x.perCap * bd.capacity; } }
  const heads = new Map(tables.startHouseholds.rows.map((r) => [r.id, r.heads]));
  let moved = 0;
  const people = tables.states.rows.map((r, s) => {
    const pp = { ...r.people };
    let freed = 0;
    for (const p of free) {
      const id = LP.ids[p], h = pp[id] ?? 0, sup = J.supply[s * nP + p];
      if (!(h > 0) || !(sup > 0)) continue;
      const keep = Math.min(1, J.emp[s * nP + p] / (WARM.FIT_FILL * sup));
      pp[id] = h * keep; freed += h * (1 - keep);
    }
    let tn = 0; for (const p of ps) tn += need[s * nP + p];
    if (freed > 0) {
      for (const p of ps) { const id = LP.ids[p]; pp[id] = (pp[id] ?? 0) + (tn > 0 ? freed * need[s * nP + p] / tn : freed / ps.length); }
      moved += freed;
    }
    for (const [id, h] of Object.entries(pp)) heads.set(`${r.id}:${id}`, h);
    return { ...r, people: pp };
  });
  log(`seed jobs: ${moved.toFixed(0)} heads of ${WARM.FREE_PROFS.join(', ')} without a job moved to the staffed professions`);
  return { ...tables, states: mk('states', people), startHouseholds: mk('startHouseholds', [...heads].map(([id, h]) => ({ id, heads: h }))) };
}

/**
 * sizeToRun(tables, hash, log) -> tables (DEPEASANTING s.1, calibrating the start, no game rule): the settled start world
 * (stage A as it starts, settle mode) runs SIZE_WEEKS weeks; a private goods building that ends it at a loss (output
 * oversupplied: it sells for less than it costs) is cut to whole levels round(levels x revenue / cost), at least one level for the type's best-running building. The staff it no longer needs (workers
 * per level x levels cut, in heads of each profession) become peasants in the same state: the people are seeded, so the
 * unneeded workers are seeded on the family plots. Repeats
 * SIZE_ROUNDS times (the first cut changes the prices).
 */
export function sizeToRun(tables, hash, log = () => {}) {
  const LP = labourParams(tables), nP = LP.nP;
  const ps = WARM.STAFF_PROFS.map((id) => LP.ids.indexOf(id)).filter((p) => p >= 0);
  for (let round = 0; round < WARM.SIZE_ROUNDS; round++) {
    const { sim, world, stages } = stageASim(tables, hash, true);
    const runs = new Map(), prof = new Map(), revs = new Map();
    for (let w = 0; w < WARM.SIZE_WEEKS; w++) {
      primeWeek(world, w); runWeek(sim, { stages }); afterFirstWeek(world, tables);
      if (w >= WARM.SIZE_WEEKS - WARM.SIZE_MEASURE) for (const bd of world.buildings) if (!bd.plot) { runs.set(bd.id, (runs.get(bd.id) ?? 0) + bd.run / WARM.SIZE_MEASURE); prof.set(bd.id, (prof.get(bd.id) ?? 0) + bd.acct.profit / WARM.SIZE_MEASURE); revs.set(bd.id, (revs.get(bd.id) ?? 0) + (bd.acct.revenue ?? 0) / WARM.SIZE_MEASURE); }
    }
    const rowOf = new Map(tables.startBuildings.rows.map((r) => [r.id, r]));
    const cand = world.buildings.filter((bd) => !bd.plot && rowOf.has(bd.id) && bd.type !== 'railway' && !isPublicType(tables, bd.type));
    if (process.env.SIZE_DEBUG) { const o = {}; for (const bd of cand) { const e = (o[bd.type] ??= { n: 0, r: 0 }); e.n++; e.r += runs.get(bd.id) ?? 1; e.p = (e.p ?? 0) + (prof.get(bd.id) ?? 0); e.v = (e.v ?? 0) + (revs.get(bd.id) ?? 0); } console.log('runs', Object.entries(o).map(([k, e]) => `${k} ${(e.r / e.n).toFixed(2)}/p${e.p.toFixed(0)}/r${e.v.toFixed(0)}`).join(' ')); }
    const best = new Map();
    for (const bd of cand) { const r = (revs.get(bd.id) ?? 0) - (prof.get(bd.id) ?? 0) > 0 ? (revs.get(bd.id) ?? 0) / ((revs.get(bd.id) ?? 0) - (prof.get(bd.id) ?? 0)) : 1; if (!best.has(bd.type) || r > best.get(bd.type).r) best.set(bd.type, { id: bd.id, r }); }
    const newLv = new Map(), freed = new Float64Array(world.dims.nStates * nP);
    let cutLv = 0;
    for (const bd of cand) {
      const row = rowOf.get(bd.id), lv = row.levels ?? row.jobs ?? 1;
      if (!(lv > 0) || !Array.isArray(bd.emp)) continue;
      const x = expectedWeek(world, tables, bd, linesOf(tables, LP, bd), bd.wage);   // what the game's start reads: its first loss week is expected revenue under cost
      if (!(x.rev < x.cost)) continue;
      const r = Math.max(WARM.SIZE_MIN, x.rev / x.cost);   // the output sells at its price for about this share of its cost
      let n = Math.floor(lv * r + WARM.SIZE_ROUND);
      if (n < 1 && best.get(bd.type)?.id === bd.id) n = 1;
      if (n >= lv) continue;
      newLv.set(bd.id, n); cutLv += lv - n;
      for (const x of recipeOf(tables, bd).staff) { const p = profOf(LP, x.prof); if (ps.includes(p)) freed[bd.state * nP + p] += x.perCap * bd.capacity / lv * (lv - n); }
    }
    if (newLv.size === 0) { log(`size to run (round ${round + 1}): no building with expected revenue under cost`); break; }
    const sb = tables.startBuildings.rows.map((r) => {
      const n = newLv.get(r.id);
      return n === undefined ? r : { ...r, levels: n, ...(typeof r.built === 'number' ? { built: n } : {}) };
    }).filter((r) => r.levels !== 0);
    const heads = new Map(tables.startHouseholds.rows.map((r) => [r.id, r.heads]));
    let toPeasants = 0;
    const people = tables.states.rows.map((r, s) => {
      const pp = { ...r.people };
      if (pp.cottagers == null) return r;
      for (const p of ps) {
        const id = LP.ids[p], f = Math.min(pp[id] ?? 0, freed[s * nP + p] / LP.PART[p]);
        if (!(f > 0)) continue;
        pp[id] -= f; pp.cottagers += f; toPeasants += f;
      }
      for (const [id, h] of Object.entries(pp)) heads.set(`${r.id}:${id}`, h);
      return { ...r, people: pp };
    });
    log(`size to run (round ${round + 1}): ${newLv.size} buildings cut, ${cutLv.toFixed(0)} levels off; ${toPeasants.toFixed(0)} heads of staff moved to peasants`);
    tables = { ...tables, startBuildings: mk('startBuildings', sb), states: mk('states', people), startHouseholds: mk('startHouseholds', [...heads].map(([id, h]) => ({ id, heads: h }))) };
  }
  return tables;
}

// ---- Collapse stage 2 (docs/ledger/COLLAPSE-STAGE2.md): the start's industries are sized together ----------------------

/** makersOf(tables) -> Map good index -> [{ type, method, recipe }]: the private types whose start method's main output is the good. */
function makersOf(tables) {
  const out = new Map();
  for (const t of lineTypes(tables)) {
    const it = t.recipe.outputs[0]?.item;
    if (!it || it.kind !== 'good') continue;
    if (!out.has(it.idx)) out.set(it.idx, []);
    out.get(it.idx).push(t);
  }
  return out;
}

/**
 * constructionGoods(tables) -> Set of good indexes (COLLAPSE-STAGE2 target 1): every good in the build bill of a type that
 * can be built at the start (buildings row start: true, build.materials) or in the fallback crews' bill, and every good
 * needed, directly or through other inputs, to make one (inputs and running goods of the start methods that make it).
 */
export function constructionGoods(tables) {
  const gi = tables.goods.index, set = new Set();
  for (const b of tables.buildings.rows) if (b.start === true) for (const m of b.build?.materials ?? []) if (gi.has(m.good)) set.add(gi.get(m.good));
  for (const m of fallbackBill(tables)) set.add(m.g);
  const makers = makersOf(tables), todo = [...set];
  while (todo.length) {
    const g = todo.pop();
    for (const t of makers.get(g) ?? []) for (const rc of t.all) for (const x of [...rc.inputs, ...rc.runGoods]) {
      if (x.item.kind === 'good' && !set.has(x.item.idx)) { set.add(x.item.idx); todo.push(x.item.idx); }
    }
  }
  return set;
}

/**
 * week0Check(tables) -> [{ good, state, price, base }] (COLLAPSE-STAGE2 targets 1 and 4): the (construction good, state)
 * markets that open a new game at the price ceiling. `tables` hold the start tables; the world is made as the game makes
 * it (createWorld, 1836), so the prices and base prices are the ones week 0 shows. [] = the start passes.
 */
export function week0Check(tables) {
  const world = createWorld(tables, { startYear: 1836 }), nG = world.dims.nGoods, nS = world.dims.nStates, m = world.markets, out = [];
  for (const g of [...constructionGoods(tables)].sort((a, b) => a - b)) for (let s = 0; s < nS; s++) {
    const i = s * nG + g;
    if (m.base[i] > 0 && m.price[i] >= CEILING * m.base[i] * (1 - 1e-9)) out.push({ good: tables.goods.rows[g].id, state: tables.states.rows[s].id, price: m.price[i], base: m.base[i] });
  }
  return out;
}

/**
 * schoolNeed(tables, world, s, heads) -> school levels state s needs (target 3): its Education law's share of its
 * children in places, LAW_SCHOOL[step] x CHILD_SHARE x heads (thousands) ÷ PLACES_PER_LEVEL (core/progress/public.js).
 */
export function schoolNeed(world, s, heads) {
  const step = Math.max(0, Math.min(LAW_SCHOOL.length - 1, eduStep(world, world.states.nation[s]) ?? 0));
  return LAW_SCHOOL[step] * CHILD_SHARE * heads / PLACES_PER_LEVEL;
}

/** withHouseholds(stages, fn) -> the stage list with fn(ctx) run after the households stage (the week's scratch is still there). */
const withHouseholds = (stages, fn) => stages.map((s) => (s.id === 'households' ? { ...s, run: (ctx) => { s.run(ctx); fn(ctx); } } : s));

/**
 * demandOf(sim, stages, weeks, measure, each) -> { hh, exp, imp, sites, plots, ceil, weeks }: the sim runs `weeks` weeks; over the
 * last `measure` of them, a week's mean of the households' goods orders per (state, good) (the households stage's own
 * order plan, in units at the normal price: x price / base), the goods sold to (exp) and bought from (imp) the overseas regions per good, and the mean number of
 * states with each good at the price ceiling; plots: what the family plots offer for sale (made less eaten) per (state,
 * good). sites: per (state, good), a week's share of the build bills of the sites
 * started in the run (materials, and the fallback crews' bill for every crew week: the construction sector uses the same
 * bill per construction point) ÷ weeks; 0 without investment (stage A). each(world, w): the caller's per-week settings.
 */
function demandOf(sim, stages, weeks, measure, each = null) {
  const world = sim.world, tables = sim.tables, nS = world.dims.nStates, nG = world.dims.nGoods;
  const LP = labourParams(tables), nP = LP.nP;
  const hh = new Float64Array(nS * nG), exp = new Float64Array(nG), imp = new Float64Array(nG), sites = new Float64Array(nS * nG), ceil = new Float64Array(nG);
  const plots = new Float64Array(nS * nG), gPlot = plotGood(tables);
  const nK = world.services.demand.length / nS, svc = new Float64Array(nS * nK);
  let on = false;
  const st = withHouseholds(stages, (ctx) => {
    const q = ctx.scratch?.hh?.qG;
    if (!on || !q) return;
    // units at the normal price: households spend a budget on a good (the book's want, qty x bid / p), so an order placed
    // at a short market's high price is the shortage already cleared; read at that price, demand always equals supply
    const m = world.markets;
    for (let s = 0; s < nS; s++) for (let g = 0; g < nG; g++) {
      const i = s * nG + g, k = m.base[i] > 0 && m.price[i] > 0 ? m.price[i] / m.base[i] : 1;
      let x = 0; for (let p = 0; p < nP; p++) x += q[(s * nP + p) * nG + g];
      hh[i] += x * k / measure;
    }
  });
  const seen = new Set(world.sites ?? []), fb = fallbackBill(tables), gi = tables.goods.index;
  for (let w = 0; w < weeks; w++) {
    on = w >= weeks - measure;
    if (each) each(world, w);
    runWeek(sim, { stages: st });
    if (each) afterFirstWeek(world, tables);
    for (const site of world.sites ?? []) {
      if (seen.has(site)) continue;
      seen.add(site);
      for (const [id, q] of Object.entries(site.mat ?? {})) if (gi.has(id)) sites[site.state * nG + gi.get(id)] += q / weeks;
      for (const m of fb) sites[site.state * nG + m.g] += m.q * (site.crewWeeks ?? 0) / weeks;
    }
    if (!on) continue;
    const o = world.continent?.overseas, m = world.markets;
    for (let i = 0; i < svc.length; i++) svc[i] += world.services.demand[i] / measure;
    if (gPlot >= 0) for (const bd of world.buildings) if (bd.plot) plots[bd.state * nG + gPlot] += Math.max(0, (bd.acct.made ?? 0) - (bd.acct.eaten ?? 0)) / measure;
    if (o?.wkSold) for (let i = 0; i < o.wkSold.length; i++) { exp[i % nG] += o.wkSold[i] / measure; imp[i % nG] += (o.wkBought?.[i] ?? 0) / measure; }
    for (let i = 0; i < m.price.length; i++) if (m.base[i] > 0 && m.price[i] >= CEILING * m.base[i] * (1 - 1e-9)) ceil[i % nG] += 1 / measure;
  }
  return { hh, exp, imp, sites, plots, svc, ceil, weeks };
}

/**
 * supplyPlan(tables, D, opts) -> { adds, heads, left, rows } (COLLAPSE-STAGE2, the sizing rule; a calibration of the
 * start, no game rule). `tables` hold the start buildings (startBuildings rows) and D the measured orders of everyone
 * who is not a building (demandOf: households hh and building sites per state, overseas sales less overseas purchases
 * for the continent). For each good of opts.goods:
 *   required = Σ the buildings' inputs and running goods at full run (exact: recipe x levels) + D
 *   made     = Σ the buildings' outputs at full run (yield and output modifiers in) + what the family plots sell (measured)
 * While required exceeds made, one whole level of a type that makes the good (start method, makersOf) is added in the
 * state that is shortest of it (its own required less its own made; states of a nation short of it before the others),
 * that has room under its level limit (investment.levelLimit: deposits, slots, people) and peasants to staff it: the
 * level's workers ÷ PART ÷ FIT_FILL heads per profession leave the state's peasants (opts.cott / opts.pop: peasant and
 * all heads per state; the start's 1M peasants a state, design/economy-arc.md, are restored after the chain, start-staff).
 * An added level raises its own inputs' required, so the goods are passed over until a whole pass adds nothing (the
 * Leontief fixed point). left: goods still short (no maker, no room or no peasants). Whole levels only.
 */
export function supplyPlan(tables, D, { goods, cott, pop, extra = null, households = true, log = () => {} }) {
  const world = createWorld(tables, { startYear: WARM.START_YEAR });
  const LP = labourParams(tables), nP = LP.nP, nS = world.dims.nStates, nG = world.dims.nGoods, nat = world.states.nation, nN = world.dims.nNations;
  const makers = makersOf(tables);
  const need = new Float64Array(nS * nG), made = new Float64Array(nS * nG);
  const flows = (bd, r, k) => {     // k levels of bd: + its inputs and running goods, + its outputs
    const s = bd.state;
    for (const x of [...r.inputs, ...r.runGoods]) if (x.item.kind === 'good') need[s * nG + x.item.idx] += k * x.perCap;
    for (const o of r.outputs) {
      if (o.item.kind !== 'good') continue;
      let q = o.perCap * (world.mods?.output?.[s * nG + o.item.idx] ?? 1);
      if (r.yieldApplies) q *= world.states.fertility?.[s] ?? 1;
      made[s * nG + o.item.idx] += k * q;
    }
  };
  for (const bd of world.buildings) if (!bd.plot) flows(bd, recipeOf(tables, bd), bd.capacity);
  // the family plots sell what their families do not eat: supply that shrinks with the peasants who leave (below)
  for (let i = 0; i < need.length; i++) { need[i] += D.sites[i] + (extra ? extra[i] : 0); made[i] += D.plots?.[i] ?? 0; }
  const hhOn = (on) => { for (let i = 0; i < need.length; i++) need[i] += on * D.hh[i]; };
  const left = Float64Array.from(cott);
  const heads = new Float64Array(nS * nP), adds = new Map();
  const staffOf = (r) => {          // heads per profession one level takes from the peasants
    const h = new Float64Array(nP);
    for (const x of r.staff) { const p = profOf(LP, x.prof); if (p >= 0 && LP.PART[p] > 0) h[p] += x.perCap / LP.PART[p] / WARM.FIT_FILL; }
    return h;
  };
  const short = (g) => { let a = (D.exp[g] ?? 0) - (D.imp[g] ?? 0); for (let s = 0; s < nS; s++) a += need[s * nG + g] - made[s * nG + g]; return a; };
  // freight first (haulage, shipping: a service is made and used in its own state): the traders' and the buildings' measured
  // orders against the full-run output of the state's yards and ports; without freight no good reaches its buyers
  const svcIds = listServices(tables).map((x) => x.id), nK = svcIds.length, svcAdd = new Map();
  if (D.svc) for (const t of lineTypes(tables)) {
    const it = t.recipe.outputs[0]?.item;
    if (!it || it.kind !== 'service' || !WARM.FREIGHT.includes(svcIds[it.idx])) continue;
    for (let s = 0; s < nS; s++) {
      const old = world.buildings.find((bd) => bd.state === s && bd.type === t.type && !bd.plot);
      const r = old ? recipeOf(tables, old) : t.at(s).recipe, q = r.outputs[0].perCap, h = staffOf(r), n = nat[s];
      let hs = 0; for (let p = 0; p < nP; p++) hs += h[p];
      let have = (old?.capacity ?? 0) * q;
      for (let guard = 0; guard < 500 && D.svc[s * nK + it.idx] - have > 0.5 * q; guard++) {
        const bd = old ?? world.buildings.find((x) => x.state === s && x.type === t.type && !x.plot) ?? { type: t.type, state: s, capacity: 0, plot: false };
        if (!(limitOf(tables, bd, world.buildings) - bd.capacity >= 1 - 1e-6)) break;
        if (hs > left[s]) break;
        let rec = world.buildings.find((x) => x.state === s && x.type === t.type && !x.plot);
        if (!rec) { rec = makeBuilding(tables, { id: `${tables.states.rows[s].id}:${t.type}`, type: t.type, state: s, capacity: 0, method: t.at(s).method }); world.buildings.push(rec); }
        rec.capacity += 1; flows(rec, r, 1); have += q;
        for (let p = 0; p < nP; p++) heads[s * nP + p] += h[p];
        if (D.plots && cott[s] > 0) for (let k = 0; k < nG; k++) made[s * nG + k] -= D.plots[s * nG + k] * hs / cott[s];
        left[s] -= hs;
        const a = adds.get(rec.id) ?? { id: rec.id, state: s, type: rec.type, method: old ? null : rec.method, add: 0, isNew: !old };
        a.add += 1; adds.set(rec.id, a);
      }
    }
  }
  const list = [...goods].sort((a, b) => a - b), stuck = new Map();
  // two tiers, for when the peasants run out: first what the buildings and the sites need of each other, then the households' orders too
  for (const tier of households ? [0, 1] : [0]) {
  if (tier) hhOn(1);
  for (let pass = 0; pass < 40; pass++) {
    let added = 0;
    for (const g of list) {
      const ms = makers.get(g);
      if (!ms) { if (short(g) > 1e-9) stuck.set(g, 'no start building makes it'); continue; }
      for (let guard = 0; guard < 2000; guard++) {
        const sh = short(g);
        if (!(sh > 1e-6)) { stuck.delete(g); break; }
        const defN = new Float64Array(nN);
        for (let s = 0; s < nS; s++) defN[nat[s]] += need[s * nG + g] - made[s * nG + g];
        let best = null, why = 'no room under the level limits';
        for (const t of ms) for (let s = 0; s < nS; s++) {
          const old = world.buildings.find((bd) => bd.state === s && bd.type === t.type && !bd.plot);
          const bd = old ?? { type: t.type, state: s, capacity: 0, plot: false, method: t.at(s).method };
          const lim = limitOf(tables, bd, world.buildings);
          if (!(lim - bd.capacity >= 1 - 1e-6)) continue;
          const r = old ? recipeOf(tables, old) : t.at(s).recipe, h = staffOf(r), n = nat[s];
          let hs = 0; for (let p = 0; p < nP; p++) hs += h[p];
          if (hs > left[s]) { why = 'no peasants left in the state'; continue; }
          const d = need[s * nG + g] - made[s * nG + g];
          const key = [d > 1e-9 ? 1 : 0, defN[n] > 1e-9 ? 1 : 0, d];
          if (!best || key[0] > best.key[0] || (key[0] === best.key[0] && (key[1] > best.key[1] || (key[1] === best.key[1] && key[2] > best.key[2])))) best = { t, s, old, r, h, hs, key };
        }
        if (!best) { stuck.set(g, why); break; }
        let bd = best.old;
        if (!bd) {
          bd = makeBuilding(tables, { id: `${tables.states.rows[best.s].id}:${best.t.type}`, type: best.t.type, state: best.s, capacity: 0, method: best.t.at(best.s).method });
          world.buildings.push(bd);
        }
        bd.capacity += 1;
        flows(bd, best.r, 1);
        for (let p = 0; p < nP; p++) heads[best.s * nP + p] += best.h[p];
        if (D.plots && cott[best.s] > 0) for (let k = 0; k < nG; k++) made[best.s * nG + k] -= D.plots[best.s * nG + k] * best.hs / cott[best.s];
        left[best.s] -= best.hs;
        const a = adds.get(bd.id) ?? { id: bd.id, state: best.s, type: bd.type, method: best.old ? null : best.t.at(best.s).method, add: 0, isNew: !best.old };
        a.add += 1; adds.set(bd.id, a); added++;
      }
    }
    if (!added) break;
  }
  }
  const gid = (g) => tables.goods.rows[g].id;
  const rows = list.map((g) => { let n = 0, m = 0; for (let s = 0; s < nS; s++) { n += need[s * nG + g]; m += made[s * nG + g]; } return { good: gid(g), required: n + (D.exp[g] ?? 0), made: m, bought: D.imp[g] ?? 0, stuck: stuck.get(g) ?? null }; });
  const byType = new Map();
  for (const a of adds.values()) byType.set(a.type, (byType.get(a.type) ?? 0) + a.add);
  log(`  levels added: ${[...byType].map(([t, n]) => `${t} +${n}`).join(', ') || 'none'}; heads from the peasants ${heads.reduce((a, x) => a + x, 0).toFixed(0)}${stuck.size ? `; still short: ${[...stuck].map(([g, w]) => `${gid(g)} ${short(g).toFixed(1)} a week (${w})`).join(', ')}` : ''}`);
  return { adds, heads, left: [...stuck].map(([g, w]) => ({ good: gid(g), short: short(g), why: w })), rows };
}

/** chainGoods(tables) -> the goods the sizing rule balances: the construction goods and every good a start building buys (inputs, running goods). */
export function chainGoods(tables) {
  const set = constructionGoods(tables), world = createWorld(tables, { startYear: WARM.START_YEAR });
  for (const bd of world.buildings) { if (bd.plot) continue; const r = recipeOf(tables, bd); for (const x of [...r.inputs, ...r.runGoods]) if (x.item.kind === 'good') set.add(x.item.idx); }
  return set;
}

/** peopleOf(tables) -> { cott, pop }: peasant heads and all heads per state, from the stage tables' people. */
function peopleOf(tables) {
  const nS = tables.states.rows.length, cott = new Float64Array(nS), pop = new Float64Array(nS);
  tables.states.rows.forEach((r, s) => { cott[s] = r.people?.cottagers ?? 0; for (const h of Object.values(r.people ?? {})) pop[s] += h; });
  return { cott, pop };
}

/** applyPlan(tables, plan) -> the stage tables with the plan's levels added (new rows for new lines) and its heads moved from the peasants. */
function applyPlan(tables, plan) {
  const LP = labourParams(tables), nP = LP.nP, seen = new Set();
  const sb = tables.startBuildings.rows.map((r) => {
    const a = plan.adds.get(r.id);
    if (!a) return r;
    seen.add(r.id);
    const lv = (r.levels ?? r.jobs ?? 1) + a.add;
    return { ...r, levels: lv, ...(typeof r.built === 'number' ? { built: r.built + a.add } : {}) };
  });
  for (const a of plan.adds.values()) if (!seen.has(a.id)) sb.push({ id: a.id, state: tables.states.rows[a.state].id, type: a.type, ...(a.method ? { method: a.method } : {}), levels: a.add, source: 'tools/warmup.js balanceSupply' });
  const heads = new Map(tables.startHouseholds.rows.map((r) => [r.id, r.heads]));
  const people = tables.states.rows.map((r, s) => {
    let any = false;
    const pp = { ...r.people };
    for (let p = 0; p < nP; p++) {
      const h = plan.heads[s * nP + p];
      if (!(h > 0)) continue;
      any = true; pp[LP.ids[p]] = (pp[LP.ids[p]] ?? 0) + h; pp.cottagers -= h;
    }
    if (!any) return r;
    for (const [id, h] of Object.entries(pp)) heads.set(`${r.id}:${id}`, h);
    return { ...r, people: pp };
  });
  return { ...tables, startBuildings: mk('startBuildings', sb), states: mk('states', people), startHouseholds: mk('startHouseholds', [...heads].map(([id, h]) => ({ id, heads: h }))) };
}

/**
 * seedSchools(tables, hash, log) -> tables (COLLAPSE-STAGE2 target 3): every state gets the school levels its Education
 * law's share of its children needs (schoolNeed; a fraction of a level, as the seed's schools are). The teachers and
 * the other staff of the added levels (workers ÷ PART ÷ FIT_FILL heads) come from the state's peasants.
 */
export function seedSchools(tables, hash, log = () => {}) {
  const { world } = stageASim(tables, hash, true);
  const LP = labourParams(tables), nP = LP.nP, nS = world.dims.nStates, { pop } = peopleOf(tables);
  const r = recipeOf(tables, { type: 'school' }), adds = new Map(), heads = new Float64Array(nS * nP);
  let before = 0, after = 0;
  for (let s = 0; s < nS; s++) {
    const id = `${tables.states.rows[s].id}:school`, row = tables.startBuildings.rows.find((x) => x.state === tables.states.rows[s].id && x.type === 'school');
    const have = row ? (row.levels ?? 1) : 0, want = schoolNeed(world, s, pop[s]);
    before += have; after += Math.max(have, want);
    if (!(want > have + 1e-9)) continue;
    adds.set(row?.id ?? id, { id: row?.id ?? id, state: s, type: 'school', add: want - have, isNew: !row });
    for (const x of r.staff) { const p = profOf(LP, x.prof); if (p >= 0 && LP.PART[p] > 0) heads[s * nP + p] += (want - have) * x.perCap / LP.PART[p] / WARM.FIT_FILL; }
  }
  log(`schools (COLLAPSE-STAGE2 target 3): levels ${before.toFixed(2)} -> ${after.toFixed(2)} in ${nS} states; ${heads.reduce((a, x) => a + x, 0).toFixed(0)} heads of staff from the peasants`);
  return applyPlan(tables, { adds, heads });
}

/**
 * balanceSupply(tables, hash, log) -> tables (COLLAPSE-STAGE2: the sizing rule before stage A, after sizeToRun). The
 * start world runs RIGHT_WEEKS weeks as stage A starts; supplyPlan sizes the makers of the chain goods (chainGoods) to
 * the buildings' full-run needs plus the households' and the overseas regions' measured orders. Repeated BAL_ROUNDS
 * times: the first round's levels lower the prices, and the households then order more. Stage A has no investment,
 * so the building sites' orders are not in it: they are added at the freeze (addConstruction).
 */
export function balanceSupply(tables, hash, log = () => {}) {
  for (let round = 0; round < WARM.BAL_ROUNDS; round++) {
    const { sim, stages } = stageASim(tables, hash, true);
    const D = demandOf(sim, stages, WARM.RIGHT_WEEKS, WARM.RIGHT_MEASURE, primeWeek);
    log(`balance supply (round ${round + 1}): chain goods at the ceiling, states (mean): ${ceilLine(tables, D, chainGoods(tables))}`);
    const plan = supplyPlan(tables, D, { goods: chainGoods(tables), ...peopleOf(tables), log });
    if (plan.adds.size === 0) break;
    tables = applyPlan(tables, plan);
  }
  return tables;
}

/** ceilLine(tables, D, goods) -> 'timber 12.0, tools 3.1' (goods of the set at the ceiling in at least one state, mean). */
function ceilLine(tables, D, goods) {
  return [...goods].filter((g) => D.ceil[g] >= 0.5).sort((a, b) => D.ceil[b] - D.ceil[a]).map((g) => `${tables.goods.rows[g].id} ${D.ceil[g].toFixed(1)}`).join(', ') || 'none';
}

export function stageTables(tables, staffMult) {
  const seeded = seedPeople(tables);
  tables = { ...tables, states: mk('states', seeded.states) };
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
    states: mk('states', states), nations: mk('nations', nations), startBuildings: mk('startBuildings', withStartMethods(tables, tables.seedBuildings.rows)),
    startHouseholds: mk('startHouseholds', heads), startMeta: mk('startMeta', [{ id: 'aurelith', staffMult }]),
    startStates: mk('startStates', seeded.startStates),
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
  for (let n = 0; n < nN; n++) D[n] += world.nations.ownersCash[n] + world.nations.treasury[n];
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
 * budget's month spending (repayment buffer) and tax / interest rings move with the money too. Integration audit (16 Dec
 * 2026): so do the round-6 fiscal memories, the building reserves' 52-week ring (credit limit, answer M6), the owners'
 * monthly bond-buying base (F7), the month's line / site spending (forced budget, answer M5) and the AI desk's measured
 * tax bases (deficit order, answer M2). The labour baskets (payC, basicCost) are recomputed from prices every week.
 */
export function rescale(world, k) {
  const before = cashTotals(world), H = world.households, L = world.labour;
  for (let g = 0; g < H.cash.length; g++) H.cash[g] *= k;
  for (const a of [world.nations.ownersCash, world.nations.treasury]) for (let i = 0; i < a.length; i++) a[i] *= k;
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
  for (const a of [nat.debt, nat.revAvg, nat.outAvg, nat.revenueYear, nat.outputYear, nat.serviceYear,
    F?.taxAvg, F?.intAvg, F?.spendMonth, F?.taxRing, F?.taxYear, F?.taxPrev, F?.intRing, F?.interestYear, F?.interestPrev,
    nat.resRing, nat.resSum, nat.ownBondBase, nat.ownBondBought, F?.lineMonth, F?.siteMonth, world.ai?.taxBaseE, world.ai?.otherE])
    if (a) for (let i = 0; i < a.length; i++) a[i] *= k;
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
/** lineTypes(tables) -> [{ type, method, recipe, at(s) -> { method, recipe }, all }] for building types that may open a new line:
 * in state s the best method its nation knows at the start (tools/start-methods.js), else the start method, else the seed's
 * method; method / recipe are the fallback, `all` every distinct recipe. */
function lineTypes(tables) {
  let out = lineCache.get(tables);
  if (out) return out;
  out = [];
  const techsS = stateTechs(tables.nations.rows, tables.states.rows);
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
    const byId = new Map([[method, recipe]]);
    const atS = techsS.map((tk) => {
      const m = startMethodOf(tables.methods?.rows ?? [], b.id, tk, method) ?? method;
      if (!byId.has(m)) byId.set(m, recipeOf(tables, { type: b.id, method: m }));
      return { method: m, recipe: byId.get(m) };
    });
    out.push({ type: b.id, method, recipe, at: (s) => atS[s], all: [...byId.values()] });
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
  for (const x of r.runGoods) m -= x.perCap * price(x.item);
  for (const x of r.staff) m -= x.perCap * wageWeek(world, tables, s, x.prof);
  return m;
}

/**
 * newLines(world, tables, LP, room, Mo, hA, lines): P10 s.11.3 step 3, after the monthly capacity step. For each
 * state, every type with a start method (else the method its seed buildings use) whose level limit leaves room, not
 * yet in the state (or below NEW_LEVEL there), with new-line return NEW_LINE x 52 x marginWeek ÷ cost (investment
 * rule at the month's mean prices) >= h_A + NEW_GAP (the nation's return of the type when it has one, and since the owner
 * answer to investment N1 (b) of 16 Dec 2026 the state's own estimate as well) and labour room for its main staff profession > 0: the best return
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
      const tr = t.at(s).recipe;
      if (!imports(tr.outputs[0].item)) continue;
      const lim = limitOf(tables, { type: t.type, state: s, plot: false }, world.buildings);
      if (!(lim > 1e-6)) continue;
      const c = cost(t.type, s);
      if (!(c > 0)) continue;
      const rn = retNT.get(`${n}|${t.type}`);                   // owner rule 1: the type's return in the nation
      const own = INVEST.NEW_LINE * 52 * marginWeekAt(world, tables, s, tr, price) / c;
      const ret = rn !== undefined ? rn : own;
      if (!(ret >= hA + WARM.NEW_GAP)) continue;
      // owner answer to investment N1 (b), 16 Dec 2026: the state's own estimate (today's margin there) clears the bar too
      if (!(own >= hA + WARM.NEW_GAP)) continue;
      let main = tr.staff[0], mx = -1;
      for (const x of tr.staff) if (x.perCap > mx) { mx = x.perCap; main = x; }
      if (!main || !(room[s * nP + profOf(LP, main.prof)] > 0)) continue;
      if (!best || ret > best.ret) best = { t, ret, size: Math.min(WARM.NEW_LEVEL - have, lim) };
    }
    if (!best || !(best.size > 1e-6)) continue;
    const id = `${tables.states.rows[s].id}:${best.t.type}`;
    // a wholly mothballed building reopens only level by level (reopenStep, owner answer E): a new line is a new record
    const old = world.buildings.find((bd) => bd.state === s && bd.type === best.t.type && !bd.plot && !bd.mothballed && !bd.closed);
    if (old) { old.capacity += best.size; old.built = Math.max(old.built, old.capacity); old.levels = Math.max(old.levels ?? 1, Math.max(1, Math.ceil(old.built - 1e-6))); }
    else {
      const bd = makeBuilding(tables, { id: world.buildings.some((x) => x.id === id) ? `${id}:w${world.week}` : id, type: best.t.type, state: s, capacity: best.size, method: best.t.at(s).method });
      bd.ownerGroup = -1; bd.staffFill = 1; bd.acct.eaten = 0;
      world.buildings.push(bd);       // labour.needs gives it the P10 fields next week (bw = state mean, staff 0, hires)
    }
    lines.push({ week: world.week, state: tables.states.rows[s].id, nation: n, type: best.t.type, size: best.size, ret: best.ret });
  }
}

/**
 * capacityStep(world, tables, LP, bs, room, cost, hA, moves, dec) -> Map('n|type' -> ret_nt) with .byState
 * Map('s|type' -> ret_st): P10 s.11.3 step 2 with the owner's rule 1 of 16 Dec 2026 and the owner's answers to the
 * investment audit (same day). Monthly. ret over the moving buildings of the type with a 13-week ring and open levels,
 * K = their OPEN capacity (mothballed levels out of K; replaces answer I): ret_nt in the nation decides WHETHER the type
 * grows, g = clamp(GROW_K x (ret_nt - h_A), 0, GROW_MAX); growth G = g x Σ K is placed pro rata over the buildings of the
 * states WHERE the state's own return ret_st >= h_A (replaces the sells gate GROW_RUN, moot under the reference
 * oversupply rule: every building plans run 1), with no mothballed level of the type left in the state (they reopen
 * first: reopenStep), with labour room and under the level limit (investment.levelLimit), each at most its room.
 * dec(type, n) -> the year's split record of the type in nation n (up; held back by own return / mothballed / room /
 * limit; down stays 0: no shrinking).
 */
export function capacityStep(world, tables, LP, bs, room, cost, hA, moves, dec) {
  const by = new Map(), bySt = new Map(), mothST = new Set();
  world.buildings.forEach((bd, b) => {
    if (moves(bd) && !bd.closed && !bd.hold && mothCap(bd) > 0) mothST.add(`${bd.state}|${bd.type}`);
    const K = openCap(bd);
    if (!moves(bd) || !(K > 0) || !(bs.n13[b] > 0)) return;
    const c = cost(bd.type, bd.state);
    if (!(c > 0)) return;
    let sp = 0;
    for (let j = 0; j < WARM.PROFIT_WEEKS; j++) sp += bs.ring13[b][j];
    const pi = 52 * sp / bs.n13[b];
    const k = `${world.states.nation[bd.state]}|${bd.type}`;
    const e = by.get(k) ?? { num: 0, den: 0, cap: 0, list: [] };
    by.set(k, e);
    e.num += pi; e.den += K * c; e.cap += K; e.list.push(b);
    const ks = `${bd.state}|${bd.type}`;
    const f = bySt.get(ks) ?? { num: 0, den: 0 };
    bySt.set(ks, f);
    f.num += pi; f.den += K * c;
  });
  const ret = new Map(), retSt = new Map();
  for (const [k, f] of bySt) retSt.set(k, f.num / f.den);
  ret.byState = retSt;
  for (const [k, e] of by) {
    const r = e.num / e.den;
    ret.set(k, r);
    const g = clamp(WARM.GROW_K * (r - hA), 0, WARM.GROW_MAX);
    const D = dec(world.buildings[e.list[0]].type, world.states.nation[world.buildings[e.list[0]].state]);
    const elig = [];
    let capE = 0;
    for (const b of e.list) {
      const bd = world.buildings[b], K = openCap(bd), ks = `${bd.state}|${bd.type}`;
      if (!(g > 0)) break;
      if (!(retSt.get(ks) >= hA)) { D.own += K * g; continue; }
      if (mothST.has(ks)) { D.moth += K * g; continue; }
      const rm = roomOfBuilding(tables, LP, room, bd), lim = limitOf(tables, bd, world.buildings);
      if (!(rm > 0)) { D.room += K * g; continue; }
      if (!(bd.capacity < lim)) { D.limit += K * g; continue; }
      elig.push({ b, rm }); capE += K;
    }
    const share = capE > 0 ? g * e.cap / capE : 0;
    for (const { b, rm } of elig) {
      const bd = world.buildings[b], c0 = bd.capacity, K = openCap(bd);
      let gb = share;
      if (rm < gb) { D.room += K * (gb - rm); gb = rm; }
      const lim = limitOf(tables, bd, world.buildings);
      const grown = c0 + K * gb;                               // growth adds open levels (eligible: none mothballed)
      if (grown > lim) D.limit += grown - lim;
      bd.capacity = Math.min(lim, grown);
      D.up += bd.capacity - c0;
    }
    for (const b of e.list) world.buildings[b].built = world.buildings[b].capacity;
  }
  return ret;
}

/**
 * reopenStep(world, tables, bs, retNT, cost, Mo, hA, moves, dec): monthly, after capacityStep (owner answer E of 16 Dec
 * 2026, with the owner's answers to the investment audit: a mothballed level reopens when the type's return in that
 * nation is at or above the hurdle AND the state's own return of the type is too; reopen before new levels:
 * capacityStep grows no (state, type) that still has mothballed levels). Each moving building with a mothballed level:
 * r = ret_nt (capacityStep's map, K = open levels; a nation with no open level of the type has none: the investment
 * new-line rule NEW_LINE x 52 x marginWeek ÷ cost at the month's mean prices, as newLines); own = ret_st
 * (retNT.byState; a state with no open level of the type: the same new-line rule there; no month data (Mo null): r).
 * r >= h_A and own >= h_A: ONE level reopens (firms.reopenLevel). Replaces the sells gate (month run >= GROW_RUN).
 * dec(type, n).reopen += the levels reopened (report).
 */
export function reopenStep(world, tables, bs, retNT, cost, Mo, hA, moves, dec) {
  const nG = world.dims.nGoods, nK = listServices(tables).length;
  const ctx = { world, tables, reason() {} };
  const estimate = (bd) => {
    const s = bd.state, c = cost(bd.type, s);
    if (!(c > 0) || !(Mo?.weeks > 0)) return undefined;
    const price = (it) => (it.kind === 'good' ? Mo.meanP[s * nG + it.idx] : Mo.k[s * nK + it.idx] / Mo.weeks);
    return INVEST.NEW_LINE * 52 * marginWeekAt(world, tables, s, recipeOf(tables, bd), price) / c;
  };
  for (let b = 0; b < world.buildings.length; b++) {
    const bd = world.buildings[b];
    if (!moves(bd) || bd.closed || bd.hold || !(mothCap(bd) > 0)) continue;
    const s = bd.state, n = world.states.nation[s];
    const r = retNT.get(`${n}|${bd.type}`) ?? estimate(bd);
    if (!(r >= hA)) continue;
    const own = retNT.byState?.get(`${s}|${bd.type}`) ?? estimate(bd) ?? r;
    if (!(own >= hA)) continue;
    const got = reopenLevel(ctx, b);
    if (got > 0) dec(bd.type, n).reopen += got;
  }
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
      let U = Math.max(0, L.openProd[o + p] - L.hired[o + p]) + Math.max(0, slack * L.supply[o + p] - jobless);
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
 * typeReturns(world, tables, bs, costOf, hA, capStartOf, moves, decOf) -> per type rows (P10 s.11.1), each with its
 * per nation rows (owner rule 1; owner Q5 of 16 Dec 2026: T1 is judged per (nation, type)):
 * { type, cap, cap0, dcap, ret, share, limit, byN: Map(n -> { num, den, cap, cap0, limit, ret, dcap, share, uncon,
 * gated, wrong, dec }), wrong (some nation row wrong) }. ret = Σ 52 x mean weekly profit ÷ Σ cap x cost_{t,s} over
 * the private buildings (railways excluded); a building's mean is over the weeks it existed this year. Per nation: share
 * = the (nation, type)'s capacity ÷ the nation's private capacity; unconstrained = capacity < UNCON_FULL x its level
 * limit and share >= UNCON_SHARE; wrong way = unconstrained and (ret >= h_A + T_GAP and shrank more than T1_DOWN, unless
 * its growth was held back by any of the growth gates: decOf(type, n).own, .moth, .room or .limit > 0 (owner answer G
 * of 16 Dec 2026: counts as constrained; the sells gate .run became the state's own return .own, investment audit), or
 * ret <= h_A - T_GAP and grew more than T1_UP). ret is over the OPEN capacity: mothballed levels out of K (owner answer
 * to the investment audit, 16 Dec 2026; replaces answer I).
 */
function typeReturns(world, tables, bs, costOf, hA, capStartOf, moves, decOf = () => null) {
  const by = new Map(), nN = world.dims.nNations, capN = new Float64Array(nN);
  let capAll = 0;
  world.buildings.forEach((bd, b) => {
    if (!moves(bd)) return;
    const n = world.states.nation[bd.state];
    const t = by.get(bd.type) ?? { type: bd.type, cap: 0, cap0: 0, num: 0, den: 0, limit: 0, n: 0, byN: new Map() };
    by.set(bd.type, t);
    const e = t.byN.get(n) ?? { num: 0, den: 0, cap: 0, cap0: 0, limit: 0 };
    t.byN.set(n, e);
    const c = costOf(bd.type, bd.state), wk = bs.wkY[b] ?? 0, lim = limitOf(tables, bd, world.buildings);
    t.cap += bd.capacity; t.cap0 += capStartOf(b); t.n++; t.limit += lim;
    e.cap += bd.capacity; e.cap0 += capStartOf(b); e.limit += lim;
    capAll += bd.capacity; capN[n] += bd.capacity;
    if (wk > 0 && c > 0) {   // K = open capacity, mothballed levels out (investment audit answer; was in: answer I)
      const K = openCap(bd);
      t.num += 52 * bs.profY[b] / wk; t.den += K * c;
      e.num += 52 * bs.profY[b] / wk; e.den += K * c;
    }
  });
  const out = [];
  for (const t of by.values()) {
    t.ret = t.den > 0 ? t.num / t.den : NaN;
    t.dcap = (t.cap - t.cap0) / Math.max(t.cap0, t.cap, 1e-12);
    t.share = capAll > 0 ? t.cap / capAll : 0;
    t.uncon = t.cap < WARM.UNCON_FULL * t.limit && t.share >= WARM.UNCON_SHARE;
    t.wrong = false;
    for (const [n, e] of t.byN) {
      e.ret = e.den > 0 ? e.num / e.den : NaN;
      e.dcap = (e.cap - e.cap0) / Math.max(e.cap0, e.cap, 1e-12);
      e.share = capN[n] > 0 ? e.cap / capN[n] : 0;
      e.uncon = e.cap < WARM.UNCON_FULL * e.limit && e.share >= WARM.UNCON_SHARE;
      e.dec = decOf(t.type, n);
      e.wrong = t1Wrong(e, hA);
      if (e.wrong) t.wrong = true;
    }
    out.push(t);
  }
  out.sort((a, b) => b.cap - a.cap || (a.type < b.type ? -1 : 1));
  return out;
}

/**
 * t1Wrong(e, hA) -> true when a (nation, type) row moves the wrong way (T1): unconstrained (e.uncon) and either ret >=
 * h_A + T_GAP and it shrank more than T1_DOWN while not gated, or ret <= h_A - T_GAP and it grew more than T1_UP. Owner
 * answer G (16 Dec 2026): gated = its growth was held back by ANY of the growth gates (e.dec.own: the state's own return
 * under h_A, which replaced the sells gate .run (investment audit, 16 Dec 2026; .run still read for old records);
 * .moth: mothballed levels reopen first; .room: labour room / staff; .limit: level limit), and a pair flagged here
 * shrank, so it was not grown: constrained (was Q5: the sells gate alone). Sets e.gated.
 */
export function t1Wrong(e, hA) {
  const D = e.dec;
  e.gated = !!D && ((D.own ?? 0) > 1e-9 || (D.run ?? 0) > 1e-9 || (D.moth ?? 0) > 1e-9 || D.room > 1e-9 || D.limit > 1e-9);
  return !!e.uncon && Number.isFinite(e.ret)
    && ((e.ret >= hA + WARM.T_GAP && e.dcap < -WARM.T1_DOWN && !e.gated) || (e.ret <= hA - WARM.T_GAP && e.dcap > WARM.T1_UP));
}

/**
 * goodPrices(Y, tables, nS) -> F64 nG: per good, the value-weighted mean over its traded states of the year's mean price
 * ÷ local base (owner Q1 of 16 Dec 2026: prices are reported, not tested). Weight of (s, g): its year quantity (local
 * orders + output) x mean price ÷ local base x the good's table base price (its value at the cell's price, in the
 * common gold base, so states of different currencies weigh alike). NaN for a good nobody traded.
 */
function goodPrices(Y, tables, nS) {
  const nG = tables.goods.rows.length, num = new Float64Array(nG), den = new Float64Array(nG);
  for (let i = 0; i < nS * nG; i++) {
    if (!Y.traded[i]) continue;
    const g = i % nG, r = Y.meanPrice[i] / Y.base[i], w = (Y.qty?.[i] ?? 0) * r * (tables.goods.rows[g].basePrice ?? 1);
    if (!(w > 0) || !Number.isFinite(r)) continue;
    num[g] += w * r; den[g] += w;
  }
  return Float64Array.from(num, (x, g) => (den[g] > 0 ? x / den[g] : NaN));
}

/**
 * The yearly pass test (P10 s.11.2 with the owner's answers of 16 Dec 2026). Tested: T1 investment direction per
 * (nation, type) (Q5), T3 capacity stationarity, T4 continent unemployment and every state's jobless share (migration
 * runs, Q3), T5, T6, T7 reserves over the (nation, type)s at or above h_A (Q4). Reported only: T2 returns against the
 * hurdle (owner Q7 of the first set), prices (Q1: the cells that moved more than PRICE_MOVE of base, and per good the
 * value-weighted mean, goodPrices), plot shares (Q2: the states over PLOT_MAX). Returns { pass, ...parts, worst }.
 */
function testYear(Y, prev, tables, hA) {
  const worst = [], nG = tables.goods.rows.length;
  // T1 no wrong-way growth, per (nation, type)
  const wrong = [];
  for (const t of Y.types) for (const [n, e] of t.byN) if (e.wrong) wrong.push({ type: t.type, n, e });
  for (const x of wrong) worst.push({ what: `T1 ${tables.nations.rows[x.n].id}:${x.type} ret ${x.e.ret.toFixed(4)} capacity ${pct(x.e.dcap, 2)}`, value: x.e.ret - hA, limit: x.e.ret >= hA ? WARM.T_GAP : -WARM.T_GAP });
  // T2 returns converge (reported)
  let wsum = 0, gap = 0, maxUp = -Infinity;
  for (const t of Y.types) {
    if (!t.uncon || !Number.isFinite(t.ret) || t.ret < hA - WARM.T_GAP) continue;
    wsum += t.cap; gap += t.cap * Math.abs(t.ret - hA); maxUp = Math.max(maxUp, t.ret - hA);
  }
  const t2 = { mean: wsum > 0 ? gap / wsum : NaN, max: maxUp };
  t2.ok = wsum > 0 && t2.mean <= WARM.T2_MEAN && t2.max <= WARM.T2_MAX;
  // T3 stationary: capacity (tested); prices per cell (reported, Q1)
  const capOk = Y.capMove <= WARM.CAP_MOVE * Y.capTotal;
  if (!capOk) worst.push({ what: 'T3 capacity moved', value: Y.capMove / Y.capTotal, limit: WARM.CAP_MOVE });
  let priceBad = 0, transitBad = 0, nTraded = 0, nTransit = 0;   // transit: no local orders and no local output all year
  for (let i = 0; i < Y.meanPrice.length; i++) {
    if (!Y.traded[i] || !prev) continue;
    nTraded++;
    const transit = !(Y.local?.[i] > 0);
    if (transit) nTransit++;
    if (Math.abs(Y.meanPrice[i] - prev.meanPrice[i]) > WARM.PRICE_MOVE * Y.base[i]) { priceBad++; if (transit) transitBad++; }
  }
  // T4 jobs (plot shares reported, Q2)
  const uOk = Y.unempAll >= WARM.UNEMP_LO && Y.unempAll <= WARM.UNEMP_HI;
  if (!uOk) worst.push({ what: 'T4 continent unemployment', value: Y.unempAll, limit: Y.unempAll < WARM.UNEMP_LO ? WARM.UNEMP_LO : WARM.UNEMP_HI });
  let jobsBad = 0, plotsOver = 0;
  Y.unemp.forEach((u, s) => {
    if (Number.isFinite(u) && u > WARM.UNEMP_STATE) { jobsBad++; worst.push({ what: `T4 jobs ${tables.states.rows[s].id}`, value: u, limit: WARM.UNEMP_STATE }); }
    const ps = Y.plotShare[s];
    if (Y.rural[s] && Number.isFinite(ps) && ps > WARM.PLOT_MAX) plotsOver++;
  });
  // T5 wages settled
  const wageOk = Y.wageLate <= WARM.WAGE_CHANGED && Y.wageLn <= WARM.WAGE_LN;
  if (!wageOk) worst.push({ what: 'T5 wages (changed in last 13 weeks / mean |ln bw|)', value: Math.max(Y.wageLate - WARM.WAGE_CHANGED, Y.wageLn - WARM.WAGE_LN), limit: 0 });
  // T6 levels settled
  const wlOk = Y.wlMove <= WARM.WL_MOVE;
  if (!wlOk) worst.push({ what: 'T6 wealth levels moved', value: Y.wlMove, limit: WARM.WL_MOVE });
  // T7 reserves, over the (nation, type)s at or above the hurdle (Q4)
  const resOk = Y.resLow <= WARM.RES_LOW;
  if (!resOk) worst.push({ what: 'T7 capacity at or above h_A with reserve under half', value: Y.resLow, limit: WARM.RES_LOW });
  worst.sort((a, b) => Math.abs(b.value - b.limit) - Math.abs(a.value - a.limit));
  const t1 = wrong.length === 0, t3 = capOk, t4 = uOk && jobsBad === 0;
  return { pass: !!prev && t1 && t3 && t4 && wageOk && wlOk && resOk, t1, wrong: wrong.map((x) => `${tables.nations.rows[x.n].id}:${x.type}`), t2, t3, capOk, priceBad, transitBad, nTraded, nTransit,
    t4, uOk, jobsBad, plotsOver, t5: wageOk, t6: wlOk, t7: resOk, worst: worst.slice(0, WARM.WORST) };
}

/**
 * stageASim(tables, hash, afterHouseholds?) -> { sim, world, stages }: the stage A world (finance and pop off at
 * createSim, then stageAInit: budgets, bonds, the people for migration; harvest quality 1) and its stage list.
 */
export function stageASim(tables, hash, settle = false, afterHouseholds = null) {
  const sim = createSim({ tables, tablesHash: hash, seed: WARM.SEED, startYear: WARM.START_YEAR, finance: false, pop: false });
  const world = sim.world;
  if (world.harvest) world.harvest.on = 0;                     // harvest quality 1
  stageAInit(world, tables, sim.rng);
  return { sim, world, stages: stageAStages({ afterHouseholds, mothball: !settle }) };
}

/**
 * primeWeek(world, w): the tool's per-week settings before week w (PROVISIONAL priming, P8 economy closure: in the
 * first PRIME_YEARS a minor input does not limit output; the floor then falls to 0 over PRIME_RAMP years, before the
 * tests start; and stage A's stand-in for the banks, households dissaving cash above HOARD_WEEKS of income).
 */
export function primeWeek(world, w) {
  const floor = Math.min(1, Math.max(0, 1 - (w / 52 - WARM.PRIME_YEARS) / WARM.PRIME_RAMP));
  world.warm = { minorFloor: floor, dissave: { weeks: WARM.HOARD_WEEKS, rate: WARM.DISSAVE } };
}

/** afterFirstWeek(world, tables): overseas prices at reference (cycleOn 0) and the regions' selling side sized on use. */
export function afterFirstWeek(world, tables) {
  if (world.week !== 1 || !world.continent.overseas) return;
  world.continent.overseas.cycleOn = 0;
  const nG = world.dims.nGoods, use = new Float64Array(nG);
  for (let i = 0; i < world.markets.demand.length; i++) use[i % nG] += 52 * world.markets.demand[i];
  overseasUse(world, tables, use);
}

/** fullOutput(world, tables, bd) -> { item, q }: the building's main output and its full-run output a week (run 1, inputs full). */
function fullOutput(world, tables, bd) {
  const r = recipeOf(tables, bd), o = r.outputs[0];
  if (!o) return null;
  let q = o.perCap * bd.capacity;
  if (o.item.kind === 'good') {
    q *= world.mods?.output?.[bd.state * world.dims.nGoods + o.item.idx] ?? 1;
    if (r.yieldApplies) q *= world.states.fertility?.[bd.state] ?? 1;
  }
  return { item: o.item, q };
}

/**
 * rightSize(tables, hash, log) -> { tables, rows } (owner Q4 of 16 Dec 2026: before stage A, right-size the seed's
 * capacity where it far exceeds its market's demand; a data step of the tool, written to the report). The stage A world
 * of `tables` runs RIGHT_WEEKS weeks exactly as stage A starts (same seed, set-up and priming) and is thrown away; over
 * its last RIGHT_MEASURE weeks the tool measures each market's mean weekly demand D and the full-run output Q (run 1,
 * inputs full) of the buildings whose main output it is:
 *   service market (state, service): D = services.demand; Q over the state's buildings of the service;
 *   goods market (the continent: goods trade between states and overseas): D = Σ_s markets.buyLocal (Aurelith's own
 *     buyers: households, buildings, sites, treasury) + Σ_r overseas wkSold (sold to the regions); Q over every
 *     building of the good (yield and output modifiers in).
 * A market is far over its demand when its buildings would run under INVEST.SELLS_RUN at full output (Q x SELLS_RUN >
 * D: the good "does not sell", owner rule 1). A far-over SERVICE market has each of its buildings scaled by D ÷ Q (levels
 * and built; capacity is not money or goods; cash, stock and loans stay), so it runs full at the measured demand. A
 * far-over GOODS market is reported, not cut (open question C of the report): half a year of the seed does not measure
 * a traded good's demand (lots to other states and overseas are still under way; the measure gives iron 8.9 a week
 * against 108 of output, rubber 0, fish 206 against 548, while the 30-year run kept about 7.6 iron mine levels and grew
 * fisheries at an 18.6% return). Railways (track levels, P10 rail lines), public types and family plots are left alone.
 * Rows: { market, item, D, Q, factor, cut, buildings, before, after } (after = before for a goods row).
 */
export function rightSize(tables, hash, log = () => {}, whole = false) {
  const { sim, world, stages } = stageASim(tables, hash);
  const nG = world.dims.nGoods, nK = world.services.price.length / world.dims.nStates, nS = world.dims.nStates;
  const dK = new Float64Array(nS * nK), dG = new Float64Array(nG);
  const from = WARM.RIGHT_WEEKS - WARM.RIGHT_MEASURE;
  for (let w = 0; w < WARM.RIGHT_WEEKS; w++) {
    primeWeek(world, w);
    runWeek(sim, { stages });
    afterFirstWeek(world, tables);
    if (w < from) continue;
    const m = world.markets, o = world.continent.overseas;
    for (let i = 0; i < m.price.length; i++) dG[i % nG] += (m.buyLocal ? m.buyLocal[i] : m.demand[i]) / WARM.RIGHT_MEASURE;
    if (o?.wkSold) for (let i = 0; i < o.wkSold.length; i++) dG[i % nG] += o.wkSold[i] / WARM.RIGHT_MEASURE;
    for (let i = 0; i < dK.length; i++) dK[i] += world.services.demand[i] / WARM.RIGHT_MEASURE;
  }
  // markets and their buildings (the seed rows, by id)
  const mk2 = new Map();
  for (const bd of world.buildings) {
    if (bd.plot || bd.type === 'railway' || isPublicType(tables, bd.type)) continue;
    const f = fullOutput(world, tables, bd);
    if (!f || !(f.q > 0)) continue;
    const key = f.item.kind === 'good' ? `g|${f.item.idx}` : `k|${bd.state}|${f.item.idx}`;
    const e = mk2.get(key) ?? { item: f.item, s: f.item.kind === 'good' ? -1 : bd.state, Q: 0, ids: [] };
    e.Q += f.q; e.ids.push(bd.id); mk2.set(key, e);
  }
  const cut = new Map(), rows = [];
  for (const e of mk2.values()) {
    const D = e.item.kind === 'good' ? dG[e.item.idx] : dK[e.s * nK + e.item.idx];
    if (!(e.Q * INVEST.SELLS_RUN > D)) continue;
    const k = Math.max(0, D) / e.Q, isCut = e.item.kind !== 'good';
    let before = 0, after = 0;
    for (const id of e.ids) {
      const bd = world.buildings.find((x) => x.id === id);
      if (isCut) cut.set(id, k);
      before += bd.capacity; after += bd.capacity * (isCut ? k : 1);
    }
    const name = e.item.kind === 'good' ? tables.goods.rows[e.item.idx].id : `${tables.states.rows[e.s].id}:${tables.services.rows[e.item.idx].id}`;
    rows.push({ market: e.item.kind === 'good' ? 'goods (continent): reported, not cut' : 'service (state)', item: name, D, Q: e.Q, factor: k, cut: isCut, buildings: e.ids.length, before, after });
  }
  rows.sort((a, b) => (b.before - b.after) - (a.before - a.after) || (a.item < b.item ? -1 : 1));
  const sb = tables.startBuildings.rows.map((r) => {
    const k = cut.get(r.id);
    if (k === undefined) return r;
    const lv = r.levels ?? r.jobs ?? 1, n = whole ? Math.max(Math.round(lv * k), k > 0.25 ? 1 : 0) : lv * k;
    return { ...r, levels: n, ...(typeof r.built === 'number' ? { built: n } : {}) };
  }).filter((r) => !(whole && r.levels === 0));
  log(`right-size (owner Q4): ${rows.filter((x) => x.cut).length} service markets cut (${rows.filter((x) => !x.cut).length} goods markets over, reported), ${rows.reduce((a, x) => a + x.before - x.after, 0).toFixed(1)} levels off: ${rows.filter((x) => x.cut).slice(0, 12).map((x) => `${x.item} x${x.factor.toFixed(2)}`).join(', ')}`);
  return { tables: { ...tables, startBuildings: mk('startBuildings', sb) }, rows };
}

/**
 * runWarmup({ years, from, log }) -> { converged, sim, tables (stage A), years, history, staff, injected, profit52,
 * hA, types, ... }. Deterministic: same tables -> same run.
 */
/**
 * moneyYear(world, m0, m1) -> the year's money by nation (owner request of 16 Dec 2026, after WARMUP-REPORT N1 / N2;
 * reported, no effect on the run): per nation at the year end its owners' pool, tariff level and the sum of its
 * buildings' negative cash (holes no owner covered), and over the year its trade balance (gold received minus paid
 * across borders: nations.goldNet, in stage A the traders' purchases and sales abroad, freight and the overseas carriers'
 * share; + = more in) and its revenue by tax (revTotal slots head, land, duty, profit, income, tariffs; levies: stamp
 * duties and licence fees); and the overseas purses at the year end (gold, with their start size). Owner answer to
 * WARMUP-REPORT Q-C (trace, 16 Dec 2026): also the treasury at the year end and the year's spending by budget line
 * (spendTotal deltas, LINE_IDS order: what the treasury paid, building covers on their lines, interest, repayment).
 * (Owner answer NQ7 (d): the owners' loans across borders of N1 (b) are dropped, so their columns are gone.)
 */
export function moneyYear(world, m0, m1) {
  const nN = world.dims.nNations, nat = world.nations, neg = new Float64Array(nN), k = m1.rev.length / nN;
  for (const bd of world.buildings) if (bd.cash < 0 && !bd.closed) neg[world.states.nation[bd.state]] += bd.cash;
  const kL = m1.lines ? m1.lines.length / nN : 0;
  const nations = Array.from({ length: nN }, (_, n) => {
    const tax = Array.from({ length: k }, (_, j) => m1.rev[n * k + j] - m0.rev[n * k + j]);
    let levy = 0;
    for (let j = 0; j < 3; j++) levy += (m1.levy[n * 3 + j] ?? 0) - (m0.levy[n * 3 + j] ?? 0);
    const spend = Array.from({ length: kL }, (_, l) => m1.lines[n * kL + l] - (m0.lines?.[n * kL + l] ?? 0));
    return { owners: nat.ownersCash[n], trade: m1.goldNet[n] - m0.goldNet[n], tariff: nat.tariffLevel?.[n] ?? 0, tax, levy, negCash: neg[n],
      treasury: nat.treasury[n], spend };
  });
  const o = world.continent?.overseas;
  return { nations, purses: o ? Array.from(o.purse) : [], normal: o ? Array.from(o.normalPurse) : [] };
}

/** moneyLog(money, tables) -> the year's money lines for the console (one per nation, then the purses). */
function moneyLog(m, tables) {
  const f = (x) => x.toFixed(0);
  const out = m.nations.map((x, n) => `  ${tables.nations.rows[n].id}: owners ${f(x.owners)}, trade ${f(x.trade)}, tariff ${TARIFF_LAW_IDS[x.tariff] ?? x.tariff}, revenue ${x.tax.map((v, j) => `${REV_IDS[j] ?? j} ${f(v)}`).join(' ')} levies ${f(x.levy)}, negative building cash ${f(x.negCash)}, treasury ${f(x.treasury ?? 0)}, spending ${(x.spend ?? []).map((v, l) => (v ? `${LINE_IDS[l]} ${f(v)}` : '')).filter(Boolean).join(' ') || '0'}`);
  if (m.purses.length) out.push(`  overseas purses: ${m.purses.map((p, r) => `${tables.overseas_regions?.rows?.[r]?.id ?? r} ${f(p)} (start ${f(m.normal[r])})`).join(', ')}`);
  return out;
}
const REV_IDS = [...TAX_IDS, 'tariffs'];

export async function runWarmup({ years = WARM.YEARS, from = WARM.FROM, log = () => {}, sources, staffMult = null, onYear = null, onWeek = null, settle = false } = {}) {
  const { tables: loaded, hash } = await loadTables(sources ?? [pathToFileURL(path.join(GAME, 'data/tables/')), pathToFileURL(path.join(GAME, 'data/aurelith/'))]);
  const staff = staffMultOf(loaded);
  if (staffMult != null) staff.mult = staffMult;
  else if (settle) staff.mult = WARM.SETTLE_MULT;   // whole levels stay fine-grained (fitStart)          // --staff-mult (diagnostic override)
  const RS = rightSize(stageTables(loaded, staff.mult), hash, log);   // owner Q4: the seed right-sized to its markets
  const tpl = settle ? JSON.parse(await readFile(path.join(GAME, 'data/aurelith/seedTemplate.json'), 'utf8')) : null;
  let tables = RS.tables;
  if (settle) {
    // the start: sized to the workforce, the services cut to their markets (whole levels), the jobless heads of the unstaffed professions moved, sized again
    tables = rightSize(fitStart(tables, log, tpl.rows, tpl.staffMult), hash, log, true).tables;
    tables = fitStart(seedJobs(tables, hash, log), log, tables.startBuildings.rows, staff.mult);
    tables = refreshPlots(balanceSupply(seedSchools(sizeToRun(tables, hash, log), hash, log), hash, log));
  }   // settle: the start buildings fit the seeded workforce
  const HA = hurdleA(tables), hA = HA.h;
  log(`stage A hurdle h_A = hurdle(${HA.rate.toFixed(4)}) ÷ ${(INVEST.CONF_BASE + INVEST.CONF_K * HA.conf / 100).toFixed(2)} = ${hA.toFixed(4)}`);
  // owner Q6: the households' unmet need for a missing staple counts as the state's orders (rule 2's imports test),
  // read in the week (the households stage's scratch) into this month's buys
  let Mo = null;
  const { sim, world, stages } = stageASim(tables, hash, settle, (ctx) => {
    const u = unmetStaple(ctx);
    if (u && Mo) for (let i = 0; i < u.length; i++) Mo.buy[i] += u[i];
  });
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
      debt: Float64Array.from(world.nations.debt ?? new Float64Array(nN)),
      // the owner's report items of 16 Dec 2026 (money by nation and year): revenue by tax slot, levies, gold across borders
      rev: Float64Array.from(F.revTotal), levy: Float64Array.from(F.levyTotal ?? new Float64Array(nN * 3)),
      lines: Float64Array.from(F.spendTotal),           // owner answer Q-C: spending by line (treasury column per year)
      goldNet: Float64Array.from(world.nations.goldNet ?? new Float64Array(nN)) };
  };
  const budget0 = budgetMark();
  const newYear = () => ({
    budget: budgetMark(),
    // weekly low / high of price ÷ base per cell (reported: the within-year price swing behind T3), local orders per cell
    pLo: new Float64Array(nCell).fill(Infinity), pHi: new Float64Array(nCell).fill(-Infinity), local: new Float64Array(nCell),
    pv: 0, bv: 0, sumPrice: new Float64Array(nCell), sumFill: new Float64Array(nCell), traded: new Uint8Array(nCell),
    qty: new Float64Array(nCell),   // local orders + output per cell (Q1: the per-good value weights)
    joblessW: 0, labourW: 0, jobS: new Float64Array(nS), labS: new Float64Array(nS), plotS: new Float64Array(nS),
    weeks: 0, rev: 0, wag: 0, lines: lines.length, use: new Float64Array(nG),
    wl0: Uint8Array.from(world.households.wl),
    dec: new Map(),        // per 'nation|type': capacity moved by the step (up / down), new lines, growth held back (run / room / limit)
  });
  const decOf = (D, type, n) => {
    const k = `${n}|${type}`;
    let e = D.get(k);
    if (!e) { e = { up: 0, down: 0, lines: 0, own: 0, moth: 0, room: 0, limit: 0, reopen: 0 }; D.set(k, e); }
    return e;
  };
  let Y = newYear();
  const nKc = world.services.price.length, gPlot = plotGood(tables);
  const newMonth = () => ({ p: new Float64Array(nCell), f: new Float64Array(nCell), k: new Float64Array(nKc), weeks: 0,
    buy: new Float64Array(nCell), make: new Float64Array(nCell), kd: new Float64Array(nKc), ks: new Float64Array(nKc) });
  Mo = newMonth();
  const totalWeeks = years * 52;
  for (let w = 0; w < totalWeeks; w++) {
    primeWeek(world, w);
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
    afterFirstWeek(world, tables);
    if (onWeek) onWeek(world, w, tables);                // diagnostics only (no effect on the run)
    ensure();
    const slot13 = w % WARM.PROFIT_WEEKS, slot52 = w % WARM.LOAN_WEEKS;
    world.buildings.forEach((bd, b) => {
      if (bd.plot) return;
      Y.rev += bd.acct.revenue; Y.wag += bd.acct.wages;
      bs.ring13[b][slot13] = bd.acct.profit; bs.n13[b] = Math.min(WARM.PROFIT_WEEKS, bs.n13[b] + 1);
      bs.ring52[b][slot52] = bd.acct.profit;
      bs.profY[b] += bd.acct.profit; bs.wkY[b] += 1;
      bs.runM[b] += bd.moth > 0 ? (openCap(bd) > 0 ? bd.run * bd.capacity / openCap(bd) : 0) : bd.run; bs.wkM[b] += 1;   // run of the open levels (owner answer E)
      if (bd.wage !== bs.bwLast[b]) { bs.bwWeek[b] = w; bs.bwLast[b] = bd.wage; }
    });
    // yearly and monthly sums
    const m = world.markets, made = world.flows.made, H = world.households;
    for (let i = 0; i < made.length; i++) {
      Y.pv += m.price[i] * made[i]; Y.bv += m.base[i] * made[i];
      Y.sumPrice[i] += m.price[i]; Y.sumFill[i] += m.fill[i] ?? 1;
      { const r = m.price[i] / m.base[i]; if (r < Y.pLo[i]) Y.pLo[i] = r; if (r > Y.pHi[i]) Y.pHi[i] = r; }
      Y.local[i] += (m.buyLocal ? m.buyLocal[i] : m.demand[i]) + made[i];
      Y.qty[i] += (m.buyLocal ? m.buyLocal[i] : m.demand[i]) + made[i];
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
    if (r.date.monthEnd && !settle) {                       // settle (DEPEASANTING s.1): the seeded capacity and people stay; only prices, stocks and debts settle
      Mo.meanP = Mo.p.map((x) => x / Mo.weeks); Mo.meanF = Mo.f.map((x) => x / Mo.weeks);
      const room = roomOf(world, LP), cost = costFn(world, tables, Mo.meanP, Mo.meanF);
      const retNT = capacityStep(world, tables, LP, bs, room, cost, hA, moves, (type, n) => decOf(Y.dec, type, n));
      reopenStep(world, tables, bs, retNT, cost, Mo, hA, moves, (type, n) => decOf(Y.dec, type, n));   // owner answer E
      const nl = lines.length;
      newLines(world, tables, LP, room, Mo, hA, lines, retNT);
      for (const x of lines.slice(nl)) decOf(Y.dec, x.type, x.nation).lines += x.size;
      movePeople(world, LP, moved);
      syncPeopleToHeads(world, tables);                     // Q3: the people (migration) follow the tool's moves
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
      const types = typeReturns(world, tables, bs, costY, hA, (b) => bs.cap0[b] ?? 0, moves, (type, n) => Y.dec.get(`${n}|${type}`) ?? null);
      for (const t of types) {
        t.dec = { up: 0, down: 0, lines: 0, own: 0, moth: 0, room: 0, limit: 0, reopen: 0 };
        for (const [k, D] of Y.dec) if (k.slice(k.indexOf('|') + 1) === t.type) for (const f of Object.keys(t.dec)) t.dec[f] += D[f];
        t.decay = (t.cap - t.cap0) - t.dec.up - t.dec.down - t.dec.lines;     // what the step did not add or remove (the game's auto-downsize)
      }
      const retAt = (bd) => types.find((t) => t.type === bd.type)?.byN.get(world.states.nation[bd.state])?.ret;   // T7 (Q4)
      let capMove = 0, capTotal = 0, mothK = 0, privCap = 0, resLowCap = 0, wCap = 0, wLn = 0, nPriv = 0, nLate = 0, hurdleCap = 0, resLowAll = 0;
      const resLowBy = new Map();   // T7: capacity with reserve under half, per type (every type; the test counts those at or above h_A)
      world.buildings.forEach((bd, b) => {
        if (moves(bd)) { capMove += Math.abs(bd.capacity - (bs.cap0[b] ?? 0)); capTotal += bd.capacity; mothK += mothCap(bd); }   // reported: mothballed share (owner Q8; per level, answer E)
        if (!priv(bd) || !(bd.capacity > 0)) return;
        privCap += bd.capacity; nPriv++;
        const Rs = P10.RES_WEEKS * Math.max(0, bd.costE ?? 0);
        const low = !(Rs > 0) || bd.cash / Rs < P10.RES_RIDE, rt = retAt(bd);
        const tested = moves(bd) ? Number.isFinite(rt) && rt >= hA : false;   // T7 over the (nation, type)s at or above h_A (railways: no return)
        if (low) { resLowAll += bd.capacity; resLowBy.set(bd.type, (resLowBy.get(bd.type) ?? 0) + bd.capacity); }
        if (tested) { hurdleCap += bd.capacity; if (low) resLowCap += bd.capacity; }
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
        resLow: hurdleCap > 0 ? resLowCap / hurdleCap : 0, resLowAll: privCap > 0 ? resLowAll / privCap : 0, hurdleCap,
        budget: { start: budget0, year: Y.budget, end: budgetMark() },
        pLo: Y.pLo, pHi: Y.pHi, local: Y.local, qty: Y.qty, resLowBy, privCap,
      };
      yr.goodPrice = goodPrices(yr, tables, nS);           // Q1: per good, value-weighted (reported)
      yr.money = moneyYear(world, yr.budget.year, yr.budget.end);   // owner, 16 Dec 2026: money by nation and year (reported)
      let res = null;
      if (year >= from && !settle) {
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
        wlMove: yr.wlMove, resLow: yr.resLow, moth: capTotal > 0 ? mothK / capTotal : 0, money: yr.money, wrong: types.flatMap((t) => [...t.byN].filter(([, e]) => e.wrong).map(([n]) => `${tables.nations.rows[n].id}:${t.type}`)) });
      const plotAll = Y.plotS.reduce((a, x) => a + x, 0) / Math.max(1e-9, Y.labourW);
      const t = res;
      log(`year ${year} (${dateOf(world.week - 1, WARM.START_YEAR).year}): PI ${pi.toFixed(3)}${inj ? ` rescaled (injected ${inj.toFixed(0)})` : ''}, capacity ${capTotal.toFixed(0)} moved ${pct(capMove / capTotal, 2)}, unemployment ${pct(yr.unempAll)} (max state ${pct(Math.max(...yr.unemp.filter(Number.isFinite)))}), on plots ${pct(plotAll)}, wages changed late ${pct(yr.wageLate)} |ln bw| ${yr.wageLn.toFixed(3)}, |Δwl| ${yr.wlMove.toFixed(2)}, reserve<0.5 ${pct(yr.resLow)}, mothballed ${pct(capTotal > 0 ? mothK / capTotal : 0)}, wrong-way ${history.at(-1).wrong.length}, new lines ${lines.length - Y.lines}, heads moved ${moved.heads.toFixed(0)}`
        + (t ? ` | T1 ${t.t1 ? 'ok' : 'x'} T2 ${t.t2.ok ? 'ok' : 'x'}(${t.t2.mean.toFixed(3)}/${t.t2.max.toFixed(3)}) T3 ${t.t3 ? 'ok' : 'x'} (prices moved ${t.priceBad}, reported) T4 ${t.t4 ? 'ok' : `x(${t.uOk ? '' : 'all '}${t.jobsBad} states)`} (plots over 25% ${t.plotsOver}, reported) T5 ${t.t5 ? 'ok' : 'x'} T6 ${t.t6 ? 'ok' : 'x'} T7 ${t.t7 ? 'ok' : 'x'}${t.pass ? ' PASS' : ''}` : ''));
      for (const x of moneyLog(yr.money, tables)) log(x);
      if (onYear) onYear(world, yr, tables);              // diagnostics only (no effect on the run)
      lastYear = { ...yr, goodPricePrev: prev?.goodPrice ?? null, plotS: Y.plotS.map((x) => x / Y.weeks), labS: Y.labS.map((x) => x / Y.weeks), test: res };
      prev = yr;
      // year-start marks for the next year
      Y = newYear();
      world.buildings.forEach((bd, b) => { bs.cap0[b] = bd.capacity; bs.bw0[b] = bd.wage ?? 0; bs.bwLast[b] = bd.wage ?? 0; bs.profY[b] = 0; bs.wkY[b] = 0; });
      if (passRun >= WARM.PASS_YEARS) { converged = true; break; }
    }
  }
  const profit52 = world.buildings.map((bd, b) => (bs.ring52[b] ? bs.ring52[b].reduce((a, x) => a + x, 0) : 0));
  return { converged, stopped, sim, tables, loaded, hash, years: history.length, history, staff, injected, profit52, ps, LP, lines, moved, hA, HA, lastYear, rightSize: RS.rows };
}

/** freeze(run) -> { tables: { name: rows }, loans: { nation: { bankLoans, service, profit } } } (P8 s.6.4, P10 s.11.3 step 6). */
/** freeze(run, { realLoans, topUp }): realLoans writes each building's own loans (the game's, tools/start-settle.mjs) instead of
 * the profit52 rebase; topUp false leaves every owners' pool where the run left it. */
export function freeze(run, { realLoans = false, topUp: doTopUp = true } = {}) {
  const { sim, tables, profit52 } = run, world = sim.world;
  // the last month end moved people between professions (movePeople) after the week's labour match: one more match
  // (the game's own rule, as the start pass runs it) so the written staff fits the written heads and reloads as written
  const ctx = { world, tables, scratch: {}, date: { weekOfMonth: 0, monthEnd: false }, reason() {}, alert() {}, week: world.week };
  needs(ctx); match(ctx);
  // owner answer NQ7 (d) of 16 Dec 2026: every owners' pool below its fair pool T is topped up to T from the pools above T
  // in proportion (stagea.topUpPools; money moved, not created; reported), before the loan rebase reads the holders' cash
  const topUp = doTopUp ? topUpPools(ctx) : { k: 0, T: [], before: [], after: [], transfers: [] };
  const nS = world.dims.nStates, nG = world.dims.nGoods, nN = world.dims.nNations, LP = run.LP, nP = LP.nP;
  const sid = (s) => tables.states.rows[s].id, gid = (g) => tables.goods.rows[g].id, nid = (n) => tables.nations.rows[n].id;
  // (1) trader goods: only what traders hold for sale (trade.held). The freight pipeline stays a pipeline: each route's
  // waiting goes into its startFlows row (waiting) and every lot in transit into startLots (below), so the game does not
  // offer weeks of pipeline for sale in week 1 (the old fold put them all in traderHeld: tools opened at 0.46 x base).
  const tHeld = new Float64Array(nN * nS * nG);
  tHeld.set(world.trade.held);
  let landed = 0, abroad = 0;     // units kept in transit: heading for a state / heading overseas (reported)
  for (const lot of world.trade.lots) { if (isRegionEnd(lot.dst)) abroad += lot.qty; else landed += lot.qty; }
  // (2) loan rebase (P8 s.6.5)
  const D = cashTotals(world), isPublic = (bd) => isPublicType(tables, bd.type);
  const wB = world.buildings.map((bd, b) => (!bd.plot && !isPublic(bd) ? bd.capacity * Math.max(0, profit52[b]) : 0));
  const wN = new Float64Array(nN), loan = new Float64Array(world.buildings.length), loansN = new Float64Array(nN), profitN = new Float64Array(nN);
  world.buildings.forEach((bd, b) => { wN[world.states.nation[bd.state]] += wB[b]; if (!bd.plot) profitN[world.states.nation[bd.state]] += profit52[b]; });
  const RATE = run.HA.rate;                                   // the cheapest start loan rate (P10 s.11.1)
  const lent = realLoans ? loansOn(world, HOLDER.BUILDING) : null;
  // a settled start writes staff, heads, plot workers and the age split unrounded: where a profession was fully employed in
  // the run, staff equal its workers exactly, and rounding would leave the loaded staff a sliver over them (laid off in week 0)
  const exact = realLoans ? (x) => x : sig;
  world.buildings.forEach((bd, b) => {
    const n = world.states.nation[bd.state];
    if (lent) { loan[b] = sig(lent[b] ?? 0); loansN[n] += loan[b]; return; }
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
    const p10 = Array.isArray(bd.emp) ? { wage: sig(bd.wage), emp: bd.emp.map((x) => exact(Math.max(0, x))), hireRate: sig(bd.hireRate ?? P10.HIRE_START) } : {};
    // owner Q8: stage A's loss weeks and mothballing carry into the start (firms.initFirm keeps them)
    // owner answer E: per-level mothballing, the mothballed levels as moth (whole building: mothballed too)
    const mk = mothCap(bd);
    const fm = { ...(bd.mothballed ? { mothballed: true } : {}), ...(mk > 0 && !bd.mothballed ? { moth: sig(mk) } : {}), ...(bd.lossWeeks > 0 ? { lossWeeks: bd.lossWeeks } : {}) };
    // the stock market as it stands (production.loadStocks reads it on a settled start): input stocks, normal output and sales
    const qm = (m) => { const o = {}; for (const [k, v] of Object.entries(m ?? {})) if (v > 0) o[k] = sig(v); return Object.keys(o).length ? o : null; };
    const sm = { inStock: qm(bd.inStock), outAvg: qm(bd.outAvg), soldAvg: qm(bd.soldAvg) };
    for (const k of Object.keys(sm)) if (!sm[k]) delete sm[k];
    startBuildings.push({ id: bd.id, state: sid(bd.state), type: bd.type, ...(bd.method ? { method: bd.method } : {}),
      levels: sig(bd.capacity), built: sig(bd.built), cash: sig(bd.cash), held, ...(bd.sales != null ? { sales: sig(bd.sales) } : {}),
      // owner answer J (16 Dec 2026): a service building's sales EMA, so 1836 opens at its stage A run (production.svcRun)
      ...(bd.svcSales != null ? { svcSales: sig(Math.max(0, bd.svcSales)) } : {}), loan: loan[b], ...p10, ...fm, ...sm });
  });
  const H = world.households, L = world.labour, startHouseholds = [];
  for (let s = 0; s < nS; s++) for (let p = 0; p < nP; p++) {
    const g = s * nP + p;
    // P10 s.3.2: wealth level, income EMA, plot workers (wlNorm is not written: owner Q6 sets the expected level by
    // profession and literacy, not a memory); owner answer Q-A (a): the age split and literacy (agesRow)
    startHouseholds.push({ id: `${sid(s)}:${LP.ids[p]}`, heads: exact(H.heads[g]), cash: sig(H.cash[g]), wage: sig(L.wage[g]), spendRef: sig(H.spendRef[g]),
      wlV3: H.wl[g], incE: sig(H.incE[g]), onPlot: exact(H.onPlot?.[g] ?? 0), ...agesRow(world, g, exact),
      ...(realLoans ? { incAcc: sig(H.incomeAcc[g]), incLast: sig(H.incomeLast[g]) } : {}) });
  }
  const startStates = [];
  const plotOf = new Map(world.buildings.filter((bd) => bd.plot).map((bd) => [bd.state, bd]));
  const qm2 = (m) => { const o = {}; for (const [k, v] of Object.entries(m ?? {})) if (v > 0) o[k] = sig(v); return Object.keys(o).length ? o : null; };
  for (let s = 0; s < nS; s++) {
    const pl = plotOf.get(s), sm = { plotHeld: qm2(pl?.held), plotOutAvg: qm2(pl?.outAvg), plotSoldAvg: qm2(pl?.soldAvg) };
    for (const k of Object.keys(sm)) if (!sm[k]) delete sm[k];
    startStates.push({ id: sid(s), rural: !!H.rural?.[s], plotP0: sig(L.plotP0?.[s] ?? 0), ...sm });
  }
  const startMarkets = [], m = world.markets;
  for (let s = 0; s < nS; s++) for (let g = 0; g < nG; g++) {
    const i = s * nG + g, row = { id: `${sid(s)}:${gid(g)}`, price: sig(m.price[i]), lastPrice: sig(m.lastPrice[i]) };
    // the last week's order book (supply, demand, own buyers, fill rates): week 0's trade plan (traders.planTarget) and
    // every other reader of last week's market see stage A's market, not an empty one (no first-week target collapse)
    for (const k of ['supply', 'demand', 'buyLocal']) if (m[k]?.[i] > 0) row[k] = sig(m[k][i]);
    for (const k of ['fill', 'hhFill']) if (m[k] && m[k][i] < 1) row[k] = sig(m[k][i]);
    if (world.stocks.store[i] > 0) row.store = sig(world.stocks.store[i]);
    const th = {};
    for (let n = 0; n < nN; n++) { const q = tHeld[(n * nS + s) * nG + g]; if (q > 0) th[nid(n)] = sig(q); }
    if (Object.keys(th).length) row.traderHeld = th;
    if (m.flowAvg?.[i] > 0) row.flowAvg = sig(m.flowAvg[i]);
    const tIn = {}, tSold = {};
    for (let n = 0; n < nN; n++) {
      const k = (n * nS + s) * nG + g;
      if (world.trade.inAvg?.[k] > 0) tIn[nid(n)] = sig(world.trade.inAvg[k]);
      if (world.trade.soldAvg?.[k] >= 0 && (world.trade.inAvg?.[k] > 0 || tHeld[k] > 0)) tSold[nid(n)] = sig(world.trade.soldAvg[k]);
    }
    if (Object.keys(tIn).length) row.traderIn = tIn;
    if (Object.keys(tSold).length) row.traderSold = tSold;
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
  // owner answer to WARMUP-REPORT Q-C (16 Dec 2026): a negative treasury is written as start bond debt at the nation's
  // rate now (bondRate(bank rate, premium), a new 10-year bond: 520 weeks to redemption) with the treasury at 0, so the
  // game does not sell it in week 0. It joins the stage A bonds' face-weighted rate and weeks (one owners-held bond,
  // bonds.init). No money moves at the freeze: the hole was money the treasury had already paid out, so the start holds
  // the hole's amount more than stage A's end (reported per nation, fr.holes; as a bank buying the bond in week 0 would).
  const holes = {}, tre = new Float64Array(nN);
  for (let n = 0; n < nN; n++) {
    tre[n] = world.nations.treasury[n];
    const h = holeOf(world, n);
    if (!h) continue;
    dF[n] += h.amount; dR[n] += h.amount * h.rate; dW[n] += h.amount * h.weeks;
    holes[nid(n)] = h;
    tre[n] = 0;
  }
  const startNations = [];
  for (let n = 0; n < nN; n++) {
    startNations.push({ id: nid(n), ownersCash: sig(world.nations.ownersCash[n]), treasury: sig(tre[n]), bankLoans: sig(loansN[n]),
      ...(dF[n] > 0 ? { debt: sig(dF[n]), debtRate: sig(dR[n] / dF[n]), debtWeeks: Math.round(dW[n] / dF[n]) } : {}),
      // V3WAY-17DEC s.3: the 13-week averages of the week's value added and revenue (outputYear / revenueYear = 52 x these)
      ...(world.nations.avgSet?.[n] ? { outputWeek: sig(world.nations.outAvg[n]), revenueWeek: sig(world.nations.revAvg[n]) } : {}),
      // the banks' profit ring (confidence's profit surprise) reloads at the run's own last year of monthly profit, not at
      // full-capacity margins (banks.initFinance reads profitMonth)
      ...(realLoans && world.banks?.profitRing ? { profitMonth: sig(world.banks.profitRing.subarray(n * 36 + 24, n * 36 + 36).reduce((a, x) => a + x, 0) / 12) } : {}),
      // a settled start carries the banks' books as the run left them (banks.loadBankBooks), not rebuilt from cash and loans
      ...(realLoans && world.banks ? bankBookRow(world, tables, n) : {}),
      ...budgetRow(world.fiscal, n), ...tariffRow(world, tables, n) });
  }
  const flows = new Map();
  const endId = (x) => (isRegionEnd(x) ? tables.overseas_regions.rows[regionOf(x)].id : sid(x));
  for (const r of world.trade.routes) {
    const wait = r.waiting > 0 && !isRegionEnd(r.src) ? r.waiting : 0;   // bought at the source, waiting for freight
    if (!(r.flow > 0) && !(wait > 0)) continue;
    const id = `${endId(r.src)}>${endId(r.dst)}:${gid(r.good)}`;
    const f = flows.get(id) ?? { q: 0, wait: 0 };
    f.q += r.flow > 0 ? r.flow : 0; f.wait += wait;
    flows.set(id, f);
  }
  const startFlows = [...flows].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([id, f]) => ({ id, qtyWeek: sig(f.q), ...(f.wait > 0 ? { waiting: sig(f.wait) } : {}) }));
  // lots in transit (overseas-bound ones too), aggregated by route, nation and weeks left (unitCost: quantity-weighted)
  const lotAgg = new Map();
  for (const lot of world.trade.lots) {
    if (!(lot.qty > 0)) continue;
    const route = `${endId(lot.src)}>${endId(lot.dst)}:${gid(lot.good)}`, weeksLeft = Math.max(0, lot.arrive - world.week);   // 0: lands in the game's first week
    const id = `${route}|${nid(lot.nation)}|${weeksLeft}`;
    const a = lotAgg.get(id) ?? { id, route, nation: nid(lot.nation), qty: 0, weeksLeft, cost: 0 };
    a.qty += lot.qty; a.cost += lot.qty * (lot.unitCost ?? 0);
    lotAgg.set(id, a);
  }
  const startLots = [...lotAgg.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((a) => ({ id: a.id, route: a.route, nation: a.nation, qty: sig(a.qty), weeksLeft: a.weeksLeft, unitCost: sig(a.cost / a.qty) }));
  const o = world.continent.overseas, startOverseas = [];
  tables.overseas_regions.rows.forEach((reg, R) => {
    startOverseas.push({ id: reg.id, purse: sig(o.purse[R]), normalPurse: sig(o.normalPurse[R]) });
    for (let g = 0; g < nG; g++) {
      const i = R * nG + g;
      if (!o.side[i]) continue;
      startOverseas.push({ id: `${reg.id}:${gid(g)}`, pool: sig(o.pool[i]), price: sig(o.price[i]), normal: sig(o.normal[i]) });
    }
  });
  // construction sites under way, in queue order (investment.loadStartSites): a site's bank loan is settled from its cash
  // (the bank books are rebuilt from the holders' cash at load), so a start site owes nothing
  const siteLoan = loansOn(world, HOLDER.SITE), startSites = [];
  world.sites.forEach((x, i) => {
    if (x.done || x.abandoned) return;
    const rec = {};
    for (const [k, v] of Object.entries(x)) if (!SITE_OWN_FIELDS.includes(k)) rec[k] = typeof v === 'number' ? sig(v) : v;
    rec.cash = sig(x.cash - (siteLoan[i] ?? 0));
    startSites.push({ id: `${sid(x.state)}:${x.type}:${startSites.length}`, state: sid(x.state), type: x.type, owner: nid(x.owner), rec,
      ...(x.retool ? { retool: { building: world.buildings[x.retool.b].id, method: x.retool.method } } : {}) });
  });
  const last = run.history.at(-1);
  const startMeta = [{ id: 'aurelith', staffMult: run.staff.mult, years: run.years, priceIndex: sig(last?.pi ?? 1), seed: WARM.SEED, startYear: 1836,
    converged: run.converged, hurdle: sig(run.hA), ...(realLoans && harvestRow(world, tables) ? { harvest: harvestRow(world, tables) } : {}),
    ...(realLoans && world.continent?.bullion ? { bullion: bullionRow(world.continent.bullion) } : {}) }];
  const poolTopUp = { k: topUp.k, nations: topUp.T.map((T, n) => ({ id: nid(n), T, before: topUp.before[n], after: topUp.after[n] })),
    transfers: topUp.transfers.map((x) => ({ from: nid(x.from), to: nid(x.to), gold: x.gold })) };
  return { tables: { startBuildings, startHouseholds, startMarkets, startNations, startFlows, startLots, startOverseas, startMeta, startStates, startSites }, loans, landed, abroad, holes, poolTopUp };
}

/**
 * addConstruction(run, fr, hash, log) -> { rounds: [{ adds, heads, sites }] } (COLLAPSE-STAGE2: the construction
 * allowance). Stage A has no investment, so its markets never see the building sites' orders; the game's investors
 * start sites in week 1. The frozen start is run BUILD_WEEKS weeks as the game runs it (never written); demandOf gives
 * a week's share of the build bills of the sites started in that year, and the households' and overseas orders as the
 * game has them. supplyPlan then adds whole levels of the makers of the construction goods (and what those need) to
 * the frozen rows, staffed from the state's peasants, as before stage A. Repeated BUILD_ROUNDS times (with the
 * materials there, the investors start more). The added levels start staffed (existing rows: staff + the levels' full
 * need; a new line is written without staff, so the game's start hiring pass staffs it, labour startStaff); the peasants who leave take their
 * share of the plot land's start size with them (plotP0 = c x the start's peasants).
 */
export function addConstruction(run, fr, hash, log = () => {}) {
  const LP = run.LP, nP = LP.nP, out = { rounds: [] };
  for (let round = 0; round < WARM.BUILD_ROUNDS; round++) {
    const tables = { ...run.loaded };
    for (const [name, rows] of Object.entries(fr.tables)) tables[name] = mk(name, rows);
    const sim = createSim({ tables, tablesHash: hash, seed: WARM.GAME_SEED, startYear: 1836 });
    const D = demandOf(sim, STAGES, WARM.BUILD_WEEKS, WARM.BUILD_WEEKS);
    const nS = tables.states.rows.length, cott = new Float64Array(nS), pop = new Float64Array(nS), hrow = new Map(fr.tables.startHouseholds.map((r) => [r.id, r]));
    tables.states.rows.forEach((r, s) => { for (let p = 0; p < nP; p++) { const h = hrow.get(`${r.id}:${LP.ids[p]}`)?.heads ?? 0; pop[s] += h; if (p === LP.co) cott[s] = h; } });
    const goods = constructionGoods(tables);
    let sites = 0; for (const g of goods) for (let s = 0; s < nS; s++) sites += D.sites[s * tables.goods.rows.length + g];
    log(`construction allowance (round ${round + 1}): a game year from the frozen start; the sites started in it order ${sites.toFixed(0)} units of construction goods a week; at the ceiling, states (mean): ${ceilLine(tables, D, goods)}`);
    const plan = supplyPlan(tables, D, { goods, cott, pop, log });
    out.rounds.push({ adds: [...plan.adds.values()], heads: plan.heads.reduce((a, x) => a + x, 0), sites });
    if (plan.adds.size === 0) break;
    // the frozen rows
    const seen = new Set();
    fr.tables.startBuildings = fr.tables.startBuildings.map((r) => {
      const a = plan.adds.get(r.id);
      if (!a) return r;
      seen.add(r.id);
      // the added levels start staffed (their workers were moved from the peasants); the levels already there keep the staff stage A left them
      const lines = linesOf(tables, LP, { type: r.type, state: a.state, method: r.method, plot: false });
      const emp = Array.isArray(r.emp) && r.emp.length === lines.length ? r.emp.map((x, l) => sig(x + lines[l].perCap * a.add)) : r.emp;
      return { ...r, levels: sig(r.levels + a.add), built: sig((r.built ?? r.levels) + a.add), ...(emp ? { emp } : {}) };
    });
    for (const a of plan.adds.values()) if (!seen.has(a.id)) fr.tables.startBuildings.push({ id: a.id, state: tables.states.rows[a.state].id, type: a.type, ...(a.method ? { method: a.method } : {}), levels: a.add, built: a.add, cash: 0, held: {}, loan: 0 });
    const moved = new Float64Array(nS);
    tables.states.rows.forEach((st, s) => {
      const c = hrow.get(`${st.id}:${LP.ids[LP.co]}`);
      if (!c || !(c.heads > 0)) return;
      for (let p = 0; p < nP; p++) {
        const h = plan.heads[s * nP + p], r = hrow.get(`${st.id}:${LP.ids[p]}`);
        if (!(h > 0) || !r) continue;
        const N = r.heads + h, mix = (a, b) => sig((a * r.heads + b * h) / N);
        if (r.ages && c.ages) r.ages = { young: mix(r.ages.young, c.ages.young), work: mix(r.ages.work, c.ages.work), old: mix(r.ages.old, c.ages.old) };
        else if (c.ages && !r.ages) r.ages = { ...c.ages };
        if (typeof c.lit === 'number') r.lit = typeof r.lit === 'number' ? mix(r.lit, c.lit) : c.lit;
        r.heads = sig(N); moved[s] += h;
      }
      if (moved[s] > 0) {
        const k = Math.max(0, 1 - moved[s] / c.heads);
        c.heads = sig(c.heads * k);
        const ss = fr.tables.startStates.find((x) => x.id === st.id);
        if (ss && ss.plotP0 > 0) ss.plotP0 = sig(ss.plotP0 * k);
      }
    });
  }
  return out;
}

/**
 * holeOf(world, n) -> { amount, rate, weeks } when nation n's treasury is below 0 at the freeze, else null (owner answer
 * to WARMUP-REPORT Q-C, 16 Dec 2026): the hole becomes start bond debt (amount = -treasury) at the nation's rate now,
 * bondRate(bank rate, premiumOf), as a new 10-year bond (weeks to redemption = its term); the freeze writes the treasury
 * as 0. Needs the bond book (world.credit). Owner answer NQ4 (b) of 16 Dec 2026 (WARMUP-REPORT run 4: Cascoren's hole
 * bond came out at 62%): the hole bond carries no debt premium: the premium less its debt parts (debt_level,
 * debt_step); the base, past defaults, low confidence, standard and politics parts stay.
 */
export function holeOf(world, n) {
  const T = world.nations.treasury[n];
  if (!(T < 0) || !world.credit) return null;
  const p = bonds.premiumOf(world, n), prem = p.total - (p.parts.debt_level ?? 0) - (p.parts.debt_step ?? 0);
  return { amount: -T, rate: bonds.bondRate(bankRateOf(world, n), prem), weeks: bonds.BOND.KINDS['10y'] };
}

/**
 * agesRow(world, g) -> { ages: { young, work, old }, lit } of household group g at the end of stage A (owner answer to
 * WARMUP-REPORT Q-A (a), 16 Dec 2026): the group's people by age as shares of its people, and its literacy, so the
 * game's initPop starts the group as stage A's migration left it instead of re-splitting its heads by the family mix.
 * {} without the people (pop off) or for a group with nobody in it.
 */
export function agesRow(world, g, num = sig) {
  const Pp = world.pop;
  if (!Pp?.on) return {};
  const n = Pp.n, o = g * 3, N = n[o] + n[o + 1] + n[o + 2];
  if (!(N > 0)) return {};
  return { ages: { young: num(n[o] / N), work: num(n[o + 1] / N), old: num(n[o + 2] / N) }, lit: sig(Pp.lit[g]) };
}

/**
 * budgetRow(F, n) -> the startNations budget fields of nation n (owner answer A of 16 Dec 2026: the tax rates and
 * spending levels the AI Treasury desk set in stage A are written into the start; core/fiscal startBudget loads them):
 * taxOn / taxRate per tax, income bands, levels of lines 0-7, repayment pace and weeks kept. {} without fiscal.
 */
export function budgetRow(F, n) {
  if (!F) return {};
  const taxOn = {}, taxRate = {}, bands = {}, lines = {};
  for (let t = 0; t < N_TAX; t++) { taxOn[TAX_IDS[t]] = F.on[n * N_TAX + t] ? 1 : 0; taxRate[TAX_IDS[t]] = sig(F.rate[n * N_TAX + t]); }
  for (let b = 0; b < N_BAND; b++) bands[BAND_IDS[b]] = sig(F.band[n * N_BAND + b]);
  for (let l = 0; l <= LINE.RELIEF; l++) lines[LINE_IDS[l]] = sig(F.level[n * N_LINE + l]);
  return { taxOn, taxRate, bands, lines, repayPace: sig(F.pace[n]), repayKeep: sig(F.keep[n]) };
}

/**
 * tariffRow(world, tables, n) -> { tariff: law id } of nation n at the end of stage A (owner answer W2 (a) of 16 Dec 2026:
 * the Treasury desk's last surplus step lowers the tariff law, so the law it left is part of the stage A budget and is
 * written into the start; createWorld / initLaws load it over the nations row). {} for a nation with no tariff law
 * (the unclaimed lands).
 */
export function tariffRow(world, tables, n) {
  const row = tables.nations.rows[n];
  if ((row.laws?.tariff ?? row.tariff) == null || !world.nations.tariffLevel) return {};
  return { tariff: TARIFF_LAW_IDS[world.nations.tariffLevel[n]] };
}

/** reloadCheck(tablesWithStart, frozen) -> mismatches (createWorld from the written tables vs the frozen rows, 6 s.f.; shelves excepted). */
/** loansOn(world, bType) -> { [holder id]: principal + arrears } of the open bank loans of that holder type. */
/** bullionRow(bu) -> the world gold and silver stock a settled start carries (startMeta bullion; banks.loadBankBooks). */
const bullionRow = (bu) => ({ goldStock: bu.goldStock, goldStock0: bu.goldStock0, silverStock: bu.silverStock, silverPrice: bu.silverPrice });

export function loansOn(world, bType) {
  const out = {};
  for (const l of world.credit?.loans ?? []) if (l.bType === bType && l.principal + (l.arrears ?? 0) > 0) out[l.bId] = (out[l.bId] ?? 0) + l.principal + (l.arrears ?? 0);
  return out;
}

export function reloadCheck(tables, frozen) {
  const w = createWorld(tables), out = [];
  const nG = w.dims.nGoods, close = (a, b) => Math.abs(a - b) <= 5e-6 * Math.max(1, Math.abs(a), Math.abs(b));
  frozen.startBuildings.forEach((r, b) => {
    const bd = w.buildings[b];
    if (!bd || bd.id !== r.id) { out.push(`building ${r.id}: order`); return; }
    if (!close(bd.capacity, r.levels) || !close(bd.cash, r.cash) || !close(bd.built, r.built)) out.push(`building ${r.id}: levels / cash / built`);
    if (r.wage != null && !close(bd.wage, r.wage)) out.push(`building ${r.id}: wage`);
    if ((r.sales != null && !close(bd.sales ?? NaN, r.sales)) || (r.svcSales != null && !close(bd.svcSales ?? NaN, r.svcSales))) out.push(`building ${r.id}: sales`);
    if (!!bd.mothballed !== !!r.mothballed || (bd.lossWeeks ?? 0) !== (r.lossWeeks ?? 0) || !close(bd.mothballed ? 0 : mothCap(bd), r.moth ?? 0)) out.push(`building ${r.id}: mothballed / loss weeks`);
    if (Array.isArray(r.emp) && (!Array.isArray(bd.emp) || bd.emp.length !== r.emp.length || r.emp.some((x, l) => !close(bd.emp[l], x)))) out.push(`building ${r.id}: staff`);
    // shelves are not compared: createWorld's initStocks sets every shelf to its normal cover by rule (stock market, 18 Dec 2026)
  });
  for (const r of frozen.startMarkets) {
    const k = r.id.lastIndexOf(':'), s = tables.states.index.get(r.id.slice(0, k)), g = tables.goods.index.get(r.id.slice(k + 1));
    if (g === undefined) continue;
    if (!close(w.markets.price[s * nG + g], r.price)) out.push(`market ${r.id}: price`);
  }
  const nP = w.households.cash.length / w.dims.nStates;
  frozen.startHouseholds.forEach((r, g) => {
    if (!close(w.households.cash[g], r.cash) || !close(w.labour.wage[g], r.wage) || !close(w.households.heads[g], r.heads)) out.push(`households ${r.id}`);
    if (w.households.wl[g] !== (r.wlV3 ?? r.wl) || !close(w.households.onPlot[g], r.onPlot) || !close(w.households.incE[g], r.incE)) out.push(`households ${r.id}: wl / onPlot / incE`);
  });
  if (frozen.startHouseholds.length !== w.households.cash.length || nP < 1) out.push('households: shape');
  if (frozen.startMeta?.[0]?.harvest && JSON.stringify(harvestRow({ ...w, week: 0 }, tables)) !== JSON.stringify(frozen.startMeta[0].harvest)) out.push('harvest year');
  // owner answer to WARMUP-REPORT Q-A (a): the people the game's initPop makes keep the frozen age split and literacy
  initPop(w, tables, createRng('reload'));
  frozen.startHouseholds.forEach((r, g) => {
    if (!r.ages) return;
    const n = w.pop.n, o = g * 3, h = r.heads, t = r.ages.young + r.ages.work + r.ages.old;
    if (!close(n[o], h * r.ages.young / t) || !close(n[o + 1], h * r.ages.work / t) || !close(n[o + 2], h * r.ages.old / t)) out.push(`households ${r.id}: ages`);
    if (r.lit != null && !close(w.pop.lit[g], r.lit)) out.push(`households ${r.id}: literacy`);
  });
  frozen.startStates.forEach((r, s) => {
    // plot land comes from the free arable land on the full map (core/map/land.js), not from the frozen start
    if (!!w.households.rural[s] !== r.rural || (!hasArable(tables, s) && !close(w.labour.plotP0[s], r.plotP0))) out.push(`state ${r.id}: rural / plot land`);
  });
  // the freight pipeline loads as written: route waiting and lots in transit (startLots), goods only
  const wantWait = (frozen.startFlows ?? []).reduce((a, r) => a + (r.waiting ?? 0), 0), haveWait = w.trade.routes.reduce((a, r) => a + r.waiting, 0)
;   // a row whose route is not seeded loads as trader stock at its source (seedPipeline), which initTraderStocks then
    // tops up to its normal cover by rule, so only the routes' own waiting is compared (it may fall short, never exceed)
  if (haveWait > wantWait * (1 + 5e-6) + 5e-6) out.push(`trade: route waiting ${haveWait} (wrote ${wantWait})`);
  const wantLots = (frozen.startLots ?? []).reduce((a, r) => a + r.qty, 0), haveLots = w.trade.lots.reduce((a, l) => a + l.qty, 0);
  if (!close(wantLots, haveLots)) out.push(`trade: lots in transit ${haveLots} (wrote ${wantLots})`);
  bonds.init(w, tables);                                       // the start debt is loaded by the bond book (finance on)
  frozen.startNations.forEach((r, n) => {
    if (!close(w.nations.ownersCash[n], r.ownersCash) || !close(w.nations.treasury[n], r.treasury)) out.push(`nation ${r.id}: cash`);
    if (!close(w.nations.debt[n], r.debt ?? 0)) out.push(`nation ${r.id}: debt`);
    if (r.tariff != null && TARIFF_LAW_IDS[w.nations.tariffLevel[n]] !== r.tariff) out.push(`nation ${r.id}: tariff`);   // W2 (a)
  });
  // owner answer A of 16 Dec 2026: the start budget (taxes, bands, line levels, repayment) is loaded by initFiscal
  initFiscal(w, tables);
  frozen.startNations.forEach((r, n) => {
    const b = budgetRow(w.fiscal, n);
    const same = (x, y) => Object.keys(y ?? {}).every((k) => close(x[k], y[k])) && Object.keys(x).length === Object.keys(y ?? {}).length;
    if (!same(b.taxOn, r.taxOn) || !same(b.taxRate, r.taxRate) || !same(b.bands, r.bands)) out.push(`nation ${r.id}: taxes`);
    if (!same(b.lines, r.lines) || !close(b.repayPace, r.repayPace) || !close(b.repayKeep, r.repayKeep)) out.push(`nation ${r.id}: budget lines / repayment`);
  });
  if (frozen.startSites?.length) {                // construction sites under way load with finance (investment.init)
    const w2 = createWorld(tables);
    initFinance(w2, tables, createRng('reload'));
    if (w2.sites.length !== frozen.startSites.length || frozen.startSites.some((r, i) => !close(w2.sites[i].cash, r.rec.cash) || !close(w2.sites[i].workDone ?? 0, r.rec.workDone ?? 0))) out.push('sites');
  }
  return out;
}

/**
 * stageB(outDir, hA) -> { pass, tests, scenario, ... } (P10 s.11.3 step 7): scenarios/p8_start_year.json on the
 * written tables (its map set to outDir), run through the scenario tool (seed 1; finance, fiscal, pop, investment and
 * AI on; harvest off; every ledger check every week). B1-B6 are read from the world through the tool's hooks; the
 * scenario's own expectations (B2-B5 as pseudo paths) are reported with it.
 */
/**
 * measureStart(outDir) -> per nation { profitMonth, spend, taxes } (the first MEASURE_END weeks of the written start run as
 * stage B runs them; weeks before MEASURE_FROM are the start's own settling and left out). profitMonth: the mean of the
 * month's profit of the non-plot buildings (what the banks' profit ring records); spend / taxes: a year of the treasury's
 * spending (not the AI's works and state-building lines, which it funds from a surplus, nor debt service) and of its
 * revenue by tax (index TAX_IDS, then tariffs) at the rates the start carries. Seeds only: the game does not read them.
 */
export async function measureStart(outDir) {
  const { runScenarioSpec } = await import('./scenario.js');
  const spec = JSON.parse(await readFile(path.join(GAME, 'scenarios/p8_start_year.json'), 'utf8'));
  spec.map = path.relative(path.join(GAME, 'maps'), outDir).split(path.sep).join('/');
  spec.seed = WARM.B_SEED; spec.years = 1;
  let nN = 0, F0 = null, weeks = 0, profit = null;
  const taxes = [], spend = [];
  const skip = new Set([LINE.WORKS, LINE.STATE_WORKS, LINE.INTEREST, LINE.REPAY].map((x) => LINE_IDS[x]));
  const snap = (w) => ({ rv: Float64Array.from(w.fiscal.revTotal), sp: Float64Array.from(w.fiscal.spendTotal) });
  let ids = [];
  const onStart = (run) => { const w = run.sim.world; nN = w.dims.nNations; ids = run.sim.tables.nations.rows.map((r) => r.id); profit = new Float64Array(nN); };
  const onWeek = (run) => {
    const w = run.sim.world;
    if (w.week === WARM.MEASURE_FROM) F0 = snap(w);
    if (w.week >= WARM.MEASURE_FROM) {
      weeks++;
      for (const b of w.buildings) if (!b.closed && !b.plot) profit[w.states.nation[b.state]] += b.acct?.profit ?? 0;
    }
    if (w.week >= WARM.MEASURE_END) {
      const F1 = snap(w), k = 52 / Math.max(1, w.week - WARM.MEASURE_FROM);
      for (let n = 0; n < nN; n++) {
        taxes.push(Array.from({ length: N_TAX_SLOTS }, (_, t) => (F1.rv[n * N_TAX_SLOTS + t] - F0.rv[n * N_TAX_SLOTS + t]) * k));
        let sp = 0;
        for (let l = 0; l < N_LINE; l++) if (!skip.has(LINE_IDS[l])) sp += (F1.sp[n * N_LINE + l] - F0.sp[n * N_LINE + l]) * k;
        spend.push(sp);
      }
      throw new Error('measureStart: done');
    }
  };
  try { await runScenarioSpec(spec, { onStart, onWeek }); } catch (e) { if (!/measureStart: done/.test(String(e.message))) throw e; }
  return ids.map((id, n) => ({ id, profitMonth: profit[n] / Math.max(1, weeks) * 52 / 12, spend: spend[n], taxes: taxes[n] }));
}

/**
 * balanceBudget(row, m) -> the startNations row with its tax rates raised until the year's revenue covers the year's
 * spending m measured (the AI Treasury desk's deficit order closes the gap the same way, but only once the treasury runs
 * below its band, and stage A's one year never got there). The head tax first, then the land tax, each up to its law maximum;
 * the rest of the gap stays (the game's desk answers it). A seed of the start budget, no rule.
 */
export function balanceBudget(row, m) {
  const rate = { ...(row.taxRate ?? {}) };
  let gap = m.spend - m.taxes.reduce((a, x) => a + x, 0);
  for (const [id, t] of [['head', TAX.HEAD], ['land', TAX.LAND]]) {
    const rev = m.taxes[t], r = rate[id] ?? RATE.START[t];
    if (!(gap > 0) || !(rev > 0) || !(r > 0)) continue;
    const to = Math.min(RATE.MAX[t], r * (1 + gap / rev));
    gap -= rev * (to / r - 1);
    rate[id] = sig(to);
  }
  return { ...row, taxRate: rate };
}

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
    // B1's yardstick: the interest rate the investors face at the start (the hurdle is the loan rate itself, no premium;
    // DEPEASANTING s.8), private-capacity weighted over the banking nations
    {
      const nNa = w.dims.nNations, nat0 = w.states.nation, cap0 = new Float64Array(nNa), tb = run.sim.tables;
      for (const bd of w.buildings) if (!bd.plot && !isPublicType(tb, bd.type) && bd.ownerType !== HOLDER.TREASURY) cap0[nat0[bd.state]] += bd.capacity;
      let rn = 0, rd = 0;
      for (let n = 0; n < nNa; n++) {
        if ((w.nations.banking?.[n] ?? BANKING.CHARTERED) === BANKING.NONE || !(cap0[n] > 0)) continue;
        rn += cap0[n] * hurdle(loanRate(bankRateOf(w, n), w.banks.conf[n])); rd += cap0[n];
      }
      M.rate0 = rd > 0 ? rn / rd : NaN;
    }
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
  const hEnd = hDen > 0 ? hNum / hDen : NaN;   // reported only (the rate at the year end, per confidence factor)
  const h = M.rate0;                            // B1: the interest rate the owners faced at the start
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

// Economic-model questions of the warm-up (P10 task rule: no provisional answer; the owner decides). The four questions
// of the first report were answered by the owner rules of 16 Dec 2026 (1 type return in the nation, 2 new lines only
// where the state imports, 3 subsistence plots, 4 budgets in stage A); the four of the second report by the owner's
// decisions (a)-(c) of the same day; questions 1-8 of the third report (the 30-year run that stopped at year 31) by the
// owner's answers of the same day, listed as answered below. New questions raised while building those answers follow.
const OPEN_QUESTIONS = [
  '## Model questions', '',
  'Answered (owner, 16 Dec 2026; specs/P10-employment.md, top blocks): the capacity step judges a type by its return in the nation and never shrinks a building (idle decay only); new lines open only where the state imports the good; plot output is subsistence, eaten at home and kept off the market; stage A runs the budgets; family plots owe no dues (land tax only; the start wage floor takes none off); stage A deficits are borrowed with bonds by the real bond rules (bought by the owners\' pool, no banks in stage A), so 1836 may open with debt; the AI\'s state building projects follow the private investment rules (type return in the nation above the hurdle, sells, staff, new lines only where the state imports).', '',
  'Answered (owner, 16 Dec 2026), the previous report\'s questions 1-8, now in the tool:',
  '1. **T3 prices per cell**: prices are reported, not tested. T3 tests capacity stationarity only; the report shows per good the value-weighted mean of price ÷ base and its change, and the per-cell moves and swings.',
  '2. **T4 plots ≤ 25% of labour**: no cap; the plot share of every state is reported (table above).',
  '3. **T4 jobs per state with no migration**: the population stage\'s migration runs in stage A (internal and cross-border moves; births, deaths, epidemics, profession changes and overseas emigration stay off). Per-state unemployment ≤ 12% stays tested.',
  '4. **T7 reserves against the seed\'s service capacity**: before stage A the seed is right-sized to its markets (section "Seed right-sized"; a data step of the tool), and T7 counts only the (nation, type)s at or above h_A.',
  '5. **T1 continent-wide against rule 1 per nation**: T1 is judged per (nation, type) against that nation\'s return; a profitable (nation, type) held back only because its good does not sell (month run < 0.75, no labour-room or level-limit hold) counts as constrained.',
  '6. **A first line of a missing staple**: the households\' unmet staple need (staple ordered - bought, after their own plot food) counts as the state\'s orders for every staple good nobody in the state could order, in rule 2\'s imports test (game: investment; warm-up: new lines).',
  '7. **Stage A budgets**: every nation\'s budget is run by the AI Treasury desk (deficit order: tax steps; surplus order: repayment, tax cuts, line raises), as for AI nations in a game: the budget\'s automatic rules are off (fiscal.auto 0) and the AI Cabinet answers the M09 tax-crisis and default cards (the cards step runs in stage A for them).',
  '8. **The owners\' pool below zero**: losing buildings mothball after the firms rule\'s 26 loss weeks in a row (now one level at a time, and a level reopens: answer E below); the start tables carry mothballed levels and loss weeks.', '',
  'Answered (owner, 16 Dec 2026), the rules round\'s questions A-C and Q9, now in the tool and the game:',
  'A. **The stage A budget reaches the 1836 start**: each nation\'s tax switches and rates, income bands, spending line levels (lines 0-7) and repayment pace are frozen into startNations and loaded by initFiscal (core/fiscal startBudget); the reload check compares them.',
  'B. **Loans abroad stay off in stage A** (Treasury desk surplus step 5).',
  'C. **Right-size services only** (goods markets over the line are listed, not cut).',
  'Q9. **The unclaimed lands\' budget in a game is run by the AI Treasury desk, as in stage A** (core/ai runAiStage: Treasury desk and the Cabinet\'s M09 card answers for the playable: false nation, no works switch, no loans abroad).', '',
  'Fixed in the convergence round (code bugs, not model choices; nothing tuned):',
  '- **Migration paid servants\' board to the jobless** (core/pop/migration.js prospects; P4-population s.8.1 updated): board is part of a servant\'s pay, bought by the employer for hired servants only, but the prospects formula added it in full, outside the job chance (1 - jobless share). A state whose servants were 98% jobless still drew migrants as servants (stage A year 12: Garbrisund 1,207 su of servants, 13 employed; Jorholm 2,031 su). Now (wage + board) x (1 - jobless share).',
  '- **Public buildings were mothballed** (core/finance/firms.js mothballStep, stage A and the game): schools, offices and trade centres sell nothing by design (their costs are their budget line), so every one counted 26 loss weeks and was mothballed for good in its first half year. Public types no longer count loss weeks.',
  '',
  'Answered (owner, 16 Dec 2026), the convergence round\'s questions E-H and the unclaimed lands, now in the tool and the game:',
  'E. **Mothballing per level, and reopening** (capital.md s.2.4, money.md s.7): after 26 loss weeks in a row ONE level is mothballed (firms.mothballStep: building.moth, capacity units; its last level = the whole building, run 0) and the count starts again; mothballed levels have no staff and run 0, and wear at the idle rate. A mothballed level reopens (one a month, firms.reopenLevel) when the type\'s return in that nation is at or above the hurdle and its good sells (month run of the open levels ≥ 0.75): game investment.reopen at the month end before the owners\' plans, warm-up reopenStep after the capacity step. Mothballed levels were out of K of ret_nt (now in K: answer I below) and are out of the sells run.',
  'F. **The glut rule for service buildings** (production.plan svcRun): run = sales EMA ÷ full output (svcSales; a week whose whole offer sold counts as full output sold, the goods rule\'s ramp at no stock held), the KEEP staff floor as for goods. Public buildings keep their budget line\'s run.',
  'G. **T1**: a profitable (nation, type) held back by any of rule 1\'s gates (its good does not sell, labour room / staff, level limit) and not grown counts as constrained.',
  'H. **Budgets**: no change; re-run after E and F (this report is the re-run when it was written by the tool).',
  'Unclaimed lands: the AI still runs their budget (Q9; stage A Q7), but their spending is capped at revenue, no borrowing (fiscal/budget.js capToRevenue at the month end: lines 0-7 scaled to the month\'s taxes, a treasury below 0 paid back first; bonds.weekly issues them no deficit bond), in stage A and in the game.', '',
  'Answered (owner, 16 Dec 2026), the rules round\'s open questions I and J, now in the tool and the game:',
  'I. (REPLACED 16 Dec 2026 by the owner\'s answer to the investment audit: mothballed levels are OUT of K, and the state\'s own return replaced the sells gate.) **Mothballed levels count in K of ret_nt** (option (b)): a type\'s return in a nation is its profit over all its capacity, mothballed levels included (game: investment.recordProfits rings and the nation ring of the candidates; warm-up: capacityStep and the T1/T2 tables). The sells run stays the run of the open levels (answer E), and capacityStep\'s growth stays on the open levels. A (nation, type) whose levels are all mothballed now has a return (near 0 or below), so it neither grows nor reopens.',
  'J. **Service buildings at the start, and the freight ratchet** (option (d)): (b) each service building\'s sales EMA (svcSales) is frozen into the 1836 start tables (startBuildings `svcSales`; createWorld loads it; the reload check compares it and `sales`), so 1836 opens at its stage A run; (c) while the carriers selling a route step\'s freight in a state plan to run under 1 (production.svcUnder: the glut rule\'s planned run of the open levels; a staff shortage does not count), the route\'s carry cap is lifted (traders.dispatch: carry = null), so the traders ask for all their waiting goods\' freight and the carriers see the demand.',
  '',
  'Found in this run (warm-up converge round 6; light checks, one seed): stage A does not converge, and it stops in year 28 (week 1425) on a money-nation ledger break at Yorsevholm (question K).',
  '- **Unemployment rises from year 8** (3.6% to 14.1% at year 25; 14 states over 12%), with mothballed levels at 17-19% of private capacity and private capacity shrinking from year 18 (T3 2.6-3.1% a year). Most types return under h_A (tenements 0.092, timbercamp 0.060, farm 0.091, fishery 0.088 against 0.109), so idle decay beats growth and jobs fall while the people stay; urban states have no plots (tirlunith, valquinvale, dorvale, ethay: 19-38% jobless) and some rural states keep 30-60% jobless beside their plots (iselsund, dorgaror, wenverith, isranith). Same code with answer I undone (mothballed levels out of K, warm-up only, an experiment, not kept): year 25 unemployment 8.1%, mothballed 8.3%, capacity 628 (here 586); still 10 states over 12% at year 27. With J (c) undone instead: no change (14.9%). So I roughly doubles the jobless and the mothballed share, and neither variant passes T4.',
  '',
  'Open (raised in this run; nothing provisional was picked):',
  'K. **A nation borrowing past its credit limit in stage A (Yorsevholm).** Its taxes are about 320 a year on an output of about 15,000; bonds.weekly borrows every week\'s deficit, and the credit limit (owner Q4, bonds.creditLimit) is soft: it only adds 1 point of premium per 0.1 x output of debt above it, with no top, so at debt 18 x output (year 27) the coupon is far above any tax step and interest grows the debt faster each year; the AI Cabinet\'s M09 answers do not stop it. By week 1425 the treasury is -3.8e13 and the owners\' pool +3.8e13, and the money-nation check (tolerance 1e-9 of the nation\'s net money, small because those two cancel) fails on rounding (0.006 on 1e13 moved; every bond payment is the same nation\'s treasury and owners, no money leaves). Options: (a) the reference rule: the credit limit is hard: no deficit bond past it, the unpaid part puts the nation in default (bankruptcy, as in the reference game) and its spending is cut to its revenue, as for the unclaimed lands, in stage A and the game; (b) keep borrowing but cap the premium; (c) stage A only: every nation\'s spending capped at revenue (the unclaimed lands\' rule). Recommendation: (a).',
  ''];

export function reportOf(run, fr, wrote, reload, B, ms) {
  const { tables, sim } = run, world = sim.world, last = run.history.at(-1), Yl = run.lastYear;
  const nS = world.dims.nStates, nG = world.dims.nGoods, hA = run.hA;
  const L = [];
  L.push('# Warm-up report (tools/warmup.js; specs/P10-employment.md s.11, specs/P8-map-start.md s.6)', '');
  L.push(`Generated by \`node tools/warmup.js\`. Seed \`${WARM.SEED}\`, stage A from ${WARM.START_YEAR}, ${run.years} years, ${(ms / 1000).toFixed(0)} s. ${run.converged ? `**Stage A passed** (2 passing years in a row from year ${WARM.FROM}); start tables written: ${wrote ? 'yes' : 'no (--no-write)'}.` : `**Stage A did not pass**${wrote ? ': tables written anyway with --force (startMeta.converged = false; for checking the start path only)' : ': nothing written'}.`}${B ? ` Stage B: **${B.pass ? 'passed' : 'FAILED'}** (startMeta.verified = ${B.pass}).` : ''}`, '');
  if (run.stopped) L.push(`**Stage A stopped by a ledger break in year ${run.stopped.year} (week ${run.stopped.week})**: ${run.stopped.message}. Nothing was frozen. The tables below are the last whole year (year ${run.years}); the nations at the break are under "Budgets per nation".`, '');
  L.push(`Owner decisions of 16 Dec 2026 ("use the reference rule") apply: the pass test is T1 (investment direction) with T3-T7; T2 (returns against the hurdle) is reported, not tested (Q7). Plot workers are at work, not unemployed (Q1).`, '');
  L.push(`Owner answers of 16 Dec 2026 to this report's questions 1-8 apply (specs/P10-employment.md, top owner block): every nation's budget is run by the AI Treasury desk in stage A (Q7); losing buildings are mothballed after the firms rule's loss weeks (Q8); prices are reported, not tested (T3 tests capacity only; Q1); plot shares are reported, not capped (Q2); the population stage's migration runs (Q3); the seed is right-sized to its markets before stage A and T7 counts only the (nation, type)s at or above h_A (Q4); T1 is judged per (nation, type) against the nation's return, and a profitable one held back only because its good does not sell counts as constrained (Q5); the households' unmet need for a missing staple counts as orders for rule 2 (Q6).`, '');
  L.push('Owner answers of 16 Dec 2026 to questions E-H of the previous report and the unclaimed lands apply (specs/P10-employment.md, top owner block): after 26 loss weeks one level is mothballed, not the building, and a mothballed level reopens when the type\'s return in its nation is at or above the hurdle and its good sells (month run ≥ 0.75), its levels in K of ret_nt (I; was out of K); service buildings follow the glut rule (run = sales EMA ÷ full output, KEEP staff floor; F), their sales EMA is frozen into the start tables and the traders ask for all their freight while a step\'s carriers run under 1 (J); a profitable (nation, type) held back by any of rule 1\'s gates counts as constrained in T1 (G); H unchanged (re-run after E and F); the unclaimed lands\' spending is capped at revenue, no borrowing.', '');
  L.push('## Hurdle and staff multiplier', '');
  L.push(`h_A = investment.hurdle(${run.HA.rate.toFixed(4)}) ÷ (${INVEST.CONF_BASE} + ${INVEST.CONF_K} x ${run.HA.conf / 100}) = **${hA.toFixed(4)}** (cheapest start loan rate from banks.js at confidence ${run.HA.conf}).`, '');
  L.push(`STAFF_MULT = Σ 0.96 x L ÷ seed staff units = ${run.staff.L.toFixed(0)} ÷ ${run.staff.units.toFixed(0)} -> **${run.staff.mult}** (written to \`startMeta.staffMult\`).`, '');
  if (run.rightSize) {
    const RS = run.rightSize;
    L.push('## Seed right-sized to its markets (owner Q4; a data step before stage A)', '');
    L.push(`The seed world ran ${WARM.RIGHT_WEEKS} weeks as stage A (thrown away); over the last ${WARM.RIGHT_MEASURE} weeks each market's mean weekly demand D was measured (service: per state, services.demand; good: the continent, Aurelith's own buyers' orders + goods sold to the regions) against the full-run output Q of the buildings whose main output it is. A service market with Q x ${INVEST.SELLS_RUN} > D (its buildings would run under ${INVEST.SELLS_RUN}: "does not sell") had each of its buildings scaled by D ÷ Q (levels and built); a goods market over the same line is listed but not cut (open question C). Railways, public types and family plots are left alone. ${RS.filter((x) => x.cut).length} service markets cut, ${RS.reduce((a, x) => a + x.before - x.after, 0).toFixed(1)} levels off in all.`, '');
    if (RS.length) {
      L.push('| market | good / state:service | demand D a week | full output Q a week | factor D ÷ Q | buildings | levels before | levels after |', '| --- | --- | --- | --- | --- | --- | --- | --- |');
      for (const x of RS) L.push(`| ${x.market} | ${x.item} | ${x.D.toFixed(2)} | ${x.Q.toFixed(2)} | ${x.factor.toFixed(3)} | ${x.buildings} | ${x.before.toFixed(2)} | ${x.after.toFixed(2)} |`);
      L.push('');
    }
  }
  L.push('## Stage A years', '', '| year | PI | injected | capacity | moved | unemployment | wages changed late | mean |ln bw| | |Δwl| | reserve < 0.5 | mothballed | wrong-way types | test |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const h of run.history) {
    const t = h.test;
    L.push(`| ${h.year} | ${h.pi.toFixed(4)} | ${h.injected.toFixed(0)} | ${h.capTotal.toFixed(1)} | ${pct(h.capMove / h.capTotal, 2)} | ${pct(h.unempAll)} | ${pct(h.wageLate)} | ${h.wageLn.toFixed(3)} | ${h.wlMove.toFixed(2)} | ${pct(h.resLow)} | ${pct(h.moth ?? 0)} | ${h.wrong.join(' ') || '-'} | ${t ? `${t.pass ? 'PASS' : 'fail'} (T1 ${t.t1 ? 'ok' : 'x'}, T2 ${t.t2.ok ? 'ok' : 'x'}, T3 ${t.t3 ? 'ok' : 'x'}, T4 ${t.t4 ? 'ok' : `x: ${t.uOk ? '' : 'continent, '}${t.jobsBad} states`}, T5 ${t.t5 ? 'ok' : 'x'}, T6 ${t.t6 ? 'ok' : 'x'}, T7 ${t.t7 ? 'ok' : 'x'})` : '-'} |`);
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
    L.push(`ret_t = Σ 52 x mean weekly profit ÷ Σ open capacity x cost per level (mothballed levels out of K) (investment.projectCost at the year's mean prices and fills); h_A = ${hA.toFixed(4)}. T1 (owner Q5) is judged per (nation, type), against the type's return in that nation: it flags an unconstrained (nation, type) (capacity < 98% of its level limit and ≥ 0.5% of the nation's private capacity) with ret ≥ h_A + 0.02 that shrank > 1% (unless its growth was held back by any of the growth gates: the state's own return under h_A, mothballed levels waiting, labour room or level limit; owner answer G: counts as constrained), or ret ≤ h_A - 0.02 that grew > 0.5%. The type table below is continent-wide (T1 column: the nations flagged).${t2 ? ` T2 (reported): capacity-weighted mean |ret - h_A| = ${t2.mean.toFixed(4)} (target ≤ ${WARM.T2_MEAN}), max (ret - h_A) = ${t2.max.toFixed(4)} (target ≤ ${WARM.T2_MAX}).` : ''}`, '');
    L.push('Δ capacity split (levels over the year): step up / step down (owner rule 1: the type\'s return in its nation, placed in the states whose own return clears h_A, with no mothballed level waiting, and with staff; step down is always 0), new lines (owner rule 2: where the state imports), idle decay (the game\'s production.decay, the rest); growth the step wanted but held back: the state\'s own return, mothballed levels, labour room, level limit. Mothballing (one level after 26 loss weeks) and reopening (owner answer E) move no capacity: they change the open levels only.', '');
    L.push('| type | capacity | share | Δ capacity | ret | ret - h_A | unconstrained | T1 | step up | step down | new lines | idle decay | held: own return | held: mothballed | held: room | held: limit |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    const f3 = (x) => (Math.abs(x) < 5e-4 ? '0' : x.toFixed(3));
    for (const t of Yl.types) L.push(`| ${t.type} | ${t.cap.toFixed(2)} | ${pct(t.share, 2)} | ${pct(t.dcap, 2)} | ${Number.isFinite(t.ret) ? t.ret.toFixed(4) : 'n/a'} | ${Number.isFinite(t.ret) ? (t.ret - hA).toFixed(4) : 'n/a'} | ${t.uncon ? 'yes' : 'no'} | ${t.wrong ? `**${[...t.byN].filter(([, e]) => e.wrong).map(([n]) => tables.nations.rows[n].id).join(' ')}**` : 'ok'} | ${f3(t.dec.up)} | ${f3(t.dec.down)} | ${f3(t.dec.lines)} | ${f3(t.decay)} | ${f3(t.dec.own)} | ${f3(t.dec.moth)} | ${f3(t.dec.room)} | ${f3(t.dec.limit)} |`);
    L.push('');
    if (Yl.resLowBy && Yl.privCap > 0) {
      const rl = [...Yl.resLowBy].sort((a, b) => b[1] - a[1]).filter((x) => x[1] / Yl.privCap >= 0.001);
      L.push(`T7 (owner Q4: over the (nation, type)s at or above h_A, ${pct((Yl.hurdleCap ?? 0) / Yl.privCap, 1)} of private capacity): ${pct(Yl.resLow, 1)} of that capacity ends the year with a reserve under half (limit 10%). All private capacity (reported): ${pct(Yl.resLowAll ?? Yl.resLow, 1)}; by type, share of private capacity: ${rl.map(([t, c]) => `${t} ${pct(c / Yl.privCap, 1)}`).join(', ')}.`, '');
    }
    const wrongNT = [];
    for (const t of Yl.types) for (const [n, e] of t.byN) if (e.wrong) wrongNT.push({ t, n, e });
    if (wrongNT.length) {
      L.push('### Why the flagged (nation, type)s move the wrong way (T1, owner Q5)', '');
      for (const { t, n, e } of wrongNT) {
        const D = e.dec ?? { up: 0, down: 0, lines: 0, own: 0, moth: 0, room: 0, limit: 0 }, decay = (e.cap - e.cap0) - D.up - D.down - D.lines;
        const id = `${tables.nations.rows[n].id}:${t.type}`;
        if (e.ret >= hA) {
          const held = [['the state\'s own return under h_A', D.own], ['mothballed levels reopen first', D.moth], ['no labour room for its staff', D.room], ['level limit', D.limit]].filter((x) => x[1] > 5e-4).map((x) => `${x[1].toFixed(3)} levels (${x[0]})`);
          L.push(`- **${id}** earns ${e.ret.toFixed(4)} (≥ h_A + 0.02) in its nation but shrank ${pct(e.dcap, 2)}: idle decay took ${(-decay).toFixed(3)} levels while the step grew it ${D.up.toFixed(3)}${held.length ? `; growth held back: ${held.join(', ')}` : ''}.`);
        } else {
          L.push(`- **${id}** earns ${e.ret.toFixed(4)} (≤ h_A - 0.02) in its nation but grew ${pct(e.dcap, 2)}: ${[D.lines > 5e-4 ? `new lines added ${D.lines.toFixed(3)} levels (a line opens where the state imports the good and the return promised ≥ h_A + 0.02 that month)` : '', D.up > 5e-4 ? `the step grew it ${D.up.toFixed(3)} levels in months when its 13-week return was over the hurdle` : ''].filter(Boolean).join(' and ') || 'idle decay was smaller than the year\'s other moves'}.`);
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
  if (Yl?.goodPrice) {
    const gp = Yl.goodPrice, gq = Yl.goodPricePrev;
    L.push('Per good (owner Q1: reported, not tested): the value-weighted mean of price ÷ base over the states that trade it (weight: the year\'s local orders + output x price ÷ base x the good\'s table base price), last year' + (gq ? ' (change from the year before)' : '') + ': '
      + tables.goods.rows.map((r, g) => (Number.isFinite(gp[g]) ? `${r.id} ${gp[g].toFixed(3)}${gq && Number.isFinite(gq[g]) ? ` (${gp[g] - gq[g] >= 0 ? '+' : ''}${(gp[g] - gq[g]).toFixed(3)})` : ''}` : null)).filter(Boolean).join(', ') + '.', '');
  }
  // T3 price cells and the within-year swing (weekly high - low of price ÷ base over the last year)
  const tl = Yl?.test;
  if (Yl?.pLo && tl) {
    const sw = ratios.map((x) => Yl.pHi[x.i] - Yl.pLo[x.i]).filter(Number.isFinite).sort((a, b) => a - b);
    const qs = (f) => (sw.length ? sw[Math.min(sw.length - 1, Math.floor(f * sw.length))] : NaN);
    L.push(`Prices per cell (reported, Q1): ${tl.priceBad} of ${tl.nTraded} traded cells moved more than 3% of base between the last two yearly means; ${tl.transitBad} of them are transit cells (${tl.nTransit} cells with no local orders and no local output all year: traders only). Within the last year the weekly price ÷ base swings (high - low) by: median ${qs(0.5).toFixed(3)}, 75% ${qs(0.75).toFixed(3)}, 90% ${qs(0.9).toFixed(3)}; ${sw.filter((x) => x > 0.5).length} cells swing by more than half the base.`, '');
  }
  // unemployment and plot shares per state
  L.push('## Unemployment and family plots per state (stage A, last year means; plot shares reported, not capped: owner Q2)', '', '| state | nation | rural | labour (su) | unemployment | on plots | plot land P0 |', '| --- | --- | --- | --- | --- | --- | --- |');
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
  // money by nation and year (owner request of 16 Dec 2026, after N1 / N2; reported)
  const hm = run.history.filter((h) => h.money);
  if (hm.length) {
    L.push('## Money by nation and year (stage A, reported)', '');
    L.push('Own currency, except the trade balance (gold). Owners\' pool, tariff law and negative building cash (the sum of the buildings\' cash below 0) at the year end; trade balance (gold received minus paid across borders, nations.goldNet; + = more in) and revenue by tax over the year (levies: stamp duties and licence fees).', '');
    L.push(`| year | nation | owners' pool | trade balance | tariff | ${REV_IDS.join(' | ')} | levies | negative building cash |`, `| --- | --- | --- | --- | --- | ${REV_IDS.map(() => '---').join(' | ')} | --- | --- |`);
    for (const h of hm) h.money.nations.forEach((x, n) => L.push(`| ${h.year} | ${tables.nations.rows[n].id} | ${x.owners.toFixed(0)} | ${x.trade.toFixed(0)} | ${TARIFF_LAW_IDS[x.tariff] ?? x.tariff} | ${x.tax.map((v) => v.toFixed(0)).join(' | ')} | ${x.levy.toFixed(0)} | ${x.negCash.toFixed(0)} |`));
    L.push('');
    // owner answer to Q-C (16 Dec 2026): the treasury per year and what it spent, by line, to find where a hole was dug
    if (hm[0].money.nations[0]?.spend?.length) {
      L.push('Treasury at the year end and the year\'s spending by budget line (what the treasury paid; building covers are on their lines):', '');
      L.push(`| year | nation | treasury | ${LINE_IDS.join(' | ')} | total |`, `| --- | --- | --- | ${LINE_IDS.map(() => '---').join(' | ')} | --- |`);
      for (const h of hm) h.money.nations.forEach((x, n) => L.push(`| ${h.year} | ${tables.nations.rows[n].id} | ${x.treasury.toFixed(0)} | ${x.spend.map((v) => v.toFixed(0)).join(' | ')} | ${x.spend.reduce((a, v) => a + v, 0).toFixed(0)} |`));
      L.push('');
    }
    const regions = hm[0].money.purses.map((_, r) => tables.overseas_regions?.rows?.[r]?.id ?? String(r));
    if (regions.length) {
      L.push('Overseas purses at the year end (gold; start size in the header):', '', `| year | ${regions.map((id, r) => `${id} (${hm[0].money.normal[r].toFixed(0)})`).join(' | ')} |`, `| --- | ${regions.map(() => '---').join(' | ')} |`);
      for (const h of hm) L.push(`| ${h.year} | ${h.money.purses.map((p) => p.toFixed(0)).join(' | ')} |`);
      L.push('');
    }
  }
  if (run.lines.length) L.push(`New lines opened in stage A: ${run.lines.length} (last: ${run.lines.slice(-8).map((x) => `${x.state}:${x.type} y${Math.floor(x.week / 52) + 1}`).join(', ')}).`, '');
  if (fr) {
    L.push('## Freeze', '', `Pipeline kept (startFlows waiting, startLots): ${fr.landed.toFixed(1)} units in lots bound for a state; ${fr.abroad.toFixed(1)} units in lots bound overseas.`, '');
    const hl = Object.entries(fr.holes ?? {});
    L.push(`Negative treasuries written as start bond debt (owner answer Q-C; treasury 0, a 10-year owners-held bond at the nation's rate; the start holds this much more money than stage A's end): ${hl.length ? hl.map(([id, x]) => `${id} ${x.amount.toFixed(0)} at ${(100 * x.rate).toFixed(2)}%`).join(', ') : 'none'}.`, '');
    if (fr.poolTopUp) {
      const pt = fr.poolTopUp;
      L.push(`Owners' pools topped up to the fair pool T = output x ${pt.k.toFixed(4)} (owner answer NQ7 (d); money moved from the pools above T in proportion, gold): ${pt.transfers.length ? pt.transfers.map((x) => `${x.from}>${x.to} ${x.gold.toFixed(0)}`).join(', ') : 'none'}.`, '',
        '| nation | T | pool before | pool after |', '| --- | --- | --- | --- |');
      for (const x of pt.nations) L.push(`| ${x.id} | ${x.T.toFixed(0)} | ${x.before.toFixed(0)} | ${x.after.toFixed(0)} |`);
      L.push('');
    }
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
  L.push(...OPEN_QUESTIONS);
  return L.join('\n');
}

export async function writeTables(out, frTables) {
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
    else if (a === '--converge') opt.converge = true;          // the old stage A: grow capacity, move people, pass the tests
    else throw new Error(`warmup: unknown option ${a}`);
  }
  const t0 = Date.now();
  const settle = !opt.converge;                                 // DEPEASANTING: the seeded start is not converged
  if (settle && !argv.includes('--years')) opt.years = WARM.SETTLE_YEARS;
  const run = await runWarmup({ years: opt.years, from: opt.from, staffMult: opt.staffMult ?? null, log: (s) => console.log(s), settle });
  let fr = null, reload = null, wrote = false, B = null, week0 = null;
  if (run.converged || ((opt.force || settle) && !run.stopped)) {
    fr = freeze(run);
    fr.tables.startHouseholds = fr.tables.startHouseholds.map((r) => ({ ...r }));   // addConstruction moves heads in these rows
    fr.tables.startStates = fr.tables.startStates.map((r) => ({ ...r }));
    fr.construction = addConstruction(run, fr, run.hash, (s) => console.log(s));
    // COLLAPSE-STAGE2 targets 1 and 4: a start with a construction good at the price ceiling in week 0 is not written
    const t0s = { ...run.loaded };
    for (const [name, rows] of Object.entries(fr.tables)) t0s[name] = mk(name, rows);
    week0 = week0Check(t0s);
    if (week0.length) {
      const by = new Map();
      for (const x of week0) { if (!by.has(x.good)) by.set(x.good, []); by.get(x.good).push(x.state); }
      console.log(`week-0 check FAILED: ${week0.length} (construction good, state) markets open at the price ceiling${opt.force ? " (--force: written anyway)" : "; the start is NOT written"}`);
      for (const [g, ss] of by) console.log(`  ${g}: ${ss.length} states: ${ss.join(", ")}`);
    } else console.log("week-0 check passed: no construction good at the price ceiling in any state");
    if (opt.write && (week0.length === 0 || opt.force)) {
      await writeTables(opt.out, fr.tables);
      const mf = JSON.parse(await readFile(path.join(opt.out, 'manifest.json'), 'utf8'));
      mf.tables = [...mf.tables.filter((n) => !START_TABLES.includes(n)), ...START_TABLES];
      await writeFile(path.join(opt.out, 'manifest.json'), JSON.stringify(mf, null, 2) + '\n');
      wrote = true;
      // the start wages sit at or above the floor the game computes for them at week 0 (no first-week jump to the floor)
      {
        const { tables: T0 } = await loadTables([pathToFileURL(path.join(GAME, 'data/tables/')), pathToFileURL(opt.out + path.sep)]);
        const w0 = createWorld(T0, { startYear: 1836 }), LP0 = labourParams(T0), up = new Map();
        for (const bd of w0.buildings) {
          if (bd.plot || isPublicType(T0, bd.type) || !(bd.wage > 0)) continue;
          const fl = floorOf(w0, LP0, bd, linesOf(T0, LP0, bd));
          if (bd.wage < fl) up.set(bd.id, sig(fl));
        }
        if (up.size) {
          fr.tables.startBuildings = fr.tables.startBuildings.map((r) => (up.has(r.id) ? { ...r, wage: up.get(r.id) } : r));
          await writeTables(opt.out, { startBuildings: fr.tables.startBuildings });
          console.log(`start wages raised to the week-0 floor: ${up.size} buildings`);
        }
      }
      // the start's first months as the game runs them: the banks' profit history and a balanced start budget (seeds)
      {
        const M = await measureStart(opt.out);
        fr.tables.startNations = fr.tables.startNations.map((r) => {
          const m = M.find((x) => x.id === r.id);
          if (!m) return r;
          const b = r.taxOn && m.spend > 0 ? balanceBudget(r, m) : r;
          return { ...b, profitMonth: sig(m.profitMonth) };
        });
        await writeTables(opt.out, { startNations: fr.tables.startNations });
        console.log('start measured: ' + M.map((m) => `${m.id} profit/month ${m.profitMonth.toFixed(0)} spend ${(m.spend ?? NaN).toFixed(0)} taxes ${(m.taxes ?? []).reduce((a, x) => a + x, 0).toFixed(0)}`).join('; '));
        if (M.some((m) => m.spend === undefined)) console.log(`start measure STOPPED before week ${WARM.MEASURE_END} (the scenario run broke a ledger check): the start budgets are not balanced to a measured year`);
      }
      const { tables } = await loadTables([pathToFileURL(path.join(GAME, 'data/tables/')), pathToFileURL(opt.out + path.sep)]);
      reload = reloadCheck(tables, fr.tables);
      // the construction sector's start levels (tools/start-construction.mjs; it reads and rewrites data/aurelith/startBuildings.json)
      if (path.resolve(opt.out) === path.join(GAME, 'data/aurelith')) {
        const { execFileSync } = await import('node:child_process');
        console.log(execFileSync(process.execPath, [path.join(GAME, 'tools/start-construction.mjs')], { encoding: 'utf8' }).trim());
      }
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
  process.exitCode = run.converged && !(reload?.length) && (!B || B.pass) && !(week0?.length) ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e.stack || String(e)); process.exitCode = 2; });
}
