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
import { createWorld, dateOf } from '../core/state.js';
import { createLedger } from '../core/ledger.js';
import { PHASE2_CHECKS } from '../core/trade/checks.js';
import { recipeOf } from '../core/production.js';
import { labourParams } from '../core/labour/params.js';
import { profOf } from '../core/labour/market.js';
import { isRegionEnd, regionOf } from '../core/trade/traders.js';
import { START_TABLES } from '../tables/schemas/index.js';

const GAME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Tool constants (s.6.2-6.6). PROV where the spec says so. */
export const WARM = Object.freeze({
  SEED: 'warmup-1836', START_YEAR: 1776, YEARS: 60, FROM: 10, PASS_YEARS: 2,
  ROOM_FULL: 0.96, ROOM_CAP: 0.02, PROFIT_STEP: 0.03, PROFIT_WEEKS: 13, LOAN_WEEKS: 52,
  PI_BAND: 0.03, PRICE_MOVE: 0.02, CAP_MOVE: 0.01, UNEMP_LO: 0.02, UNEMP_HI: 0.08,
  LOAN_SHARE: 0.5, SIG: 6, WORST: 20,
  STAFF_PROFS: ['farmhands', 'hands', 'operatives', 'mechanics', 'bookkeepers'],
  NO_STAGES: ['finance', 'investment', 'population', 'politics', 'ai'],
});
/** Seed building type -> its level limit (s.4.5 / C8): a states slots key or a deposit good; ports: harbour cap. */
const LIMIT = { farm: ['slot', 'arable'], timbercamp: ['slot', 'forest'], fishery: ['slot', 'fish'], cottonp: ['slot', 'cotton'],
  rubberp: ['slot', 'rubber'], coalmine: ['dep', 'coal'], ironmine: ['dep', 'iron'], goldmine: ['dep', 'gold'],
  silvermine: ['dep', 'silver'], sulfurpit: ['dep', 'sulphur'], derrick: ['dep', 'oil'] };
const HARBOUR_CAP = [0, 1, 3, 5];

const sig = (x) => (Number.isFinite(x) ? Number(x.toPrecision(WARM.SIG)) : x);
const mk = (name, rows) => Object.freeze({ table: name, schemaVersion: 1, rows, index: new Map(rows.map((r, i) => [r.id, i])) });

