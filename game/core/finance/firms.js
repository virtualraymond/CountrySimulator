// Firms by vintage: covers, arrears, default, bankruptcy, mothballing, scrap (Phase 3, package C).
// Contract: core/finance/CONTRACTS.md s.2 (clearing 5 cover hook, stage 6.5), s.5. Spec: money.md s.6 (bankruptcy
// triggers, owned there), capital.md s.2.4 (mothball, sale at up to 50% off, 10% closed, bank failure),
// s.2.3 (idle decay, scrap below 40%). Test-model form: model3.py default().
// Each finished project is its own building record (a vintage) with its own loans, so vintages fail one by one.
// Money: every move is money.pay (holder to holder) or a bank op (banks.bankOp / newLoan / writeOff); this file
// never writes a cash field or a bank total itself.

import { HOLDER, pay, cashCell } from '../money.js';
import { makeBuilding } from '../state.js';
import { wageWeek } from '../households.js';
import { labourParams } from '../labour/params.js';
import * as banks from './banks.js';
import { lineOf, bookSpend, isPublicRow } from '../fiscal/budget.js';
import { finishSite as finishRail } from '../trade/rail.js';

/** Firm constants (money s.6, capital s.2.4; tune in build). */
export const FIRM = Object.freeze({
  MISSED_MONTHS: 3,         // 3 month-ends in a row with arrears -> default
  SALE_DISCOUNT: 0.5,       // sold at up to 50% off book
  CLOSE_SHARE: 0.10,        // 10% of the plant closes for good on bankruptcy (flagged: bust depth depends on it)
  FIRESALE_K: 0.6, FIRESALE_CONF: 0.3, // test model: 0.6 x capacity x unit cost x (0.3 + conf/100)
  OWNERS_CASH_SHARE: 0.5,   // the buyer pays at most half its cash
  MOTHBALL_WEEKS: 26,       // 26 loss weeks in a row -> mothball (run 0)
  SCRAP_SHARE: 0.40,        // idle capacity below 40% of built -> scrapped (closed)
});

// ---------------------------------------------------------------- pure helpers (DONE)

/**
 * firesalePrice({ debt, book, replacement, conf, buyerCash }) -> sale price. DONE (PROVISIONAL shape, contract s.11).
 * The bank asks value = max(0.5 x book, 0.6 x replacement x (0.3 + conf/100)) (at most 50% off book; the test
 * model's market value when that is higher), never more than the debt, and a buyer pays at most half its cash:
 * price = max(0, min(debt, 0.5 x buyerCash, value)). replacement: capacity x today's unit build cost.
 * An unfinished site sells for 0 (lost).
 */
export function firesalePrice({ debt, book, replacement, conf, buyerCash }) {
  const value = Math.max(FIRM.SALE_DISCOUNT * book, FIRM.FIRESALE_K * replacement * (FIRM.FIRESALE_CONF + conf / 100));
  return Math.max(0, Math.min(debt, FIRM.OWNERS_CASH_SHARE * Math.max(0, buyerCash), value));
}

/** missedStep(missedMonths, hadArrears) -> next count: +1 when the month had arrears, else 0. DONE. */
export const missedStep = (missedMonths, hadArrears) => (hadArrears ? missedMonths + 1 : 0);

/** isDefault(missedMonths) -> true at 3 or more. DONE. */
export const isDefault = (missedMonths) => missedMonths >= FIRM.MISSED_MONTHS;

/** shouldScrap(capacity, built, run) -> idle (run 0) and capacity < 40% of built. DONE. */
export const shouldScrap = (capacity, built, run) => run <= 0 && capacity < FIRM.SCRAP_SHARE * built;

// ---------------------------------------------------------------- small helpers

const nationId = (tables, n) => tables.nations.rows[n].id;

/**
 * unitBuildCost(world, tables, type, s, { base }) -> cost of one unit of capacity of building type `type` in state s.
 * Full tables: build.crewWeeks x the Hands wage + sum of build.materials qty x price. Test model (no build object):
 * buildLabourWeeks x the state wage + buildIron x the iron price. base: goods base prices, else today's prices
 * in state s. Missing type or good counts 0.
 */
