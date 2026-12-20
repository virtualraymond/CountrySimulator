// Ledger checks: "never created or destroyed". Run after every tick in test builds and the harness.
// A check is { id, begin(world, tables) -> memo, end(world, tables, memo) -> Break[] }.
// A Break is { check, week, holder, expected, actual, detail }. holder names who broke it,
// e.g. "state:north_vale good:grain" or "bank:3".

import { moneyMemo, moneyChange } from './money.js';

export const EPS = 1e-6; // relative tolerance: |a - b| <= EPS * max(1, |a|, |b|)

export function near(a, b, eps = EPS) {
  return Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b));
}

// Goods: made - used + shippedIn - shippedOut = change in (stocks + input stocks + goods in transit), per state x good.
// Phase 2: goods in transit are counted at their DESTINATION state from dispatch (core/trade/CONTRACTS.md s.4);
// shippedOut leaves the source cell, shippedIn enters the destination cell (absent before Phase 2: 0).
export const goodsConservation = {
  id: 'goods',
  begin(world) {
    const inQty = world.stocks.inQty;
    // goods in building input stocks (stocks.inQty) are goods: they count with the stocks
    return { qty: inQty ? world.stocks.qty.map((q, i) => q + inQty[i]) : Float64Array.from(world.stocks.qty), transit: Float64Array.from(world.stocks.inTransit) };
  },
  end(world, tables, memo) {
    const out = [];
    const { qty, inTransit, inQty } = world.stocks;
    const { made, used, shippedIn, shippedOut } = world.flows;
    const nG = world.dims.nGoods;
    for (let i = 0; i < qty.length; i++) {
      const expected = memo.qty[i] + memo.transit[i] + made[i] - used[i]
        + (shippedIn ? shippedIn[i] - shippedOut[i] : 0);
      const actual = qty[i] + (inQty ? inQty[i] : 0) + inTransit[i];
      if (!near(expected, actual)) {
        const s = Math.floor(i / nG), g = i % nG;
        out.push({ check: 'goods', week: world.week, expected, actual,
          holder: `state:${tables.states.rows[s].id} good:${tables.goods.rows[g].id}` });
      }
    }
    return out;
  },
};

// Every number in the world's float arrays is finite at the end of the week (no NaN, no Infinity).
// The goods check only sees stocks and flows; this catches a NaN price or treasury in the week it appears.
// Reports the first bad cell of each array.
export const finiteNumbers = {
  id: 'finite',
  begin() { return null; },
  end(world, tables) {
    const out = [];
    const { nStates, nNations, nGoods } = world.dims;
    const rowId = (t, i) => tables[t]?.rows[i]?.id ?? `#${i}`;
    for (const [section, value] of Object.entries(world)) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      for (const [key, arr] of Object.entries(value)) {
        if (!(arr instanceof Float64Array || arr instanceof Float32Array)) continue;
        // (speed, the same breaks: x * 0 is 0 for a finite x and NaN otherwise, so a sum of 0 says every cell is finite
        // and the cell-by-cell search below only runs for an array that holds a bad one)
        let bad = 0;
        for (let i = 0; i < arr.length; i++) bad += arr[i] * 0;
        if (bad === 0) continue;
        for (let i = 0; i < arr.length; i++) {
          if (Number.isFinite(arr[i])) continue;
          let where = `[${i}]`;
          if (arr.length === nStates * nGoods) where = `state:${rowId('states', Math.floor(i / nGoods))} good:${rowId('goods', i % nGoods)}`;
          else if (arr.length === nStates) where = `state:${rowId('states', i)}`;
          else if (arr.length === nNations) where = `nation:${rowId('nations', i)}`;
          out.push({ check: 'finite', week: world.week, expected: 'a finite number', actual: arr[i],
            holder: `${section}.${key} ${where}` });
          break;
        }
      }
    }
    return out;
  },
};

// Money: the sum over every holder (core/money.js moneyTotal: cash x par + overseas purses, in gold) is the same at
// week end as at week start, plus this week's subsistence income (money.issueSubsistence).
export const moneyConservation = {
  id: 'money',
  begin(world) { return moneyMemo(world); },
  end(world, tables, memo) {
    const { expected, actual } = moneyChange(world, memo);
    return near(expected, actual) ? [] : [{ check: 'money', week: world.week, holder: 'money:total', expected, actual }];
  },
};

