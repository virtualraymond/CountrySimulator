// The 1836 start: warm-up tool (specs/P8-map-start.md s.6; R4 rule 11). P8-start, wave 2.
//
//   node tools/warmup.js [--years 60] [--from 10] [--out data/aurelith] [--report WARMUP-REPORT.md] [--no-write]
//                        [--staff-mult X] [--force]
// --force: freeze and write even when not converged (startMeta.converged = false, the report says so; exit code
// stays 1). For checking the createWorld path end to end only; the spec's tool fails instead.
//
// Stage A: the seed tables (seedBuildings, seedMoney, states people) on the full map run credit-free from 1776 with the
// real STAGES, finance / investment / population / politics / ai as no-ops, harvest quality 1 and overseas prices at
// reference (cycleOn 0). Between weeks the tool (never the game) moves building capacity monthly (s.6.2) and rescales
// money yearly (s.6.3). From year `--from` it tests convergence each year end (s.6.4); two passing years in a row
// freeze: lots in transit land, old loans are rebased (s.6.5) and the start tables are written (ids, 6 significant
// figures) with the run report. Not converged by --years: exit 1, nothing written, the 20 worst cells reported.
//
// Ledger: the Phase 2 checks every week (a break stops the tool). Capacity moves are not money or goods; the yearly
// money rescale is booked as `injected` (start + injected = end).
//
// The staff multiplier (s.6.6, issue D4): data/tables/buildings has none, so the tool computes STAFF_MULT =
// Σ_s Σ_p 0.96 x L_sp ÷ Σ seed staff units (Farmhands, Hands, Operatives, Mechanics, Bookkeepers; 0.1 steps), runs
// stage A with it (table startMeta row staffMult, read by production.compileRecipes) and writes it into startMeta, so
// the game runs the frozen start with the same jobs per level. It is reported as a proposal for buildings.md.

