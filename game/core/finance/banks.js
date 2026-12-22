// Banks: one banking sector per nation (Phase 3, package A).
// Contract: core/finance/CONTRACTS.md. Spec: money.md s.4 (balance sheet, lending room, loan terms), s.5 (runs),
// s.8 (confidence), s.9 (phases, panic, failure); capital.md s.2.4.
// Every change to deposits, loans or bank capital goes through bankOp(), so the 'money-banks', 'deposits',
// 'bank-balance' and 'loan-book' checks hold. Pure helpers marked DONE are fixed by the contract.

import { cashCell, nationCash, HOLDER, householdNation, noteTreasuryOut } from '../money.js';
import { HOOKS } from '../hooks.js';
import { bookSpend } from '../fiscal/budget.js';
import { LINE } from '../fiscal/consts.js';
import * as currency from './currency.js';
import * as centralbank from './centralbank.js';
import * as firms from './firms.js';
import * as bonds from './bonds.js';
import * as investment from './investment.js';
import { BANKING } from './consts.js';

/** Banking law steps (laws ids banking.*), stored per nation in nations.banking. */
export { BANKING };   // finance/consts.js (the screens import it from there)
export const BANKING_LAW_IDS = Object.freeze(['banking.no_banking', 'banking.free_banking', 'banking.chartered_banks', 'banking.central_bank']);

/** Reserve and capital ratios by Banking law (money s.4). Central: capital x the central bank's factor from T-44. */
export const RATIOS = Object.freeze([
  Object.freeze({ reserve: null, capital: null }),   // no banking: no lending
  Object.freeze({ reserve: 0.15, capital: 0.05 }),   // free banking (tune in build)
  Object.freeze({ reserve: 0.25, capital: 0.08 }),   // chartered (verified)
  Object.freeze({ reserve: 0.25, capital: 0.08 }),   // central bank (x limitFactor once T-44)
]);

/** Bank constants (money s.4, s.8, s.9; R4 rules 5 and 7). Weekly game; months are month ends. */
export const BANK = Object.freeze({
  YARDSTICK: 0.08,          // normal capital = max(capital, 8% of loans) (panic yardstick, decided)
  MIN_CAPITAL: 0.016,       // recapitalise to ~1.6% of deposits (R4 rule 5, firm)
  CUT_CAP: 0.30,            // deposit cut at most 30% (R4 rule 7, fixed; never a setting, never shown)
  FREEZE_WEEKS: 26,         // no new loans for 6 months after a failure
  NO_FAIL_WEEKS: 104,       // no second failure within 24 months
  DIVIDEND_OVER: 0.10,      // capital above 10% of max(loans, 0.2 x deposits) ...
  DIVIDEND_SHARE: 0.10,     // ... paid out 10% of the excess a month (test model)
  CONF_START: 60,
  CONF_FLOOR: 20,           // outside a Panic (adopted)
  CONF_AFTER_FAIL: 10,      // at least this after a failure
  CONF_PANIC: 10,           // set to at most this on Panic entry
  CONF_UP: 0.05,            // share of the gap a month, upward (slow up)
  CONF_DOWN: 0.15,          // downward (fast down)
  CONF_MIN: 2, CONF_MAX: 95, // target clamp (test model 0.02..0.95)
  LOSS_WEIGHT: 300,         // points per (loss12 / normal capital)
  PANIC_IN: 1 / 3,          // loss12 over 1/3 of normal capital
  PANIC_OUT: 1 / 6,         // ends below half the entry threshold; never on a timer
  SPREAD: 0.02, CONF_SPREAD: 0.04, FOREIGN_SPREAD: 0.005,
  TERM_WEEKS: 520,          // building loans run 10 years
  REPAY_DOUBLE_BELOW: 30,   // repayment doubles while the lender's confidence is under 30
  OVERDRAFT_WEEKS: 4,       // overdraft limit = 4 weeks of costs x max(0.25, conf/100) (size PROVISIONAL)
  OVERDRAFT_FLOOR: 0.25,    // decided: never below 25% of normal
  CONTINENT_RATE: 0.05,     // bank rate where no central bank exists and none exists anywhere
  HOARD_MAX: 0.3, HOARD_CONF: 45, HOARD_OUT: 0.3, HOARD_BACK: 0.1, // runs (test model: monthly moves)
  CRISIS_SHARE: 0.40,       // continent-wide crisis: 40% of deposits in Panic within 12 months
  CRISIS_WEEKS: 52,
  STRAIN_DROP: 5, STRAIN_WEEKS: 13,
  CONTAGION_K: 150, CONTAGION_MAX: 50, // points lost = clamp(150 x exposure / capital, 0, 50); T-34 halves it
});

/** Bank operations (contract s.3, s.4). Index into flows.bankOp (op x nNations + n). */
export const OP = Object.freeze({
  LEND: 0, INTEREST: 1, REPAY: 2, WRITE_OFF: 3, DIVIDEND: 4, BOND_BUY: 5, COUPON: 6, REDEEM: 7,
  MINT: 8, PRINT: 9, CUT: 10, RECAP: 11, BAILOUT: 12, REVAL: 13,
  WASTE: 14,   // money that vanishes as in Victoria 3 (dividends lost to efficiency, finance/dividends.js; Raymond, 19 Dec 2026)
  PMINT: 15,   // private minting: the Laissez-Faire pool efficiency bonus creates money (finance/dividends.js; Raymond, 19 Dec 2026)
});
export const OP_IDS = Object.freeze(Object.keys(OP));
/** Sign of each op on the holders' money (+1 creates, -1 destroys, 0 none). The 'money-banks' check uses it. */
export const OP_MONEY = Object.freeze([+1, -1, -1, 0, +1, +1, -1, -1, +1, +1, -1, -1, -1, 0, -1, +1]);

/** Credit phases (money s.9). Strain is an alert, not a phase. */
export const PHASE = Object.freeze({ RECOVERY: 0, EXPANSION: 1, OVERHEATING: 2, PANIC: 3, DEPRESSION: 4 });
export const PHASE_IDS = Object.freeze(['recovery', 'expansion', 'overheating', 'panic', 'depression']);

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

// ---------------------------------------------------------------- pure helpers (DONE)

/**
 * loanRate(bankRate, conf, foreign = false) -> yearly rate. DONE (money s.4).
 * = bank rate + 2% + 4% x (1 - conf/100), + 0.5 point from a foreign bank. conf 0..100.
 */
export function loanRate(bankRate, conf, foreign = false) {
  return bankRate + BANK.SPREAD + BANK.CONF_SPREAD * (1 - clamp(conf, 0, 100) / 100) + (foreign ? BANK.FOREIGN_SPREAD : 0);
}

/** normalCapital(capital, loans) -> max(capital, 8% of loans). DONE (the panic yardstick). */
export const normalCapital = (capital, loans) => Math.max(capital, BANK.YARDSTICK * loans);

/**
 * lendingRoom({ reserves, deposits, capital, loans, reserveRatio, capitalRatio, conf }) -> new lending room. DONE.
 * min(reserves / reserveRatio - deposits, capital / capitalRatio - loans) x (0.5 + 0.5 x conf/100) (money s.4).
 * reserves: vault metal valued in the nation's currency. Negative = banks call loans in. No banking (null ratios) -> 0.
 */
export function lendingRoom({ reserves, deposits, capital, loans, reserveRatio, capitalRatio, conf }) {
  if (!reserveRatio || !capitalRatio) return 0;
  const room = Math.min(reserves / reserveRatio - deposits, capital / capitalRatio - loans);
  return room * (0.5 + 0.5 * clamp(conf, 0, 100) / 100);
}

/**
 * profitSurprise(ring36) -> surprise share. DONE (test model model3.py banks()).
 * ring36: the nation's monthly building profit, oldest first, newest last (36 months).
 * expected3 = sum(first 33) / 33 x 3; surprise = (sum(last 3) - expected3) / max(|expected3|, size).
 * size (Raymond, 17 Dec 2026): three months of the nation's output, so the swing is measured against the size of the
 * economy. Against the expected profit alone, an ordinary month flipped the confidence target between its floor and
 * its cap (profit 222, -384, 2,581 a month in one nation). Without a size it is 1, as before.
 */
