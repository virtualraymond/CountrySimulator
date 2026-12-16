// Snapshot builders (P9 U1; specs/P9-screens.md s.3). Read-only on the world: no writes, no rng, no alerts
// (the host drains world.alerts itself, ARCHITECTURE s.3). Every number a screen shows comes from here, from
// worker/detail.js or from an exported core helper called here (P9 R2).
//
//   buildSnapshot(sim, { reasons, timing, me }) -> snapshot (arrays are fresh typed arrays: transferable)
//   staticOf(sim)                               -> ready.static (s.3.1, once)
//   monthOf(sim, me)                            -> month block (s.3.3; month ends and ready)
//   createListWatch()                           -> { next(sim) -> lists | null } (s.3.4, only when changed)
//   tradeSnapshot(sim), financeSnapshot(sim)    -> the Phase 2 / 3 debug-panel sections (unchanged, moved from host.js)

import { OUT } from './protocol.js';
import { listServices, dateOf } from '../core/state.js';
import * as people from '../core/people.js';
import { MODE, MODE_IDS, legCapacity } from '../core/trade/legs.js';
import { PHASE_IDS, BANK, backed, bankRateOf, reservesValue } from '../core/finance/banks.js';
import { lendGrowth } from '../core/finance/centralbank.js';
import { fxRate, GOLD } from '../core/trade/tariffs.js';
import { HOLDER } from '../core/money.js';
import { labourParams, stapleGood } from '../core/labour/params.js';
import { COL, NCOL_MONTH } from '../core/pop/params.js';
import { signals } from '../core/labour/market.js';
import { staffNumbers, typeReturns } from './explain/staff.js';

const HOLDER_NAME = Object.fromEntries(Object.entries(HOLDER).map(([k, v]) => [v, k.toLowerCase()]));
const NM = MODE_IDS.length;   // modes per leg in world.legs.used / full

/** Budget line order (P5-budget LINE; same list as tools/scenario.js LINE_IDS). */
export const LINE_IDS = Object.freeze(['admin', 'education', 'health', 'police', 'subsidies', 'infra', 'state_works',
  'relief', 'works', 'interest', 'repay']);

/** Bank health words (s.8 M4), worst first; cracks = 4 - index. */
export const HEALTH_IDS = Object.freeze(['failing', 'rebuilding', 'weak', 'stretched', 'sound']);

// ---------------------------------------------------------------- Phase 2 / 3 debug sections (moved unchanged)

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
 *               phase (PHASE_IDS id), failures, freezeUntil, strainUntil, backed, premium, debt, outputYear, loss12, capRatio }
 *   loans     { count, byKind, arrears, biggest[] (top 8) }
 *   sites[]   live sites: { id, type, state, nation, size, cost, cash, credit, drawn, work, mats, age, weeks, stall }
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

// ---------------------------------------------------------------- helpers

/** copy(a) -> a fresh typed array of the same type (own buffer, transferable); plain arrays -> Float64Array. */
function copy(a) {
  if (a == null) return undefined;
  if (ArrayBuffer.isView(a)) return a.slice();
  if (Array.isArray(a) && a.every((v) => typeof v === 'number')) return Float64Array.from(a);
  return undefined;
}
const f64 = (n) => new Float64Array(n);
/** verdict measures in snapshot order (arrays.verdict is N×6). */
export const VERDICT_MEASURES = Object.freeze(['weight', 'pros', 'welfare', 'knowledge', 'stability', 'destiny']);

/** put(arrays, name, value): set only when the source exists (P9 R8: an absent field stays absent). */
function put(arrays, name, value) { if (value !== undefined) arrays[name] = value; }

/** perNation(nN, fn) -> Float64Array of fn(n). */
function perNation(nN, fn) { const a = f64(nN); for (let n = 0; n < nN; n++) a[n] = fn(n); return a; }

