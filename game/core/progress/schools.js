// The Schools institution (Victoria 3 institution_schools; design/pops-wages-needs.md Literacy follows the Education law): a nation invests a level 1..5 in it
// under any Education law but No Schools (0), and its size moves toward that level.
//
// Victoria 3 files this follows:
//   common/laws/01_education_system.txt: law_religious_schools state_education_access_add 0.1; law_public_schools
//     state_education_access_add 0.125 and state_literacy_growth_add 0.0001; law_no_schools has no institution.
//   common/laws/02_childrens_rights.txt: law_compulsory_primary_school only raises the investment cap (+2): our step 3 uses
//     Public Schools' rates.
//   common/defines/00_defines.txt:295-297: MIN_INSTITUTION_INVESTMENT 1, MAX_INSTITUTION_INVESTMENT 5,
//     DAILY_INSTITUTION_SIZE_CHANGE 0.0028 (size moves about one level a year toward the investment level).
//   common/ai_strategies/00_default_strategy.txt: institution_schools AI score 10 (the AI invests; core/ai/treasury.js).
//   power_bloc_principles principle_advanced_research_1..3 country_institution_size_change_speed_institution_schools_mult +25% / +40% / +50%.
//
// Access of state s of nation n = RATE[education step] x size(nation), capped at 1. No teachers and no school buildings: a level
// costs Bureaucracy (core/politics/bureaucracy.js levelCost), V3's cost of an institution investment level.

import { fx as principleFx } from '../politics/principles.js';
import { levelCost, nationPeople, costMultOf } from '../politics/bureaucracy.js';
import { eduStep } from './public.js';

export const SCHOOLS = Object.freeze({
  RATE: Object.freeze([0, 0.10, 0.125, 0.125]),   // access per size level by Education law step
  MIN: 1, MAX: 5,                                   // MIN / MAX_INSTITUTION_INVESTMENT
  SIZE_WEEK: 0.0028 * 7,                            // DAILY_INSTITUTION_SIZE_CHANGE x 7 days
  // Ours: V3 pops update monthly, our literacy steps once a year, so state_literacy_growth_add 0.0001 is taken 12 times a year
  LIT_GROWTH: 12 * 0.0001,
});

/** levelRange(step) -> [min, max] investment level for the Education law step: 0 under No Schools. */
export const levelRange = (step) => (step > 0 ? [SCHOOLS.MIN, SCHOOLS.MAX] : [0, 0]);

const stepOf = (world, n) => (n >= 0 ? Math.max(0, Math.min(3, eduStep(world, n) | 0)) : 0);

/**
 * schoolState(world, tables) -> { level[], size[] } per nation (plain arrays, saved with the world). Created when missing (a
 * new game, an old save): the start row's `schools` when given, else level 0 under No Schools and 1 under any other law, size =
 * level. Kept in line with the law every call: No Schools sets both to 0 at once; a school law lifts level 0 to 1.
 */
export function schoolState(world, tables) {
  const nN = world.dims.nNations;
  let S = world.schools;
  if (!S || S.level?.length !== nN || S.size?.length !== nN) {
    S = world.schools = { level: new Array(nN).fill(0), size: new Array(nN).fill(0) };
    const given = new Map();
    for (const r of tables?.startNations?.rows ?? []) if (typeof r.schools === 'number') given.set(tables.nations.index.get(r.id), r.schools);
    for (let n = 0; n < nN; n++) {
      const st = stepOf(world, n), [lo, hi] = levelRange(st);
      const lv = Math.max(lo, Math.min(hi, given.get(n) ?? lo));
      S.level[n] = lv; S.size[n] = lv;
    }
  }
  for (let n = 0; n < nN; n++) {
    const [lo, hi] = levelRange(stepOf(world, n));
    if (hi === 0) { S.level[n] = 0; S.size[n] = 0; } else S.level[n] = Math.max(lo, Math.min(hi, S.level[n]));
  }
  return S;
}

/**
 * stepSize(world, tables): weekly, the institution's size moves toward its level by SIZE_WEEK x (1 + Advanced research instSpeed)
 * (V3 country_institution_size_change_speed_institution_schools_mult), up or down.
 */
export function stepSize(world, tables) {
  const S = schoolState(world, tables);
  for (let n = 0; n < S.level.length; n++) {
    const d = S.level[n] - S.size[n], step = SCHOOLS.SIZE_WEEK * (1 + principleFx(world, n, 'instSpeed'));
    S.size[n] += Math.abs(d) <= step ? d : Math.sign(d) * step;
  }
}

/** schoolsLevel(world, n) -> V3's institution level that institution modifiers scale by: 0 under No Schools, else the size clamped 1..5. */
export function schoolsLevel(world, n) {
  const sz = world.schools?.size?.[n] ?? 0;
  return sz <= 0 ? 0 : Math.max(SCHOOLS.MIN, Math.min(SCHOOLS.MAX, sz));
}

/** accessOf(step, size) -> RATE x size, capped at 1. Pure. */
export function accessOf(step, size) {
  return Math.min(1, SCHOOLS.RATE[Math.max(0, Math.min(3, step))] * size);
}

/** costPerLevel(world, tables, n) -> Bureaucracy one investment level costs nation n (core/politics/bureaucracy.js levelCost). Pure read. */
export const costPerLevel = (world, tables, n) => levelCost(world, tables, n);

/**
 * schoolView(world, tables, n) -> what the budget screen shows: { step, level, size, min, max, rate, access (mean over the nation's
 * states, from the last weekly outputs), costLevel (Bureaucracy a level), costNow (level x costLevel: V3 charges the investment
 * level, not the growing size), costNext (one more level; null at the top), speed (size change a week), speedBase, speedBoost }.
 */
export function schoolView(world, tables, n) {
  const S = schoolState(world, tables), step = stepOf(world, n), [lo, hi] = levelRange(step);
  const sr = world.progress?.svc?.schoolRate;
  let num = 0, den = 0;
  for (let s = 0; s < world.dims.nStates; s++) if (world.states.nation[s] === n && sr) { num += sr[s]; den += 1; }
  const costLevel = costPerLevel(world, tables, n), boost = principleFx(world, n, 'instSpeed');
  return { step, level: S.level[n], size: S.size[n], min: lo, max: hi, rate: SCHOOLS.RATE[step], access: den > 0 ? num / den : 0,
    costLevel, costNow: costLevel * S.level[n], costNext: S.level[n] < hi ? costLevel * (S.level[n] + 1) : null,
    people: nationPeople(world, tables, n), costLines: costMultOf(world, n).lines,
    speed: SCHOOLS.SIZE_WEEK * (1 + boost), speedBase: SCHOOLS.SIZE_WEEK, speedBoost: boost };
}

/** setSchools(ctx, n, level) -> reason code or null: the command's rule (0 under No Schools, else 1..5, whole numbers). */
export function setSchools(ctx, n, level) {
  const { world, tables } = ctx, S = schoolState(world, tables), [lo, hi] = levelRange(stepOf(world, n));
  if (!Number.isInteger(level) || level < lo || level > hi) return 'range';
  S.level[n] = level;
  return null;
}