export function unitBuildCost(world, tables, type, s, { base = false } = {}) {
  const bt = tables.buildings;
  const i = bt?.index?.get(type);
  if (i === undefined) return 0;
  const row = bt.rows[i];
  const nG = world.dims.nGoods;
  const priceOf = (gid) => {
    const g = tables.goods.index.get(gid);
    if (g === undefined) return 0;
    return base ? (tables.goods.rows[g].basePrice ?? 1) : world.markets.price[s * nG + g];
  };
  let crew, mats;
  if (row.build) {
    crew = row.build.crewWeeks ?? 0;
    mats = row.build.materials ?? [];
  } else {
    crew = row.buildLabourWeeks ?? 0;
    mats = row.buildIron ? [{ good: 'iron', qty: row.buildIron }] : [];
  }
  // crew cost CREW x the Hands wage (P4-labour s.4.5: CREW 20 full tables, 1 in the test model)
  const LP = labourParams(tables);
  let cost = crew * LP.CREW * wageWeek(world, tables, s, LP.ha);
  for (const m of mats) cost += m.qty * priceOf(m.good);
  return cost;
}

/** loanById(world, id) -> credit.loans record or null. Records are appended in id order: binary search, then scan. */
export function loanById(world, id) {
  const L = world.credit?.loans;
  if (!L || id == null) return null;
  let lo = 0, hi = L.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1, v = L[mid].id;
    if (v === id) return L[mid];
    if (v < id) lo = mid + 1; else hi = mid - 1;
  }
  for (let k = 0; k < L.length; k++) if (L[k].id === id) return L[k];
  return null;
}

/** owed(loan) -> principal + arrears still due on a loan record (0 for null). */
const owed = (loan) => (loan ? Math.max(0, loan.principal) + Math.max(0, loan.arrears ?? 0) : 0);

/** debtOf(world, bd) -> sum of principal + arrears over the building's loans. */
export function debtOf(world, bd) {
  let d = 0;
  for (const id of bd.loanIds ?? []) d += owed(loanById(world, id));
  return d;
}

/** The building's overdraft record (kind 'overdraft'), or null. */
function overdraftOf(world, bd) {
  for (const id of bd.loanIds ?? []) {
    const l = loanById(world, id);
    if (l && l.kind === 'overdraft') return l;
  }
  return null;
}

/** Owner holder of a building: { type: HOLDER.OWNERS | HOLDER.TREASURY, id: nation }. */
export function ownerOf(world, bd) {
  const n = bd.ownerNation ?? world.states.nation[bd.state];
  return { type: bd.ownerType ?? HOLDER.OWNERS, id: n };
}

const confOf = (world, n) => (world.banks?.conf ? world.banks.conf[n] : banks.BANK.CONF_START);
const hasBanks = (world, n) => (world.nations.banking ? world.nations.banking[n] !== banks.BANKING.NONE : true);

/**
 * Forced overdraft (bankruptcy, scrap): a building's negative cash becomes a loan of its home bank (test model
 * default(): deposits and loans both rise, capital unchanged), so the write-off that follows lands on the bank.
 * Goes onto the existing overdraft record, else a new record (no room or freeze test: the money is already out).
 */
function forceOverdraft(ctx, b) {
  const { world } = ctx;
  const bd = world.buildings[b];
  if (!(bd.cash < 0)) return;
  const n = world.states.nation[bd.state];
  if (!hasBanks(world, n) || !world.credit) return;
  let loan = overdraftOf(world, bd);
  if (!loan) {
    loan = {
      id: world.credit.nextId++, bank: n, kind: 'overdraft', bType: HOLDER.BUILDING, bId: b, cur: n,
      principal: 0, arrears: 0, rate: banks.loanRate(banks.bankRateOf(world, n), confOf(world, n)),
      weekly: 0, start: world.week, missedMonths: 0, foreign: false,
    };
    world.credit.loans.push(loan);
    (bd.loanIds ??= []).push(loan.id);
  }
  banks.bankOp(ctx, n, banks.OP.LEND, HOLDER.BUILDING, b, -bd.cash, loan);
}

