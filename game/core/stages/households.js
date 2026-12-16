// Stage 5, households (weekly). Phase 1: household and owner orders are posted inside clearing (they are
// buy orders in each state's book, markets.md s.1.1); this stage only closes the week for households.
// Phase 4 replaces the stub with needs, living standard and famine records.

import { afterMarket } from '../households_stub.js';

export function runHouseholds(ctx) {
  afterMarket(ctx);
}
