// Ledger checks: "never created or destroyed". Run after every tick in test builds and the harness.
// A check is { id, begin(world, tables) -> memo, end(world, tables, memo) -> Break[] }.
// A Break is { check, week, holder, expected, actual, detail }. holder names who broke it,
// e.g. "state:north_vale good:grain" or "bank:3".

export const EPS = 1e-6; // relative tolerance: |a - b| <= EPS * max(1, |a|, |b|)

export function near(a, b, eps = EPS) {
  return Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b));
}

// Goods: made - used = change in stocks + change in goods in transit, per state x good.
// (Goods in transit are counted at their origin state until Phase 2 defines legs; the check
//  is per state x good for stocks+transit together, so freight moves must book both sides.)
export const goodsConservation = {
  id: 'goods',
  begin(world) {
    return { qty: Float64Array.from(world.stocks.qty), transit: Float64Array.from(world.stocks.inTransit) };
  },
  end(world, tables, memo) {
    const out = [];
    const { qty, inTransit } = world.stocks;
    const { made, used } = world.flows;
    const nG = world.dims.nGoods;
    for (let i = 0; i < qty.length; i++) {
      const expected = memo.qty[i] + memo.transit[i] + made[i] - used[i];
      const actual = qty[i] + inTransit[i];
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

// Later phases add: payments move deposits (Phase 3), bank identity
// gold + loans - deposits - cbDebt = capital (Phase 3), gold total = start + mined + net overseas (Phase 3).
export const DEFAULT_CHECKS = [goodsConservation, finiteNumbers];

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
