// fullArable(T, extra): tables whose arable slots hold exactly the start's farm levels (+ extra), for tests of the level limit.
// The map gives every arable state 1,000 levels (tools/slot-rules.js), so no start state is near its limit on its own.
import { createSim } from '../../core/tick.js';

export function fullArable(T, extra = 0) {
  const w = createSim({ tables: T, tablesHash: 'h', seed: 'full-arable', startYear: 1836 }).world;
  const used = new Float64Array(T.states.rows.length);
  for (const b of w.buildings) if (!b.plot && (b.type === 'farm' || b.type === 'potfarm')) used[b.state] += b.capacity;
  return { ...T, states: { ...T.states, rows: T.states.rows.map((r, s) => ({ ...r, slots: { ...r.slots, arable: used[s] + extra } })) } };
}
