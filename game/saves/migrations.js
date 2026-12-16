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

export const SAVE_VERSION = 1;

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
