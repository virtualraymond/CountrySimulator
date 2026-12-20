// The Workplace Safety institution (Victoria 3 institution_workplace_safety; design/laws-interest-groups.md Labor Rights, Wage floor):
// a nation under Regulatory Bodies or Workers' Protections invests a level 1..5 in it (none under No Workers' Rights), its size moves
// toward that level, and each level costs Bureaucracy (core/politics/bureaucracy.js levelCost), as the Schools institution does.
//
// Victoria 3 files this follows:
//   common/laws/02_labor_rights.txt: law_regulatory_bodies `institution = institution_workplace_safety` (no institution_modifier);
//     law_worker_protections `institution = institution_workplace_safety`, `institution_modifier = { building_minimum_wage_mult = 0.1 }`;
//     law_no_workers_rights has no institution.
//   common/institutions/00_institutions.txt: institution_workplace_safety `modifier = { building_working_conditions_mult = -0.2 }`
//     (a level: institution modifiers scale with the institution's size).
//   common/static_modifiers/00_code_static_modifiers.txt `working_conditions` ("Dangerous Working Conditions", the same name as
//     building_working_conditions_mult in localization/english/modifiers_l_english.yml): building_group_<bg>_<pop>_mortality_mult per
//     building group and pop type (WORKING_CONDITIONS below). A method step's own mortality (Worker exploitation) is a separate
//     modifier and is not scaled.
//   common/defines/00_defines.txt:295-297: MIN_INSTITUTION_INVESTMENT 1 ("modifier is clamped to this"), MAX 5,
//     DAILY_INSTITUTION_SIZE_CHANGE 0.0028.
//   common/ai_strategies/00_default_strategy.txt: institution_workplace_safety AI score 10 (as institution_schools).

import { NLG, L } from './consts.js';
import { fx as principleFx } from './principles.js';
import { levelCost, nationPeople } from './bureaucracy.js';

export const WORKPLACE = Object.freeze({
  MIN: 1, MAX: 5,                    // MIN / MAX_INSTITUTION_INVESTMENT
  SIZE_WEEK: 0.0028 * 7,             // DAILY_INSTITUTION_SIZE_CHANGE x 7 days
  CONDITIONS: -0.2,                  // institution_workplace_safety building_working_conditions_mult, a level
  MIN_WAGE: Object.freeze([0, 0, 0.1]),   // building_minimum_wage_mult a level, by Labor Rights step (Workers' Protections 0.1)
});

// working_conditions by V3 building group (laborers / machinists / engineers = our hands / operatives / mechanics, V3TYPE)
const BG = {
  mining: [0.1, 0.05, 0.02], plantations: [0.05, 0, 0], rubber: [0.05, 0, 0], logging: [0.1, 0.05, 0.02],
  oil_extraction: [0.1, 0.05, 0.02], light_industry: [0.05, 0.02, 0], heavy_industry: [0.1, 0.05, 0.02],
  infrastructure: [0.1, 0.05, 0.02], fishing: [0.05, 0.02, 0.02],
};
// our building -> its V3 building's group (common/buildings, building_groups parents; tools/methods-spec.js BUILDING_MAP). Ours that V3
// lacks take the group of their nearest V3 kin: silver mine mining, brewery and pottery light industry, wagon yard infrastructure.
// Shipyard: bg_ship_construction under bg_light_industry; railway, port: bg_private_infrastructure; construction: bg_construction,
// both under bg_infrastructure. Farms, ranches, vineyards (bg_agriculture), power, services and state buildings carry none.
const GROUP_OF = {
  coalmine: 'mining', ironmine: 'mining', goldmine: 'mining', sulfurpit: 'mining', coppermine: 'mining', silvermine: 'mining',
  opiump: 'plantations', orchard: 'plantations', cottonp: 'plantations', sugarp: 'plantations', tobaccop: 'plantations', teap: 'plantations', coffeep: 'plantations', silkp: 'plantations',
  rubberp: 'rubber', timbercamp: 'logging', derrick: 'oil_extraction', fishery: 'fishing',
  garment: 'light_industry', furniture: 'light_industry', glasshouse: 'light_industry', cannery: 'light_industry', toolworks: 'light_industry',
  papermill: 'light_industry', shipyard: 'light_industry', brewery: 'light_industry', pottery: 'light_industry',
  steelworks: 'heavy_industry', machineworks: 'heavy_industry', chemworks: 'heavy_industry', explosives: 'heavy_industry',
  electrical: 'heavy_industry', motorworks: 'heavy_industry',
  railway: 'infrastructure', port: 'infrastructure', construction: 'infrastructure', wagonyard: 'infrastructure',
};
const PROF_COL = { hands: 0, operatives: 1, mechanics: 2 };

/** conditionsOf(type, prof) -> V3's Dangerous Working Conditions mortality for profession id `prof` in building type id `type` (0 when none). */
export function conditionsOf(type, prof) {
  const row = BG[GROUP_OF[type]], c = PROF_COL[prof];
  return row && c !== undefined ? row[c] : 0;
}

/** lawStep(world, n) -> the nation's Labor Rights step: 0 No Workers' Rights, 1 Regulatory Bodies, 2 Workers' Protections. */
export const lawStep = (world, n) => (n >= 0 ? Math.max(0, Math.min(2, world.politics?.law?.[n * NLG + L.WORKING_HOURS] | 0)) : 0);

