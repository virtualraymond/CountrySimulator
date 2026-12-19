// The construction sector grows by Victoria 3's rule (Raymond, 18 Dec 2026, "use vic3 rule"; buildings-construction.md):
// the AI sizes it by money (GDP, investment-pool income, government income, population), not by the queue of sites; it adds
// a level while the points made are under 1.05 x wanted (a priority item under 0.75 x), at most 1 + 5% of its points a week
// of government constructions at once, placed by V3's government building score.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { worksConstruction, wantedConstruction, govRoom, notePoolIn, SECTOR } from '../core/ai/gaps.js';
import { INVEST } from '../core/finance/investment.js';
import { CONSTRUCTION, serviceOf } from '../core/finance/construction.js';
import { capitalState } from '../core/ai/util.js';
import { labourParams } from '../core/labour/params.js';
import { workers } from '../core/labour/market.js';

const G = (p) => new URL(`../${p}`, import.meta.url);

async function setup() {
  const { tables, hash } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
  const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
  runWeek(sim);
  const w = sim.world, sv = w.services, k = serviceOf(tables), nK = sv.band.length / w.dims.nStates;
  const n = w.ai.isAI.findIndex((x) => x);
  w.ai.band[n] = 0;
  w.fiscal.queue = w.fiscal.queue.filter((q) => q.nation !== n);
  for (const x of w.sites) if (x.nation === n || w.states.nation[x.state] === n) x.abandoned = true;
  const own = []; for (let s = 0; s < w.dims.nStates; s++) if (w.states.nation[s] === n) own.push(s);
  // CP a level makes a week on the nation's start method (its start techs pick it: production-methods-tech.md)
  // the sector fully staffed: these tests are about its size, not its hiring (output follows staff)
  for (const b of w.buildings) if (b.type === CONSTRUCTION && !b.closed && w.states.nation[b.state] === n) b.run = 1;
  const bd0 = w.buildings.find((b) => b.type === CONSTRUCTION && !b.closed && w.states.nation[b.state] === n);
  const mrow = tables.methods.rows.find((r) => r.id === bd0.method), perLevel = mrow.outputs[0].qty * 12 / 52;
  const levels = () => { let L = 0; for (const b of w.buildings) if (b.type === CONSTRUCTION && !b.closed && w.states.nation[b.state] === n) L += b.capacity; return L; };
  const setSv = (made, demand) => { for (const s of own) { const i = s * nK + k; sv.supply[i] = made; sv.demand[i] = demand; if (sv.sold) sv.sold[i] = Math.min(made, demand); } };
  const cmds = [];
  const ctx = { world: w, tables, rng: sim.rng, handlers: { state_build: () => {} }, issue: (c) => cmds.push(c), reason() {}, alert() {} };
  return { w, tables, n, own, perLevel, levels, setSv, cmds, ctx };
}

