// Public services: outputs only (P6-paths spec s.4.3; R11: P5-budget owns the run, `min(1, line level)`, and all the
// money of public buildings; this module reads bd.run as it is). Step 4 of runProgress, weekly.
//
// Effective levels eff_b = levels_b x run_b x staffFill_b x inFactor_b (s.4.1). Levels: test model capacity (jobs) ÷
// jobsPerLevel; full tables capacity (levels). inFactor: the P1 input factor (last fill share of the recipe inputs; 1 for
// public rows, which have no recipe inputs). Outputs per state (consumers in brackets):
//   schoolRate  = access = RATE[e] x size(nation), the Schools institution (schools.js; no teachers or school buildings);
//                 e = Education law step (R29: nations.education mirror, else progress.eduLaw)  (P4-pop literacy, R6)
//   tradeSchool = min(2, Σ eff(trade_school))                                 (P4 apprenticeship)
//   hospCover   = min(1, Σ eff(hospital) ÷ 3)                                 (P4 deaths)
//   sanCover    = min(1, 20000 x Σ eff(sanitation_works) ÷ cityPop), cityPop = city share x people (façade cityShare
//                 once P4-pop is in, else 0.2); 0 people -> 1                 (P4 city deaths)
//   collectCap  = Σ eff(tax_offices) per state (R11)                         (P5-budget cap(s))
//   adminCap[n] = Σ eff(government_offices) x (1.4 with an Examined civil service method)   (P5 laws, campaigns)

import * as people from '../people.js';
import { accessOf, schoolState, stepSize } from './schools.js';
import { update as bureauUpdate } from '../politics/bureaucracy.js';
import { scrap } from '../finance/firms.js';

export const PLACES_PER_LEVEL = 150;
export const CHILD_SHARE = 0.22;      // stand-in: children (5-14) ÷ people until P4-pop
export const CITY_SHARE = 0.20;       // stand-in: city people ÷ people until P4-pop
export const SAN_PEOPLE = 20000;      // city people one sanitation level covers
export const HOSP_LEVELS = 3;         // hospital levels that give full cover in a state
export const TRADE_CAP = 2;
export const EXAMINED = 1.4;          // Examined civil service method: x1.4 administration capacity

/** Public building kinds (buildings.md s.9 ids). */
export const PUB = Object.freeze({ NONE: 0, SCHOOL: 1, TRADE: 2, UNIVERSITY: 3, HOSPITAL: 4, SANITATION: 5, TAX: 6, GOV: 7 });
const PUB_IDS = Object.freeze({ school: PUB.SCHOOL, trade_school: PUB.TRADE, university: PUB.UNIVERSITY, hospital: PUB.HOSPITAL,
  sanitation_works: PUB.SANITATION, tax_offices: PUB.TAX, government_offices: PUB.GOV });

const cache = new WeakMap();
/**
 * typesOf(tables) -> { pub: Uint8Array per buildings row (1 = public: true), kind: Int8Array (PUB), perLevel: F64 }
 * (cached per tables object). perLevel: test model jobsPerLevel (capacity is in jobs), full tables 1 (capacity in levels).
 */
export function typesOf(tables) {
  let t = cache.get(tables);
  if (t) return t;
  const rows = tables.buildings?.rows ?? [];
  const test = !tables.methods;
  t = { pub: new Uint8Array(rows.length), kind: new Int8Array(rows.length), perLevel: new Float64Array(rows.length).fill(1) };
  rows.forEach((r, i) => {
    if (r.public !== true) return;
    t.pub[i] = 1;
    t.kind[i] = PUB_IDS[r.id] ?? PUB.NONE;
    if (test && r.jobsPerLevel > 0) t.perLevel[i] = r.jobsPerLevel;
  });
  cache.set(tables, t);
  return t;
}

/** isPublic(tables, bd) -> the building's type row has public: true. */
export function isPublic(tables, bd) {
  const i = tables.buildings?.index?.get(bd.type);
  return i !== undefined && typesOf(tables).pub[i] === 1;
}

/** inFactorOf(bd) -> Victoria 3's shortage penalty on a public building's service: 0.5 + 0.5 x the lowest share of its recipe
 *  inputs (inFill) and of this week's materials order (runFill) that arrived; 1 with none missing (production.js MIN_THROUGHPUT:
 *  a shortage costs at most half, markets-trade.md). Pricing audit, Raymond 19 Dec 2026: materials now bought, so shortages bite. */