export function profitSurprise(ring36, size = 1) {
  let older = 0, recent = 0;
  const n = ring36.length;
  for (let i = 0; i < n; i++) (i < n - 3 ? (older += ring36[i]) : (recent += ring36[i]));
  const exp3 = (older / Math.max(1, n - 3)) * 3;
  return (recent - exp3) / Math.max(Math.abs(exp3), size, 1);
}

/**
 * confidenceTarget(surprise, loss12, normalCap, extra = 0) -> target 2..95. DONE (money s.8).
 * = 60 + 100 x surprise - 300 x loss12 / normalCap + extra (harvest, unrest, gold drain, paper fall: other phases).
 */
export function confidenceTarget(surprise, loss12, normalCap, extra = 0) {
  return clamp(BANK.CONF_START + 100 * surprise - BANK.LOSS_WEIGHT * loss12 / Math.max(normalCap, 1) + extra,
    BANK.CONF_MIN, BANK.CONF_MAX);
}

/**
 * stepConfidence(conf, target, inPanic) -> next month's confidence. DONE.
 * 5% of the gap upward, 15% downward; floor 20 outside a Panic.
 */
export function stepConfidence(conf, target, inPanic) {
  const next = conf + (target > conf ? BANK.CONF_UP : BANK.CONF_DOWN) * (target - conf);
  return inPanic ? next : Math.max(next, BANK.CONF_FLOOR);
}

/**
 * panicStep(inPanic, loss12, normalCap) -> 'enter' | 'leave' | null. DONE (money s.9).
 * enter when loss12 > normalCap / 3; leave when loss12 < normalCap / 6.
 */
export function panicStep(inPanic, loss12, normalCap) {
  if (!inPanic && loss12 > BANK.PANIC_IN * normalCap) return 'enter';
  if (inPanic && loss12 < BANK.PANIC_OUT * normalCap) return 'leave';
  return null;
}

/** Each payment raises capital AND reduces deposits. Solve K+x = r(D-x) before allocating losses. */
export function failureCut(capital, deposits, owners = 0, treasury = 0, bailout = false, positiveCash = deposits) {
  const D = Math.max(0, deposits), r = BANK.MIN_CAPITAL;
  const need = capital < 0 ? (r * D - capital) / (1 + r) : 0;
  const recap = Math.min(need, Math.max(0, owners), D);
  const rescued = bailout ? Math.min(need - recap, Math.max(0, treasury), D - recap) : 0;
  const remaining = D - recap - rescued, eligible = Math.max(0, positiveCash - recap - rescued);
  const gap = need - recap - rescued;
  const cut = Math.min(gap, BANK.CUT_CAP * Math.min(remaining, eligible));
  const share = eligible > 0 ? cut / eligible : 0;
  const treasuryLoss = Math.max(0, treasury - rescued) * share;
  return { need, recap, rescued, cut, share, treasuryLoss, shortfall: (gap - cut) * (1 + r) };
}

/** dividendDue(capital, loans, deposits) -> this month's dividend (10% of capital above 10% of max(loans, 0.2 x deposits)). DONE. */
export function dividendDue(capital, loans, deposits) {
  const target = BANK.DIVIDEND_OVER * Math.max(loans, 0.2 * deposits);
  return capital > target ? BANK.DIVIDEND_SHARE * (capital - target) : 0;
}

/** hoardTarget(conf) -> share of money held as coin: 0.3 x max(0, 45 - conf) / 45. DONE (test model runs). */
export const hoardTarget = (conf) => BANK.HOARD_MAX * Math.max(0, BANK.HOARD_CONF - conf) / BANK.HOARD_CONF;

/** overdraftLimit(weeklyCosts, conf) -> 4 weeks of costs x max(0.25, conf/100). DONE (size PROVISIONAL). */
export const overdraftLimit = (weeklyCosts, conf) => BANK.OVERDRAFT_WEEKS * weeklyCosts * Math.max(BANK.OVERDRAFT_FLOOR, conf / 100);

/** contagionHit(exposure, lenderCapital, clearingHouses) -> confidence points lost by the lender nation. DONE (money s.11). */
export function contagionHit(exposure, lenderCapital, clearingHouses = false) {
  const hit = clamp(BANK.CONTAGION_K * exposure / Math.max(lenderCapital, 1), 0, BANK.CONTAGION_MAX);
  return clearingHouses ? hit / 2 : hit;
}

/**
 * phaseOf({ prev, conf, confRising, lendGrowth, panic, lossShare }) -> PHASE. DONE (money s.9 entry tests).
 * Panic if panic; after Panic: Depression while conf < 40 and not rising; Overheating if lendGrowth > 15%/yr;
 * Recovery after a Depression while lendGrowth < 5%; Expansion when 5-15%; else keep prev.
 */
export function phaseOf({ prev, conf, confRising, lendGrowth, panic }) {
  if (panic) return PHASE.PANIC;
  if ((prev === PHASE.PANIC || prev === PHASE.DEPRESSION) && conf < 40 && !confRising) return PHASE.DEPRESSION;
  if (lendGrowth > 0.15) return PHASE.OVERHEATING;
  if ((prev === PHASE.PANIC || prev === PHASE.DEPRESSION || prev === PHASE.RECOVERY) && lendGrowth < 0.05) return PHASE.RECOVERY;
  if (lendGrowth >= 0.05) return PHASE.EXPANSION;
  return prev;
}

/** crisisShare(panicDeposits, totalDeposits) -> share; continent-wide when >= 40% within 12 months. DONE. */
export const crisisShare = (panicDeposits, totalDeposits) => (totalDeposits > 0 ? panicDeposits / totalDeposits : 0);

// ---------------------------------------------------------------- world state

const WEEKS_PER_MONTH = 52 / 12;       // test-model monthly rates spread over weeks (contract preamble)
/** This week's open interbank record per lender|borrower|currency|rate (not saved: a load starts a fresh week's map). */
const INTERBANK_OPEN = new WeakMap();
const INTERBANK_WEEKS = 52;            // interbank shortfall loans run a year (PROVISIONAL, contract s.11)
const EPS = 1e-9;
const NO_WEEK = -1000000;

const parOf = (world, n) => (world.nations.par ? world.nations.par[n] : 1);
/** fx(world, n, m) -> units of m's currency per unit of n's (par is gold per unit). */
export const fx = (world, n, m) => (n === m ? 1 : parOf(world, n) / parOf(world, m));
const silverPriceOf = (world) => world.continent?.bullion?.silverPrice ?? 1 / 15.5;
/** Everything a bank has lent (own currency): home loans, claims abroad, bonds. The capital-ratio and yardstick base. */
export const lendBook = (B, n) => B.loans[n] + B.foreign[n] + B.bondsHeld[n] + B.foreignBonds[n];
const weekCosts = (b) => (b && b.acct ? b.acct.wages + b.acct.inputs : 0);

/** holderNationOf(world, type, id) -> nation of a money holder or borrower (BORROWER.BANK: the nation itself); -1 overseas. */
export function holderNationOf(world, type, id) {
  switch (type) {
    case HOLDER.BUILDING: return world.states.nation[world.buildings[id].state];
    case HOLDER.HOUSEHOLDS: return householdNation(world, id);         // id = household group (wave 0)
    case HOLDER.OWNERS: case HOLDER.TREASURY: case HOLDER.TRADER: case BORROWER.BANK: return id;
    case HOLDER.SITE: return world.sites[id].nation;
    default: return -1;
  }
}
const borrowerRecord = (world, type, id) =>
  (type === HOLDER.BUILDING ? world.buildings[id] : type === HOLDER.SITE ? world.sites[id] : null);

