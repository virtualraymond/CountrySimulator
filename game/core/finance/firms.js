// Firms by vintage: covers, arrears, default, bankruptcy, mothballing, scrap (Phase 3, package C).
// Contract: core/finance/CONTRACTS.md s.2 (clearing 5 cover hook, stage 6.5), s.5. Spec: money.md s.6 (bankruptcy
// triggers, owned there), capital.md s.2.4 (mothball, sale at up to 50% off, 10% closed, bank failure),
// s.2.3 (idle decay, scrap below 40%). Test-model form: model3.py default().
// Each finished project is its own building record (a vintage) with its own loans, so vintages fail one by one.
// Money: every move is money.pay (holder to holder) or a bank op (banks.bankOp / newLoan / writeOff); this file
// never writes a cash field or a bank total itself.

import { HOLDER, pay, cashCell } from '../money.js';
import { makeBuilding, mothCap, openCap } from '../state.js';
import { wageWeek } from '../households.js';
import { labourParams } from '../labour/params.js';
import { ensureStaff, expectedWeek, linesOf } from '../labour/market.js';
import * as banks from './banks.js';
import { lineOf, bookSpend, bookUnpaid, bookPaid, isPublicRow, stateOwnedRow, capped } from '../fiscal/budget.js';
import { finishSite as finishRail } from '../trade/rail.js';
import { serviceOf, ownCostPerCp, cpPrice } from './construction.js';

/** Firm constants (money s.6, capital s.2.4; tune in build). */
export const FIRM = Object.freeze({
  MISSED_MONTHS: 3,         // 3 month-ends in a row with arrears -> default
  MOTHBALL_WEEKS: 26,       // loss weeks are counted for screens only: since 17 Dec 2026 no loss mothballing (closure rule; was owner answer E)
  MOTHBALL_LEVEL: 1,        // capacity units a mothball step takes (one level; capital.md s.2.4): full tables
  REOPEN_LEVEL: 1,          // capacity units a month-end reopening gives back (one level; owner answer E): full tables
  TEST_LEVEL_SHARE: 0.1,    // test model (capacity in jobs): one level = 10% of the building's built capacity (firms
                            // audit Q5 (a), owner 16 Dec 2026); a buildings row's own `levelSize` wins (levelOf)
  SCRAP_SHARE: 0.40,        // idle capacity below 40% of built -> scrapped (closed)
  COVER_MOTH_WEEKS: 4,      // unused since the 17 Dec 2026 closure rule (was owner answer I3: an uncovered loss mothballed a level)
                            // per building (the labour cooldown P10.COOL); was every week, a cascade once the pool was empty
});

/** A building whose open levels fall to this share of its capacity is mothballed whole (rounding guard). */
const MOTH_EPS = 1e-9;

/**
 * levelOf(tables, bd, full = MOTHBALL_LEVEL) -> capacity units of one level of building bd (mothball and reopen steps):
 * the buildings row's `levelSize` when it has one; a test-model row (capacity in jobs: `output` given) TEST_LEVEL_SHARE x
 * built (firms audit Q5 (a), owner answer of 16 Dec 2026: one job was 0.2-4% of a test building, so mothballing never
 * showed in a test scenario); full tables `full` (one level). 0 for a building with nothing built.
 */
export function levelOf(tables, bd, full = FIRM.MOTHBALL_LEVEL) {
  const row = tables.buildings?.rows[tables.buildings.index?.get(bd.type)];
  if (typeof row?.levelSize === 'number' && row.levelSize > 0) return row.levelSize;
  if (typeof row?.output === 'string') return FIRM.TEST_LEVEL_SHARE * Math.max(0, bd.built ?? bd.capacity ?? 0);
  return full;
}

// ---------------------------------------------------------------- pure helpers (DONE)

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
  let perCp = LP.CREW * wageWeek(world, tables, s, LP.ha);
  if (row.build && serviceOf(tables) >= 0) {
    // construction sector (specs/CONSTRUCTION-SECTOR.md s.4): a CP costs what its own crews cost (the crew-week plus the
    // timber-and-brick bill); today's cost is the construction price when that is lower; the bill left is the fittings
    perCp = ownCostPerCp(world, tables, s, (g) => (base ? (tables.goods.rows[g].basePrice ?? 1) : world.markets.price[s * nG + g]));
    const p = base ? 0 : cpPrice(world, tables, s);
    if (p > 0 && p < perCp) perCp = p;
  }
  let cost = crew * perCp;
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
  const loan = ensureOverdraft(ctx, b);
  if (loan) banks.bankOp(ctx, loan.bank, banks.OP.LEND, HOLDER.BUILDING, b, -bd.cash, loan);
}

