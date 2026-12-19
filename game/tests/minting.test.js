import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mintingWeek, MINT } from '../core/fiscal/index.js';

test('minting: the larger of V3 500 a week per state and output ÷ 1000 (capped at V3 200,000), V3 money scaled to ours', () => {
  const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
  close(MINT.PER_STATE, 17.5); close(MINT.GDP_CAP, 7000);   // 500 and 200,000 x 0.035 (grain: V3 20, ours 0.7)
  const w = { nations: { outputYear: Float64Array.from([0, 200_000, 1e12, -5]) } };
  close(mintingWeek(w, 0, 3), 52.5);
  close(mintingWeek(w, 1, 2), 200);          // output share 200 beats the floor 35
  close(mintingWeek(w, 2, 1), MINT.GDP_CAP);
  close(mintingWeek(w, 3, 4), 70);           // negative output: the floor
});
