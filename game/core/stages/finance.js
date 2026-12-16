// Stage 6, finance (weekly). The order of calls is part of the Phase 3 contract (core/finance/CONTRACTS.md s.2):
// currencies and bullion -> central bank -> loan service -> bonds -> firms (default, bankruptcy) -> banks (runs,
// room, month-end confidence, panic, failure, phase). Returns at once until banks.initFinance has run (world.fin).

import * as currency from '../finance/currency.js';
import * as centralbank from '../finance/centralbank.js';
import * as banks from '../finance/banks.js';
import * as bonds from '../finance/bonds.js';
import * as firms from '../finance/firms.js';
import { fiscalWeekly } from '../fiscal/index.js';

export function runFinanceStage(ctx) {
  if (!ctx.world.fin) return;
  currency.weekly(ctx);      // 1. world gold, mines, silver price, par, revaluation
  centralbank.weekly(ctx);   // 2. bank rate, limits, lender of last resort, continent rate
  banks.service(ctx);        // 3. interest and repayments, arrears
  fiscalWeekly(ctx);         // 3b. P5-budget: taxes, lines, relief, works, repayment, M09 cards (wave 0 stub)
  bonds.weekly(ctx);         // 4. coupons, redemptions, issues, premium, default test
  firms.weekly(ctx);         // 5. mothball, missed months, bankruptcy, scrap
  banks.weekly(ctx);         // 6. runs, room, dividends, confidence, panic, failure, phase, crisis
}
