// Politics constants and small shared helpers (specs/P5-politics.md; every number of the spec as a named constant).
// P = provisional (tune in build), N = new in the spec. Internal names keep clout / approval (UI: Voice / Mood).

/** Interest groups in interest_groups row order (= dense index g). Victoria 3's eight plus The Exchange; the first six keep
 *  their old ids. Saves from before the three V3 groups are restrided by saves/migrations.js remapGroups19Dec (igLayout). */
export const G = Object.freeze(['millmasters', 'squires', 'exchange', 'leagues', 'grange', 'reform_clubs', 'petty_bourgeoisie',
  'armed_forces', 'devout']);
export const MILL = 0, SQ = 1, EX = 2, LG = 3, GR = 4, REF = 5, PB = 6, AF = 7, DV = 8;
export const NG = 9;
/** The interest groups whose leanings are Victoria 3's pop weights (groups.js v3Weight), not the table's. */
export const V3_LEAN = Object.freeze([PB, AF, DV]);
/** Our profession -> the Victoria 3 pop type whose weights it takes (servants have no V3 type: laborers', Raymond 19 Dec 2026),
 *  and that type's typical strata (common/pop_types start_quality_of_life 5-7 lower, 10 middle, 20 upper). */
export const V3TYPE = Object.freeze({ cottagers: 'peasants', servants: 'laborers', hands: 'laborers', farmers: 'farmers',
  operatives: 'machinists', mechanics: 'engineers', bookkeepers: 'clerks', bureaucrats: 'bureaucrats', merchants: 'shopkeepers',
  professionals: 'academics', proprietors: 'capitalists', gentry: 'aristocrats' });
export const V3STRATA = Object.freeze({ capitalists: 'upper', aristocrats: 'upper', academics: 'middle', engineers: 'middle',
  bureaucrats: 'middle', shopkeepers: 'middle', farmers: 'middle', clergymen: 'middle', officers: 'middle', laborers: 'lower',
  machinists: 'lower', clerks: 'lower', peasants: 'lower', soldiers: 'lower' });
/** Professions employed on the land (V3 bg_agriculture); laborers and servants work there in the share not in cities. */
export const V3_FARM = Object.freeze({ cottagers: 1, farmers: 1, hands: -1, servants: -1 });

/** Law groups in laws groupOrder (= dense index lg). */
export const LG_IDS = Object.freeze(['economic_system', 'tariff', 'monetary_standard', 'banking', 'working_hours',
  'combination', 'poor_relief', 'land_reform', 'immigration', 'education', 'press', 'public_spending', 'factory_smoke',
  'franchise', 'patents', 'housing']);
export const NLG = 16;
export const L = Object.freeze(Object.fromEntries(LG_IDS.map((id, i) => [id.toUpperCase(), i])));

/** Victoria 3 country_leverage_resistance_mult by law step (laws/01_economic_system, 01_trade_policy, 02_migration, 02_free_speech). */
export const LEVERAGE_LAW = Object.freeze({ economic_system: [0.25, 0, 0, 0.25], tariff: [-0.25, 0, 0.25], immigration: [0.25, 0, -0.25], press: [0.5, 0.25, 0, -0.25] });

/** Mirrors (R8): nations.<field> = step index, in law-group order. lg 0-3 are the P1-P3 fields. */
export const MIRROR = Object.freeze(['econ', 'tariffLevel', 'standard', 'banking', 'hours', 'combination', 'poorRelief',
  'landReform', 'immigration', 'education', 'press', 'publicSpending', 'smoke', 'franchise', 'patents', 'housing']);

/** Land Reform step -> the movement step the migration out-limit reads (nations.movement is derived from it, V3WAY s.2):
 * Serfdom 0 (tied to the land), Tenant Farmers 1 (internal passports), Commercialized Agriculture and Homesteading 2 (free movement). */
export const MOVEMENT_OF = Object.freeze([0, 1, 2, 2]);

/** Test-map default step per law group (s.4.1; lg 0-3 come from the P1-P3 fields). */
export const DEFAULT_STEP = Object.freeze([1, 0, 2, 2, 0, 0, 1, 3, 1, 1, 2, 0, 1, 1, 1, 0]);

/** Building classes (s.2 outMult): farm 0, mine 1, works 2, other 3. */
export const CLS = Object.freeze({ FARM: 0, MINE: 1, WORKS: 2, OTHER: 3 });
export const NCLS = 4;

/** Approval parts (s.2 politics.parts) in order. */
export const PARTS = Object.freeze(['law', 'custom', 'tax', 'budget', 'works', 'cond', 'phase', 'memory', 'orbit', 'turmoil']);

/** Profession ids used by name (professions table rows). */
export const PROF = Object.freeze({ cottagers: 'cottagers', servants: 'servants', hands: 'hands', farmers: 'farmers',
  operatives: 'operatives', mechanics: 'mechanics', bookkeepers: 'bookkeepers', bureaucrats: 'bureaucrats', merchants: 'merchants',
  professionals: 'professionals', proprietors: 'proprietors', gentry: 'gentry' });
