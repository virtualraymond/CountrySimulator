// Stage 3, freight (weekly), after production and before clearing. The order of calls is part of the Phase 2
// contract (core/trade/CONTRACTS.md s.2): overrides expire, overseas regions step, transit spoils and lands, routes
// (monthly), flows planned against capacity and cash, freight floors at month end. Goods and freight are bought in
// the clearing stage (traders.postBuys / postFreightBuys) and shipped by traders.dispatch.

import { runFreight } from '../trade/traders.js';

export function runFreightStage(ctx) {
  runFreight(ctx);
}
