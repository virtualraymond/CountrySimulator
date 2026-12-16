// Progress state (P6-paths spec s.3, Reconcile R9-R13, R19, R28): world.progress, world.verdict and the trigger part of
// world.events (the card store itself is core/events/cards.js, created by createWorld). Plain data, typed arrays, saved.
// No STATE_SHAPE_VERSION bump (R19). R11: no `fund`, no `spentCum`; `svc.collectCap` is per state (P5-budget reads it).
// R10: player and difficulty live in world.setup (progress_setup writes them).

import { listServices } from '../state.js';

/** First and last scored years (verdict.md): the Verdict closes at the end of 1900. */
export const END_YEAR = 1900;
/** Feed fields (s.2.1) that a scenario may pin (feeds.weekly leaves a pinned nation's value alone). */
export const FEED_FIELDS = Object.freeze(['unemp', 'unrest', 'literacy', 'pop', 'workers', 'wkInc', 'inc', 'spendWeek',
  'famineShare', 'greatWorks']);
/** Score fields of world.verdict (F64 nN each). */
export const SCORE_FIELDS = Object.freeze(['share', 'standing', 'wRise', 'weight', 'r', 'pLevel', 'pRise', 'pros', 'g',
  'growth', 'wRatio', 'wLevel', 'welfare', 'tree', 'lit', 'knowledge', 'stability', 'goalPts', 'workPts', 'destiny', 'total']);

/** eventIds(tables) -> event ids in table order (events.json); the test model has no events table: the registry order. */
export function eventIds(tables, registryIds) {
  return tables.events ? tables.events.rows.map((r) => r.id) : [...registryIds];
}

/** nUnits(world) -> length of the per-event unit axis (state index for state-scope events, nation index for nation-scope). */
export const nUnits = (world) => Math.max(world.dims.nStates, world.dims.nNations);

/** yearsOf(startYear) -> Y = max(1, 1900 - startYear + 1) verdict history slots (slot = year - startYear). */
export const yearsOf = (startYear) => Math.max(1, END_YEAR - startYear + 1);

/**
 * initProgress(world, tables, registryIds): createSim, after pop.init (specs/INDEX.md s.2). Creates world.progress,
 * world.verdict and the trigger arrays of world.events (s.3). registryIds: event ids with a trigger (triggers.js).
 */
export function initProgress(world, tables, registryIds = []) {
  const { nStates: nS, nNations: nN, nGoods: nG } = world.dims;
  const nSv = listServices(tables).length;
  const f64 = (k = nN) => new Float64Array(k);
  const nRows = tables.nations.rows;

  const archetype = new Int8Array(nN).fill(-1);
  const eduLaw = new Int8Array(nN).fill(1);
  nRows.forEach((r, n) => {
    if (r.archetype != null) {
      const i = tables.archetypes ? tables.archetypes.index.get(r.archetype) : -1;
      archetype[n] = i === undefined ? -1 : i;
    }
    if (Number.isInteger(r.eduLaw)) eduLaw[n] = r.eduLaw;
  });
  const pin = {};
  for (const k of FEED_FIELDS) pin[k] = new Uint8Array(nN);
  const lit0 = new Float64Array(nN);
  nRows.forEach((r, n) => { lit0[n] = typeof r.literacy === 'number' ? r.literacy : 0.30; });
  const lastOwner = Int32Array.from(world.states.nation);

  world.progress = {
    archetype,                                   // archetypes row index (-1: no goals)
    fork: new Int8Array(nN).fill(-1),            // -1 none, 0 set A, 1 set B
    forkWeek: new Int32Array(nN).fill(-1),
    feed: {                                      // s.2.1: copied weekly from P4 / P5 / P7 fields (stand-ins when absent)
      unemp: f64(), unrest: f64(), literacy: lit0, pop: f64(), workers: f64(), wkInc: f64(), inc: f64(),
      spendWeek: f64(), famineShare: f64(), greatWorks: f64(),
      regimeFell: new Uint8Array(nN), regimeHow: new Int8Array(nN),
    },
    pin,                                         // pinned feed values (scenarios): U8 nN per field
    spendRing: f64(nN * 13), spendWeeks: 0, spend13: f64(),
    eduLaw,                                      // stand-in for the Education law (R29: nations.education when present)
    svc: {                                       // s.4.3 outputs, per state (R11: collectCap per state)
      places: f64(nS), schoolRate: f64(nS), tradeSchool: f64(nS), hospCover: f64(nS), sanCover: f64(nS).fill(1),
      collectCap: f64(nS), adminCap: f64(),
    },
    defSeen: 0,                                  // credit.defaults entries already scanned
    restlessUntil: new Int32Array(nN).fill(-1),
    commissionUntil: new Int32Array(nN).fill(-1),
    commissionPaid: f64(), commissionTariff: f64(), commissionMonth: f64(),
    danger: new Uint8Array(nN),                  // regime-danger alert state (alert on change)
    marks: f64(),                                // Stability points lost (never expire)
    markLog: [],                                 // { nation, week, year, kind, pts }
    yearAcc: { unemp: f64(), unrest: f64(), famineMax: f64(), weeks: 0 },
    lastOwner,
    over: null,                                  // { week, nation, kind: 'verdict' | 'receivership' | 'collapse' }
    scored: 0,
  };

  const Y = yearsOf(world.startYear);
  const sc = {};
  for (const k of SCORE_FIELDS) sc[k] = f64();
  world.verdict = {
    years: Y, nSv,
    rec: new Uint8Array(Y),                      // 1 = year slot recorded
    va: f64(Y * nN), inc: f64(Y * nN), wkInc: f64(Y * nN), workers: f64(Y * nN), pop: f64(Y * nN), unemp: f64(Y * nN),
    weeks: f64(Y * nN),
    gp: f64(Y * nN * nG), made: f64(Y * nN * nG), pmed: f64(Y * nG), svcSold: f64(Y * nN * nSv),
    acc: { va: f64(), inc: f64(), wkInc: f64(), workers: f64(), pop: f64(), stateP: f64(nS * nG), gp: f64(nN * nG),
      made: f64(nN * nG), svcSold: f64(nN * nSv), weeks: 0 },
    ...sc,
    rank: new Int8Array(nN), grade: new Int8Array(nN), goal: f64(nN * 3),
    final: 0, endLine: '',
  };

  const E = world.events;
  const ids = eventIds(tables, registryIds), nE = ids.length, nU = nUnits(world);
  E.ids = ids;
  E.hold = new Int16Array(nE * nU);
  E.last = new Int32Array(nE * nU).fill(-1e6);
  E.stage = new Int8Array(nE * nU);
  E.endHold = new Int16Array(nE * nU);
  E.goldRing = f64(nN * 13);
  const gold = world.banks?.gold;
  if (gold) for (let n = 0; n < nN; n++) E.goldRing.fill(gold[n], n * 13, n * 13 + 13);
}
