// Scenario files: harness/scenarios/<name>.json. Plain data, read and checked here.
// {
//   "name": "skeleton_test5",            // must match the file name
//   "about": "one line",
//   "map": "test5",                      // folder under maps/; if missing, "fallbackMap" is used (with a note)
//   "fallbackMap": "fixture",            // "fixture" = tests/fixtures/map (tiny inline map)
//   "tables": "tables",                  // folder under game/ ; if it has no manifest.json, tests/fixtures/tables
//   "startYear": 1836, "years": 2,       // CLI --years overrides years
//   "seeds": [1, 2, 3],                  // CLI --seeds N overrides with 1..N
//   "switches": { "credit": true },      // handed to the sim as sim.switches (not in the world, not hashed)
//   "acts": [ { "week": 10, "kind": "build", "nation": "nation_a", "args": {} } ],  // queued into sim.inbox
//   "probe": null,                       // optional harness stand-in stages (lib/probes.js) until the core fills them
//   "repeatSeeds": 1,                    // the first N seeds are run twice; traces must be identical
//   "ledger": "phase1",                  // ledger checks: "phase1" (PHASE1_CHECKS; default without a probe) or "default"
//   "measure": { "settle": {...}, "shock": {...}, "ration": true },   // Phase 1 measures (lib/phase1.js)
//   "noTrade": true,                     // Phase 1 samples: trade sector cash starts at 0 (kept by the owners)
//   "show": ["price.settle.worst"],      // extra summary values printed per seed in the report
//   "checks": [ { "id": "ledger", "metric": "ledger.breaks", "max": 0 }, ... ]
// }
// A check is { id, metric, min?, max?, equals?, over? }. over: "each" (default, every seed must pass) or
// "mean" (the mean over seeds must pass). A metric that is null (not modelled yet) gives "n/a", not a fail.

import { readFile, access } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export const GAME_DIR = new URL('../../', import.meta.url);
export const SCENARIO_DIR = new URL('../scenarios/', import.meta.url);
export const FIXTURE_TABLES = new URL('tests/fixtures/tables/', GAME_DIR);
export const FIXTURE_MAP = new URL('tests/fixtures/map/', GAME_DIR);

const DEFAULTS = { startYear: 1836, years: 1, seeds: [1], switches: {}, acts: [], probe: null,
  repeatSeeds: 1, checks: [], tables: 'tables', fallbackMap: 'fixture' };

async function exists(url) { try { await access(url); return true; } catch { return false; } }

/** Read harness/scenarios/<name>.json (or a path / file: URL ending in .json) and fill defaults. */
export async function loadScenario(nameOrPath) {
  const url = /\.json$/i.test(String(nameOrPath))
    ? (String(nameOrPath).startsWith('file:') ? new URL(nameOrPath) : pathToFileURL(String(nameOrPath)))
    : new URL(`${nameOrPath}.json`, SCENARIO_DIR);
  let json;
  try { json = JSON.parse(await readFile(url, 'utf8')); }
  catch (e) { throw new Error(`scenario ${nameOrPath}: ${e.code === 'ENOENT' ? 'file not found' : e.message} (${url.href})`); }
  return checkScenario({ ...DEFAULTS, ...json });
}

export function checkScenario(sc) {
  const errs = [];
  if (typeof sc.name !== 'string' || !sc.name) errs.push('needs a "name"');
  if (typeof sc.map !== 'string' || !sc.map) errs.push('needs a "map"');
  if (!Number.isInteger(sc.years) || sc.years < 1) errs.push('"years" must be a whole number >= 1');
  if (!Array.isArray(sc.seeds) || !sc.seeds.length) errs.push('"seeds" must be a non-empty list');
  if (!Array.isArray(sc.acts)) errs.push('"acts" must be a list');
  for (const a of sc.acts ?? []) if (!Number.isInteger(a.week) || typeof a.kind !== 'string') errs.push(`act ${JSON.stringify(a)} needs week and kind`);
  if (!Array.isArray(sc.checks)) errs.push('"checks" must be a list');
  if (sc.ledger !== undefined && !['phase1', 'default'].includes(sc.ledger)) errs.push('"ledger" must be "phase1" or "default"');
  for (const c of sc.checks ?? []) {
    if (!c.id || !c.metric) errs.push(`check ${JSON.stringify(c)} needs id and metric`);
    if (c.min === undefined && c.max === undefined && c.equals === undefined) errs.push(`check ${c.id}: needs min, max or equals`);
    if (c.over && !['each', 'mean'].includes(c.over)) errs.push(`check ${c.id}: over must be "each" or "mean"`);
  }
  if (errs.length) throw new Error(`scenario ${sc.name ?? '?'}: ${errs.join('; ')}`);
  return sc;
}

/** Where the tables and the map come from. Missing folders fall back to the test fixtures, with notes. */
export async function resolveSources(sc) {
  const notes = [];
  let tables = new URL(sc.tables.replace(/\/?$/, '/'), GAME_DIR);
  if (!(await exists(new URL('manifest.json', tables)))) {
    notes.push(`tables "${sc.tables}" not built yet: using tests/fixtures/tables`);
    tables = FIXTURE_TABLES;
  }
  let map = new URL(`maps/${sc.map}/`, GAME_DIR);
  if (!(await exists(new URL('manifest.json', map)))) {
    if (sc.fallbackMap !== 'fixture') throw new Error(`map maps/${sc.map} not found and no fixture fallback`);
    notes.push(`map "maps/${sc.map}" not there yet: using tests/fixtures/map`);
    map = FIXTURE_MAP;
  }
  const rel = (u) => decodeURIComponent(u.pathname).replace(decodeURIComponent(GAME_DIR.pathname), '').replace(/\/$/, '');
  return { sources: [tables, map], notes, used: { tables: rel(tables), map: rel(map) } };
}