export const TOWN_PROFS = Object.freeze(['servants', 'hands', 'operatives', 'mechanics', 'bookkeepers', 'bureaucrats', 'merchants', 'professionals']);
export const RURAL_PROFS = Object.freeze(['cottagers', 'farmers']);

/** Franchise weight F_p by Franchise step (Crown / Property / Broad), professions.md s.6 (s.5.2). */
export const FRANCHISE = Object.freeze({
  cottagers: [0.1, 0.5, 1.0], servants: [0, 0, 0.7], hands: [0.05, 0.2, 1.0], farmers: [0.1, 0.5, 1.0],
  operatives: [0.05, 0.3, 1.0], mechanics: [0.1, 0.7, 1.0], bookkeepers: [0.2, 0.9, 1.0], bureaucrats: [0.2, 0.9, 1.0], merchants: [0.4, 1.0, 1.0],
  professionals: [0.5, 1.0, 1.0], proprietors: [0.8, 1.0, 1.0], gentry: [1.0, 1.0, 1.0],
});
/** Organisation base (professions.md s.6, 1836 column), by profession id. */
export const ORG_BASE = Object.freeze({ cottagers: 0.6, servants: 0.5, hands: 0.6, farmers: 0.6, operatives: 0.8,
  mechanics: 1.0, bookkeepers: 0.9, bureaucrats: 1.0, merchants: 1.0, professionals: 1.1, proprietors: 1.2, gentry: 1.3 });

export const CLOUT = Object.freeze({
  SPARE_FLOOR: 0.6,      // spare income above 0.6 x Laborer wage
  SPARE_WEIGHT: 2.0,     // weight = (heads x F + 2 x spare) x org
  ORG_MIN: 0.25, ORG_MAX: 1.5,
  LIT_ORG: 0.4, CITY_ORG: 0.2,
  HANDS_PORT_ORG: 0.1,   // Hands in states with a mine or port building
  SLUMP_ORG: 0.05,       // per 5 points of national jobless above 10% (Hands, Operatives, Mechanics)
  SLUMP_FROM: 0.10, SLUMP_STEP: 0.05,
  MARGINAL: 0.05,
  ORG_DECAY: 0.9,        // decaying orgMods x 0.9^(years since)
  CROWN_COTTAGER: 0.1, CROWN_YEOMAN: 0.4,
});

/** Organisation law mods (s.4.3). */
export const ORG_LAW = Object.freeze({
  COMBINATION: [-0.2, 0.15, 0.3],          // Hands / Operatives / Mechanics, by Combination step
  PRESS: [-0.3, -0.25, 0, 0.15],           // all professions, by Free Speech step (Outlawed Dissent, Censorship, Right of Assembly, Protected Speech)
  LEAGUES_HOURS: 0.1,                      // Leagues professions at Factory acts and Wage boards
});

export const APPROVAL = Object.freeze({
  MIN: -10, MAX: 10, LAW_CAP: 6, LAW_DIV: 6, CUSTOM_PER: 0.25, CUSTOM_CAP: 2, CUSTOM_WEEKS: 1040,
  // TAX_UNITS (17 Dec 2026): head tax in £ a head a year (£0.75 = one stance point), the other taxes as shares
  TAX_UNIT: 0.10, TAX_UNITS: Object.freeze([0.75, 0.10, 0.10, 0.10, 0.10]), TAX_CAP: 2, STAMP_UNIT: 0.05, BUDGET_UNIT: 0.25, BUDGET_CAP: 2,
  SLUMP_JOBLESS: 0.055, DEBT_FROM: 0.5, DEBT_STEP: 0.1, DEBT_CAP: 3,
  RW_MULT: 20, RW_MIN: -3, RW_MAX: 2, LG_JOBLESS_FROM: 0.06, LG_JOBLESS_MULT: 50, LG_JOBLESS_CAP: 3,
  PHASE_FADE: 26, ORBIT: -2,
  PLEASED: 4, ANGRY: -5, DEFIANT: -8, DEFIANT_CLOUT: 0.15, STR_CLOUT: 0.25,
});
/** Tax stances (s.5.4) per tax head, land, consumption (duty), profit, income; by group. */
export const TAX_STANCE = Object.freeze([
  [0, 1, 0, -1, -2, -1, 0, 0, 0],       // head (17 Dec 2026: a poll tax falls on the poor; Landowners prefer it to land tax)
  [1, -2, 0, 1, -1, 1, 0, 0, 0],        // land
  [0, 0, 0, -1, -1, 0, 0, 0, 0],        // consumption
  [-2, 0, -1, 1, 0, 1, 0, 0, 0],        // profit
  [-1, -1, -2, 2, 0, 1, 0, 0, 0],       // income
]);   // Petite Bourgeoisie, Armed Forces, Devout: 0 (Victoria 3 has stances on tax systems, not on tax heads)
export const BUDGET_STANCE = Object.freeze([0, -1, -1, 1, 0, 0.5, 0, 0, 0]);
/** IG s.5.2 credit-phase approval, by PHASE (RECOVERY, EXPANSION, OVERHEATING, PANIC, DEPRESSION) x group. */
export const PHASE_APPROVAL = Object.freeze([
  [1, 0, 1, 0, 0, 0, 0, 0, 0],
  [2, 0, 2, 1, 0, 0, 0, 0, 0],
  [1, -1, 2, 0, 0, 0, 0, 0, 0],        // Grange -1 only if farm debt high (absent: 0)
  [-2, -1, -3, -1, -1, -1, -1, -1, -1],   // Exchange -1 instead of -3 if central.lent > 0
  [-2, -1, -1, -3, -3, -1, -1, -1, -1],   // a panic and a depression anger nearly all (laws-interest-groups.md)
]);
export const PHASE = Object.freeze({ RECOVERY: 0, EXPANSION: 1, OVERHEATING: 2, PANIC: 3, DEPRESSION: 4 });

