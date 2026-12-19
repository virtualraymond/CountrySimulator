// Firms by vintage: covers, arrears, default, bankruptcy, mothballing, auto-downsize and closure (Phase 3, package C).
// Contract: core/finance/CONTRACTS.md s.2 (clearing 5 cover hook, stage 6.5), s.5. Spec: money.md s.6 (bankruptcy
// triggers, owned there), capital.md s.2.4 (mothball, sale at up to 50% off, 10% closed, bank failure),
// s.2.3 (no wear; Victoria 3 auto-downsize of empty levels). Test-model form: model3.py default().
// Each finished project is its own building record (a vintage) with its own loans, so vintages fail one by one.
// Money: every move is money.pay (holder to holder) or a bank op (banks.bankOp / newLoan / writeOff); this file
// never writes a cash field or a bank total itself.

import { HOLDER, pay, cashCell } from '../money.js';
import { payAcross, fxRate, FX_FEE } from '../trade/tariffs.js';
import { makeBuilding, mothCap, openCap } from '../state.js';
import { P10 } from '../labour/params.js';
import { normShares, syncOwner, reconcileCash, largestShare, heldShares, isMulti, newShare, levelsOfBuilding } from './shares.js';
export { normShares, syncOwner, findShare, heldShares, isMulti, treasuryFrac, privateFrac, reconcileCash } from './shares.js';
import { findShare, treasuryFrac, privateFrac } from './shares.js';
import { wageWeek } from '../households.js';
import { labourParams } from '../labour/params.js';
import { ensureStaff, expectedWeek, linesOf } from '../labour/market.js';
import * as banks from './banks.js';
import { openingMethod } from './investment.js';   // runtime only: investment imports this module too
import { lineOf, bookSpend, bookUnpaid, bookPaid, isPublicRow, stateOwnedRow, capped } from '../fiscal/budget.js';
import { finishSite as finishRail } from '../trade/rail.js';
import { serviceOf, pointCost, cpPrice } from './construction.js';

