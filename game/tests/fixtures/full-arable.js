// fullArable(T, extra): tables whose arable land holds exactly the start's agricultural levels (+ extra), for tests of the
// level limit: with no free arable land left there are no peasant plot jobs either (core/map/land.js).
import { createSim } from '../../core/tick.js';
import { arableUsed } from '../../core/map/land.js';

export function fullArable(T, extra = 0) {
  const w = createSim({ tables: T, tablesHash: 'h', seed: 'full-arable', startYear: 1836 }).world;
  return { ...T, states: { ...T.states, rows: T.states.rows.map((r, s) => ({ ...r, slots: { ...r.slots, arable: arableUsed(w, s) + extra } })) } };
}