// ---------------------------------------------------------------- stage functions

/**
 * initFirm(world, tables, b) -> adds the finance fields to building record b (contract s.6): vintage -1,
 * ownerNation = the state's nation, book (capacity x unit build cost at base prices), loanIds [], arrearsWeek -1
 * (contract fix: -1 = never, so week 0 is not read as arrears), missedMonths 0, lossWeeks 0, mothballed false,
 * closed false; ownerType HOLDER.OWNERS (contract addition: a bankrupt building sold to the treasury is state-owned).
 * Called by banks.initFinance for start buildings.
 */
export function initFirm(world, tables, b) {
  const bd = world.buildings[b];
  bd.vintage = -1;
  bd.ownerNation = world.states.nation[bd.state];
  bd.ownerType = HOLDER.OWNERS;
  bd.book = bd.capacity * unitBuildCost(world, tables, bd.type, bd.state, { base: true });
  bd.loanIds = [];
  bd.arrearsWeek = -1;
  bd.missedMonths = 0;
  bd.lossWeeks = 0;
  bd.mothballed = false;
  bd.closed = false;
}

/**
 * cover(ctx, b, amount) -> amount covered. The Phase 3 body of production.settle's cover (contract s.2):
 * owners (OWNERS[nation], or the treasury for a state-owned building) -> building up to their cash (never below 0);
 * then an overdraft (banks.newLoan kind 'overdraft', or LEND onto the existing record, up to
 * banks.overdraftLimit(this week's costs, conf) less overdrafts out); the rest stays negative and sets arrearsWeek.
 * No banking law (contract fix): no bank can hold arrears, so the owners cover the rest as in Phase 1 (may go < 0).
 */
export function cover(ctx, b, amount) {
  const { world } = ctx;
  if (!(amount > 0)) return 0;
  const bd = world.buildings[b];
  const n = world.states.nation[bd.state];
  const own = ownerOf(world, bd);
  if (world.fiscal && own.type === HOLDER.TREASURY) {
    // P5-budget s.5.4: the treasury covers a state-owned building in full (it may go below 0: deficit bonds at 6.4),
    // never an overdraft; booked on the building's budget line.
    pay(world, HOLDER.TREASURY, own.id, HOLDER.BUILDING, b, amount);
    bookSpend(world, own.id, lineOf(ctx.tables, bd), amount);
    return amount;
  }
  let left = amount;
  const c = cashCell(world, own.type, own.id);
  const fromOwners = Math.min(left, Math.max(0, c.obj[c.key]));
  if (fromOwners > 0) { pay(world, own.type, own.id, HOLDER.BUILDING, b, fromOwners); left -= fromOwners; }
  if (left <= 0) return amount;
  if (!hasBanks(world, n)) {
    pay(world, own.type, own.id, HOLDER.BUILDING, b, left);
    return amount;
  }
  const a = bd.acct;
  const limit = banks.overdraftLimit(a.wages + a.inputs + a.upkeep, confOf(world, n));
  const od = overdraftOf(world, bd);
  const room = Math.max(0, limit - owed(od));
  // the bank's own room and the post-failure freeze bind an existing overdraft too (newLoan tests them for new ones)
  const B = world.banks;
  const bankRoom = B && world.week >= B.freezeUntil[n] ? Math.max(0, B.room[n]) : 0;
  const want = Math.min(left, room, bankRoom);
  if (want > 0) {
    let got = 0;
    if (od) {
      got = banks.bankOp(ctx, n, banks.OP.LEND, HOLDER.BUILDING, b, want, od) || 0;
      B.room[n] -= got;
    } else {
      const loan = banks.newLoan(ctx, {
        bank: n, kind: 'overdraft', bType: HOLDER.BUILDING, bId: b, principal: want,
        rate: banks.loanRate(banks.bankRateOf(world, n), confOf(world, n)),
      });
      if (loan) { got = want; (bd.loanIds ??= []).push(loan.id); }
    }
    left -= Math.min(left, got);
  }
  if (left > 0) bd.arrearsWeek = world.week;
  return amount - left;
}

