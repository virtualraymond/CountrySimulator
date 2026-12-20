// State stores are released on order, and a strike stops a works whole (BACKLOG, 19 Dec 2026).
// - set_store_order with qtyWeek < 0 offers up to that much of the state's store a week as a treasury shelf
//   (design/markets-trade.md: "buy for or release from state stores"); what sells leaves the store and the buyers pay the treasury.
// - A struck building (HOOKS.outMult 0, design/unrest-diplomacy.md) makes nothing, uses and buys no inputs and pays no wages;
//   before, it paid full wages and its inputs were used up with no output.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { addStore, takeHeld } from '../core/market/stocks.js';
import { composeOut } from '../core/politics/unrest.js';
import { recipeOf } from '../core/production.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];

test('store release: a release order sells from the state store and pays the treasury', async () => {
  const { tables } = await loadTables(SRC);
  const sim = createSim({ tables, seed: 'st', startYear: 1836 });
  const w = sim.world, nG = w.dims.nGoods, g = tables.goods.index.get('grain');
  runWeek(sim);
  const s = 0, n = w.states.nation[s], i = s * nG + g;
  // At the opening glut, private grain undercuts the treasury. Remove those
  // competing shelves so the release must find a buyer to reduce the store.
  for (const b of w.buildings) {
    if (b.state === s && b.held?.grain > 0) takeHeld(w, tables, b, g, b.held.grain);
  }
  addStore(w, s, g, 5000);
  const store0 = w.stocks.store[i];
  const args = { state: tables.states.rows[s].id, good: 'grain', qtyWeek: -2000 };
  sim.inbox.push({ kind: 'set_store_order', nation: tables.nations.rows[n].id, args, src: 'player' });
  const t0 = w.nations.treasury[n];
  let sold = 0, paid = 0;
  for (let k = 0; k < 3; k++) {
    const before = w.stocks.store[i], tb = w.nations.treasury[n];
    runWeek(sim);
    const out = before - w.stocks.store[i];
    assert.ok(out <= 2000 + 1e-6, 'never more than the order a week');
    assert.equal(w.flows.spoiled[i], 0);
    sold += out;
    if (out > 0) paid += 1;
    assert.ok(Number.isFinite(w.nations.treasury[n]) && Number.isFinite(tb));
  }
  assert.ok(sold > 0, `the store sold (${sold})`);
  assert.ok(w.stocks.store[i] < store0, 'the store fell');
  assert.ok(paid > 0 && t0 !== w.nations.treasury[n], 'the treasury was paid');
  // a buy order still fills the store
  sim.inbox.push({ kind: 'set_store_order', nation: tables.nations.rows[n].id, args: { ...args, qtyWeek: 100 }, src: 'player' });
  const b = w.stocks.store[i];
  runWeek(sim);
  assert.ok(w.stocks.store[i] > b, 'a buy order adds to the store');
});

test('strike: a struck works makes nothing, uses and buys no inputs, pays no wages', async () => {
  const { tables } = await loadTables(SRC);
  const sim = createSim({ tables, seed: 'sk', startYear: 1836 });
  const w = sim.world;
  runWeek(sim);
  const P = w.politics;
  let b = -1;
  for (let k = 0; k < w.buildings.length && b < 0; k++) {
    const bd = w.buildings[k];
    if (bd.plot || !(bd.capacity > 0) || !Array.isArray(bd.emp) || !(bd.emp.reduce((a, x) => a + x, 0) > 0)) continue;
    if (!recipeOf(tables, bd).inputs.some((x) => x.item.kind === 'good' && x.perCap > 0)) continue;
    if (P.typeCls[bd.type] === undefined) continue;
    const cls = P.typeCls[bd.type];
    if (cls === 1 || cls === 2) b = k;   // mine or works: the classes a strike stops
  }
  assert.ok(b >= 0, 'a staffed works or mine with goods inputs');
  const bd = w.buildings[b];
  P.strikes.push({ state: bd.state, until: w.week + 10, code: 'test' });
  composeOut(w, tables);
  const inStock0 = JSON.stringify(bd.inStock);
  runWeek(sim);
  assert.equal(bd.acct.made, 0, 'no output');
  assert.equal(bd.acct.wages, 0, 'no wages');
  const inStock1 = JSON.stringify(bd.inStock);
  // input stocks neither grow (nothing bought; carting for shelf sales may still cost) nor shrink (nothing used)
  for (const [id, q] of Object.entries(JSON.parse(inStock0) ?? {})) {
    const q1 = JSON.parse(inStock1)[id] ?? 0;
    assert.ok(q1 <= q + 1e-9, `${id} not bought`);
    assert.ok(q1 >= q - 1e-9, `${id} not used`);
  }
});
