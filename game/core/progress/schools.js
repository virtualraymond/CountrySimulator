// The Schools institution (Victoria 3 institution_schools; design/laws or education topic): a nation invests a level 1..5 in it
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
//
// Access of state s of nation n = RATE[education step] x size(n) x fill(s), capped at 1; fill = effective school levels of the
// state's school building (teachers hired and paid) over the levels the institution needs there. The school building is the
// institution's staff: one per state, sized here, never built, idled or demolished (isFixedType, as the trade centre), the
// treasury's, paid from the Education line. One level schools 12.5% of the state's children: 150 thousand children per school
// level (3 thousand teachers x 50 pupils), so the building needs size x 0.125 x children / 150 levels.

import { makeBuilding, levelsOf } from '../state.js';
import { HOLDER } from '../money.js';
import { initFirm } from '../finance/firms.js';
import { normShares } from '../finance/shares.js';
import { ensureStaff, wageWeek } from '../labour/market.js';
import { labourParams } from '../labour/params.js';
import * as people from '../people.js';
import { eduStep, CHILD_SHARE, PLACES_PER_LEVEL, typesOf } from './public.js';

export const SCHOOL = 'school';
export const SCHOOLS = Object.freeze({
  RATE: Object.freeze([0, 0.10, 0.125, 0.125]),   // access per size level by Education law step
  MIN: 1, MAX: 5,                                   // MIN / MAX_INSTITUTION_INVESTMENT
  SIZE_WEEK: 0.0028 * 7,                            // DAILY_INSTITUTION_SIZE_CHANGE x 7 days
  SHARE: 0.125,                                     // children one size level schools (the Public Schools access)
  TEACHERS: 3,                                      // thousand professionals per school level
  // Ours: V3 pops update monthly, our literacy steps once a year, so state_literacy_growth_add 0.0001 is taken 12 times a year
  LIT_GROWTH: 12 * 0.0001,
});

/** isSchoolType(type): the institution's building. */
export const isSchoolType = (type) => type === SCHOOL;

const hasRow = (tables) => tables.buildings?.index?.has(SCHOOL) === true;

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

/** stepSize(world, tables): weekly, the institution's size moves toward its level by SIZE_WEEK (up or down). */
export function stepSize(world, tables) {
  const S = schoolState(world, tables);
  for (let n = 0; n < S.level.length; n++) {
    const d = S.level[n] - S.size[n];
    S.size[n] += Math.abs(d) <= SCHOOLS.SIZE_WEEK ? d : Math.sign(d) * SCHOOLS.SIZE_WEEK;
  }
}

/** childrenOf(heads, s) -> children of state s in thousands (CHILD_SHARE x heads). */
export const childrenOf = (heads, s) => CHILD_SHARE * heads[s];

/** needLevels(size, children) -> school levels the institution needs in a state: size x 0.125 x children / 150. */
export const needLevels = (size, children) => size * SCHOOLS.SHARE * children / PLACES_PER_LEVEL;

/** accessOf(step, size, effLevels, children) -> RATE x size x fill, capped at 1; fill = min(1, eff / need), 1 with no need. Pure. */
export function accessOf(step, size, eff, children) {
  const rate = SCHOOLS.RATE[Math.max(0, Math.min(3, step))];
  const need = needLevels(size, children);
  const fill = need > 1e-12 ? Math.min(1, eff / need) : 1;
  return Math.min(1, rate * size * fill);
}

/**
 * costPerLevel(world, tables, n) -> money a week one investment level costs nation n: in each of its states the teachers one level
 * needs (3 thousand per school level x the 0.125 x children / 150 school levels one level asks) at the state's professionals' wage.
 * Pure read. The cost now is size x this (the school buildings pay the wages from the Education line).
 */
export function costPerLevel(world, tables, n) {
  const LP = labourParams(tables), prof = LP.ids.indexOf('professionals');
  const heads = people.stateSums(world).heads;
  let cost = 0;
  for (let s = 0; s < world.dims.nStates; s++) {
    if (world.states.nation[s] !== n) continue;
    const w = wageWeek(world, tables, s, prof);
    if (w > 0) cost += SCHOOLS.TEACHERS * needLevels(1, childrenOf(heads, s)) * w;
  }
  return cost;
}

/**
 * schoolView(world, tables, n) -> what the budget screen shows: { step, level, size, min, max, rate, access (children-weighted mean
 * over the nation's states, from the last weekly outputs), costLevel, costNow, costNext (one more level; null at the top) }.
 */
