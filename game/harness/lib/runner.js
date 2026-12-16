// Runs one scenario seed on the real core: createSim -> runWeek x (52 * years) with ledger checks on.
// Stops at the first ledger break (records week and holder). Records a golden trace entry per year.

import { createSim, runWeek, STAGES } from '../../core/tick.js';
import { createLedger, LedgerError } from '../../core/ledger.js';
import { hashWorld } from '../../core/state.js';
import { hashValue } from '../../core/hash.js';
import { createCollector } from './metrics.js';
import { withProbe } from './probes.js';

export const WEEKS_PER_YEAR = 52;

/** State hash for the trace: the world plus every random stream's position. */
export function traceHash(sim) {
  return hashValue({ world: hashWorld(sim.world), rng: sim.rng.getState(), inbox: sim.inbox });
}

/**
 * runSeed({ scenario, tables, tablesHash, seed, years, stages }) ->
 *   { seed, years, trace: [{ year, hash }], series, summary, breaks, firstBreak, error }
 * stages: optional override (tests); default = core STAGES with the scenario's probe (if any).
 */
export function runSeed({ scenario, tables, tablesHash, seed, years = scenario.years, stages }) {
  const sim = createSim({ tables, tablesHash, seed: String(seed), startYear: scenario.startYear });
  sim.switches = { ...scenario.switches };
  const useStages = stages ?? withProbe(STAGES, scenario.probe);
  const ledger = createLedger();
  const metrics = createCollector(sim);
  const acts = [...scenario.acts].sort((a, b) => a.week - b.week);
  const trace = [];
  let seq = 0, ai = 0, breaks = [], error = null;
  const weeks = years * WEEKS_PER_YEAR;
  for (let w = 0; w < weeks; w++) {
    while (ai < acts.length && acts[ai].week <= w) {
      const { kind, nation = null, args = {} } = acts[ai++];
      sim.inbox.push({ kind, nation, args, seq: seq++ });
    }
    const t0 = performance.now();
    let out;
    try { out = runWeek(sim, { stages: useStages, ledger }); }
    catch (e) {
      if (e instanceof LedgerError) { breaks = e.breaks; error = e.message; }
      else error = `week ${sim.world.week}: ${e.stack ?? e.message}`;
      break;
    }
    metrics.week({ date: out.date, ms: performance.now() - t0 });
    if (out.date.weekOfYear === WEEKS_PER_YEAR - 1) {
      metrics.yearEnd(out.date.year);
      trace.push({ year: out.date.year, hash: traceHash(sim) });
    }
  }
  const summary = metrics.summary();
  summary['ledger.breaks'] = breaks.length;
  summary['run.completed'] = error === null;
  return { seed: String(seed), years, trace, series: metrics.series, summary,
    breaks, firstBreak: breaks[0] ?? null, error };
}

/** First year where two traces differ, or null if identical over their common years. */
export function traceDiff(a, b) {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (!a[i] || !b[i]) return { year: (a[i] ?? b[i]).year, a: a[i]?.hash ?? null, b: b[i]?.hash ?? null };
    if (a[i].year !== b[i].year || a[i].hash !== b[i].hash) return { year: a[i].year, a: a[i].hash, b: b[i].hash };
  }
  return null;
}