// Opening metal / payable liabilities, using game deposits for the combined liability base.
// US specie / (circulation + deposits): https://www.govinfo.gov/content/pkg/SERIALSET-03059_00_00-002-0038-0001/pdf/SERIALSET-03059_00_00-002-0038-0001.pdf#page=115
const US_COVER = 40019594 / (140301038 + 115104440);
// Bank of England bullion / liabilities: https://hansard.parliament.uk/Commons/1839-07-08/debates/514b9190-e43d-4e40-8944-f8651832af97/TheBankOfEngland
const UK_COVER = 7076000 / 36431000;
// Equal-weight proxy where we lack national observations, so neither banking system dominates.
const openingCover = id => id === 'usa' ? US_COVER : id === 'gbr' ? UK_COVER : (US_COVER + UK_COVER) / 2;

/**
 * initFinance(world, tables, rng = null): creates world.banks, world.credit, world.sites, continent.rate / crisis,
 * flows.bankOp / bankCross / metalMade, nations.banking / standard / metalPar / tech, building finance fields
 * (firms.initFirm), the start balance sheet (contract s.6), then centralbank.init, currency.init(rng), bonds.init,
 * investment.init (they create world.central, continent.bullion, world.invest). Sets world.fin = { on: true }.
 */
export function initFinance(world, tables, rng = null) {
  const nN = world.dims.nNations, rows = tables.nations.rows, nat = world.nations;
  const f64 = (k = 1) => new Float64Array(nN * k);
  // laws, standard, techs (currency.init may refine standard / metalPar)
  nat.banking = new Int8Array(nN).fill(BANKING.CHARTERED);
  nat.standard = new Int8Array(nN).fill(currency.STANDARD.GOLD);
  nat.metalPar = new Float64Array(nN).fill(1);
  if (!nat.par) nat.par = new Float64Array(nN).fill(1);
  const techRows = tables.techs?.rows ?? [];
  nat.tech = new Uint8Array(nN * techRows.length);
  rows.forEach((r, n) => {
    const b = BANKING_LAW_IDS.indexOf(r.banking);
    if (b >= 0) nat.banking[n] = b;
    const s = currency.STANDARD_LAW_IDS.indexOf(r.monetaryStandard);
    if (s >= 0) nat.standard[n] = s;
    nat.metalPar[n] = s === currency.STANDARD.SILVER ? (r.silverPar ?? 15.5) : (r.goldPar ?? 1);
    // P8-start: par from the standard now, as currency.init sets it, so the start vault metal (below) is at the par the
    // checks use (silver-standard nations on the full map: par = silverPar / 15.5, not the Phase 2 default 1)
    if (s >= 0) nat.par[n] = currency.parOf(nat.standard[n], nat.metalPar[n], 1 / currency.FX.LEGAL_RATIO, nat.par[n]);
    for (const id of r.techs ?? []) {
      const t = tables.techs?.index?.get(id);
      if (t !== undefined) nat.tech[n * techRows.length + t] = 1;
    }
  });

  world.banks = {
    gold: f64(), silver: f64(), hoard: f64(), hoardGold: f64(), hoardSilver: f64(),
    deposits: f64(), loans: f64(), foreign: f64(), bondsHeld: f64(), foreignBonds: f64(), cbDebt: f64(), capital: f64(),
    issued: f64(),   // the banks' reserve claim on subsistence income deposited (money.issueSubsistence): base money, like coin
    conf: f64().fill(BANK.CONF_START), confTarget: f64().fill(BANK.CONF_START),
    panic: new Uint8Array(nN), phase: new Int8Array(nN).fill(PHASE.EXPANSION),
    strainUntil: new Int32Array(nN), freezeUntil: new Int32Array(nN), noFailUntil: new Int32Array(nN),
    failures: new Int32Array(nN),
    lossRing: f64(12), loss12: f64(), profitRing: f64(36), loansRing: f64(13), confRing: f64(4).fill(BANK.CONF_START),
    room: f64(),
    running: new Uint8Array(nN), calling: new Uint8Array(nN), // run / call-in state, for records on change only
  };
  world.credit = {
    loans: [], bonds: [], nextId: 1,
    foreignLimit: f64().fill(0.2), controls: new Uint8Array(nN), defaults: [],
  };
  world.sites = [];
  investment.loadStartSites(world, tables);   // a settled start's sites under way: their cash is part of the start deposits
  world.continent.rate = BANK.CONTINENT_RATE;
  world.continent.crisis = { panicWeek: new Int32Array(nN).fill(NO_WEEK), count: 0, lastWeek: NO_WEEK };
  world.flows.bankOp = new Float64Array(OP_IDS.length * nN);
  world.flows.bankCross = new Float64Array(2 * nN);
  world.flows.metalMade = new Float64Array(2);

  world.buildings.forEach((b, i) => {
    firms.initFirm(world, tables, i);
    if (!b.loanIds) b.loanIds = [];
  });

  // start balance sheet: deposits = holder cash; loans from the nations row bankLoans spread over its buildings by capacity
  const B = world.banks, cash = nationCash(world);
  const earthOpening = (tables.nations.mapId === 'earth1836' || tables.nations.mapId === 'americas')
    && world.startYear === 1836 && world.week === 0
    && !tables.startNations && !tables.startMeta;
  const rate0 = loanRate(BANK.CONTINENT_RATE, BANK.CONF_START);
  // P8-start s.6.5: per-building old loans from the frozen start (startBuildings.loan), else the nations row rule below
  const sbRows = tables.startBuildings?.rows ?? [];
  const startLoans = sbRows.some((r) => typeof r.loan === 'number') ? new Map(sbRows.map((r) => [r.id, r.loan ?? 0])) : null;
  for (let n = 0; n < nN; n++) {
    B.deposits[n] = cash[n];
    const L = nat.banking[n] === BANKING.NONE ? 0 : (rows[n].bankLoans ?? 0);
    const mine = [];
    let cap = 0;
    world.buildings.forEach((b, i) => {
      if (world.states.nation[b.state] === n && !b.plot) { mine.push(i); cap += b.capacity ?? 1; }   // no loans on plots (P4-labour)
    });
    if (startLoans) {
      // P8-start s.6.5: the frozen start's old loans, one term loan per startBuildings row with loan > 0: rate = bank
      // rate + 2% + 4% x (1 - 60/100), 520 weeks from week 0 (weekly principal loan / 520); no cash moves (the
      // deposit was spent long ago). bankLoans_n = their sum. No loans where the nation has no banking.
      for (const i of nat.banking[n] === BANKING.NONE ? [] : mine) {
        const b = world.buildings[i], r = startLoans.get(b.id);
        if (!(r > 0)) continue;
        const rec = { id: world.credit.nextId++, bank: n, kind: 'term', bType: HOLDER.BUILDING, bId: i, cur: n,
          principal: r, arrears: 0, rate: rate0, weekly: r / BANK.TERM_WEEKS, start: 0, missedMonths: 0, foreign: false };
        world.credit.loans.push(rec);
        b.loanIds.push(rec.id);
        B.loans[n] += r;
      }
    } else if (L > 0 && cap > 0) {
      for (const i of mine) {
        const b = world.buildings[i], p = L * (b.capacity ?? 1) / cap;
        const rec = { id: world.credit.nextId++, bank: n, kind: 'term', bType: HOLDER.BUILDING, bId: i, cur: n,
          principal: p, arrears: 0, rate: rate0, weekly: 0, start: 0, missedMonths: 0, foreign: false };
        world.credit.loans.push(rec);
        b.loanIds.push(rec.id);
        B.loans[n] += p;
      }
    }
    B.capital[n] = Math.max(BANK.MIN_CAPITAL * B.deposits[n], BANK.YARDSTICK * B.loans[n]);
    let vault = B.deposits[n] + B.capital[n] - B.loans[n];
    if (vault < 0) { B.capital[n] -= vault; vault = 0; }       // loans above deposits + capital: capital fills it
    if (earthOpening && nat.banking[n] !== BANKING.NONE) {
      // Split existing assets before currency.init records bullion. No subsequent rebalancing.
      const metal = Math.min(vault, Math.max(0, B.deposits[n]) * openingCover(rows[n].id));
      B.issued[n] = vault - metal;
      vault = metal;
    }
    if (nat.standard[n] === currency.STANDARD.SILVER) B.silver[n] = vault * parOf(world, n) / silverPriceOf(world);
    else B.gold[n] = vault * parOf(world, n);
    B.loansRing.fill(lendBook(B, n), n * 13, n * 13 + 13);
  }

  centralbank.init(world, tables);
  currency.init(world, tables, rng);
  bonds.init(world, tables);
  loadBankBooks(world, tables);   // value the restored bond book at the settled exchange rates
  investment.init(world, tables);
  // The nation's profit ring (confidence's profit surprise) starts at today's margins, as the investors' rings do, so
  // the first months are measured against the start economy rather than against zero (a zero ring makes any profit a
  // surprise of thousands of percent and pins the target at 2 or 95).
  const inv = world.invest, nT = tables.buildings?.rows?.length ?? 0, R = inv.profitRing.length / Math.max(1, world.dims.nStates * nT);
  if (nT && R) {
    const start = new Float64Array(nN);
    for (const b of world.buildings) {
      const t = tables.buildings.index.get(b.type);
      if (t === undefined || b.closed) continue;
      start[world.states.nation[b.state]] += b.capacity * inv.profitRing[(b.state * nT + t) * R + R - 1];
    }
    // a frozen start carries the nation's profit a month as the first year's accounts show it (startNations profitMonth,
    // measured by tools/warmup.js on the written start); without it the start margins are the history
    const sn = new Map((tables.startNations?.rows ?? []).map((r) => [r.id, r]));
    for (let n = 0; n < nN; n++) {
      const pm = sn.get(tables.nations.rows[n].id)?.profitMonth;
      B.profitRing.fill(typeof pm === 'number' ? pm : start[n], n * 36, n * 36 + 36);
    }
  }
  world.fin = { on: true };
  for (let n = 0; n < nN; n++) roomOf(world, n, tables);
}

