// Phase 2 ledger checks (core/trade/CONTRACTS.md s.7). Run every week in tests, the scenario tool and the worker.
// The extended 'goods' (shipments in and out, transit at the destination) and 'stock-owners' (trade.held, route
// waiting) checks live in core/ledger.js; 'overseas-goods' and 'shipments' in overseas.js.

import { near, goodsConservation, finiteNumbers, stockOwnership } from '../ledger.js';
import { moneyMemo, moneyChange, nationCash } from '../money.js';
import { transitTotals } from './traders.js';
import { overseasGoodsCheck, shipmentsCheck } from './overseas.js';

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
    const cash = nationCash(world), par = world.nations.par, gn = world.nations.goldNet, out = [];
    for (let n = 0; n < cash.length; n++) {
      const p = par ? par[n] : 1;
      const dCash = (cash[n] - memo.cash[n]) * p, dGold = (gn ? gn[n] : 0) - memo.gold[n];
      // relative to the nation's money stock: a large cash pool makes tiny rounding look big in absolute terms
      const scale = Math.max(1, Math.abs(cash[n] * p), Math.abs(dCash), Math.abs(dGold));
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
