// Harness package: determinism, ledger stop, golden traces, checks, metrics.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadTables } from '../data/load.js';
import { STAGES } from '../core/tick.js';
import { loadScenario, checkScenario, resolveSources, SCENARIO_DIR } from '../harness/lib/scenario.js';
import { runSeed, traceDiff } from '../harness/lib/runner.js';
import { runScenario } from '../harness/lib/harness.js';
import { evaluateChecks } from '../harness/lib/report.js';
import { withProbe } from '../harness/lib/probes.js';
import { priceGap, longPriceFall, bustEpisodes, gapsBetween, bustPeaks, continentCrises,
  realWageChange, divergence } from '../harness/lib/metrics.js';

const base = (over = {}) => checkScenario({ name: 't', fixture: 'chain', tables: 'tables',
  startYear: 1836, years: 2, seeds: [1], switches: {}, acts: [], probe: null, repeatSeeds: 0, checks: [], ...over });

test('scenario sources separate game maps from unit fixtures', async () => {
  for (const map of ['earth1836', 'aurelith']) {
    const sc = base({ fixture: undefined, map, tables: 'data/tables' });
    const { used } = await resolveSources(sc);
    assert.deepEqual(used, { tables: 'data/tables', map: 'data/' + map });
  }
  assert.throws(() => base({ map: 'aurelith' }), /one supported map/);
  assert.throws(() => base({ fixture: undefined, map: 'unknown' }), /one supported map/);
});

async function load(sc) {
  const { sources } = await resolveSources(sc);
  return loadTables(sources);
}

test('determinism: same seed twice gives the identical yearly trace; another seed differs', async () => {
  const sc = base({ probe: 'rng-walk', years: 3 });
  const { tables, hash } = await load(sc);
  const a = runSeed({ scenario: sc, tables, tablesHash: hash, seed: 7 });
  const b = runSeed({ scenario: sc, tables, tablesHash: hash, seed: 7 });
  const c = runSeed({ scenario: sc, tables, tablesHash: hash, seed: 8 });
  assert.equal(a.error, null);
  assert.deepEqual(a.trace.map((t) => t.year), [1836, 1837, 1838]);
  assert.deepEqual(a.trace, b.trace);
  assert.equal(traceDiff(a.trace, b.trace), null);
  assert.equal(traceDiff(a.trace, c.trace).year, 1836);
  // the empty core skeleton is deterministic too
  const s1 = runSeed({ scenario: base(), tables, tablesHash: hash, seed: 1 });
  const s2 = runSeed({ scenario: base(), tables, tablesHash: hash, seed: 1 });
  assert.deepEqual(s1.trace, s2.trace);
});

test('a ledger break stops the run and records the week and holder', async () => {
  const sc = base({ probe: 'leak-after-year-1' });
  const { tables, hash } = await load(sc);
  const r = runSeed({ scenario: sc, tables, tablesHash: hash, seed: 1 });
  assert.equal(r.summary['ledger.breaks'], 1);
  assert.equal(r.summary['run.completed'], false);
  assert.equal(r.firstBreak.week, 52);
  assert.match(r.firstBreak.holder, /^state:\S+ good:\S+$/);
  assert.match(r.error, /ledger break \[goods\] week 52/);
  assert.equal(r.trace.length, 1);
});

test('scripted acts are queued into the inbox in week order', async () => {
  const sc = base({ years: 1, acts: [{ week: 5, kind: 'test_act_b' }, { week: 3, kind: 'test_act_a', nation: 'x' }] });
  const { tables, hash } = await load(sc);
  const seen = [];
  // runSeed uses the core's COMMAND_HANDLERS; unknown kinds become alerts with the week stamped
  const r = runSeed({ scenario: sc, tables, tablesHash: hash, seed: 1, stages: [{ id: 'spy', cadence: 'weekly',
    run(ctx) { for (const a of ctx.world.alerts) if (!seen.includes(a.command)) seen.push(a.command, a.week); } }] });
  assert.equal(r.error, null);
  assert.deepEqual(seen, ['test_act_a', 3, 'test_act_b', 5]);
});

