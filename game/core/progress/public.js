// Public services: outputs only (P6-paths spec s.4.3; R11: P5-budget owns the run, `min(1, line level)`, and all the
// money of public buildings; this module reads bd.run as it is). Step 4 of runProgress, weekly.
//
// Effective levels eff_b = levels_b x run_b x staffFill_b x inFactor_b (s.4.1). Levels: test model capacity (jobs) ÷
// jobsPerLevel; full tables capacity (levels). inFactor: the P1 input factor (last fill share of the recipe inputs; 1 for
// public rows, which have no recipe inputs). Outputs per state (consumers in brackets):
//   schoolRate  = access = RATE[e] x size(nation), the Schools institution (schools.js; no teachers or school buildings);
//                 e = Education law step (R29: nations.education mirror, else progress.eduLaw)  (P4-pop literacy, R6)
//   tradeSchool = min(2, Σ eff(trade_school))                                 (P4 apprenticeship)
//   no hospitals or sanitation works: the Health System institution (health.js, Victoria 3) acts on deaths instead
//   collectCap  = Σ eff(tax_offices) per state (R11)                         (P5-budget cap(s))
//   adminCap[n] = Σ eff(government_offices) x its method's Bureaucracy a level (govBureaucracy: V3 10 / 50 / 65 / 100)

import * as people from '../people.js';
import { techniqueRow, techId } from '../pm.js';
import { stateAccess, stepSize } from './schools.js';
import { stepSize as workplaceStepSize } from '../politics/workplace.js';
import { SECURITY, syncSecurity } from '../politics/security.js';
import { update as bureauUpdate } from '../politics/bureaucracy.js';
import { scrap } from '../finance/firms.js';
import { stepSize as healthStepSize } from './health.js';

export const PLACES_PER_LEVEL = 150;
export const CHILD_SHARE = 0.22;      // stand-in: children (5-14) ÷ people until P4-pop
/** Building rows the institutions replaced (Victoria 3 has none): any left by an old save or the start tables close (retireOld). */
export const RETIRED = Object.freeze(['school', 'hospital', 'sanitation_works']);
export const TRADE_CAP = 2;
export const GOV_BASE_BUREAUCRACY = 10;   // production_methods/07_government.txt pm_simple_organization country_bureaucracy_add
/** govBureaucracy(tables, bd) -> Bureaucracy one staffed level of a Government offices produces: its technique's V3
 *  country_bureaucracy_add (Simple Organization 10, Horizontal Drawer Cabinets 50, Vertical Filing Cabinets 65, Switchboards 100). */
export const govBureaucracy = (tables, bd) => (bd.method && techniqueRow(tables, techId(tables, bd.method))?.bureaucracy) || GOV_BASE_BUREAUCRACY;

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
  // Labour caps run at employed heads / full jobs. At initialization run is still the plan.
  const staff = people.staffFill(world,b);
  const staffed = T.kind[ti] === PUB.GOV ? Math.min(bd.run, (bd.runPlan ?? bd.run) * staff) : bd.run * staff;
  return (bd.capacity / T.perLevel[ti]) * staffed * inFactorOf(bd);
}

/** eduStep(world, n) -> Education law step 0..4 (schools.js EDU) (nations.education mirror, R8 / R29; else the progress stand-in). */
export function eduStep(world, n) {
  const m = world.nations.education;
  return m ? m[n] : world.progress.eduLaw[n];
}

export function officeOutput(world, tables, b, effective = effOf(world,tables,b)) {
  const bd = world.buildings[b], rate = govBureaucracy(tables,bd);
  return { effective, rate, points: effective * rate, staff: people.staffFill(world,b), inputs: inFactorOf(bd), run: bd.runPlan ?? bd.run };
}

// One investment level still takes about a year. Weekly effects and
// bureaucracy are calculated once after the last daily increment.
export function advanceServices(world, tables, days) {
  stepSize(world, tables, days);
  workplaceStepSize(world, tables, days);
  healthStepSize(world, tables, days);
  for (let n = 0; n < world.dims.nNations; n++)
    for (const id of Object.keys(SECURITY)) syncSecurity(world, tables, n, id, true, days);
}

/** outputs(ctx): s.4.3, every state; adminCap per nation. */
export function outputs(ctx) {
  const { world, tables } = ctx, P = world.progress, svc = P.svc;
  const nS = world.dims.nStates, T = typesOf(tables);
  const trade = new Float64Array(nS);
  const tax = new Float64Array(nS);
  svc.adminCap.fill(0);
  const methods = tables.methods;
  retireOld(ctx);                                  // old school, hospital and sanitation buildings close: institutions replaced them
  world.buildings.forEach((bd, b) => {
    const ti = tables.buildings?.index?.get(bd.type);
    if (ti === undefined || !T.pub[ti]) return;
    const e = effOf(world, tables, b), s = bd.state;
    switch (T.kind[ti]) {
      case PUB.TRADE: trade[s] += e; break;
      case PUB.TAX: tax[s] += e; break;
      case PUB.GOV: {
        bd.admin = officeOutput(world, tables, b, e);
        svc.adminCap[world.states.nation[s]] += bd.admin.points;
        break;
      }
      default: break;                              // university: P6-research owns its research points
    }
  });
  advanceServices(world, tables, 7 - (world.institutionDays ?? 0));
  for (let s = 0; s < nS; s++) {
    svc.places[s] = 0;                             // no school places: access is the institution's size
    const nat = world.states.nation[s];
    svc.schoolRate[s] = nat < 0 ? 0 : stateAccess(world, tables, s);
    svc.tradeSchool[s] = Math.min(TRADE_CAP, trade[s]);
    svc.collectCap[s] = tax[s];
  }
  bureauUpdate(world, tables);                     // Bureaucracy: produced (the adminCap above) against used (core/politics/bureaucracy.js)
}

/** retireOld(ctx): a RETIRED building left by an old save or the start tables closes through scrap (the labour stage lets its staff go). */
export function retireOld(ctx) {
  const { world } = ctx;
  world.buildings.forEach((bd, b) => { if (RETIRED.includes(bd.type) && !bd.closed) scrap(ctx, b); });
}