/** levelRange(step) -> [min, max] investment level: [0, 0] under No Workers' Rights (no institution), else [1, 5]. */
export const levelRange = (step) => (step > 0 ? [WORKPLACE.MIN, WORKPLACE.MAX] : [0, 0]);

/**
 * workplaceState(world, tables) -> { level[], size[] } per nation (saved with the world). Created when missing (new game, old save):
 * the start row's `workplace` when given, else the law's minimum; size = level. Kept in line with the law every call: No Workers'
 * Rights sets both to 0 at once (V3 removes the institution); a law that grants it lifts level 0 to 1 and size grows from 0.
 */
export function workplaceState(world, tables) {
  const nN = world.dims.nNations;
  let S = world.workplace;
  if (!S || S.level?.length !== nN || S.size?.length !== nN) {
    S = world.workplace = { level: new Array(nN).fill(0), size: new Array(nN).fill(0) };
    const given = new Map();
    for (const r of tables?.startNations?.rows ?? []) if (typeof r.workplace === 'number') given.set(tables.nations.index.get(r.id), r.workplace);
    for (let n = 0; n < nN; n++) {
      const [lo, hi] = levelRange(lawStep(world, n));
      const lv = Math.max(lo, Math.min(hi, given.get(n) ?? lo));
      S.level[n] = lv; S.size[n] = lv;
    }
  }
  for (let n = 0; n < nN; n++) {
    const [lo, hi] = levelRange(lawStep(world, n));
    if (hi === 0) { S.level[n] = 0; S.size[n] = 0; } else S.level[n] = Math.max(lo, Math.min(hi, S.level[n]));
  }
  return S;
}

/** stepSize(world, tables, days): daily, or seven days for a standalone weekly call, size moves toward level by SIZE_WEEK x (1 + instSpeed principle), up or down. */
export function stepSize(world, tables, days = 7) {
  const S = workplaceState(world, tables);
  for (let n = 0; n < S.level.length; n++) {
    const d = S.level[n] - S.size[n], step = WORKPLACE.SIZE_WEEK * (days / 7) * (1 + principleFx(world, n, 'instSpeed'));
    S.size[n] += Math.abs(d) <= step ? d : Math.sign(d) * step;
  }
}

/** workplaceLevel(world, n) -> the level institution modifiers scale by: 0 with no institution, else size clamped 1..5 (MIN_INSTITUTION_INVESTMENT). */
export function workplaceLevel(world, n) {
  if (lawStep(world, n) === 0) return 0;
  if (!world.workplace) return WORKPLACE.MIN;        // before the state is first made: a new institution, level 1
  return Math.max(WORKPLACE.MIN, Math.min(WORKPLACE.MAX, world.workplace.size?.[n] ?? 0));
}

/** conditionsMult(world, n) -> 1 + building_working_conditions_mult: the share of Dangerous Working Conditions left (1 none, 0 at level 5). */
export const conditionsMult = (world, n) => Math.max(0, 1 + WORKPLACE.CONDITIONS * workplaceLevel(world, n));

/** minWageMult(world, n) -> building_minimum_wage_mult from Labor Rights: the law's rate x the institution's level. */
export const minWageMult = (world, n) => (WORKPLACE.MIN_WAGE[lawStep(world, n)] ?? 0) * workplaceLevel(world, n);

/** costPerLevel(world, tables, n) -> Bureaucracy one investment level costs (no V3 cost modifier names this institution). */
export const costPerLevel = (world, tables, n) => levelCost(world, tables, n, 'workplace');

/**
 * workplaceView(world, tables, n) -> the budget screen's card: { step, level, size, effLevel, min, max, conditions (share of dangerous
 * working conditions left), conditionsCut (per level), minWage (building_minimum_wage_mult now), minWageRate (a level, this law),
 * costLevel, costNow (level x costLevel: V3 charges the investment level), costNext (one more; null at the top), people, speed }.
 */
export function workplaceView(world, tables, n) {
  const S = workplaceState(world, tables), step = lawStep(world, n), [lo, hi] = levelRange(step);
  const costLevel = costPerLevel(world, tables, n), boost = principleFx(world, n, 'instSpeed');
  return { step, level: S.level[n], size: S.size[n], effLevel: workplaceLevel(world, n), min: lo, max: hi,
    conditions: conditionsMult(world, n), conditionsCut: WORKPLACE.CONDITIONS, minWage: minWageMult(world, n), minWageRate: WORKPLACE.MIN_WAGE[step] ?? 0,
    costLevel, costNow: costLevel * S.level[n], costNext: S.level[n] < hi ? costLevel * (S.level[n] + 1) : null,
    people: nationPeople(world, tables, n), speed: WORKPLACE.SIZE_WEEK * (1 + boost), speedBase: WORKPLACE.SIZE_WEEK, speedBoost: boost };
}

/** setWorkplace(ctx, n, level) -> reason code or null: 0 under No Workers' Rights, else whole numbers 1..5. */
export function setWorkplace(ctx, n, level) {
  const { world, tables } = ctx, S = workplaceState(world, tables), [lo, hi] = levelRange(lawStep(world, n));
  if (!Number.isInteger(level) || level < lo || level > hi) return 'range';
  S.level[n] = level;
  return null;
}
