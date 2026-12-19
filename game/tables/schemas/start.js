// Frozen 1836 start tables (specs/P8-map-start.md s.6.4), written by tools/warmup.js into data/aurelith/. P8-start.
// Ids use ':' and '>' (state:good, from>to:good), so they are plain strings, not table ids. Numbers have 6 significant
// figures. createWorld reads them (s.7); without them a map starts from its seed or test tables.
const str = { type: 'string', required: true };
const num = { type: 'number' };
const num0 = { type: 'number', min: 0 };
const qtyMap = { type: 'map', value: { type: 'number', min: 0 } };
// startNations budget keys (core/fiscal/consts.js TAX_IDS, BAND_IDS, LINE_IDS 0-7; written out here so the schemas
// import no game code)
const TAX_KEYS = ['head', 'land', 'duty', 'profit', 'income'];
const BAND_KEYS = ['lower', 'middle', 'upper'];
const LINE_KEYS = ['admin', 'education', 'health', 'police', 'subsidies', 'infra', 'state_works', 'relief'];

export const startBuildings = {
  table: 'startBuildings', required: false,
  fields: {                       // test maps' startBuildings (jobs) share the table name: levels or jobs
    id: str, state: { type: 'ref', table: 'states', required: true }, type: { type: 'ref', table: 'buildings', required: true },
    foundingLevels: { type: 'int', min: 0 },
    method: { type: 'ref', table: ['methods', 'methodsteps'], parts: '+' }, levels: num0, jobs: num0, built: num0, cash: num, held: qtyMap, sales: num0, loan: num0,
    wage: num0, emp: { type: 'any' }, hireRate: { type: 'number', min: 0, max: 1 },   // P10 s.3.1: bw, staff per line, hiring rate
    lossWeeks: { type: 'int', min: 0 }, mothballed: { type: 'bool' },   // owner Q8 (16 Dec 2026): stage A's firms loss weeks / mothball
    moth: num0,   // owner answer E (16 Dec 2026): mothballed levels (capacity units) of a building not mothballed whole
    svcSales: num0,   // owner answer J (16 Dec 2026): a service building's sales EMA (production.svcRun), frozen from stage A
    inStock: qtyMap, outAvg: qtyMap, soldAvg: qtyMap,   // a settled start's stock market (production.loadStocks)
  },
};
export const startHouseholds = {
  table: 'startHouseholds', required: false,
  fields: { id: str, heads: num0, cash: num, wage: num0, spendRef: num0,   // id 'state:profession'
    wl: { type: 'int', min: 0, max: 99 }, wlNorm: num0, incE: num, onPlot: num0,   // P10 s.3.2
    incAcc: num, incLast: num,   // a settled start's income this month so far and last month (core/state.js applyStartHouseholds)
    // owner answer to WARMUP-REPORT Q-A (a), 16 Dec 2026: the group's people by age as shares of its heads (young, work,
    // old; stage A's migration moved them away from the profession's family mix) and its literacy (15+); the game's
    // initPop loads them instead of re-splitting the heads by the family mix
    ages: { type: 'map', keys: ['young', 'work', 'old'], value: { type: 'number', min: 0, max: 1 } },
    lit: { type: 'number', min: 0, max: 1 } },
};
/** P10 s.8.1: per state rural flag and plot land (su); written by the P10 warm-up (s.11.3 step 6). */
export const startStates = {
  table: 'startStates', required: false,
  fields: { id: { type: 'ref', table: 'states', required: true }, rural: { type: 'bool' }, plotP0: num0,
    plotHeld: qtyMap, plotOutAvg: qtyMap, plotSoldAvg: qtyMap },   // a settled start's plot stock market (production.initPlotStocks)
};
export const startMarkets = {
  table: 'startMarkets', required: false,
  fields: { id: str, price: { type: 'number', min: 0, required: true }, lastPrice: num0, store: num0, traderHeld: qtyMap,
    supply: num0, demand: num0, buyLocal: num0, fill: num0, hhFill: num0,
    flowAvg: num0, traderIn: qtyMap, traderSold: qtyMap },   // a settled start's normal sales, traders' inflow and sales
};
export const startNations = {
  table: 'startNations', required: false,
  // debt / debtRate / debtWeeks: the warm-up's stage A bonds (owner decision (b) of 16 Dec 2026), one owners-held 10-year
  // bond at the start (bonds.init): face, face-weighted coupon (yearly), face-weighted weeks to redemption
  // taxOn / taxRate / bands / lines / repayPace / repayKeep: the budget the AI Treasury desk left at the end of stage A
  // (owner answer A of 16 Dec 2026: written into the start; core/fiscal initFiscal loads them over the law defaults):
  // taxes switched on (1) or off (0) and their rates, the income-tax band rates, spending line levels (lines 0-7: the
  // slider lines and poor relief) and the repayment pace / weeks of spending kept
  fields: { id: { type: 'ref', table: 'nations', required: true }, ownersCash: num, treasury: num, traderCash: num, bankLoans: num0,
    debt: num0, debtRate: num0, debtWeeks: num0,
    // outputWeek / revenueWeek: the 13-week averages of a week's value added and of the treasury's revenue at the freeze
    // (V3WAY-17DEC s.3); bonds.init starts outputYear / revenueYear at 52 x these, so week 0 reads correctly
    outputWeek: num0, revenueWeek: num0,
    // profitMonth: the nation's monthly profit of non-plot buildings as the start's first months show it (tools/warmup.js
    // measures it on the written start); banks.init fills the profit ring (confidence's profit surprise) with it
    profitMonth: { type: 'number' },
    taxOn: { type: 'map', keys: TAX_KEYS, value: { type: 'int', min: 0, max: 1 } },
    taxRate: { type: 'map', keys: TAX_KEYS, value: { type: 'number', min: 0 } },
    bands: { type: 'map', keys: BAND_KEYS, value: { type: 'number', min: 0 } },
    lines: { type: 'map', keys: LINE_KEYS, value: { type: 'number', min: 0 } },
    repayPace: num0, repayKeep: num0,
    // schools: the Schools institution's investment level the AI left at the end of stage A (core/progress/schools.js; 0 under No Schools,
    // else 1..5); the size starts at the level. Missing: 0 under No Schools, 1 under any other Education law
    schools: { type: 'int', min: 0, max: 5 },
    // tariff: the tariff law the Treasury desk left at the end of stage A (owner answer W2 (a) of 16 Dec 2026: its last
    // surplus step lowers it one level); createWorld and initLaws load it over the nations row
    tariff: { type: 'enum', values: ['tariff.free_trade_0', 'tariff.moderate_10', 'tariff.protectionist_25'] },
    // bank / interbank: a settled start's bank books and the interbank loans the nation's banks owe (banks.bankBookRow)
    bank: { type: 'any' }, interbank: { type: 'any' },
    // Settled starts keep each outstanding creditor and coupon in the issuer's currency.
    bonds: { type: 'list', nonEmpty: true, of: {
      holder: { type: 'ref', table: 'nations', required: true },
      holderType: { type: 'enum', values: ['bank', 'owners', 'foreign'], required: true },
      kind: { type: 'enum', values: ['10y', '20y', 'perpetual'], required: true },
      face: { ...num0, required: true }, rate: { ...num0, required: true },
      age: { type: 'int', min: 0, required: true }, purpose: { type: 'string' },
    } } },
};
export const startFlows = {
  table: 'startFlows', required: false,
  // waiting: goods bought at the source and waiting for freight (route.waiting at the freeze), optional
  fields: { id: str, qtyWeek: num0, waiting: num0 },                           // id 'from>to:good' (states or regions)
};
// startLots: the lots in transit at the freeze (stage A's trade.lots), one row per (route, nation, weeksLeft); optional.
// id = '<route>|<nation>|<weeksLeft>' (unique), route 'from>to:good' (states or regions; a region end = an overseas-bound
// or imported lot), nation = the trader's nation, weeksLeft = weeks to arrival (0 = lands in the first week), unitCost = qty-weighted cost a unit.
// A missing table = no lots.
export const startLots = {
  table: 'startLots', required: false,
  fields: { id: str, route: str, nation: str, qty: num0, weeksLeft: num0, unitCost: num0 },
};
export const startOverseas = {
  table: 'startOverseas', required: false,
  fields: { id: str, pool: num0, price: num0, normal: num0, purse: num0, normalPurse: num0 },   // 'region' / 'region:good'
};
export const startMeta = {
  table: 'startMeta', required: false,
  fields: { id: str, staffMult: { type: 'number', min: 0.1 }, years: num0, priceIndex: num0, seed: { type: 'string' }, startYear: num0, converged: { type: 'bool' },
    hurdle: num0, verified: { type: 'bool' },   // P10 s.11: stage A hurdle h_A; stage B verification passed
    settledWeeks: num0,     // tools/start-settle.mjs: weeks the start ran on the full game's rules before it was written
    harvest: { type: 'any' },   // a settled start's harvest year in force (events/harvest.js harvestRow / loadStartHarvest)
    bullion: { type: 'any' } },   // a settled start's world gold and silver stock (banks.loadBankBooks)
};
/** Construction sites under way at the freeze (tools/start-settle.mjs; investment.loadStartSites): owner a nation id, rec the
 * site record's own fields (investment.SITE_OWN_FIELDS excepted), retool the building id and method of a method switch. */
export const startSites = {
  table: 'startSites', required: false,
  fields: { id: str, state: { type: 'ref', table: 'states', required: true }, type: { type: 'ref', table: 'buildings', required: true },
    owner: { type: 'ref', table: 'nations', required: true }, rec: { type: 'any' }, retool: { type: 'any' } },
};