/** Mood outputs (s.5.5). */
export const MOOD = Object.freeze({
  MILL_PLEASED: 0.3, MILL_ANGRY: 0.5, SQ_PLEASED: 0.05, SQ_ANGRY_TAX: 0.15, EX_PLEASED: 5, EX_ANGRY: 10,
  EX_ANGRY_PREMIUM: 0.01, LG_PLEASED: 0.03, GR_PLEASED: 0.04, GR_ANGRY_OFFER: 0.10, REF_PLEASED: 0.08, REF_ANGRY_GAP: 0.2,
  UNREST_CONF_FROM: 20, UNREST_CONF_MULT: 0.1, UNREST_CONF_CAP: 8,
});
export const DEFIANT = Object.freeze({ COOL: 156, CAPITAL_STRIKE: 26, BOYCOTT_MULT: 1.5, RUN_WEEKS: 13, RUN_PREMIUM: 0.03,
  STRIKE_SHARE: 0.15, FARM_MARCH: 20, PETITION_UNREST: 10, CITY_SHARE: 0.3, PETITION_WINDOW: 52 });

export const LEADER = Object.freeze({ RETIRE_MIN: 15, RETIRE_SPAN: 11, FIT: 0.6, RULE_WEEKS: 104, UNSET: 255 });
/**
 * Leader stance shifts (IG s.6, rows in order: type 0, type 1 per group): [lawGroup, step] pairs, +1 each.
 * Millmasters Ironmaster / Cotton Liberal; Squires Old Squire / Improving Landlord; Exchange Sound-money Banker /
 * Company Promoter; Leagues Union Secretary / Firebrand; Grange Prairie Tribune / Thrift Farmer; Reform Schoolman / Pamphleteer;
 * Petite Bourgeoisie Guild Master (Protectionism, Unions banned) / Radical Shopkeeper (Universal Suffrage, Protected Speech);
 * Armed Forces Old General (Autocracy, Censorship) / Reforming Officer (Public Schools, Interventionism); Devout Bishop
 * (Religious Schools, Censorship) / Social Cleric (Wage Subsidies, Regulatory Bodies). Provisional (laws-interest-groups.md).
 */
export const LEADER_SHIFT = Object.freeze([
  [[[1, 2], [11, 1]], [[1, 0], [5, 0]]],
  [[[10, 1], [6, 1]], [[7, 1], [9, 2]]],
  [[[2, 2], [3, 3]], [[3, 1], [11, 2]]],
  [[[5, 2], [4, 3]], [[0, 3], [13, 2]]],
  [[[2, 1], [11, 1]], [[0, 2], [11, 0]]],
  [[[9, 3], [14, 1]], [[10, 3], [13, 2]]],
  [[[1, 2], [5, 0]], [[13, 2], [10, 3]]],
  [[[13, 0], [10, 1]], [[9, 2], [0, 2]]],
  [[[9, 1], [10, 1]], [[6, 2], [4, 1]]],
]);
export const LEADER_NAMES = Object.freeze([['ironmaster', 'cotton_liberal'], ['old_squire', 'improving_landlord'],
  ['banker', 'company_promoter'], ['union_secretary', 'firebrand'], ['prairie_tribune', 'thrift_farmer'],
  ['schoolman', 'pamphleteer'], ['guild_master', 'radical_shopkeeper'], ['old_general', 'reforming_officer'],
  ['bishop', 'social_cleric']]);

export const LAW = Object.freeze({ WINDOW_WEEKS: 52, BUYOUT_WEEKS: 520, RESERVE_RATIO: 1 / 3, PRESS_UPKEEP: 0.0002, LAND_COMP_YEARS: 5 });

/** Law effects this spec consumes (s.4.3), by step. Free Speech: Outlawed Dissent, Censorship, Right of Assembly, Protected
 *  Speech (its tech spread is research.js PRESS_SPREAD). Welfare: No Social Security, Poor Laws, Wage Subsidies, Old Age Pension;
 *  reliefJobless = 1 - relief share / 2 (fiscal RELIEF_K). */