test('a huge site queue with a small pool and income: the sector stays at the money-sized target and grows when pool income grows', async () => {
  const { w, tables, n, own, perLevel, levels, setSv, cmds, ctx } = await setup();
  w.invest.poolIn ??= new Float64Array(w.dims.nNations);
  w.invest.poolIn[n] = 0; w.fiscal.taxAvg[n] = 0;   // no pool income, no taxes: minting is the only income
  // a small sector: one level in all (the start sector is sized to the start's spending, above this test's target); the
  // other sector buildings stay open at no levels, so a level placed in their state grows them
  let first = true;
  for (const b of w.buildings) if (b.type === CONSTRUCTION && !b.closed && w.states.nation[b.state] === n) { b.capacity = first ? 1 : 0; first = false; }
  assert.ok(levels() * perLevel < SECTOR.EXCESSIVE * wantedConstruction(ctx, n).want, 'the small sector is under the target');
  // build each order at once where it was placed; the sites want 100x what the sector could make
  const walk = () => {
    for (let i = 0; i < 400; i++) {
      setSv(levels() * perLevel, 100 * Math.max(10, levels() * perLevel));
      cmds.length = 0;
      if (!worksConstruction(ctx, n)) return;
      const c = cmds.at(-1), s = tables.states.index.get(c.args.state);
      assert.equal(c.args.type, CONSTRUCTION);
      assert.equal(c.args.size, 1, 'one level a construction');
      const bd = w.buildings.find((b) => b.type === CONSTRUCTION && !b.closed && b.state === s);
      if (bd) bd.capacity += 1; else assert.fail('placed in a state with no sector building to grow (test map has one in each)');
    }
    assert.fail('the sector kept growing');
  };
  walk();
  // made: the desk's own count (V3's actual output: staffed levels at their materials' input factor)
  const w1 = wantedConstruction(ctx, n), made1 = w1.made;
  assert.ok(made1 >= SECTOR.EXCESSIVE * w1.want - 1e-9 && made1 < SECTOR.EXCESSIVE * w1.want + perLevel + 1e-9,
    `stops at 1.05 x wanted, not at the queue: made ${made1.toFixed(1)}, wanted ${w1.want.toFixed(1)}, queue ${(100 * made1).toFixed(0)}`);
  assert.ok(w1.terms.pool === 0, 'no pool term without pool income');
  // more pool income (minting alone fills V3's 200 cap on government income): wanted rises and the sector grows to it
  w.invest.poolIn[n] = w1.f * (SECTOR.POOL_FREE + 200 * SECTOR.POOL_PER);   // 200 V3 points' worth a week (f: our money a V3 pound)
  const w2 = wantedConstruction(ctx, n);
  assert.ok(w2.want > w1.want + 199 * INVEST.V3_POINT, `pool income raises wanted: ${w1.want.toFixed(2)} -> ${w2.want.toFixed(2)}`);
  const L1 = levels();
  walk();
  const made2 = wantedConstruction(ctx, n).made;
  assert.ok(levels() > L1, 'the sector grew with pool income');
  assert.ok(made2 >= SECTOR.EXCESSIVE * w2.want - 1e-9 && made2 < SECTOR.EXCESSIVE * w2.want + perLevel + 1e-9, 'and stops at the new target');
});

test('pace: 1 + 5% of the points a week of government constructions at once; priority only under 0.75 x wanted', async () => {
  const { w, n, own, perLevel, setSv, cmds, ctx } = await setup();
  setSv(0, 1e6);
  // a quarter-staffed sector, under 0.75 x wanted whatever the start makes (19 Dec 2026: the V3 start makes 0.8 x; since the V3
  // dividend split the pool income term is only the reinvested share, so wanted is about the start's output)
  const runAt = (r) => { for (const b of w.buildings) if (b.type === CONSTRUCTION && !b.closed && w.states.nation[b.state] === n) b.run = r; };
  runAt(0.25);
  assert.ok(wantedConstruction(ctx, n).made < SECTOR.CRITICAL * wantedConstruction(ctx, n).want, 'set-up: critical');
  assert.equal(worksConstruction(ctx, n), true);
  assert.equal(cmds.at(-1).args.priority, true, 'critical: priority item');
  runAt(1);
  const limit = SECTOR.GOV_BASE + SECTOR.GOV_PER_CP * wantedConstruction(ctx, n).made;
  while (govRoom(ctx, n)) w.fiscal.queue.push({ nation: n, state: own[0], type: 'school', size: 1, week: w.week, priority: 0, ai: 1 });
  assert.equal(w.fiscal.queue.filter((q) => q.nation === n).length, Math.ceil(limit), 'room up to 1 + 5% of the points');
  cmds.length = 0;
  assert.equal(worksConstruction(ctx, n), false, 'no order past the pace');
  w.fiscal.queue = w.fiscal.queue.filter((q) => q.nation !== n);
  // a sector making 0.9 x wanted: an ordinary item
  const x = wantedConstruction(ctx, n);
  const bd = w.buildings.find((b) => b.type === CONSTRUCTION && !b.closed && w.states.nation[b.state] === n);
  if (x.made > 0.9 * x.want) runAt(0.9 * x.want / x.made);   // the full start sector already makes more than wanted
  else bd.capacity += Math.ceil((0.9 * x.want - x.made) / perLevel);
  const y = wantedConstruction(ctx, n);
  assert.ok(y.made >= SECTOR.CRITICAL * y.want && y.made < SECTOR.EXCESSIVE * y.want, `made ${y.made.toFixed(1)} of ${y.want.toFixed(1)}`);
  cmds.length = 0;
  assert.equal(worksConstruction(ctx, n), true);
  assert.equal(cmds.at(-1).args.priority, false, 'between 0.75 and 1.05 x wanted: an ordinary item');
});

