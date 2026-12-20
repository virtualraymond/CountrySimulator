// Snapshot builders (P9 U1; specs/P9-screens.md s.3). Read-only on the world: no writes, no rng, no alerts
// (the host drains world.alerts itself, ARCHITECTURE s.3). Every number a screen shows comes from here, from
// worker/detail.js or from an exported core helper called here (P9 R2).
//
//   buildSnapshot(sim, { reasons, timing, me }) -> snapshot (arrays are fresh typed arrays: transferable)
//   staticOf(sim)                               -> ready.static (s.3.1, once)
//   monthOf(sim, me)                            -> month block (s.3.3; month ends and ready)
//   createListWatch()                           -> { next(sim) -> lists | null } (s.3.4, only when changed)
//   tradeSnapshot(sim), financeSnapshot(sim)    -> the Phase 2 / 3 debug-panel sections (unchanged, moved from host.js)

import { movementRequired, lawInfo as govtLaws } from '../core/politics/laws.js';
import { OUT } from './protocol.js';
import { listServices, dateOf } from '../core/state.js';
import { priceLevel, serviceGoods, gdpGrowth } from '../core/stats/gdp.js';
import { techId } from '../core/pm.js';
import * as people from '../core/people.js';
import { packRoutes } from './protocol.js';
import { pinRail } from '../core/trade/rail.js';
import { MODE, MODE_IDS, legCapacity, ports as portInfo, portCapacity } from '../core/trade/legs.js';
import { PHASE_IDS, BANK, backed, bankRateOf, reservesValue } from '../core/finance/banks.js';
import { lendGrowth, climate, aiRateTarget, CB as CBK } from '../core/finance/centralbank.js';
import { fxRate, GOLD, LAW_CAPS } from '../core/trade/tariffs.js';
import { HOLDER } from '../core/money.js';
import { heldPrice } from '../core/finance/firms.js';
import { heldShares, treasuryFrac } from '../core/finance/shares.js';
import { HOOKS } from '../core/hooks.js';
import { offeredChoices } from '../core/events/cards.js';
import { enactView } from '../core/politics/enactevents.js';
import { blocCardView, imposeView } from './blocview.js';
import { blocOfActive } from '../core/politics/principles.js';
import { taxOpen } from '../core/research/gates.js';
import { innovationCapOf } from '../core/research/research.js';
import { quarterOf, duesOf, capacity, needPoints, taxUnitYield } from '../core/fiscal/taxes.js';
import { limitOf } from '../core/finance/bonds.js';
import { labourParams, stapleGood } from '../core/labour/params.js';
import { COL, NCOL_MONTH, POP as POP_P } from '../core/pop/params.js';
import { stateN as popStateN } from '../core/pop/state.js';
import { cityPeople } from '../core/pop/city.js';
import { operatingSignals, siteFill } from '../core/labour/market.js';
import { staffNumbers, typeReturns } from './explain/staff.js';
import { capOf, unempNation } from '../core/fiscal/budget.js';
import { odds, weeklyCost, cabinetVotes, stanceGains } from '../core/politics/campaigns.js';
import { lawInfo, lawRow, lawLocks } from '../core/politics/laws.js';
import { stance as igStance } from '../core/politics/groups.js';
import { G as IG_IDS, NLG, CAMPAIGN as CAMP, EVENTS as POL_EVENTS } from '../core/politics/consts.js';
import { gather } from '../core/politics/inputs.js';
import { saleOffer } from '../core/fiscal/statebuild.js';
import { offer as natOffer } from '../core/fiscal/nationalize.js';
import { fullSubsidyOf, subsidisedOf } from '../core/fiscal/levies.js';
import { LIMIT, levelLimit } from '../core/finance/investment.js';
import { arableUsed, hasArable } from '../core/map/land.js';
import { plotWorkers } from '../core/labour/plots.js';
import { stateStarvation } from '../core/pop/starve.js';

const HOLDER_NAME = Object.fromEntries(Object.entries(HOLDER).map(([k, v]) => [v, k.toLowerCase()]));
const NM = MODE_IDS.length;   // modes per leg in world.legs.used / full

/** Budget line order (P5-budget LINE; same list as tools/scenario.js LINE_IDS). */
export const LINE_IDS = Object.freeze(['admin', 'education', 'health', 'police', 'subsidies', 'infra', 'state_works',
  'relief', 'works', 'interest', 'repay', 'food_guarantee', 'export_subsidy', 'politics', 'buyout', 'bank_rescue', 'licences', 'embassies']);

/** Bank health words (s.8 M4), worst first; cracks = 4 - index. */
export const HEALTH_IDS = Object.freeze(['failing', 'rebuilding', 'weak', 'stretched', 'sound']);

// ---------------------------------------------------------------- Phase 2 / 3 debug sections (moved unchanged)

/**
 * Phase 2 trade section of a snapshot (plain values, cloned not transferred; read by the debug panels):
 *   legs[]   { i, modes: [{ m, used, cap, full }] (modes with capacity or use), closed }   (index = legs row)
 *   ports[]  { s, used, cap, full }                                                     (states with a port)
 *   routes[] { key, nation, good, src, dst (state index, or ~region: -1 - region), flow, target, order, bought,
 *              shipped (smoothed actual shipments a week; flow is what traders ask for), margin, landed, freight (per unit, dst money), modes (mode ids per step), blocked }
 *   nation   { cash, goldNet, tariffWeek, par }   (arrays per nation)
 */
