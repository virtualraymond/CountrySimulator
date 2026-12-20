// The Health System institution (Victoria 3 institution_health_system; design/laws-interest-groups.md Health System): under any
// Health System law but No Health System a nation invests a level in it, from 1 up to a cap its techs raise, and the institution's
// size moves toward that level. Its effects scale with the size (V3 institution_modifier: each modifier counts once per level).
// It replaces the hospitals and sanitation works (design/population-migration.md: none, as Victoria 3; core/progress/public.js
// retires any left by an old save).
//
// Victoria 3 files this follows (common/, read-only):
//   laws/01_health_system.txt
//     law_no_health_system: no institution.
//     law_charitable_health_system (unlocking_technologies medical_degrees): modifier country_institution_cost_institution_health_system_mult
//       -0.2; institution_modifier state_mortality_mult -0.03, interest_group_ig_devout_pol_str_mult 0.1,
//       state_pollution_reduction_health_mult -0.1, state_food_security_add 0.02.
//     law_private_health_insurance (pharmaceuticals): modifier country_institution_cost_institution_health_system_mult -0.4;
//       institution_modifier interest_group_ig_petty_bourgeoisie_pol_str_mult 0.1, state_mortality_wealth_mult -0.002,
//       state_pollution_reduction_health_mult -0.1, state_upper_strata_standard_of_living_add 0.5.
//     law_public_health_insurance (pharmaceuticals): institution_modifier state_mortality_mult -0.05,
//       state_pollution_reduction_health_mult -0.15, state_standard_of_living_add 0.5.
//   institutions/00_institutions.txt institution_health_system: no modifier of its own.
//   defines/00_defines.txt:295-297 MIN_INSTITUTION_INVESTMENT 1, MAX_INSTITUTION_INVESTMENT 5, DAILY_INSTITUTION_SIZE_CHANGE 0.0028.
//   technology/technologies/30_society.txt country_institution_health_system_max_investment_add +1 each: medical_degrees,
//     quinine, pharmaceuticals, malaria_prevention, antibiotics. Ours (closest by role and era): S-HE2 Teaching hospitals,
//     S-HE4 Public health boards, S-HE6 Trained nursing and antiseptics, S-HE8 Filtered water, S-HE9 Microbe science.
//   ai_strategies/00_default_strategy.txt institution_scores institution_health_system 10 (as schools; core/ai/treasury.js).
//   history/countries: most nations start with law_no_health_system (only four with Charitable): ours all start with none.
//
// Ours (Raymond, 19 Dec 2026): pollution relief is left out (no pollution model); the standard-of-living adds are added to the
// standard of living worked out from wages and prices (core/people.js solOf); a pop's wealth for state_mortality_wealth_mult is
// its standard of living (V3 points). A level costs Bureaucracy (core/politics/bureaucracy.js levelCost) on the investment level.

import { knows } from '../research/gates.js';
import { levelCost, nationPeople } from '../politics/bureaucracy.js';
import { DV, PB, V3TYPE, V3STRATA } from '../politics/consts.js';
import { profInfo } from '../politics/inputs.js';

export const HEALTH = Object.freeze({
  MIN: 1, MAX: 5,                                       // MIN / MAX_INSTITUTION_INVESTMENT
  SIZE_WEEK: 0.0028 * 7,                                // DAILY_INSTITUTION_SIZE_CHANGE x 7 days
  // by law step: none, Charitable, Private Health Insurance, Public Health Insurance
  COST: Object.freeze([0, -0.2, -0.4, 0]),              // country_institution_cost_institution_health_system_mult
  MORT: Object.freeze([0, -0.03, 0, -0.05]),            // state_mortality_mult, a level
  MORT_WEALTH: Object.freeze([0, 0, -0.002, 0]),        // state_mortality_wealth_mult, a level and a point of wealth
  FOOD: Object.freeze([0, 0.02, 0, 0]),                 // state_food_security_add, a level
  SOL_ALL: Object.freeze([0, 0, 0, 0.5]),               // state_standard_of_living_add, a level
  SOL_UPPER: Object.freeze([0, 0, 0.5, 0]),             // state_upper_strata_standard_of_living_add, a level
  CLOUT: Object.freeze([null, [DV, 0.1], [PB, 0.1], null]),   // interest_group_ig_<devout | petty_bourgeoisie>_pol_str_mult, a level
  POLLUTION: Object.freeze([0, -0.1, -0.1, -0.15]),    // state_pollution_reduction_health_mult: shown, not applied (no pollution)
  CAP_TECHS: Object.freeze([['S-HE2', 1, 'medical_degrees'], ['S-HE4', 1, 'quinine'], ['S-HE6', 1, 'pharmaceuticals'],
    ['S-HE8', 1, 'malaria_prevention'], ['S-HE9', 1, 'antibiotics']]),
});

