// Simulation host: answers the worker protocol (worker/protocol.js) for one game.
// No DOM and no worker-only API: the same code runs inside worker/worker.js, on the main thread
// (fallback, via worker/client.js) and in Node tests.
//
// createHost({ post, schedule, now }) -> { handle(msg), state() }
//   post(msg, transfer)  : send a message out (worker: self.postMessage; fallback: in-page port)
//   schedule(fn, ms)     : run fn later (default setTimeout); returns a handle for cancel(handle)
//   cancel(handle)       : default clearTimeout
//   now()                : ms clock for the speed probe (default performance.now)

import { PROTOCOL_VERSION, IN, OUT } from './protocol.js';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { createLedger } from '../core/ledger.js';
import { PHASE2_CHECKS } from '../core/trade/checks.js';
import { PHASE3_CHECKS } from '../core/finance/checks.js';
import { listServices } from '../core/state.js';
import { dateOf } from '../core/state.js';
import { MODE, MODE_IDS, legCapacity } from '../core/trade/legs.js';
import { isRegionEnd, regionOf } from '../core/trade/traders.js';
import { PHASE_IDS, backed } from '../core/finance/banks.js';
import { HOLDER } from '../core/money.js';

const HOLDER_NAME = Object.fromEntries(Object.entries(HOLDER).map(([k, v]) => [v, k.toLowerCase()]));

const NM = MODE_IDS.length;   // modes per leg in world.legs.used / full

/**
 * Phase 2 trade section of a snapshot (plain values, cloned not transferred; read by the debug panels):
 *   legs[]   { i, modes: [{ m, used, cap, full }] (modes with capacity or use), closed }   (index = legs row)
 *   ports[]  { s, used, cap, full }                                                     (states with a port)
 *   routes[] { key, nation, good, src, dst (state index, or ~region: -1 - region), flow, target, order, bought,
 *              margin, landed, freight (per unit, dst money), modes (mode ids per step), blocked }
 *   nation   { cash, goldNet, tariffWeek, par }   (arrays per nation)
 */
export function tradeSnapshot(sim) {
  const w = sim.world, t = sim.tables;
  if (!w.trade || !w.legs) return null;
  const L = w.legs, nLegs = t.legs?.rows.length ?? 0;
  const legs = [];
  for (let l = 0; l < nLegs; l++) {
    const modes = [];
    for (const m of [MODE.ROAD, MODE.RIVER, MODE.CANAL, MODE.RAIL]) {
      const cap = legCapacity(w, t, l, m), used = L.used[l * NM + m];
      if (cap > 0 || used > 0) modes.push({ m: MODE_IDS[m], used, cap: Number.isFinite(cap) ? cap : null, full: L.full[l * NM + m] });
    }
    legs.push({ i: l, modes, closed: L.closed[l] });
  }
  const ports = [];
  for (let s = 0; s < w.dims.nStates; s++) {
    const cap = legCapacity(w, t, s, MODE.COAST);
    if (cap > 0 || L.portUsed[s] > 0) ports.push({ s, used: L.portUsed[s], cap, full: L.portFull[s] });
  }
  const routes = w.trade.routes.map((r) => ({
    key: r.key, nation: r.nation, good: r.good, src: r.src, dst: r.dst, flow: r.flow, target: r.target, order: r.order,
    bought: r.bought, margin: r.margin, landed: r.landed, freight: r.freightUnit ?? 0,
    modes: Array.from(r.modes ?? [], (m) => MODE_IDS[m] ?? '?'), sea: r.sea ? 1 : 0, blocked: r.blocked ?? null,
  }));
  const N = w.nations;
  return { legs, ports, routes,
    nation: { cash: Array.from(w.trade.cash), goldNet: Array.from(N.goldNet ?? []), tariffWeek: Array.from(N.tariffWeek ?? []), par: Array.from(N.par ?? []) } };
}

