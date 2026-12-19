// P4-population constants (specs/P4-population.md; Reconcile block overrides the body). P = provisional (tune in build).
// Units: people in thousands, money in the nation's currency (gold where marked), wages per worker per month,
// mf = month fraction = MONTH_WEEKS[month] x 12/52 ("x a month" -> x x mf; "x a year" -> x x mf / 12).

export const POP = Object.freeze({
  // Births and deaths: Victoria 3's base birthrate and mortality a month by standard of living in V3 points
  // (common/defines/00_defines.txt "Pop Growth Constants"; vital.js v3Birth, v3Mortality). Our own factors multiply them:
  // births by literacy, city share, spare land and profession; deaths by city, health law, working conditions; ages.
  V3_GROWTH: Object.freeze({ MIN_BIRTH: 0.0006, MAX_BIRTH: 0.0045, MIN_MORT: 0.00045, MAX_MORT: 0.0055,
    EQ_SOL: 5, TRANS_SOL: 10, MAX_SOL: 15, STABLE_SOL: 25, TRANS_BIRTH_MULT: 1, MAX_GROWTH_MORT_MULT: 0.35 }),
  LIT_B: 0.25, CITY_B: 0.15, FRONTIER: 0.10,
  // deaths: age multipliers child / work / old
  MAGE: Object.freeze([1.5, 0.4, 3.1]),
  CITY_D: 1.25, SLUM_D: 0.2, SLUM_D_CODES: 0.1,
  // s.5.3 net natural cap per group (share a year): births - normal deaths in [NET_LO, NET_HI]
  NET_LO: -0.04, NET_HI: 0.03,
  // s.5.4 starvation, Victoria 3's (common/defines/00_defines.txt NPops, static_modifiers starvation_penalty): a group starves under
  // STARVE fed share, severely under SEVERE; births and deaths move with s = clamp((STARVE - fE) / STARVE, 0, 1); a state is in
  // famine when FAM_SHARE of its people starve and FAM_SEVERE of them starve severely (this week, no counters)
  STARVE: 0.4, SEVERE: 0.2, FAM_SHARE: 0.35, FAM_SEVERE: 0.15,
  STARVE_BIRTH: 0.7, STARVE_DEATH: 0.6, SEVERE_BIRTH: 0.9, SEVERE_DEATH: 1.0,
  // s.5.5 ageing a year
  UP_CHILD: 0.049, UP_WORK: 0.013,
  // s.6 cities, Lodging, health
  SUBSIST_PLACE: 0.3, BASIC_PLACE: 0.5, CROWD_CAP: 4, H_FLOOR: 0.05,
  P_SCALE: 60, TRAFFIC_K: 10, TRAFFIC_CAP: 2, RENT_MEMORY: 60, RENT_CAP: 1.2,
  // s.6.5 disease
  CHOL_REVERT: 0.05, CHOL_NOISE: 0.03, WAVE_CHANCE: 1 / 120, WAVE_ADD: 0.5,
  SEED_K: 0.02, SEED_MAX: 0.5, SHIP_CAP: 2, QUARANTINE: 0.8, SPARK_AT: 80, SPARK_WEEK: 1 / 400,
  SEASON: 13, IMMUNE_WEEKS: 104, ATTACK: 0.04, CFR: 0.5, SPREAD_AT: 30, PRESSURE_ALERT: 70, ABAR_ALERT: 0.5,
  TYPHUS: 10,
  // s.7 professions
  GAP_CAP: 2, BOARD: 0.3, SAVINGS_WEEKS: 26, X_MONTHS: 10, POOR_LEVEL: 3, BONDED: 0.25,
  // s.8 migration
  MIG_K: 0.02, LS_K: 0.02, HOME_FLOOR: 0.1, OLD_SHARE: 0.25, RENT_WORKERS: 0.45,
  BORDER_WEEKS: 13, STRANGE_WEEKS: 39, EXIT_WEEKS: 8, MAX_LEGS: 8, LAW_MULT: Object.freeze([4, 2, 1]),
  CHAIN: 0.5, CHAIN_SHARE: 0.05,
  // memoryless monthly move-out limit (V3WAY s.2): out_max = R_W x weeks in the month x N x LAW_OUT[movement law step]
  R_W: 0.0023, LAW_OUT: Object.freeze([0.25, 0.5, 1]),
  // the same limit on moving in (V3 MIGRATION_MAX_PER_STATE_BASE: "from or to a state"), less U_IN x the state's unemployed
  // a week (V3 MIGRATION_MAX_PER_STATE_UNEMPLOYMENT_TARGET_FRACTION = 0.05)
  U_IN: 0.05,
  LEG_ROAD: 1, LEG_RAIL: 0.25, LEG_WATER: 0.5,
  // R8: Migration law factor: Closed Borders, Migration Controls, No Migration Controls
  IMM_LAW: Object.freeze([0.1, 0.6, 1.0]),
  // s.8.3-8.5 overseas
  BERTHS_PER_LEVEL: 10, TEST_PORT_LEVEL: 40, IMM_CASH_WEEKS: 4,
  ARRIVE_AGES: Object.freeze([0.20, 0.75, 0.05]),
  RETURN_RATE: 0.0025, RETURN_YEARS: 12, INCOME_SHARE: 0.45, REMIT: 0.05,
  DECAY_ABROAD: 240, DECAY_5: 60, DECAY_10: 120,
  // s.9 expectations
  E_MEMORY: 60, LS_EXP_K: 4, LS_EXP_CAP: 2,
  // R6 literacy (year end)
  LIT_STEP: 0.05, LIT_DEFAULT: 0.30,
  // reasons on change (>= 25% move)
  NOTE_MOVE: 0.25,
  // law mirrors (R8): defaults when absent
  LAW_DEFAULTS: Object.freeze({ movement: 2, immigration: 1, housing: 0 }),
});