/**
 * bankBookRow(world, n) -> { bank, interbank? }: the startNations fields that carry nation n's bank books on a settled
 * start (tools/warmup.js freeze, realLoans): vault and hoard metal, base money without metal (issued: minting and
 * subsistence income), the central bank's metal and the banks' claim on it, gold owed overseas, and the interbank loans
 * n's banks owe (lender, currency, principal, arrears, rate, weeks since taken). Without them a reload rebuilt every
 * vault as deposits + capital - loans in metal: two years of minted money (11M, no metal) became vault gold, the world
 * gold stock read 7x, and the timeline's gold into the overseas purses with it (19 Dec 2026).
 */
export function bankBookRow(world, tables, n) {
  const B = world.banks, C = world.central, bu = world.continent?.bullion, nid = (m) => tables.nations.rows[m].id;
  const bank = { par: world.nations.par[n], gold: B.gold[n], silver: B.silver[n], hoard: B.hoard[n], hoardGold: B.hoardGold[n], hoardSilver: B.hoardSilver[n],
    issued: B.issued?.[n] ?? 0, cbDebt: B.cbDebt[n], cGold: C?.gold?.[n] ?? 0, cSilver: C?.silver?.[n] ?? 0, cLent: C?.lent?.[n] ?? 0,
    owed: bu?.owed?.[n] ?? 0, capital: B.capital[n] };
  const interbank = [];
  for (const l of world.credit?.loans ?? []) {
    if (l.kind !== 'interbank' || l.bId !== n || !(l.principal + (l.arrears ?? 0) > 0)) continue;
    interbank.push({ bank: nid(l.bank), cur: nid(l.cur), principal: l.principal, arrears: l.arrears ?? 0, rate: l.rate, age: world.week - l.start });
  }
  return { bank, ...(interbank.length ? { interbank } : {}) };
}

/**
 * loadBankBooks(world, tables): a settled start's bank books (startNations bank / interbank, bankBookRow) over
 * initFinance's rebuild, and the world gold stock (startMeta bullion). Deposits stay the holders' cash less the hoard;
 * capital is what the books leave (bank-balance identity), which differs from the run's only by the start tables'
 * rounding (tools/start-settle.mjs compares).
 */
export function loadBankBooks(world, tables) {
  const rows = tables.startNations?.rows ?? [];
  if (!rows.some((r) => r.bank)) return;
  const B = world.banks, C = world.central, bu = world.continent.bullion, nat = world.nations, nN = world.dims.nNations;
  const idx = (id) => tables.nations.index.get(id);
  const g = tables.startMeta?.rows?.[0]?.bullion;
  if (g && bu) { bu.goldStock = g.goldStock; bu.goldStock0 = g.goldStock0; bu.silverStock = g.silverStock; bu.silverPrice = g.silverPrice; }
  const sp = bu?.silverPrice ?? 1 / 15.5;
  for (const r of rows) {
    const n = idx(r.id), k = r.bank;
    if (n === undefined || !k) continue;
    if (k.par > 0) { nat.par[n] = k.par; if (bu?.parNoted) bu.parNoted[n] = k.par; }
    B.gold[n] = k.gold; B.silver[n] = k.silver; B.hoard[n] = k.hoard; B.hoardGold[n] = k.hoardGold; B.hoardSilver[n] = k.hoardSilver;
    B.issued[n] = k.issued; B.cbDebt[n] = k.cbDebt;
    if (C) { C.gold[n] = k.cGold; C.silver[n] = k.cSilver; C.lent[n] = k.cLent; }
    B.deposits[n] -= k.hoard;
    if (bu?.owed) { bu.owed[n] = k.owed; B.foreign[n] -= k.owed / parOf(world, n); }
  }
  for (const r of rows) {
    const n = idx(r.id);
    for (const x of r.interbank ?? []) {
      const m = idx(x.bank), cur = idx(x.cur);
      if (n === undefined || m === undefined || cur === undefined) continue;
      world.credit.loans.push({ id: world.credit.nextId++, bank: m, kind: 'interbank', bType: BORROWER.BANK, bId: n, cur,
        principal: x.principal, arrears: x.arrears, rate: x.rate, weekly: 0, start: world.week - x.age, missedMonths: 0, foreign: true });
      const p = x.principal + x.arrears;
      B.foreign[m] += p * fx(world, cur, m);
      B.foreign[n] -= p * fx(world, cur, n);
    }
  }
  // Issuance already moved deposits and metal. Restore only the creditor's outstanding
  // asset, in its own currency, before deriving capital and the lending history.
  for (const b of world.credit.bonds) {
    if (b.holderType === 'bank') B.bondsHeld[b.holder] += b.face;
    if (b.holderType === 'foreign') B.foreignBonds[b.holder] += b.face * fx(world, b.issuer, b.holder);
  }
  for (let n = 0; n < nN; n++) {
    const assets = (B.gold[n] + B.silver[n] * sp) / parOf(world, n) + B.issued[n] + B.loans[n] + B.foreign[n] + B.bondsHeld[n] + B.foreignBonds[n];
    B.capital[n] = assets - B.deposits[n] - B.cbDebt[n];
    B.loansRing.fill(lendBook(B, n), n * 13, n * 13 + 13);
    if (C) C.loansRing.fill(B.loans[n], n * (C.loansRing.length / nN), (n + 1) * (C.loansRing.length / nN));
  }
}

/**
 * bankOp(ctx, n, op, holderType, holderId, amount, loan = null) -> amount booked.
 * n: the bank whose books move (the lender for a loan record, bond.holder for a bond record, the nation itself for
 * DIVIDEND / MINT / PRINT / CUT / RECAP / BAILOUT / REVAL / WASTE / PMINT). amount is in the currency of the loan (loan.cur), of the
 * bond (its issuer), else n's. Holder cash and deposits move at the holder's nation (holderNationOf), booked in
 * flows.bankOp[op x nN + that nation] (WRITE_OFF / REVAL: at n). A claim abroad is booked at n in n's currency (x fx).
 * Foreign loan records (not bonds: bonds.js ships those) also ship the matching metal here (currency.shipMetal:
 * n -> borrower on LEND, borrower -> n on INTEREST / REPAY). REPAY / WRITE_OFF reduce loan.arrears first, then
 * loan.principal; bond faces are the bonds package's. REVAL may be negative. Interbank records (borrower
 * BORROWER.BANK) are only written off here (their service is banks.service). Callers cap INTEREST / REPAY / RECAP /
 * BAILOUT / CUT by the holder's cash.
 */