export function schoolView(world, tables, n) {
  const S = schoolState(world, tables), step = stepOf(world, n), [lo, hi] = levelRange(step);
  const sr = world.progress?.svc?.schoolRate, heads = people.stateSums(world).heads;
  let num = 0, den = 0;
  for (let s = 0; s < world.dims.nStates; s++) if (world.states.nation[s] === n && sr) { num += sr[s] * heads[s]; den += heads[s]; }
  const costLevel = costPerLevel(world, tables, n);
  return { step, level: S.level[n], size: S.size[n], min: lo, max: hi, rate: SCHOOLS.RATE[step], access: den > 0 ? num / den : 0,
    costLevel, costNow: costLevel * S.size[n], costNext: S.level[n] < hi ? costLevel * (S.level[n] + 1) : null,
    costFull: costLevel * S.level[n] };
}

/** setCapacity(world, bd, cap): the building's size follows the institution (no construction). */
function setCapacity(world, bd, cap) {
  bd.capacity = cap; bd.built = cap; bd.levels = levelsOf(cap);
  normShares(world, bd);
}

/** owned(world, bd): the nation's treasury holds the whole building; its wages are the Education line's. */
function owned(world, bd) {
  bd.ownerType = HOLDER.TREASURY;
  bd.ownerNation = world.states.nation[bd.state];
  if (Array.isArray(bd.shares) && bd.shares.length > 1) bd.shares = bd.shares.slice(0, 1);
  bd.mothballed = false; bd.hold = false;
  if (bd.moth) bd.moth = 0;
  normShares(world, bd);
}

const MIN_CAP = 0.001;   // levels kept while the institution is off (No Schools), so the building record stays

/** wanted(world, tables) -> Float64Array per state: building capacity (its row's units) the institution needs now. */
function wanted(world, tables) {
  const S = schoolState(world, tables), heads = people.stateSums(world).heads;
  const per = typesOf(tables).perLevel[tables.buildings.index.get(SCHOOL)];
  const out = new Float64Array(world.dims.nStates);
  for (let s = 0; s < out.length; s++) {
    const n = world.states.nation[s];
    out[s] = n < 0 ? 0 : Math.max(MIN_CAP, needLevels(S.size[n], childrenOf(heads, s))) * per;
  }
  return out;
}

/**
 * ensureSchools(world, tables) -> number added. Full tables only: every claimed state has one open school building, the treasury's,
 * sized to the institution. New games and old saves alike (the old buildings of the first start become the institution's).
 */
export function ensureSchools(world, tables) {
  if (!hasRow(tables) || !tables.methods) return 0;
  const nS = world.dims.nStates, have = new Int32Array(nS).fill(-1), want = wanted(world, tables);
  world.buildings.forEach((bd, b) => { if (bd.type === SCHOOL && !bd.closed && have[bd.state] < 0) have[bd.state] = b; });
  let added = 0;
  for (let s = 0; s < nS; s++) {
    if (world.states.nation[s] < 0) continue;
    if (have[s] >= 0) { const bd = world.buildings[have[s]]; owned(world, bd); if (bd.capacity !== want[s]) setCapacity(world, bd, want[s]); continue; }
    const b = world.buildings.length;
    const bd = makeBuilding(tables, { id: `${tables.states.rows[s].id}:${SCHOOL}`, type: SCHOOL, state: s, capacity: want[s] });
    world.buildings.push(bd);
    initFirm(world, tables, b);
    if (world.fiscal) { bd.profitMonth = 0; bd.runCap = 1; }
    owned(world, bd);
    if (world.labour?.wage) ensureStaff(world, tables, bd, world.week);
    added++;
  }
  return added;
}

/** sizeSchools(ctx): month end (and when the law or the level changes). Each school building follows the institution's size. */
export function sizeSchools(ctx) {
  const { world, tables } = ctx;
  if (!hasRow(tables) || !tables.methods) return;
  const want = wanted(world, tables);
  for (const bd of world.buildings) {
    if (bd.type !== SCHOOL || bd.closed || world.states.nation[bd.state] < 0) continue;
    if (Math.abs(bd.capacity - want[bd.state]) > 1e-12) setCapacity(world, bd, want[bd.state]);
  }
}

/** setSchools(ctx, n, level) -> reason code or null: the command's rule (0 under No Schools, else 1..5, whole numbers). */
export function setSchools(ctx, n, level) {
  const { world, tables } = ctx, S = schoolState(world, tables), [lo, hi] = levelRange(stepOf(world, n));
  if (!Number.isInteger(level) || level < lo || level > hi) return 'range';
  S.level[n] = level;
  return null;
}
