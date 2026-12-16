// Scenario-tool plug-ins (specs/INDEX.md s.3, R27). Each package registers its own change-block keys, pseudo paths,
// ledger checks and axes here from its own file tools/scenario-keys/<pkg>.js (imported by tools/scenario.js), so no
// package edits tools/scenario.js itself.
//
// registerScenarioKeys(pkg, {
//   keys:   { <name>: (run, value, where) => void }   change-block keys ("start" and events). Applied after `set` and
//                                                      before `commands`, in plug-in import order, then key order.
//   pseudo: [{ re: RegExp, read: (run, match) => number | string | undefined }]   read-only paths (print / expect)
//   checks: [ledger check, ...]                        added to the ledger set "all"
//   axes:   (tables) => ({ <axis>: [ids] })            extra bracket axes (dense row order of the array)
//   afterStart: (run) => void                          after the start block (e.g. research.refresh)
// })
// run = { sim: { tables, world, rng, inbox }, ax, notes: [], api: { setPath, applyCommand, resolve, parsePath, idOf } }.
// A key handler changes the world only through the game's own functions (commands, stock helpers, pay / bankOp
// paths); the tool counts money and goods it adds as injected (applyBlock).

export const PLUGINS = [];

export function registerScenarioKeys(pkg, spec = {}) {
  const { keys = {}, pseudo = [], checks = [], axes = null, afterStart = null } = spec;
  for (const p of PLUGINS) {
    for (const k of Object.keys(keys)) if (k in p.keys) throw new Error(`scenario key "${k}" registered by ${p.pkg} and ${pkg}`);
  }
  PLUGINS.push({ pkg, keys, pseudo, checks, axes, afterStart });
}

/** pluginKeys() -> Map name -> { pkg, fn } of every registered change-block key. */
export function pluginKeys() {
  const m = new Map();
  for (const p of PLUGINS) for (const [k, fn] of Object.entries(p.keys)) m.set(k, { pkg: p.pkg, fn });
  return m;
}
