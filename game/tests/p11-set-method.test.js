// Priority 4 (screens bible s.5 "change method (state-owned buildings, or where the law allows)"): set_method
// rules, the switch as a project (equipment bill bought from the market, the treasury pays), the learning ramp
// (DEPEASANTING s.8) and the change lock. One short run on Aurelith.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { ECON } from '../core/state.js';
import { L, NLG } from '../core/politics/consts.js';
import { applyFx } from '../core/politics/laws.js';
import { HOLDER, pay } from '../core/money.js';
import { methodOpen } from '../core/research/gates.js';
import { METHOD_LOCK_WEEKS } from '../core/commands/index.js';
import { liveRetools } from '../core/finance/investment.js';
import { rampFactor } from '../core/production.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];

test('set_method: free and instant (Raymond 17 Dec 2026): the method changes at once with no bill, no site and no ramp, owners without cash included; no lock for the player', async () => {
  const { tables } = await loadTables(SRC);
  const sim = createSim({ tables, seed: 'pm', startYear: 1836 });
  const w = sim.world, M = tables.methods;
  let b = -1, alt = null;
  for (let i = 0; i < w.buildings.length && b < 0; i++) {
    const bd = w.buildings[i];
    if (bd.plot || !(bd.capacity > 0) || !bd.method || bd.method.includes('+')) continue;   // a plain method (a mix keeps its other groups' steps)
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
  w.nations.ownersCash[n] = 0;   // no cash: a free switch still goes through
  const sites0 = w.sites.length;
  send({ method: alt });
  runWeek(sim);
  assert.equal(bd.method, alt, 'the method changes the week it is ordered');
  assert.ok(!liveRetools(w).has(b) && !w.sites.slice(sites0).some((x) => x.retool?.b === b), 'no retool site');
  assert.ok(!bd.ramp && rampFactor(bd, w.week) === 1, 'no learning ramp: full output at once');
  assert.equal(bd.playerMethod, true, 'its owners keep the player\'s method');
  // no lock for the player (17 Dec 2026): switching straight back goes through the next week
  send({ method: before });
  runWeek(sim);
  assert.equal(bd.method, before, 'the player may switch back at once');
  assert.ok(METHOD_LOCK_WEEKS === 8, 'the lock still exists for AI owners');
});

test('method cards: current lit, locked needs, replaced workers, switch button only where allowed', async () => {
  const { methodCardsHtml } = await import('../ui/screens/building.js');
  const tables = { goods: { rows: [{ id: 'grain', name: 'Grain' }] }, professions: { rows: [{ id: 'farmhands', name: 'Farmhands' }] } };
  const card = (id, extra) => ({ id, name: id, inputs: [], outputs: [{ good: 'grain', qty: 10 }], staff: { farmhands: 5 }, staffDelta: {},
    revenue: 10, inputCost: 0, wages: 5, profit: 5, open: true, current: false, needs: [], needsText: '', ...extra });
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

test('set_method on a private building: the player switches it, free and at once (Raymond 17 Dec 2026, V3: the player sets every building\'s methods)', async () => {
  const { tables } = await loadTables(SRC);
  const sim = createSim({ tables, seed: 'pm2', startYear: 1836 });
  const w = sim.world, M = tables.methods;
  let b = -1, alt = null;
  for (let i = 0; i < w.buildings.length && b < 0; i++) {
    const bd = w.buildings[i];
    if (bd.plot || !(bd.capacity > 0) || !bd.method || bd.method.includes('+')) continue;   // a plain method (a mix keeps its other groups' steps)
    const n = w.states.nation[bd.state];
    const m = M.rows.findIndex((r, k) => r.building === bd.type && r.id !== bd.method && methodOpen(w, tables, n, k));
    if (m >= 0) { b = i; alt = M.rows[m].id; }
  }
  assert.ok(b >= 0, 'a building with an open second method');
  const bd = w.buildings[b], n = w.states.nation[bd.state];
  w.nations.econ[n] = ECON.MARKET; bd.ownerType = HOLDER.OWNERS;
  sim.inbox.push({ kind: 'set_method', nation: tables.nations.rows[n].id, args: { building: bd.id, method: alt }, src: 'player' });
  runWeek(sim);
  assert.equal(bd.method, alt, 'a private building switches at once too');
  assert.equal(bd.playerMethod, true, 'the building is marked: its owners keep the player\'s method');
});