/** monthArrears(world, bd, monthStart) -> true when the building had arrears this month or still owes arrears. */
function monthArrears(world, bd, monthStart) {
  if ((bd.arrearsWeek ?? -1) >= monthStart) return true;
  if (bd.cash < 0) return true;
  for (const id of bd.loanIds ?? []) {
    const l = loanById(world, id);
    if (l && (l.arrears ?? 0) > 0) return true;
  }
  return false;
}

/**
 * weekly(ctx): stage 6.5. Loss weeks and mothballing (reason 'mothball'); month end: missedStep for every
 * building and site with arrears this month, isDefault -> bankrupt; shouldScrap -> scrap.
 * Sites: their loan record's missedMonths is counted (reason 'missed'); a site defaults only by the 52 stalled
 * weeks rule (investment.progress -> abandonSite), money s.6.
 */
export function weekly(ctx) {
  const { world, tables } = ctx;
  const B = world.buildings;
  for (let b = 0; b < B.length; b++) {
    const bd = B[b];
    if (bd.plot) continue;                                   // Cottagers' plots are no firm (P4-labour s.2)
    if (bd.closed || bd.mothballed || !(bd.run > 0) || !(bd.capacity > 0)) { bd.lossWeeks = 0; continue; }
    bd.lossWeeks = bd.acct.profit < 0 ? (bd.lossWeeks ?? 0) + 1 : 0;
    if (bd.lossWeeks >= FIRM.MOTHBALL_WEEKS) {
      bd.mothballed = true; bd.run = 0; bd.lossWeeks = 0;
      const own = ownerOf(world, bd);
      ctx.reason({
        kind: 'default', actor: { type: own.type === HOLDER.TREASURY ? 'nation' : 'owners', id: nationId(tables, own.id) },
        act: 'mothball', target: { type: 'building', id: bd.id }, amount: bd.capacity,
        because: [{ factor: 'loss_weeks', value: FIRM.MOTHBALL_WEEKS }, { factor: 'book', value: bd.book ?? 0 }],
      });
    }
  }
  if (!ctx.date?.monthEnd) return;
  const monthStart = world.week - (ctx.date.weekOfMonth ?? 0);
  for (let b = 0; b < B.length; b++) {
    const bd = B[b];
    if (bd.closed || bd.plot) continue;
    const had = monthArrears(world, bd, monthStart);
    bd.missedMonths = missedStep(bd.missedMonths ?? 0, had);
    if (had) {
      const own = ownerOf(world, bd);
      ctx.reason({
        kind: 'default', actor: { type: own.type === HOLDER.TREASURY ? 'nation' : 'owners', id: nationId(tables, own.id) },
        act: 'missed', target: { type: 'building', id: bd.id }, amount: bd.missedMonths,
        because: [{ factor: 'missed_months', value: bd.missedMonths }, { factor: 'debt', value: debtOf(world, bd) - Math.min(0, bd.cash) }],
      });
    }
    if (isDefault(bd.missedMonths)) bankrupt(ctx, b);
  }
  for (let b = 0; b < B.length; b++) {
    const bd = B[b];
    if (!bd.closed && !bd.plot && shouldScrap(bd.capacity, bd.built, bd.run)) scrap(ctx, b);
  }
  const S = world.sites ?? [];
  for (let i = 0; i < S.length; i++) {
    const site = S[i];
    if (site.done) continue;
    const loan = loanById(world, site.loanId);
    if (!loan) continue;
    const had = (loan.arrears ?? 0) > 0;
    loan.missedMonths = missedStep(loan.missedMonths ?? 0, had);
    if (had) {
      ctx.reason({
        kind: 'default', actor: { type: 'owners', id: nationId(tables, site.owner) }, act: 'missed',
        target: { type: 'site', id: site.id }, amount: loan.missedMonths,
        because: [{ factor: 'missed_months', value: loan.missedMonths }, { factor: 'debt', value: owed(loan) }],
      });
    }
  }
}

