// Budget constants (P5-budget s.3.1, s.5, s.6; specs/P5-budget.md). PROVISIONAL values marked P in the spec; tune in build.

import { TAX_IDS as GATE_TAX_IDS } from '../research/gates.js';

/** Taxes (slot 5 of taxWeek / revTotal / baseTotal = tariffs, P2). */
export const TAX = Object.freeze({ HEAD: 0, LAND: 1, DUTY: 2, PROFIT: 3, INCOME: 4 });
export const N_TAX = 5;
export const TARIFF_SLOT = 5;
export const N_TAX_SLOTS = 6;
export const TAX_IDS = GATE_TAX_IDS;                       // ['head', 'land', 'duty', 'profit', 'income']
/** Income-tax bands (= hooks.INCOME). */
export const BAND = Object.freeze({ LOWER: 0, MIDDLE: 1, UPPER: 2 });
export const N_BAND = 3;
export const BAND_IDS = Object.freeze(['lower', 'middle', 'upper']);

/** Budget lines. Slider lines 0-7 and WORKS take a level 0..CAP[publicSpending]; INTEREST fixed; REPAY uses pace.
 *  FOOD_GUARANTEE and EXPORT_SUBSIDY (V3WAY-17DEC s.1) are obligation lines: no slider, set by the trade orders. */
export const LINE = Object.freeze({ ADMIN: 0, EDUCATION: 1, HEALTH: 2, POLICE: 3, SUBSIDIES: 4, INFRA: 5, STATE_WORKS: 6,
  RELIEF: 7, WORKS: 8, INTEREST: 9, REPAY: 10, FOOD_GUARANTEE: 11, EXPORT_SUBSIDY: 12, POLITICS: 13, BUYOUT: 14,
  BANK_RESCUE: 15, LICENCES: 16, EMBASSIES: 17 });
export const N_LINE = 18;
export const LINE_IDS = Object.freeze(['admin', 'education', 'health', 'police', 'subsidies', 'infra', 'state_works',
  'relief', 'works', 'interest', 'repay', 'food_guarantee', 'export_subsidy', 'politics', 'buyout', 'bank_rescue', 'licences', 'embassies']);

/** Start rates and ranges (s.3.1; income start = band minimums, D10). */
export const RATE = Object.freeze({
  START: Object.freeze([0.25, 0.10, 0, 0.05, 0]),          // head (money a head a year, design scale), land, duty slot, profit, income slot
  MIN: Object.freeze([0, 0, 0, 0, 0]),
  // AI floor: Victoria 3's min_tax_level = low (ai_strategies/00_default_strategy.txt). V3 keeps each level's rate in its
  // engine, so its five levels (very low .. very high) are spread evenly over our range, top = MAX: low = 2/5 of MAX.
  AI_MIN: Object.freeze([0.6, 0.10, 0, 0, 0]),
  MAX: Object.freeze([1.5, 0.25, 0.5, 0.20, 0]),            // head 1.5 = 5.2% of a Farmhand year a head (17 Dec 2026 start revenue fix; was 0.5)
  DUTY_START: 0.10, DUTY_MIN: 0, DUTY_MAX: 0.5,
  BAND_START: Object.freeze([0, 0.03, 0.05]),
  BAND_MIN: Object.freeze([0, 0.03, 0.05]),
  BAND_MAX: Object.freeze([0.05, 0.10, 0.20]),
});
/** Goods with a 10% start duty when present in the goods table (s.2). */
export const DUTY_GOODS = Object.freeze(['sugar', 'tea', 'coffee', 'tobacco', 'liquor', 'wine']);
/** Need points per state of each tax that is on (s.3.1); duty: 1 per good with duty > 0; tariffs 1 per port / border state. */
export const NEED_POINTS = Object.freeze([1, 2, 0, 3, 5]);