export function bankOp(ctx, n, op, holderType, holderId, amount, loan = null) {
  if (op === OP.REVAL ? amount === 0 || !Number.isFinite(amount) : !(amount > 0)) return 0;
  const world = ctx.world, B = world.banks, nN = world.dims.nNations;
  if (world.flows.bankOp.length < OP_IDS.length * nN) {   // a save from before an op was added
    const g = new Float64Array(OP_IDS.length * nN); g.set(world.flows.bankOp); world.flows.bankOp = g;
  }
  const sign = OP_MONEY[op];
  const isBond = loan != null && loan.face !== undefined;
  const interbank = loan != null && !isBond && loan.bType === BORROWER.BANK;
  const cur = loan == null ? n : isBond ? loan.issuer : loan.cur;  // currency of amount
  const k = fx(world, cur, n);
  const home = cur === n && !interbank;

  let h = n;
  if (sign !== 0) {
    h = holderNationOf(world, holderType, holderId);
    const c = cashCell(world, holderType, holderId);
    c.obj[c.key] += sign * amount;
    B.deposits[h] += sign * amount;
    // treasury spending (flows.treasuryOut, P7 s.1): coupons, interest and bail-outs; never redemptions, repayments or cuts
    if (holderType === HOLDER.TREASURY && (op === OP.COUPON || op === OP.INTEREST || op === OP.BAILOUT)) noteTreasuryOut(world, holderId, amount);
  }
  world.flows.bankOp[op * nN + h] += amount;

  const asset = (d) => {          // d in cur; moves the loan record and n's totals
    if (loan && !isBond) {
      if (d < 0) {                // repayment / write-off: arrears first
        const a = Math.min(loan.arrears, -d);
        loan.arrears -= a;
        loan.principal += d + a;
      } else loan.principal += d;
    }
    if (isBond || (loan == null && (op === OP.BOND_BUY || op === OP.REDEEM))) {
      if (home) B.bondsHeld[n] += d; else B.foreignBonds[n] += d * k;
    } else if (home) B.loans[n] += d;
    else B.foreign[n] += d * k;
  };
  const ship = (from, to) => {
    if (loan && !isBond && !home && !interbank) currency.shipMetal(ctx, from, to, amount * parOf(world, cur));
  };

  switch (op) {
    case OP.LEND: asset(amount); ship(n, cur); break;
    case OP.BOND_BUY: asset(amount); break;
    case OP.INTEREST: case OP.COUPON: B.capital[n] += amount * k; ship(cur, n); break;
    case OP.REPAY: asset(-amount); ship(cur, n); break;
    case OP.REDEEM: asset(-amount); break;
    case OP.WRITE_OFF: {
      asset(-amount);
      B.capital[n] -= amount * k;
      B.lossRing[n * 12 + 11] += amount * k;
      if (interbank) {            // the borrowing banks' debt is gone too: a gain to them
        const kb = fx(world, cur, loan.bId);
        B.foreign[loan.bId] += amount * kb;
        B.capital[loan.bId] += amount * kb;
      }
      break;
    }
    case OP.DIVIDEND: B.capital[n] -= amount; break;
    case OP.MINT: break;                                     // currency adds the vault metal itself
    case OP.PRINT: B.cbDebt[n] -= amount; break;
    case OP.WASTE: (B.issued ??= new Float64Array(nN))[n] -= amount; break;
    case OP.PMINT: (B.issued ??= new Float64Array(nN))[n] += amount; break;   // base money, as minted money   // the base money behind the vanished deposits goes with them
    case OP.CUT: case OP.RECAP: case OP.BAILOUT: case OP.REVAL: B.capital[n] += amount; break;
    default: throw new Error(`bankOp: unknown op ${op}`);
  }
  return amount;
}

/**
 * newLoan(ctx, { bank, kind, bType, bId, principal = 0, rate? }) -> loan record or null (refused).
 * LEND books the principal (0 allowed: a site loan drawn later with bankOp LEND). Refused under No banking, while
 * frozen, past banks.room; foreign loans also need T-43 at the lender, no capital controls at either end and the
 * foreign lending limit. kind 'interbank' (currency.shipMetal shortfalls, borrower BORROWER.BANK, principal in the
 * lender's currency: cur = spec.cur ?? bank) is never refused and moves no deposits: lender foreign += P, borrower
 * foreign -= P x fx (a negative claim = owed abroad).
 */
export function newLoan(ctx, spec) {
  const { world, tables } = ctx, B = world.banks, C = world.credit;
  const m = spec.bank, kind = spec.kind, bType = spec.bType, bId = spec.bId;
  const principal = spec.principal ?? 0;
  const cur = kind === 'interbank' ? (spec.cur ?? m) : holderNationOf(world, bType, bId);
  const foreign = kind === 'interbank' || m !== cur;
  const k = fx(world, cur, m);
  if (kind !== 'interbank') {
    if (world.nations.banking[m] === BANKING.NONE || world.week < B.freezeUntil[m]) return null;
    if (B.room[m] <= 0 || principal * k > B.room[m] + EPS) return null;
    if (foreign) {
      if (!centralbank.hasTech(world, tables, m, centralbank.GATE.LEND_ABROAD)) return null;
      if (C.controls[m] || C.controls[cur]) return null;
      if (!HOOKS.lendOpen(world, m, cur)) return null;      // P5-politics relations / embargo (default open)
      const add = principal * k;
      if (B.foreign[m] + add > C.foreignLimit[m] * (B.loans[m] + B.foreign[m] + add) + EPS) return null;
    }
  }
  const rate = spec.rate ?? loanRate(bankRateOf(world, m), B.conf[m], foreign);
  if (kind === 'interbank') {
    // One record per lender, borrower, currency, rate and week: a vault with no metal made every payment abroad a new
    // loan (Cascoren from week ~163 of the 1836 start: 4,000 a week, 250,000 by week 230, and full-book scans in
    // loanById slowed a week from 60 to 280 ms). Interest and instalments are linear in principal, so adding to the
    // week's record books the same money (17 Dec 2026).
    let wk = INTERBANK_OPEN.get(C);
    if (!wk || wk.week !== world.week) INTERBANK_OPEN.set(C, wk = { week: world.week, map: new Map() });
    const key = m + '|' + bId + '|' + cur + '|' + rate, open = wk.map.get(key);
    if (open && open.start === world.week) {   // records never leave credit.loans
      open.principal += principal;
      B.foreign[m] += principal * k;
      B.foreign[bId] -= principal * fx(world, cur, bId);
      return open;
    }
  }
  const rec = { id: C.nextId++, bank: m, kind, bType, bId, cur, principal: 0, arrears: 0, rate, weekly: 0,
    start: world.week, missedMonths: 0, foreign };
  C.loans.push(rec);
  if (kind === 'interbank') {
    INTERBANK_OPEN.get(C).map.set(m + '|' + bId + '|' + cur + '|' + rate, rec);
    rec.principal = principal;
    B.foreign[m] += principal * k;
    B.foreign[bId] -= principal * fx(world, cur, bId);
    return rec;
  }
  if (principal > 0) {
    bankOp(ctx, m, OP.LEND, bType, bId, principal, rec);
    B.room[m] -= principal * k;
  }
  const br = borrowerRecord(world, bType, bId);
  if (br) {
    if (bType === HOLDER.SITE) br.loanId = rec.id;
    else (br.loanIds ??= []).push(rec.id);
  }
  if (kind === 'term' || kind === 'site') {
    ctx.reason({ kind: 'lend', actor: { type: 'bank', id: m }, act: 'loan',
      target: { type: bType === HOLDER.SITE ? 'site' : 'building', id: bId }, amount: principal,
      because: [{ factor: 'rate', value: rate }, { factor: 'room', value: B.room[m] },
        { factor: 'conf', value: B.conf[m] }] });
  }
  return rec;
}

