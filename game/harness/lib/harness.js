// Orchestration: load tables + map, run every seed, repeat-run for determinism, compare/record
// golden traces, evaluate the scenario's checks. Used by run.js and the tests.

import { loadTables } from '../../data/load.js';
import { resolveSources } from './scenario.js';
import { runSeed, traceDiff } from './runner.js';
import { readGolden, writeGolden, compareGolden, GOLDEN_DIR } from './golden.js';
import { evaluateChecks, formatReport } from './report.js';

/**
 * runScenario(scenario, { seeds, years, record, goldenDir, stages }) ->
 *   { pass, text, results, checks, golden, tablesHash, notes, recordedTo }
 * seeds: list overriding scenario.seeds; years: number overriding scenario.years.
 */
export async function runScenario(scenario, { seeds, years, record = false, goldenDir = GOLDEN_DIR, stages } = {}) {
  const sc = { ...scenario, seeds: seeds ?? scenario.seeds, years: years ?? scenario.years };
  const { sources, notes, used } = await resolveSources(sc);
  notes.unshift(`sources: ${used.tables} + ${used.map}`);
  const { tables, hash: tablesHash } = await loadTables(sources);
  if (sc.probe) notes.push(`probe "${sc.probe}": harness stand-in stages, not the game's rules`);

  const results = [];
  for (const [i, seed] of sc.seeds.entries()) {
    const r = runSeed({ scenario: sc, tables, tablesHash, seed, stages });
    if (i < (sc.repeatSeeds ?? 0)) {
      const again = runSeed({ scenario: sc, tables, tablesHash, seed, stages });
      const d = traceDiff(r.trace, again.trace);
      r.summary['determinism.repeatMatches'] = d === null && r.trace.length > 0;
      if (d) notes.push(`seed ${seed} not deterministic: first differs in ${d.year}`);
    } else r.summary['determinism.repeatMatches'] = null;
    results.push(r);
  }

  let recordedTo = null;
  const golden = {};
  if (record) {
    if (results.some((r) => r.error)) throw new Error('not recording golden traces: a run stopped early');
    recordedTo = await writeGolden(sc.name, { tablesHash, startYear: sc.startYear, results }, goldenDir);
    notes.push(`golden traces recorded to ${decodeURIComponent(recordedTo.pathname)}`);
  }
  const g = await readGolden(sc.name, goldenDir);
  for (const r of results) {
    golden[r.seed] = compareGolden(g, { tablesHash, result: r });
    r.summary['golden.matches'] = golden[r.seed].matches;
  }

  const checks = evaluateChecks(sc.checks, results);
  const { text, pass } = formatReport({ scenario: sc, tablesHash, notes, results, checks, golden });
  return { pass, text, results, checks, golden, tablesHash, notes, recordedTo };
}
