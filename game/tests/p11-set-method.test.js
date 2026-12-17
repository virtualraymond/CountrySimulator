// Priority 4 (screens bible s.5 "change method (state-owned buildings, or where the law allows)"): set_method
// rules, retooling (output x RETOOL_SHARE for RETOOL_WEEKS weeks) and the change lock. One short run on Aurelith.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { ECON } from '../core/state.js';
import { HOLDER } from '../core/money.js';
import { methodOpen } from '../core/research/gates.js';
import { RETOOL_WEEKS, METHOD_LOCK_WEEKS } from '../core/commands/index.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];

test('set_method: private owners choose, the state switches its own works, retooling halves output, then a lock', async () => {
  const { tables } = await loadTables(SRC);
  const sim = createSim({ tables, seed: 'pm', startYear: 1836 });
  const w = sim.world, M = tables.methods;
  // a private building with a second method open to its nation
  let b = -1, alt = null;
  for (let i = 0; i < w.buildings.length && b < 0; i++) {
    const bd = w.buildings[i];
    if (bd.plot || !(bd.capacity > 0) || !bd.method) continue;
    const n = w.states.nation[bd.state];
    const m = M.rows.findIndex((r, k) => r.building === bd.type && r.id !== bd.method && methodOpen(w, tables, n, k));
    if (m >= 0) { b = i; alt = M.rows[m].id; }
  }
  assert.ok(b >= 0, 'a building with an open second method');
  const bd = w.buildings[b], n = w.states.nation[bd.state], nation = tables.nations.rows[n].id;
  const send = (args) => sim.inbox.push({ kind: 'set_method', nation, args: { building: bd.id, ...args }, src: 'player' });
  const before = bd.method;
  w.nations.econ[n] = ECON.MARKET;
  bd.ownerType = HOLDER.OWNERS;
  send({ method: alt });
  runWeek(sim);
  assert.equal(bd.method, before, 'private owners choose under a market economy');
  // the state buys it: now the nation may switch
  bd.ownerType = HOLDER.TREASURY;
  send({ method: alt });
  runWeek(sim);
  assert.equal(bd.method, alt);
  assert.equal(bd.retool, RETOOL_WEEKS, 'first retooling week counted');
  for (let k = 1; k < RETOOL_WEEKS; k++) runWeek(sim);
  assert.equal(bd.retool, 1);
  runWeek(sim);
  assert.equal(bd.retool, 0, `retooling lasts ${RETOOL_WEEKS} weeks`);
  // the lock: switching back before METHOD_LOCK_WEEKS is refused
  send({ method: before });
  runWeek(sim);
  assert.equal(bd.method, alt, 'changed recently');
  for (let k = RETOOL_WEEKS + 2; k < METHOD_LOCK_WEEKS + 1; k++) runWeek(sim);
  send({ method: before });
  runWeek(sim);
  assert.equal(bd.method, before, 'after the lock the switch goes through');
});

test('method cards: current lit, locked needs, replaced workers, switch button only where allowed', async () => {
  const { methodCardsHtml } = await import('../ui/screens/building.js');
  const tables = { goods: { rows: [{ id: 'grain', name: 'Grain' }] }, professions: { rows: [{ id: 'farmhands', name: 'Farmhands' }] } };
  const card = (id, extra) => ({ id, name: id, inputs: [], outputs: [{ good: 'grain', qty: 10 }], staff: { farmhands: 5 }, staffDelta: {},
    revenue: 10, inputCost: 0, wages: 5, upkeep: 0, profit: 5, open: true, current: false, needs: [], needsText: '', ...extra });
  const mc = { nation: 0, canSwitch: true, lockLeft: 0, retool: 0, retoolWeeks: 4, retoolShare: 0.5,
    cards: [card('a', { current: true }), card('b', { profit: 7, staffDelta: { farmhands: -2 } }), card('c', { open: false, needsText: 'P-1 Steam' })] };
  const h = methodCardsHtml(mc, tables, {});
  assert.match(h, /class="mc on"/);
  assert.match(h, /data-set-method="b"/);
  assert.doesNotMatch(h, /data-set-method="c"/);
  assert.match(h, /needs P-1 Steam/);
  assert.match(h, /Farmhands replaced: 2/);
  assert.doesNotMatch(methodCardsHtml({ ...mc, canSwitch: false }, tables, {}), /data-set-method/);
  assert.doesNotMatch(methodCardsHtml({ ...mc, lockLeft: 3 }, tables, {}), /data-set-method/);
});