export const FX = Object.freeze({
  loanRate: [1, 0.75, 1, 1],   // V3 01_economic_system.txt law_laissez_faire country_loan_interest_rate_mult = -0.25
  hurdleAdd: [0.02, 0, 0, 0], privateInvest: [1, 1, 1, 0], stateBuild: [0.75, 0.25, 0.5, 0.9], privatize: [0, 1, 0, 0],
  hoursUnrest: [1, 1, 0.9], combUnrest: [1, 1, 0.7], reliefJobless: [1, 0.8, 0.8, 0.75],
  pressUnrest: [0.5, 0.6, 1, 1.2], confSpeed: [0.75, 0.75, 1, 1.25],
  smokeWorks: [1.03, 1, 0.96],
});
/** Wage floor (Victoria 3 building_minimum_wage_mult, "Building Wage Target"): laws/02_labor_rights.txt law_worker_protections
 *  0.1; laws/02_welfare.txt law_wage_subsidies 0.1, law_old_age_pension 0.15. Both are institution modifiers, so they count
 *  at INSTITUTION_LEVELS, the level our laws stand for (fiscal RELIEF_K: Poor Laws 0.4 = 2 x institution_social_security's
 *  state_welfare_payments_add 0.2). Floor = Basic basket x (1 + levels x the sum), 0 when the sum is 0: Workers' Protections
 *  alone 1.2x the basket. */
export const WAGE_TARGET = Object.freeze({ HOURS: [0, 0, 0.1], RELIEF: [0, 0, 0.1, 0.15], INSTITUTION_LEVELS: 2 });

/** Enactment (V3 00_defines.txt NPolitics): a checkpoint every CHECK_WEEKS (LAW_ENACTMENT_DEFAULT_BASE_DAYS 100) draws
    pass / advance (ADVANCE x pass, LAW_ENACTMENT_ADVANCE_FACTOR) / stall / debate; PHASES advances pass (LAW_ENACTMENT_MAX_PHASES),
    SETBACKS stalls fail (static modifier max setbacks 3); a failure, or a stop after a checkpoint, locks the group COOLDOWN
    weeks (LAW_ENACTMENT_COOLDOWN_DAYS 730). Stall = opposing clout x mood mult (IG_NEUTRAL_MULT 0.5, UNHAPPY 1, ANGRY 1.5:
    our Pleased and neutral 0.5, Angry 1, Defiant 1.5). Pass = PASS0 + PASS_S x supporting clout (ours: V3's is in code). */
export const CAMPAIGN = Object.freeze({ COST: 0.006,   // COST halved 17 Dec 2026 (was 0.012: one campaign cost more than a start nation's whole revenue)
  CHECK_WEEKS: 14, PHASES: 3, SETBACKS: 3, ADVANCE: 2, COOLDOWN: 104, PASS0: 0.05, PASS_S: 0.25, STALL_MAX: 0.75,
  STALL_MOOD: Object.freeze({ 1: 0.5, 0: 0.5, '-1': 1, '-2': 1.5 }), HALF: 0.5, LEAD_PLEASED_W: 0.8, PLEASED_M: 1.25, CONCEDE: 0.5, PROMISE_WEEKS: 520,
  BROKEN: -4, BROKEN_WEEKS: 260, PATRON_MULT: 10, PATRON_REF: -2, PATRON_WEEKS: 104, PATRON_UNREST: 2,
  PATRON_UNREST_WEEKS: 26, BUDGET_OPP: 0.5 });

/** Radicals and loyalists (V3 pops; header of unrest.js). SCALE 1: standard of living is in V3 points (19 Dec 2026).
    TURMOIL levels 25 / 50 / 75 (V3 state_turmoil / _high / _extreme): tax take, construction speed, migration pull. */
export const UNREST = Object.freeze({ GRAIN_RING: 60, BREAD_RATIO: 1.4, SCALE: 1, IMPACT: 0.03, IMPACT_PEASANT: 0.01,
  DAMP_FROM: 15, DAMP_TO: 30, DAMP_MAX: 9, BELOW_RATE: 0.003, BELOW_CAP: 0.075, FIRED: 0.1,
  HUNGER: [[0, 0.02, 0.75], [0.2, 0.008, 0.5], [0.4, 0.002, 0.15]],    // fed share: [from, rate, cap]; linear between rows, none from 0.4
  CROSS: [25, 50, 75], TAX: [0.75, 0.5, 0.25], BUILD: [0.67, 0.5, 0.25], PULL: [0.85, 0.75, 0.5], APPROVAL: 7.5 });