/** loansByBuilding(world) -> Map building id -> principal + arrears of its loans. */
function loansByBuilding(world) {
  const out = new Map();
  for (const L of world.credit?.loans ?? []) {
    if (L.bType !== HOLDER.BUILDING) continue;
    out.set(L.bId, (out.get(L.bId) ?? 0) + L.principal + (L.arrears ?? 0));
  }
  return out;
}

// ---------------------------------------------------------------- the weekly snapshot

/**
 * Snapshot of the world for the screens (and the debug panels). Arrays are fresh copies so they can be transferred.
 * Field list and axes: specs/P9-screens.md s.3.2. Existing names kept: price, lastPrice, band, supply, demand, fill,
 * stock, store, made, spoiled, sPrice, sLastPrice, sBase, sBand, sSupply, sDemand, sFill, hhCash, ownersCash,
 * treasury, econ, bCap, bBuilt, bRun, bCash, bProfit, bMade, bSold, bHeld, bShort.
 * P10 (building staff and pay; NaN for family plots and buildings without the P10 fields): bWage (bw a week), bEmp
 * (employed su), bNeed (su needed at the planned run), bMargin (revenue / cost EMAs), bReserve (cash ÷ RES_WEEKS x cost EMA).
 */
export function buildSnapshot(sim, { reasons = [], timing = {}, me = 0 } = {}) {
  const w = sim.world, t = sim.tables;
  const { nStates: nS, nNations: nN, nGoods: nG } = w.dims;
  const f = (a) => Float64Array.from(a);
  const B = w.buildings, nB = B.length;
  const bCap = f64(nB), bBuilt = f64(nB), bRun = f64(nB), bCash = f64(nB), bProfit = f64(nB), bMade = f64(nB),
    bSold = f64(nB), bHeld = f64(nB), bShort = new Int8Array(nB);
  const bVintage = new Int32Array(nB), bArrears = f64(nB), bMissed = new Int32Array(nB), bMothballed = new Uint8Array(nB),
    bClosed = new Uint8Array(nB), bDebt = f64(nB), bRevenue = f64(nB), bWages = f64(nB), bInputs = f64(nB),
    bUpkeep = f64(nB), bDecay = f64(nB);
  const bWage = f64(nB).fill(NaN), bEmp = f64(nB).fill(NaN), bNeed = f64(nB).fill(NaN), bMargin = f64(nB).fill(NaN), bReserve = f64(nB).fill(NaN);
  const p10 = !!w.labour?.p10;
  const debtOf = loansByBuilding(w);
  for (let i = 0; i < nB; i++) {
    const b = B[i];
    bCap[i] = b.capacity; bBuilt[i] = b.built; bRun[i] = b.run; bCash[i] = b.cash;
    bProfit[i] = b.acct.profit; bMade[i] = b.acct.made; bSold[i] = b.acct.sold; bShort[i] = b.short ? 1 : 0;
    let h = 0; for (const q of Object.values(b.held)) h += q; bHeld[i] = h;
    bVintage[i] = b.vintage ?? -1; bArrears[i] = b.arrearsWeek ?? 0; bMissed[i] = b.missedMonths ?? 0;
    bMothballed[i] = b.mothballed ? 1 : 0; bClosed[i] = b.closed ? 1 : 0; bDebt[i] = debtOf.get(i) ?? 0;
    bRevenue[i] = b.acct.revenue ?? 0; bWages[i] = b.acct.wages ?? 0; bInputs[i] = b.acct.inputs ?? 0;
    bUpkeep[i] = b.acct.upkeep ?? 0; bDecay[i] = b.decayMonth ?? 0;
    if (p10 && !b.plot && Array.isArray(b.emp)) {
      const n = staffNumbers(w, t, b), sg = signals(w, t, i);
      bWage[i] = b.wage; bEmp[i] = n.E; bNeed[i] = n.need; bMargin[i] = sg.m; bReserve[i] = sg.res;
    }
  }
  const m = w.markets, sv = w.services;
  const arrays = {
    price: f(m.price), lastPrice: f(m.lastPrice), band: Int8Array.from(m.band), supply: f(m.supply), demand: f(m.demand),
    fill: f(m.fill), stock: f(w.stocks.qty), store: f(w.stocks.store), made: f(w.flows.made), spoiled: f(w.flows.spoiled),
    sPrice: f(sv.price), sLastPrice: f(sv.lastPrice), sBase: f(sv.base), sBand: Int8Array.from(sv.band),
    sSupply: f(sv.supply), sDemand: f(sv.demand), sFill: f(sv.fill),
    hhCash: f(people.stateSums(w).cash),   // per state: the sum of its household groups (wave 0)
    ownersCash: f(w.nations.ownersCash), treasury: f(w.nations.treasury),
    econ: Int8Array.from(w.nations.econ),
    bCap, bBuilt, bRun, bCash, bProfit, bMade, bSold, bHeld, bShort,
    bVintage, bArrears, bMissed, bMothballed, bClosed, bDebt, bRevenue, bWages, bInputs, bUpkeep, bDecay,
  };
  if (p10) Object.assign(arrays, { bWage, bEmp, bNeed, bMargin, bReserve });
  // P1-2: C axis
  put(arrays, 'used', copy(w.flows.used));
  put(arrays, 'hhFill', copy(m.hhFill));
  put(arrays, 'inTransit', copy(w.stocks.inTransit));
  put(arrays, 'shippedIn', copy(w.flows.shippedIn));
  put(arrays, 'shippedOut', copy(w.flows.shippedOut));
  put(arrays, 'sFloor', copy(sv.floor));
  // P3: being built
  const inv = w.invest;
  if (inv?.pipeline) {
    arrays.coming = copy(inv.coming); arrays.pipeline = copy(inv.pipeline);
    const nComing = f64(nN * nG), pipe = f64(nN * nG), made = f64(nN * nG);
    for (let s = 0; s < nS; s++) {
      const n = w.states.nation[s];
      if (n < 0) continue;
      for (let g = 0; g < nG; g++) { pipe[n * nG + g] += inv.pipeline[s * nG + g]; made[n * nG + g] += w.flows.made[s * nG + g]; }
    }
    for (let i = 0; i < nN * nG; i++) nComing[i] = made[i] > 0 ? pipe[i] / made[i] : pipe[i] > 0 ? -1 : 0;
    arrays.nComing = nComing;
  }
  // P3: banks, central bank, bonds, currency (N axis)
  const bk = w.banks;
  if (w.fin && bk) {
    arrays.conf = copy(bk.conf); arrays.phase = Int8Array.from(bk.phase); arrays.panic = Uint8Array.from(bk.panic);
    arrays.failures = Int32Array.from(bk.failures);
    const left = (a) => { const o = new Int32Array(nN); for (let n = 0; n < nN; n++) o[n] = Math.max(0, (a?.[n] ?? 0) - w.week); return o; };
    arrays.strain = left(bk.strainUntil); arrays.freeze = left(bk.freezeUntil); arrays.noFail = left(bk.noFailUntil);
    arrays.deposits = copy(bk.deposits); arrays.loans = copy(bk.loans); arrays.capital = copy(bk.capital);
    arrays.foreignClaims = copy(bk.foreign); arrays.cbDebt = copy(bk.cbDebt); arrays.hoard = copy(bk.hoard);
    arrays.metalValue = perNation(nN, (n) => reservesValue(w, n));
    if (w.central) arrays.lendGrowth = perNation(nN, (n) => lendGrowth(w, n));
    arrays.bankRate = perNation(nN, (n) => bankRateOf(w, n));
  }
  const cb = w.central;
  if (cb) {
    arrays.cbOn = Uint8Array.from(cb.on); arrays.rateTarget = copy(cb.rateTarget); arrays.limitFactor = copy(cb.limitFactor);
    arrays.ownersShare = copy(cb.ownersShare); arrays.lolrLent = copy(cb.lent); arrays.cbGold = copy(cb.gold);
    arrays.card = Int8Array.from(cb.card);
    put(arrays, 'rateRule', copy(cb.rateRule));   // owed by P3 (s.14): absent until stored
  }
  const N = w.nations;
  put(arrays, 'debt', copy(N.debt)); put(arrays, 'revenueYear', copy(N.revenueYear)); put(arrays, 'outputYear', copy(N.outputYear));
  put(arrays, 'premium', copy(N.premium)); put(arrays, 'serviceYear', copy(N.serviceYear));
  put(arrays, 'par', copy(N.par)); put(arrays, 'standard', copy(N.standard)); put(arrays, 'banking', copy(N.banking));
  put(arrays, 'goldNet', copy(N.goldNet)); put(arrays, 'tech', copy(N.tech));
  put(arrays, 'tariffWeek', copy(N.tariffWeek)); put(arrays, 'subsidyWeek', copy(N.subsidyWeek));
  put(arrays, 'treasuryOut', copy(w.flows.treasuryOut));
  reserved(arrays, sim);
  const alerts = w.alerts.splice(0);   // the host's drain (ARCHITECTURE s.3; alerts are outside hashWorld)
  return {
    type: OUT.SNAPSHOT,
    week: w.week,
    date: dateOf(w.week, w.startYear),
    me,
    arrays,
    cont: { contRate: w.continent?.rate ?? null, crisisCount: w.continent?.crisis?.count ?? 0,
      over: w.progress?.over ? { ...w.progress.over } : null, verdictFinal: w.verdict?.final ?? 0,
      endLine: w.verdict?.endLine ?? '', setup: w.setup ? { ...w.setup } : null },
    alerts,
    reasons,
    timing,
    trade: tradeSnapshot(sim),
    finance: financeSnapshot(sim),
  };
}

