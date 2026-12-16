#!/usr/bin/env node
// Headless harness runner.
//   node harness/run.js --scenario skeleton_test5 [--seeds N] [--years Y] [--record] [--json out.json]
//   node harness/run.js --all          (every scenario in harness/scenarios/)
//   node harness/run.js --list
// --seeds N runs seeds 1..N (default: the scenario's list). --record writes harness/golden/<scenario>.json.
// Exit code 0 = every check passed, 1 = a check failed, 2 = bad arguments or a crash.

import { readdir, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { loadScenario, SCENARIO_DIR } from './lib/scenario.js';
import { runScenario } from './lib/harness.js';

async function main() {
  const { values: a } = parseArgs({ options: {
    scenario: { type: 'string', short: 's' }, seeds: { type: 'string' }, years: { type: 'string' },
    record: { type: 'boolean', default: false }, json: { type: 'string' },
    all: { type: 'boolean', default: false }, list: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  } });
  const names = (await readdir(SCENARIO_DIR)).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();
  if (a.help || (!a.scenario && !a.all && !a.list)) {
    console.log('usage: node harness/run.js --scenario <name> [--seeds N] [--years Y] [--record] [--json file]\n' +
      '       node harness/run.js --all | --list\nscenarios: ' + names.join(', '));
    return a.help || a.list ? 0 : 2;
  }
  if (a.list) { console.log(names.join('\n')); return 0; }

  const int = (v, what) => {
    if (v === undefined) return undefined;
    const n = Number(v); if (!Number.isInteger(n) || n < 1) throw new Error(`--${what} must be a whole number >= 1`);
    return n;
  };
  const nSeeds = int(a.seeds, 'seeds'); const years = int(a.years, 'years');
  const seeds = nSeeds ? Array.from({ length: nSeeds }, (_, i) => i + 1) : undefined;

  let allPass = true; const out = [];
  for (const name of a.all ? names : [a.scenario]) {
    const sc = await loadScenario(name);
    const r = await runScenario(sc, { seeds, years, record: a.record });
    console.log(r.text + '\n');
    allPass &&= r.pass;
    out.push({ scenario: name, pass: r.pass, tablesHash: r.tablesHash, notes: r.notes, checks: r.checks,
      golden: r.golden, results: r.results.map(({ seed, trace, summary, error, firstBreak }) => ({ seed, trace, summary, error, firstBreak })) });
  }
  if (a.json) await writeFile(a.json, JSON.stringify(out, null, 1));
  return allPass ? 0 : 1;
}

main().then((code) => { process.exitCode = code; }, (e) => { console.error(`harness error: ${e.message}`); process.exitCode = 2; });
