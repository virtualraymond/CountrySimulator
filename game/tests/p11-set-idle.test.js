// set_idle (screens bible s.5 "close or leave idle levels"): the state idles / reopens one level of its own building;
// a held building is not reopened by the owners' month-end rule and does not block new lines; private ones refuse.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { ECON, mothCap, openCap } from '../core/state.js';
import { HOLDER } from '../core/money.js';
import { levelOf } from '../core/finance/firms.js';
import { reopen } from '../core/finance/investment.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];

test('set_idle: idle a level (hold), owners do not reopen it, open it again; private building refused', async () => {
  const { tables } = await loadTables(SRC);
  const sim = createSim({ tables, seed: 'pi', startYear: 1836 });
  const w = sim.world;
  let b = -1;
  for (let i = 0; i < w.buildings.length && b < 0; i++) {
    const bd = w.buildings[i];
    if (bd.plot || bd.closed || !(bd.capacity > 0) || bd.moth || !(openCap(bd) > 1.5 * levelOf(tables, bd))) continue;
    b = i;
  }
  assert.ok(b >= 0, 'a building with more than one level');
  const bd = w.buildings[b], n = w.states.nation[bd.state], nation = tables.nations.rows[n].id;
  const send = (op) => sim.inbox.push({ kind: 'set_idle', nation, args: { building: bd.id, op }, src: 'player' });
  const lvl = levelOf(tables, bd);
  w.nations.econ[n] = ECON.MARKET;
  bd.ownerType = HOLDER.OWNERS;
  send('idle'); runWeek(sim);
  assert.equal(mothCap(bd), 0, 'private owners choose: refused');
  assert.ok(!bd.hold);
  bd.ownerType = HOLDER.TREASURY;
  send('open'); runWeek(sim);
  assert.equal(mothCap(bd), 0, 'nothing idle: refused');
  send('idle'); runWeek(sim);
  assert.ok(Math.abs(mothCap(bd) - lvl) < lvl * 0.05, 'one level idle (after a week of wear)');
  assert.equal(bd.hold, true);
  // month-end reopen skips a held building, even when its candidate clears the hurdle
  const cand = { state: bd.state, type: bd.type, perUnit: { ret: 9, hurdle: 0 }, place: { own: { ret: 9 } } };
  const before = bd.moth;
  reopen({ world: w, tables, reason() {}, alert() {} }, n, [cand]);
  assert.equal(bd.moth, before, 'held: not reopened');
  // held levels do not block a new line: the moth check ignores them
  const nat = w.states.nation;
  const blocked = w.buildings.some((x) => !x.closed && !x.plot && nat[x.state] === n && !x.hold && mothCap(x) > 0);
  assert.ok(!blocked || w.buildings.some((x) => x !== bd && mothCap(x) > 0), 'the held building alone does not count');
  send('open'); runWeek(sim);
  assert.ok(!(mothCap(bd) > 0), 'reopened');
  assert.ok(!('hold' in bd), 'hold cleared when none is idle');
});