test('placement: a populous state with no sector first, then the capital; a state that cannot staff a level last', async () => {
  const { w, tables, n, own, setSv, cmds, ctx } = await setup();
  setSv(0, 1e6);
  // the sector is wanted (owners' pool income far past the free part): this test is about where, not how much
  w.invest.poolIn ??= new Float64Array(w.dims.nNations);
  w.invest.poolIn[n] = wantedConstruction(ctx, n).f * (SECTOR.POOL_FREE + 1e5 * SECTOR.POOL_PER);
  const y = wantedConstruction(ctx, n);
  assert.ok(y.made < SECTOR.CRITICAL * y.want, `wanted: made ${y.made.toFixed(0)} of ${y.want.toFixed(0)}`);
  const cap = capitalState(w, tables, n);
  // every state has a sector: the capital wins (+250)
  assert.equal(worksConstruction(ctx, n), true);
  assert.equal(tables.states.index.get(cmds.at(-1).args.state), cap, 'the capital');
  w.fiscal.queue = w.fiscal.queue.filter((q) => q.nation !== n);
  // a state without a sector scores x 1.5 over the capital
  const other = own.find((s) => s !== cap);
  for (const b of w.buildings) if (b.type === CONSTRUCTION && b.state === other) b.closed = true;
  cmds.length = 0;
  assert.equal(worksConstruction(ctx, n), true);
  assert.equal(tables.states.index.get(cmds.at(-1).args.state), other, 'the populous state with no sector');
  for (const b of w.buildings) if (b.type === CONSTRUCTION && b.state === other) b.closed = false;
  w.fiscal.queue = w.fiscal.queue.filter((q) => q.nation !== n);
  // the capital cannot staff a level (no jobless or plot hands, no free peasants): x 0.01, so another state wins
  const LP = labourParams(tables), g = cap * LP.nP + LP.ha;
  w.households.employed[g] = workers(w, LP, cap, LP.ha); if (w.households.onPlot) w.households.onPlot[g] = 0;
  w.labour.coOwnS ??= new Float64Array(w.dims.nStates); w.labour.coOwnS[cap] = 1e12;
  cmds.length = 0;
  assert.equal(worksConstruction(ctx, n), true);
  assert.notEqual(tables.states.index.get(cmds.at(-1).args.state), cap, 'not the capital without workers');
});

test('units: V3 terms in our points, a V3 pound from the full bill a point, pool income from dividends less tax and draw', async () => {
  const { w, tables, n, own, ctx } = await setup();
  const P = INVEST.V3_POINT, x = wantedConstruction(ctx, n);
  assert.ok(Math.abs(x.want - (x.terms.gdp + x.terms.pool + x.terms.income + x.terms.pop)) < 1e-9, 'want is the sum of its terms');
  assert.ok(x.terms.gdp <= SECTOR.GDP_MAX * P + 1e-9, 'the GDP term is at most 10 V3 points, in our points');
  // f: the sector's goods a point at base prices plus the mean site materials a point, x V3_POINT / 1,000
  const K = w.services.base[own[0] * (w.services.band.length / w.dims.nStates) + serviceOf(tables)];
  assert.ok(x.f > K * P / SECTOR.V3_CP_COST, 'site materials are in the bill');
  // pool: 100 V3 points' worth of pool income past the free 7,500 -> 100 x V3_POINT of ours
  w.invest.poolIn ??= new Float64Array(w.dims.nNations);
  w.invest.poolIn[n] = x.f * (SECTOR.POOL_FREE + 100 * SECTOR.POOL_PER);
  assert.ok(Math.abs(wantedConstruction(ctx, n).terms.pool - 100 * P) < 1e-6, 'pool term in our points');
  // notePoolIn: dividends net of covers, less the pool's income tax and the dividend income paid to the owners' households; averaged weekly
  w.flows.payoutBase[n] = 1000; w.households.ownTax ??= new Float64Array(w.dims.nNations); w.households.ownTax[n] = 100;
  w.flows.divHH ??= new Float64Array(w.dims.nNations); w.flows.divHH[n] = 300;
  w.invest.poolIn = null;
  notePoolIn(w);
  assert.equal(w.invest.poolIn[n], 600, 'created at this week\'s inflow');
  w.flows.payoutBase[n] = 600 + 13 * 100 + 400;   // next week 1,300 more kept
  notePoolIn(w);
  assert.ok(Math.abs(w.invest.poolIn[n] - 700) < 1e-9, 'moves 1/13 toward the week');
});
