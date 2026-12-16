// P6-paths (specs/P6-paths-verdict.md s.6, s.11): the Verdict measures against verdict.md s.4's three playthroughs,
// the bands, grades and the median rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { measures, gradeOf, median } from '../core/progress/verdict.js';

const near = (a, b, eps) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b} (±${eps})`);

// verdict.md s.4.1 raw values; marks: ruinous 6, turbulent 3, reschedule 5, famine 6, charter 5 (s.7.3)
const PLAY = {
  industrial: { s0: 0.05, s: 0.09, r0: 1.40, r: 1.90, g: 1.55, wRatio: 1.35, owned: 105, literacy: 0.70,
    marks: 2 * 6 + 2 * 3, goalPts: 2 * 25 + 15 * 0.6, works: 1 },
  agrarian: { s0: 0.04, s: 0.055, r0: 1.30, r: 1.60, g: 1.45, wRatio: 1.40, owned: 87, literacy: 0.65,
    marks: 5 + 3, goalPts: 3 * 25, works: 1 },
  reformist: { s0: 0.07, s: 0.08, r0: 0.60, r: 1.05, g: 2.00, wRatio: 0.95, owned: 92, literacy: 0.72,
    marks: 6 + 5 + 6 + 2 * 3, goalPts: 3 * 25, works: 0 },
};

test('verdict.md s.4 playthroughs: totals 77.06 / 71.39 / 70.55 and the parts', () => {
  const I = measures(PLAY.industrial), A = measures(PLAY.agrarian), R = measures(PLAY.reformist);
  near(I.total, 77.06, 0.005); near(A.total, 71.39, 0.005); near(R.total, 70.55, 0.005);
  near(I.weight, 77.2, 0.05); near(A.weight, 60.7, 0.06); near(R.weight, 61.8, 0.05);
  near(I.pros, 81.0, 0.05); near(A.pros, 72.3, 0.05); near(R.pros, 67.8, 0.05);
  near(I.welfare, 69.0, 0.05); near(A.welfare, 65.7, 0.06); near(R.welfare, 75.4, 0.05);
  near(I.knowledge, 84.5, 0.06); near(A.knowledge, 62.2, 0.05); near(R.knowledge, 70.7, 0.05);
  assert.equal(I.stability, 82); assert.equal(A.stability, 92); assert.equal(R.stability, 77);
  near(I.destiny, 71.5, 1e-9); near(A.destiny, 87.5, 1e-9); near(R.destiny, 75, 1e-9);
  for (const m of [I, A, R]) assert.equal(gradeOf(m.total), 1);           // all Commended
  // the total is the weighted sum of the six
  near(I.total, 0.2 * I.weight + 0.2 * I.pros + 0.2 * I.welfare + 0.15 * I.knowledge + 0.1 * I.stability + 0.15 * I.destiny, 1e-12);
});

test('bands: Standing 2% / 4% / 8% -> 31.6 / 44.7 / 63.2; pLevel r 2.38 -> 100; growth g 1 / 2.1 / 1.6 / 0.85', () => {
  near(measures({ s: 0.02 }).standing, 31.62, 0.005);
  near(measures({ s: 0.04 }).standing, 44.72, 0.005);
  near(measures({ s: 0.08 }).standing, 63.25, 0.005);
  assert.equal(measures({ s: 0.30 }).standing, 100);
  assert.equal(measures({ r: 2.38 }).pLevel, 100);
  near(measures({ g: 1 }).growth, 20, 1e-12);
  near(measures({ g: 2.1 }).growth, 100, 1e-9);
  near(measures({ g: 1.6 }).growth, 70.68, 0.005);                        // D1: 70.7 (text says 72)
  near(measures({ g: 0.85 }).growth, 2.48, 0.005);                        // D1: 2.5 (text says 2)
  near(measures({ s: 0.1, s0: 0.1 }).wRise, 50, 1e-12);
  near(measures({ r: 1, r0: 1 }).pRise, 50, 1e-12);
});

test('Knowledge: tree 40% -> 0, 65% -> 50, 90% -> 100; literacy 0.15 -> 0, 0.90 -> 100', () => {
  near(measures({ owned: 0.40 * 124 }).tree, 0, 1e-9);
  near(measures({ owned: 0.65 * 124 }).tree, 50, 1e-9);
  near(measures({ owned: 0.90 * 124 }).tree, 100, 1e-9);
  near(measures({ literacy: 0.70 }).knowledge, 22, 1e-9);
  near(measures({ literacy: 0.30 }).knowledge, 6, 1e-9);
});

test('early end: Stability 0, total capped at 49', () => {
  const m = measures({ ...PLAY.industrial, early: true });
  assert.equal(m.stability, 0);
  assert.equal(m.total, 49);
});

test('Destiny: goal points + 12.5 per great work (max 2), capped at 100', () => {
  assert.equal(measures({ goalPts: 75, works: 3 }).destiny, 100);
  assert.equal(measures({ goalPts: 50, works: 2 }).workPts, 25);
});

test('grades and the median rule', () => {
  assert.deepEqual([80, 79.99, 65, 50, 49.9, 35, 34.9].map(gradeOf), [0, 1, 1, 2, 3, 3, 4]);
  assert.equal(median([5, 1, 9, 3, 7, 2, 8, 4, 6]), 5);                   // 9 nations: the 5th
  assert.equal(median([4, 1, 3, 2]), 2.5);                                 // even count: mean of the middle two
  assert.equal(median([]), 0);
});