import { writeFile, readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { loadTables } from '../data/load.js';
import { createSim, runWeek, STAGES } from '../core/tick.js';
import { createWorld, dateOf, makeBuilding, listServices } from '../core/state.js';
import { createLedger } from '../core/ledger.js';
import { PHASE2_CHECKS } from '../core/trade/checks.js';
import { recipeOf } from '../core/production.js';
import { labourParams } from '../core/labour/params.js';
import { profOf } from '../core/labour/market.js';
import { isRegionEnd, regionOf } from '../core/trade/traders.js';
import { parseVolume } from '../core/trade/overseas.js';
import { START_TABLES } from '../tables/schemas/index.js';

const GAME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Tool constants (s.6.2-6.6). PROV where the spec says so. */
export const WARM = Object.freeze({
  SEED: 'warmup-1836', START_YEAR: 1776, YEARS: 60, FROM: 10, PASS_YEARS: 2,
  ROOM_FULL: 0.96, ROOM_CAP: 0.02, PROFIT_STEP: 0.03, PROFIT_WEEKS: 13, LOAN_WEEKS: 52,
  PI_BAND: 0.03, PRICE_MOVE: 0.02, CAP_MOVE: 0.01, UNEMP_LO: 0.02, UNEMP_HI: 0.08,
  LOAN_SHARE: 0.5, SERVICE_SHARE: 0.5, SIG: 6, WORST: 20,
  // new lines of business (PROVISIONAL, see newLines): a start-method type absent from a state opens NEW_LEVEL levels
  // when its main output has sold at >= NEW_PRICE x local base for a month and a level would earn >= NEW_PROFIT x
  // its wages at this month's prices; at most one new line per state a month
  NEW_LEVEL: 0.25, NEW_PRICE: 1.2, NEW_PROFIT: 0.25, NEW_DEAD: 0.01,
  // people moves between wage professions (PROVISIONAL, see movePeople): a month moves MOVE_RATE of each gap, only
  // from professions with more than MOVE_JOBLESS of their workers jobless
  MOVE_RATE: 0.1, MOVE_JOBLESS: 0.04,
  // a building running under GROW_RUN of its capacity (month mean) does not grow (PROVISIONAL: an idle line is not
  // extended; profit at low run only pays its upkeep)
  GROW_RUN: 0.75,
  // priming (see runWarmup): in years 1..PRIME_YEARS minor inputs (production.markMinor) do not limit output; over
  // the next PRIME_RAMP years their floor fill falls linearly from 1 to 0 (real rules from then on)
  PRIME_YEARS: 6, PRIME_RAMP: 2,
  // stage A's stand-in for the banks (households.setBudgets, world.warm.dissave): a non-owner group spends down
  // cash above HOARD_WEEKS of its weekly income at DISSAVE a week; the yearly rescale factor is damped to
  // 1 ± RESCALE_MAX (see rescale)
  HOARD_WEEKS: 8, DISSAVE: 0.05, RESCALE_MAX: 0.1,
  // wage levels join the rescale only from year (from - WAGE_RESCALE_LEAD): before that a PI under 1 is mostly the
  // seed's food glut, which higher wages cannot clear (they only thin every margin and stall growth)
  WAGE_RESCALE_LEAD: 2,
  MOVE_COTTAGERS: true, TO_PLOT: 0.05,
  MOVE_PROFS: ['farmhands', 'hands', 'operatives', 'mechanics', 'bookkeepers', 'merchants', 'professionals'],
  STAFF_PROFS: ['farmhands', 'hands', 'operatives', 'mechanics', 'bookkeepers'],
  NO_STAGES: ['finance', 'investment', 'population', 'politics', 'ai'],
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
 * frozen start tables.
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
 * rescale(world, k) -> injected money per nation: every Aurelith holder's cash and the P4 wage levels x k (s.6.3).
 * The caller damps k to 1 ± RESCALE_MAX (PROVISIONAL, economy closure): a year's PI below 1 mixes a money gap with
 * structural gluts (the 1776 seed grows 35% more grain than people eat), and an undamped x 1/PI on wages in the
 * glut years put every building at a loss (capacity 399 -> 107 in 5 years). With the savings recycled (recycle) the
 * wage level is what sets prices, so the spec's rule (cash and wages together) closes the price level.
 */
function rescale(world, k, wages = true) {
  const before = cashTotals(world), H = world.households, L = world.labour;
  for (let g = 0; g < H.cash.length; g++) H.cash[g] *= k;
  for (const a of [world.nations.ownersCash, world.nations.treasury, world.trade.cash, world.trade.startCash]) for (let i = 0; i < a.length; i++) a[i] *= k;
  for (const bd of world.buildings) bd.cash *= k;
  if (wages) for (const a of [L.wage, L.wageMonth, L.noted, H.spendRef, H.incomeLast, H.incomeAcc]) if (a) for (let i = 0; i < a.length; i++) a[i] *= k;
  const after = cashTotals(world);
  return after.map((x, n) => x - before[n]);
}

/** One building-profession unemployment per state: Σ_p (L - J) ÷ Σ_p L over WARM.STAFF_PROFS (NaN with no labour). */
function stateUnemp(world, LP, ps) {
  const nS = world.dims.nStates, nP = LP.nP, out = new Float64Array(nS);
  for (let s = 0; s < nS; s++) {
    let l = 0, j = 0;
    for (const p of ps) { l += world.labour.supply[s * nP + p]; j += Math.min(world.labour.supply[s * nP + p], world.households.employed[s * nP + p]); }
    out[s] = l > 0 ? (l - j) / l : NaN;
  }
  return out;
}

/** The yearly convergence tests (s.6.4). Returns { pass, tests: {...}, worst: [cells] }. */
function testYear(Y, prev, tables) {
  const worst = [], nG = tables.goods.rows.length;
  const piOk = Math.abs(Y.pi - 1) <= WARM.PI_BAND;
  if (!piOk) worst.push({ what: 'price level', value: Y.pi - 1, limit: WARM.PI_BAND });
  let priceBad = 0;
  for (let i = 0; i < Y.meanPrice.length; i++) {
    if (!Y.traded[i] || !prev) continue;
    const d = Math.abs(Y.meanPrice[i] - prev.meanPrice[i]), lim = WARM.PRICE_MOVE * Y.base[i];
    if (d > lim) { priceBad++; worst.push({ what: `price ${tables.states.rows[Math.floor(i / nG)].id}:${tables.goods.rows[i % nG].id}`, value: d / Y.base[i], limit: WARM.PRICE_MOVE }); }
  }
  const capOk = Y.capMove <= WARM.CAP_MOVE * Y.capTotal;
  if (!capOk) worst.push({ what: 'capacity moved', value: Y.capMove / Y.capTotal, limit: WARM.CAP_MOVE });
  let jobsBad = 0;
  Y.unemp.forEach((u, s) => {
    if (!Number.isFinite(u)) return;
    if (u < WARM.UNEMP_LO || u > WARM.UNEMP_HI) { jobsBad++; worst.push({ what: `jobs ${tables.states.rows[s].id}`, value: u, limit: u < WARM.UNEMP_LO ? WARM.UNEMP_LO : WARM.UNEMP_HI }); }
  });
  worst.sort((a, b) => Math.abs(b.value - b.limit) - Math.abs(a.value - a.limit));
  return { pass: !!prev && piOk && priceBad === 0 && capOk && jobsBad === 0, piOk, priceBad, capOk, jobsBad, worst: worst.slice(0, WARM.WORST) };
}

/**
 * roomOf(world, LP) -> F64 G: labour room per (state, profession) for the capacity step (s.6.2):
 * clamp((0.96 x L - J) / L, -0.02, +0.02). PROVISIONAL: the jobless of the profession's substitutes (P4-labour s.4.2
 * donor table) count as room too (a mill whose Operatives are all employed can still hire jobless Farmhands and
 * Hands as Operatives; with the spec's own-profession room a state of jobless Farmhands and no land never grew any
 * works). Every donor's jobless are counted once per opening profession (an upper bound, like the hiring order).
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
 * newLines(world, tables, LP, room, Mo, lines): new lines of business, after the monthly capacity step. PROVISIONAL
 * (economy closure, 16 Dec 2026): the spec's stage A only moves the levels of the seed buildings (s.6.2), but the
 * seed (map.md s.9, "today's levels") has no shops, tenements, sugar, tobacco or glass and one tool works for the
 * continent, so households' orders for those goods went unfilled for ever and the run could not close. Model4's
 * warm-up had investment on (new lines at today's prices); this is its light form. For each state, every type with a
 * start method (else the method its seed buildings use) whose level limit leaves room, not yet in the state (or
 * below NEW_LEVEL there): main output's mean price this month >= NEW_PRICE x local base, a level's weekly profit at
 * this month's prices >= NEW_PROFIT x its wages, and labour room for its main staff profession > 0. The best
 * (profit ÷ wages) opens NEW_LEVEL levels (makeBuilding; no money moves; capacity is not money or goods).
 */
function newLines(world, tables, LP, room, Mo, lines) {
  if (!(Mo.weeks > 0)) return;
  const nS = world.dims.nStates, nG = world.dims.nGoods, nK = listServices(tables).length, nP = LP.nP;
  const types = lineTypes(tables);
  const capOf = new Map();
  for (const bd of world.buildings) if (!bd.plot) { const k = `${bd.state}|${bd.type}`; capOf.set(k, (capOf.get(k) ?? 0) + bd.capacity); }
  for (let s = 0; s < nS; s++) {
    const price = (it) => (it.kind === 'good' ? Mo.p[s * nG + it.idx] : Mo.k[s * nK + it.idx]) / Mo.weeks;
    const base = (it) => (it.kind === 'good' ? world.markets.base[s * nG + it.idx] : world.services.base[s * nK + it.idx]);
    let best = null;
    for (const t of types) {
      const have = capOf.get(`${s}|${t.type}`) ?? 0;
      if (have >= WARM.NEW_LEVEL) continue;
      const lim = limitOf(tables, { type: t.type, state: s, plot: false }, world.buildings);
      if (!(lim > 1e-6)) continue;
      const r = t.recipe, o = r.outputs[0].item;
      if (!(base(o) > 0) || price(o) < WARM.NEW_PRICE * base(o)) continue;
      let rev = 0, cost = 0, wages = 0;
      for (const x of r.outputs) rev += x.perCap * price(x.item);
      // inputs at local price ÷ fill (markets.md decided rule 8: investors see shortages)
      for (const x of r.inputs) cost += x.perCap * price(x.item) / (x.item.kind === 'good' ? Math.max(0.2, world.markets.fill[s * nG + x.item.idx] ?? 1) : 1);
      for (const x of r.upkeepGoods) cost += x.perCap * price(x.item);
      for (const x of [...r.staff, ...r.upkeepStaff]) wages += x.perCap * world.labour.wage[s * nP + profOf(LP, x.prof)];
      const profit = rev - cost - wages;
      if (!(wages > 0) || profit < WARM.NEW_PROFIT * wages) continue;
      let main = r.staff[0], mx = -1;
      for (const x of r.staff) if (x.perCap > mx) { mx = x.perCap; main = x; }
      if (!main || !(room[s * nP + profOf(LP, main.prof)] > 0)) continue;
      const score = profit / wages;
      if (!best || score > best.score) best = { t, score, size: Math.min(WARM.NEW_LEVEL - have, lim) };
    }
    if (!best || !(best.size > 1e-6)) continue;
    const id = `${tables.states.rows[s].id}:${best.t.type}`;
    const old = world.buildings.find((bd) => bd.state === s && bd.type === best.t.type && !bd.plot);
    if (old) { old.capacity += best.size; old.built = Math.max(old.built, old.capacity); }
    else {
      const bd = makeBuilding(tables, { id: world.buildings.some((x) => x.id === id) ? `${id}:w${world.week}` : id, type: best.t.type, state: s, capacity: best.size, method: best.t.method });
      bd.ownerGroup = -1; bd.staffFill = 1; bd.upkeepFill = 1; bd.acct.upkeepWages = 0; bd.acct.eaten = 0;
      world.buildings.push(bd);
    }
    lines.push({ week: world.week, state: tables.states.rows[s].id, type: best.t.type, size: best.size, score: best.score });
  }
}

/**
 * movePeople(world, LP, moved): monthly, after the capacity step. PROVISIONAL (economy closure, 16 Dec 2026): map.md
 * says the people of s.8 are the warm-up's seed like the buildings ("not hand-placed final values"), and part A has
 * no moves between professions (labour.md s.7). Without them a state keeps a quarter of its Farmhands jobless (food
 * is glutted, they may not take Hands' jobs) while the Hands are all employed and every Hands trade (mines,
 * fisheries, carting, upkeep crews) is held back by the room term; the jobs test cannot pass. Per state, over the
 * wage professions of MOVE_PROFS: surplus_q = jobless above (1 - ROOM_FULL) of q's workers; need_p = openings
 * nobody filled + the jobless p lacks to reach (1 - ROOM_FULL) of its workers. MOVE_RATE x min(need, surplus) su a
 * month move from the largest surplus first; heads = su ÷ PART. Cottagers move only with MOVE_COTTAGERS, and then
 * only to jobs paying more than their plot. Households' cash stays with its group; heads move.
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
        H.heads[o + q] -= hq; H.heads[o + p] += hp;
        sur[q] -= su; U -= su; moved.heads += hq;
      }
    }
    // back to the land (PROVISIONAL, Phase 10 economy closure): jobless above TO_PLOT of a wage profession's
    // workers that no opening in the state wanted go to the Cottagers' plots (subsistence on the state's own plots;
    // map.md s.8: the seed's people are the warm-up's to settle, like its buildings). MOVE_RATE of the excess a month.
    if (co >= 0 && LP.PART[co] > 0 && H.heads[o + co] > 0) {
      for (const q of ps) {
        const ex = L.supply[o + q] - H.employed[o + q] - WARM.TO_PLOT * L.supply[o + q];
        if (!(ex > 1e-9)) continue;
        const su = WARM.MOVE_RATE * ex, hq = su / LP.PART[q];
        if (!(hq > 0) || hq > H.heads[o + q]) continue;
        H.heads[o + q] -= hq; H.heads[o + co] += su / LP.PART[co]; moved.heads += hq; moved.toPlot = (moved.toPlot ?? 0) + hq;
      }
    }
  }
}

/**
 * overseasUse(world, tables, yearlyUse): the regions' SELLING side sized on Aurelith's use (PROVISIONAL, Phase 10
 * economy closure). overseas.md gives a selling region's volume as a share of Aurelith's USE ("silk 90%", "machinery
 * 20% of Aurelith's 1836 use", goods.md: silk "Jade Coast import", machinery "Old Realms import early"), but
 * initOverseas sizes every cell on week 0's output, so a good Aurelith did not make (silk, machinery, tea, spices)
 * had normal 0 and no import at all: its orders went unfilled for ever (forced saving). Stage A re-sizes side -1
 * cells to share x yearly use (Σ states' demand) after week 0 and at each year end; the freeze writes them into
 * startOverseas, so the game starts with them. The buying side (side +1) keeps the output rule.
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
 * runWarmup({ years, from, log }) ->{ converged, sim, tables (stage A), years, history, staff, injected, profit52 }.
 * Deterministic: same tables -> same run.
 */
export async function runWarmup({ years = WARM.YEARS, from = WARM.FROM, log = () => {}, sources, staffMult = null } = {}) {
  const { tables: loaded, hash } = await loadTables(sources ?? [pathToFileURL(path.join(GAME, 'data/tables/')), pathToFileURL(path.join(GAME, 'data/aurelith/'))]);
  const staff = staffMultOf(loaded);
  if (staffMult != null) staff.mult = staffMult;          // --staff-mult (diagnostic override)
  const tables = stageTables(loaded, staff.mult);
  const sim = createSim({ tables, tablesHash: hash, seed: WARM.SEED, startYear: WARM.START_YEAR, finance: false, pop: false });
  const world = sim.world;
  if (world.harvest) world.harvest.on = 0;                     // harvest quality 1
  const stages = STAGES.map((s) => (WARM.NO_STAGES.includes(s.id) ? { ...s, run() {} } : s));
  const ledger = createLedger(PHASE2_CHECKS);
  const LP = labourParams(tables), nP = LP.nP, nG = world.dims.nGoods;
  const ps = WARM.STAFF_PROFS.map((id) => LP.ids.indexOf(id)).filter((p) => p >= 0);
  const nB = () => world.buildings.length;
  const ringP = [], ringW = [], ringY = [];                    // per building: 13-week profit, wages; 52-week profit
  const ensure = () => { while (ringP.length < nB()) { ringP.push(new Float64Array(WARM.PROFIT_WEEKS)); ringW.push(new Float64Array(WARM.PROFIT_WEEKS)); ringY.push(new Float64Array(WARM.LOAN_WEEKS)); } };
  const isPublic = (bd) => tables.buildings.rows[tables.buildings.index.get(bd.type)]?.public === true;
  const moves = (bd) => !bd.plot && !isPublic(bd) && bd.type !== 'railway';
  const injected = new Float64Array(world.dims.nNations);
  const history = [];
  let Y = null, prev = null, passRun = 0, converged = false;
  const newYear = () => ({
    pv: 0, bv: 0, sumPrice: new Float64Array(world.markets.price.length), traded: new Uint8Array(world.markets.price.length),
    capStart: world.buildings.map((b) => b.capacity), unempSum: new Float64Array(world.dims.nStates), weeks: 0, rev: 0, wag: 0,
    lines: lines?.length ?? 0, use: new Float64Array(world.dims.nGoods),
  });
  const lines = [];                                            // new lines opened (report)
  const moved = { heads: 0 };
  let runM = new Float64Array(0);                              // Σ weekly run this month per building (GROW_RUN)                                  // heads moved between professions (report)
  Y = newYear();
  const newMonth = () => ({ p: new Float64Array(world.markets.price.length), k: new Float64Array(world.services.price.length), weeks: 0 });
  let Mo = newMonth();
  const totalWeeks = years * 52;
  for (let w = 0; w < totalWeeks; w++) {
    // PROVISIONAL priming (economy closure): the seed's supply chains are circular (timber <- tools <- steel <- iron
    // <- tools) and start nearly empty (1 tool works for the continent, every building's upkeep and the mines and
    // timber camps want tools), so under the cost-share input rule each link made almost nothing and lost money, and
    // no chain could start. In the first PRIME_YEARS a minor input (production.markMinor: <= 15% of the output value)
    // does not limit output (it is still ordered and paid for when sold; world.warm.minorFloor 1); the capacity step sizes the chains on
    // their real prices meanwhile; the floor then falls to 0 over PRIME_RAMP years, before the tests start.
    const floor = Math.min(1, Math.max(0, 1 - (w / 52 - WARM.PRIME_YEARS) / WARM.PRIME_RAMP));
    world.warm = { minorFloor: floor, dissave: { weeks: WARM.HOARD_WEEKS, rate: WARM.DISSAVE } };
    const r = runWeek(sim, { stages, ledger });
    if (world.week === 1 && world.continent.overseas) {
      world.continent.overseas.cycleOn = 0;   // prices at reference
      const use = new Float64Array(nG);
      for (let i = 0; i < world.markets.demand.length; i++) use[i % nG] += 52 * world.markets.demand[i];
      overseasUse(world, tables, use);
    }
    ensure();
    const slot13 = w % WARM.PROFIT_WEEKS, slot52 = w % WARM.LOAN_WEEKS;
    for (const bd of world.buildings) if (!bd.plot) { Y.rev += bd.acct.revenue; Y.wag += bd.acct.wages + (bd.acct.upkeepWages ?? 0); }
    if (runM.length < world.buildings.length) runM = new Float64Array(world.buildings.length);
    world.buildings.forEach((bd, b) => { runM[b] += bd.run; });
    world.buildings.forEach((bd, b) => {
      ringP[b][slot13] = bd.acct.profit; ringW[b][slot13] = bd.acct.wages; ringY[b][slot52] = bd.acct.profit;
    });
    // yearly sums
    const m = world.markets, made = world.flows.made;
    for (let i = 0; i < made.length; i++) {
      Y.pv += m.price[i] * made[i]; Y.bv += m.base[i] * made[i];
      Y.sumPrice[i] += m.price[i];
      Y.use[i % nG] += m.demand[i];
      if (made[i] > 0 || m.demand[i] > 0) Y.traded[i] = 1;
    }
    for (let i = 0; i < m.price.length; i++) Mo.p[i] += m.price[i];
    for (let i = 0; i < world.services.price.length; i++) Mo.k[i] += world.services.price[i];
    Mo.weeks++;
    const u = stateUnemp(world, LP, ps);
    for (let s = 0; s < u.length; s++) Y.unempSum[s] += Number.isFinite(u[s]) ? u[s] : NaN;
    Y.weeks++;
    // monthly capacity step (s.6.2)
    if (r.date.monthEnd) {
      const room = roomOf(world, LP);
      world.buildings.forEach((bd, b) => {
        if (!moves(bd) || !(bd.capacity > 0)) return;
        let sp = 0, sw = 0;
        for (let k = 0; k < WARM.PROFIT_WEEKS; k++) { sp += ringP[b][k]; sw += ringW[b][k]; }
        const prof = sp / Math.max(1e-9, sw);
        const staffList = recipeOf(tables, bd).staff;
        let st = 0, rm = 0;
        for (const x of staffList) { const p = profOf(LP, x.prof); st += x.perCap; rm += x.perCap * room[bd.state * nP + p]; }
        const roomB = st > 0 ? rm / st : 0;
        let g = WARM.PROFIT_STEP * Math.min(1, Math.max(-1, prof)) + (prof > 0 ? roomB : Math.min(roomB, 0));
        if (g > 0 && runM[b] / Math.max(1, Mo.weeks) < WARM.GROW_RUN) g = 0;
        bd.capacity = Math.min(limitOf(tables, bd, world.buildings), bd.capacity * (1 + g));
        bd.built = bd.capacity;
      });
      newLines(world, tables, LP, room, Mo, lines);
      movePeople(world, LP, moved);
      runM = new Float64Array(world.buildings.length);
      Mo = newMonth();
    }
    // year end (week % 52 = 51): money rescale, tests
    if (r.date.weekOfYear === 51) {
      const year = Math.floor(w / 52) + 1;
      const pi = Y.bv > 0 ? Y.pv / Y.bv : 1;
      const yr = {
        year, pi, meanPrice: Y.sumPrice.map((x) => x / Y.weeks), traded: Y.traded, base: world.markets.base,
        capMove: world.buildings.reduce((a, b, i) => a + (moves(b) ? Math.abs(b.capacity - (Y.capStart[i] ?? 0)) : 0), 0),
        capTotal: world.buildings.reduce((a, b) => a + (moves(b) ? b.capacity : 0), 0),
        unemp: Array.from(Y.unempSum, (x) => x / Y.weeks),
      };
      let res = null;
      if (year >= from) {
        res = testYear(yr, prev, tables);
        passRun = res.pass ? passRun + 1 : 0;
      }
      overseasUse(world, tables, Y.use.map((x) => 52 * x / Math.max(1, Y.weeks)));
      let inj = 0;
      if (Math.abs(pi - 1) > WARM.PI_BAND) {
        const d = rescale(world, Math.min(1 + WARM.RESCALE_MAX, Math.max(1 / (1 + WARM.RESCALE_MAX), 1 / pi)), year >= from - WARM.WAGE_RESCALE_LEAD);
        d.forEach((x, n) => { injected[n] += x; inj += x; });
      }
      const uAll = yr.unemp.filter(Number.isFinite);
      history.push({ year, pi, injected: inj, test: res, unempMean: uAll.reduce((a, b) => a + b, 0) / Math.max(1, uAll.length), capTotal: yr.capTotal, capMove: yr.capMove });
      log(`year ${year} (${dateOf(world.week - 1, WARM.START_YEAR).year}): PI ${pi.toFixed(4)}${inj ? ` rescaled (injected ${inj.toFixed(0)})` : ''}, capacity ${yr.capTotal.toFixed(0)} moved ${(100 * yr.capMove / yr.capTotal).toFixed(2)}%, jobs unemployment mean ${(100 * history.at(-1).unempMean).toFixed(1)}%, revenue ÷ wages ${(Y.rev / Math.max(1e-9, Y.wag)).toFixed(3)}, new lines ${lines.length - Y.lines}, heads moved ${moved.heads.toFixed(0)} (to plots ${(moved.toPlot ?? 0).toFixed(0)}), unemp range ${(100 * Math.min(...yr.unemp.filter(Number.isFinite))).toFixed(1)}-${(100 * Math.max(...yr.unemp.filter(Number.isFinite))).toFixed(1)}%, owners ${world.nations.ownersCash.reduce((a, x) => a + x, 0).toFixed(0)}`
        + (res ? ` | tests: PI ${res.piOk ? 'ok' : 'x'}, prices ${res.priceBad ? `${res.priceBad} x` : 'ok'}, capacity ${res.capOk ? 'ok' : 'x'}, jobs ${res.jobsBad ? `${res.jobsBad} states x` : 'ok'}${res.pass ? ' PASS' : ''}` : ''));
      prev = yr;
      Y = newYear();
      if (passRun >= WARM.PASS_YEARS) { converged = true; break; }
    }
  }
  const profit52 = world.buildings.map((bd, b) => (ringY[b] ? ringY[b].reduce((a, x) => a + x, 0) : 0));
  return { converged, sim, tables, loaded, years: history.length, history, staff, injected, profit52, ps, LP, lines, moved };
}

/** freeze(run) -> { tables: { name: rows }, loans: { nation: { bankLoans, service, profit } } } (s.6.4 steps 1-3). */
export function freeze(run) {
  const { sim, tables, profit52 } = run, world = sim.world;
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
  // (2) loan rebase (s.6.5)
  const D = cashTotals(world), isPublic = (bd) => tables.buildings.rows[tables.buildings.index.get(bd.type)]?.public === true;
  const wB = world.buildings.map((bd, b) => (!bd.plot && !isPublic(bd) ? bd.capacity * Math.max(0, profit52[b]) : 0));
  const wN = new Float64Array(nN), loan = new Float64Array(world.buildings.length), loansN = new Float64Array(nN), profitN = new Float64Array(nN);
  world.buildings.forEach((bd, b) => { wN[world.states.nation[bd.state]] += wB[b]; if (!bd.plot) profitN[world.states.nation[bd.state]] += profit52[b]; });
  const RATE = 0.04 + 0.02 + 0.04 * (1 - 60 / 100);          // bank rate (continent start 4%) + 3.6% (banks.loanRate)
  world.buildings.forEach((bd, b) => {
    const n = world.states.nation[bd.state];
    const banking = tables.nations.rows[n].banking !== 'banking.no_banking';   // no banks, no old loans
    // PROVISIONAL (Phase 10): s.6.5's own check (service <= 50% of profit) caps each building's loan. Holders' cash
    // carries stage A's yearly rescale injections and hoards, so 0.5 x cash alone gave loans whose service was 2-40x
    // the year's profit, and the game closed half the capacity in its first year (firm defaults from month 6).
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
    startBuildings.push({ id: bd.id, state: sid(bd.state), type: bd.type, ...(bd.method ? { method: bd.method } : {}),
      levels: sig(bd.capacity), built: sig(bd.built), cash: sig(bd.cash), held, ...(bd.sales != null ? { sales: sig(bd.sales) } : {}), loan: loan[b] });
  });
  const H = world.households, L = world.labour, startHouseholds = [];
  for (let s = 0; s < nS; s++) for (let p = 0; p < nP; p++) {
    const g = s * nP + p;
    startHouseholds.push({ id: `${sid(s)}:${LP.ids[p]}`, heads: sig(H.heads[g]), cash: sig(H.cash[g]), wage: sig(L.wage[g]), spendRef: sig(H.spendRef[g]) });
  }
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
  const startNations = [];
  for (let n = 0; n < nN; n++) startNations.push({ id: nid(n), ownersCash: sig(world.nations.ownersCash[n]), treasury: sig(world.nations.treasury[n]), traderCash: sig(world.trade.cash[n]), bankLoans: sig(loansN[n]) });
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
  const startMeta = [{ id: 'aurelith', staffMult: run.staff.mult, years: run.years, priceIndex: sig(last?.pi ?? 1), seed: WARM.SEED, startYear: 1836, converged: run.converged }];
  return { tables: { startBuildings, startHouseholds, startMarkets, startNations, startFlows, startOverseas, startMeta }, loans, landed, abroad };
}

/** reloadCheck(tablesWithStart, frozen) -> mismatches (createWorld from the written tables vs the frozen rows, 6 s.f.). */
export function reloadCheck(tables, frozen) {
  const w = createWorld(tables), out = [];
  const nG = w.dims.nGoods, close = (a, b) => Math.abs(a - b) <= 5e-6 * Math.max(1, Math.abs(a), Math.abs(b));
  frozen.startBuildings.forEach((r, b) => {
    const bd = w.buildings[b];
    if (!bd || bd.id !== r.id) { out.push(`building ${r.id}: order`); return; }
    if (!close(bd.capacity, r.levels) || !close(bd.cash, r.cash) || !close(bd.built, r.built)) out.push(`building ${r.id}: levels / cash / built`);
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
  });
  if (frozen.startHouseholds.length !== w.households.cash.length || nP < 1) out.push('households: shape');
  frozen.startNations.forEach((r, n) => {
    if (!close(w.nations.ownersCash[n], r.ownersCash) || !close(w.nations.treasury[n], r.treasury) || !close(w.trade.cash[n], r.traderCash)) out.push(`nation ${r.id}: cash`);
  });
  return out;
}

function reportOf(run, fr, wrote, reload, ms) {
  const { tables, sim } = run, world = sim.world, last = run.history.at(-1);
  const L = [];
  L.push('# Warm-up report (tools/warmup.js; specs/P8-map-start.md s.6)', '');
  L.push(`Generated by \`node tools/warmup.js\`. Seed \`${WARM.SEED}\`, stage A from ${WARM.START_YEAR}, ${run.years} years, ${(ms / 1000).toFixed(0)} s. ${run.converged ? `**Converged** (2 passing years from year ${WARM.FROM}); start tables written: ${wrote ? 'yes' : 'no (--no-write)'}.` : `**Not converged**${wrote ? ': tables written anyway with --force (startMeta.converged = false; for checking the start path only)' : ': nothing written'}.`}`, '');
  L.push('## Staff multiplier proposal (s.6.6, issue D4)', '');
  L.push(`STAFF_MULT = Σ 0.96 x L ÷ seed staff units = ${run.staff.L.toFixed(0)} ÷ ${run.staff.units.toFixed(0)} -> **${run.staff.mult}** (0.1 steps; Farmhands, Hands, Operatives, Mechanics, Bookkeepers). Used in stage A and written to \`startMeta.staffMult\` (production staff per level x this). Proposal for buildings.md.`, '');
  L.push('## Years', '', '| year | PI | injected | capacity | moved | jobs unemployment (mean) | tests |', '| --- | --- | --- | --- | --- | --- | --- |');
  for (const h of run.history) {
    const t = h.test;
    L.push(`| ${h.year} | ${h.pi.toFixed(4)} | ${h.injected.toFixed(0)} | ${h.capTotal.toFixed(1)} | ${(100 * h.capMove / h.capTotal).toFixed(2)}% | ${(100 * h.unempMean).toFixed(1)}% | ${t ? `${t.pass ? 'PASS' : 'fail'} (PI ${t.piOk ? 'ok' : 'x'}, prices ${t.priceBad}, capacity ${t.capOk ? 'ok' : 'x'}, jobs ${t.jobsBad})` : '-'} |`);
  }
  L.push('', `Money injected by the yearly rescale, per nation (own currency): ${tables.nations.rows.map((r, n) => `${r.id} ${run.injected[n].toFixed(0)}`).join(', ')}.`, '');
  if (last?.test && !last.test.pass) {
    L.push('## 20 worst cells (last year)', '', '| cell | value | limit |', '| --- | --- | --- |');
    for (const c of last.test.worst) L.push(`| ${c.what} | ${c.value.toFixed(4)} | ${c.limit} |`);
    L.push('');
  }
  const nG = world.dims.nGoods, LP = run.LP, u = stateUnemp(world, LP, run.ps);
  L.push('## Unemployment by state at the freeze (building professions)', '', tables.states.rows.map((r, s) => `${r.id} ${Number.isFinite(u[s]) ? (100 * u[s]).toFixed(1) + '%' : 'n/a'}`).join(', '), '');
  const moves = [];
  for (let i = 0; i < world.markets.price.length; i++) if (world.flows.made[i] > 0 || world.markets.demand[i] > 0) moves.push({ i, r: world.markets.price[i] / world.markets.base[i] });
  moves.sort((a, b) => Math.abs(b.r - 1) - Math.abs(a.r - 1));
  L.push('## Top 20 price moves (price ÷ local base at the freeze)', '', moves.slice(0, 20).map((x) => `${tables.states.rows[Math.floor(x.i / nG)].id}:${tables.goods.rows[x.i % nG].id} ${x.r.toFixed(3)}`).join(', '), '');
  if (fr) {
    L.push('## Freeze', '', `Lots landed as trader stock: ${fr.landed.toFixed(1)} units; lots bound overseas left out: ${fr.abroad.toFixed(1)} units.`, '');
    L.push('Loan rebase (s.6.5): bankLoans = 0.5 x holders\' cash; yearly service (rate + 10%) against yearly profit:', '', '| nation | bankLoans | service | profit | check |', '| --- | --- | --- | --- | --- |');
    for (const [id, x] of Object.entries(fr.loans)) L.push(`| ${id} | ${x.bankLoans.toFixed(0)} | ${x.service.toFixed(0)} | ${x.profit.toFixed(0)} | ${x.service <= 0.5 * x.profit ? 'ok' : '**warn: over 50%**'} |`);
    L.push('', `Rows: ${Object.entries(fr.tables).map(([k, v]) => `${k} ${v.length}`).join(', ')}. Route seeds (startFlows) are written for reference; createWorld does not seed P2 routes from them yet (routes are re-found in the first month).`, '');
    L.push(`Reload check (createWorld from the written tables = frozen rows, 6 significant figures): ${reload == null ? 'not run' : reload.length ? `**${reload.length} mismatches**: ${reload.slice(0, 10).join('; ')}` : 'ok'}.`, '');
  }
  return L.join('\n');
}

async function main() {
  const argv = process.argv.slice(2), opt = { years: WARM.YEARS, from: WARM.FROM, out: path.join(GAME, 'data/aurelith'), report: path.join(GAME, 'WARMUP-REPORT.md'), write: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--years') opt.years = Number(argv[++i]);
    else if (a === '--from') opt.from = Number(argv[++i]);
    else if (a === '--out') opt.out = path.resolve(argv[++i]);
    else if (a === '--report') opt.report = path.resolve(argv[++i]);
    else if (a === '--no-write') opt.write = false;
    else if (a === '--staff-mult') opt.staffMult = Number(argv[++i]);
    else if (a === '--force') opt.force = true;
    else throw new Error(`warmup: unknown option ${a}`);
  }
  const t0 = Date.now();
  const run = await runWarmup({ years: opt.years, from: opt.from, staffMult: opt.staffMult ?? null, log: (s) => console.log(s) });
  let fr = null, reload = null, wrote = false;
  if (run.converged || opt.force) {
    fr = freeze(run);
    if (opt.write) {
      for (const [name, rows] of Object.entries(fr.tables)) {
        const body = `{\n  "table": "${name}",\n  "schemaVersion": 1,\n  "generatedBy": "tools/warmup.js (specs/P8-map-start.md s.6.4)",\n  "rows": [\n${rows.map((r) => '    ' + JSON.stringify(r)).join(',\n')}\n  ]\n}\n`;
        await writeFile(path.join(opt.out, `${name}.json`), body);
      }
      const mf = JSON.parse(await readFile(path.join(opt.out, 'manifest.json'), 'utf8'));
      mf.tables = [...mf.tables.filter((n) => !START_TABLES.includes(n)), ...START_TABLES];
      await writeFile(path.join(opt.out, 'manifest.json'), JSON.stringify(mf, null, 2) + '\n');
      wrote = true;
      const { tables } = await loadTables([pathToFileURL(path.join(GAME, 'data/tables/')), pathToFileURL(opt.out + path.sep)]);
      reload = reloadCheck(tables, fr.tables);
    }
  }
  await writeFile(opt.report, reportOf(run, fr, wrote, reload, Date.now() - t0));
  console.log(`warmup: ${run.converged ? 'converged' : 'NOT converged'} after ${run.years} years; staff multiplier ${run.staff.mult}; report ${path.relative(GAME, opt.report)}${wrote ? '; start tables written' : ''}${reload?.length ? `; RELOAD MISMATCHES ${reload.length}` : ''}`);
  process.exitCode = run.converged && !(reload?.length) ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e.stack || String(e)); process.exitCode = 2; });
}