/**
 * reserved(arrays, sim): the P4-P6 fields of s.3.2, filled only when their phase has written the world field
 * (Reconcile "Sources of the reserved snapshot fields"). Screens read them with ?. and show "not yet" otherwise.
 */
function reserved(arrays, sim) {
  const w = sim.world, t = sim.tables;
  const nS = w.dims.nStates, nG = w.dims.nGoods;
  const H = w.households, L = w.labour, P = w.pop;
  // P4 SP (state x profession)
  put(arrays, 'pHead', copy(H?.heads));
  if (H?.employed && L?.supply && L.supply.length === H.employed.length) {   // seam-1: per state x profession (H.labour is per state)
    // P10 (owner Q1): workers on a family plot are at work, not jobless (core/labour/market.js joblessOf)
    const a = f64(H.employed.length); for (let i = 0; i < a.length; i++) a[i] = Math.max(0, L.supply[i] - H.employed[i] - (H.onPlot ? H.onPlot[i] : 0)); arrays.pJobless = a;
  }
  put(arrays, 'pOnPlot', copy(H?.onPlot));     // P10 s.8: su of each group on the state's family plot
  put(arrays, 'onPlot', copy(H?.onPlotS));     // P10 s.8: Σ per state (shown beside jobless)
  put(arrays, 'pWl', copy(H?.wl));             // P10 s.7: living-standard level 0..99 per group
  put(arrays, 'pWage', copy(L?.wage));
  if (L?.wage && H?.cpi) {
    const nP = L.wage.length / nS, a = f64(L.wage.length);
    for (let s = 0; s < nS; s++) for (let p = 0; p < nP; p++) a[s * nP + p] = H.cpi[s] > 0 ? L.wage[s * nP + p] / H.cpi[s] : 0;
    arrays.pRealWage = a;
  }
  put(arrays, 'pLiving', copy(H?.level));
  put(arrays, 'pLiteracy', copy(P?.lit));
  if (L?.openUp && L?.openProd) { const a = f64(L.openUp.length); for (let i = 0; i < a.length; i++) a[i] = L.openUp[i] + L.openProd[i]; arrays.pOpen = a; }
  // P4 S
  put(arrays, 'jobless', copy(H?.jobless));
  if (w.markets.hhFill) {   // fed = heads-weighted households.foodFill (own plot + bought ÷ needed; what famine reads; P10 final check: was
    // the market's markets.hhFill[s, staple], which left out plot food); explain fed:s gives the same number
    const gS = stapleGood(t, labourParams(t)), a = f64(nS);
    for (let s = 0; s < nS; s++) a[s] = people.fedState(w, s, gS >= 0 ? w.markets.hhFill[s * nG + gS] : 1);
    arrays.fed = a;
  }
  put(arrays, 'disease', copy(P?.cholera));
  if (P && H?.heads) {   // p9-explain: heads-weighted over professions (was profession 0 only; explain literacy:<s> sums the same parts)
    const nP = H.heads.length / nS, a = f64(nS);
    for (let s = 0; s < nS; s++) {
      let h = 0, l = 0;
      for (let p = 0; p < nP; p++) { const x = H.heads[s * nP + p]; if (x > 0) { h += x; l += x * people.literacy(w, s, p); } }
      a[s] = h > 0 ? l / h : people.literacy(w, s, 0);
    }
    arrays.literacy = a;
  }
  const month = P?.on ? P.month : null;   // p9-explain: pop.month is S x 9 columns (COL), not keyed arrays
  if (month && month.length === nS * NCOL_MONTH) {
    const births = f64(nS), deaths = f64(nS), migIn = f64(nS), migOut = f64(nS);
    for (let s = 0; s < nS; s++) {
      const o = s * NCOL_MONTH;
      births[s] = month[o + COL.BORN]; deaths[s] = month[o + COL.DIED] + month[o + COL.EPI];
      migIn[s] = month[o + COL.IN] + month[o + COL.IMMIG] + month[o + COL.RET]; migOut[s] = month[o + COL.OUT] + month[o + COL.EMIG];
    }
    Object.assign(arrays, { births, deaths, migIn, migOut });
  }
  if (P) { const a = f64(nS); for (let s = 0; s < nS; s++) a[s] = people.cityShare(w, s); arrays.cityShare = a; }
  put(arrays, 'housing', copy(P?.places));
  if (P) {   // rent = the lodging service price
    const k = listServices(t).findIndex((r) => r.id === 'lodging'), nK = listServices(t).length;
    if (k >= 0) { const a = f64(nS); for (let s = 0; s < nS; s++) a[s] = w.services.price[s * nK + k]; arrays.rent = a; }
  }
  // P5
  const F = w.flows;
  put(arrays, 'taxWeek', copy(F.taxWeek)); put(arrays, 'spendWeek', copy(F.spendWeek));
  put(arrays, 'works', w.fiscal?.works ? Uint8Array.from(w.fiscal.works) : undefined);
  if (F.spendWeek) {
    const nN = w.dims.nNations, nL = F.spendWeek.length / nN, k = LINE_IDS.indexOf('works');
    if (nL === LINE_IDS.length) { const a = f64(nN); for (let n = 0; n < nN; n++) a[n] = F.spendWeek[n * nL + k]; arrays.worksWeek = a; }
  }
  const pol = w.politics;
  put(arrays, 'voice', copy(pol?.clout)); put(arrays, 'mood', copy(pol?.mood)); put(arrays, 'law', copy(pol?.law));
  put(arrays, 'unrest', copy(pol?.unrest)); put(arrays, 'relations', copy(w.diplo?.rel));
  // P6
  const R = w.research;
  put(arrays, 'rpWeek', copy(R?.rate));
  if (R?.queue) {
    const nN = w.dims.nNations, a = new Int32Array(nN).fill(-1), left = f64(nN);
    for (let n = 0; n < nN; n++) {
      const tid = R.queue[n * (R.queue.length / nN)];     // seam-1: flat nN x 4 queue, head slot first
      if (tid == null || tid < 0) continue;
      a[n] = tid;
      const nT = t.techs?.rows?.length ?? 0;
      if (R.cost && R.prog) left[n] = Math.max(0, (R.cost[n * nT + tid] ?? 0) - (R.prog[n * nT + tid] ?? 0));
    }
    arrays.studying = a; if (R.cost && R.prog) arrays.studyLeft = left;
  }
  const V = w.verdict;
  put(arrays, 'standing', copy(V?.standing ?? w.progress?.standing));
  if (V?.weight) {   // verdict (N×6: weight, pros, welfare, knowledge, stability, destiny; P6 s.6.3) + U13 extras
    const nN = w.dims.nNations, a = f64(nN * 6);
    VERDICT_MEASURES.forEach((k, j) => { for (let n = 0; n < nN; n++) a[n * 6 + j] = V[k][n]; });
    arrays.verdict = a;
    put(arrays, 'verdictTotal', copy(V.total)); put(arrays, 'verdictRank', copy(V.rank));
    put(arrays, 'verdictGrade', copy(V.grade)); put(arrays, 'goal', copy(V.goal));
  }
  const PG = w.progress;
  if (PG) {
    put(arrays, 'archetype', copy(PG.archetype)); put(arrays, 'fork', copy(PG.fork)); put(arrays, 'marks', copy(PG.marks));
  }
  void nG;
}