/** bankRateOf(world, n) -> the bank rate feeding nation n's loans: central.rate when on, else continent.rate. */
export function bankRateOf(world, n) {
  return world.central?.on?.[n] ? world.central.rate[n] : (world.continent?.rate ?? BANK.CONTINENT_RATE);
}

/** reservesValue(world, n) -> vault gold and silver valued in n's currency (gold / par + silver x silverPrice / par). */
export function reservesValue(world, n) {
  const B = world.banks;
  return (B.gold[n] + B.silver[n] * silverPriceOf(world)) / parOf(world, n);
}

/**
 * roomOf(world, n, tables = null) -> lendingRoom for nation n's banks (0 while frozen or under No banking).
 * Cached in banks.room. loans = everything lent (lendBook: home, abroad, bonds). With tables, a Central bank
 * nation's capital ratio comes from centralbank.capitalRatio (x limitFactor with T-44).
 */
export function roomOf(world, n, tables = null) {
  const B = world.banks, law = world.nations.banking[n];
  let room = 0;
  if (law !== BANKING.NONE && world.week >= B.freezeUntil[n]) {
    const r = RATIOS[law];
    const capitalRatio = tables && law === BANKING.CENTRAL ? centralbank.capitalRatio(world, tables, n) : r.capital;
    room = lendingRoom({ reserves: reservesValue(world, n) + (B.issued?.[n] ?? 0), deposits: B.deposits[n], capital: B.capital[n],
      loans: lendBook(B, n), reserveRatio: r.reserve, capitalRatio, conf: B.conf[n] });
  }
  B.room[n] = room;
  return room;
}

/**
 * service(ctx): stage 6.3. Every credit.loans record pays, from the borrower's cash (never below 0): interest
 * (rate/52 x (principal + arrears)), then arrears, then this week's instalment (term: principal / weeks left of 520,
 * doubled while the lender's conf < 30 unless backed() by the lender of last resort; site: interest only until the site opens; overdraft: principal from cash
 * above one week of costs). Unpaid instalment moves principal -> arrears (no money moves); unpaid interest is
 * forgone (not accrued). Any shortfall or arrears outstanding sets the borrower's arrearsWeek = week (firms: -1 =
 * never). Interbank loans are paid by the borrowing banks in vault metal (currency.shipMetal) over 52 weeks.
 */
/**
 * serviceDue(world, tables, loan) -> what stage 6.3 (service) will charge this week on a non-interbank loan if the
 * borrower has the cash: interest rate / 52 x (principal + arrears) + arrears + the term instalment (doubled under a
 * call, as service). Overdraft principal is repaid only from cash above a week's costs, so it is not due (P10 s.6.1).
 */
export function serviceDue(world, tables, L) {
  const owedL = L.principal + L.arrears;
  if (!(owedL > EPS) || L.bType === BORROWER.BANK) return 0;
  const B = world.banks, n = L.bank;
  const call = B && B.conf[n] < BANK.REPAY_DOUBLE_BELOW && !backed(world, tables, n);
  let instal = 0;
  if (L.kind === 'term') instal = Math.min(L.principal, L.principal / Math.max(1, L.start + BANK.TERM_WEEKS - world.week) * (call ? 2 : 1));
  return L.rate / 52 * owedL + L.arrears + instal;
}

export function service(ctx) {
  const world = ctx.world, B = world.banks, loans = world.credit.loans, week = world.week;
  const nN = world.dims.nNations, calls = new Uint8Array(nN);
  for (let n = 0; n < nN; n++) calls[n] = B.conf[n] < BANK.REPAY_DOUBLE_BELOW && !backed(world, ctx.tables, n) ? 1 : 0;
  for (let i = 0; i < loans.length; i++) {
    const L = loans[i];
    const owed = L.principal + L.arrears;
    if (!(owed > EPS)) continue;
    if (L.bType === BORROWER.BANK) { serviceInterbank(ctx, L); continue; }
    const n = L.bank, c = cashCell(world, L.bType, L.bId), br = borrowerRecord(world, L.bType, L.bId);
    const interest = L.rate / 52 * owed;
    // interest during construction: a site whose cash is short draws it on its credit line (capitalised), so a
    // site loan pays its interest like any other loan (sites keep almost no cash: they draw only the week's bill)
    if (L.kind === 'site' && L.bType === HOLDER.SITE && c.obj[c.key] < interest) investment.draw(ctx, L.bId, interest - Math.max(0, c.obj[c.key]));
    let cash = Math.max(0, c.obj[c.key]);
    let instal = 0;
    if (L.kind === 'term') {
      const left = Math.max(1, L.start + BANK.TERM_WEEKS - week);
      instal = Math.min(L.principal, L.principal / left * (calls[L.bank] ? 2 : 1));
    }
    L.weekly = instal;
    const pi = Math.min(interest, cash);
    bankOp(ctx, n, OP.INTEREST, L.bType, L.bId, pi, L);
    cash -= pi;
    const pa = Math.min(L.arrears, cash);
    bankOp(ctx, n, OP.REPAY, L.bType, L.bId, pa, L);
    cash -= pa;
    if (L.kind === 'overdraft') {
      bankOp(ctx, n, OP.REPAY, L.bType, L.bId, Math.min(L.principal, Math.max(0, cash - weekCosts(br))), L);
    } else if (instal > 0) {
      const pp = Math.min(instal, cash);
      bankOp(ctx, n, OP.REPAY, L.bType, L.bId, pp, L);
      const unpaid = instal - pp;
      if (unpaid > EPS) { L.principal -= unpaid; L.arrears += unpaid; }
    }
    if (pi < interest - EPS || L.arrears > EPS) L.arrWeek = week;   // the loan's own mark: firms counts a share's months with arrears from its loans (Raymond, 18 Dec 2026)
    if (br && (pi < interest - EPS || L.arrears > EPS)) br.arrearsWeek = week;
  }
}

function serviceInterbank(ctx, L) {
  const world = ctx.world, B = world.banks, n = L.bId, m = L.bank, cur = L.cur;
  const kn = fx(world, cur, n), km = fx(world, cur, m);
  const interest = L.rate / 52 * (L.principal + L.arrears);
  const instal = Math.min(L.principal, L.principal / Math.max(1, L.start + INTERBANK_WEEKS - world.week));
  const vault = Math.max(0, reservesValue(world, n)) / kn;           // the payer's vault, in the loan's currency
  const due = Math.min(interest + L.arrears + instal, vault);
  const paid = due > 0 ? currency.shipMetal(ctx, n, m, due * parOf(world, cur)) / parOf(world, cur) : 0;
  const pi = Math.min(interest, paid);
  B.capital[n] -= pi * kn; B.capital[m] += pi * km;
  let pr = paid - pi;
  B.foreign[n] += pr * kn; B.foreign[m] -= pr * km;
  const a = Math.min(L.arrears, pr);
  L.arrears -= a; pr -= a;
  const pp = Math.min(instal, pr);
  L.principal -= instal;
  L.arrears += instal - pp;
}

/**
 * weekly(ctx): stage 6.6. Runs and hoards (coin vault <-> hoard toward hoardTarget(conf): 30% of the gap out,
 * 10% back, monthly rates spread over the weeks; at most half the vault a week), lending room, call-in (room < 0:
 * home term-loan borrowers repay early from cash above a week of costs, up to -room; overdrafts are not renewed
 * since newLoan refuses), freeze counters (week stamps); month end: dividends, loss ring and loss12, normal
 * capital, confidence, panic test, contagion, failure and recap, phase, Strain, continent crisis.
 */
