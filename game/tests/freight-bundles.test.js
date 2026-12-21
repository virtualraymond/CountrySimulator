import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundles, addUse } from '../core/trade/freightBundles.js';

test('one redistribution may replace a two-leg trip but respects priority', () => {
  const cells = [[0,0,1,1, 1,64,1,1], [0,1,1,1, 2,128,1,1]];
  for (const priority of [0,1]) for (const final of [false,true]) {
    const { cargo } = bundles([1,1,1], cells, [1,1], b => {
      b.gain = [9,6,6][b.key];
      if (!b.key) b.priority = priority;
    }, final);
    assert.deepEqual([...cargo], final && priority ? [0,1,1] : [1,0,0]);
  }
});

test('blocked travel leaves cash free and duplicate service weights are cumulative', () => {
  const cells = [[0,0,1,1, 1,64,1,.5, 1,65,1,.5], [0,1,1,1]];
  const { cargo, bottleneck } = bundles([10,10], cells, [5,0], (b, resource) => {
    b.gain = 2-b.key;
    addUse(b, resource('cash', 6), 1);
  });
  assert.deepEqual([...cargo], [0,5]);
  assert.equal(bottleneck[0], 1);
});

test('diagnostic separates standalone from joint expansion and consumes shared lots once', () => {
  const cells = [[0,0,1,1, 1,64,1,1], [0,1,1,1]];
  const gaps = bundles([96,96], cells, [0,66], (b, resource) => {
    b.gain = 2-b.key;
    b.stock = resource('stock', 94);
    b.paid = b.key ? 0 : 2;
    b.eligible = true;
  }, false, true);
  assert.equal(gaps.reduce((q,g) => q + g.cargo, 0), 96);
  assert.equal(gaps.filter(g => g.missing.size === 1).reduce((q,g) => q + g.cargo, 0), 66);
  assert.equal(gaps.at(-1).cargo, 30);
  assert.equal(gaps.at(-1).additionalBudget, 60);
});
