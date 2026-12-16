// Phase 0 foundations smoke test: rng, hash, table loading, world, tick order, ledger.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { createRng, restoreRng } from '../core/rng.js';
import { hashText } from '../core/hash.js';
import { loadTables } from '../data/load.js';
import { hashWorld, dateOf, at } from '../core/state.js';
import { STAGES, createSim, runWeek } from '../core/tick.js';
import { createLedger, LedgerError } from '../core/ledger.js';

const FIX = new URL('./fixtures/', import.meta.url);
const SOURCES = [new URL('tables/', FIX), new URL('map/', FIX)];

test('hashText is FNV-1a 64', () => {
  assert.equal(hashText(''), 'cbf29ce484222325');
  assert.equal(hashText('a'), 'af63dc4c8601ec8c');
  assert.equal(hashText('foobar'), '85944171f73967e8');
});

test('rng: same seed same numbers, streams independent, state round-trips', () => {
  const a = createRng(42), b = createRng(42);
  const xs = Array.from({ length: 5 }, () => a.stream('harvest').next());
  b.stream('traders').next(); // drawing from another stream must not shift harvest
  assert.deepEqual(Array.from({ length: 5 }, () => b.stream('harvest').next()), xs);
  for (const x of xs) assert.ok(x >= 0 && x < 1);
  assert.notDeepEqual(createRng(43).stream('harvest').next(), xs[0]);

  const saved = JSON.parse(JSON.stringify(a.getState()));
  const c = restoreRng(saved);
  assert.equal(c.stream('harvest').next(), a.stream('harvest').next());
});

test('tables load with ids, index and a stable hash', async () => {
  const one = await loadTables(SOURCES);
  const two = await loadTables(SOURCES);
  assert.equal(one.hash, two.hash);
  assert.match(one.hash, /^[0-9a-f]{16}$/);
  assert.equal(one.tables.goods.index.get('coal'), 1);
  assert.ok(Object.isFrozen(one.tables.goods.rows[0]));
  await assert.rejects(loadTables(SOURCES, { check: () => ['bad table'] }), /bad table/);
});

test('calendar: 52 weeks, 12 months of 4-4-5', () => {
  let monthEnds = 0;
  for (let w = 0; w < 52; w++) if (dateOf(w).monthEnd) monthEnds++;
  assert.equal(monthEnds, 12);
  assert.deepEqual([dateOf(0).month, dateOf(12).month, dateOf(51).month, dateOf(52).year], [0, 2, 11, 1837]);
});

test('tick: stages in fixed order, monthly stages on month end, deterministic, ledger holds', async () => {
  assert.deepEqual(STAGES.map((s) => s.id),
    ['production', 'labour', 'freight', 'clearing', 'households', 'finance', 'investment', 'population', 'politics', 'ai']);

  const { tables, hash } = await loadTables(SOURCES);
  // A test stage that uses a seeded stream and books goods properly (made -> stocks).
  const produce = { id: 'production', cadence: 'weekly', run(ctx) {
    const r = ctx.rng.stream('harvest');
    const i = at(ctx.world, 0, 0);
    const q = r.range(5, 10);
    ctx.world.flows.made[i] += q;
    ctx.world.stocks.qty[i] += q;
    ctx.reason({ kind: 'harvest', actor: { type: 'state', id: 'state_1' }, act: 'harvest', amount: q, because: [] });
  } };
  let monthly = 0;
  const stages = STAGES.map((s) => s.id === 'production' ? produce
    : s.id === 'population' ? { ...s, run: () => monthly++ } : s);

  const run = () => {
    const sim = createSim({ tables, tablesHash: hash, seed: 7 });
    const ledger = createLedger();
    let reasons = 0;
    // count the test stage's harvest records (the labour stage adds its own wage / needs records, P4-labour)
    for (let w = 0; w < 52; w++) reasons += runWeek(sim, { stages, ledger }).reasons.filter((r) => r.kind === 'harvest').length;
    return { h: hashWorld(sim.world), reasons, week: sim.world.week };
  };
  const r1 = run(), r2 = run();
  assert.equal(r1.h, r2.h);
  assert.equal(r1.reasons, 52);
  assert.equal(r1.week, 52);
  assert.equal(monthly, 24); // 12 month ends x 2 runs

  // A stage that creates goods from nothing must break the ledger.
  const leak = { id: 'production', cadence: 'weekly', run(ctx) { ctx.world.stocks.qty[0] += 1; } };
  const sim = createSim({ tables, tablesHash: hash, seed: 7 });
  assert.throws(() => runWeek(sim, { stages: [leak], ledger: createLedger() }),
    (e) => e instanceof LedgerError && /state:state_1 good:grain/.test(e.message));

  // Unknown commands become alerts.
  sim.inbox.push({ kind: 'noSuchCommand' });
  runWeek(sim, { stages: [] });
  assert.equal(sim.world.alerts[0].kind, 'command-unknown');
});

test('core has no Math.random and no DOM', async () => {
  const dir = new URL('../core/', import.meta.url);
  for (const f of await readdir(dir)) {
    if (!f.endsWith('.js')) continue;
    const src = (await readFile(new URL(f, dir), 'utf8')).replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(src, /Math\.random|\bdocument\.|\bwindow\./, f);
  }
});