/** limitOf(tables, bd) -> the most levels building bd may have (Infinity when unlimited). */
export function limitOf(tables, bd) {
  const row = tables.states.rows[bd.state];
  if (bd.type === 'port') return HARBOUR_CAP[row.harbour ?? 0] ?? 0;
  const l = LIMIT[bd.type];
  if (!l) return Infinity;
  if (l[0] === 'slot') return row.slots?.[l[1]] ?? 0;
  return (row.deposits ?? []).find((d) => d.good === l[1])?.known ?? 0;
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

/** rescale(world, k) -> injected money per nation: every Aurelith holder's cash and the P4 wage levels x k (s.6.3). */
function rescale(world, k) {
  const before = cashTotals(world), H = world.households, L = world.labour;
  for (let g = 0; g < H.cash.length; g++) H.cash[g] *= k;
  for (const a of [world.nations.ownersCash, world.nations.treasury, world.trade.cash, world.trade.startCash]) for (let i = 0; i < a.length; i++) a[i] *= k;
  for (const bd of world.buildings) bd.cash *= k;
  for (const a of [L.wage, L.wageMonth, L.noted, H.spendRef, H.incomeLast, H.incomeAcc]) if (a) for (let i = 0; i < a.length; i++) a[i] *= k;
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
 * runWarmup({ years, from, log }) -> { converged, sim, tables (stage A), years, history, staff, injected, profit52 }.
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
    capStart: world.buildings.map((b) => b.capacity), unempSum: new Float64Array(world.dims.nStates), weeks: 0,
  });
  Y = newYear();
  const totalWeeks = years * 52;
  for (let w = 0; w < totalWeeks; w++) {
    const r = runWeek(sim, { stages, ledger });
    if (world.week === 1 && world.continent.overseas) world.continent.overseas.cycleOn = 0;   // prices at reference
    ensure();
    const slot13 = w % WARM.PROFIT_WEEKS, slot52 = w % WARM.LOAN_WEEKS;
    world.buildings.forEach((bd, b) => { ringP[b][slot13] = bd.acct.profit; ringW[b][slot13] = bd.acct.wages; ringY[b][slot52] = bd.acct.profit; });
    // yearly sums
    const m = world.markets, made = world.flows.made;
    for (let i = 0; i < made.length; i++) {
      Y.pv += m.price[i] * made[i]; Y.bv += m.base[i] * made[i];
      Y.sumPrice[i] += m.price[i];
      if (made[i] > 0 || m.demand[i] > 0) Y.traded[i] = 1;
    }
    const u = stateUnemp(world, LP, ps);
    for (let s = 0; s < u.length; s++) Y.unempSum[s] += Number.isFinite(u[s]) ? u[s] : NaN;
    Y.weeks++;
    // monthly capacity step (s.6.2)
    if (r.date.monthEnd) {
      const L = world.labour, Hh = world.households, room = new Float64Array(world.dims.nStates * nP);
      for (let g = 0; g < room.length; g++) {
        const l = L.supply[g];
        room[g] = l > 0 ? Math.min(WARM.ROOM_CAP, Math.max(-WARM.ROOM_CAP, (WARM.ROOM_FULL * l - Hh.employed[g]) / l)) : -WARM.ROOM_CAP;
      }
      world.buildings.forEach((bd, b) => {
        if (!moves(bd) || !(bd.capacity > 0)) return;
        let sp = 0, sw = 0;
        for (let k = 0; k < WARM.PROFIT_WEEKS; k++) { sp += ringP[b][k]; sw += ringW[b][k]; }
        const prof = sp / Math.max(1e-9, sw);
        const staffList = recipeOf(tables, bd).staff;
        let st = 0, rm = 0;
        for (const x of staffList) { const p = profOf(LP, x.prof); st += x.perCap; rm += x.perCap * room[bd.state * nP + p]; }
        const roomB = st > 0 ? rm / st : 0;
        const g = WARM.PROFIT_STEP * Math.min(1, Math.max(-1, prof)) + (prof > 0 ? roomB : Math.min(roomB, 0));
        bd.capacity = Math.min(limitOf(tables, bd), bd.capacity * (1 + g));
        bd.built = bd.capacity;
      });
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
      let inj = 0;
      if (Math.abs(pi - 1) > WARM.PI_BAND) {
        const d = rescale(world, 1 / pi);
        d.forEach((x, n) => { injected[n] += x; inj += x; });
      }
      const uAll = yr.unemp.filter(Number.isFinite);
      history.push({ year, pi, injected: inj, test: res, unempMean: uAll.reduce((a, b) => a + b, 0) / Math.max(1, uAll.length), capTotal: yr.capTotal, capMove: yr.capMove });
      log(`year ${year} (${dateOf(world.week - 1, WARM.START_YEAR).year}): PI ${pi.toFixed(4)}${inj ? ` rescaled (injected ${inj.toFixed(0)})` : ''}, capacity ${yr.capTotal.toFixed(0)} moved ${(100 * yr.capMove / yr.capTotal).toFixed(2)}%, jobs unemployment mean ${(100 * history.at(-1).unempMean).toFixed(1)}%`
        + (res ? ` | tests: PI ${res.piOk ? 'ok' : 'x'}, prices ${res.priceBad ? `${res.priceBad} x` : 'ok'}, capacity ${res.capOk ? 'ok' : 'x'}, jobs ${res.jobsBad ? `${res.jobsBad} states x` : 'ok'}${res.pass ? ' PASS' : ''}` : ''));
      prev = yr;
      Y = newYear();
      if (passRun >= WARM.PASS_YEARS) { converged = true; break; }
    }
  }
  const profit52 = world.buildings.map((bd, b) => (ringY[b] ? ringY[b].reduce((a, x) => a + x, 0) : 0));
  return { converged, sim, tables, loaded, years: history.length, history, staff, injected, profit52, ps, LP };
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
  world.buildings.forEach((bd, b) => {
    const n = world.states.nation[bd.state];
    const banking = tables.nations.rows[n].banking !== 'banking.no_banking';   // no banks, no old loans
    loan[b] = banking && wN[n] > 0 ? sig(WARM.LOAN_SHARE * D[n] * wB[b] / wN[n]) : 0;
    loansN[n] += loan[b];
  });
  const RATE = 0.04 + 0.02 + 0.04 * (1 - 60 / 100);          // bank rate (continent start 4%) + 3.6% (banks.loanRate)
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