/** Line of each public / infrastructure building type (s.5.1). Test-model public rows name their line ('administration'). */
export const LINE_OF_TYPE = Object.freeze({
  tax_offices: LINE.ADMIN, government_offices: LINE.ADMIN,
  school: LINE.EDUCATION, trade_school: LINE.EDUCATION, university: LINE.EDUCATION,
  hospital: LINE.HEALTH, sanitation_works: LINE.HEALTH,
  telegraph_office: LINE.INFRA, cable_station: LINE.INFRA, telephone_exchange: LINE.INFRA, tramway: LINE.INFRA,
});
/** Line names used by the test model's public rows. */
export const LINE_OF_NAME = Object.freeze({ administration: LINE.ADMIN, admin: LINE.ADMIN, education: LINE.EDUCATION,
  health: LINE.HEALTH, infra: LINE.INFRA, infrastructure: LINE.INFRA });
/** TREASURY-owned transport plants (non-public) book to INFRA; any other non-public TREASURY plant to STATE_WORKS (R12). */
export const INFRA_TYPES = Object.freeze(['railway', 'port', 'wagons', 'wagonyard']);
/** Farm types (land tax, never profit tax): test model; full tables group "Land: ..." except these. */
export const TEST_FARMS = Object.freeze(['farm', 'plantation']);
export const LAND_NOT_FARM = Object.freeze(['timbercamp', 'fishery']);

export const FISCAL = Object.freeze({
  // collection (s.3.3)
  COLLECT_BASE: 0.60, COLLECT_SPAN: 0.35, RAMP_START: 0.6, RAMP_WEEKS: 52,
  HEAD_FARMHAND_YEAR: 28.8,                 // head tax 0.25 against a 28.8 Farmhand year (D12)
  CAP_POINTS_PER_LEVEL: 1,                  // collection points per tax-office level (D11, P)
  // lines (s.5)
  CAP: Object.freeze([1.00, 1.25, 1.50]),   // slider cap by Public spending law step (Frugal, Public works, Grand projects)
  // Welfare law: No Social Security, Poor Laws, Wage Subsidies, Old Age Pension. Victoria 3 pays welfare through
  // institution_social_security (state_welfare_payments_add 0.2 a level), counted at 2 levels (politics WAGE_TARGET);
  // law_old_age_pension adds 0.1 (laws/02_welfare.txt).
  RELIEF_K: Object.freeze([0, 0.4, 0.4, 0.5]),
  // works programme (s.5.2)
  WORKS_ON: 0.07, WORKS_OFF: 0.055,         // auto switch on avg3
  WORKS_SHARE: 0.6, WORKS_FLOOR: 0.03,      // J* = level x 0.6 x max(0, u - 0.03) x L / CREW
  CREW_TEST: 1, CREW_FULL: 20,              // staff units per crew (test model: 1 job)
  JOBS_RAMP: 0.25,                          // jobs += 0.25 x (J* - jobs) a month
  GAP_MIN: 1, GAP_SHARE: 0.05,              // new site when gap >= max(1, 0.05 x jobs)
  MAX_WORKS_SITES: Infinity,                // s.5.2 says "< 4 live works sites (P)"; s.10 p5_works expects 10: see report
  FUND_MARGIN: 1.2,                         // monthly site cash = 1.2 x next month's weeks x cost / weeks
  WORKS_BOND: '20y',
  // debt (s.5.3, s.6)
  PACE: 0.015, PACE_MAX: 0.03,              // repayment pace (share of debt a month)
  BUFFER_WEEKS: 13,                         // treasury kept back: 13 x mean weekly spending of the last month
  GOOD_YEAR_U: 0.05,                        // auto repays only when avg12 < 5% and works off
  FORCED_CAP: 0.8,                          // forced budget / cut spending: lines 0-7 at most 0.8
  DEFAULT_WEIGHT: Object.freeze({ reschedule: 1, partial: 2, full: 2 }),
  BOND_KINDS: Object.freeze(['10y', '20y', 'perpetual']),
});