/** ensureOverdraft(ctx, b) -> the building's overdraft record at its home bank (made when missing), or null (no bank, no credit book). */
function ensureOverdraft(ctx, b) {
  const { world } = ctx;
  const bd = world.buildings[b];
  const n = world.states.nation[bd.state];
  if (!hasBanks(world, n) || !world.credit) return null;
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
  return loan;
}

/**
 * takeOver(ctx, b, all) -> amount the treasury paid. Owner answer NQ5 (b) of 16 Dec 2026 (REVIEW-MONEY-FLOW s.8.5): when
 * a treasury-owned building is scrapped or goes bankrupt, its treasury takes over its unpaid loss, never the bank (was:
 * forceOverdraft lent the hole from the home bank and wrote it off, Yorsevholm's Panic at week 3). The treasury pays
 * the building's negative cash in (TREASURY -> building), then its loans: all that is owed when `all` (scrap: the
 * building is gone), else their arrears (bankruptcy: the loans run on); each loan payment is repaid at once (REPAY).
 * Not capped by the revenue cap (N2 (a)): a treasury below 0 then goes the bond / cap way. Booked on the building's
 * line: the hole as paid only (spendTotal; it was booked as the month's spending when it arose, R2-Q4 (b)), the loans
 * as spending (bookSpend). Nothing for a building of the owners.
 */
function takeOver(ctx, b, all) {
  const { world, tables } = ctx, bd = world.buildings[b], own = ownerOf(world, bd);
  if (own.type !== HOLDER.TREASURY) return 0;
  const line = lineOf(tables, bd);
  let paid = 0;
  if (bd.cash < 0) {
    const x = -bd.cash;
    pay(world, HOLDER.TREASURY, own.id, HOLDER.BUILDING, b, x);
    if (world.fiscal && line >= 0) bookPaid(world, own.id, line, x);
    paid += x;
    // review fix (NQ5 round): the hole is paid, so cover's unpaid mark restarts at 0 (else a new hole would not be booked
    // as the month's spending, R2-Q4 (b), until it outgrew the old one)
    if (bd.unpaid !== undefined) bd.unpaid = 0;
  }
  for (const id of bd.loanIds ?? []) {
    const l = loanById(world, id);
    const x = l ? (all ? owed(l) : Math.max(0, l.arrears ?? 0)) : 0;
    if (!(x > 0)) continue;
    pay(world, HOLDER.TREASURY, own.id, HOLDER.BUILDING, b, x);
    if (world.fiscal && line >= 0) bookSpend(world, own.id, line, x);
    banks.bankOp(ctx, l.bank, banks.OP.REPAY, HOLDER.BUILDING, b, x, l);
    paid += x;
  }
  return paid;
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
  // owner Q8 of 16 Dec 2026: the warm-up's stage A runs the loss weeks and mothballing, so a frozen start row may carry
  // them (startBuildings lossWeeks / mothballed, set by createWorld); any other building starts at 0 / not mothballed
  bd.lossWeeks = bd.lossWeeks > 0 ? bd.lossWeeks : 0;
  bd.mothballed = bd.mothballed === true;
  bd.closed = false;
}

/**
 * cover(ctx, b, amount) -> amount covered (P10 s.6.2 with the owner decision Q2 of 16 Dec 2026, reference rule): a
 * building with no reserve left passes its loss to its owners as a negative dividend: OWNERS[nation] -> building.
 * The owners' pool has a floor at 0 (firms audit Q4 (b), owner answer of 16 Dec 2026: owners cannot spend money they
 * do not have): they pay min(amount, their cash); when they cannot pay it all, the building does not mothball (the
 * 17 Dec 2026 closure rule replaced answer E / I3): bd.coverShortWk = this week, and next week's labour decide() lays
 * it off one step. What is left unpaid stays a hole in
 * its cash: its loan service then falls into arrears at stage 6.3 and the missed-months default path takes it
 * (monthStep, bankrupt). A state-owned building: the treasury pays it all, booked on its budget line (P5-budget s.5.4),
 * except while the nation's spending is capped at revenue (fiscal/budget.js capped: the unclaimed lands, a default
 * spell, an unsold overdraft carried with no bond buyer): owner answer to WARMUP-REPORT N2 (a), 16 Dec 2026, the treasury
 * then pays only from cash above 0, like an owners' pool (the covers were the one treasury spending the cap's line
 * levels did not reach); the rest stays a hole in the building's cash, paid first when the treasury has cash again, and
 * a state-owned firm (not a public building: its run is its line's level, runCaps) is laid off as above. The
 * unpaid part is booked as the month's spending for the cap (budget.bookUnpaid; owner answer R2-Q4 (b)).
 */