// ---------------------------------------------------------------- ready.static (s.3.1)

const NATION_COLOURS = ['#c9a27a', '#8fb0cc', '#b994e0', '#8fae5a', '#e09a55', '#6fb6de', '#d8b45a', '#c8735a'];

/** grid(nS) -> generated geometry for maps without coordinates: states on a grid, nation blocks left to right. */
function gridGeometry(world) {
  const nS = world.dims.nStates, cols = Math.max(1, Math.ceil(Math.sqrt(nS * 1.6)));
  const out = [];
  for (let s = 0; s < nS; s++) out.push({ x: (s % cols) + 0.5, y: Math.floor(s / cols) + 0.5, generated: true });
  return out;
}

/** staticOf(sim) -> ready.static (ids, labels, geometry); never a number the sim changes (P9 R1). */
export function staticOf(sim) {
  const t = sim.tables, w = sim.world;
  const ids = (name) => (t[name]?.rows ?? []).map((r) => r.id);
  const lawGroups = [];
  for (const r of t.laws?.rows ?? []) if (r.group && !lawGroups.includes(r.group)) lawGroups.push(r.group);
  const stateIdx = (id) => (id == null ? -1 : t.states.index.get(id) ?? -1);
  const nations = t.nations?.rows ?? [];
  const states = t.states?.rows ?? [];
  const hasXY = states.length && states.every((r) => Number.isFinite(r.x) && Number.isFinite(r.y));
  return {
    ids: {
      states: ids('states'), nations: ids('nations'), goods: ids('goods'), services: listServices(t).map((r) => r.id),
      professions: ids('professions'), interests: ids('interest_groups'), techs: ids('techs'), lawGroups,
      buildingTypes: ids('buildings'), methods: ids('methods'),
    },
    goodsBase: t.goods.rows.map((r) => r.basePrice ?? 1),
    stateNation: Array.from(w.states.nation),
    legs: (t.legs?.rows ?? []).map((r) => ({ id: r.id, from: stateIdx(r.from), to: stateIdx(r.to) })),
    capital: nations.map((r) => stateIdx(r.capital)),
    nationColour: nations.map((r, n) => r.colour ?? NATION_COLOURS[n % NATION_COLOURS.length]),
    geometry: hasXY ? states.map((r) => ({ x: r.x, y: r.y, poly: r.poly ?? null })) : gridGeometry(w),
    regions: (t.overseas_regions?.rows ?? []).map((r) => r.id),
  };
}

