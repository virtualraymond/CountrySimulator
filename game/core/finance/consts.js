// Finance constants the screens read too. Pure, no imports: the UI imports this file instead of the heavy modules that
// re-export these names (banks.js BANKING, currency.js STANDARD, centralbank.js CARD, investment.js INVEST.DEMAND_GROWTH).
export const BANKING = Object.freeze({ NONE: 0, FREE: 1, CHARTERED: 2, CENTRAL: 3 });
/** Monetary standard law steps (laws ids monetary_standard.*), stored per nation in nations.standard. */
export const STANDARD = Object.freeze({ SILVER: 0, BIMETALLIC: 1, GOLD: 2, PAPER: 3 });
export const CARD = Object.freeze({ NONE: 0, LEND: 1, BAILOUT: 2, FAIL: 3, SUSPEND_GOLD: 4 });
/** Demand growth expected over a build: the price tip's "coming" chip marks building under way above it. */
export const DEMAND_GROWTH = 0.03;