export const EVENTS = Object.freeze({ COOL_STATE: 104, COOL_NATION: 156, STRIKE_U: 25, STRIKE_U_ANGRY: 15,
  STRIKE_RIOT: 10, STRIKE_WEEKS: 4, STRIKE_SPAN: 9, RECOGNISED_P: 0.5, WAGE_SETTLE: 1.05, WAGE_CONCEDE: 1.10,
  WAGE_LOCKOUT: 0.95, MEM_WEEKS: 104, BREAD_U: 25, CAP_WEEKS: 26, CAP: 1.25, GUARANTEE_WEEKS: 13, GEN_STRIKE_STATES: 3,
  GEN_STRIKE_CLOUT: 0.25, GEN_HOLD: 0.9, PETITION_WEEKS: 104, PETITION_CLOUT: 0.15, PETITION_U: 25, BREAK_U: 75,
  GARRISON_WEEKS: 13, STATE_TAX: 0.5, STATE_TAX_WEEKS: 260, MEDIATE: 0.025, MEDIATE_WEEKS: 13, SEED_WEEKS: 2,
  SEED_REPAY: 156, SEED_OUT: 1.05, SEED_OUT_WEEKS: 52, MORATORIUM: 104 });

export const REV = Object.freeze({ ANGRY: 0.5, UNREST: 50, BREW: 3, FIRE: 6, COOL: 156, CONF: 25, CONF_FLOOR: 20,
  PRESTIGE: -20, EMIG: 2, EMIG_WEEKS: 104, MEMORY: -6, MEMORY_WEEKS: 520, UNREST_DROP: 20, CHARTER_STEPS: 3 });
/** Revolution charters (IG s.7): per group, [lawGroup, direction] in order (the last three groups' are ours, provisional). */
export const CHARTER = Object.freeze([
  [[1, +1], [5, -1], [4, -1]],
  [[7, 'estates'], [10, -1], [13, -1]],
  [[2, 'gold'], [3, +1], [11, -1]],
  [[5, +1], [4, +1], [6, +1]],
  [[2, 'bimetallic'], [7, +1], [13, +1]],
  [[10, +1], [13, +1], [9, +1]],
  [[1, +1], [13, +1], [5, -1]],
  [[13, -1], [10, -1], [11, +1]],
  [[10, -1], [6, +1], [13, -1]],
]);

export const DIPLO = Object.freeze({ STEP: 0.99, TRADE_MULT: 50, TRADE_CAP: 20, AGREE: [0, 10, 15, 25], GUARANTEE: 25,
  ALLIANCE: 30, BORDER: -10, WAR: -20, EMBARGO: -35, HEGEMON: 10, HEGEMON_NEXT: 1.5, HEGEMON_SHARE: 0.20, CONTROLS: -10,
  COMMISSION: -20, THRESH: { treaty: 20, pact: 40, guarantee: 40, alliance: 60 }, LAPSE: 15, LIMIT: 3,
  LEND_REL: -25, FACTOR: [1, 0.7, 0.4, 0], PROTECT_POINTS: 0.25, WAR_SHARE: 0.10, WAR_ROUND_WEEKS: 13, TRUCE_REL: -40,
  EMBARGO_REL: -40, DEFAULT: [-30, 520], FORGIVE: [20, 260], ROUND: [-10, 104], CANCEL: [-10, 104],
  COMMISSION_WEEKS: 520,
  // Improve relations (V3 increase_relations: relations_progress_per_day 3 = +0.21 a week, relations_improvement_max 50, ends at amicable 50)
  EMBASSY_COST: 0.0015, EMBASSY_GAIN: 0.21, EMBASSY_MAX: 50, EMBASSY_END_REL: 50, EMBASSY_RESERVE_WEEKS: 26 });
export const AGREE_KIND = Object.freeze({ treaty: 1, pact: 2, guarantee: 'g', alliance: 'a' });

/**
 * A nation's answer to a trade agreement (V3 common/treaty_articles/25_trade_privilege.txt ai_accept scores, counted as the
 * privilege both ways since ours cut tariffs both ways; gdp = world.nations.outputYear, trade = the 12-month book both ways).
 * give: -25, +-10 by relative GDP (x2), +1..10 by 50,000 x weekly trade / the smaller GDP. receive: -5, +-10 (x4), +1..25 by
 * 100,000 x weekly trade / the smaller GDP. GDP_FLOOR is V3's 1,000,000 in our money. ECON: -50 when exactly one side has
 * the Planned economy law. GROUPS: the groups' clout x stance on free trade x 12.5 (design/unrest-diplomacy.md).
 */
export const ANSWER = Object.freeze({
  GDP_FLOOR: 30000, REL_GDP: 5,
  GIVE: Object.freeze({ BASE: -25, CMP: 2, CMP_MAX: 10, TRADE: 50000, TRADE_MIN: 1, TRADE_MAX: 10 }),
  RECEIVE: Object.freeze({ BASE: -5, CMP: 4, CMP_MAX: 10, TRADE: 100000, TRADE_MIN: 1, TRADE_MAX: 25 }),
  PLANNED: -50, GROUPS: 12.5 });