export function weekly(ctx) {
  const world = ctx.world, B = world.banks, nN = world.dims.nNations;
  for (let n = 0; n < nN; n++) {
    runs(ctx, n);
    const room = roomOf(world, n, ctx.tables);
    if (room < 0) callIn(ctx, n, -room);
    if ((room < 0) !== (B.calling[n] === 1)) {
      B.calling[n] = room < 0 ? 1 : 0;
      ctx.reason({ kind: 'lend', actor: { type: 'bank', id: n }, act: room < 0 ? 'call' : 'resume', amount: room,
        because: [{ factor: 'conf', value: B.conf[n] }, { factor: 'capital_ratio', value: B.capital[n] / Math.max(lendBook(B, n), 1) }] });
    }
  }
  if (ctx.date?.monthEnd) monthEnd(ctx);
}

/** moveCoin(world, n, v): v > 0 coin leaves the vault for the hoard (standard metal first), v < 0 comes back. -> moved. */
function moveCoin(world, n, v) {
  const B = world.banks, par = parOf(world, n), sp = silverPriceOf(world);
  if (v > 0) {
    let g = v * par;                                      // gold value to take
    const takeGold = (want) => { const x = Math.min(B.gold[n], want); B.gold[n] -= x; B.hoardGold[n] += x; return x; };
    const takeSilver = (want) => { const x = Math.min(B.silver[n], want / sp); B.silver[n] -= x; B.hoardSilver[n] += x; return x * sp; };
    if (world.nations.standard[n] === currency.STANDARD.SILVER) { g -= takeSilver(g); g -= takeGold(g); }
    else { g -= takeGold(g); g -= takeSilver(g); }
    const moved = v - g / par;
    B.deposits[n] -= moved; B.hoard[n] += moved;
    return moved;
  }
  const back = Math.min(-v, B.hoard[n]);
  if (!(back > 0)) return 0;
  const share = back / B.hoard[n];
  const g = B.hoardGold[n] * share, s = B.hoardSilver[n] * share;
  B.hoardGold[n] -= g; B.gold[n] += g; B.hoardSilver[n] -= s; B.silver[n] += s;
  B.deposits[n] += back; B.hoard[n] -= back;
  return -back;
}

function runs(ctx, n) {
  const world = ctx.world, B = world.banks;
  const money = Math.max(0, B.deposits[n] + B.hoard[n]);
  const gap = hoardTarget(B.conf[n]) * money - B.hoard[n];
  let mv = (gap > 0 ? BANK.HOARD_OUT : BANK.HOARD_BACK) * gap / WEEKS_PER_MONTH;
  mv = clamp(mv, -B.hoard[n], Math.max(0, Math.min(B.deposits[n], 0.5 * reservesValue(world, n))));
  if (Math.abs(mv) <= EPS) return;
  const moved = moveCoin(world, n, mv);
  if (!B.running[n] && moved > 0.01 * Math.max(B.deposits[n], 0)) {
    B.running[n] = 1;
    ctx.reason({ kind: 'bank', actor: { type: 'bank', id: n }, act: 'run', amount: moved, because: [{ factor: 'conf', value: B.conf[n] }] });
  } else if (B.running[n] && moved < 0) {
    B.running[n] = 0;
    ctx.reason({ kind: 'bank', actor: { type: 'bank', id: n }, act: 'return', amount: -moved, because: [{ factor: 'conf', value: B.conf[n] }] });
  }
}

/**
 * backed(world, tables, n) -> the lender of last resort stands behind n's banks (Central bank law + T-38) and they are
 * solvent. Backed banks do not call loans early (money.md s.10): no doubled repayments under 30 confidence, no call-in.
 */
export function backed(world, tables, n) {
  return !!tables && world.banks.capital[n] > 0 && centralbank.tools(world, tables, n).lolr;
}

function callIn(ctx, n, want) {
  const world = ctx.world, loans = world.credit.loans;
  if (backed(world, ctx.tables, n)) return;
  for (let i = 0; i < loans.length && want > EPS; i++) {
    const L = loans[i];
    if (L.bank !== n || L.cur !== n || L.kind !== 'term' || !(L.principal + L.arrears > EPS)) continue;
    const c = cashCell(world, L.bType, L.bId), br = borrowerRecord(world, L.bType, L.bId);
    const free = Math.max(0, c.obj[c.key] - weekCosts(br));
    want -= bankOp(ctx, n, OP.REPAY, L.bType, L.bId, Math.min(L.principal + L.arrears, free, want), L);
  }
}

function monthEnd(ctx) {
  const world = ctx.world, B = world.banks, nN = world.dims.nNations, week = world.week;
  const crisis = world.continent.crisis;
  for (let n = 0; n < nN; n++) {
    const actor = { type: 'bank', id: n };
    bankOp(ctx, n, OP.DIVIDEND, HOLDER.OWNERS, n, dividendDue(B.capital[n], lendBook(B, n), B.deposits[n]));
    // losses, yardstick, confidence
    let loss12 = 0;
    for (let j = 0; j < 12; j++) loss12 += B.lossRing[n * 12 + j];
    B.loss12[n] = loss12;
    const normCap = normalCapital(B.capital[n], lendBook(B, n));
    const size = world.nations.avgSet?.[n] ? 13 * world.nations.outAvg[n] : 1;   // three months of output (13 weeks)
    const target = confidenceTarget(profitSurprise(B.profitRing.subarray(n * 36, n * 36 + 36), size), loss12, normCap,
      HOOKS.confAdd(world, n));                             // P5-politics moods, unrest (default 0)
    B.confTarget[n] = target;
    const c0 = B.conf[n], c1 = stepConfidence(c0, target, true);   // floor applied below, after the panic test
    const speed = HOOKS.confSpeed(world, n);                // P5-politics Press law (default 1)
    B.conf[n] = speed === 1 ? c1 : c0 + speed * (c1 - c0);
    // panic
    const step = panicStep(B.panic[n] === 1, loss12, normCap);
    const lossShare = loss12 / Math.max(normCap, 1);
    const why = [{ factor: 'loss_share', value: lossShare }, { factor: 'normal_capital', value: normCap }];
    if (step === 'enter') {
      B.panic[n] = 1;
      B.conf[n] = Math.min(B.conf[n], BANK.CONF_PANIC);
      crisis.panicWeek[n] = week;
      ctx.reason({ kind: 'bank', actor, act: 'panic', amount: loss12, because: why });
      ctx.alert({ kind: 'panic', nation: n, loss_share: lossShare });
      contagion(ctx, n);
    } else if (step === 'leave') {
      B.panic[n] = 0;
      ctx.reason({ kind: 'bank', actor, act: 'calm', amount: loss12, because: why });
    }
    // failure, then the floor outside a Panic
    if (B.capital[n] < 0 && week >= B.noFailUntil[n]) fail(ctx, n, { bailout: world.central?.card?.[n] === centralbank.CARD.BAILOUT });
    if (!B.panic[n]) B.conf[n] = Math.max(B.conf[n], BANK.CONF_FLOOR);
    // phase: lending growth over 12 months, confidence rising against last month
    const r13 = B.loansRing.subarray(n * 13, n * 13 + 13);
    r13.copyWithin(0, 1); r13[12] = lendBook(B, n);
    const lendGrowth = r13[0] > 1 ? r13[12] / r13[0] - 1 : 0;
    const c4 = B.confRing.subarray(n * 4, n * 4 + 4);
    const confRising = B.conf[n] > c4[3];
    c4.copyWithin(0, 1); c4[3] = B.conf[n];
    const phase = phaseOf({ prev: B.phase[n], conf: B.conf[n], confRising, lendGrowth, panic: B.panic[n] === 1 });
    if (phase !== B.phase[n]) {
      B.phase[n] = phase;
      ctx.reason({ kind: 'bank', actor, act: 'phase', amount: phase, because: [{ factor: 'conf', value: B.conf[n] },
        { factor: 'lend_growth', value: lendGrowth }, { factor: 'loss_share', value: lossShare }] });
    }
    // Strain: confidence down 5+ points against 3 month ends ago (~13 weeks)
    const drop = c4[0] - B.conf[n];
    if (drop >= BANK.STRAIN_DROP && week >= B.strainUntil[n]) {
      B.strainUntil[n] = week + BANK.STRAIN_WEEKS;
      ctx.alert({ kind: 'strain', nation: n, timer: BANK.STRAIN_WEEKS, conf_drop: drop, defaults: B.lossRing[n * 12 + 11] });
    }
    // a new loss month begins
    const lr = B.lossRing.subarray(n * 12, n * 12 + 12);
    lr.copyWithin(0, 1); lr[11] = 0;
  }
  // continent-wide crisis: 40% of the continent's deposits in nations that entered Panic within 12 months
  let total = 0, inPanic = 0;
  for (let n = 0; n < nN; n++) {
    total += Math.max(0, B.deposits[n]);
    if (crisis.panicWeek[n] > week - BANK.CRISIS_WEEKS) inPanic += Math.max(0, B.deposits[n]);
  }
  const share = crisisShare(inPanic, total);
  if (share >= BANK.CRISIS_SHARE && week - crisis.lastWeek >= BANK.CRISIS_WEEKS) {
    crisis.count += 1;
    crisis.lastWeek = week;
    ctx.alert({ kind: 'continent-crisis', panic_deposit_share: share });
    ctx.reason({ kind: 'bank', actor: { type: 'continent' }, act: 'crisis', amount: crisis.count,
      because: [{ factor: 'panic_deposit_share', value: share }] });
  }
}

