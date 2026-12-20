// The Social Security institution (Victoria 3 institution_social_security; design/laws-interest-groups.md Welfare): under any
// Welfare law but No Social Security a nation invests a level in it, from 1 up to a cap its techs raise, and the institution's
// size moves toward that level. Welfare payments (every covered worker, employed or jobless, topped up to a share of the
// wage; fiscal/budget.js reliefByProf), the Welfare part of the wage target and the radicals from job losses
// scale with the size (V3 institution_modifier: each modifier counts once per institution level).
//
// Victoria 3 files this follows:
//   common/institutions/00_institutions.txt institution_social_security modifier: state_welfare_payments_add = 0.2 (a level).
//   common/laws/02_welfare.txt: law_no_social_security has no institution; law_poor_laws, law_wage_subsidies and
//     law_old_age_pension set institution = institution_social_security. institution_modifier: law_wage_subsidies
//     building_minimum_wage_mult = 0.1; law_old_age_pension state_welfare_payments_add = 0.1, building_minimum_wage_mult = 0.15
//     (a level, on top of the institution's own 0.2). law_chiefs_distribute_aid (Montenegro only) is not ported.
//   common/defines/00_defines.txt:295-297: MIN_INSTITUTION_INVESTMENT 1 ("modifier is clamped to this"), MAX_INSTITUTION_INVESTMENT
//     5, DAILY_INSTITUTION_SIZE_CHANGE 0.0028.
//   common/technology/technologies/30_society.txt country_institution_social_security_max_investment_add: democracy +2,
//     egalitarianism +1, human_rights +1, feminism +1. Ours: S-PT3 Democracy, S-PT4 Egalitarianism, S-PT11 Feminism by name;
//     human_rights is S-ID7 Social insurance, the tech that unlocks Old Age Pension in both trees.
//   common/ai_strategies/00_default_strategy.txt institution_scores institution_social_security 10 (as schools; core/ai/treasury.js).
//   common/history/countries: V3 sets most start investments at 2; ours start at 2 (the level the start was settled at), capped.
//
// A level costs Bureaucracy (core/politics/bureaucracy.js levelCost), charged on the investment level, not the size; no V3 law or
// tech changes its cost (only amendments, which we do not have).

import { knows } from '../research/gates.js';
import { levelCost, nationPeople } from '../politics/bureaucracy.js';
import { WAGE_TARGET } from '../politics/consts.js';

export const SOCSEC = Object.freeze({
  WELFARE: 0.2,                                   // institution_social_security state_welfare_payments_add, a level
  STEP_WELFARE: Object.freeze([0, 0, 0, 0.1]),    // law institution_modifier state_welfare_payments_add, a level, by Welfare step
  MIN: 1, MAX: 5,                                 // MIN / MAX_INSTITUTION_INVESTMENT
  START: 2,                                       // start investment (V3 history files' usual level), capped by techs
  SIZE_WEEK: 0.0028 * 7,                          // DAILY_INSTITUTION_SIZE_CHANGE x 7 days
  CAP_TECHS: Object.freeze([['S-PT3', 2, 'democracy'], ['S-PT4', 1, 'egalitarianism'], ['S-ID7', 1, 'social_insurance'], ['S-PT11', 1, 'feminism']]),
});

/** welfareStep(world, n) -> the Welfare law step 0..3 (No Social Security, Poor Laws, Wage Subsidies, Old Age Pension). */
export const welfareStep = (world, n) => (n >= 0 ? Math.max(0, Math.min(3, world.nations?.poorRelief?.[n] | 0)) : 0);

/**
 * capLines(world, tables, n) -> { max, lines }: the highest investment level open to nation n, the sum of the techs it knows (V3
 * country_institution_social_security_max_investment_add), at least MIN and at most MAX; 0 under No Social Security. Without a
 * techs table (test models) every tech counts as known. lines: [{ factor: tech key, id, value }] of the techs known.
 */
export function capLines(world, tables, n) {
  if (welfareStep(world, n) === 0) return { max: 0, lines: [] };
  const open = !tables?.techs || !world.nations?.tech;
  const lines = [];
  for (const [id, add, factor] of SOCSEC.CAP_TECHS) if (open || knows(world, tables, n, id)) lines.push({ factor, id, value: add });
  const sum = lines.reduce((t, l) => t + l.value, 0);
  return { max: Math.max(SOCSEC.MIN, Math.min(SOCSEC.MAX, sum)), lines };
}

/** levelRange(world, tables, n) -> [min, max] investment level: [0, 0] under No Social Security, else [1, cap]. */
export function levelRange(world, tables, n) {
  const { max } = capLines(world, tables, n);
  return max > 0 ? [SOCSEC.MIN, max] : [0, 0];
}

/**
 * ssState(world, tables) -> world.socsec { level[], size[] } per nation (plain arrays, saved with the world). Created when missing
 * (a new game, an old save): the start row's `socialSecurity` when given, else START, within the range; size = level. Kept in
 * line with the law and the cap every call: No Social Security sets both to 0 at once; a Welfare law lifts level 0 to 1; a level
 * above the cap comes down to it (the size then shrinks toward it).
 */
