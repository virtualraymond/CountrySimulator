// Frozen 1836 start tables (specs/P8-map-start.md s.6.4), written by tools/warmup.js into data/aurelith/. P8-start.
// Ids use ':' and '>' (state:good, from>to:good), so they are plain strings, not table ids. Numbers have 6 significant
// figures. createWorld reads them (s.7); without them a map starts from its seed or test tables.
const str = { type: 'string', required: true };
const num = { type: 'number' };
const num0 = { type: 'number', min: 0 };
const qtyMap = { type: 'map', value: { type: 'number', min: 0 } };

export const startBuildings = {
  table: 'startBuildings', required: false,
  fields: {                       // test maps' startBuildings (jobs) share the table name: levels or jobs
    id: str, state: { type: 'ref', table: 'states', required: true }, type: { type: 'ref', table: 'buildings', required: true },
    method: { type: 'ref', table: 'methods' }, levels: num0, jobs: num0, built: num0, cash: num, held: qtyMap, sales: num0, loan: num0,
    wage: num0, emp: { type: 'any' }, hireRate: { type: 'number', min: 0, max: 1 },   // P10 s.3.1: bw, staff per line, hiring rate
  },
};
export const startHouseholds = {
  table: 'startHouseholds', required: false,
  fields: { id: str, heads: num0, cash: num, wage: num0, spendRef: num0,   // id 'state:profession'
    wl: { type: 'int', min: 0, max: 99 }, wlNorm: num0, incE: num, onPlot: num0 },   // P10 s.3.2
};
/** P10 s.8.1: per state rural flag and plot land (su); written by the P10 warm-up (s.11.3 step 6). */
export const startStates = {
  table: 'startStates', required: false,
  fields: { id: { type: 'ref', table: 'states', required: true }, rural: { type: 'bool' }, plotP0: num0 },
};
export const startMarkets = {
  table: 'startMarkets', required: false,
  fields: { id: str, price: { type: 'number', min: 0, required: true }, lastPrice: num0, store: num0, traderHeld: qtyMap },
};
export const startNations = {
  table: 'startNations', required: false,
  // debt / debtRate / debtWeeks: the warm-up's stage A bonds (owner decision (b) of 16 Dec 2026), one owners-held 10-year
  // bond at the start (bonds.init): face, face-weighted coupon (yearly), face-weighted weeks to redemption
  fields: { id: { type: 'ref', table: 'nations', required: true }, ownersCash: num, treasury: num, traderCash: num, bankLoans: num0,
    debt: num0, debtRate: num0, debtWeeks: num0 },
};
export const startFlows = {
  table: 'startFlows', required: false,
  fields: { id: str, qtyWeek: num0 },                                         // id 'from>to:good' (states or regions)
};
export const startOverseas = {
  table: 'startOverseas', required: false,
  fields: { id: str, pool: num0, price: num0, normal: num0, purse: num0, normalPurse: num0 },   // 'region' / 'region:good'
};
export const startMeta = {
  table: 'startMeta', required: false,
  fields: { id: str, staffMult: { type: 'number', min: 0.1 }, years: num0, priceIndex: num0, seed: { type: 'string' }, startYear: num0, converged: { type: 'bool' },
    hurdle: num0, verified: { type: 'bool' } },   // P10 s.11: stage A hurdle h_A; stage B verification passed
};
