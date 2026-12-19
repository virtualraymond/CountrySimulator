// Phase 3 ledger checks (core/finance/CONTRACTS.md s.7). Every week once finance is on (world.fin), in tests and the
// scenario tool. PHASE2_CHECKS minus 'money-gold' and 'money-nation' (they assume fixed par and no bank money), plus
// 'money-banks', 'deposits', 'bank-balance', 'loan-book', 'bullion', 'hoard'. Rescans are for checks only.

import { near } from '../ledger.js';
import { nationCash, subsistMade } from '../money.js';
import { PHASE2_CHECKS, nationCashGross } from '../trade/checks.js';
import { OP_MONEY, BORROWER, fx } from './banks.js';

const nationName = (tables, n) => `nation:${tables.nations.rows[n]?.id ?? n}`;
const silverPrice = (world) => world.continent?.bullion?.silverPrice ?? 1 / 15.5;
const parOf = (world, n) => (world.nations.par ? world.nations.par[n] : 1);
const brk = (check, world, holder, expected, actual) => ({ check, week: world.week, holder, expected, actual });
// relative to the nation's money stock, like 'money-nation'
const close = (a, b, scale) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b), scale);

/** 'money-banks': per nation, change in holder cash = creating ops - destroying ops + crossIn - crossOut + subsistence income. */
export const moneyBanksCheck = {
  id: 'money-banks',
  begin(world) { return world.fin ? nationCash(world) : null; },
  end(world, tables, memo) {
    if (!memo) return [];
    const cash = nationCash(world), gross = nationCashGross(world), nN = world.dims.nNations, ops = world.flows.bankOp, cross = world.flows.bankCross;
    const out = [], si = subsistMade(world);
    for (let n = 0; n < nN; n++) {
      let d = cross[n] - cross[nN + n] + si[n];
      for (let op = 0; op < OP_MONEY.length; op++) d += OP_MONEY[op] * ops[op * nN + n];
      // tolerance scaled by the nation's gross cash (AUDIT-fiscal F2), not the net, which offsetting cells can make small
      if (!close(memo[n] + d, cash[n], gross[n])) out.push(brk('money-banks', world, nationName(tables, n), memo[n] + d, cash[n]));
    }
    return out;
  },
};

/** 'deposits': per nation, banks.deposits = holder cash - banks.hoard (running total against a rescan). */
export const depositsCheck = {
  id: 'deposits',
  begin() { return null; },
  end(world, tables) {
    if (!world.fin) return [];
    const cash = nationCash(world), B = world.banks, out = [];
    for (let n = 0; n < cash.length; n++) {
      const want = cash[n] - B.hoard[n];
      if (!close(want, B.deposits[n], Math.abs(cash[n]))) out.push(brk('deposits', world, nationName(tables, n), want, B.deposits[n]));
    }
    return out;
  },
};

/** 'bank-balance': metal / par + issued + loans + foreign + bondsHeld + foreignBonds - deposits - cbDebt = capital. */
export const bankBalanceCheck = {
  id: 'bank-balance',
  begin() { return null; },
  end(world, tables) {
    if (!world.fin) return [];
    const B = world.banks, sp = silverPrice(world), out = [];
    for (let n = 0; n < world.dims.nNations; n++) {
      const assets = (B.gold[n] + B.silver[n] * sp) / parOf(world, n) + (B.issued?.[n] ?? 0) + B.loans[n] + B.foreign[n] + B.bondsHeld[n] + B.foreignBonds[n];
      const want = assets - B.deposits[n] - B.cbDebt[n];
      if (!close(want, B.capital[n], Math.abs(B.deposits[n]))) out.push(brk('bank-balance', world, `bank:${n}`, want, B.capital[n]));
    }
    return out;
  },
};

/**
 * 'loan-book': per nation, banks.loans = principal + arrears of its home loan records; banks.foreign = its records
 * abroad x fx minus interbank debts it owes minus gold owed overseas (bullion.owed ÷ par: currency.shipMetal, a vault
 * short of gold paying overseas, documented there as a negative foreign claim); bondsHeld / foreignBonds = bank-held
 * bond faces (home / abroad x fx).
 */