export function inFactorOf(bd) {
  let m = 1;
  for (const f of [bd.inFill, bd.runFill]) if (f) for (const x of f) if (typeof x === 'number' && x < m) m = x;
  return m >= 1 ? 1 : 0.5 + 0.5 * Math.max(0, m);
}

/** effOf(world, tables, b) -> effective levels of building index b (0 for a non-public building). */
export function effOf(world, tables, b) {
  const bd = world.buildings[b], ti = tables.buildings?.index?.get(bd.type);
  if (ti === undefined) return 0;
  const T = typesOf(tables);
  if (!T.pub[ti] || bd.closed || bd.mothballed) return 0;
  return (bd.capacity / T.perLevel[ti]) * bd.run * people.staffFill(world, b) * inFactorOf(bd);
}

/** sanCover(eff, cityPop) -> min(1, 20000 x eff ÷ cityPop); 0 people -> 1. Pure. */
export const sanCover = (eff, cityPop) => (cityPop > 0 ? Math.min(1, SAN_PEOPLE * eff / cityPop) : 1);

/** eduStep(world, n) -> Education law step 0..3 (nations.education mirror, R8 / R29; else the progress stand-in). */
export function eduStep(world, n) {
  const m = world.nations.education;
  return m ? m[n] : world.progress.eduLaw[n];
}

/** outputs(ctx): s.4.3, every state; adminCap per nation. */
export function outputs(ctx) {
  const { world, tables } = ctx, P = world.progress, svc = P.svc;
  const nS = world.dims.nStates, T = typesOf(tables);
  const trade = new Float64Array(nS), hosp = new Float64Array(nS), san = new Float64Array(nS);
  const tax = new Float64Array(nS);
  svc.adminCap.fill(0);
  const methods = tables.methods;
  retireSchools(ctx);                              // old school buildings (teachers) close: access is the institution's size now
  world.buildings.forEach((bd, b) => {
    const ti = tables.buildings?.index?.get(bd.type);
    if (ti === undefined || !T.pub[ti]) return;
    const e = effOf(world, tables, b), s = bd.state;
    switch (T.kind[ti]) {
      case PUB.TRADE: trade[s] += e; break;
      case PUB.HOSPITAL: hosp[s] += e; break;
      case PUB.SANITATION: san[s] += e; break;
      case PUB.TAX: tax[s] += e; break;
      case PUB.GOV: {
        const ex = methods && bd.method && /examined/i.test(bd.method) ? EXAMINED : 1;
        svc.adminCap[world.states.nation[s]] += e * ex;
        break;
      }
      default: break;                              // university: P6-research owns its research points
    }
  });
  const heads = people.stateSums(world).heads;
  const popOn = !!world.pop;
  stepSize(world, tables);                         // the Schools institution's size moves toward its level (schools.js)
  const inst = schoolState(world, tables);
  for (let s = 0; s < nS; s++) {
    const persons = heads[s] * 1000;               // heads in thousands (R1)
    svc.places[s] = 0;                             // no school places: access is the institution's size
    const nat = world.states.nation[s];
    svc.schoolRate[s] = nat < 0 ? 0 : accessOf(eduStep(world, nat), inst.size[nat]);
    svc.tradeSchool[s] = Math.min(TRADE_CAP, trade[s]);
    svc.hospCover[s] = Math.min(1, hosp[s] / HOSP_LEVELS);
    const city = (popOn ? people.cityShare(world, tables, s) : CITY_SHARE) * persons;
    svc.sanCover[s] = sanCover(san[s], city);
    svc.collectCap[s] = tax[s];
  }
  bureauUpdate(world, tables);                     // Bureaucracy: produced (the adminCap above) against used (core/politics/bureaucracy.js)
}

/** retireSchools(ctx): a school building left by an old save or the start tables closes through scrap (the labour stage lets its staff go). */
export function retireSchools(ctx) {
  const { world } = ctx;
  world.buildings.forEach((bd, b) => { if (bd.type === 'school' && !bd.closed) scrap(ctx, b); });
}