export function ssState(world, tables) {
  const nN = world.dims.nNations;
  let S = world.socsec;
  if (!S || S.level?.length !== nN || S.size?.length !== nN) {
    S = world.socsec = { level: new Array(nN).fill(0), size: new Array(nN).fill(0) };
    const given = new Map();
    for (const r of tables?.startNations?.rows ?? []) if (typeof r.socialSecurity === 'number') given.set(tables.nations.index.get(r.id), r.socialSecurity);
    for (let n = 0; n < nN; n++) {
      const [lo, hi] = levelRange(world, tables, n);
      const lv = Math.max(lo, Math.min(hi, given.get(n) ?? SOCSEC.START));
      S.level[n] = lv; S.size[n] = lv;
    }
  }
  for (let n = 0; n < nN; n++) {
    const [lo, hi] = levelRange(world, tables, n);
    if (hi === 0) { S.level[n] = 0; S.size[n] = 0; } else S.level[n] = Math.max(lo, Math.min(hi, S.level[n]));
  }
  return S;
}

/** stepSize(world, tables, days): daily, or seven days for a standalone weekly call, each nation's size moves SIZE_WEEK toward its investment level, up or down. */
export function stepSize(world, tables, days = 7) {
  const S = ssState(world, tables);
  for (let n = 0; n < S.level.length; n++) {
    const d = S.level[n] - S.size[n];
    const step = SOCSEC.SIZE_WEEK * (days / 7);
    S.size[n] += Math.abs(d) <= step ? d : Math.sign(d) * step;
  }
}

/** ssLevel(world, n) -> the level institution modifiers scale by: 0 before any size (No Social Security zeroes it, ssState), else the size clamped 1..5. */
export function ssLevel(world, n) {
  const sz = world.socsec?.size?.[n] ?? SOCSEC.START;   // before the state exists: the start level
  return sz <= 0 ? 0 : Math.max(SOCSEC.MIN, Math.min(SOCSEC.MAX, sz));
}

/** reliefRate(step, level) -> the share of the wage welfare payments top every covered worker up to: (0.2 + the law's 0.1 under Old Age Pension) x level. Pure. */
export const reliefRate = (step, level) => (step > 0 ? (SOCSEC.WELFARE + (SOCSEC.STEP_WELFARE[step] ?? 0)) * level : 0);

/** reliefK(world, n) -> nation n's relief share of the wage now: reliefRate at its institution level. */
export function securityFood(world,n) {
  const step = welfareStep(world,n);
  return step ? ssLevel(world,n)*(step === 3 ? .03 : .02) : 0;
}

export const reliefK = (world, n) => reliefRate(welfareStep(world, n), ssLevel(world, n));

/** reliefLines(world, n) -> hover lines that add up to reliefK: the institution's 0.2 x level, the law's 0.1 x level. */
export function reliefLines(world, n) {
  const st = welfareStep(world, n), lv = ssLevel(world, n);
  if (st === 0) return [];
  const out = [{ factor: 'social_security', value: SOCSEC.WELFARE * lv, per: SOCSEC.WELFARE, level: lv }];
  if (SOCSEC.STEP_WELFARE[st]) out.push({ factor: 'old_age_pension', value: SOCSEC.STEP_WELFARE[st] * lv, per: SOCSEC.STEP_WELFARE[st], level: lv });
  return out;
}

/** reliefJobless(world, n) -> the share of job losses that still turn radical: 1 - half the relief share (design/laws-interest-groups.md Welfare), at least 0. */
export const reliefJobless = (world, n) => Math.max(0, 1 - reliefK(world, n) / 2);

/** wageTargetOf(world, n) -> Welfare's part of the wage target: the law's building_minimum_wage_mult x the institution level. */
export const wageTargetOf = (world, n) => (WAGE_TARGET.RELIEF[welfareStep(world, n)] ?? 0) * ssLevel(world, n);

/**
 * ssView(world, tables, n) -> what the budget screen shows: { step, level, size, eff (the level modifiers scale by), min, max,
 * capLines (techs that add up to max), relief (share of the wage), reliefLines (add up to relief), wageTarget, wagePer, jobless
 * (share of job losses that still turn radical), costLevel (Bureaucracy a level), costNow (level x costLevel: V3 charges the
 * investment level, not the size), costNext (null at the cap), people, speed (size change a week) }.
 */
export function ssView(world, tables, n) {
  const S = ssState(world, tables), step = welfareStep(world, n), [lo, hi] = levelRange(world, tables, n), costLevel = levelCost(world, tables, n, 'social_security');
  return { step, level: S.level[n], size: S.size[n], eff: ssLevel(world, n), min: lo, max: hi, capLines: capLines(world, tables, n).lines,
    relief: reliefK(world, n), reliefLines: reliefLines(world, n), wageTarget: wageTargetOf(world, n), wagePer: WAGE_TARGET.RELIEF[step] ?? 0,
    food: securityFood(world,n), jobless: reliefJobless(world, n), costLevel, costNow: costLevel * S.level[n], costNext: S.level[n] < hi ? costLevel * (S.level[n] + 1) : null,
    people: nationPeople(world, tables, n), speed: SOCSEC.SIZE_WEEK };
}

/** setSocialSecurity(ctx, n, level) -> reason code or null: 0 under No Social Security, else 1..cap, whole numbers. */
export function setSocialSecurity(ctx, n, level) {
  const { world, tables } = ctx, S = ssState(world, tables), [lo, hi] = levelRange(world, tables, n);
  if (!Number.isInteger(level) || level < lo || level > hi) return 'range';
  S.level[n] = level;
  return null;
}