// ---------------------------------------------------------------- month block (s.3.3)

/** healthOf(world, n) -> { health, cracks, capitalRatio, minCapital, badLoans12 } (s.8 M4, PROV). */
export function healthOf(world, n) {
  const B = world.banks;
  const capital = B.capital[n], deposits = B.deposits[n], loans = B.loans[n];
  const minCapital = BANK.MIN_CAPITAL * deposits;
  let badLoans12 = 0; for (let j = 0; j < 12; j++) badLoans12 += B.lossRing[n * 12 + j];
  let h;
  if (capital < 0) h = 0;
  else if ((B.freezeUntil[n] ?? 0) - world.week > 0) h = 1;
  else if (capital < minCapital) h = 2;
  else if (capital < BANK.YARDSTICK * loans || (B.room?.[n] ?? 0) < 0) h = 3;
  else h = 4;
  return { n, health: HEALTH_IDS[h], cracks: 4 - h, capitalRatio: loans > 0 ? capital / loans : null, minCapital, badLoans12 };
}

/** spreadOf(sim) -> { good: { max, min, median } } of gold-valued prices over states with a market (s.9.2). */
export function spreadOf(sim) {
  const w = sim.world, t = sim.tables, nS = w.dims.nStates, nG = w.dims.nGoods, m = w.markets;
  const out = {};
  for (let g = 0; g < nG; g++) {
    const v = [];
    for (let s = 0; s < nS; s++) {
      const i = s * nG + g;
      if (!(m.supply[i] + m.demand[i] > 0)) continue;
      v.push(m.price[i] * fxRate(w, w.states.nation[s], GOLD));
    }
    if (!v.length) continue;
    v.sort((a, b) => a - b);
    const k = v.length >> 1;
    out[t.goods.rows[g].id] = { max: v[v.length - 1], min: v[0], median: v.length % 2 ? v[k] : (v[k - 1] + v[k]) / 2 };
  }
  return out;
}

