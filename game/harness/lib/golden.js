// Golden traces: harness/golden/<scenario>.json, one hash of the state per year per seed,
// plus the key yearly series (kept for the banded comparisons of later phases).
// { scenario, tablesHash, startYear, recorded, seeds: { "<seed>": { trace: [{year, hash}], series } } }
// Compare: exact hash match per year over the years both have. No file -> fail; seeds missing in the file -> n/a.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { traceDiff } from './runner.js';

export const GOLDEN_DIR = new URL('../golden/', import.meta.url);
const fileFor = (name, dir) => new URL(`${name}.json`, dir);

export async function readGolden(name, dir = GOLDEN_DIR) {
  try { return JSON.parse(await readFile(fileFor(name, dir), 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

export async function writeGolden(name, { tablesHash, startYear, results }, dir = GOLDEN_DIR) {
  await mkdir(dir, { recursive: true });
  const seeds = {};
  for (const r of results) seeds[r.seed] = { trace: r.trace, series: r.series };
  const doc = { scenario: name, tablesHash, startYear, recorded: new Date().toISOString().slice(0, 10), seeds };
  await writeFile(fileFor(name, dir), JSON.stringify(doc, null, 1) + '\n');
  return fileFor(name, dir);
}

/**
 * compareGolden(golden, { tablesHash, result }) -> { matches: true|false|null, note }
 * false when there is no golden file; null when the seed is not recorded in it.
 */
export function compareGolden(golden, { tablesHash, result }) {
  // A missing file fails (not n/a): otherwise deleting a golden file would turn the check into a silent pass.
  if (!golden) return { matches: false, note: 'no golden trace file (run with --record)' };
  if (golden.tablesHash !== tablesHash) {
    return { matches: false, note: `tables changed (golden ${golden.tablesHash}, now ${tablesHash}); re-record with --record if intended` };
  }
  const g = golden.seeds[result.seed];
  if (!g) return { matches: null, note: `seed ${result.seed} not in golden` };
  const n = Math.min(g.trace.length, result.trace.length);
  const d = traceDiff(g.trace.slice(0, n), result.trace.slice(0, n));
  if (d) return { matches: false, note: `differs from ${d.year}: golden ${d.a}, now ${d.b}` };
  return { matches: true, note: `${n} years match` };
}