export const loanBookCheck = {
  id: 'loan-book',
  begin() { return null; },
  end(world, tables) {
    if (!world.fin) return [];
    const nN = world.dims.nNations, B = world.banks, out = [];
    const home = new Float64Array(nN), abroad = new Float64Array(nN), bh = new Float64Array(nN), bf = new Float64Array(nN);
    for (const L of world.credit.loans) {
      const owed = L.principal + L.arrears;
      const ib = L.bType === BORROWER.BANK;               // interbank: lender's claim, borrower's debt (x fx)
      if (L.bank === L.cur && !ib) home[L.bank] += owed;
      else abroad[L.bank] += owed * fx(world, L.cur, L.bank);
      if (ib) abroad[L.bId] -= owed * fx(world, L.cur, L.bId);
    }
    const owed = world.continent?.bullion?.owed;
    if (owed) for (let n = 0; n < nN; n++) abroad[n] -= owed[n] / world.nations.par[n];
    for (const b of world.credit.bonds) {
      if (b.holderType === 'owners') continue;
      if (b.holder === b.issuer) bh[b.holder] += b.face; else bf[b.holder] += b.face * fx(world, b.issuer, b.holder);
    }
    for (let n = 0; n < nN; n++) {
      const s = Math.abs(B.deposits[n]);
      for (const [k, want] of [['loans', home[n]], ['foreign', abroad[n]], ['bondsHeld', bh[n]], ['foreignBonds', bf[n]]]) {
        if (!close(want, B[k][n], s)) out.push(brk('loan-book', world, `bank:${n} ${k}`, want, B[k][n]));
      }
    }
    return out;
  },
};

const metalTotals = (world) => {
  const B = world.banks, C = world.central;
  let gold = 0, silver = 0;
  for (let n = 0; n < world.dims.nNations; n++) {
    gold += B.gold[n] + B.hoardGold[n] + (C?.gold ? C.gold[n] : 0);
    silver += B.silver[n] + B.hoardSilver[n] + (C?.silver ? C.silver[n] : 0);
  }
  const purse = world.continent?.overseas?.purse;
  if (purse) for (let r = 0; r < purse.length; r++) gold += purse[r];
  return { gold, silver };
};

/** 'bullion': world gold (vaults + hoards + central + purses) and silver change only by flows.metalMade. */
export const bullionCheck = {
  id: 'bullion',
  begin(world) { return world.fin ? { ...metalTotals(world), had: world.continent?.overseas != null } : null; },
  end(world, tables, memo) {
    if (!memo) return [];
    const now = metalTotals(world), made = world.flows.metalMade, out = [];
    // The overseas purses are created once, at the end of week 0 (overseas.initOverseas: the regions' own bullion,
    // outside Aurelith): that week the new purses count as the start, not as metal made (as money.moneyChange).
    const o = world.continent?.overseas;
    if (!memo.had && o) for (let r = 0; r < o.normalPurse.length; r++) memo.gold += o.normalPurse[r];
    if (!near(memo.gold + made[0], now.gold)) out.push(brk('bullion', world, 'metal:gold', memo.gold + made[0], now.gold));
    if (!near(memo.silver + made[1], now.silver)) out.push(brk('bullion', world, 'metal:silver', memo.silver + made[1], now.silver));
    return out;
  },
};

/** 'hoard': per nation, hoard x par = hoardGold + hoardSilver x silverPrice (coin is metal). */
export const hoardCheck = {
  id: 'hoard',
  begin() { return null; },
  end(world, tables) {
    if (!world.fin) return [];
    const B = world.banks, sp = silverPrice(world), out = [];
    for (let n = 0; n < world.dims.nNations; n++) {
      const want = B.hoardGold[n] + B.hoardSilver[n] * sp, have = B.hoard[n] * parOf(world, n);
      if (!near(want, have)) out.push(brk('hoard', world, nationName(tables, n), want, have));
    }
    return out;
  },
};

export const FINANCE_CHECKS = Object.freeze([moneyBanksCheck, depositsCheck, bankBalanceCheck, loanBookCheck, bullionCheck, hoardCheck]);

/** PHASE3_CHECKS: PHASE2_CHECKS without 'money-gold' / 'money-nation', plus the finance checks. */
export const PHASE3_CHECKS = Object.freeze([
  ...PHASE2_CHECKS.filter((c) => c.id !== 'money-gold' && c.id !== 'money-nation'),
  ...FINANCE_CHECKS,
]);