test('golden traces: record, match, detect a change and a tables change', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lon-golden-'));
  const goldenDir = pathToFileURL(dir + '/');
  try {
    const sc = base({ name: 'golden_t', probe: 'rng-walk', seeds: [1, 2], repeatSeeds: 1,
      checks: [{ id: 'golden', metric: 'golden.matches', equals: true },
        { id: 'det', metric: 'determinism.repeatMatches', equals: true }] });
    const none = await runScenario(sc, { goldenDir });
    assert.equal(none.checks[0].status, 'fail'); // no golden file is a fail, not a silent n/a
    assert.match(none.golden['1'].note, /no golden trace file/);
    const rec = await runScenario(sc, { goldenDir, record: true });
    assert.equal(rec.pass, true);
    const again = await runScenario(sc, { goldenDir });
    assert.equal(again.pass, true, again.text);
    assert.equal(again.checks[0].status, 'pass');
    assert.equal(again.checks[1].status, 'pass');
    // a changed rule (different stages) must show up as a golden difference
    const changed = withProbe(STAGES, 'rng-walk').map((s) => s.id === 'households'
      ? { ...s, run(ctx) { s.run(ctx); ctx.world.markets.price[0] *= 1.0001; } } : s);
    const diff = await runScenario(sc, { goldenDir, stages: changed });
    assert.equal(diff.pass, false);
    assert.match(diff.golden['1'].note, /differs from 1836/);
    assert.match(diff.text, /\[FAIL\] golden/);
    // fewer years than recorded still compares the common years
    const short = await runScenario(sc, { goldenDir, years: 1 });
    assert.equal(short.golden['1'].matches, true);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('checks: each / mean, min / max / equals, n/a for metrics not modelled', () => {
  const results = [{ seed: '1', summary: { a: 1, b: null, c: true } }, { seed: '2', summary: { a: 3, b: null, c: true } }];
  const out = evaluateChecks([
    { id: 'a-each', metric: 'a', max: 2 }, { id: 'a-mean', metric: 'a', max: 2, over: 'mean' },
    { id: 'b', metric: 'b', min: 0 }, { id: 'c', metric: 'c', equals: true }, { id: 'missing', metric: 'zzz', max: 1 },
  ], results);
  assert.deepEqual(out.map((c) => c.status), ['fail', 'pass', 'n/a', 'pass', 'n/a']);
});

test('metrics: ported measures', () => {
  assert.equal(priceGap([10, 15, 12]), 0.5);
  assert.equal(priceGap([10]), null);
  // index falls from 1.0 to 0.7 over 20 years: biggest 15-year fall of the 3-year average
  const idx = Array.from({ length: 20 }, (_, i) => 1 - 0.3 * i / 19);
  const f = longPriceFall(idx);
  assert.ok(f > 0.24 && f < 0.3, String(f));
  assert.equal(longPriceFall(idx.slice(0, 10)), null);
  assert.equal(longPriceFall(Array(20).fill(1)), 0);
  const eps = bustEpisodes([{ t: 1840.2, nation: 'a' }, { t: 1841.9, nation: 'b' }, { t: 1850, nation: 'a' }]);
  assert.equal(eps.length, 2);
  assert.equal(eps[0].nations.size, 2);
  assert.deepEqual(gapsBetween(eps).map((x) => +x.toFixed(1)), [9.8]);
  assert.deepEqual(bustPeaks(eps, { a: { 1840: 0.05, 1842: 0.14 }, b: { 1841: 0.09, 1851: 0.2 } }), [0.14, 0.2]);
  const cr = continentCrises([{ t: 1857.1, holder: 'b1', deposits: 30 }, { t: 1857.6, holder: 'b2', deposits: 15 },
    { t: 1857.7, holder: 'b2', deposits: 15 }, { t: 1870, holder: 'b3', deposits: 20 }], 100);
  assert.equal(cr.length, 1);
  assert.equal(cr[0].start, 1857.1);
  assert.equal(cr[0].share, 0.45);
  assert.ok(Math.abs(realWageChange({ 1848: 1, 1850: 1, 1897: 1.5, 1900: 1.5 }) - 0.5) < 1e-12);
  assert.equal(divergence([2, 5, 10]), 5);
});

test('every scenario file is valid and its checks name known metrics', async () => {
  const names = (await readdir(SCENARIO_DIR)).filter((f) => f.endsWith('.json'));
  assert.ok(names.length >= 2);
  const known = /^(ledger\.breaks|run\.completed|determinism\.repeatMatches|golden\.matches|weeks\.run|tick\.|price\.|stocks\.|unemployment\.|shock\.|ration\.)/;
  for (const f of names) {
    const sc = await loadScenario(f.slice(0, -5));
    assert.equal(sc.name, f.slice(0, -5), `${f}: name must match the file name`);
    for (const c of sc.checks) assert.match(c.metric, known, `${f}: ${c.id}`);
  }
});