/**
 * Power Blocs = V3's Trade League (common/defines NPowerBlocs, script_values/01_power_bloc_values.txt,
 * power_bloc_identities identity_trade_league, cohesion_levels, diplomatic_actions 26 / 28; design/unrest-diplomacy.md).
 * Leverage is on V3's 0-1,000 scale. Cohesion levels: [threshold, leverage generation mult, mandate progress mult].
 */
export const BLOC = Object.freeze({
  FORMATION_WEEKS: 104, LEAVE_WEEKS: 26, MIN_MEMBERS: 2, DECLINE_WEEKS: 104,              // FORMATION_COOLDOWN_MONTHS 24, LEAVE_COOLDOWN_MONTHS 6, MIN_MEMBERS 2, catalyst_declined_bloc_invite 2 years
  MAX_LEVERAGE: 1000, DRIFT: 0.02, DRIFT_MIN: 1,                                          // MAX_LEVERAGE, LEVERAGE_WEEKLY_DRIFT_FACTOR / _MIN
  RES_BASE: 25, RES_PER_MILLION: 25, RES_MAX_MILLIONS: 100,                               // country leverage resistance: 25 + 25 a million people, population capped at 100 million
  GEN: { BASE: 100, MEMBER: 300, DEP: 200, DEP_MAX: 5, BORDER: 150, AGREEMENT: 300 },     // power_bloc_leverage_gain
  INVITE_ADVANTAGE: 200, LEAVE_ADVANTAGE: 30,                                             // leverage_threshold_to_invite, identity can_leave
  INVITE_BASE: -100, ACCEPT: 10,                                                          // DIPLOMATIC_ACCEPTANCE_BASE, DIPLO_PROPOSAL_HALFWAY_RANDOM_ACCEPTANCE_THRESHOLD
  DECLINE_INVITE_REL: -50, DECLINE_JOIN_REL: -20, REL_AMICABLE: 50, REL_FRIENDLY: 80,     // decline_effect change_relations; RELATIONS_THRESHOLD_*
  COHESION_LEVELS: Object.freeze([[0, -0.5, -0.6], [20, -0.2, -0.3], [40, 0, -0.1], [60, 0.1, 0.1], [80, 0.2, 0.25]]),
  COH: { BASE: 15, SHORT: -5, TOP_GOOD: 3, GDP_SHARE: 50, DEP_MIN: 3.5, DEP_SCALE: 50, DEP_DIV: 5, MEMBER: -1 },   // identity_trade_league cohesion
  MANDATE: { RANK_BASE: 6, GREAT: 10, MAJOR: 5, MINOR: 2, NEED: 2000, MAX: 3 },           // power_bloc_mandate_progress_by_rank, identity_trade_league per great / major / minor member; mandate progress per mandate and the cap
  TRADE_CAPACITY: 0.25,                                                                   // identity_trade_league state_trade_capacity_mult
});

/**
 * Law imposition in a Power Bloc (V3 laws/01_education_system can_impose with leader_modifier country_can_impose_same_lawgroup_education_system_in_power_bloc_bool;
 * on_actions on_impose_law; events/law_imposition_events.1; journal_entries/00_impose_law je_law_imposition; scripted_buttons/04_law_imposition_buttons;
 * static_modifiers impose_law_cooldown / foreign_legislative_interference(_enactment) / agreeable_to_imposition; defines NAI IMPOSE_LAW_MIN_ENACTMENT_CHANCE).
 */
export const IMPOSE = Object.freeze({
  COOLDOWN: 52,                                     // impose_law_cooldown days = 365
  SUCCESS: 0.1,                                     // agreeable_to_imposition country_law_enactment_success_add
  REFUSE_REL: -30, REFUSE_COH: -5,                  // law_imposition_events.1.c: change_relations -30, add_cohesion_percent -0.05
  LATER_REL: -50, LATER_COH: -10,                   // button_refuse_law_imposition: change_relations -50, add_cohesion_percent -0.10
  DONE_REL: 20,                                     // je_law_imposition outcome: change_relations 20
  AI_MIN_CHANCE: 0.2,                               // IMPOSE_LAW_MIN_ENACTMENT_CHANCE
  STEPS: Object.freeze([0.10, 0.15, 0.20, 0.25, 0.30, 0.35, 0.40]),   // law_imposition_events.1 a.1 / a.2 ai_chance: +10 (or -10) above each
  BUTTON_STEPS: Object.freeze([0.1, 0.2, 0.3, 0.4, 0.5]),             // button_implement_law_imposition ai_chance: +10 / +20 / +30 / +40 / +50
  AGE_WEEKS: Object.freeze([71, 143, 214, 286]),                      // button_refuse_law_imposition: journal_entry_age > 500 / 1000 / 1500 / 2000 days, +10 each
  REL_NEUTRAL: 20, REL_POOR: -20, REL_COLD: -50,    // RELATIONS_THRESHOLD_CORDIAL (neutral is below it), _POOR, _COLD
});

