// Start shipyards sized to their buyers (tools/start-shipyards.mjs, design/economy-arc.md "Start makers are sized to their
// buyers") and ships that sail themselves trade (core/trade/traders.js route search; markets-trade.md). The player's goal:
// ports and fisheries get the clippers they use from week 1, so shipping is not held at the price cap for want of them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HOLDER } from '../core/money.js';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { serviceIndex, atS } from '../core/services.js';
import { planShipyards, clipperUse, addShipyards, shares } from '../tools/start-shipyards.mjs';
import { perLevel } from '../tools/start-size.mjs';

const load = () => loadTables([new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)]);

test('shares: largest remainder, every leftover to the largest remainders, not all to the largest weight', () => {
  assert.deepEqual(shares(5, [79, 49, 3, 33, 7, 7, 13]), [2, 1, 0, 1, 0, 0, 1]);
  assert.deepEqual(shares(3, [0, 0]), [0, 0]);
  assert.equal(shares(7, [1, 2, 3]).reduce((a, x) => a + x, 0), 7);
});

test('start-shipyards: the plan covers the start clipper use with less than one level to spare, in harbour states only', async () => {
  const { tables } = await load();
  const rows = tables.startBuildings.rows.filter((r) => r.type !== 'shipyard');
  const use = [...clipperUse(tables, rows).values()].reduce((a, x) => a + x, 0);
  const plan = planShipyards(tables, rows);
  const per = perLevel(tables, { id: 'x', type: 'shipyard', state: plan[0].state, method: 'shipyard.wooden_sail' }, 'clippers', 'outputs');
  const made = plan.reduce((a, p) => a + p.levels, 0) * per;
  assert.ok(use > 0 && made >= use && made < use + per, `use ${use}, made ${made}`);
  for (const p of plan) assert.ok(tables.states.rows[tables.states.index.get(p.state)].harbour > 0, p.state);
});

test('start with shipyards: week-1 clippers cover the orders; by week 13 every port has its clippers and shipping is off the cap in most port states', async () => {
  const { tables, hash } = await load();
  const bRows = tables.startBuildings.rows.map((r) => ({ ...r, emp: r.emp ? [...r.emp] : r.emp }));
  const hRows = tables.startHouseholds.rows.map((r) => ({ ...r }));
  addShipyards(tables, bRows, hRows);   // in memory; a no-op once the start files hold the yards
  tables.startHouseholds.rows = hRows;
  const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
  const w = sim.world; w.politics.eventsOff = 1;
  const N = w.dims.nGoods, g = tables.goods.index.get('clippers'), k = serviceIndex(tables, 'shipping');
  const sum = (a) => { let t = 0; for (let s = 0; s < w.dims.nStates; s++) t += a[s * N + g]; return t; };
  // Market demand now also includes leisure purchases and traders restocking
  // the same ships. Check actual deliveries to industrial customers directly.
  let productive=0, delivered=0, leisure=0, leisureGot=0;
  runWeek(sim,{observe:{book(ctx,b) {
    if (b.isService || b.item!==g) return;
    for (let i=0;i<b.nBuy;i++) {
      if (b.bType[i]===HOLDER.BUILDING) { productive+=b.bQty[i]; delivered+=b.bGot[i]; }
      if (b.bType[i]===HOLDER.HOUSEHOLDS) { leisure+=b.bQty[i]; leisureGot+=b.bGot[i]; }
    }
  }}});
  assert.ok(sum(w.flows.made) >= sum(w.markets.demand), `week 1: made ${sum(w.flows.made)}, ordered ${sum(w.markets.demand)}`);
  assert.ok(productive>0 && delivered>=productive*0.95, `industrial orders filled ${delivered} of ${productive}`);
  assert.ok(leisure>0 && leisureGot>=0.9*leisure, `leisure filled ${leisureGot} of ${leisure}`);
  for (let t = 2; t <= 13; t++) runWeek(sim);
  assert.ok(w.trade.routes.some((r) => r.good === g && r.flow > 0), 'clippers travel between states');
  const ports = w.buildings.filter((b) => b.type === 'port');
  for (const b of ports) assert.ok((b.inFill?.[0] ?? 1) > 0.95, `${b.id} short of clippers: ${b.inFill?.[0]}`);
  const states = [...new Set(ports.map((b) => b.state))];
  const atCap = states.filter((s) => w.services.price[atS(w, s, k)] >= 1.74 * w.services.base[atS(w, s, k)]).length;
  assert.ok(atCap * 2 < states.length, `shipping at the cap in ${atCap} of ${states.length} port states`);
});
