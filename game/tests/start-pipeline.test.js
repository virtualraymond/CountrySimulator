import { economyFixture } from './economy-fixture.js';
// Fix A (start pipeline): startFlows.waiting and startLots load as route.waiting and lots in transit, not as traderHeld.
// Fix B: the year-end literacy step is skipped while world.pop.litFrozen is set (stage A of the warm-up only).
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createWorld } from '../core/state.js';
import { createSim, runWeek } from '../core/tick.js';
import { createLedger } from '../core/ledger.js';
import { transitTotals } from '../core/trade/traders.js';
import { coverOf } from '../core/market/clearing.js';
import { month } from '../core/pop/expect.js';

const MAPS = new URL('../maps/', import.meta.url);
const SRC = [new URL('testmodel/', MAPS), economyFixture('chain')];

const table = (name, rows) => ({ table: name, schemaVersion: 1, rows, index: new Map(rows.map((r, i) => [r.id, i])) });

/** chain with a frozen-start shape: startMeta (so the routes seed), one route with waiting goods, one lot in transit. */
async function pipelineTables() {
  const { tables } = await loadTables(SRC);
  const flows = tables.startFlows.rows.map((r) => (r.id === 't5_a0>t5_a1:cotton' ? { ...r, waiting: 100 } : r));
  return { ...tables,
    startMeta: table('startMeta', [{ id: 't5' }]),
    startFlows: table('startFlows', flows),
    startLots: table('startLots', [{ id: 't5_b3>t5_b4:grain|t5_b|2', route: 't5_b3>t5_b4:grain', nation: 't5_b', qty: 50, weeksLeft: 2, unitCost: 2 }]) };
}

test('start pipeline: waiting goods and lots load as route.waiting / lots in transit, ledger holds, the lot lands on week 2', async () => {
  const tables = await pipelineTables();
  const w = createWorld(tables), nG = w.dims.nGoods;
  const g = (id) => tables.goods.index.get(id), s = (id) => tables.states.index.get(id);
  const route = w.trade.routes.find((r) => r.src === s('t5_a0') && r.dst === s('t5_a1') && r.good === g('cotton'));
  assert.equal(route.waiting, 100, 'route.waiting restored');
  assert.ok(w.stocks.qty[s('t5_a0') * nG + g('cotton')] >= 100, 'waiting goods are in the source stock');
  assert.equal(w.trade.lots.length, 1);
  const lot = w.trade.lots[0];
  assert.equal(lot.arrive, 2); assert.equal(lot.qty, 50); assert.equal(lot.unitCost, 2);
  const cell = s('t5_b4') * nG + g('grain');
  assert.equal(w.stocks.inTransit[cell], 50, 'inTransit counts the lot');
  assert.deepEqual(Array.from(transitTotals(w)), Array.from(w.stocks.inTransit), 'ledger transit totals agree at week 0');
  // 18 Dec 2026: traders start with a shelf of normal cover of what their start routes land (initTraderStocks); the waiting
  // goods and the lot are not folded into it
  const cov = coverOf(tables);
  let shelf = 0; for (const r of w.trade.routes) if (r.dst >= 0 && r.flow > 0) shelf += cov[r.good] * r.flow;
  assert.ok(Math.abs(w.trade.held.reduce((a, x) => a + x, 0) - shelf) < 1e-6, 'traderHeld = the start shelves only');

  const { hash } = await loadTables(SRC);
  const sim = createSim({ tables, tablesHash: hash, seed: 1 });
  const ledger = createLedger();
  const mine = sim.world.trade.lots.find((l) => l.route === lot.route && l.arrive === 2 && l.qty === 50);
  assert.ok(mine, 'the loaded lot is in the sim');
  for (let i = 0; i < 4; i++) {
    assert.deepEqual(runWeek(sim, { ledger }).breaks ?? [], [], `week ${i}`);
    assert.equal(mine.qty, 50);
    if (i < 2) assert.ok(sim.world.trade.lots.includes(mine), `still in transit after week ${i}`);
    if (i === 2) assert.ok(!sim.world.trade.lots.includes(mine), 'the lot landed on week 2');
  }
});

test('start pipeline: no startLots table or rows = no lots, no error', async () => {
  const { tables } = await loadTables(SRC);
  const w = createWorld(tables);
  assert.equal(w.trade.lots.length, 0);
  const t2 = { ...await pipelineTables() }; delete t2.startLots;
  assert.equal(createWorld(t2).trade.lots.length, 0);
  assert.equal(createWorld(t2).trade.routes.find((r) => r.waiting > 0)?.waiting, 100);
});

test('literacy step: skipped while pop.litFrozen (stage A), runs in a game', async () => {
  const { tables, hash } = await loadTables(SRC);
  const run = (frozen) => {
    const sim = createSim({ tables, tablesHash: hash, seed: 1 }), w = sim.world, S = w.dims.nStates;
    assert.ok(!w.pop.litFrozen, 'the game never sets the flag');
    if (frozen) w.pop.litFrozen = true;
    w.progress = { ...(w.progress ?? {}), svc: { ...(w.progress?.svc ?? {}), schoolRate: new Float64Array(S).fill(1) } };
    const P = w.pop.lit.length / S;
    w.pop.lit.fill(0.2);
    const I = { realSpend: new Float64Array(S * P) };
    month({ world: w, tables }, I, 1, { month: 11 });
    return w.pop.lit.slice();
  };
  const frozen = run(true), game = run(false);
  assert.ok(frozen.every((x) => x === 0.2), 'frozen: groups keep their literacy');
  assert.ok(game.some((x) => x > 0.2), 'game: literacy moves toward the school rate');
});
