import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mintingWeek, MINT } from '../core/fiscal/index.js';

test('minting: the larger of 500 a week per state and V3 output ÷ 1000 (capped at 200,000)', () => {
  const w = { nations: { outputYear: Float64Array.from([0, 2_000_000, 1e12, -5]) } };
  assert.equal(mintingWeek(w, 0, 3), 1500);
  assert.equal(mintingWeek(w, 1, 2), 2000);        // output share 2,000 beats the floor 1,000
  assert.equal(mintingWeek(w, 2, 1), MINT.GDP_CAP);
  assert.equal(mintingWeek(w, 3, 4), 2000);       // negative output: the floor
});