// Stock ownership: per state x good, stocks.qty = sum of the state's buildings' held stock + stocks.store
// (+ Phase 2: goods landed and held by trade sectors, trade.held[n,s,g], and goods bought for a route and waiting for
// freight at its source state, route.waiting).
// So every unit in a state's stock has an owner who is paid when it is sold back (markets s.1.3).
export const stockOwnership = {
  id: 'stock-owners',
  begin() { return null; },
  end(world, tables) {
    const { qty, store } = world.stocks;
    const nG = world.dims.nGoods;
    const owned = Float64Array.from(store);
    // (P10 speed-cold: for-in walks the same own keys in the same order as Object.entries, without a pair array per
    // building; held is a plain record, so nothing inherited is enumerable)
    const gIdx = tables.goods.index;
    for (const b of world.buildings) {
      const held = b.held;
      for (const gid in held) {
        const g = gIdx.get(gid);
        if (g !== undefined) owned[b.state * nG + g] += held[gid];
      }
    }
    const trade = world.trade;
    if (trade) {
      const cells = owned.length;
      // Most nation/state/good combinations hold nothing. Read every cell,
      // preserving nation order and reporting nonfinite or negative stock too.
      for (let k = 0; k < trade.held.length; k++) {
        const q = trade.held[k];
        if (q !== 0) owned[k % cells] += q;
      }
      for (const r of trade.routes) if (r.waiting > 0 && r.src >= 0) owned[r.src * nG + r.good] += r.waiting;
    }
    const out = [];
    for (let i = 0; i < qty.length; i++) {
      if (!near(qty[i], owned[i])) {
        out.push({ check: 'stock-owners', week: world.week, expected: owned[i], actual: qty[i],
          holder: `state:${tables.states.rows[Math.floor(i / nG)].id} good:${tables.goods.rows[i % nG].id}` });
      }
    }
    // input stocks: inQty[s,g] = the sum of the state's buildings' inStock[g]
    const inQty = world.stocks.inQty;
    if (inQty) {
      const ins = new Float64Array(inQty.length);
      for (const b of world.buildings) {
        const st = b.inStock;
        if (!st) continue;
        for (const gid in st) {
          const g = gIdx.get(gid);
          if (g !== undefined) ins[b.state * nG + g] += st[gid];
        }
      }
      for (let i = 0; i < inQty.length; i++) {
        if (!near(inQty[i], ins[i])) {
          out.push({ check: 'stock-owners', week: world.week, expected: ins[i], actual: inQty[i],
            holder: `inputs state:${tables.states.rows[Math.floor(i / nG)].id} good:${tables.goods.rows[i % nG].id}` });
        }
      }
    }
    return out;
  },
};

// Later phases add: payments move deposits (Phase 3), bank identity
// gold + loans - deposits - cbDebt = capital (Phase 3), gold total = start + mined + net overseas (Phase 3).
export const DEFAULT_CHECKS = [goodsConservation, finiteNumbers];
// Phase 1 runs with the real stages use PHASE1_CHECKS. money and stock-owners are not in DEFAULT_CHECKS yet
// because the Phase 0 probe stages and test stages add stock without an owner and treasury money from nothing;
// move them there when those stages are retired (lead decision; CONTRACTS.md s.5).
export const PHASE1_CHECKS = [...DEFAULT_CHECKS, moneyConservation, stockOwnership];

export class LedgerError extends Error {
  constructor(breaks) {
    const b = breaks[0];
    super(`ledger break [${b.check}] week ${b.week} at ${b.holder}: expected ${b.expected}, got ${b.actual}` +
      (breaks.length > 1 ? ` (+${breaks.length - 1} more)` : ''));
    this.breaks = breaks;
  }
}

/**
 * createLedger(checks) -> { begin(world, tables), end(world, tables) -> Break[] }
 * Call begin before the week's stages and end after them. end() returns [] when all checks hold.
 */
export function createLedger(checks = DEFAULT_CHECKS) {
  let memos = null;
  return {
    checks,
    begin(world, tables) { memos = checks.map((c) => c.begin(world, tables)); },
    end(world, tables) {
      if (!memos) throw new Error('ledger.end called without begin');
      const breaks = checks.flatMap((c, i) => c.end(world, tables, memos[i]));
      memos = null;
      return breaks;
    },
  };
}