/** healthStep(world, n) -> the Health System law step 0..3 (nations.healthSystem mirror; 0 without it). */
export const healthStep = (world, n) => (n >= 0 ? Math.max(0, Math.min(3, world.nations?.healthSystem?.[n] | 0)) : 0);

/**
 * capLines(world, tables, n) -> { max, lines }: the highest investment level open to nation n, the sum of the techs it knows (V3
 * country_institution_health_system_max_investment_add), at least MIN and at most MAX; 0 under No Health System. Without a techs
 * table (test models) every tech counts as known. lines: [{ factor: V3 tech, id, value }] of the techs known.
 */
export function capLines(world, tables, n) {
  if (healthStep(world, n) === 0) return { max: 0, lines: [] };
  const open = !tables?.techs || !world.nations?.tech;
  const lines = [];
  for (const [id, add, factor] of HEALTH.CAP_TECHS) if (open || knows(world, tables, n, id)) lines.push({ factor, id, value: add });
  const sum = lines.reduce((t, l) => t + l.value, 0);
  return { max: Math.max(HEALTH.MIN, Math.min(HEALTH.MAX, sum)), lines };
}

/** levelRange(world, tables, n) -> [min, max] investment level: [0, 0] under No Health System, else [1, cap]. */
export function levelRange(world, tables, n) {
  const { max } = capLines(world, tables, n);
  return max > 0 ? [HEALTH.MIN, max] : [0, 0];
}

/**
 * healthState(world, tables) -> world.health { level[], size[], food[], mort[], mortW[], solAdd[] } (plain arrays, saved).
 * Created when missing (a new game, an old save): the start row's `healthSystem` level when given, else the lowest open level;
 * size = level. Kept in line with the law and the cap every call: No Health System sets both to 0 at once; a health law lifts
 * level 0 to 1; a level above the cap comes down to it (the size then shrinks toward it).
 */
export function healthState(world, tables) {
  const nN = world.dims.nNations;
  let S = world.health;
  if (!S || S.level?.length !== nN || S.size?.length !== nN) {
    S = world.health = { level: new Array(nN).fill(0), size: new Array(nN).fill(0) };
    const given = new Map();
    for (const r of tables?.startNations?.rows ?? []) if (typeof r.healthSystem === 'number') given.set(tables.nations.index.get(r.id), r.healthSystem);
    for (let n = 0; n < nN; n++) {
      const [lo, hi] = levelRange(world, tables, n);
      const lv = Math.max(lo, Math.min(hi, given.get(n) ?? lo));
      S.level[n] = lv; S.size[n] = lv;
    }
  }
  for (let n = 0; n < nN; n++) {
    const [lo, hi] = levelRange(world, tables, n);
    if (hi === 0) { S.level[n] = 0; S.size[n] = 0; } else S.level[n] = Math.max(lo, Math.min(hi, S.level[n]));
  }
  return S;
}

/** healthLevel(world, n) -> the level V3 institution modifiers scale by: 0 under No Health System, else the size clamped 1..5. */
export function healthLevel(world, n) {
  if (healthStep(world, n) === 0) return 0;
  const sz = world.health?.size?.[n] ?? 0;
  return sz <= 0 ? 0 : Math.max(HEALTH.MIN, Math.min(HEALTH.MAX, sz));
}

/** effectsOf(step, level) -> the V3 institution modifiers at a level (pure): { mort, mortWealth, food, solAll, solUpper, clout }. */
export function effectsOf(step, level) {
  const s = Math.max(0, Math.min(3, step | 0)), c = HEALTH.CLOUT[s];
  return { mort: HEALTH.MORT[s] * level, mortWealth: HEALTH.MORT_WEALTH[s] * level, food: HEALTH.FOOD[s] * level,
    solAll: HEALTH.SOL_ALL[s] * level, solUpper: HEALTH.SOL_UPPER[s] * level, clout: c ? { group: c[0], value: c[1] * level } : null,
    pollution: HEALTH.POLLUTION[s] * level };
}