/**
 * bankrupt(ctx, b): the lending bank takes building b. Its negative cash first becomes an overdraft (forced, test
 * model); firesalePrice(debt, book, replacement = capacity x today's unit build cost, conf of the home bank, buyer
 * cash); buyer = owners' pool of its nation if it has cash, else the treasury, else nobody (scrap); the price is paid
 * buyer -> building and repays every loan pro rata to what it owes (REPAY), the rest is banks.writeOff; capacity and
 * built x (1 - 0.10); arrears cleared; new owner (ownerType), book = price paid, unmothballed (debt-free, test model).
 * Reasons 'bankrupt' (amount written off), 'sold' (amount price).
 */
export function bankrupt(ctx, b) {
  const { world, tables } = ctx;
  const bd = world.buildings[b];
  const n = world.states.nation[bd.state];
  forceOverdraft(ctx, b);
  const loans = [];
  for (const id of bd.loanIds ?? []) { const l = loanById(world, id); if (l && owed(l) > 0) loans.push(l); }
  let debt = 0;
  for (const l of loans) debt += owed(l);
  debt += Math.max(0, -bd.cash); // only when no bank could take the overdraft (stays as the owners' loss)
  const conf = confOf(world, n);
  const replacement = bd.capacity * unitBuildCost(world, tables, bd.type, bd.state);
  const oc = world.nations.ownersCash[n], tr = world.nations.treasury[n];
  const buyer = oc > 0 ? { type: HOLDER.OWNERS, id: n, cash: oc } : tr > 0 ? { type: HOLDER.TREASURY, id: n, cash: tr } : null;
  const price = buyer ? firesalePrice({ debt, book: bd.book ?? 0, replacement, conf, buyerCash: buyer.cash }) : 0;
  if (price > 0) pay(world, buyer.type, buyer.id, HOLDER.BUILDING, b, price);
  let lost = 0;
  const loanDebt = debt - Math.max(0, -bd.cash);
  for (const l of loans) {
    const L = owed(l);
    const back = loanDebt > 0 ? Math.min(L, price * L / loanDebt) : 0;
    if (back > 0) banks.bankOp(ctx, l.bank, banks.OP.REPAY, HOLDER.BUILDING, b, back, l);
    const rest = L - back;
    if (rest > 0) { banks.writeOff(ctx, l, rest, 'bankrupt'); lost += rest; }
  }
  const bank = { type: 'bank', id: nationId(tables, n) };
  ctx.reason({
    kind: 'default', actor: bank, act: 'bankrupt', target: { type: 'building', id: bd.id }, amount: lost,
    because: [{ factor: 'missed_months', value: bd.missedMonths ?? 0 }, { factor: 'debt', value: debt }, { factor: 'book', value: bd.book ?? 0 }],
  });
  bd.loanIds = [];
  bd.missedMonths = 0; bd.arrearsWeek = -1; bd.lossWeeks = 0;
  if (!buyer) { scrap(ctx, b); return; }
  ctx.reason({
    kind: 'default', actor: bank, act: 'sold', target: { type: 'building', id: bd.id }, amount: price,
    to: { type: buyer.type === HOLDER.OWNERS ? 'owners' : 'nation', id: nationId(tables, n) },
    because: [{ factor: 'book', value: bd.book ?? 0 }, { factor: 'price', value: price }, { factor: 'debt', value: debt }],
  });
  bd.capacity *= 1 - FIRM.CLOSE_SHARE;
  bd.built *= 1 - FIRM.CLOSE_SHARE;
  bd.ownerType = buyer.type; bd.ownerNation = n;
  bd.book = price;
  bd.mothballed = false;
}