/**
 * Phase 3 finance section of a snapshot (plain values, cloned; read by the debug panels; null without finance):
 *   nations[] { deposits, loans, foreign, bondsHeld, capital, gold, hoard, cbDebt, room, conf, confTarget, panic,
 *               phase (PHASE_IDS id), failures, freezeUntil, strainUntil, backed (LOLR stands behind it), premium, debt,
 *               outputYear, loss12, capRatio (capital / deposits) }
 *   loans     { count, byKind { term, site, overdraft, interbank, ... : { n, principal } }, arrears, biggest[] (top 8:
 *               { id, bank, kind, bType, bId, cur, principal, arrears, rate, missedMonths, foreign }) }
 *   sites[]   live sites: { id, type, state, nation, size, cost, cash, credit, drawn, work (0..1), mats (0..1), age,
 *               weeks, stall }
 *   bullion   { goldStock, rate (per year) }
 */
export function financeSnapshot(sim) {
  const w = sim.world, t = sim.tables;
  if (!w.fin || !w.banks) return null;
  const B = w.banks, N = w.nations, nN = w.dims.nNations;
  const nations = [];
  for (let n = 0; n < nN; n++) {
    nations.push({
      deposits: B.deposits[n], loans: B.loans[n], foreign: B.foreign[n], bondsHeld: B.bondsHeld[n], capital: B.capital[n],
      gold: B.gold[n], hoard: B.hoard[n], cbDebt: B.cbDebt[n], room: B.room[n], conf: B.conf[n], confTarget: B.confTarget[n],
      panic: B.panic[n], phase: PHASE_IDS[B.phase[n]] ?? '?', failures: B.failures[n], freezeUntil: B.freezeUntil[n],
      strainUntil: B.strainUntil[n], backed: backed(w, t, n) ? 1 : 0, premium: N.premium?.[n] ?? 0, debt: N.debt?.[n] ?? 0,
      outputYear: N.outputYear?.[n] ?? 0, loss12: B.loss12[n], capRatio: B.deposits[n] > 0 ? B.capital[n] / B.deposits[n] : 0,
    });
  }
  const byKind = {};
  let arrears = 0;
  const loans = w.credit.loans;
  for (const L of loans) {
    const k = (byKind[L.kind] ??= { n: 0, principal: 0 });
    k.n++; k.principal += L.principal; arrears += L.arrears;
  }
  const biggest = loans.slice().sort((a, b) => b.principal - a.principal || a.id - b.id).slice(0, 8).map((L) => ({
    id: L.id, bank: L.bank, kind: L.kind, bType: HOLDER_NAME[L.bType] ?? String(L.bType), bId: L.bId, cur: L.cur, principal: L.principal, arrears: L.arrears,
    rate: L.rate, missedMonths: L.missedMonths ?? 0, foreign: L.foreign ? 1 : 0 }));
  const byId = new Map(loans.map((L) => [L.id, L]));
  const sites = [];
  for (const s of w.sites) {
    if (s.done || s.abandoned) continue;
    let want = 0, got = 0;
    for (const id of Object.keys(s.mat)) { want += s.mat[id]; got += Math.min(s.mat[id], s.got[id]); }
    sites.push({ id: s.id, type: s.type, state: s.state, nation: s.nation, size: s.size, cost: s.cost, cash: s.cash,
      credit: s.credit, drawn: byId.get(s.loanId)?.principal ?? 0, work: s.crewWeeks > 0 ? s.workDone / s.crewWeeks : 1,
      mats: want > 0 ? got / want : 1, age: s.age, weeks: s.weeks, stall: s.stall });
  }
  const bu = w.continent.bullion;
  return { nations, loans: { count: loans.length, byKind, arrears, biggest }, sites,
    bullion: bu ? { goldStock: bu.goldStock, rate: bu.timelineWeek != null && bu.goldStock > 0 ? bu.timelineWeek * 52 / bu.goldStock : null } : null };
}

