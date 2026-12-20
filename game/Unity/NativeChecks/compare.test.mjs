import assert from 'node:assert/strict';
import {test} from 'node:test';
import {encodeTyped} from '../../saves/codec.js';
import {compare} from './compare.mjs';

test('compares all keys, ordered events and RNG words without tolerances', () => {
  compare({a:null,b:1}, {b:1,a:null}, 'save');
  assert.throws(() => compare({a:null}, {}, 'save'), /save\.a/);
  assert.throws(() => compare({}, {b:false}, 'save'), /save\.b/);
  assert.throws(() => compare([2,1], [1,2], 'alerts'), /alerts\.0/);
  assert.throws(() => compare({rng:[1]}, {rng:[2]}, 'save'), /save\.rng\.0/);
  assert.throws(() => compare({v:1}, {v:1+Number.EPSILON}, 'save'), /save\.v/);
});

test('locates signed zeros, sparse differences and changed column widths', () => {
  const x = new Float64Array(524288);
  const before = encodeTyped(x);
  x[500000] = -0;
  const after = encodeTyped(x);
  assert.ok(after.blocks);
  assert.throws(() => compare(after, before, 'cash'), /cash\[500000\]: native -0, browser 0/);
  assert.throws(() => compare(encodeTyped(new Int32Array(2)), encodeTyped(new Float64Array(1)), 'cost'), /cost\.\$ta/);
});
