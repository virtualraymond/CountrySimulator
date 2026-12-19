// Save migrations: the chain that carries an old save forward to the current SAVE_VERSION.
//
// PATTERN (build_plan 6.4; kept forever, never edited after a release):
//   1. A change to the shape of the world state (a new field, a renamed field, a new axis) bumps
//      SAVE_VERSION by one here and STATE_SHAPE_VERSION in core/state.js, in the same change.
//   2. Add MIGRATIONS[n] (n = the old version) as a pure function that turns a save-version-n
//      envelope into a save-version-(n+1) envelope:
//          MIGRATIONS[1] = (env, tables) => {
//            const nCells = env.state.dims.nStates * env.state.dims.nGoods;
//            env.state.stocks.reserved = new Float64Array(nCells);   // new field: fill from tables / zero
//            env.state.shapeVersion = 2;
//            return env;
//          };
//      It gets the envelope already decoded (typed arrays are real typed arrays) and the CURRENT tables.
//      Fill new fields from the tables or with neutral values; never read the random streams.
//   3. Add a golden save of the old version to tests/golden/ (Phase 0 has none: version 1 is the first).
//   4. Never delete or rewrite a released migration; fix mistakes with a new one.
//
// The chain is run by migrate() for n = env.saveVersion .. SAVE_VERSION - 1.

import { N_LINE } from '../core/fiscal/consts.js';

export const SAVE_VERSION = 1;

/**
 * restrideLines(world) -> names re-strided. V3WAY-17DEC s.1: the budget has 19 lines (11, 13, 15: food guarantees and export
 * subsidies, then politics and buy-out, then fares, bank rescues and licences). A save made with 11, 13, 15 or 18 has every nNations x 11 (13, 15, 18) array short of the stride;
 * each is copied into the new stride, the new lines at 0. Arrays already at the new length are left alone.
 */
export function restrideLines(world) {
  const nN = world.dims?.nNations;
  if (!(nN > 0)) return [];
  const done = [];
  const fix = (obj, key, name) => {
    const a = obj?.[key];
    if (!ArrayBuffer.isView(a) || a.length === nN * N_LINE) return;
    const old = [11, 13, 15, 18].find((o) => o < N_LINE && a.length === nN * o);
    if (!old) return;
    const b = new a.constructor(nN * N_LINE);
    for (let n = 0; n < nN; n++) for (let l = 0; l < old; l++) b[n * N_LINE + l] = a[n * old + l];
    obj[key] = b; done.push(name);
  };
  fix(world.fiscal, 'level', 'fiscal.level'); fix(world.fiscal, 'need', 'fiscal.need'); fix(world.fiscal, 'spendTotal', 'fiscal.spendTotal');
  fix(world.flows, 'spendWeek', 'flows.spendWeek');
  return done;
}

/** MIGRATIONS[n]: (envelope at version n, tables) -> envelope at version n + 1. Empty at v2 release. */
export const MIGRATIONS = Object.freeze([]);

export class SaveError extends Error {
  constructor(message, code) { super(message); this.name = 'SaveError'; this.code = code; }
}

/**
 * migrate(env, tables, { migrations, target }) -> { env, notes }
 * env must be decoded. Refuses a save newer than target; refuses a gap in the chain.
 */
export function migrate(env, tables, { migrations = MIGRATIONS, target = SAVE_VERSION } = {}) {
  const notes = [];
  const from = env.saveVersion;
  if (!Number.isInteger(from) || from < 0) throw new SaveError(`save version "${from}" is not valid`, 'bad-version');
  if (from > target) {
    throw new SaveError(`This save was made with a newer version of the game (save version ${from}, this game reads up to ${target}).`, 'too-new');
  }
  let cur = env;
  for (let n = from; n < target; n++) {
    const step = migrations[n];
    if (typeof step !== 'function') throw new SaveError(`no migration from save version ${n} to ${n + 1}`, 'no-migration');
    cur = step(cur, tables);
    if (!cur || typeof cur !== 'object') throw new SaveError(`migration ${n} -> ${n + 1} returned nothing`, 'bad-migration');
    cur.saveVersion = n + 1;
    notes.push({ kind: 'save-migrated', from: n, to: n + 1 });
  }
  return { env: cur, notes };
}

// ---- Sections added after a save was made (REVIEW-W2 item 6).
// The chain above covers shape changes that bump SAVE_VERSION. Between version bumps (all of v2 development so far)
// later phases added world sections and fields without a bump, so an older save lacks them (e.g. states.fertility,
// P8-start s.7) and used to fail the shape check as "damaged". fillMissing fills every section and every field of a
// section that the save does not have with the value a NEW GAME on the same tables (the same map) has, built with the
// save's own seed and start year and the save's createSim options (see newGameFlags). Fields the save has are never
// touched, so a current save loads bit for bit as before. Only one level deep: a field that is itself an object is
// filled whole when missing, never merged (records keyed by id must not gain new-game entries).

// What a save-version-1 world had from the first release (Phase 0 createWorld, commit 72774e2). These were never
// "added later": a save without one of them is damaged, and is refused rather than filled.
export const BASE_SECTIONS = Object.freeze(['shapeVersion', 'startYear', 'week', 'dims', 'continent', 'alerts', 'states',
  'nations', 'markets', 'stocks', 'flows', 'banks', 'firms', 'buildings', 'households']);
export const BASE_FIELDS = Object.freeze(['states.nation', 'nations.treasury', 'markets.price', 'markets.lastPrice',
  'markets.supply', 'markets.demand', 'markets.fill', 'stocks.qty', 'stocks.inTransit', 'flows.made', 'flows.used']);

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && !ArrayBuffer.isView(v);

/**
 * newGameFlags(world) -> createSim options the save was made with. A section that only exists when an option is on
 * marks it: finance (world.fin), fiscal (world.fiscal, with finance), pop (world.pop.on; no pop section = on). Absent
 * markers mean the option was off, so a switched-off subsystem is never switched on by a load.
 */
export function newGameFlags(world) {
  const finance = !!world.fin;
  return { finance, fiscal: finance && !!world.fiscal, pop: world.pop ? world.pop.on !== 0 : true };
}

/**
 * fillMissing(world, fresh) -> paths filled ('section' or 'section.field'). Mutates world (a decoded copy).
 * fresh: a new game's world on the same tables (same dims). Sections that are not plain objects (lists, numbers) are
 * filled only when missing. A missing BASE_SECTIONS / BASE_FIELDS entry throws SaveError 'damaged' (never filled).
 */
export function fillMissing(world, fresh) {
  for (const sec of BASE_SECTIONS) if (world[sec] === undefined) throw new SaveError(`This save is damaged: ${sec} is missing.`, 'damaged');
  for (const path of BASE_FIELDS) {
    const [sec, k] = path.split('.');
    if (world[sec]?.[k] === undefined) throw new SaveError(`This save is damaged: ${path} is missing.`, 'damaged');
  }
  const filled = restrideLines(world).map((x) => `restride:${x}`);
  for (const [sec, val] of Object.entries(fresh)) {
    if (val === undefined) continue;
    if (!(sec in world) || world[sec] === undefined) { world[sec] = val; filled.push(sec); continue; }
    if (!isPlain(val) || !isPlain(world[sec])) continue;
    for (const [k, v] of Object.entries(val)) {
      if (v === undefined || (k in world[sec] && world[sec][k] !== undefined)) continue;
      world[sec][k] = v;
      filled.push(`${sec}.${k}`);
    }
  }
  return filled;
}