/** Housing law steps (nations.housing). */
export const HOUSING = Object.freeze({ NONE: 0, CODES: 1, RENT_CONTROL: 2 });

/** Start age mix (child / work / old), s.2. */
export const MIX_FAMILY = Object.freeze([0.37, 0.56, 0.07]);
export const MIX_SERVANT = Object.freeze([0.05, 0.93, 0.02]);

/**
 * Per-profession constants (s.2), keyed by profession id. city: 1 city, 0 country, 'sv' servants (share svCity[s]).
 * m: mobility; beds: servant beds per head (employers); births: birth multiplier; pw: workers per working-age person
 * (R2: PART ÷ start work share = 0.45 / 0.56; servants 0.70 / 0.93; the test model uses 1).
 */
const PW_FAMILY = 0.45 / 0.56, PW_SERVANT = 0.70 / 0.93;
export const PROF = Object.freeze({
  cottagers:     { city: 0, m: 1.0, mYeoman: 0.5, mix: MIX_FAMILY, beds: 0, births: 1, pw: PW_FAMILY },
  servants:      { city: 'sv', m: 1.0, mix: MIX_SERVANT, beds: 0, births: 0.6, birthsTo: 'hands', pw: PW_SERVANT },
  hands:         { city: 1, m: 1.0, mix: MIX_FAMILY, beds: 0, births: 1, pw: PW_FAMILY },
  farmers:       { city: 0, m: 1.0, mix: MIX_FAMILY, beds: 0, births: 1, pw: PW_FAMILY },
  operatives:    { city: 1, m: 0.5, mix: MIX_FAMILY, beds: 0, births: 1, pw: PW_FAMILY },
  mechanics:     { city: 1, m: 0.25, mix: MIX_FAMILY, beds: 0, births: 1, pw: PW_FAMILY },
  bookkeepers:   { city: 1, m: 0.25, mix: MIX_FAMILY, beds: 0, births: 1, pw: PW_FAMILY },
  bureaucrats:   { city: 1, m: 0.25, mix: MIX_FAMILY, beds: 0, births: 1, pw: PW_FAMILY },
  clergymen:     { city: 1, m: 0.25, mix: MIX_FAMILY, beds: 0, births: 1, pw: PW_FAMILY },
  officers:      { city: 1, m: 0.25, mix: MIX_FAMILY, beds: 0, births: 1, pw: PW_FAMILY },
  merchants:     { city: 1, m: 0.25, mix: MIX_FAMILY, beds: 0.04, births: 1, pw: PW_FAMILY },
  professionals: { city: 1, m: 0.25, mix: MIX_FAMILY, beds: 0.04, births: 1, pw: PW_FAMILY },
  proprietors:   { city: 1, m: 0.05, mix: MIX_FAMILY, beds: 1 / 6, births: 1, pw: PW_FAMILY },
  gentry:        { city: 0, m: 0.05, mix: MIX_FAMILY, beds: 1 / 4, births: 1, pw: PW_FAMILY, ownHouse: true },
});
/** Unknown profession ids (other tables): a country family with mobility 1. */
export const PROF_DEFAULT = Object.freeze({ city: 0, m: 1.0, mix: MIX_FAMILY, beds: 0, births: 1, pw: PW_FAMILY });

