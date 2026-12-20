// Bureaucracy (Victoria 3 country_bureaucracy): what the government can administer against what it administers.
// design/unrest-diplomacy.md "Bureaucracy, as Victoria 3". No money moves here; the effects are read where they act
// (fiscal/taxes.js eff, finance/dividends.js payGovDividend, fiscal/statebuild.js and finance/investment.js construction).
//
// Victoria 3 files this follows (common/):
//   defines/00_defines.txt:187-190 STATE_BUREAUCRACY_BASE_COST 10, STATE_BUREAUCRACY_POP_BASE_COST 4 per POP_MULTIPLE 100000
//     (1 per 25,000 people), MINIMUM_INVESTMENT_COST 10; :702 BUILDING_LEVEL_BUREAUCRACY_COST 1.
//   static_modifiers/00_code_static_modifiers.txt base_values country_bureaucracy_add 100; efficient_bureaucracy
//     state_construction_mult 0.10 (at 2x production to usage); administrative_overburden state_tax_waste_add 1
//     (tax and government dividends, at 2x usage to production).
//   production_methods/07_government.txt pm_simple_organization country_bureaucracy_add 10 workforce_scaled (a staffed level).
//   laws/01_education_system.txt law_religious_schools country_institution_cost_institution_schools_mult -0.2.
//   concept_investment_level_desc: each investment level costs bureaucracy by the population of the incorporated states.
//
// Ours: every state of a nation is incorporated. produced = 100 + Σ staffed effective levels of Government offices x their
// method's Bureaucracy a level (V3 10 / 50 / 65 / 100; govBureaucracy, core/progress/public.js).

import { SECURITY, securityRange } from './security.js';
import { levelsOf } from '../state.js';
import { HOLDER } from '../money.js';
import { eduStep, typesOf, effOf, PUB, govBureaucracy } from '../progress/public.js';
import { fx as principleFx, fxLines } from './principles.js';
import * as people from '../people.js';
import { levelRange as healthRange, costMultOf as healthCost } from '../progress/health.js';
import { levelRange as schoolRange } from '../progress/schools.js';
import { lawStep as labourStep, levelRange as workplaceRange } from './workplace.js';
import { levelRange as socialRange } from '../fiscal/socialSecurity.js';

export const BUR = Object.freeze({
  BASE: 100,                 // country_bureaucracy_add
  STATE_BASE: 10,            // STATE_BUREAUCRACY_BASE_COST
  STATE_PER_PERSON: 1 / 25000, // STATE_BUREAUCRACY_POP_BASE_COST 4 per 100,000 people
  INST_MIN: 10,              // MINIMUM_INVESTMENT_COST
  INST_PER_PERSON: 1 / 100000, // an institution level: 1 per 100,000 incorporated people, at least 10
  BUILDING_LEVEL: 1,         // BUILDING_LEVEL_BUREAUCRACY_COST
  SCHOOLS_RELIGIOUS: -0.2,   // law_religious_schools country_institution_cost_institution_schools_mult
  SCHOOLS_PRIVATE: -0.4,     // law_private_schools country_institution_cost_institution_schools_mult
  SURPLUS_BUILD: 0.10,       // efficient_bureaucracy state_construction_mult
});

/**
 * bureauState(world, tables) -> world.bureau, made when missing (new game, old save): { k[], produced[], used[], d[], s[] }.
 * k[s] scales the state's household heads to its true people: the start tables hold each state's people (thousands) in
 * tables.states.rows[s].pop, while the frozen start's household heads are not in thousands of people, so k = pop / heads
 * at first sight and grows with the heads after that. 1 when a state has no table pop (test models). Plain arrays (saved).
 */
export function bureauState(world, tables) {
  const nN = world.dims.nNations, nS = world.dims.nStates;
  let B = world.bureau;
  if (!B || B.produced?.length !== nN || B.k?.length !== nS) {
    const heads = people.stateSums(world).heads;
    const k = new Array(nS).fill(1);
    for (let s = 0; s < nS; s++) {
      const pop = tables?.states?.rows?.[s]?.pop;
      if (pop > 0 && heads[s] > 0) k[s] = pop / heads[s];
    }
    B = world.bureau = { k, produced: new Array(nN).fill(BUR.BASE), used: new Array(nN).fill(0), d: new Array(nN).fill(0), s: new Array(nN).fill(0) };
  }
  return B;
}

/** peopleOfState(world, tables, s) -> the state's people (not thousands). */
export function peopleOfState(world, tables, s) {
  const B = bureauState(world, tables), h = people.stateSums(world).heads[s];
  return h * 1000 * B.k[s];
}