/**
 * Snapshot of the world for the screens (and the Phase 1 debug panels). Arrays are fresh copies so they can be
 * transferred. Per state x good: price, lastPrice, base-relative band, supply, demand, fill, stock (all owners),
 * store (treasury), made, spoiled. Per state x service: sPrice, sLastPrice, sBase, sBand, sSupply, sDemand, sFill.
 * Per state: hhCash. Per nation: ownersCash, treasury, econ. Per building (ready.buildings order): bCap, bBuilt,
 * bRun, bCash, bProfit, bMade, bSold, bHeld (all goods), bShort (1 = inputs short).
 */
export function buildSnapshot(sim, { reasons = [], timing = {} } = {}) {
  const w = sim.world;
  const f = (a) => Float64Array.from(a);
  const B = w.buildings, nB = B.length;
  const bCap = new Float64Array(nB), bBuilt = new Float64Array(nB), bRun = new Float64Array(nB), bCash = new Float64Array(nB),
    bProfit = new Float64Array(nB), bMade = new Float64Array(nB), bSold = new Float64Array(nB), bHeld = new Float64Array(nB),
    bShort = new Int8Array(nB);
  for (let i = 0; i < nB; i++) {
    const b = B[i];
    bCap[i] = b.capacity; bBuilt[i] = b.built; bRun[i] = b.run; bCash[i] = b.cash;
    bProfit[i] = b.acct.profit; bMade[i] = b.acct.made; bSold[i] = b.acct.sold; bShort[i] = b.short ? 1 : 0;
    let h = 0; for (const q of Object.values(b.held)) h += q; bHeld[i] = h;
  }
  const m = w.markets, sv = w.services;
  const arrays = {
    price: f(m.price), lastPrice: f(m.lastPrice), band: Int8Array.from(m.band), supply: f(m.supply), demand: f(m.demand),
    fill: f(m.fill), stock: f(w.stocks.qty), store: f(w.stocks.store), made: f(w.flows.made), spoiled: f(w.flows.spoiled),
    sPrice: f(sv.price), sLastPrice: f(sv.lastPrice), sBase: f(sv.base), sBand: Int8Array.from(sv.band),
    sSupply: f(sv.supply), sDemand: f(sv.demand), sFill: f(sv.fill),
    hhCash: f(w.households.cash), ownersCash: f(w.nations.ownersCash), treasury: f(w.nations.treasury),
    econ: Int8Array.from(w.nations.econ),
    bCap, bBuilt, bRun, bCash, bProfit, bMade, bSold, bHeld, bShort,
  };
  const alerts = w.alerts.splice(0);
  return {
    type: OUT.SNAPSHOT,
    week: w.week,
    date: dateOf(w.week, w.startYear),
    arrays,
    alerts,
    reasons,
    timing,
    trade: tradeSnapshot(sim),
    finance: financeSnapshot(sim),
  };
}

const transferOf = (snap) => Object.values(snap.arrays).map((a) => a.buffer);

