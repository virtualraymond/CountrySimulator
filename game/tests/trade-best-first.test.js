import { economyFixture } from './economy-fixture.js';
// Best routes first (design/markets-trade.md, Trade): a trade sector short of cash pays its routes in booking order,
// supply guarantees first, then by margin over landed cost; it never spends more than it holds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { dateOf } from '../core/state.js';
import { createSim, runWeek } from '../core/tick.js';
import * as traders from '../core/trade/traders.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);
const ctxOf = (sim) => ({ world: sim.world, tables: sim.tables, rng: sim.rng, date: dateOf(sim.world.week, sim.world.startYear),
  scratch: {}, alerts: [], issue() {}, reason() {}, alert() {} });
const rate = (r) => (r.landed > 0 ? r.margin / r.landed : r.margin);

test('best routes first: a short sector pays its best routes in full and cuts the worst', () => {
  const sim = createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836 });
  for (let w = 0; w < 12; w++) runWeek(sim);
  const { world } = sim;
  // plan once with ample cash to see each route's full order, then again with 60% of what the sector needs
  const cash = world.nations.ownersCash, save = Float64Array.from(cash);   // merchants pay from the owners' cash
  const snap = structuredClone(world.trade.routes);
  cash.fill(1e12);
  traders.planFlows(ctxOf(sim));
  const full = world.trade.routes.map((r) => r.order * r.costN);
  const needN = new Float64Array(world.dims.nNations);
  world.trade.routes.forEach((r, k) => { if (r.waiting === 0) needN[r.nation] += full[k]; });
  const n = needN.indexOf(Math.max(...needN));
  assert.ok(needN[n] > 0, 'a nation trades');
  world.trade.routes.splice(0, world.trade.routes.length, ...structuredClone(snap));
  cash.set(save);
  cash[n] = needN[n] * 0.6;
  traders.planFlows(ctxOf(sim));
  const mine = world.trade.routes.filter((r) => r.nation === n && r.order * r.costN + (r.waiting > 0 ? 1 : 0) > 0 && r.waiting === 0 && r.guaranteed < 0);
  const spent = mine.reduce((s, r) => s + r.order * r.costN, 0);
  assert.ok(spent <= cash[n] * (1 + 1e-9), `spent ${spent} of ${cash[n]}`);
  // every route paid in full ranks at or above every route cut
  const paid = world.trade.routes.filter((r, k) => r.nation === n && r.waiting === 0 && full[k] > 0);
  const fullK = new Map(world.trade.routes.map((r, k) => [r, full[k]]));
  const whole = paid.filter((r) => r.order * r.costN >= fullK.get(r) * (1 - 1e-9));
  const cut = paid.filter((r) => r.order * r.costN < fullK.get(r) * (1 - 1e-9));
  assert.ok(whole.length > 0 && cut.length > 0, `some routes paid (${whole.length}) and some cut (${cut.length})`);
  const worstPaid = Math.min(...whole.map(rate)), bestCut = Math.max(...cut.filter((r) => r.order === 0).map(rate), -Infinity);
  assert.ok(worstPaid >= bestCut, `a route cut to nothing (${bestCut}) outranks one paid in full (${worstPaid})`);
});
