// tools/start-size.mjs (design/economy-arc.md "Start toolworks and steelworks", Raymond 18 Dec 2026): every nation's start
// toolworks, then steelworks, are trimmed to what its start buildings use at full staff, placed where that use is.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { sizeRows, apportion, perLevel, eosStart, SIZED } from '../tools/start-size.mjs';

test('apportion: shares by weight, largest remainder, never above a cap', () => {
  assert.deepEqual(apportion(5, [3, 1, 1], [4, 4, 4]), [3, 1, 1]);
  assert.deepEqual(apportion(5, [10, 0, 0], [2, 4, 4]).slice(0, 1), [2]);
  assert.equal(apportion(5, [10, 0, 0], [2, 4, 4]).reduce((a, x) => a + x, 0), 5);
  assert.deepEqual(apportion(9, [1, 1], [2, 3]), [2, 3]);   // the caps bind: no more than the levels there are
  assert.deepEqual(apportion(0, [1, 1], [2, 2]), [0, 0]);
});

test('start-size: each nation keeps just the toolworks and steelworks its start buildings use, never more than it had', async () => {
  const { tables } = await loadTables([new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)]);
  const rows0 = tables.startBuildings.rows;
  const { rows } = sizeRows(tables, rows0);
  const nationOf = (r) => tables.states.rows[tables.states.index.get(r.state)].nation;
  const nations = [...new Set(rows0.map(nationOf))];
  for (const [type, good] of SIZED) {
    for (const n of nations) {
      const had = rows0.filter((r) => r.type === type && nationOf(r) === n);
      if (!had.length) continue;
      const kept = rows.filter((r) => r.type === type && nationOf(r) === n);
      const use = rows.filter((r) => r.type !== type && nationOf(r) === n).reduce((a, r) => a + r.levels * eosStart(tables, r) * perLevel(tables, r, good, 'inputs'), 0);   // economy of scale both sides, as sizeRows
      // sizeRows's measure: levels x one level's output at the largest maker's economy of scale
      const one = Math.max(...had.map((r) => eosStart(tables, r) * perLevel(tables, r, good, 'outputs')));
      const made = kept.reduce((a, r) => a + r.levels, 0) * one;
      const hadLv = had.reduce((a, r) => a + r.levels, 0), keptLv = kept.reduce((a, r) => a + r.levels, 0);
      assert.ok(keptLv <= hadLv, `${n} ${type}: ${keptLv} levels kept of ${hadLv}`);
      if (keptLv < hadLv) {   // trimmed: covers the use, with less than one level to spare
        assert.ok(made >= use - 1e-6, `${n} ${type}: makes ${made} for a use of ${use}`);
        assert.ok(made < use + one + 1e-6, `${n} ${type}: makes ${made}, more than a level over the use ${use}`);
      }
      for (const r of kept) {   // a trimmed building keeps its share of staff
        const o = had.find((x) => x.id === r.id);
        if (Array.isArray(o.emp)) r.emp.forEach((e, i) => assert.ok(e <= o.emp[i] + 1e-6));
      }
    }
  }
  const again = sizeRows(tables, rows).rows;   // idempotent
  assert.deepEqual(again.filter((r) => SIZED.some(([t]) => t === r.type)).map((r) => [r.id, r.levels]),
    rows.filter((r) => SIZED.some(([t]) => t === r.type)).map((r) => [r.id, r.levels]));
});