/** abandonSite(ctx, i): an unfinished site is lost: its loan written off; its cash left goes to its owners. Reason 'abandon'. */
export function abandonSite(ctx, i) {
  const { world, tables } = ctx;
  const site = world.sites[i];
  if (site.done) return;
  const loan = loanById(world, site.loanId);
  const L = owed(loan);
  if (L > 0) banks.writeOff(ctx, loan, L, 'abandon');
  // P5-budget: the cash goes back to whoever funded the site (treasury for works / state sites)
  if (site.cash > 0) pay(world, HOLDER.SITE, i, site.ownerType ?? HOLDER.OWNERS, site.owner, site.cash);
  site.done = true;
  site.abandoned = true;
  ctx.reason({
    kind: 'default', actor: { type: 'bank', id: nationId(tables, loan ? loan.bank : site.nation) }, act: 'abandon',
    target: { type: 'site', id: site.id }, amount: L,
    because: [{ factor: 'debt', value: L }, { factor: 'book', value: site.cost ?? 0 }],
  });
}

/**
 * openVintage(ctx, i) -> building index. A finished site becomes a new building record (makeBuilding + initFirm,
 * vintage = week, book = site cost, its loan converted to a 520-week term loan of the building: kind 'term',
 * borrower BUILDING, start = week, weekly = principal / 520); the site's cash left goes to the building;
 * site.done = true. Upkeep starts (production). Reason 'finish' is written by investment.
 */
export function openVintage(ctx, i) {
  const { world, tables } = ctx;
  const site = world.sites[i];
  const stateId = tables.states.rows[site.state].id;
  const b = world.buildings.length;
  const bd = makeBuilding(tables, { id: `${site.type}.${stateId}.v${world.week}.${site.id}`, type: site.type, state: site.state, capacity: site.size });
  world.buildings.push(bd);
  initFirm(world, tables, b);
  bd.vintage = world.week;
  bd.book = site.cost;
  bd.ownerNation = site.owner;
  if (site.ownerType !== undefined) {               // P5-budget s.5.4: works / state sites open TREASURY-owned (R11)
    bd.ownerType = site.ownerType;
    bd.purpose = site.purpose;
  }
  if (world.fiscal) {
    bd.runCap = 1; bd.upkeepFund = 1; bd.profitMonth = 0;
    if (isPublicRow(tables, bd.type)) bd.ownerType = HOLDER.TREASURY;
  }
  const loan = loanById(world, site.loanId);
  if (loan) {
    loan.kind = 'term'; loan.bType = HOLDER.BUILDING; loan.bId = b;
    loan.start = world.week; loan.weekly = loan.principal / banks.BANK.TERM_WEEKS;
    if (owed(loan) > 0) bd.loanIds.push(loan.id);
  }
  if (site.cash > 0) pay(world, HOLDER.SITE, i, HOLDER.BUILDING, b, site.cash);
  site.done = true;
  finishRail(world, tables, site);   // P10 rail lines: a railway site lays its track levels on its leg
  if (ctx.scratch) ctx.scratch.prod = null; // production's per-week index is rebuilt with the new record
  return b;
}

/**
 * scrap(ctx, b): closed = true, run 0, capacity 0; held goods stay owned until sold; loans left are written off
 * (a negative cash first becomes a forced overdraft, so it is written off too). Reason 'scrap', amount written off.
 */
export function scrap(ctx, b) {
  const { world, tables } = ctx;
  const bd = world.buildings[b];
  forceOverdraft(ctx, b);
  let lost = 0;
  for (const id of bd.loanIds ?? []) {
    const l = loanById(world, id);
    const L = owed(l);
    if (L > 0) { banks.writeOff(ctx, l, L, 'scrap'); lost += L; }
  }
  const cap = bd.capacity;
  bd.loanIds = [];
  bd.closed = true; bd.run = 0; bd.capacity = 0; bd.mothballed = false;
  const own = ownerOf(world, bd);
  ctx.reason({
    kind: 'default', actor: { type: own.type === HOLDER.TREASURY ? 'nation' : 'owners', id: nationId(tables, own.id) },
    act: 'scrap', target: { type: 'building', id: bd.id }, amount: lost,
    because: [{ factor: 'capacity', value: cap }, { factor: 'built', value: bd.built }, { factor: 'debt', value: lost }],
  });
}