/** Slum fill order, bottom-up by wage multiplier (s.6.2). */
export const SLUM_ORDER = Object.freeze(['hands', 'operatives', 'bookkeepers', 'bureaucrats', 'clergymen', 'merchants', 'mechanics', 'officers', 'professionals', 'proprietors']);
/** Rent-paying city professions (s.6.1: city professions except live-in servants; gentry own their houses). */
export const RENT_PAYERS = Object.freeze(['hands', 'operatives', 'mechanics', 'bookkeepers', 'bureaucrats', 'clergymen', 'officers', 'merchants', 'professionals', 'proprietors']);
/** Professions whose whole group may also go to hands, servants or the land path when migrating (s.8.1). */
export const LOW_PROFS = Object.freeze(['cottagers', 'farmers', 'servants', 'hands', 'operatives']);
/** Wage professions (D1: jobless of any wage profession -> cottagers). */
export const NON_WAGE = Object.freeze(['cottagers', 'proprietors', 'gentry']);

/**
 * Overseas people profiles (s.8.1), keyed by region id. wRef 1836 -> 1900 linear; land bonus (x handWage) to
 * landTo, linear to 0 by landZero; kIn immigrants a year per unit net gap x nation people; push rules; sends
 * (profession shares of immigrants); lit literacy of immigrants.
 */
export const REGION = Object.freeze({
  old_realms: { wRef: [1.15, 1.70], land: 0, kIn: 0.010, push: { kind: 'hungry', mult: 3, from: [1845, 1848], len: [2, 4] },
    sends: { mechanics: 0.40, merchants: 0.15, hands: 0.30, professionals: 0.15 }, lit: 0.7, chol: 0.2 },
  far_prairies: { wRef: [1.40, 1.90], land: 0.5, landTo: 1890, landZero: 1900, kIn: 0, push: null, sends: {}, lit: 0, chol: 0.1 },
  southern_isles: { wRef: [0.70, 0.95], land: 0, kIn: 0.003, push: null, sends: { hands: 1.0 }, lit: 0.1, chol: 0.3 },
  jade_coast: { wRef: [0.45, 0.60], land: 0, kIn: 0.004, kInFrom: 1850, push: { kind: 'years', mult: 3, from: 1850, to: 1864 },
    sends: { hands: 0.90, merchants: 0.10 }, lit: 0.1, chol: 0.4 },
});
/** Test-map regions use these profiles (s.8.1). */
export const REGION_ALIAS = Object.freeze({ test_west: 'old_realms', test_east: 'far_prairies' });
export const profileOf = (id) => REGION[id] ?? REGION[REGION_ALIAS[id]] ?? null;

/** Year range of the wRef timeline. */
export const YEAR0 = 1836, YEAR1 = 1900;

/** pop.month / flows.pop columns. */
export const COL = Object.freeze({ BORN: 0, DIED: 1, EPI: 2, IN: 3, OUT: 4, EMIG: 5, IMMIG: 6, RET: 7, SLUM: 8 });
export const NCOL_FLOW = 8, NCOL_MONTH = 9;