export function createHost({
  post,
  schedule = (fn, ms) => setTimeout(fn, ms),
  cancel = (h) => clearTimeout(h),
  now = () => performance.now(),
} = {}) {
  let sim = null;
  let ledger = null;
  let speed = 0;          // weeks per second; 0 = paused; Infinity = as fast as possible
  let timer = null;
  let seq = 0;
  let monthMs = 0;        // tick time summed over the current game month
  let lastMonthMs = null; // last finished game month
  let maxMonthMs = 0;

  const fail = (where, err) => {
    stop();
    post({ type: OUT.ERROR, where, message: String(err && err.message || err),
      week: sim ? sim.world.week : null, breaks: err && err.breaks });
  };

  function stop() {
    speed = 0;
    if (timer !== null) { cancel(timer); timer = null; }
  }

  /** Run one week, post its snapshot. Returns false on error. */
  function oneWeek() {
    let res;
    const t0 = now();
    try {
      res = runWeek(sim, { ledger });
    } catch (e) {
      fail('tick', e);
      return false;
    }
    const msWeek = now() - t0;
    monthMs += msWeek;
    const timing = { msWeek };
    if (res.date.monthEnd) {
      lastMonthMs = monthMs;
      maxMonthMs = Math.max(maxMonthMs, monthMs);
      monthMs = 0;
      timing.msMonth = lastMonthMs;
    }
    timing.lastMonthMs = lastMonthMs;
    timing.maxMonthMs = maxMonthMs;
    const snap = buildSnapshot(sim, { reasons: res.reasons, timing });
    post(snap, transferOf(snap));
    return true;
  }

  function loop() {
    timer = null;
    if (!sim || speed <= 0) return;
    if (!oneWeek()) return;
    const delay = Number.isFinite(speed) ? 1000 / speed : 0;
    timer = schedule(loop, delay);
  }

  async function init(msg) {
    stop();
    const { seed = '1', startYear, sources, checks = true } = msg;
    if (!Array.isArray(sources) || sources.length === 0) throw new Error('init: sources missing');
    const { tables, hash } = await loadTables(sources.map((s) => new URL(s)));
    sim = createSim({ tables, tablesHash: hash, seed, startYear });
    // the real stages: goods (+ transit), finite, stock owners, overseas; money: fixed (Phase 2) or bank money (Phase 3)
    ledger = checks ? createLedger(sim.world.fin ? PHASE3_CHECKS : PHASE2_CHECKS) : null;
    seq = 0; monthMs = 0; lastMonthMs = null; maxMonthMs = 0;
    const full = buildSnapshot(sim);
    post({
      type: OUT.READY, protocol: PROTOCOL_VERSION, tablesHash: hash, dims: sim.world.dims,
      week: sim.world.week, date: full.date, full,
      ids: {
        states: tables.states.rows.map((r) => r.id),
        nations: tables.nations.rows.map((r) => r.id),
        goods: tables.goods.rows.map((r) => r.id),
        services: listServices(tables).map((r) => r.id),
      },
      goodsBase: tables.goods.rows.map((r) => r.basePrice ?? 1),
      stateNation: Array.from(sim.world.states.nation),
      buildings: sim.world.buildings.map((b) => ({ id: b.id, type: b.type, state: b.state, method: b.method })),
      legs: (tables.legs?.rows ?? []).map((r) => ({ id: r.id, from: tables.states.index.get(r.from), to: tables.states.index.get(r.to) })),
      regions: (tables.overseas_regions?.rows ?? []).map((r) => r.id),
    }, transferOf(full));
  }

  async function handle(msg) {
    try {
      switch (msg && msg.type) {
        case IN.INIT:
          await init(msg);
          return;
        case IN.COMMAND:
          if (!sim) throw new Error('command before init');
          sim.inbox.push({ ...msg.cmd, seq: seq++ });
          return;
        case IN.RUN: {
          if (!sim) throw new Error('run before init');
          const s = msg.speed === 'max' ? Infinity : Number(msg.speed) || 0;
          stop();
          speed = Math.max(0, s);
          if (speed > 0) timer = schedule(loop, 0);
          return;
        }
        case IN.STEP: {
          if (!sim) throw new Error('step before init');
          stop();
          const n = Math.max(1, Math.floor(Number(msg.weeks) || 1));
          for (let i = 0; i < n; i++) if (!oneWeek()) return;
          return;
        }
        case IN.DETAIL:
        case IN.SAVE:
        case IN.LOAD:
          // Phase 0: save envelope (saves/envelope.js) and detail screens are not written yet.
          post({ type: OUT.ERROR, where: msg.type, reqId: msg.reqId, message: `${msg.type}: not available yet`,
            week: sim ? sim.world.week : null });
          return;
        default:
          throw new Error(`unknown message type "${msg && msg.type}"`);
      }
    } catch (e) {
      fail(msg && msg.type || 'message', e);
    }
  }

  return {
    handle,
    /** For tests and the fallback: current speed and week. */
    state: () => ({ speed, running: speed > 0, week: sim ? sim.world.week : null }),
    get sim() { return sim; },
  };
}