export function tradeSnapshot(sim, compactRoutes = false) {
  const w = sim.world, t = sim.tables;
  if (!w.trade || !w.legs) return null;
  const L = w.legs, nLegs = t.legs?.rows.length ?? 0;
  const legs = [];
  // No railway changes while reading the legs. Validate the network once.
  const pin = nLegs > 0 && L.railOwn;
  const wasPinned = pin && pinRail(w, t, true);
  try {
    for (let l = 0; l < nLegs; l++) {
      const modes = [];
      for (const m of [MODE.ROAD, MODE.RIVER, MODE.CANAL, MODE.RAIL]) {
        const cap = legCapacity(w, t, l, m), used = L.used[l * NM + m];
        if (cap > 0 || used > 0) modes.push({ m: MODE_IDS[m], used, cap: Number.isFinite(cap) ? cap : null, full: L.full[l * NM + m] });
      }
      legs.push({ i: l, modes, closed: L.closed[l] });
    }
  } finally {
    if (pin && !wasPinned) pinRail(w, t, false);
  }
  // A snapshot cannot change any port. Validate the buildings once for the entire coastline.
  const ports = [], P = portInfo(w, t);
  for (let s = 0; s < w.dims.nStates; s++) {
    const cap = P.free && P.levels[s] > 0 ? Infinity : portCapacity(P.levels[s]);
    if (cap > 0 || L.portUsed[s] > 0) ports.push({ s, used: L.portUsed[s], cap, full: L.portFull[s] });
  }
  const routes = (compactRoutes ? packRoutes(w.trade.routes, MODE_IDS) : null) ?? w.trade.routes.map((r) => ({
    key: r.key, nation: r.nation, good: r.good, src: r.src, dst: r.dst, flow: r.flow, target: r.target, order: r.order,
    bought: r.bought, shipped: r.avg ?? 0, margin: r.margin, landed: r.landed, freight: r.freightUnit ?? 0,
    // night 3 (bible s.7 "freight per unit, tariff"): the duty a unit, buyer's money (tariffs.landedInto: tariff × border)
    tariffUnit: r.tariff > 0 && r.border > 0 ? r.tariff * r.border : 0,
    modes: Array.from(r.modes ?? [], (m) => MODE_IDS[m] ?? '?'), sea: r.sea ? 1 : 0, blocked: r.blocked ?? null,
  }));
  const N = w.nations;
  return { legs, ports, routes,
    nation: { tradeIn: Array.from(w.trade.weekIn ?? []), tradeOut: Array.from(w.trade.weekOut ?? []), goldNet: Array.from(N.goldNet ?? []), tariffWeek: Array.from(N.tariffWeek ?? []), par: Array.from(N.par ?? []) } };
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
/** solArray(w, H) -> the standard of living per group (people.solOf: wealth plus Health System effects); undefined without wl. */
function solArray(w, H) {
  if (!H?.wl) return undefined;
  const a = f64(H.wl.length);
  for (let g = 0; g < a.length; g++) a[g] = people.solOf(w, g);
  return a;
}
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
/**
 * campaignSnap(sim, me) -> per nation the running law campaign or null (the Laws screen's Campaign panel; it showed
 * "not yet" because nothing sent it): { lg, target, progress, start, unpaid, spent, stalled, W, p, q, cost } with the
 * odds (s.6.1) and the weekly cost (s.6.2) for the player's own campaign only. undefined without politics.
 */
/**
 * opponents(sim, n, c) -> the groups that lose stance from the campaign (s.6.3 targets of a concession or patronage):
 * [{ id, gain, conceded, patron, promise: { law, name } | null }]. promise = the law this group most wants that is not in
 * force (largest stance gap, outside the campaign's own group): what a concession would promise within 520 weeks.
 */
function opponents(sim, n, c) {
  const w = sim.world, t = sim.tables, P = w.politics, info = lawInfo(t), st = cabinetVotes(w, t, n, c.lg, c.target), out = [];
  for (let g = 0; g < IG_IDS.length; g++) {
    if (!(st[g] < 0)) continue;
    let promise = null, gap = 0;
    if (info) {
      for (let lg = 0; lg < NLG; lg++) {
        if (lg === c.lg) continue;
        const cur = P.law[n * NLG + lg], sc = igStance(w, t, n, g, lawRow(info, lg, cur));
        for (let k = 0; k < info.nSteps[lg]; k++) {
          if (k === cur) continue;
          const r = lawRow(info, lg, k), d = igStance(w, t, n, g, r) - sc;
          if (d > gap) { gap = d; promise = { law: info.ids[r], name: info.rows[r].name ?? info.ids[r] }; }
        }
      }
    }
    out.push({ id: IG_IDS[g], gain: st[g], conceded: c.conceded.includes(g), patron: c.patron.includes(g), promise });
  }
  return out;
}

/**
 * cardCosts(sim, card) -> { [choice]: £ } the treasury cost of an option where the code knows it (night 3, bible s.18
 * "[coin] −£200k"): L10 Garrison = GARRISON_WEEKS x the campaign weekly cost (politics/events.js). undefined otherwise.
 */
function cardCosts(sim, c) {
  if (c?.event !== 'L10') return undefined;
  try { return { A: POL_EVENTS.GARRISON_WEEKS * weeklyCost(sim.world, gather({ world: sim.world, tables: sim.tables }), c.nation) }; } catch { return undefined; }
}

function campaignSnap(sim, me) {
  const w = sim.world, P = w.politics;
  if (!P?.campaign) return undefined;
  return Array.from({ length: w.dims.nNations }, (_, n) => {
    const c = P.campaign[n];
    if (!c) return null;
    const out = { lg: c.lg, target: c.target, progress: c.progress, start: c.start, phase: c.phase ?? 0, setbacks: c.setbacks ?? 0, checks: c.checks ?? 0,
      next: c.next ?? null, last: c.last ?? null, phases: CAMP.PHASES, maxSetbacks: CAMP.SETBACKS, cooldown: CAMP.COOLDOWN, unpaid: c.unpaid ?? 0, spent: c.spent ?? 0, stalled: c.stalled ?? 0,
      mods: (c.mods ?? []).map((m) => ({ name: m.name, success: m.success ?? 0, speed: m.speed ?? 0 })), concededAny: (c.conceded?.length ?? 0) > 0, patronMult: CAMP.PATRON_MULT, promiseWeeks: CAMP.PROMISE_WEEKS };
    if (n === me) {
      out.movementRequired=!c.imposed && movementRequired(w,sim.tables,n,c.lg,c.target);
      try { const o = odds(w, sim.tables, n, c.lg, c.target, c); Object.assign(out, { W: o.W, S: o.S, pass: o.pass, adv: o.adv, stall: o.stall, debate: o.debate, win: o.win, interval: o.interval, speed: o.mSpeed }); } catch { /* odds need the politics tables */ }
      try { out.cost = weeklyCost(w, gather({ world: w, tables: sim.tables }), n); } catch { /* inputs not ready */ }
      try { out.opp = opponents(sim, n, c); } catch { /* laws tables absent */ }
    }
    return out;
  });
}

// The private Unity map requests only these read-only channels. Keep their
// numeric precision and ordering identical to the ordinary browser snapshot.
export function earthActivity(w, heads = people.stateSums(w).heads) {
  const nS = w.dims.nStates, B = w.buildings;
  const landscape = new Float32Array(nS * 7);
  for (let s = 0; s < nS; s++) landscape[s * 7] = heads[s];
  for (const b of B) {
    if (b.plot || !(b.built > 0)) continue;
    const i = b.state * 7;
    const category = b.type === 'port' ? 2 : /mine$/.test(b.type) ? 3 :
      /^(farm|stock|cottonp|sugarp|timbercamp|coffee|tea|vineyard)/.test(b.type) ? 1 :
      /^(construction|government_offices|fishery)/.test(b.type) ? 6 : 4;
    landscape[i + category] += b.levels ?? 0;
    if (category === 4) landscape[i + 5] += b.acct.made || 0;
  }
  return { landscape, atlasRails: Float64Array.from(w.legs?.railLevels ?? []),
    atlasPorts: Float64Array.from(w.legs?.portUsed ?? []) };
}

export function buildSnapshot(sim, { reasons = [], timing = {}, me = 0, compactRoutes = false } = {}) {
  const w = sim.world, t = sim.tables;
  const { nStates: nS, nNations: nN, nGoods: nG } = w.dims;
  const f = (a) => Float64Array.from(a);
  const B = w.buildings, nB = B.length;
  const bCap = f64(nB), bBuilt = f64(nB), bLevels = f64(nB), bRun = f64(nB), bCash = f64(nB), bProfit = f64(nB), bMade = f64(nB),
    bSold = f64(nB), bHeld = f64(nB), bShort = new Int8Array(nB);
  const bVintage = new Int32Array(nB), bArrears = f64(nB), bMissed = new Int32Array(nB), bMothballed = new Uint8Array(nB), bOutM = f64(nB), bStrike = new Uint8Array(nB),
    bClosed = new Uint8Array(nB), bDebt = f64(nB), bRevenue = f64(nB), bWages = f64(nB), bInputs = f64(nB),
    bInFactor = f64(nB), bOwn = new Uint8Array(nB), bBank = new Uint8Array(nB), bBankPrice = f64(nB), bBankDebt = f64(nB), bShareN = new Uint8Array(nB), bStatePct = f64(nB);   // bBank: held by the bank (price: what it sells for)   // bOwn: 0 private owners, 1 the state, 2 a foreign owner (UI rework: owner bar)
  const bWage = f64(nB).fill(NaN), bEmp = f64(nB).fill(NaN), bNeed = f64(nB).fill(NaN), bMargin = f64(nB).fill(NaN), bReserve = f64(nB).fill(NaN);
  const p10 = !!w.labour?.p10;
  const debtOf = loansByBuilding(w);
  // bMax: the most levels the building may reach under its level limit (deposit, land slot net of the state's other
  // buildings on it, harbour), as Victoria 3's 'levels / max'; -1 when unlimited.
  const bMax = f64(nB).fill(-1), slotUse = new Map(), slotKey = (b) => (LIMIT[b.type]?.[0] === 'slot' && !b.plot ? `${b.state}|${LIMIT[b.type][1]}` : null);
  for (const b of B) { const k = slotKey(b); if (k) slotUse.set(k, (slotUse.get(k) ?? 0) + b.capacity); }
  for (let i = 0; i < nB; i++) {
    const b = B[i];
    if (!b.plot) { const lim = levelLimit(t, b), k = slotKey(b); if (Number.isFinite(lim)) bMax[i] = k ? Math.max(0, lim - (slotUse.get(k) - b.capacity)) : lim; }
    bCap[i] = b.capacity; bBuilt[i] = b.built; bLevels[i] = b.levels ?? 0; bRun[i] = b.run; bCash[i] = b.cash;
    bProfit[i] = b.acct.profit; bMade[i] = b.acct.made; bSold[i] = b.acct.sold; bShort[i] = b.short ? 1 : 0;
    let h = 0; for (const q of Object.values(b.held)) h += q; bHeld[i] = h;
    bVintage[i] = b.vintage ?? -1; bArrears[i] = b.arrearsWeek ?? 0; bMissed[i] = b.missedMonths ?? 0;
    bOutM[i] = HOOKS.outMult(w, b.state, i);   // night 3: politics output multiplier (unrest, strikes, laws, events)
    bStrike[i] = (w.politics?.strikes ?? []).some((x) => x.state === b.state && x.until > w.week) && bOutM[i] === 0 ? 1 : 0;
    bMothballed[i] = b.mothballed ? 1 : 0; bClosed[i] = b.closed ? 1 : 0; bDebt[i] = debtOf.get(i) ?? 0;
    bRevenue[i] = b.acct.revenue ?? 0; bWages[i] = b.acct.wages ?? 0; bInputs[i] = b.acct.inputs ?? 0;
    bOwn[i] = b.ownerType === HOLDER.TREASURY ? 1 : b.ownerNation != null && b.ownerNation !== w.states.nation[b.state] ? 2 : 0;
    bInFactor[i] = b.inFactor ?? 1;   // input factor (production.inputFactor): the label shows run x this, as the buse breakdown
    bShareN[i] = b.plot ? 0 : Math.max(1, b.shares?.length ?? 1); bStatePct[i] = b.plot ? 0 : treasuryFrac(b);   // Raymond, 18 Dec 2026: shares of a building (detail has the list)
    if ((b.bankHeld || heldShares(b).length) && !b.closed) { bBank[i] = 1; try { const hp = heldPrice(w, t, i); bBankPrice[i] = hp.price; bBankDebt[i] = hp.debt; } catch { /* no price tables */ } }
    if (p10 && !b.plot && Array.isArray(b.emp)) {
      // Only margin and reserve are displayed. Wage pressure would scan
      // each employee group's 99 price levels for no reader.
      const n = staffNumbers(w, t, b), sg = operatingSignals(w, b);
      bWage[i] = b.wage; bEmp[i] = n.E; bNeed[i] = n.need; bMargin[i] = sg.m; bReserve[i] = sg.res;
    }
  }
  const m = w.markets, sv = w.services;
  const households = people.stateSums(w);
  const arrays = {
    ...(m.base ? { goodsLocalBase: f(m.base) } : {}),
    ...(m.sellOrd ? { sellOrd: f(m.sellOrd) } : {}),   // sell orders: the sellers' normal weekly output (the building page's price forecast)
    price: f(m.price), lastPrice: f(m.lastPrice), band: Int8Array.from(m.band), supply: f(m.supply), demand: f(m.demand),
    fill: f(m.fill), stock: f(w.stocks.qty), store: f(w.stocks.store), ...(w.stocks.inQty ? { inStock: f(w.stocks.inQty) } : {}), made: f(w.flows.made), spoiled: f(w.flows.spoiled),
    sPrice: f(sv.price), sLastPrice: f(sv.lastPrice), sBase: f(sv.base), sBand: Int8Array.from(sv.band),
    sSupply: f(sv.supply), sDemand: f(sv.demand), sFill: f(sv.fill),
    hhCash: f(households.cash),   // per state: the sum of its household groups (wave 0)
    ownersCash: f(w.nations.ownersCash), treasury: f(w.nations.treasury),
    econ: Int8Array.from(w.nations.econ),
    bCap, bBuilt, bLevels, bMax, bRun, bCash, bProfit, bMade, bSold, bHeld, bShort,
    bVintage, bArrears, bMissed, bMothballed, bOutM, bStrike, bClosed, bDebt, bRevenue, bWages, bInputs, bInFactor, bOwn, bBank, bBankPrice, bBankDebt, bShareN, bStatePct,
  };
  // Earth scene quantities per state. Render only completed sites, with smoke from actual output.
  if (t.states.rows[0]?.rings) {
    Object.assign(arrays, earthActivity(w, households.heads));
  }
  if (p10) Object.assign(arrays, { bWage, bEmp, bNeed, bMargin, bReserve });
  {   // construction paid this week per nation, government and private sites (the construction queue's Goods for Construction chart)
    const conGov = new Float32Array(w.dims.nNations), conPriv = new Float32Array(w.dims.nNations);
    for (const site of w.invest?.constructionReceipts ?? w.sites ?? []) {
      const n = w.states.nation[site.state];
      if (!(n >= 0) || site.done || site.abandoned || !(site.payLast > 0)) continue;
      (site.ownerType === HOLDER.TREASURY && site.purpose === 'state' ? conGov : conPriv)[n] += site.payLast;
    }
    Object.assign(arrays, { conGov, conPriv });
  }
  {   // GDP a week per state, as Victoria 3 (concept_gdp_desc: production at market price less the goods used as inputs) and outputYear: the State screen's GDP and its 52-week ring
    const so = f64(nS); for (let i = 0; i < nB; i++) so[B[i].state] += bRevenue[i] - bInputs[i]; arrays.sOutput = so;
  }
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
  // national price level (1 = normal 1836 prices; core/stats/gdp.js priceLevel) and GDP growth a year: real (prices taken
  // out), in money, and the price change over the same span (NaN before a quarter of records)
  {
    const svc = serviceGoods(t), lvl = new Float64Array(nN), gReal = new Float64Array(nN), gNom = new Float64Array(nN), gPx = new Float64Array(nN);
    for (let n = 0; n < nN; n++) {
      lvl[n] = priceLevel(w, t, n, svc);
      const g = gdpGrowth(w, n, lvl[n]);
      gNom[n] = g ? g.nominal : NaN; gReal[n] = g?.real ?? NaN; gPx[n] = g?.prices ?? NaN;
    }
    arrays.priceLevel = lvl; arrays.gdpReal = gReal; arrays.gdpNominal = gNom; arrays.gdpPrices = gPx;
  }
  // Debt tab (night 3): the default spell (1 while in it; no bond sells, spending capped at revenue), its first week, and the
  // hard credit limit (bonds.limitOf), per nation; absent on worlds without the bond book
  if (w.nations?.spell?.length === w.dims.nNations) {
    const nN = w.dims.nNations, sp = f64(nN), sw = f64(nN), lim = f64(nN);
    for (let n = 0; n < nN; n++) { sp[n] = w.nations.spell[n]; sw[n] = w.nations.spellWeek?.[n] ?? -1; lim[n] = limitOf(w, n); }
    arrays.spell = sp; arrays.spellWeek = sw; arrays.creditLimit = lim;
  }
  // Overseas screen (bible s.8.1 "purse of bullion with ▲▼"): each region's purse (world gold units, not par-scaled),
  // so the history ring can give the change; absent on maps without overseas regions
  if (w.continent?.overseas?.purse?.length) arrays.osPurse = copy(w.continent.overseas.purse);
  if (w.continent?.overseas?.price?.length) arrays.osPrice = copy(w.continent.overseas.price);   // region x good, gold (history: price charts)
  const cb = w.central;
  if (cb) {
    arrays.cbOn = Uint8Array.from(cb.on); arrays.rateTarget = copy(cb.rateTarget); arrays.limitFactor = copy(cb.limitFactor);
    arrays.lolrLent = copy(cb.lent); arrays.cbGold = copy(cb.gold);
    arrays.card = Int8Array.from(cb.card);
    // s.14 "rule of thumb": the rate the bank desk would aim for this month (the AI target from the credit climate),
    // the same rule centralbank.weekly applies when the player has not set the rate by hand
    arrays.rateRule = cb.rateRule ? copy(cb.rateRule) : Float64Array.from({ length: w.dims.nNations }, (_, n) => {
      const un = w.labour ? people.unemployment(w, n) : null;
      const clim = climate({ lendGrowth: lendGrowth(w, n), unemployment: un, conf: w.banks?.conf?.[n] ?? 60 });
      return Math.min(CBK.RATE_MAX, Math.max(CBK.RATE_MIN, aiRateTarget(cb.rate[n], CBK.RATE_START, clim)));
    });
  }
  const N = w.nations;
  put(arrays, 'debt', copy(N.debt)); put(arrays, 'revenueYear', copy(N.revenueYear)); put(arrays, 'outputYear', copy(N.outputYear));
  put(arrays, 'gdpGold', Float64Array.from({ length: w.dims.nNations }, (_, n) => (N.outputYear?.[n] ?? 0) * fxRate(w, n, GOLD)));   // outputYear in gold: the one money nations are compared in (diplomacy.monthEnd hegemon)
  put(arrays, 'premium', copy(N.premium)); put(arrays, 'serviceYear', copy(N.serviceYear));
  put(arrays, 'par', copy(N.par)); put(arrays, 'standard', copy(N.standard)); put(arrays, 'banking', copy(N.banking));
  put(arrays, 'goldNet', copy(N.goldNet)); put(arrays, 'tech', copy(N.tech));
  put(arrays, 'tariffWeek', copy(N.tariffWeek)); put(arrays, 'subsidyWeek', copy(N.subsidyWeek));
  put(arrays, 'tariffLaw', copy(N.tariffLevel)); put(arrays, 'dutyImp', copy(N.dutyImp)); put(arrays, 'dutyExp', copy(N.dutyExp));
  put(arrays, 'treasuryOut', copy(w.flows.treasuryOut));
  put(arrays, 'treasuryDepositLoss', copy(w.flows.treasuryDepositLoss));
  reserved(arrays, sim);
  const alerts = w.alerts.splice(0);   // the host's drain (ARCHITECTURE s.3; alerts are outside hashWorld)
  return {
    type: OUT.SNAPSHOT,
    government: governmentView(w,sim.tables,me),
    week: w.week,
    date: dateOf(w.week, w.startYear),
    me,
    principles: { ...(blocOfActive(w, me)?.principles ?? {}) },   // the player's active Trade League principles { group: level } (methods they open: kit/known.js)
    arrays,
    cont: { contRate: w.continent?.rate ?? null, crisisCount: w.continent?.crisis?.count ?? 0,
      over: w.progress?.over ? { ...w.progress.over } : null, verdictFinal: w.verdict?.final ?? 0,
      endLine: w.verdict?.endLine ?? '', setup: w.setup ? { ...w.setup } : null,
      aiOn: w.ai ? 1 : 0 },   // night 3: rival AI is running (the tutorial's Phase 7 need; reasons of kind 'ai' are empty at week 0 and after a load)
    alerts,
    reasons,
    timing,
    campaign: campaignSnap(sim, me),
    trade: tradeSnapshot(sim, compactRoutes),
    finance: financeSnapshot(sim),
    coming: comingOf(w, me),
  };
}

/** comingOf(w, me) -> [{ type, state, size }] levels the nation has coming, by building type and state: sites under construction
 *  (method switches excluded) plus orders waiting in the government construction queue. Victoria 3's "queued" number on a
 *  building picture; weekly, so an order shows the week it is taken in. */
function comingOf(w, me) {
  const by = new Map();
  const add = (type, state, size) => {
    if (!(size > 0)) return;
    const k = `${type}|${state}`, r = by.get(k);
    if (r) r.size += size; else by.set(k, { type, state, size });
  };
  for (const s of w.sites ?? []) if (!s.done && !s.abandoned && !s.retool && s.nation === me) add(s.type, s.state, s.size);
  for (const q of w.fiscal?.queue ?? []) if (!(q.leg >= 0) && q.nation === me) add(q.type, q.state, q.size);
  return [...by.values()];
}

/**
 * strataBooks(arrays, w, t): this week's household books per nation x profession, for the Population strata columns:
 * npInc income (the Gentry's plot dues included: households.incomeLast holds only the owners' draw), npTax[.. x 5] taxes by TAX index, npBuy / npBuyK spending per good / service, npPx / npPxK the
 * spend-weighted price ÷ local base of each (0: not bought or no base); ownTax[n] the upper-band income tax the owners' pool paid. Display only.
 */
function strataBooks(arrays, w, t) {
  const H = w.households;
  if (!H?.heads || !H.incomeLast) return;
  const nS = w.dims.nStates, nN = w.dims.nNations, nG = w.dims.nGoods, nP = H.heads.length / nS;
  const nK = H.buyK ? H.buyK.length / H.heads.length : 0, NP = nN * nP;
  const inc = f64(NP), tax = f64(NP * 5), buy = f64(NP * nG), px = f64(NP * nG), buyK = f64(NP * nK), pxK = f64(NP * nK);
  const M = w.markets, Sv = w.services, ge = t.methods ? labourParams(t).ge : -1, dues = ge >= 0 ? duesOf(w) : null;
  for (let s = 0; s < nS; s++) {
    const n = w.states.nation[s];
    if (n < 0) continue;
    for (let p = 0; p < nP; p++) {
      const g = s * nP + p, o = n * nP + p;
      inc[o] += H.incomeLast[g] || 0;
      if (p === ge && dues) inc[o] += dues[s];
      if (H.taxG) for (let k = 0; k < 5; k++) tax[o * 5 + k] += H.taxG[g * 5 + k];
      if (H.buyG) for (let j = 0; j < nG; j++) {
        const c = H.buyG[g * nG + j]; if (!(c > 0)) continue;
        const b = M.base ? M.base[s * nG + j] : (t.goods.rows[j].basePrice ?? 1);
        buy[o * nG + j] += c; if (b > 0) px[o * nG + j] += c * M.pe[s * nG + j] / b;
      }
      if (H.buyK) for (let k = 0; k < nK; k++) {
        const c = H.buyK[g * nK + k]; if (!(c > 0)) continue;
        const b = Sv?.base?.[s * nK + k];
        buyK[o * nK + k] += c; if (b > 0) pxK[o * nK + k] += c * Sv.pe[s * nK + k] / b;
      }
    }
  }
  for (let i = 0; i < px.length; i++) px[i] = buy[i] > 0 ? px[i] / buy[i] : 0;
  for (let i = 0; i < pxK.length; i++) pxK[i] = buyK[i] > 0 ? pxK[i] / buyK[i] : 0;
  Object.assign(arrays, { npInc: inc, npTax: tax, npBuy: buy, npPx: px, npBuyK: buyK, npPxK: pxK });
  if (H.ownTax) arrays.ownTax = copy(H.ownTax);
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
  if (H?.labour) {   // bible s.12 "Leaving the land": staff in Land buildings (farms, plantations, timber, fish) + family plots, ÷ labour force, per nation
    const nN = w.dims.nNations, farm = f64(nN), all = f64(nN), land = new Set();
    for (const r of t.buildings?.rows ?? []) if (/^Land\b/.test(r.group ?? '')) land.add(r.id);
    for (let s = 0; s < nS; s++) { const n = w.states.nation[s]; if (n >= 0) { all[n] += Math.max(0, H.labour[s]); farm[n] += H.onPlotS?.[s] ?? 0; } }
    for (const b of w.buildings) {
      if (b.plot || b.closed || !land.has(b.type) || !Array.isArray(b.emp)) continue;
      const n = w.states.nation[b.state];
      if (n >= 0) for (const e of b.emp) farm[n] += e;
    }
    const a = f64(nN);
    for (let n = 0; n < nN; n++) a[n] = all[n] > 0 ? farm[n] / all[n] : NaN;
    arrays.farmShare = a;
  }
  put(arrays, 'pOnPlot', copy(H?.onPlot));     // P10 s.8: su of each group on the state's family plot
  put(arrays, 'onPlot', copy(H?.onPlotS));     // P10 s.8: Σ per state (shown beside jobless)
  if (L?.plotP0) {   // arable land as in V3 (core/map/land.js): levels held by agriculture, peasant plot jobs (su) and their workers
    const u = f64(nS).fill(NaN), pj = f64(nS), pw = f64(nS);
    // arableUsed needs only local records, in their original summation order.
    const local = Array.from({ length: nS }, () => ({ buildings: [], sites: [] }));
    for (const b of w.buildings) local[b.state]?.buildings.push(b);
    for (const site of w.sites ?? []) local[site.state]?.sites.push(site);
    for (let s = 0; s < nS; s++) {
      if (hasArable(t, s)) u[s] = arableUsed(local[s], s);
      pj[s] = L.plotP0[s]; pw[s] = H?.rural?.[s] ? plotWorkers(w, t, s, L.coOwnS?.[s] ?? 0) : 0;
    }
    arrays.arableUsed = u; arrays.plotJobs = pj; arrays.plotWork = pw;
  }
  put(arrays, 'pFed', copy(H?.foodFill));      // night 3, bible s.12 'share of needs met': staple needs met (plot food + bought ÷ ration)
  put(arrays, 'pWl', solArray(w, H));             // P10 s.7: living-standard level 0..99 per group
  put(arrays, 'pWage', copy(L?.wage));
  if (L?.wage && H?.cpi) {
    const nP = L.wage.length / nS, a = f64(L.wage.length);
    for (let s = 0; s < nS; s++) for (let p = 0; p < nP; p++) a[s * nP + p] = H.cpi[s] > 0 ? L.wage[s * nP + p] / H.cpi[s] : 0;
    arrays.pRealWage = a;
  }
  put(arrays, 'pLiving', copy(H?.level));
  put(arrays, 'pLiteracy', copy(P?.lit));
  strataBooks(arrays, w, t);
  if (L?.openProd) { const a = f64(L.openProd.length); for (let i = 0; i < a.length; i++) a[i] = L.vacant ? L.vacant[i] : L.openProd[i] * (1 - (L.fillProd?.[i] ?? 1)); arrays.pOpen = a; }   // posts asked for and not filled (openProd = every post a building could hold)
  // P4 S
  put(arrays, 'jobless', copy(H?.jobless));
  put(arrays, 'labour', copy(H?.labour));   // per state: the labour force the unemployment rate divides by (core/fiscal/budget.js unemp)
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
    // 1 where the state hit its monthly move-out limit at the last month end (core/pop/migration.js run; outNoted holds the scale when capped)
    if (P.outNoted?.length === nS) {
      const capped = new Uint8Array(nS);
      for (let s = 0; s < nS; s++) capped[s] = P.outNoted[s] < 1 ? 1 : 0;
      arrays.outCapped = capped;
    }
  }
  if (P) { const a = f64(nS); for (let s = 0; s < nS; s++) a[s] = cityPeople(w, t, s); arrays.cityShare = a; }   // the town rule of core/pop/city.js (people.cityShare counts rent payers)
  put(arrays, 'housing', copy(P?.places));
  // night 3 (bible s.13 age bands, slum share): per state, people (thousands) aged child / work / old, and slum dwellers
  if (P?.n && P?.slum) {
    const nPp = t.professions?.rows?.length ?? 0;
    if (nPp && P.n.length === nS * nPp * 3) {
      const ages = f64(nS * 3), slum = f64(nS);
      for (let s = 0; s < nS; s++) for (let p = 0; p < nPp; p++) {
        const g = s * nPp + p;
        for (let a = 0; a < 3; a++) ages[s * 3 + a] += P.n[g * 3 + a];
        slum[s] += P.slum[g];
      }
      Object.assign(arrays, { ageS: ages, slumS: slum });
    }
  }
  // famine status (Victoria 3 food security, pop/starve.js): per state starveS = share of its people in starving groups (households.fE
  // under 40%), severeS = share in severely starving groups (under 20%), famineS = 0/1 the state is in famine (pop.famState)
  if (P && w.households?.heads) {
    const starveS = f64(nS), severeS = f64(nS), famineS = f64(nS);
    for (let s = 0; s < nS; s++) {
      const st = stateStarvation(w, s);
      if (st.heads > 0) { starveS[s] = st.starving / st.heads; severeS[s] = st.severe / st.heads; }
      famineS[s] = P.famState?.[s] ? 1 : 0;
    }
    Object.assign(arrays, { starveS, severeS, famineS });
  }
  if (P) {   // rent = the lodging service price
    const k = listServices(t).findIndex((r) => r.id === 'lodging'), nK = listServices(t).length;
    if (k >= 0) { const a = f64(nS); for (let s = 0; s < nS; s++) a[s] = w.services.price[s * nK + k]; arrays.rent = a; }
  }
  // P5
  const F = w.flows;
  put(arrays, 'taxWeek', copy(F.taxWeek)); put(arrays, 'spendWeek', copy(F.spendWeek));
  put(arrays, 'mintWeek', copy(F.mintWeek));
  put(arrays, 'levyWeek', copy(F.levyWeek));   // stamp duties and licence fees collected this week, per nation: revenue beside the taxes
  // Budget States tab (core/fiscal stateBook, bookSpend s): taxes paid, tax waste, uncollected and spending by state this week;
  // the collection rate and its tax-office points against the need points of the taxes on, by state
  put(arrays, 'taxState', copy(F.taxState)); put(arrays, 'wasteState', copy(F.wasteState)); put(arrays, 'owedState', copy(F.owedState));
  put(arrays, 'spendState', copy(F.spendState));
  if (w.fiscal?.collect) {
    const nS = w.dims.nStates, cap = f64(nS), need = f64(nS);
    for (let s = 0; s < nS; s++) { const n = w.states.nation[s]; if (n < 0) continue; cap[s] = capacity(w, t, s); need[s] = needPoints(w, n, s); }
    Object.assign(arrays, { collect: copy(w.fiscal.collect), collectCap: cap, collectNeed: need });
  }   // minting this week (core/fiscal mintWeekly)
  put(arrays, 'works', w.fiscal?.works ? Uint8Array.from(w.fiscal.works) : undefined);
  // Budget controls: which taxes are on, their rates (n x 5, TAX_IDS order), spending levels (n x 11, LINE_IDS order),
  // the level cap by law and the forced-budget flag (n)
  if (w.fiscal) {
    const Fi = w.fiscal, nN = w.dims.nNations;
    put(arrays, 'taxOn', Fi.on ? Uint8Array.from(Fi.on) : undefined);
    // night 3: which taxes may be switched on (their technology known; set_tax_on rejects 'locked' otherwise)
    if (Fi.on) { const o = new Uint8Array(nN * 5); for (let n = 0; n < nN; n++) for (let k = 0; k < 5; k++) o[n * 5 + k] = taxOpen(w, t, n, k) ? 1 : 0; arrays.taxOpen = o; }
    put(arrays, 'taxRate', copy(Fi.rate)); put(arrays, 'spendLevel', copy(Fi.level));
    // night 3 (bible s.9.1 "a timer shows when the next change is allowed"): taxQ[n * nT + t] = 1 when the tax was changed
    // taxUnit[n * 5 + t]: what one more whole unit of the rate would bring in a week (NaN: not weekly), for the Budget banner's suggested rate
    { const u = new Float64Array(nN * 5).fill(NaN); for (let n = 0; n < nN; n++) for (let k = 0; k < 5; k++) u[n * 5 + k] = taxUnitYield(w, t, n, k); arrays.taxUnit = u; }
    // this quarter (set_tax / set_tax_on reject 'quarter'), and the weeks until the next quarter opens
    if (Fi.lastQ) {
      const nT = Fi.lastQ.length / nN, q = quarterOf(w, w.week + 1), a = new Uint8Array(Fi.lastQ.length);
      for (let i = 0; i < a.length; i++) a[i] = Fi.lastQ[i] === q ? 1 : 0;
      arrays.taxQ = a;
      let k = 1; while (k < 20 && quarterOf(w, w.week + 1 + k) === q) k++;
      arrays.taxQWeeks = f64(nN).fill(k);   // the same for every nation (one calendar)
      if (w.ai) arrays.autoBudget = w.ai.autoBudget ? Uint8Array.from(w.ai.autoBudget) : new Uint8Array(nN);   // bible s.9.1 set_auto_budget
      void nT;
    }
    if (Fi.band) put(arrays, 'taxBand', copy(Fi.band));
    if (Fi.duty) put(arrays, 'dutyRate', copy(Fi.duty));   // n x goods, consumption duty rates (set_duty)
    if (Fi.pace) put(arrays, 'repayPace', copy(Fi.pace));   // bible s.9.2 repayment pace (set_repay)
    const cap = f64(nN), forced = new Uint8Array(nN);
    for (let n = 0; n < nN; n++) { try { cap[n] = capOf(w, n); } catch { cap[n] = NaN; } forced[n] = Fi.forced?.[n] ? 1 : 0; }
    if (Fi.uOverride) { const u = f64(nN); for (let n = 0; n < nN; n++) { try { u[n] = unempNation(w, n); } catch { u[n] = NaN; } } arrays.joblessRate = u; }   // bible s.2 top bar jobless %
    arrays.spendCap = cap; arrays.forcedBudget = forced;
  }
  if (F.spendWeek) {
    const nN = w.dims.nNations, nL = F.spendWeek.length / nN, k = LINE_IDS.indexOf('works');
    if (nL === LINE_IDS.length) { const a = f64(nN); for (let n = 0; n < nN; n++) a[n] = F.spendWeek[n * nL + k]; arrays.worksWeek = a; }
  }
  const pol = w.politics;
  for (const key of ['cabinet','rank','party','votes','election','campaigning','momentum','governance','insurrection','confidence','reliefNow','impositionBonus','headGroup','taxPressure','legitimacy','freeReform','approval','supporters'])
    put(arrays, key, copy(pol?.[key]));
  put(arrays, 'voice', copy(pol?.clout)); put(arrays, 'lean', copy(pol?.lean));   // lean: nation x profession x interest, % (yearly, s.5.1)
  put(arrays, 'mood', copy(pol?.mood)); put(arrays, 'law', copy(pol?.law));
  put(arrays, 'policeRelief', copy(pol?.policeRelief));
  put(arrays, 'unrest', copy(pol?.unrest)); put(arrays, 'relations', copy(w.diplo?.rel));
  put(arrays, 'loyal', copy(pol?.loyal)); put(arrays, 'ruling', copy(pol?.ruling));   // loyal: state loyalist share; ruling: nation -> group leading the government
  // Radicals and Loyalists screen: radG / loyG radical and loyalist share of each group (state x profession); gainR / gainL
  // last month's gains by source per state, turmoil points (core/politics/unrest.js SRC_R / SRC_L)
  put(arrays, 'radG', copy(pol?.rad)); put(arrays, 'loyG', copy(pol?.loy)); put(arrays, 'gainR', copy(pol?.gainR)); put(arrays, 'gainL', copy(pol?.gainL));
  if (pol?.historyStart != null) {
    put(arrays, 'moodHistory', copy(pol.moodHistory));
    put(arrays, 'moodStart', new Uint32Array([pol.historyStart]));
    put(arrays, 'monthHeads', copy(pol.monthHeads));
    if (pol.months) put(arrays, 'expectedSol', copy(pol.expected));
  }
  if (pol?.lockUntil) {
    const locks = lawLocks(w, sim.tables), a = f64(locks.length);
    for (let i = 0; i < a.length; i++) a[i] = Math.max(0, locks[i] - w.week);
    arrays.lawLock = a;
  }
  // P6
  const R = w.research;
  put(arrays, 'rpWeek', copy(R?.rate));
  if (R) { const c = f64(w.dims.nNations); for (let n = 0; n < c.length; n++) c[n] = innovationCapOf(w, n); arrays.rpCap = c; }   // V3 cap: 50 + 150 x literacy + Advanced research
  if (R) arrays.autoMethods = R.autoPM ? Uint8Array.from(R.autoPM) : new Uint8Array(w.dims.nNations);   // setAutoMethods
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

function governmentView(world,tables,n) {
  const P=world.politics;
  if (!P?.cabinet?.[n]) return null;
  const info=govtLaws(tables), blocked=[];
  if (P.legitimacy[n]<25 && info) for (let i=0;i<info.nL;i++) {
    if (movementRequired(world,tables,n,info.lgOf[i],info.stepOf[i])) blocked.push(info.ids[i]);
  }
  // Unfiltered stance changes let the government screen compare a draft cabinet.
  const votes={};
  if (info) for (let i=0;i<info.nL;i++) {
    const lg=info.lgOf[i], target=info.stepOf[i];
    if (P.law[n*NLG+lg]!==target) votes[info.ids[i]]=Array.from(stanceGains(world,tables,n,lg,target));
  }
  // Loyalty is counted in thousands, weighted by local group membership.
  const allegiance=IG_IDS.map(id=>({id,people:0,rad:0,loy:0}));
  const heads=world.households.heads, np=heads.length/world.dims.nStates;
  if (P.memberShares) for (let s=0;s<world.dims.nStates;s++) if (world.states.nation[s]===n)
    for (let p=0;p<np;p++) {
      const i=s*np+p;
      for (let g=0;g<IG_IDS.length;g++) {
        const h=heads[i]*P.memberShares[i*IG_IDS.length+g], a=allegiance[g];
        a.people+=h; a.rad+=h*P.rad[i]; a.loy+=h*P.loy[i];
      }
    }
  return {nation:n,ruler:P.rulers?.[n],positions:P.ideology?.[n],blocked,votes,
    allegiance:P.memberShares ? allegiance : null};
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
    geometry: hasXY ? states.map((r) => ({ x: r.x, y: r.y, poly: r.poly ?? null, ...(r.rings ? { rings: r.rings } : {}) })) : gridGeometry(w),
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
      holderType: b.holderType, holder: b.holder, purpose: b.purpose ?? null }));
  const sites = (w.sites ?? []).filter((s) => !s.done && !s.abandoned).map((s) => ({
    id: s.id, type: s.type, state: s.state, nation: s.nation, size: s.size,
    frac: s.crewWeeks > 0 ? s.workDone / s.crewWeeks : 1, weeks: s.weeks, age: s.age, stall: s.stall, stuck: s.stuck ?? 0,
    priority: s.priority ?? 0, want: { ...(s.want ?? {}) },
    cp: { bought: s.cpLast ?? 0, own: s.ownLast ?? 0 },   // construction points this week: from the sector / by the site's own crews
    // night 3: a state works site (paid from the treasury's works funding), so an idle one can say why
    pub: s.ownerType === HOLDER.TREASURY && s.purpose === 'state' ? 1 : 0,
    crew: w.labour ? siteFill(w, sim.tables, s.state) : 1 }));   // share of building crews the state's labour market fills
  // P10 owner rule 1: each building type's best expected return against the hurdle for our nation (investment.candidates)
  // Preview prices precede this week's freight and market changes. A
  // separate cache key prevents a reload from seeding the live AI forecast.
  const types = typeReturns({ ...w }, sim.tables, me);
  return { banks, bonds, sites, spread: spreadOf(sim), invest: { held: (w.invest?.held ?? []).map((h) => (h ? { ...h, why: h.why ?? null } : null)), types } };
}