export function cover(ctx, b, amount) {
  const { world } = ctx;
  if (!(amount > 0)) return 0;
  const bd = world.buildings[b];
  const own = ownerOf(world, bd);
  let paid = amount;
  if (own.type === HOLDER.OWNERS) paid = Math.min(amount, Math.max(0, world.nations.ownersCash[own.id]));
  const capT = own.type === HOLDER.TREASURY && world.fiscal && capped(ctx.tables, world, own.id);
  if (capT) paid = Math.min(amount, Math.max(0, world.nations.treasury[own.id]));
  if (paid > 0) pay(world, own.type, own.id, HOLDER.BUILDING, b, paid);
  if (paid > 0 && world.fiscal && own.type === HOLDER.TREASURY) bookSpend(world, own.id, lineOf(ctx.tables, bd), paid);
  // owner answer to REVIEW-MONEY-FLOW R2-Q4 (b), 16 Dec 2026: the unpaid part counts as the month's spending under the cap.
  // Review fix (round 3): settle calls cover every week with the building's WHOLE shortfall (the hole carried in plus the
  // week's loss), so only what the hole grew by since the last week's cover is booked (bd.unpaid / unpaidWk); the hole
  // carried in was booked in the week it arose (was: the whole hole again every week, so 4 x the hole a month).
  if (capT) {
    const unpaid = amount - paid, prev = (bd.unpaidWk ?? -Infinity) >= world.week - 1 ? (bd.unpaid ?? 0) : 0;
    if (unpaid > prev) bookUnpaid(world, own.id, lineOf(ctx.tables, bd), unpaid - prev);
    bd.unpaid = unpaid; bd.unpaidWk = world.week;
  }
  if (capT && isPublicRow(ctx.tables, bd.type)) return paid;
  // 17 Dec 2026 closure rule (replaced owner answer I3 / E: an unpaid cover mothballing a level): no mothballing; the week is
  // recorded and labour decide() lays the building off one step next week (it cannot pay its staff). Optional: old saves have none.
  if (paid < amount && !bd.plot && !bd.closed && !bd.mothballed) bd.coverShortWk = world.week;
  return paid;
}

/** monthArrears(world, bd, monthStart) -> true when the building had arrears this month or still owes arrears. */
function monthArrears(world, bd, monthStart) {
  if ((bd.arrearsWeek ?? -1) >= monthStart) return true;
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
  mothballStep(ctx);
  if (!ctx.date?.monthEnd) return;
  monthStep(ctx, B, world, tables);
}

/**
 * mothballStep(ctx): weekly loss weeks and mothballing (the first step of weekly): an open non-plot building whose
 * margin EMA is below 0 this week (revE < costE: the signal the wage rules use; firms audit Q3 (a), owner answer of
 * 16 Dec 2026: one profitable week no longer restarts the count of a building losing on average) counts a loss week,
 * else 0; whatever its run (firms audit B1: a building planned or staffed down to run 0 still pays its staff, upkeep and
 * loans). Since the 17 Dec 2026 closure rule it only counts: no mothballing (labour decide() lays off instead). Also run alone by the warm-up's stage A
 * (owner Q8 of 16 Dec 2026, tools/stagea.js), which has no firms stage.
 */
export function mothballStep(ctx) {
  const { world, tables } = ctx;
  const B = world.buildings;
  for (let b = 0; b < B.length; b++) {
    const bd = B[b];
    if (bd.plot) continue;                                   // Cottagers' plots are no firm (P4-labour s.2)
    // warm-up converge fix: a public building (school, offices, ...) sells nothing by design: its costs are its budget
    // line (P5-budget R11; its run follows the line's level), so its "loss" is not a firm's loss. Was: every public
    // building had 26 loss weeks in its first half year and was mothballed for good (stage A, and in a game)
    if (tables.buildings?.rows[tables.buildings.index?.get(bd.type)]?.public === true) { bd.lossWeeks = 0; continue; }
    if (bd.closed || bd.mothballed || !(bd.capacity > 0)) { bd.lossWeeks = 0; continue; }
    bd.lossWeeks = bd.revE < bd.costE ? (bd.lossWeeks ?? 0) + 1 : 0;
  }
}