/** contagion(ctx, n): panic entry in n hits every other nation's confidence by its banks' exposure there (money s.11). */
function contagion(ctx, n) {
  const { world, tables } = ctx, B = world.banks, nN = world.dims.nNations;
  const expo = new Float64Array(nN);
  for (const L of world.credit.loans) {
    if (L.cur === n && L.bank !== n && L.bType !== BORROWER.BANK) expo[L.bank] += (L.principal + L.arrears) * fx(world, n, L.bank);
  }
  for (const b of world.credit.bonds) {
    if (b.issuer === n && b.holderType !== 'owners' && b.holder !== n) expo[b.holder] += b.face * fx(world, n, b.holder);
  }
  for (let m = 0; m < nN; m++) {
    if (m === n || !(expo[m] > 0)) continue;
    const hit = contagionHit(expo[m], B.capital[m], centralbank.hasTech(world, tables, m, centralbank.GATE.CLEARING));
    if (!(hit > 0)) continue;
    B.conf[m] = Math.max(BANK.CONF_MIN, B.conf[m] - hit);
    ctx.reason({ kind: 'bank', actor: { type: 'bank', id: m }, act: 'contagion', target: { type: 'nation', id: n },
      amount: hit, because: [{ factor: 'exposure', value: expo[m] }, { factor: 'capital', value: B.capital[m] }] });
  }
}

/**
 * writeOff(ctx, loan, amount, why) -> amount. WRITE_OFF at the lending bank (at most what is owed); adds to this
 * month's loss (lossRing, booked in bankOp). Used by firms.bankrupt, investment abandon, interbank defaults and
 * bonds (a bond record: books the bank side only, at bond.holder). `why` is for the caller's own record.
 */
export function writeOff(ctx, loan, amount, why) {
  if (loan.face !== undefined) {   // a bond held by a bank: the bonds package cuts the face itself
    return bankOp(ctx, loan.holder, OP.WRITE_OFF, HOLDER.TREASURY, loan.issuer, Math.max(0, amount), loan);
  }
  const w = Math.min(amount, loan.principal + loan.arrears);
  return bankOp(ctx, loan.bank, OP.WRITE_OFF, loan.bType, loan.bId, w, loan);
}

/** Holders of nation n (households, owners, treasury, buildings, live sites) as [type, id]; its merchants pay from the owners' cash. */
function holdersOf(world, n) {
  const out = [];
  const nat = world.states.nation;
  const nP = world.households.cash.length / nat.length;       // household groups, state-major (wave 0)
  for (let s = 0; s < nat.length; s++) if (nat[s] === n) for (let p = 0; p < nP; p++) out.push([HOLDER.HOUSEHOLDS, s * nP + p]);
  out.push([HOLDER.OWNERS, n], [HOLDER.TREASURY, n]);
  world.buildings.forEach((b, i) => { if (nat[b.state] === n) out.push([HOLDER.BUILDING, i]); });
  (world.sites ?? []).forEach((st, i) => { if (st.nation === n) out.push([HOLDER.SITE, i]); });
  return out;
}

/**
 * Quote against the same positive cash balances used to distribute losses.
 * Coin hoards reduce the aggregate deposit base but have no individual owner records.
 */
export function failureQuote(world, n, bailout, holders) {
  if (world.week < world.banks.noFailUntil?.[n] || world.banks.capital[n] >= 0) return failureCut(0, 0);
  holders ??= holdersOf(world, n);
  let cash = 0;
  for (const [type, id] of holders) {
    const c = cashCell(world, type, id);
    cash += Math.max(0, c.obj[c.key]);
  }
  return failureCut(world.banks.capital[n], world.banks.deposits[n], world.nations.ownersCash[n],
    world.nations.treasury[n], bailout, cash);
}

export function fail(ctx, n, { bailout = false } = {}) {
  const world = ctx.world, B = world.banks, week = world.week;
  if (!(B.capital[n] < 0) || week < B.noFailUntil[n]) return;
  const capital0 = B.capital[n], deposits0 = B.deposits[n], holders = holdersOf(world, n);
  const { recap, rescued, cut, share, shortfall } = failureQuote(world, n, bailout, holders);
  if (recap > 0) bankOp(ctx, n, OP.RECAP, HOLDER.OWNERS, n, recap);
  if (rescued > 0) {
    bankOp(ctx, n, OP.BAILOUT, HOLDER.TREASURY, n, rescued);
    if (world.fiscal) bookSpend(world, n, LINE.BANK_RESCUE, rescued);
  }
  let households = 0, businesses = 0, treasuryLoss = 0;
  const professions = [], nP = world.households.cash.length / world.states.nation.length;
  if (share > 0) for (const [type, id] of holders) {
    const c = cashCell(world, type, id), cash = c.obj[c.key];
    if (!(cash > 0)) continue;
    const loss = bankOp(ctx, n, OP.CUT, type, id, cash * share);
    if (type === HOLDER.TREASURY) {
      treasuryLoss = loss;
      world.flows.treasuryDepositLoss[n] += loss;
    } else if (type === HOLDER.HOUSEHOLDS) {
      households += loss;
      if (!professions.includes(id % nP)) professions.push(id % nP);
    } else businesses += loss;
  }
  B.conf[n] = Math.max(B.conf[n], BANK.CONF_AFTER_FAIL);
  B.lossRing.fill(0, n * 12, n * 12 + 12);
  B.loss12[n] = 0;
  B.panic[n] = 0;
  B.freezeUntil[n] = week + BANK.FREEZE_WEEKS;
  B.noFailUntil[n] = week + BANK.NO_FAIL_WEEKS;
  B.failures[n] += 1;
  B.room[n] = 0;
  const actor = { type: 'bank', id: n };
  ctx.reason({ kind: 'bank', actor, act: 'fail', amount: cut, because: [{ factor: 'capital', value: capital0 },
    { factor: 'deposits', value: deposits0 }, { factor: 'cut_share', value: share }, { factor: 'treasury_loss', value: treasuryLoss }, { factor: 'rescue', value: rescued }] });
  ctx.reason({ kind: 'bank', actor, act: 'recap', amount: recap });
  ctx.alert({ kind: 'bank-failure', nation: n, cut_share: share, bailout, professions, recap, rescued, treasuryLoss, households, businesses, shortfall });
  HOOKS.noteFailure(world, n, share);                       // P5-politics memories and windows
}

/** Holder types used by credit.loans borrowers beyond money.HOLDER: the banking sector of a nation (interbank). */
export const BORROWER = Object.freeze({ ...HOLDER, BANK: 8 });

// cashCell is re-exported for bankOp implementers' convenience (no other module should write cash directly).
export { cashCell };