/** monthOf(sim, me) -> the month block (s.3.3): banks, bonds (own + held by own banks), sites, spread, invest.held. */
export function monthOf(sim, me = 0) {
  const w = sim.world, nN = w.dims.nNations;
  const banks = [];
  if (w.fin && w.banks) for (let n = 0; n < nN; n++) banks.push(healthOf(w, n));
  const bonds = (w.credit?.bonds ?? []).filter((b) => b.issuer === me || (b.holderType === 'bank' && b.holder === me))
    .map((b) => ({ id: b.id, issuer: b.issuer, kind: b.kind, face: b.face, rate: b.rate, start: b.start, term: b.term,
      holderType: b.holderType, holder: b.holder }));
  const sites = (w.sites ?? []).filter((s) => !s.done && !s.abandoned).map((s) => ({
    id: s.id, type: s.type, state: s.state, nation: s.nation, size: s.size,
    frac: s.crewWeeks > 0 ? s.workDone / s.crewWeeks : 1, weeks: s.weeks, age: s.age, stall: s.stall, stuck: s.stuck ?? 0,
    priority: s.priority ?? 0, want: { ...(s.want ?? {}) } }));
  // P10 owner rule 1: each building type's best expected return against the hurdle for our nation (investment.candidates)
  const types = typeReturns(w, sim.tables, me);
  return { banks, bonds, sites, spread: spreadOf(sim), invest: { held: (w.invest?.held ?? []).map((h) => (h ? { ...h, why: h.why ?? null } : null)), types } };
}

// ---------------------------------------------------------------- lists (s.3.4)

/** createListWatch() -> { next(sim) }: the lists that changed since the last call (first call: all), else null. */
export function createListWatch() {
  const last = { buildings: null, exceptions: null, overrides: null, cards: null };
  return {
    next(sim) {
      const w = sim.world;
      const now = {
        buildings: w.buildings.map((b) => ({ id: b.id, type: b.type, state: b.state, method: b.method })),
        exceptions: w.trade?.exceptions ?? [],
        overrides: w.trade?.overrides ?? [],
        cards: w.events?.cards ?? [],
      };
      let out = null;
      for (const k of Object.keys(now)) {
        const key = JSON.stringify(now[k]);
        if (key === last[k]) continue;
        last[k] = key;
        (out ??= {})[k] = JSON.parse(key);   // plain copy: never a live world object
      }
      return out;
    },
    reset() { for (const k of Object.keys(last)) last[k] = null; },
  };
}
