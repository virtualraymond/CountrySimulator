// Merchants pay from the owners' cash: one pot, no separate trade purse (Raymond, 18 Dec 2026; design/markets-trade.md),
// so trade profits and losses reach investment directly. Trade money in and out stays visible as its own lines.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { dateOf } from '../core/state.js';
import { HOLDER, pay } from '../core/money.js';
import { createLedger } from '../core/ledger.js';
import { PHASE3_CHECKS } from '../core/finance/checks.js';
import * as traders from '../core/trade/traders.js';
import { mergeTradePurse } from '../saves/envelope.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const { tables: AUR } = await loadTables(SRC);
const mk = () => createSim({ tables: AUR, seed: 'pot', startYear: 1836 });
const ctxOf = (sim) => ({ world: sim.world, tables: AUR, scratch: {}, reason() {}, alert() {}, date: dateOf(sim.world.week, 1836), rng: sim.rng });

test('no trade purse: the start money sits with the owners and money adds up across a week', () => {
  const sim = mk(), w = sim.world;
  assert.equal(w.trade.cash, undefined);
  assert.equal(w.trade.startCash, undefined);
  for (let k = 0; k < 2; k++) {   // the game's own money checks (banks, deposits, every holder), week 0 and 1
    const r = runWeek(sim, { ledger: createLedger(PHASE3_CHECKS) });
    assert.deepEqual(r.breaks ?? [], [], `week ${k}`);
  }
});

test('a trade loss lowers the owners\' cash, and the trade lines show what came in and went out', () => {
  const sim = mk(), w = sim.world;
  runWeek(sim);
  const n = 0, b = w.buildings.findIndex((bd) => w.states.nation[bd.state] !== n);
  const own0 = w.nations.ownersCash[n];
  pay(w, HOLDER.TRADER, n, HOLDER.BUILDING, b, 100);   // bought for 100
  pay(w, HOLDER.BUILDING, b, HOLDER.TRADER, n, 60);    // sold for 60
  assert.ok(Math.abs(w.nations.ownersCash[n] - (own0 - 40)) < 1e-6, `owners ${w.nations.ownersCash[n]} vs ${own0 - 40}`);
  traders.settle(ctxOf(sim));
  assert.ok(w.trade.weekIn[n] >= 60 && w.trade.weekOut[n] >= 100, `lines in ${w.trade.weekIn[n]} out ${w.trade.weekOut[n]}`);
  assert.equal(w.trade.moneyIn[n], 0);
});

test('a nation whose owners hold cash never stops trading for lack of a purse; with none it does', () => {
  const sim = mk(), w = sim.world;
  for (let k = 0; k < 5; k++) runWeek(sim);
  for (let n = 0; n < w.dims.nNations; n++) {
    if (w.nations.ownersCash[n] > 0) assert.equal(w.trade.noCash[n], 0, `nation ${n} stopped with owners' cash ${w.nations.ownersCash[n]}`);
  }
  const n = w.trade.routes.find((r) => r.flow > 0 || r.avg > 0)?.nation;
  assert.ok(n != null, 'no trading nation');
  const keep = w.nations.ownersCash[n];
  w.nations.ownersCash[n] = 0;
  w.nations.treasury[n] += keep;          // moved, not destroyed
  runWeek(sim);
  assert.ok(w.trade.noCash[n] === 1 || w.nations.ownersCash[n] > 0, 'owners at 0 still traded without a reason');
});

test('an old save\'s trade purse moves into the owners\' cash on load (moved, not created)', () => {
  const world = { nations: { ownersCash: new Float64Array([100, 50]) }, trade: { cash: new Float64Array([7, 3]), startCash: new Float64Array([7, 3]), boughtWeek: new Float64Array(2) } };
  mergeTradePurse(world);
  assert.deepEqual(Array.from(world.nations.ownersCash), [107, 53]);
  assert.equal(world.trade.cash, undefined);
  assert.equal(world.trade.startCash, undefined);
  mergeTradePurse(world);   // a second load changes nothing
  assert.deepEqual(Array.from(world.nations.ownersCash), [107, 53]);
});