/**
 * mothballLevel(ctx, b, because) -> capacity units mothballed (now only the player's idle order): owner answer E (16 Dec 2026; capital.md s.2.4 "owners
 * mothball one level"): ONE level (levelOf, at most the open levels) of building b is mothballed, not the building;
 * its loss count starts again. Its last level mothballed = the whole building (mothballed, run 0). Called after 26
 * loss weeks (mothballStep) or at once when its owners cannot cover its loss (cover; firms audit Q4 (b)).
 * Reason 'default' / 'mothball' (because: the caller's, then book, mothballed and capacity).
 */
export function mothballLevel(ctx, b, because = []) {
  const { world, tables } = ctx, bd = world.buildings[b];
  const open = openCap(bd), lvl = Math.min(levelOf(tables, bd), open);
  bd.lossWeeks = 0;
  if (!(lvl > 0)) return 0;
  bd.moth = mothCap(bd) + lvl;
  if (!(open - lvl > MOTH_EPS * bd.capacity)) { bd.moth = bd.capacity; bd.mothballed = true; bd.run = 0; }
  else bd.run = Math.min(bd.run, (bd.capacity - bd.moth) / bd.capacity);
  const own = ownerOf(world, bd);
  ctx.reason({
    kind: 'default', actor: { type: own.type === HOLDER.TREASURY ? 'nation' : 'owners', id: nationId(tables, own.id) },
    act: 'mothball', target: { type: 'building', id: bd.id }, amount: lvl,
    because: [...because, { factor: 'book', value: bd.book ?? 0 },
      { factor: 'mothballed', value: bd.moth }, { factor: 'capacity', value: bd.capacity }],
  });
  return lvl;
}

/**
 * reopenLevel(ctx, b, because = []) -> capacity units reopened (0 when none is mothballed): owner answer E of 16 Dec 2026
 * (money.md s.7 "a mothballed level ... can reopen"): ONE mothballed level (levelOf with REOPEN_LEVEL, at most the
 * mothballed capacity) runs again; what idle decay took from it stays lost (capital.md s.2.3). The callers check the
 * gates once a month (game: investment.reopen; warm-up: tools/warmup.js reopenStep). Staff are hired back by the labour
 * rules (no money moves): firms audit B2 (16 Dec 2026), the building restarts like a new vintage: its margin EMAs are
 * set to the expected full-run week of its open levels at today's prices and its wage (labour expectedWeek, as
 * ensureStaff does for a new building; was: the EMAs had decayed together while it was mothballed, so the old losing
 * margin stayed and the labour rules never hired), opened = this week (it hires for its first quarter), loss count 0.
 * Reason 'default' / 'reopen' (because: the callers' return, hurdle and run).
 */
export function reopenLevel(ctx, b, because = []) {
  const { world, tables } = ctx, bd = world.buildings[b];
  const m = mothCap(bd);
  if (!(m > 0) || bd.closed) return 0;
  const lvl = Math.min(levelOf(tables, bd, FIRM.REOPEN_LEVEL), m), left = m - lvl;
  bd.mothballed = false;
  if (left > MOTH_EPS * bd.capacity) bd.moth = left; else delete bd.moth;
  if (!bd.plot && Array.isArray(bd.emp) && bd.capacity > 0 && world.labour?.wage) {
    const e = expectedWeek(world, tables, bd, linesOf(tables, labourParams(tables), bd), bd.wage);
    const share = openCap(bd) / bd.capacity;
    bd.revE = e.rev * share; bd.costE = e.cost * share;
    bd.opened = world.week;
  }
  bd.lossWeeks = 0;
  const own = ownerOf(world, bd);
  ctx.reason({
    kind: 'default', actor: { type: own.type === HOLDER.TREASURY ? 'nation' : 'owners', id: nationId(tables, own.id) },
    act: 'reopen', target: { type: 'building', id: bd.id }, amount: lvl,
    because: [...because, { factor: 'mothballed', value: left > MOTH_EPS * bd.capacity ? left : 0 }],
  });
  return lvl;
}

/**
 * monthStep: weekly's month-end part (missed months, bankruptcy, scrap, sites). Buildings (firms audit B4, kept): with
 * the owners' pool floored at 0 (cover, audit Q4 (b)) a building whose owners cannot cover it is left short of its loan
 * service (arrears at stage 6.3) or below 0 cash, so this missed-months path to bankrupt is live again.
 */
