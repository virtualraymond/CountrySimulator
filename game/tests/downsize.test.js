// downsize (BACKLOG dead ends: Victoria 3's "-" on a building): the state removes one level of its own building;
// private owners refuse (outside a Command Economy), the last level stays.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { ECON } from '../core/state.js';
import { HOLDER } from '../core/money.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];

test('downsize: a state-owned building loses one level; private refused; last level stays', async () => {
  const { tables } = await loadTables(SRC);
  const sim = createSim({ tables, seed: 'ds', startYear: 1836 });
  const w = sim.world;
  const b = w.buildings.findIndex((x) => !x.plot && !x.closed && (x.levels ?? 0) >= 3 && x.type !== 'trade_centre');
  assert.ok(b >= 0, 'a building with 3+ levels');
  const bd = w.buildings[b], n = w.states.nation[bd.state], nation = tables.nations.rows[n].id;
  const send = () => sim.inbox.push({ kind: 'downsize', nation, args: { building: bd.id }, src: 'player' });
  w.nations.econ[n] = ECON.MARKET;
  bd.ownerType = HOLDER.OWNERS;
  const l0 = bd.levels, built0 = bd.built;
  send(); runWeek(sim);
  assert.equal(bd.levels, l0, 'private owners choose: refused');
  bd.ownerType = HOLDER.TREASURY;
  send(); runWeek(sim);
  assert.equal(bd.levels, l0 - 1, 'one level removed');
  assert.ok(bd.built <= built0 - 1 + 1e-6, 'built levels fall with it');
  bd.levels = 1;
  send(); runWeek(sim);
  assert.equal(bd.levels, 1, 'the last level stays');
});