/** nationPeople(world, tables, n) -> people of the nation's (all incorporated) states. */
export function nationPeople(world, tables, n) {
  const B = bureauState(world, tables), heads = people.stateSums(world).heads;
  let t = 0;
  for (let s = 0; s < world.dims.nStates; s++) if (world.states.nation[s] === n) t += heads[s] * 1000 * B.k[s];
  return t;
}

/**
 * INSTITUTIONS: the registry of V3 institutions that cost Bureaucracy per investment level. Another institution (Social Security,
 * Workplace Safety, Health System) adds one entry: { id, level(world, n) -> its investment level, costMult(world, n) -> { mult, lines },
 * range(world, n) -> [min, max] investment level its law allows, cmd: the command that sets it ({ level }), score: its V3 AI score
 * (common/ai_strategies/00_default_strategy.txt, 10 for each) }. Used Bureaucracy and the hover lines sum over it; the AI's
 * institution step (core/ai/treasury.js) chooses among it.
 */
const NONE = Object.freeze({ mult: 0, lines: [] });
export const INSTITUTIONS = [
  { id: 'schools', level: (world, n) => world.schools?.level?.[n] ?? 0, costMult: (world, n) => costMultOf(world, n),
    range: (world, n) => schoolRange(eduStep(world, n)), cmd: 'set_schools', score: 10 },
  // institution_workplace_safety (core/politics/workplace.js): no V3 cost modifier names it
  { id: 'workplace', level: (world, n) => world.workplace?.level?.[n] ?? 0, costMult: () => NONE,
    range: (world, n) => workplaceRange(labourStep(world, n)), cmd: 'set_workplace_safety', score: 10 },
  // institution_social_security (core/fiscal/socialSecurity.js): no V3 law or tech changes its cost; its cap comes from techs, so range reads the tables
  { id: 'social_security', level: (world, n) => world.socsec?.level?.[n] ?? 0, costMult: () => ({ mult: 0, lines: [] }),
    range: (world, n, tables) => socialRange(world, tables, n), cmd: 'set_social_security', score: 10 },
];

// institution_health_system (core/progress/health.js): Charitable -20%, Private Health Insurance -40%; its cap comes from techs
INSTITUTIONS.push({ id: 'health', level: (world, n) => world.health?.level?.[n] ?? 0, costMult: (world, n) => healthCost(world, n),
  range: (world, n, tables) => healthRange(world, tables, n), cmd: 'set_health', score: 10 });

for (const id of Object.keys(SECURITY)) INSTITUTIONS.push({
  id, level: (w,n) => w.security?.[id]?.level[n] ?? 0,
  range: (w,n,t) => securityRange(w,t,n,id), cmd: 'set_' + id, score: 10,
  costMult: () => ({ mult: 0, lines: [] }),
});

/** costMultOf(world, n) -> { mult, lines }: the Schools institution's cost multiplier: Religious Schools -0.2 or Private Schools -0.4, plus the Advanced research principle. */
export function costMultOf(world, n) {
  const lines = [];
  const st = eduStep(world, n);   // Education steps: 1 Religious, 2 Private (progress/schools.js EDU)
  if (st === 1) lines.push({ factor: 'religious_schools', value: BUR.SCHOOLS_RELIGIOUS });
  else if (st === 2) lines.push({ factor: 'private_schools', value: BUR.SCHOOLS_PRIVATE });
  const pr = principleFx(world, n, 'schoolsCost');
  if (pr) lines.push({ factor: 'advanced_research', value: pr });
  return { mult: lines.reduce((t, l) => t + l.value, 0), lines };
}

/** levelCost(world, tables, n, id) -> bureaucracy one investment level of institution id (default Schools) costs nation n: max(10, incorporated people / 100,000) x (1 + its cost mult). */
export function levelCost(world, tables, n, id = 'schools', people_ = null) {
  const p = people_ ?? nationPeople(world, tables, n), inst = INSTITUTIONS.find((i) => i.id === id);
  const elected = world.nations?.bureaucracy?.[n] === 3;
  return Math.max(BUR.INST_MIN, p * BUR.INST_PER_PERSON) * (elected ? .85 : 1) * Math.max(0, 1 + (inst ? inst.costMult(world, n).mult : 0));
}

/** treasuryLevels(bd) -> the levels of building bd its treasury holds (whole levels; shares: the treasury's own, not bank-held). */
export function treasuryLevels(bd) {
  if (bd.closed || bd.plot) return 0;
  if ((bd.shares?.length ?? 0) > 1) return bd.shares.reduce((t, s) => t + (s.type === HOLDER.TREASURY && s.heldBy == null ? s.lv : 0), 0);
  if (bd.ownerType !== HOLDER.TREASURY) return 0;
  return bd.levels > 0 ? bd.levels : levelsOf(Math.max(bd.built ?? 0, bd.capacity ?? 0));
}