function monthStep(ctx, B, world, tables) {
  const monthStart = world.week - (ctx.date.weekOfMonth ?? 0);
  for (let b = 0; b < B.length; b++) {
    const bd = B[b];
    if (bd.closed || bd.plot) continue;
    if (bd.bankHeld) {   // held by the bank: it cannot default again; the sale is tried at every month end (investors with the cash and a return above the loan rate)
      bd.missedMonths = 0; bd.arrearsWeek = -1;
      sellHeld(ctx, b);
      continue;
    }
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
  // owner answer NQ5 (c) of 16 Dec 2026 (REVIEW-MONEY-FLOW s.8.5): the idle rule never scraps a public building (its
  // run is its budget line's level, runCaps: a line at 0 runs it at 0 without making it idle plant)
  for (let b = 0; b < B.length; b++) {
    const bd = B[b];
    if (!bd.closed && !bd.plot && !stateOwnedRow(tables, bd.type) && shouldScrap(bd.capacity, bd.built, bd.run)) scrap(ctx, b);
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
 * bankrupt(ctx, b): the owners of building b are in default (FIRM.MISSED_MONTHS of arrears). Owner decision of 17 Dec 2026: it is
 * NOT fire-sold or scrapped: the lending bank holds it (hold) and keeps it running, its profit goes to the loan, and the bank
 * sells it when the nation's investors pay a fair price (sellHeld). Nothing is written off here and no capacity closes.
 * A treasury-owned building passes its hole to its treasury instead (takeOver, owner answer NQ5 (b)). Its negative cash first becomes an
 * overdraft of the home bank (forced). Without a loan there is nothing for a bank to hold: the owners keep it (counters reset).
 * Reason 'default' / 'bankrupt' (actor the bank, amount the debt owed; factors missed_months, debt, book, bank_holds).
 */
export function bankrupt(ctx, b) {
  const { world, tables } = ctx;
  const bd = world.buildings[b];
  if (bd.bankHeld) return;
  // owner answer NQ5 (b): a treasury-owned building's default passes to its treasury, never to the bank: the treasury
  // pays its hole and its loans' arrears (takeOver); the loans run on, the building stays the state's (no sale)
  const own = ownerOf(world, bd);
  if (own.type === HOLDER.TREASURY) {
    const paid = takeOver(ctx, b, false);
    bd.missedMonths = 0; bd.arrearsWeek = -1;
    // (review fix: the paying treasury is the owner's, own.id, which differs from the state's nation after a cession)
    ctx.reason({
      kind: 'default', actor: { type: 'nation', id: nationId(tables, own.id) }, act: 'takeover', target: { type: 'building', id: bd.id },
      amount: paid, because: [{ factor: 'missed_months', value: FIRM.MISSED_MONTHS }, { factor: 'treasury_cash', value: world.nations.treasury[own.id] }],
    });
    return;
  }
  forceOverdraft(ctx, b);
  const loans = owedLoans(world, bd);
  if (!loans.length) { bd.missedMonths = 0; bd.arrearsWeek = -1; return; }   // no loan: no bank to hold it, the owners keep covering it
  let debt = 0;
  for (const l of loans) debt += owed(l);
  ctx.reason({
    kind: 'default', actor: { type: 'bank', id: nationId(tables, loans[0].bank) }, act: 'bankrupt', target: { type: 'building', id: bd.id }, amount: debt,
    because: [{ factor: 'missed_months', value: bd.missedMonths ?? 0 }, { factor: 'debt', value: debt }, { factor: 'book', value: bd.book ?? 0 }, { factor: 'bank_holds', value: 1 }],
  });
  hold(ctx, b, loans[0].bank);
}

/**
 * hold(ctx, b, bank): the bank holds building b (bd.bankHeld, bd.heldBy = the bank's nation index, bd.heldSince = week; per-building
 * fields set when it happens, none in a fresh world). The owners get no more dividends and pay no more in (production.settle ->
 * heldSettle); the missed-months counter and arrears mark stay idle, so it cannot default again while held. Used by bankrupt() and
 * by the finished building of a foreclosed site (investment.progress).
 */
export function hold(ctx, b, bank) {
  const { world } = ctx;
  const bd = world.buildings[b];
  bd.bankHeld = true; bd.heldBy = bank; bd.heldSince = world.week;
  bd.missedMonths = 0; bd.arrearsWeek = -1; bd.lossWeeks = 0;
}

/** owedLoans(world, bd) -> the building's loan records with something owed. */
function owedLoans(world, bd) {
  const out = [];
  for (const id of bd.loanIds ?? []) { const l = loanById(world, id); if (l && owed(l) > 0) out.push(l); }
  return out;
}

/**
 * heldPrice(world, tables, b) -> { debt, replacement, price } of a bank-held building: price = min(debt owed, replacement), replacement
 * = capacity x today's unit build cost in its state. The one price of every sale of a held building (investors or the state).
 */
export function heldPrice(world, tables, b) {
  const bd = world.buildings[b];
  let debt = 0;
  for (const l of owedLoans(world, bd)) debt += owed(l);
  const replacement = bd.capacity * unitBuildCost(world, tables, bd.type, bd.state);
  return { debt, replacement, price: Math.max(0, Math.min(debt, replacement)) };
}

/**
 * heldSettle(ctx, b, avail, reserve) -> 0 (the dividend). Called by production.settle for a bank-held building instead of the owners'
 * cover / dividend rule. avail = cash less the week's loan service. A loss (avail < 0) is met by the bank lending further on its loan
 * (the debt grows; forced, no room test, as a foreclosed site is funded); cash above the reserve goes to the loan (REPAY, arrears first),
 * so all its profit services the loan. The owners pay nothing in and take nothing out.
 */
export function heldSettle(ctx, b, avail, reserve) {
  const { world } = ctx;
  const bd = world.buildings[b];
  const loans = owedLoans(world, bd);
  if (avail < 0) {
    const loan = loans[0] ?? ensureOverdraft(ctx, b);
    if (loan) banks.bankOp(ctx, loan.bank, banks.OP.LEND, HOLDER.BUILDING, b, -avail, loan);
    return 0;
  }
  let sweep = avail - reserve;
  for (const l of loans) {
    if (!(sweep > 0)) break;
    const x = Math.min(sweep, owed(l));
    if (x > 0) { banks.bankOp(ctx, l.bank, banks.OP.REPAY, HOLDER.BUILDING, b, x, l); sweep -= x; }
  }
  return 0;
}

/** Registered by investment.js (it imports this file: no import back). fn(ctx, b, price) -> { ret, need }: the building's yearly margin over the price, and the loan-rate hurdle. */
// var, no initialiser: investment.js registers while this file may still be loading (import cycle through banks.js)
var heldReturnFn;
export function setHeldReturn(fn) { heldReturnFn = fn; }

/**
 * sellHeld(ctx, b) -> true when the building left the bank (sold, or nothing owed). Tried at every month end for every bank-held building
 * (monthStep) and when a foreclosed site's building opens. Price = heldPrice. The nation's investors (the owners' pool) buy when (a) the
 * pool holds the full price in cash and (b) the yearly margin of the building at today's prices and wages in its own state over the price beats
 * the loan-rate hurdle (investment.heldReturn). Otherwise it stays held. No automatic treasury buyer: the player buys with buy_held.
 */
export function sellHeld(ctx, b) {
  const { world, tables } = ctx;
  const bd = world.buildings[b];
  const { debt, price } = heldPrice(world, tables, b);
  if (!(debt > 0)) { release(bd); return true; }
  if (!(price > 0)) return false;
  const n = world.states.nation[bd.state];
  if (!(world.nations.ownersCash[n] >= price)) return false;
  const r = heldReturnFn ? heldReturnFn(ctx, b, price) : null;
  if (!r || !(r.ret > r.need)) return false;
  sellHeldTo(ctx, b, { type: HOLDER.OWNERS, id: n }, price);
  return true;
}

/** release(bd): the bank lets go of a building with nothing owed (its own profit repaid the loan): the owners have it back. */
function release(bd) {
  delete bd.bankHeld; delete bd.heldBy; delete bd.heldSince;
  bd.loanIds = [];
}

/**
 * sellHeldTo(ctx, b, buyer, price): the sale. buyer { type: HOLDER.OWNERS | HOLDER.TREASURY, id: nation } pays the price into the building,
 * which REPAYs the loans pro rata to what each owes; the unpaid rest is written off now (why 'foreclosed': the only place a loss is booked),
 * the building is debt-free and the buyer's (ownerType, ownerNation, book = price). Reasons 'default' / 'sold' (amount price; factor written_off).
 */
export function sellHeldTo(ctx, b, buyer, price) {
  const { world, tables } = ctx;
  const bd = world.buildings[b];
  const loans = owedLoans(world, bd);
  let debt = 0;
  for (const l of loans) debt += owed(l);
  const n = world.states.nation[bd.state];
  pay(world, buyer.type, buyer.id, HOLDER.BUILDING, b, price);
  let lost = 0;
  for (const l of loans) {
    const L = owed(l);
    const back = debt > 0 ? Math.min(L, price * L / debt) : 0;
    if (back > 0) banks.bankOp(ctx, l.bank, banks.OP.REPAY, HOLDER.BUILDING, b, back, l);
    const rest = L - back;
    if (rest > 1e-9) { banks.writeOff(ctx, l, rest, 'foreclosed'); lost += rest; }
  }
  ctx.reason({
    kind: 'default', actor: { type: 'bank', id: nationId(tables, bd.heldBy ?? n) }, act: 'sold', target: { type: 'building', id: bd.id }, amount: price,
    to: { type: buyer.type === HOLDER.OWNERS ? 'owners' : 'nation', id: nationId(tables, buyer.id) },
    because: [{ factor: 'book', value: bd.book ?? 0 }, { factor: 'price', value: price }, { factor: 'debt', value: debt }, { factor: 'written_off', value: lost }],
  });
  bd.loanIds = [];
  delete bd.bankHeld; delete bd.heldBy; delete bd.heldSince;
  bd.missedMonths = 0; bd.arrearsWeek = -1; bd.lossWeeks = 0;
  bd.ownerType = buyer.type; bd.ownerNation = buyer.id;
  bd.book = price;
}

/**
 * foreclose(ctx, i, because): a site stuck for INVEST.STUCK_WEEKS (17 Dec 2026: never abandoned). Only when a bank loan is still
 * owed (else it just waits). The site's cash is paid to the bank against the loan (REPAY). A building site of the owners:
 * site.foreclosed = true (+ site.bank = the lending bank), the site stays live, orders its materials and builds; investment.progress
 * funds it by raising its credit line on the same loan. A method switch (site.retool): only the cash goes to the bank, the
 * building stays its owners' and the switch keeps waiting. Treasury sites are never foreclosed. Reason 'default' / 'foreclose'.
 */
export function foreclose(ctx, i, because = []) {
  const { world, tables } = ctx;
  const site = world.sites[i];
  if (site.done || site.abandoned || site.foreclosed) return false;
  if ((site.ownerType ?? HOLDER.OWNERS) !== HOLDER.OWNERS) return false;
  const loan = loanById(world, site.loanId);
  const L0 = owed(loan);
  if (!(L0 > 0)) return false;
  const back = Math.min(L0, Math.max(0, site.cash));
  if (back > 0) banks.bankOp(ctx, loan.bank, banks.OP.REPAY, HOLDER.SITE, i, back, loan);
  if (!site.retool) { site.foreclosed = true; site.bank = loan.bank; }
  ctx.reason({
    kind: 'default', actor: { type: 'bank', id: nationId(tables, loan.bank) }, act: 'foreclose', target: { type: 'site', id: site.id }, amount: L0,
    because: [...because, { factor: 'debt', value: L0 }, { factor: 'repaid', value: back }, { factor: site.retool ? 'method_switch' : 'bank_takes_site', value: 1 }],
  });
  return true;
}

/** abandonSite(ctx, i): an unfinished site is lost: its loan written off; its cash left goes to its owners. Reason 'abandon'. Only finishRetool calls it now (the building of a method switch closed meanwhile); a stalled site is foreclosed or waits. */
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
  const b = addLevels(ctx, i, site.size);   // the last levels join the record its earlier levels opened (openLevels), if any
  const bd = world.buildings[b];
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
 * openLevels(ctx, i, k): k levels of multi-level site i are finished before the rest and start operating now (Raymond,
 * 17 Dec 2026: levels are built one by one, a finished level runs at once). They open as one building record that the
 * site's later levels join; site.size counts the levels still being built (site.sizeAll: the order). The loan and the
 * site's cash pass to the building when the last level opens (openVintage).
 */
export function openLevels(ctx, i, k) {
  const site = ctx.world.sites[i];
  if (!(k > 0) || !(k < site.size)) return -1;
  site.sizeAll ??= site.size;
  const b = addLevels(ctx, i, k);
  site.size -= k;
  return b;
}

/** addLevels(ctx, i, k) -> building: k of site i's levels open, growing the record its earlier levels opened or a new one. */
function addLevels(ctx, i, k) {
  const { world, tables } = ctx;
  const site = world.sites[i];
  const share = site.cost * k / (site.sizeAll ?? site.size);
  const old = site.bOpen != null ? world.buildings[site.bOpen] : null;
  if (old && !old.closed) {
    old.capacity += k;
    old.book += share;
    if (ctx.scratch) ctx.scratch.prod = null;
    return site.bOpen;
  }
  const stateId = tables.states.rows[site.state].id;
  const b = world.buildings.length;
  const bd = makeBuilding(tables, { id: `${site.type}.${stateId}.v${world.week}.${site.id}`, type: site.type, state: site.state, capacity: k });
  world.buildings.push(bd);
  initFirm(world, tables, b);
  bd.vintage = world.week;
  bd.book = share;
  bd.ownerNation = site.owner;
  if (site.ownerType !== undefined) {               // P5-budget s.5.4: works / state sites open TREASURY-owned (R11)
    bd.ownerType = site.ownerType;
    bd.purpose = site.purpose;
  }
  if (world.fiscal) {
    bd.runCap = 1; bd.upkeepFund = 1; bd.profitMonth = 0;
    if (stateOwnedRow(tables, bd.type)) bd.ownerType = HOLDER.TREASURY;
  }
  if (world.labour?.wage) ensureStaff(world, tables, bd, world.week);   // P10 s.3.1: bw at today's state wages, staff 0
  site.bOpen = b;
  if (ctx.scratch) ctx.scratch.prod = null;
  return b;
}

/**
 * finishRetool(ctx, i, rampWeeks): a retool site (DEPEASANTING s.8: equipment bought, no crews) is complete: the building
 * takes the new method and starts its learning ramp (output 50% rising to 100% over rampWeeks); the method lock starts
 * now. The site's loan becomes a term loan of the building; its cash left returns to whoever funded it. A building
 * closed meanwhile makes it an abandoned site instead.
 */
export function finishRetool(ctx, i, rampWeeks) {
  const { world } = ctx;
  const site = world.sites[i], b = site.retool.b, bd = world.buildings[b];
  if (!bd || bd.closed) { abandonSite(ctx, i); return false; }
  switchNow(ctx, b, site.retool.method);   // a retool site from an older save finishes as an instant switch (no ramp: rampWeeks unused)
  const loan = loanById(world, site.loanId);
  if (loan) {
    loan.kind = 'term'; loan.bType = HOLDER.BUILDING; loan.bId = b;
    loan.start = world.week; loan.weekly = loan.principal / banks.BANK.TERM_WEEKS;
    if (owed(loan) > 0) (bd.loanIds ??= []).push(loan.id);
  }
  if (site.cash > 0) pay(world, HOLDER.SITE, i, site.ownerType ?? HOLDER.OWNERS, site.owner, site.cash);
  site.done = true;
  if (ctx.scratch) ctx.scratch.prod = null;
  return true;
}

/**
 * switchNow(ctx, b, method): building b runs `method` from this week (Raymond 17 Dec 2026: a production method switch is free
 * and instant, no equipment bill, no wait for goods, no learning ramp). The change lock runs from now.
 */
export function switchNow(ctx, b, method) {
  const { world } = ctx, bd = world.buildings[b];
  bd.method = method;
  bd.ramp = null;
  bd.retool = 0;
  bd.methodWeek = world.week;
  if (ctx.scratch) ctx.scratch.prod = null;
}

/**
 * scrap(ctx, b): closed = true, run 0, capacity 0; held goods stay owned until sold; loans left are written off
 * (a negative cash first becomes a forced overdraft, so it is written off too). Reason 'scrap', amount written off.
 */
export function scrap(ctx, b) {
  const { world, tables } = ctx;
  const bd = world.buildings[b];
  takeOver(ctx, b, true);            // owner answer NQ5 (b): a treasury-owned building's hole and loans: its treasury's
  forceOverdraft(ctx, b);
  let lost = 0;
  for (const id of bd.loanIds ?? []) {
    const l = loanById(world, id);
    const L = owed(l);
    if (L > 0) { banks.writeOff(ctx, l, L, 'scrap'); lost += L; }
  }
  const cap = bd.capacity;
  bd.loanIds = [];
  delete bd.bankHeld; delete bd.heldBy; delete bd.heldSince;
  bd.closed = true; bd.run = 0; bd.capacity = 0; bd.mothballed = false; if (bd.moth !== undefined) delete bd.moth; delete bd.hold;
  const own = ownerOf(world, bd);
  ctx.reason({
    kind: 'default', actor: { type: own.type === HOLDER.TREASURY ? 'nation' : 'owners', id: nationId(tables, own.id) },
    act: 'scrap', target: { type: 'building', id: bd.id }, amount: lost,
    because: [{ factor: 'capacity', value: cap }, { factor: 'built', value: bd.built }, { factor: 'debt', value: lost }],
  });
}