/**
 * Power Bloc principles: the nine economic groups of V3 common/power_bloc_principles/00_power_bloc_principles.txt and
 * common/power_bloc_principle_groups (design/unrest-diplomacy.md "Power Blocs are V3's Trade League"). One table; every number names the V3 key it comes from.
 * V3: a mandate buys a group at level 1 or one more level (notification_power_bloc_principle_added / _upgraded: one mandate each), at most
 * MAX_PRINCIPLES (4) groups, INITIAL_PRINCIPLE_LEVELS (1) free at formation, a NEW group only PRINCIPLE_SELECTION_COOLDOWN_DAYS (90 days = 13 weeks)
 * after the last pick; an upgrade is not held back by it but restarts it. Each level's block in V3 lists the WHOLE set of its effects (a level
 * repeats the lower level's numbers, it does not add to them), so the highest held level's block is what applies (levels[i], i = level - 1).
 * Effects apply to every member (V3 member_modifier, the leader included); groups add up. LEVELS[g][i] = { effect key: value }.
 * Effects with no system here are listed per group in 'none' with the reason (the tooltip says so); none is invented.
 */
export const PRINCIPLES = Object.freeze({
  MAX: 4, INITIAL_LEVELS: 1, COOLDOWN_WEEKS: 13, COST: 1, TOP: 3,   // MAX_PRINCIPLES, INITIAL_PRINCIPLE_LEVELS, 90 days, mandates per level, 3 levels
  EFFECTS: Object.freeze({
    agri: { v3: 'building_group_bg_agriculture_throughput_add', label: 'Output of farms, plantations, timber camps and fisheries', fmt: 'pct' },
    mortality: { v3: 'state_mortality_mult', label: 'Deaths', fmt: 'pct' },
    port: { v3: 'building_port_throughput_add', label: 'Shipping made by ports (port throughput)', fmt: 'pct' },
    infra: { v3: 'state_infrastructure_mult / state_infrastructure_from_population_mult', label: 'Freight made by wagon yards and railways (infrastructure)', fmt: 'pct' },
    company: { v3: 'country_company_throughput_bonus_add', label: 'Output of privately owned works (company throughput)', fmt: 'pct' },
    portCost: { v3: 'country_port_connection_cost_mult', label: 'Cost of building ports (port connections)', fmt: 'pct' },
    tradeCap: { v3: 'state_trade_capacity_mult', label: 'Goods a trade centre level handles', fmt: 'pct' },
    tradeAdv: { v3: 'state_trade_advantage_mult', label: 'Freight cost of members\' traders (trade advantage: cost divided by 1 + this)', fmt: 'pct' },
    eosCap: { v3: 'building_economy_of_scale_level_cap_add', label: 'Economy of scale building level cap (core/scale.js)', fmt: 'add' },
    noEmbargo: { v3: 'power_bloc_disallow_embargo_bool', label: 'No embargo between members', fmt: 'flag' },
    depMult: { v3: 'country_higher_leverage_from_economic_dependence (script_values power_bloc_leverage_gain: multiply = 1.5)', label: 'Leverage from dependence', fmt: 'pct' },
    carrierCost: { v3: 'building_group_bg_construction_infrastructure_usage_mult -0.75', label: 'Cost of building wagon yards and railways (stand-in: -25%)', fmt: 'pct' },
    buildSpeed: { v3: 'state_construction_mult', label: 'Construction speed', fmt: 'pct' },
    uniCost: { v3: 'country_institution_cost_institution_schools_mult', label: 'Cost of building universities', fmt: 'pct' },
    noSchools: { v3: 'country_disallow_law_no_schools_bool', label: 'Members may not enact No Schools', fmt: 'flag' },
    imposeEdu: { v3: 'leader_modifier country_can_impose_same_lawgroup_education_system_in_power_bloc_bool', label: 'Leader may demand its Education System law of members (politics/imposition.js)', fmt: 'flag' },
    spread: { v3: 'institution_modifier country_tech_spread_mult', label: 'Technology spread', fmt: 'pct' },
    aheadPerSchool: { v3: 'institution_modifier country_ahead_of_time_research_penalty_mult', label: 'Ahead of Time Penalty per Schools level', fmt: 'pct' },
    innovCap: { v3: 'institution_modifier country_weekly_innovation_max_add', label: 'Innovation cap a week per Schools level', fmt: 'add' },
    quota: { v3: 'state_migration_quota_mult', label: 'People who may leave a state a month (migration quota)', fmt: 'pct' },
    attract: { v3: 'country_mass_migration_attraction_mult', label: 'Pull of members\' states: border-crossing time divided by 1 + this', fmt: 'pct' },
    wide: { v3: 'power_bloc_allow_wider_migration_area_bool', label: 'No border-crossing time between members', fmt: 'flag' },
    investLower: { v3: 'allows_foreign_investment_in_lower_rank', label: 'Members\' owners may build in fellow members of lower rank (politics/rank.js)', fmt: 'flag' },
  }),
  GROUPS: Object.freeze({
    food_standardization: { v3: 'principle_group_food_standardization', name: 'Food standardization', levels: [
      { agri: 0.1 }, { agri: 0.1, mortality: -0.1 }, { agri: 0.1, mortality: -0.1 }],
      none: [[3, 'state_standard_of_living_add +1', 'standard of living is computed from prices and wages here, not a modifier'], [3, 'a Food Industries method', 'no such method']] },
    internal_trade: { v3: 'principle_group_internal_trade', name: 'Internal trade', levels: [
      { port: 0.05, infra: 0.1 }, { port: 0.1, infra: 0.1, company: 0.05 }, { port: 0.1, infra: 0.1, company: 0.05, portCost: -0.25 }], none: [] },
    external_trade: { v3: 'principle_group_external_trade', name: 'External trade', levels: [
      { tradeCap: 0.25, tradeAdv: 0.25 }, { tradeCap: 0.25, tradeAdv: 0.25 }, { tradeCap: 0.25, tradeAdv: 0.25 }],
      none: [[2, 'a Trade Centre method that gives influence', 'no influence here'], [3, 'country_no_advantage_loss_from_lack_of_interest_bool', 'no interests here, so there is no penalty to lift']] },
    market_unification: { v3: 'principle_group_market_unification', name: 'Market unification', levels: [
      { infra: 0.1, noEmbargo: 1 }, { infra: 0.1, noEmbargo: 1 }, { infra: 0.1, noEmbargo: 1 }],
      none: [[1, 'power_bloc_trade_advantage_add 100', 'no per-good trade advantage here'], [2, 'power_bloc_customs_union_bool', 'a Power Bloc is always one customs union here (design/unrest-diplomacy.md)'],
        [3, 'country_ship_group_supply_ships_construction_efficiency_add', 'supply ships only supply fleets at sea and armies overseas (V3 concept_supply_ship): waits for war']] },
    foreign_investment: { v3: 'principle_group_foreign_investment', name: 'Foreign investment', levels: [
      { depMult: 0.5 }, { depMult: 0.5 }, { depMult: 0.5, investLower: 1 }],
      none: [[2, 'country_nationalization_cost_non_members_mult -0.5', 'no nationalisation action exists']] },
    transport: { v3: 'principle_group_transport', name: 'Transport', levels: [
      { infra: 0.1 }, { infra: 0.1, port: 0.2 }, { infra: 0.1, port: 0.2, eosCap: 10 }],
      none: [[3, 'a set of Railway methods', 'no such methods']] },
    construction: { v3: 'principle_group_construction', name: 'Construction', levels: [
      { carrierCost: -0.25 }, { carrierCost: -0.25, buildSpeed: 0.1 }, { carrierCost: -0.25, buildSpeed: 0.1 }],
      none: [[3, 'construction companies', 'no companies']] },
    advanced_research: { v3: 'principle_group_advanced_research', name: 'Advanced research', levels: [
      { uniCost: -0.1, noSchools: 1, imposeEdu: 1, spread: 0.05 }, { uniCost: -0.25, noSchools: 1, imposeEdu: 1, spread: 0.05, aheadPerSchool: -0.05 }, { uniCost: -0.5, noSchools: 1, imposeEdu: 1, spread: 0.05, aheadPerSchool: -0.05, innovCap: 5 }],
      none: [[1, 'country_institution_size_change_speed_institution_schools_mult +25% / +40% / +50%', 'no institutions that grow']] },
    freedom_of_movement: { v3: 'principle_group_freedom_of_movement', name: 'Freedom of movement', levels: [
      { quota: 0.25 }, { quota: 0.25, attract: 0.5 }, { quota: 0.25, attract: 0.5, wide: 1 }],
      none: [[3, 'a University / Art Academy method that raises migration attraction', 'no such method']] },
  }),
  // AI weight (V3 ai_weight in each principle block): base, plus add when a group in government (the ruling group; V3 ig -> ours: industrialists MILL,
  // landowners SQ, rural folk GR, trade unions LG, intelligentsia REF), and the law / sibling rules; V3 strategies (ai_strategy_*) have no counterpart. Upgrade weight 1000.
  AI: Object.freeze({
    UPGRADE: 1000,
    food_standardization: { base: 100, gov: [4, 3], govAdd: 100 },
    internal_trade: { base: 200, tariffStep: 2, planned: true, lawAdd: 100, halfWith: 'external_trade' },
    external_trade: { base: 100, tariffStep: 0, lawAdd: 100, halfWith: 'internal_trade' },
    market_unification: { base: 200 },
    foreign_investment: { base: 100, gov: [0, 1], govAdd: 100 },
    transport: { base: 100, gov: [0], govAdd: 100 },
    construction: { base: 100, gov: [0], govAdd: 100 },
    advanced_research: { base: 100, gov: [5], govAdd: 100 },
    freedom_of_movement: { base: 100, gov: [5], govAdd: 100, halfIfImmigrationStep: 1 },
  }),
});

/** clamp(x, lo, hi). */
export const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