/**
 * stepSize(world, tables, days): daily, or seven days for a standalone weekly call (progress outputs), the size moves toward the level by SIZE_WEEK, up or down; then the per-nation
 * effects the population and politics read without importing this module are stored: food[n] (food security added), mort[n]
 * (state_mortality_mult), mortW[n] (state_mortality_wealth_mult) and solAdd[g] per household group (standard of living added).
 */
export function stepSize(world, tables, days = 7) {
  const S = healthState(world, tables), nN = S.level.length;
  for (let n = 0; n < nN; n++) {
    const d = S.level[n] - S.size[n], step = HEALTH.SIZE_WEEK * (days / 7);
    S.size[n] += Math.abs(d) <= step ? d : Math.sign(d) * step;
  }
  // Population and household effects are consumed at weekly settlement.
  if ((world.dayOfWeek ?? 0) < 6 && days < 7) return;
  const nS = world.dims.nStates, nP = profInfo(tables).nP, ids = profInfo(tables).ids;
  if (!Array.isArray(S.food) || S.food.length !== nN) { S.food = new Array(nN).fill(0); S.mort = new Array(nN).fill(0); S.mortW = new Array(nN).fill(0); }
  if (!Array.isArray(S.solAdd) || S.solAdd.length !== nS * nP) S.solAdd = new Array(nS * nP).fill(0);
  const upper = ids.map((id) => V3STRATA[V3TYPE[id]] === 'upper');
  for (let n = 0; n < nN; n++) {
    const e = effectsOf(healthStep(world, n), healthLevel(world, n));
    S.food[n] = e.food; S.mort[n] = e.mort; S.mortW[n] = e.mortWealth;
  }
  for (let s = 0; s < nS; s++) {
    const n = world.states.nation[s], e = n >= 0 ? effectsOf(healthStep(world, n), healthLevel(world, n)) : null;
    for (let p = 0; p < nP; p++) S.solAdd[s * nP + p] = e ? e.solAll + (upper[p] ? e.solUpper : 0) : 0;
  }
}

/** mortMult(world, n, wealth) -> the Health System's part of state_mortality_mult for a pop of this wealth (0 without it). */
export const mortMult = (world, n, wealth) => (world.health?.mort?.[n] ?? 0) + (world.health?.mortW?.[n] ?? 0) * wealth;

/** cloutAdd(world, n) -> { group, value } the interest-group political strength mult added, or null. */
export function cloutAdd(world, n) {
  return effectsOf(healthStep(world, n), healthLevel(world, n)).clout;
}

/** costMultOf(world, n) -> { mult, lines }: the institution's cost multiplier from the law step (Charitable -20%, Private -40%). */
export function costMultOf(world, n) {
  const st = healthStep(world, n), v = HEALTH.COST[st];
  const lines = v ? [{ factor: ['', 'charitable_health_system', 'private_health_insurance', ''][st], value: v }] : [];
  return { mult: v, lines };
}

/**
 * healthView(world, tables, n) -> what the budget screen shows: { step, level, size, min, max, capLines, effects (at the current
 * institution level), next (effects one level up, null at the top), costLevel, costNow, costNext, costLines, people, speed }.
 */
export function healthView(world, tables, n) {
  const S = healthState(world, tables), step = healthStep(world, n), [lo, hi] = levelRange(world, tables, n);
  const costLevel = levelCost(world, tables, n, 'health'), lv = S.level[n];
  return { step, level: lv, size: S.size[n], min: lo, max: hi, capLines: capLines(world, tables, n).lines,
    effects: effectsOf(step, healthLevel(world, n)), next: lv < hi ? effectsOf(step, lv + 1) : null,
    costLevel, costNow: costLevel * lv, costNext: lv < hi ? costLevel * (lv + 1) : null, costLines: costMultOf(world, n).lines,
    people: nationPeople(world, tables, n), speed: HEALTH.SIZE_WEEK };
}

/** setHealth(ctx, n, level) -> reason code or null: the command's rule (0 under No Health System, else 1..cap, whole numbers). */
export function setHealth(ctx, n, level) {
  const { world, tables } = ctx, S = healthState(world, tables), [lo, hi] = levelRange(world, tables, n);
  if (!Number.isInteger(level) || level < lo || level > hi) return 'range';
  S.level[n] = level;
  return null;
}
