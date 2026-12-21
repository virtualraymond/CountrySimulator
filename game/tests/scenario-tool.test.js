// Scenario tool (tools/scenario.js): path setter, expectations, ledger summary on one short run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePath, compileExpectation, runScenarioSpec } from '../tools/scenario.js';

test('path parser and expectation parser', () => {
  const p = parsePath('markets.price[state=t5_a0][good=grain]@7');
  assert.equal(p.at, 7);
  assert.deepEqual(p.segs, [{ name: 'markets' }, { name: 'price' }, { keys: ['state=t5_a0', 'good=grain'] }]);
  const x = compileExpectation('markets.price[t5_a0][grain] >= 1.5*base by week 14');
  assert.deepEqual(x.when, { mode: 'by', w: 14 });
  assert.equal(x.lhs, 'markets.price[t5_a0][grain]');
  assert.throws(() => compileExpectation('markets.price[t5_a0][grain] + 1'), /comparison/);
});

test('8-week run: start overrides land, stock keeps an owner, expectations judged, ledger balances', async () => {
  const r = await runScenarioSpec({ name: 't', years: 1, seed: 1, fixture: 'chain', tables: 'maps/testmodel',
    start: { set: { 'markets.price[t5_a0][grain]': 12, 'stocks.qty[t5_b4][grain]': 40, 'households.cash[t5_a2]': 1000 } },
    events: [{ week: 2, shock: { kind: 'embargo', nation: 't5_a', against: 't5_b', weeks: 4 } }],
    expect: ['markets.price[t5_a0][grain] == 12 at start', 'stocks.qty[t5_b4][grain] == 40 at start',
      'markets.price[t5_a0][grain] < 0 at week 3'] }, { years: 1 });
  assert.equal(r.error, null);
  assert.equal(r.ledger.ok, true);
  assert.deepEqual(r.expectations.map((e) => e.pass), [true, true, false]);
  assert.ok(r.notes.some((n) => n.startsWith('embargo')));
  assert.ok(Math.abs(r.ledger.money.start - (1152500 - 52500 + 1000)) < 1e-6);
});
