import { economyFixture } from './economy-fixture.js';
// Routes book shelves jointly, most profitable first (design/markets-trade.md, Trade): the routes out of one state
// market's stock of a good never plan to take more than that stock (and what the routes into it plan to bring), and a
// route with a better margin over landed cost books before one with a worse margin.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { dateOf } from '../core/state.js';
import { createSim, runWeek } from '../core/tick.js';
import * as traders from '../core/trade/traders.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);
const H = 8;   // traders.js ROUTE_HORIZON

function ctxOf(sim) {
  return { world: sim.world, tables: sim.tables, rng: sim.rng, date: dateOf(sim.world.week, sim.world.startYear), scratch: {},
    alerts: [], issue() {}, reason() {}, alert() {} };
}
function shelves(world, tables) {   // as traders.shelvesOf: buildings' shelves plus traders' landed goods
  const nG = world.dims.nGoods, out = new Float64Array(world.dims.nStates * nG);
  for (const b of world.buildings) for (const id in b.held) { const g = tables.goods.index.get(id); if (g !== undefined) out[b.state * nG + g] += b.held[id]; }
  for (let k = 0; k < world.trade.held.length; k++) if (world.trade.held[k] > 0) out[k % out.length] += world.trade.held[k];
  return out;
}

test('joint booking: routes out of one stock never plan past it', () => {
  const sim = createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836 });
  let shared = 0;
  for (let w = 0; w < 30; w++) {
    runWeek(sim);
    const { world, tables } = sim, nG = world.dims.nGoods;
    const shelf = shelves(world, tables);
    traders.planFlows(ctxOf(sim));
    const out = new Map(), into = new Map(), count = new Map();
    for (const r of world.trade.routes) {
      if (traders.isRegionEnd(r.src) || traders.isRegionEnd(r.dst) || !r.kept || r.blocked != null || r.guaranteed >= 0) continue;
      const D = (r.target - r.anchor) * H, ks = r.src * nG + r.good, kd = r.dst * nG + r.good;
      out.set(ks, (out.get(ks) ?? 0) + Math.max(0, D));
      into.set(kd, (into.get(kd) ?? 0) + Math.max(0, D));
      count.set(ks, (count.get(ks) ?? 0) + 1);
    }
    for (const [k, taken] of out) {
      if (count.get(k) > 1) shared++;
      assert.ok(taken <= shelf[k] + (into.get(k) ?? 0) + 1e-6 * Math.max(1, shelf[k]),
        `week ${w}: routes out of cell ${k} plan ${taken} from a stock of ${shelf[k]}`);
    }
  }
  assert.ok(shared > 0, 'the map has stocks shared by several routes');
});
