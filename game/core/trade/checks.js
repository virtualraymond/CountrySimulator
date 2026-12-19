// Phase 2 ledger checks (core/trade/CONTRACTS.md s.7). Run every week in tests, the scenario tool and the worker.
// The extended 'goods' (shipments in and out, transit at the destination) and 'stock-owners' (trade.held, route
// waiting) checks live in core/ledger.js; 'overseas-goods' and 'shipments' in overseas.js.

import { near, goodsConservation, finiteNumbers, stockOwnership } from '../ledger.js';
import { moneyMemo, moneyChange, nationCash, subsistMade } from '../money.js';
import { transitTotals } from './traders.js';
import { overseasGoodsCheck, shipmentsCheck } from './overseas.js';

/**
 * nationCashGross(world) -> Float64Array(nNations): Σ |cash| over every holder of each nation (nationCash's cells,
 * unsigned). The money checks' tolerance scale (AUDIT-fiscal F2): a treasury of -4e13 against owners of +4e13 nets to
 * the ordinary money stock, but each payment into either cell rounds at the size of the cells, not of the net.
 */
export function nationCashGross(world) {
  const nat = world.states.nation, out = new Float64Array(world.dims.nNations);
  const hh = world.households.cash, nP = hh.length / nat.length;
  for (let g = 0; g < hh.length; g++) out[nat[Math.floor(g / nP)]] += Math.abs(hh[g]);
  const own = world.nations.ownersCash, tre = world.nations.treasury, tr = world.trade?.cash;
  for (let n = 0; n < out.length; n++) out[n] += Math.abs(own[n]) + Math.abs(tre[n]) + (tr ? Math.abs(tr[n]) : 0);
  for (const b of world.buildings) out[nat[b.state]] += Math.abs(b.cash);
  if (world.sites) for (const st of world.sites) out[st.nation] += Math.abs(st.cash);
  return out;
}

const cellName = (world, tables, i) => {
  const nG = world.dims.nGoods;
  return `state:${tables.states.rows[Math.floor(i / nG)].id} good:${tables.goods.rows[i % nG].id}`;
};

/** 'transit': per state x good, stocks.inTransit = sum of the land lots heading there (traders.transitTotals). */
export const transitCheck = {
  id: 'transit',
  begin() { return null; },
  end(world, tables) {
    const want = transitTotals(world), have = world.stocks.inTransit, out = [];
    for (let i = 0; i < have.length; i++) {
      if (!near(want[i], have[i])) out.push({ check: 'transit', week: world.week, expected: want[i], actual: have[i], holder: cellName(world, tables, i) });
    }
    return out;
  },
};

/** 'money-gold': the gold value of all money (cash x par) plus the overseas purses is the same at week end. */
export const moneyGold = {
  id: 'money-gold',
  begin(world) { return moneyMemo(world); },
  end(world, tables, memo) {
    const { expected, actual } = moneyChange(world, memo);
    return near(expected, actual) ? [] : [{ check: 'money-gold', week: world.week, holder: 'money:gold', expected, actual }];
  },
};

/** 'money-nation': per nation, change in the cash of all its holders x par = change in nations.goldNet. */
export const moneyNation = {
  id: 'money-nation',
  begin(world) {
    return { cash: nationCash(world), gold: Float64Array.from(world.nations.goldNet ?? new Float64Array(world.dims.nNations)) };
  },
  end(world, tables, memo) {
    const cash = nationCash(world), gross = nationCashGross(world), par = world.nations.par, gn = world.nations.goldNet, out = [];
    const si = subsistMade(world);
    for (let n = 0; n < cash.length; n++) {
      const p = par ? par[n] : 1;
      const dCash = (cash[n] - memo.cash[n]) * p, dGold = (gn ? gn[n] : 0) - memo.gold[n] + si[n] * p;   // + subsistence income
      // relative to the nation's money held, gross (AUDIT-fiscal F2): a large cash pool makes tiny rounding look big in
      // absolute terms, and two large offsetting cells (treasury below 0, owners above) round at their own size
      const scale = Math.max(1, Math.abs(cash[n] * p), gross[n] * p, Math.abs(dCash), Math.abs(dGold));
      if (Math.abs(dCash - dGold) > 1e-9 * scale) {
        out.push({ check: 'money-nation', week: world.week, holder: `nation:${tables.nations.rows[n].id}`, expected: dGold, actual: dCash });
      }
    }
    return out;
  },
};

/** PHASE2_CHECKS: every week once the freight stage runs (tests, scenario tool, worker). */
export const PHASE2_CHECKS = Object.freeze([goodsConservation, finiteNumbers, moneyGold, stockOwnership, transitCheck,
  shipmentsCheck, overseasGoodsCheck, moneyNation]);
