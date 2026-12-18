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

test('set_method: the player switches private buildings too (owners pay, none without cash), the state switches its own works, the switch is a funded project with a learning ramp, then a lock', async () => {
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
  w.nations.ownersCash[n] = 0;   // owners with no cash cannot pay the bill: refused
  send({ method: alt });
  runWeek(sim);
  assert.equal(bd.method, before, 'owners without cash: no switch');
  assert.ok(!liveRetools(w).has(b), 'no retool site without the owners\' money');
  // the state buys it: now the nation may switch
  bd.ownerType = HOLDER.TREASURY;
  if (w.politics) { w.politics.law[n * NLG + L.ECONOMIC_SYSTEM] = 2; w.nations.econ[n] = ECON.MIXED; applyFx(w, w.politics); }   // Laissez-faire would sell this state building within weeks
  pay(w, HOLDER.OWNERS, n, HOLDER.TREASURY, n, Math.max(0, -w.nations.treasury[n]) + 1000);   // the state pays the equipment bill: fund the treasury (money moves, none made)
  send({ method: alt });
  runWeek(sim);
  // a project: a retool site with the equipment bill; the method changes when the goods are in
  assert.ok(liveRetools(w).has(b) || bd.method === alt, 'a retool site is under way (or the goods came at once)');
  const site = w.sites.find((x) => x.retool?.b === b);
  assert.ok(site && Object.keys(site.mat).length > 0, 'the equipment bill is goods to buy');
  assert.equal(site.crewWeeks, 0, 'no crews');
  assert.ok(site.cash > 0, 'the treasury paid in the bill');
  for (const id of Object.keys(site.mat)) site.got[id] = site.mat[id];   // the market delivered the goods (shortages would delay this)
  let weeks = 0;
  while (bd.method !== alt && weeks++ < 40) runWeek(sim);
  assert.equal(bd.method, alt, 'the method changes once the equipment is bought');
  assert.ok(bd.ramp, 'the learning ramp starts');
  assert.ok(rampFactor(bd, w.week) >= 0.5 && rampFactor(bd, w.week) < 1, 'output starts at 50% and climbs');
  assert.ok(bd.ramp.len >= 3 * 52 / 12 - 1e-9 && bd.ramp.len <= 52 + 1e-9, 'R is 3 to 12 months');
  // the lock: switching back before METHOD_LOCK_WEEKS is refused
  send({ method: before });
  runWeek(sim);
  assert.equal(bd.method, alt, 'changed recently');
  for (let k = 1; k < METHOD_LOCK_WEEKS; k++) runWeek(sim);
  send({ method: before });
  runWeek(sim);
  const site2 = w.sites.filter((x) => x.retool?.b === b).at(-1);
  assert.ok(site2 && site2 !== site, 'a second retool site after the lock');
  for (const id of Object.keys(site2.mat)) site2.got[id] = site2.mat[id];
  weeks = 0;
  while (bd.method !== before && weeks++ < 40) runWeek(sim);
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

test('set_method on a private building: the owners pay the bill (Raymond 17 Dec 2026, V3: the player sets every building\'s methods)', async () => {
  const { tables } = await loadTables(SRC);
  const sim = createSim({ tables, seed: 'pm2', startYear: 1836 });
  const w = sim.world, M = tables.methods;
  let b = -1, alt = null;
  for (let i = 0; i < w.buildings.length && b < 0; i++) {
    const bd = w.buildings[i];
    if (bd.plot || !(bd.capacity > 0) || !bd.method) continue;
    const n = w.states.nation[bd.state];
    const m = M.rows.findIndex((r, k) => r.building === bd.type && r.id !== bd.method && methodOpen(w, tables, n, k));
    if (m >= 0) { b = i; alt = M.rows[m].id; }
  }
  assert.ok(b >= 0, 'a building with an open second method');
  const bd = w.buildings[b], n = w.states.nation[bd.state];
  w.nations.econ[n] = ECON.MARKET; bd.ownerType = HOLDER.OWNERS;
  w.nations.ownersCash[n] = Math.max(w.nations.ownersCash[n], 1e6);   // test set-up: owners rich enough for any bill
  sim.inbox.push({ kind: 'set_method', nation: tables.nations.rows[n].id, args: { building: bd.id, method: alt }, src: 'player' });
  runWeek(sim);
  const site = w.sites.find((x) => x.retool?.b === b);
  assert.ok(site || bd.method === alt, 'a retool site is under way (or the goods came at once)');
  if (site) assert.equal(site.ownerType, HOLDER.OWNERS, 'the owners fund it, not the treasury');
  assert.equal(bd.playerMethod, true, 'the building is marked: its owners keep the player\'s method');
});