/** Firm constants (money s.6, capital s.2.4; tune in build). */
export const FIRM = Object.freeze({
  MISSED_MONTHS: 3,         // 3 month-ends in a row with arrears -> default
  MOTHBALL_WEEKS: 26,       // loss weeks are counted for screens only: since 17 Dec 2026 no loss mothballing (closure rule; was owner answer E)
  MOTHBALL_LEVEL: 1,        // capacity units a mothball step takes (one level; capital.md s.2.4): full tables
  REOPEN_LEVEL: 1,          // capacity units a month-end reopening gives back (one level; owner answer E): full tables
  TEST_LEVEL_SHARE: 0.1,    // test model (capacity in jobs): one level = 10% of the building's built capacity (firms
                            // audit Q5 (a), owner 16 Dec 2026); a buildings row's own `levelSize` wins (levelOf)
  // Auto-downsize (Victoria 3 common/defines/00_defines.txt:397-401: AUTO_DOWNSIZE_BUILDING_MIN_EMPTY_PRIVATE_LEVELS = 1.0,
  // AUTO_DOWNSIZE_BUILDING_MIN_EMPTY_FRACTION = 0.1, AUTO_DOWNSIZE_BUILDING_MONTHS_TO_WAIT = 6): a private building with at least
  // DOWNSIZE_MIN_EMPTY_LEVELS empty levels AND at least DOWNSIZE_MIN_EMPTY_SHARE of its levels empty, for DOWNSIZE_MONTHS month ends
  // in a row, loses one level (the next level needs another DOWNSIZE_MONTHS).
  DOWNSIZE_MIN_EMPTY_LEVELS: 1,
  DOWNSIZE_MIN_EMPTY_SHARE: 0.10,
  DOWNSIZE_MONTHS: 6,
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

/** emptyLevels(bd) -> levels of a building not at work: levels x (1 - run x staffFill) (mothballed levels are inside run). */
export const emptyLevels = (bd) => (bd.levels ?? 0) * (1 - (bd.run ?? 0) * (bd.staffFill ?? 1));

/** downsizeDue(bd) -> this month's measure counts: at least DOWNSIZE_MIN_EMPTY_LEVELS empty AND DOWNSIZE_MIN_EMPTY_SHARE of the levels. */
export function downsizeDue(bd) {
  const e = emptyLevels(bd);
  return e >= FIRM.DOWNSIZE_MIN_EMPTY_LEVELS - 1e-9 && e >= FIRM.DOWNSIZE_MIN_EMPTY_SHARE * (bd.levels ?? 0) - 1e-9;
}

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
    return base ? (tables.goods.rows[g].basePrice ?? 1) : world.markets.pe[s * nG + g];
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
    // construction sector: a CP costs the goods it uses (pointCost; the sector's staff are the treasury's, buildings-construction.md):
    // today's construction price, else its goods at expected (or base) prices; the bill left is the fittings
    const p = base ? 0 : cpPrice(world, tables, s);
    perCp = p > 0 ? p : pointCost(world, tables, s, (g) => (base ? (tables.goods.rows[g].basePrice ?? 1) : world.markets.pe[s * nG + g]));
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

/** The overdraft record (kind 'overdraft') of a building, or of its share h; or null. */
function overdraftOf(world, bd, h) {
  for (const id of (h ?? bd).loanIds ?? []) {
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
function forceOverdraft(ctx, b, sh) {
  const { world } = ctx;
  const bd = world.buildings[b];
  const sub = sh && isMulti(bd) ? sh : null, cash = sub ? sub.cash : bd.cash;   // a share of a several-share building: its own slice of the cash
  if (!(cash < 0)) return;
  const loan = ensureOverdraft(ctx, b, sub);
  if (loan) { banks.bankOp(ctx, loan.bank, banks.OP.LEND, HOLDER.BUILDING, b, -cash, loan); if (sub) sub.cash += -cash; }
}

/** ensureOverdraft(ctx, b, sh) -> the overdraft record at its home bank of the building (or of its share sh; made when missing), or null (no bank, no credit book). */
function ensureOverdraft(ctx, b, sh) {
  const { world } = ctx;
  const bd = world.buildings[b];
  const n = world.states.nation[bd.state];
  if (!hasBanks(world, n) || !world.credit) return null;
  const sub = sh && isMulti(bd) ? sh : null;
  let loan = overdraftOf(world, bd, sub);
  if (!loan) {
    loan = {
      id: world.credit.nextId++, bank: n, kind: 'overdraft', bType: HOLDER.BUILDING, bId: b, cur: n,
      principal: 0, arrears: 0, rate: banks.loanRate(banks.bankRateOf(world, n), confOf(world, n)),
      weekly: 0, start: world.week, missedMonths: 0, foreign: false,
    };
    world.credit.loans.push(loan);
    (bd.loanIds ??= []).push(loan.id);
    if (sub) sub.loanIds.push(loan.id);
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
function takeOver(ctx, b, all, only) {
  const { world, tables } = ctx, bd = world.buildings[b];
  const S = normShares(world, bd), multi = S.length > 1;
  const line = lineOf(tables, bd);
  let paid = 0;
  for (const sh of S) {                       // each treasury share pays its own hole and its own loans (Raymond, 18 Dec 2026)
    if (sh.type !== HOLDER.TREASURY || sh.heldBy != null || (only && sh !== only)) continue;
    const own = { type: sh.type, id: sh.id };
    const mark = multi ? sh : bd;
    const cash = multi ? sh.cash : bd.cash;
    if (cash < 0) {
      const x = -cash;
      pay(world, HOLDER.TREASURY, own.id, HOLDER.BUILDING, b, x);
      if (multi) sh.cash += x;
      if (world.fiscal && line >= 0) bookPaid(world, own.id, line, x);
      paid += x;
      // review fix (NQ5 round): the hole is paid, so cover's unpaid mark restarts at 0 (else a new hole would not be booked
      // as the month's spending, R2-Q4 (b), until it outgrew the old one)
      if (mark.unpaid !== undefined) mark.unpaid = 0;
    }
    for (const id of sh.loanIds.slice()) {
      const l = loanById(world, id);
      const x = l ? (all ? owed(l) : Math.max(0, l.arrears ?? 0)) : 0;
      if (!(x > 0)) continue;
      pay(world, HOLDER.TREASURY, own.id, HOLDER.BUILDING, b, x);
      if (world.fiscal && line >= 0) bookSpend(world, own.id, line, x, bd.state);
      banks.bankOp(ctx, l.bank, banks.OP.REPAY, HOLDER.BUILDING, b, x, l);
      paid += x;
    }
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
  normShares(world, bd);   // one share: the owners (or the treasury) of the whole building (Raymond, 18 Dec 2026)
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
export function cover(ctx, b, amount, sh) {
  const { world } = ctx;
  if (!(amount > 0)) return 0;
  const bd = world.buildings[b];
  // a share of a several-share building covers its own slice from its own holder (Raymond, 18 Dec 2026); its unpaid mark is its own
  const sub = sh && isMulti(bd) ? sh : null, mark = sub ?? bd;
  const own = sub ? { type: sub.type, id: sub.id } : ownerOf(world, bd);
  let paid = amount;
  // a foreign owner (foreign investment, politics/rank.js) covers through the exchange: k = what its money buys of the building's
  const bn = world.states.nation[bd.state], abroad = own.type === HOLDER.OWNERS && own.id !== bn, k = abroad ? fxRate(world, own.id, bn) * (1 - FX_FEE) : 1;
  if (own.type === HOLDER.OWNERS) paid = Math.min(amount, Math.max(0, world.nations.ownersCash[own.id]) * k);
  const capT = own.type === HOLDER.TREASURY && world.fiscal && capped(ctx.tables, world, own.id);
  if (capT) paid = Math.min(amount, Math.max(0, world.nations.treasury[own.id]));
  if (paid > 0) { if (abroad) payAcross(ctx, own.type, own.id, HOLDER.BUILDING, b, paid / k); else pay(world, own.type, own.id, HOLDER.BUILDING, b, paid); }
  if (paid > 0 && sub) sub.cash += paid;
  if (paid > 0 && world.fiscal && own.type === HOLDER.TREASURY) bookSpend(world, own.id, lineOf(ctx.tables, bd), paid, bd.state);
  // owner answer to REVIEW-MONEY-FLOW R2-Q4 (b), 16 Dec 2026: the unpaid part counts as the month's spending under the cap.
  // Review fix (round 3): settle calls cover every week with the building's WHOLE shortfall (the hole carried in plus the
  // week's loss), so only what the hole grew by since the last week's cover is booked (bd.unpaid / unpaidWk); the hole
  // carried in was booked in the week it arose (was: the whole hole again every week, so 4 x the hole a month).
  if (capT) {
    const unpaid = amount - paid, prev = (mark.unpaidWk ?? -Infinity) >= world.week - 1 ? (mark.unpaid ?? 0) : 0;
    if (unpaid > prev) bookUnpaid(world, own.id, lineOf(ctx.tables, bd), unpaid - prev);
    mark.unpaid = unpaid; mark.unpaidWk = world.week;
  }
  if (capT && isPublicRow(ctx.tables, bd.type)) return paid;
  // 17 Dec 2026 closure rule (replaced owner answer I3 / E: an unpaid cover mothballing a level): no mothballing; the week is
  // recorded and labour decide() lays the building off one step next week (it cannot pay its staff). Optional: old saves have none.
  if (paid < amount && !bd.plot && !bd.closed && !bd.mothballed) bd.coverShortWk = world.week;
  return paid;
}

/** shareArrears(world, bd, monthStart, sh) -> true when the share had arrears this month or still owes arrears (a one-share building also counts the building's own arrears mark). */
function shareArrears(world, bd, monthStart, sh) {
  if ((sh.arrearsWeek ?? -1) >= monthStart) return true;
  for (const id of sh.loanIds ?? []) {
    const l = loanById(world, id);
    if (l && ((l.arrears ?? 0) > 0 || (l.arrWeek ?? -1) >= monthStart)) return true;
  }
  return false;
}

/**
 * weekly(ctx): stage 6.5. Loss weeks and mothballing (reason 'mothball'); month end: missedStep for every
 * building and site with arrears this month, isDefault -> bankrupt; then the auto-downsize count of every private building.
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
 * else 0; whatever its run (firms audit B1: a building planned or staffed down to run 0 still pays its staff and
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
 * mothballed capacity) runs again. The callers check the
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
 * monthStep: weekly's month-end part (missed months, bankruptcy, scrap, sites). Per share (Raymond, 18 Dec 2026): each share counts
 * its own months with arrears and defaults alone (bankrupt: only the levels its loans financed go to the bank). A one-share
 * building behaves as before. Buildings (firms audit B4, kept): with the owners' pool floored at 0 (cover, audit Q4 (b)) a share
 * whose owners cannot cover it is left short of its loan service (arrears at stage 6.3) or below 0 cash, so this missed-months path
 * to bankrupt is live again. Empty levels then downsize one by one (downsizeLevel, Victoria 3 auto-downsize); the whole building closes only when no level is left.
 */
function monthStep(ctx, B, world, tables) {
  const monthStart = world.week - (ctx.date.weekOfMonth ?? 0);
  for (let b = 0; b < B.length; b++) {
    const bd = B[b];
    if (bd.closed || bd.plot) continue;
    let S = normShares(world, bd);
    if (S.some((s) => s.heldBy != null)) {   // held by the bank: it cannot default again; the sale is tried at every month end (investors with the cash and a return above the loan rate)
      for (const s of S) if (s.heldBy != null) { s.missedMonths = 0; s.arrearsWeek = -1; }
      syncOwner(bd, world.week);
      sellHeld(ctx, b);
      S = normShares(world, bd);
    }
    const dflt = [];
    for (const sh of S) {
      if (sh.heldBy != null) continue;
      const had = shareArrears(world, bd, monthStart, sh);
      sh.missedMonths = missedStep(sh.missedMonths ?? 0, had);
      if (had) {
        ctx.reason({
          kind: 'default', actor: { type: sh.type === HOLDER.TREASURY ? 'nation' : 'owners', id: nationId(tables, sh.id) },
          act: 'missed', target: { type: 'building', id: bd.id }, amount: sh.missedMonths,
          because: [{ factor: 'missed_months', value: sh.missedMonths }, { factor: 'debt', value: shareDebt(world, sh) - Math.min(0, S.length > 1 ? sh.cash : bd.cash) }],
        });
      }
      if (isDefault(sh.missedMonths)) dflt.push(sh);
    }
    syncOwner(bd, world.week);
    for (const sh of dflt) bankrupt(ctx, b, sh);
  }
  // Victoria 3 auto-downsize (see FIRM.DOWNSIZE_*): never a public or treasury-owned building (its run is its budget line's level,
  // runCaps: a line at 0 runs it at 0 without making it idle plant); the test model counts jobs, not levels.
  for (let b = 0; b < B.length; b++) {
    const bd = B[b];
    if (bd.closed || bd.plot || bd.ownerType === HOLDER.TREASURY || stateOwnedRow(tables, bd.type) || !(bd.levels > 0)) continue;
    if (typeof tables.buildings?.rows[tables.buildings.index?.get(bd.type)]?.output === 'string') continue;
    if (!downsizeDue(bd)) { bd.emptyMonths = 0; continue; }
    bd.emptyMonths = (bd.emptyMonths ?? 0) + 1;
    if (bd.emptyMonths < FIRM.DOWNSIZE_MONTHS) continue;
    bd.emptyMonths = 0;
    if (bd.levels >= 2) downsizeLevel(ctx, b); else scrap(ctx, b);   // the last level goes: the building closes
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

/** shareDebt(world, sh) -> principal + arrears over the loans of a share (or of a building: both have loanIds). */
function shareDebt(world, h) {
  let d = 0;
  for (const id of h.loanIds ?? []) d += owed(loanById(world, id));
  return d;
}

/**
 * bankrupt(ctx, b, sh): the owners' share sh of building b is in default (FIRM.MISSED_MONTHS of arrears); without sh every private share
 * of the building. Owner decision of 17 Dec 2026: it is NOT fire-sold or scrapped: the lending bank holds it (hold) and keeps it running,
 * its profit goes to the loan, and the bank sells it when the nation's investors pay a fair price (sellHeld). Raymond, 18 Dec 2026: only
 * the levels the defaulted loans financed (loan.lv, at most the share's) pass to the bank, as a bank-held share with their loans, book
 * and cash pro rata; the other levels stay with their holders. Nothing is written off here and no capacity closes.
 * A treasury share passes its hole to its treasury instead (takeOver, owner answer NQ5 (b)). The hole first becomes an overdraft of the
 * home bank (forced). Without a loan there is nothing for a bank to hold: the owners keep it (counters reset).
 * Reason 'default' / 'bankrupt' (actor the bank, amount the debt owed; factors missed_months, debt, book, bank_holds).
 */
export function bankrupt(ctx, b, only) {
  const { world, tables } = ctx;
  const bd = world.buildings[b];
  const S = normShares(world, bd);
  for (const sh of only ? [only] : S.slice()) {
    if (sh.heldBy != null || !S.includes(sh)) continue;
    // owner answer NQ5 (b): a treasury share's default passes to its treasury, never to the bank: the treasury
    // pays its hole and its loans' arrears (takeOver); the loans run on, the building stays the state's (no sale)
    if (sh.type === HOLDER.TREASURY) {
      const paid = takeOver(ctx, b, false, sh);
      sh.missedMonths = 0; sh.arrearsWeek = -1;
      // (review fix: the paying treasury is the owner's, sh.id, which differs from the state's nation after a cession)
      ctx.reason({
        kind: 'default', actor: { type: 'nation', id: nationId(tables, sh.id) }, act: 'takeover', target: { type: 'building', id: bd.id },
        amount: paid, because: [{ factor: 'missed_months', value: FIRM.MISSED_MONTHS }, { factor: 'treasury_cash', value: world.nations.treasury[sh.id] }],
      });
      syncOwner(bd, world.week);
      continue;
    }
    if (S.length > 1) reconcileCash(bd);
    forceOverdraft(ctx, b, sh);
    const loans = owedLoans(world, sh);
    if (!loans.length) { sh.missedMonths = 0; sh.arrearsWeek = -1; syncOwner(bd, world.week); continue; }   // no loan: no bank to hold it, the owners keep covering it
    let debt = 0;
    for (const l of loans) debt += owed(l);
    ctx.reason({
      kind: 'default', actor: { type: 'bank', id: nationId(tables, loans[0].bank) }, act: 'bankrupt', target: { type: 'building', id: bd.id }, amount: debt,
      because: [{ factor: 'missed_months', value: sh.missedMonths ?? 0 }, { factor: 'debt', value: debt }, { factor: 'book', value: sh.book ?? 0 }, { factor: 'bank_holds', value: 1 }],
    });
    holdShare(ctx, b, sh, loans);
  }
}

/**
 * holdShare(ctx, b, sh, loans): the bank of the first loan holds the levels the defaulted loans financed. The loans in arrears (else all
 * that are owed) go with their levels: the sum of their loan.lv (a loan with no lv financed the whole share; a forced overdraft adds no
 * levels of its own and follows the others), at most the share's. The whole share when it is all of it.
 */
function holdShare(ctx, b, sh, loans) {
  const { world } = ctx;
  const bd = world.buildings[b], S = bd.shares;
  const monthStart = world.week - (ctx.date?.weekOfMonth ?? 0);
  let pick = loans.filter((l) => (l.arrears ?? 0) > 0 || l.kind === 'overdraft' || (l.arrWeek ?? -1) >= monthStart);
  if (!pick.length) pick = loans;
  const bank = pick[0].bank;
  let lv = 0, any = false;
  for (const l of pick) if (l.kind !== 'overdraft') { any = true; lv += Math.min(l.lv ?? sh.lv, sh.lv); }
  if (!any) lv = sh.lv;
  lv = Math.min(sh.lv, Math.max(1, lv));
  sh.missedMonths = 0; sh.arrearsWeek = -1;
  bd.lossWeeks = 0;
  if (lv >= sh.lv) { sh.heldBy = bank; sh.heldSince = world.week; syncOwner(bd, world.week); return; }
  const f = lv / sh.lv, ids = new Set(pick.map((l) => l.id));
  const held = newShare(sh.type, sh.id, lv, { book: sh.book * f, cash: sh.cash * f, loanIds: pick.map((l) => l.id), heldBy: bank, heldSince: world.week });
  sh.lv -= lv; sh.book -= held.book; sh.cash -= held.cash;
  sh.loanIds = sh.loanIds.filter((id) => !ids.has(id));
  for (const l of pick) if (l.lv != null) l.lv = Math.min(l.lv, lv);
  S.push(held);
  syncOwner(bd, world.week);
}

/**
 * hold(ctx, b, bank): the bank holds all the private levels of building b (every non-held, non-treasury share becomes bank-held,
 * heldBy = the bank's nation index, heldSince = week). The owners get no more dividends and pay no more in (production.settle ->
 * heldSettle); the missed-months counter and arrears mark stay idle, so it cannot default again while held. A foreclosed site's
 * finished levels open bank-held on their own (addLevels).
 */
export function hold(ctx, b, bank) {
  const { world } = ctx;
  const bd = world.buildings[b];
  for (const sh of normShares(world, bd)) {
    if (sh.heldBy != null || sh.type === HOLDER.TREASURY) continue;
    sh.heldBy = bank; sh.heldSince = world.week; sh.missedMonths = 0; sh.arrearsWeek = -1;
  }
  syncOwner(bd, world.week);
  bd.lossWeeks = 0;
}

/** owedLoans(world, h) -> the loan records with something owed of a building or a share h. */
function owedLoans(world, h) {
  const out = [];
  for (const id of h.loanIds ?? []) { const l = loanById(world, id); if (l && owed(l) > 0) out.push(l); }
  return out;
}

/** priceOf(world, tables, bd, h) -> { debt, replacement, price } of the bank-held share h of bd: replacement = its levels' share of the capacity at today's unit build cost. */
function priceOf(world, tables, bd, h) {
  let debt = 0;
  for (const l of owedLoans(world, h)) debt += owed(l);
  const lvAll = Math.max(1, levelsOfBuilding(bd));
  const replacement = bd.capacity * (h.lv / lvAll) * unitBuildCost(world, tables, bd.type, bd.state);
  return { debt, replacement, price: Math.max(0, Math.min(debt, replacement)) };
}

/**
 * heldPrice(world, tables, b, sh) -> { debt, replacement, price } of a bank-held share (every held share of the building added up
 * without sh): price = min(debt owed, replacement), replacement = its levels' capacity x today's unit build cost in its state.
 * The one price of every sale of a held share (investors or the state).
 */
export function heldPrice(world, tables, b, sh) {
  const bd = world.buildings[b];
  normShares(world, bd);
  let debt = 0, replacement = 0, price = 0;
  for (const h of sh ? [sh] : heldShares(bd)) { const p = priceOf(world, tables, bd, h); debt += p.debt; replacement += p.replacement; price += p.price; }
  return { debt, replacement, price };
}

/**
 * heldSettle(ctx, b, avail, reserve, sh) -> 0 (the dividend). Called by production.settle for a bank-held share (the whole building when
 * it has one share) instead of the owners' cover / dividend rule. avail = its cash less the week's loan service. A loss (avail < 0) is
 * met by the bank lending further on its loan (the debt grows; forced, no room test, as a foreclosed site is funded); cash above the
 * reserve goes to the loan (REPAY, arrears first), so all its profit services the loan. The owners pay nothing in and take nothing out.
 */
export function heldSettle(ctx, b, avail, reserve, sh) {
  const { world } = ctx;
  const bd = world.buildings[b];
  const S = normShares(world, bd);
  const h = sh ?? S.find((s) => s.heldBy != null) ?? S[0];
  const multi = S.length > 1;
  const loans = owedLoans(world, h);
  if (avail < 0) {
    const loan = loans[0] ?? ensureOverdraft(ctx, b, h);
    if (loan) { banks.bankOp(ctx, loan.bank, banks.OP.LEND, HOLDER.BUILDING, b, -avail, loan); if (multi) h.cash += -avail; }
    return 0;
  }
  let sweep = avail - reserve;
  for (const l of loans) {
    if (!(sweep > 0)) break;
    const x = Math.min(sweep, owed(l));
    if (x > 0) { banks.bankOp(ctx, l.bank, banks.OP.REPAY, HOLDER.BUILDING, b, x, l); sweep -= x; if (multi) h.cash -= x; }
  }
  return 0;
}

/** Registered by investment.js (it imports this file: no import back). fn(ctx, b, price, frac) -> { ret, need }: the held levels' (frac of the building) yearly margin over the price, and the loan-rate hurdle. */
// var, no initialiser: investment.js registers while this file may still be loading (import cycle through banks.js)
var heldReturnFn;
export function setHeldReturn(fn) { heldReturnFn = fn; }

/**
 * sellHeld(ctx, b) -> true when a bank-held share left the bank (sold, or nothing owed). Tried at every month end for every bank-held
 * share (monthStep) and when a foreclosed site's levels open. Price = heldPrice of the share. The nation's investors (the owners' pool)
 * buy when (a) the pool holds the full price in cash and (b) the yearly margin of the share's levels at today's prices and wages in its
 * own state over the price beats the loan-rate hurdle (investment.heldReturn). Otherwise it stays held. No automatic treasury buyer: the
 * player buys with buy_held. The sold share joins the buyer's share of the building.
 */
export function sellHeld(ctx, b) {
  const { world, tables } = ctx;
  const bd = world.buildings[b];
  let any = false;
  for (const h of heldShares(bd) /* a copy: sales change the list */) {
    if (!bd.shares.includes(h)) continue;
    const { debt, price } = priceOf(world, tables, bd, h);
    if (!(debt > 0)) { release(bd, h, world.week); any = true; continue; }
    if (!(price > 0)) continue;
    const n = world.states.nation[bd.state];
    if (!(world.nations.ownersCash[n] >= price)) continue;
    const r = heldReturnFn ? heldReturnFn(ctx, b, price, h.lv / Math.max(1, levelsOfBuilding(bd))) : null;
    if (!r || !(r.ret > r.need)) continue;
    sellHeldTo(ctx, b, { type: HOLDER.OWNERS, id: n }, price, h);
    any = true;
  }
  return any;
}

/** release(bd, h, week): the bank lets go of a share with nothing owed (its own profit repaid the loan): the owners have it back (it joins their share). */
function release(bd, h, week) {
  delete h.heldBy; delete h.heldSince;
  h.loanIds = [];
  syncOwner(bd, week);
}

/**
 * sellHeldTo(ctx, b, buyer, price, sh): the sale. buyer { type: HOLDER.OWNERS | HOLDER.TREASURY, id: nation } pays the price into the building,
 * which REPAYs the loans pro rata to what each owes; the unpaid rest is written off now (why 'foreclosed': the only place a loss is booked),
 * the share is debt-free and the buyer's (it joins the buyer's share: book + price). sh: the held share sold (without it, every held share,
 * the price split by each one's own price). Reasons 'default' / 'sold' (amount price; factor written_off).
 */
export function sellHeldTo(ctx, b, buyer, price, sh) {
  const { world, tables } = ctx;
  const bd = world.buildings[b];
  const S = normShares(world, bd);
  const held = sh ? [sh] : S.filter((s) => s.heldBy != null);
  const targets = held.length ? held : S.slice();
  const prices = targets.map((h) => priceOf(world, tables, bd, h).price);
  const tot = prices.reduce((a, x) => a + x, 0);
  const n = world.states.nation[bd.state];
  targets.forEach((h, k) => {
    const part = targets.length === 1 ? price : tot > 0 ? price * prices[k] / tot : price / targets.length;
    const loans = owedLoans(world, h);
    let debt = 0;
    for (const l of loans) debt += owed(l);
    pay(world, buyer.type, buyer.id, HOLDER.BUILDING, b, part);
    if (S.length > 1) h.cash += part;
    let lost = 0;
    for (const l of loans) {
      const L = owed(l);
      const back = debt > 0 ? Math.min(L, part * L / debt) : 0;
      if (back > 0) { banks.bankOp(ctx, l.bank, banks.OP.REPAY, HOLDER.BUILDING, b, back, l); if (S.length > 1) h.cash -= back; }
      const rest = L - back;
      if (rest > 1e-9) { banks.writeOff(ctx, l, rest, 'foreclosed'); lost += rest; }
    }
    ctx.reason({
      kind: 'default', actor: { type: 'bank', id: nationId(tables, h.heldBy ?? n) }, act: 'sold', target: { type: 'building', id: bd.id }, amount: part,
      to: { type: buyer.type === HOLDER.OWNERS ? 'owners' : 'nation', id: nationId(tables, buyer.id) },
      because: [{ factor: 'book', value: h.book ?? 0 }, { factor: 'price', value: part }, { factor: 'debt', value: debt }, { factor: 'written_off', value: lost }],
    });
    h.loanIds = []; delete h.heldBy; delete h.heldSince;
    h.missedMonths = 0; h.arrearsWeek = -1;
    h.type = buyer.type; h.id = buyer.id; h.book = part;
  });
  bd.lossWeeks = 0;
  syncOwner(bd, world.week);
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
  if (site.cash > 0) payAcross(ctx, HOLDER.SITE, i, site.ownerType ?? HOLDER.OWNERS, site.owner, site.cash);   // a foreign owner's money goes home through the exchange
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
 * site.done = true. Production starts. Reason 'finish' is written by investment.
 */
export function openVintage(ctx, i) {
  const { world, tables } = ctx;
  const site = world.sites[i];
  const b = addLevels(ctx, i, site.size);   // the last levels join the building of this type in this state (and its earlier levels, openLevels)
  const bd = world.buildings[b];
  const loan = loanById(world, site.loanId);
  if (loan) {
    loan.kind = 'term'; loan.bType = HOLDER.BUILDING; loan.bId = b;
    loan.start = world.week; loan.weekly = loan.principal / banks.BANK.TERM_WEEKS;
    if (owed(loan) > 0) attachLoan(world, bd, siteHolder(tables, site), loan, site.sizeAll ?? site.size);   // it financed the whole site's levels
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
/** liveRecord(world, type, state, pref) -> index of the live building of that type in that state (one per type per state), or -1. */
export function liveRecord(world, type, state, pref = null) {
  const B = world.buildings;
  const ok = (i) => { const x = B[i]; return x && !x.closed && !x.plot && x.into == null && x.type === type && x.state === state; };
  if (pref != null && ok(pref)) return pref;
  for (let i = 0; i < B.length; i++) if (ok(i)) return i;
  return -1;
}

/** liveIndex(world) -> (type, state, pref) => liveRecord(world, type, state, pref), from one pass over the buildings (speed). */
export function liveIndex(world) {
  const B = world.buildings, first = new Map();
  const ok = (x) => x && !x.closed && !x.plot && x.into == null;
  for (let i = 0; i < B.length; i++) { const x = B[i]; if (ok(x)) { const k = x.type + '|' + x.state; if (!first.has(k)) first.set(k, i); } }
  return (type, state, pref = null) => {
    if (pref != null) { const x = B[pref]; if (ok(x) && x.type === type && x.state === state) return pref; }
    return first.get(type + '|' + state) ?? -1;
  };
}

/** The holder of a site's levels: { type, id, heldBy }: the owners (or the treasury for a state / works site) of nation site.owner; the lending bank for a foreclosed site. */
function siteHolder(tables, site) {
  let type = site.ownerType ?? HOLDER.OWNERS;
  if (stateOwnedRow(tables, site.type)) type = HOLDER.TREASURY;
  return { type, id: site.owner, heldBy: type === HOLDER.OWNERS && site.foreclosed && site.bank >= 0 ? site.bank : null };
}

/** attachLoan(world, bd, key, loan, lv): the loan joins the share of holder key (else the largest share), financing lv levels. */
function attachLoan(world, bd, key, loan, lv) {
  const S = normShares(world, bd);
  const sh = S.find((s) => s.type === key.type && s.id === key.id && (s.heldBy ?? null) === (key.heldBy ?? null)) ?? largestShare(S);
  loan.lv = Math.max(1, Math.min(lv ?? sh.lv, sh.lv));
  if (S.length > 1) { sh.loanIds.push(loan.id); syncOwner(bd, world.week); }
  else (bd.loanIds ??= []).push(loan.id);
}

/**
 * addLevels(ctx, i, k) -> building: k of site i's levels open. One building per type per state (Raymond, 18 Dec 2026): they join the live
 * record of that type in that state (capacity, built, levels + k; the building's method and wage) as a share of the site's holder; a
 * state with none gets a new record. The staff of the joined levels hire whatever the margin and are exempt from cuts for 13 weeks
 * (grewWeek / grewLv, labour decide). A foreclosed site's levels open as a bank-held share.
 */
function addLevels(ctx, i, k) {
  const { world, tables } = ctx;
  const site = world.sites[i];
  const share = site.cost * k / (site.sizeAll ?? site.size);
  const key = siteHolder(tables, site);
  const live = liveRecord(world, site.type, site.state, site.bOpen);
  if (live >= 0) {
    const old = world.buildings[live];
    const S = normShares(world, old);
    for (const s of S) for (const id of s.loanIds) { const l = loanById(world, id); if (l && l.lv == null) l.lv = s.lv; }   // a loan financed the levels its share had until now
    old.capacity += k;
    old.built = (old.built ?? old.capacity - k) + k;
    old.levels = levelsOfBuilding(old) + k;
    let sh = S.find((s) => s.type === key.type && s.id === key.id && (s.heldBy ?? null) === (key.heldBy ?? null));
    if (!sh) { sh = newShare(key.type, key.id, 0); if (key.heldBy != null) { sh.heldBy = key.heldBy; sh.heldSince = world.week; } S.push(sh); }
    sh.lv += k; sh.book += share;
    if (S.length === 1) { old.book = sh.book; }          // a one-share building's own fields are the truth
    old.grewLv = (old.grewWeek != null && world.week - old.grewWeek < P10.NEW_AGE ? (old.grewLv ?? 0) : 0) + k;
    old.grewWeek = world.week;
    if (S.length > 1) syncOwner(old, world.week);
    else if (key.heldBy != null) { old.bankHeld = true; old.heldBy = key.heldBy; old.heldSince = world.week; }
    if (ctx.scratch) ctx.scratch.prod = null;
    site.bOpen = live;
    return live;
  }
  const stateId = tables.states.rows[site.state].id;
  const b = world.buildings.length;
  const method = openingMethod(world, tables, world.states.nation[site.state], site.type, site.state) ?? undefined;   // the best open method this week (a new building is a decision point)
  const bd = makeBuilding(tables, { id: `${site.type}.${stateId}.v${world.week}.${site.id}`, type: site.type, state: site.state, capacity: k, method });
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
    bd.runCap = 1; bd.profitMonth = 0;
    if (stateOwnedRow(tables, bd.type)) bd.ownerType = HOLDER.TREASURY;
  }
  if (key.heldBy != null) { bd.bankHeld = true; bd.heldBy = key.heldBy; bd.heldSince = world.week; }
  if (world.labour?.wage) ensureStaff(world, tables, bd, world.week);   // P10 s.3.1: bw at today's state wages, staff 0
  normShares(world, bd);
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
  const site = world.sites[i];
  let b = site.retool.b;
  while (world.buildings[b]?.into != null) b = world.buildings[b].into;
  const bd = world.buildings[b];
  if (!bd || bd.closed) { abandonSite(ctx, i); return false; }
  switchNow(ctx, b, site.retool.method);   // a retool site from an older save finishes as an instant switch (no ramp: rampWeeks unused)
  const loan = loanById(world, site.loanId);
  if (loan) {
    loan.kind = 'term'; loan.bType = HOLDER.BUILDING; loan.bId = b;
    loan.start = world.week; loan.weekly = loan.principal / banks.BANK.TERM_WEEKS;
    // the retool loan financed the whole building's levels of its holder (Raymond, 18 Dec 2026)
    if (owed(loan) > 0) attachLoan(world, bd, { type: site.ownerType ?? HOLDER.OWNERS, id: site.owner, heldBy: null }, loan, null);
  }
  if (site.cash > 0) payAcross(ctx, HOLDER.SITE, i, site.ownerType ?? HOLDER.OWNERS, site.owner, site.cash);   // a foreign owner's money goes home through the exchange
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
  // A switch can follow hiring. Capture old occupations even in an older save,
  // then immediately release staff in excess of the new recipe's jobs.
  const staffed = world.labour?.p10 && Array.isArray(bd.emp) && !bd.plot;
  if (staffed && !bd.empP) ensureStaff(world, ctx.tables, bd);
  bd.method = method;
  if (staffed) ensureStaff(world, ctx.tables, bd, null, true);
  bd.ramp = null;
  bd.retool = 0;
  bd.methodWeek = world.week;
  if (ctx.scratch) ctx.scratch.prod = null;
}

/**
 * scrap(ctx, b): the whole building closes: closed = true, run 0, capacity 0; held goods stay owned until sold; loans left are written off
 * (a negative cash first becomes a forced overdraft, so it is written off too). Reason 'scrap', amount written off.
 */
export function scrap(ctx, b) {
  const { world, tables } = ctx;
  const bd = world.buildings[b];
  const S = normShares(world, bd);
  reconcileCash(bd);
  const own = ownerOf(world, bd);
  takeOver(ctx, b, true);            // owner answer NQ5 (b): a treasury-owned building's hole and loans: its treasury's
  for (const sh of S) forceOverdraft(ctx, b, sh);
  let lost = 0;
  for (const id of bd.loanIds ?? []) {
    const l = loanById(world, id);
    const L = owed(l);
    if (L > 0) { banks.writeOff(ctx, l, L, 'scrap'); lost += L; }
  }
  const cap = bd.capacity;
  bd.loanIds = [];
  delete bd.shares;                  // a closed record is reseeded with one share when something needs it
  delete bd.bankHeld; delete bd.heldBy; delete bd.heldSince;
  bd.closed = true; bd.run = 0; bd.capacity = 0; bd.mothballed = false; if (bd.moth !== undefined) delete bd.moth; delete bd.hold;
  ctx.reason({
    kind: 'default', actor: { type: own.type === HOLDER.TREASURY ? 'nation' : 'owners', id: nationId(tables, own.id) },
    act: 'scrap', target: { type: 'building', id: bd.id }, amount: lost,
    because: [{ factor: 'capacity', value: cap }, { factor: 'built', value: bd.built }, { factor: 'debt', value: lost }],
  });
}

/**
 * downsizeLevel(ctx, b): one empty level of a building is removed (Victoria 3 auto-downsize; the whole building closes only when
 * no level is left, scrap). levels - 1, built - 1, capacity - 1; taken from the largest share (ties: the first), with its book. A
 * share left with no level is dropped: a treasury share's hole and loans go to its treasury, the loans of a private share are
 * written off. Reason 'downsize'.
 */
export function downsizeLevel(ctx, b) {
  const { world, tables } = ctx;
  const bd = world.buildings[b];
  const S = normShares(world, bd);
  reconcileCash(bd);
  const empty = emptyLevels(bd);
  const multi = S.length > 1;
  let sh = S[0];
  for (const s of S) if (s.lv > sh.lv) sh = s;
  const lvBefore = bd.levels;
  bd.capacity = Math.max(0, bd.capacity - 1);
  bd.built -= 1; bd.levels = lvBefore - 1;
  if (bd.foundingLevels > bd.levels) bd.foundingLevels = bd.levels;
  if (bd.moth > bd.capacity) bd.moth = bd.capacity;
  let written = 0;
  if (multi) {
    sh.book -= sh.book / sh.lv;
    sh.lv -= 1;
    if (!(sh.lv > 0)) {
      takeOver(ctx, b, true, sh);
      forceOverdraft(ctx, b, sh);
      for (const id of sh.loanIds) { const l = loanById(world, id); const L = owed(l); if (L > 0) { banks.writeOff(ctx, l, L, 'scrap'); written += L; } }
      sh.loanIds = [];
      S.splice(S.indexOf(sh), 1);
    }
  } else {
    bd.book -= (bd.book ?? 0) / lvBefore;
  }
  syncOwner(bd, world.week);
  normShares(world, bd);             // a one-share building's share mirrors the building again
  if (ctx.scratch) ctx.scratch.prod = null;
  const own = ownerOf(world, bd);
  ctx.reason({
    kind: 'default', actor: { type: own.type === HOLDER.TREASURY ? 'nation' : 'owners', id: nationId(tables, sh.id) },
    act: 'downsize', target: { type: 'building', id: bd.id }, amount: written,
    because: [{ factor: 'empty_levels', value: empty }, { factor: 'levels', value: bd.levels }],
  });
}

const sumNum = (a, c) => { if (typeof c === 'number') a = (typeof a === 'number' ? a : 0) + c; return a; };
const sumMap = (a, c) => { const o = { ...(a ?? {}) }; for (const [k, v] of Object.entries(c ?? {})) o[k] = (o[k] ?? 0) + v; return o; };

/**
 * mergeInto(world, tables, keep, gone): record `gone` joins record `keep` (two records of one type in one state become one building,
 * Raymond 18 Dec 2026; used by the load of an old save and by tests). The survivor keeps its index, id and method; capacity, built,
 * levels, moth, staff, shelves, input stocks, account, margin averages, sales and cash are summed; the wage is the staff-weighted
 * mean. Each of the absorbed record's shares joins the survivor's share of the same holder (its loans keep loan.lv = that record's
 * levels). The absorbed record is closed (capacity 0, levels 0, cash 0, no shares, into: keep). Loans, sites and retool sites that
 * pointed at it point at the survivor. Money moves nowhere (a building's cash only changes record).
 */
export function mergeInto(world, tables, keep, gone) {
  if (keep === gone) return;
  const K = world.buildings[keep], G = world.buildings[gone];
  const SK = normShares(world, K), SG = normShares(world, G);
  if (G.foundingLevels) K.foundingLevels = (K.foundingLevels ?? 0) + G.foundingLevels;
  for (const sh of [...SK, ...SG]) for (const id of sh.loanIds) { const l = loanById(world, id); if (l && l.lv == null) l.lv = sh.lv; }
  const eK = Array.isArray(K.emp) ? K.emp.reduce((a, x) => a + x, 0) : 0, eG = Array.isArray(G.emp) ? G.emp.reduce((a, x) => a + x, 0) : 0;
  if (eK + eG > 0 && K.wage > 0 && G.wage > 0) K.wage = (K.wage * eK + G.wage * eG) / (eK + eG);
  else if (!(K.wage > 0)) K.wage = G.wage;
  if (Array.isArray(K.emp) && Array.isArray(G.emp) && K.emp.length === G.emp.length) K.emp = K.emp.map((x, i) => x + G.emp[i]);
  K.capacity += G.capacity; K.built = (K.built ?? K.capacity) + (G.built ?? 0); K.levels = levelsOfBuilding(K) + levelsOfBuilding(G);
  if (K.moth > 0 || G.moth > 0) K.moth = (K.moth > 0 ? K.moth : 0) + (G.moth > 0 ? G.moth : 0);
  K.held = sumMap(K.held, G.held); K.inStock = sumMap(K.inStock, G.inStock); K.outAvg = sumMap(K.outAvg, G.outAvg);
  for (const f of ['revE', 'costE', 'sales']) if (typeof G[f] === 'number') K[f] = sumNum(K[f], G[f]);
  if (K.acct && G.acct) for (const f of Object.keys(G.acct)) K.acct[f] = sumNum(K.acct[f], G.acct[f]);
  for (const f of ['profitMonth', 'coverMonth', 'lossMonth']) if (typeof G[f] === 'number') K[f] = sumNum(K[f], G[f]);
  K.cash += G.cash;
  K.opened = Math.min(K.opened ?? Infinity, G.opened ?? Infinity); if (!Number.isFinite(K.opened)) delete K.opened;
  for (const id of G.loanIds ?? []) { const l = loanById(world, id); if (l) l.bId = keep; }
  for (const sh of SG) K.shares.push(sh);
  syncOwner(K, world.week);
  for (const site of world.sites ?? []) {
    if (site.bOpen === gone) site.bOpen = keep;
    if (site.retool && site.retool.b === gone) site.retool.b = keep;
  }
  G.closed = true; G.capacity = 0; G.levels = 0; G.cash = 0; G.shares = []; G.into = keep; G.run = 0; G.loanIds = []; G.book = 0;
  G.held = {}; G.inStock = {}; G.outAvg = {}; if (Array.isArray(G.emp)) G.emp = G.emp.map(() => 0); delete G.moth;
}

/** mergeDuplicates(world, tables) -> number of records absorbed: every (type, state) with more than one live record becomes one (the record with most levels survives). */
export function mergeDuplicates(world, tables) {
  const groups = new Map();
  world.buildings.forEach((bd, i) => {
    if (bd.plot || bd.closed || bd.into != null) return;
    const k = `${bd.type}|${bd.state}`;
    (groups.get(k) ?? groups.set(k, []).get(k)).push(i);
  });
  let n = 0;
  for (const idx of groups.values()) {
    if (idx.length < 2) continue;
    let keep = idx[0];
    for (const i of idx) if (levelsOfBuilding(world.buildings[i]) > levelsOfBuilding(world.buildings[keep])) keep = i;
    for (const i of idx) if (i !== keep) { mergeInto(world, tables, keep, i); n++; }
  }
  return n;
}

/**
 * upgradeShares(world, tables) -> number of records absorbed. Save load (saves/envelope.js; Raymond, 18 Dec 2026, one building per type
 * per state): duplicate records of one type in one state merge (mergeDuplicates), then every record gets its shares (an older save has none).
 */
export function upgradeShares(world, tables) {
  const n = mergeDuplicates(world, tables);
  if (!world.fin) return n;           // no finance: shares are made when the first settle needs them (a current save loads bit for bit)
  for (const bd of world.buildings) {
    if (bd.plot || bd.closed || (bd.shares?.length ?? 0) > 0) continue;
    normShares(world, bd);
    for (const sh of bd.shares) for (const id of sh.loanIds) { const l = loanById(world, id); if (l && l.lv == null) l.lv = sh.lv; }
  }
  return n;
}