/**
 * adminOf(world, tables, n) -> Bureaucracy from nation n's Government offices (staffed levels x govBureaucracy): the adminCap
 * progress/public.js outputs stores weekly; stages/progress.js initProgress stores it once at creation, so week 1 reads the real supply.
 */
export function adminOf(world, tables, n) {
  const T = typesOf(tables);
  let a = 0;
  world.buildings.forEach((bd, b) => {
    if (world.states.nation[bd.state] !== n) return;
    const ti = tables.buildings?.index?.get(bd.type);
    if (ti === undefined || !T.pub[ti] || T.kind[ti] !== PUB.GOV) return;
    a += effOf(world, tables, b) * govBureaucracy(tables, bd);
  });
  return a;
}

/**
 * bureauOf(world, tables, n) -> the nation's Bureaucracy: { produced, used, balance, d, s, producedLines, usedLines, effects } where the
 * lines add up (producedLines to produced, usedLines to used). Pure read; effects are what the balance does now.
 * d = clamp((used - produced) / produced, 0, 1) is the tax and dividend waste added; s = clamp(2 x (produced - used) / produced, 0, 1)
 * scales the +10% construction speed.
 */
export function bureauOf(world, tables, n) {
  return balanceOf(world, tables, n, people.stateSums(world).heads);
}

function balanceOf(world, tables, n, heads, levels) {
  const offices = world.progress?.svc?.adminCap?.[n] ?? 0;
  const producedLines = [{ factor: 'base', value: BUR.BASE }, { factor: 'government_offices', value: offices }];
  const produced = BUR.BASE + offices;
  const B = bureauState(world, tables);
  const usedLines = [];
  let used = 0, incorporated = 0, nStates = 0;
  for (let s = 0; s < world.dims.nStates; s++) {
    if (world.states.nation[s] !== n) continue;
    const p = heads[s] * 1000 * B.k[s];
    incorporated += p; nStates++;
    used += BUR.STATE_BASE + p * BUR.STATE_PER_PERSON;
  }
  usedLines.push({ factor: 'states', value: used, count: nStates });
  let per = 0;
  for (const inst of INSTITUTIONS) {
    const lv = inst.level(world, n), p = levelCost(world, tables, n, inst.id, incorporated);
    if (inst.id === 'schools') per = p;
    if (lv > 0) { usedLines.push({ factor: inst.id, value: lv * p, level: lv, per: p }); used += lv * p; }
  }
  let tb = levels ?? 0;
  if (levels == null) for (const bd of world.buildings) if (world.states.nation[bd.state] === n) tb += treasuryLevels(bd);
  usedLines.push({ factor: 'treasury_buildings', value: tb * BUR.BUILDING_LEVEL, levels: tb }); used += tb * BUR.BUILDING_LEVEL;
  const d = produced > 0 ? Math.max(0, Math.min(1, (used - produced) / produced)) : 1;
  const s = produced > 0 ? Math.max(0, Math.min(1, 2 * (produced - used) / produced)) : 0;
  return { elected: world.nations?.bureaucracy?.[n] === 3, produced, used, balance: produced - used, d, s, producedLines, usedLines, perLevel: per,
    effects: { taxWaste: d, constructionMult: BUR.SURPLUS_BUILD * s },
    costLines: costMultOf(world, n).lines, principle: fxLines(world, n, 'schoolsCost') };
}

/** update(world, tables): weekly (progress outputs, after the staffed Government offices are counted): store each nation's numbers. */
export function update(world, tables) {
  const B = bureauState(world, tables);
  // No population or ownership changes during this pass. Preserve building order within each nation.
  const heads = people.stateSums(world).heads, levels = new Float64Array(world.dims.nNations);
  for (const bd of world.buildings) levels[world.states.nation[bd.state]] += treasuryLevels(bd);
  for (let n = 0; n < world.dims.nNations; n++) {
    const v = balanceOf(world, tables, n, heads, levels[n]);
    B.produced[n] = v.produced; B.used[n] = v.used; B.d[n] = v.d; B.s[n] = v.s;
  }
}

/** wasteOf(world, n) -> the tax and government-dividend waste d of the last weekly update (0 before any). */
export const wasteOf = (world, n) => world.bureau?.d?.[n] ?? 0;

/** buildMultOf(world, n) -> 1 + 10% x surplus share, the state construction speed factor (V3 efficient_bureaucracy state_construction_mult). */
export const buildMultOf = (world, n) => 1 + BUR.SURPLUS_BUILD * (world.bureau?.s?.[n] ?? 0);