// ---------------------------------------------------------------- lists (s.3.4)

/** switchesOf(world) -> Map(building index -> { to, got }): method switches waiting for their equipment (a live retool site,
 *  core/finance/investment.js startRetool). to = the mix ordered; got = the share of the equipment bill delivered, to 5%
 *  (so the list is re-sent only when it moves). The building keeps its old method until all of it is in. */
export function switchesOf(world) {
  const out = new Map();
  for (const site of world.sites ?? []) {
    if (!site.retool || site.done || site.abandoned) continue;
    let need = 0, got = 0;
    for (const id of Object.keys(site.mat ?? {})) { const q = site.mat[id] ?? 0; need += q; got += Math.min(q, site.got?.[id] ?? 0); }   // the bill lives on the site (startSite), not on site.retool
    out.set(site.retool.b, { to: site.retool.method, got: need > 0 ? Math.floor(got / need * 20) / 20 : 1 });
  }
  return out;
}

/** createListWatch() -> { next(sim) }: the lists that changed since the last call (first call: all), else null. */
export function createListWatch() {
  const last = { buildings: null, exceptions: null, overrides: null, cards: null, subsidies: null, tariffs: null, impose: null };
  return {
    next(sim) {
      const w = sim.world;
      const now = {
        buildings: (() => { const sw = switchesOf(w); return w.buildings.map((b, i) => ({ id: b.id, type: b.type, state: b.state, method: b.method, technique: techId(sim.tables, b.method), ...(b.into != null ? { into: b.into } : {}), ...(subsidisedOf(w, w.states.nation[b.state], b) ? { sub: 1 } : {}), sale: saleOffer(w, sim.tables, b, w.states.nation[b.state]), nat: natOffer(w, sim.tables, b, w.states.nation[b.state]), ...sw.get(i) })); })(),   // method = the whole method id (core/pm.js methodRow reads it); technique = its technique, what the lists group by
        exceptions: w.trade?.exceptions ?? [],
        // per-good levels (core/trade/tariffs.js): import / export level (-3..+3) and the week the cooldown began, nation x good
        tariffs: w.nations.tariffImp ? { imp: Array.from(w.nations.tariffImp), exp: Array.from(w.nations.tariffExp),
          impWk: Array.from(w.nations.tariffImpWk), expWk: Array.from(w.nations.tariffExpWk), caps: LAW_CAPS, nG: w.dims.nGoods } : null,
        subsidies: Array.from({ length: w.dims.nNations }, (_, n) => [...fullSubsidyOf(w, n)]),   // building types each nation subsidises in full
        overrides: w.trade?.overrides ?? [],
        cards: (w.events?.cards ?? []).map((c) => ({ ...c, offered: offeredChoices({ world: w, tables: sim.tables }, c), costs: cardCosts(sim, c), ...(c.kind === 'enactment' ? { view: (() => { try { return enactView({ world: w, tables: sim.tables }, c); } catch { return null; } })() } : {}), ...(c.event === 'BLOC_INVITE' || c.event === 'BLOC_ASK' || c.event === 'BLOC_IMPOSE' ? { view: (() => { try { return blocCardView(w, sim.tables, c); } catch { return null; } })() } : {}) })),   // night 3
        // Power Bloc law demands (core/politics/imposition.js), one per nation demanded of: the Laws screen shows the player's
        impose: (w.diplo?.impose ?? []).map((x) => { try { return imposeView(w, sim.tables, x.target); } catch { return null; } }).filter(Boolean),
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
