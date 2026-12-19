// P4-labour (specs/P4-labour.md): start groups, hiring with substitutes, going wage, needs and spending, plots,
// servants, the people façade's payments and the labour-groups check. Numbers hand-computed in the spec (s.11).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { moneyTotal, HOLDER } from '../core/money.js';
import { dateOf } from '../core/state.js';
import * as P from '../core/production.js';
import * as LM from '../core/labour/market.js';
import * as HH from '../core/households.js';
import * as people from '../core/people.js';
import { subsistOf, plotWorkers } from '../core/labour/plots.js';
import { labourParams, plotYieldOf, KEEP, WF } from '../core/labour/params.js';
import { labourGroupsCheck } from '../core/labour/checks.js';

const MAPS = new URL('../maps/', import.meta.url);
const T5 = (await loadTables([new URL('testmodel/', MAPS), new URL('test5/', MAPS)])).tables;
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
const W0 = 6.923076923076923;

function sim() { return createSim({ tables: T5, tablesHash: 'x', seed: '1', fiscal: false, pop: false }); }
function ctxOf(s, week = 0) {
  return { tables: s.tables, world: s.world, rng: s.rng, date: dateOf(week), scratch: {}, reason() {}, alert() {} };
}
const LP = labourParams(T5), nP = LP.nP;
const gi = (s, id) => s * nP + LP.ids.indexOf(id);
const S = (id) => T5.states.index.get(id);

test('start (s.9): test-model heads by jobs, Proprietors 1% in the capital, cash re-split, money unchanged', () => {
  const { world } = sim();
  const H = world.households;
  near(H.heads[gi(S('t5_a2'), 'hands')], 700 * 30 / 630);
  near(H.heads[gi(S('t5_a2'), 'operatives')], 700 * 300 / 630);
  near(H.heads[gi(S('t5_a1'), 'proprietors')], 27);
  assert.equal(H.heads[gi(S('t5_a2'), 'proprietors')], 0);
  near(H.pop[S('t5_a1')], 1027);
  // a2: 52,500 over 700 heads; Hands 33.33 -> 2,500; no money lost
  near(H.cash[gi(S('t5_a2'), 'hands')], 2500);
  let t = 0; for (let p = 0; p < nP; p++) t += H.cash[S('t5_a2') * nP + p];
  near(t, 52500);
  near(world.labour.wage[gi(0, 'servants')], 0.9 * W0);
  near(world.labour.wage[gi(0, 'operatives')], W0);
  near(H.svcWant[gi(S('t5_a1'), 'proprietors')], 0.6 * 27);      // Prosperous: 0.6 servants per head
  near(plotYieldOf(T5, LP, 0), 0.8 * W0 / 10);
  assert.equal(world.buildings.filter((b) => b.plot).length, 5);
  assert.deepEqual([...world.nations.landReform, ...world.nations.combination], [3, 3, 0, 0]);
});

test('targetWage (s.4.4; the servants wage since P10): gap over the smaller side, clamp [0.5w, 2w], empty sides', () => {
  near(LM.targetWage(10, 140, 126), 10 * (1 + 0.5 * 14 / 126));
  near(LM.targetWage(10, 300, 333.3333333), 10 * (1 - 0.5 * 33.3333333 / 300));
  near(LM.targetWage(10, 620, 310), 15);
  near(LM.targetWage(10, 1000, 10), 20);
  near(LM.targetWage(10, 0, 5), 5);
  near(LM.targetWage(10, 5, 0), 20);
  near(LM.targetWage(10, 0, 0), 10);
});

test('matching (P10 s.5.7): stocks own first, then donors; what cannot be filled scales the line; run = E / full; wages E x bw by donors', () => {
  const s0 = sim(), { world } = s0, H = world.households, L = world.labour, a1 = S('t5_a1');
  H.heads[gi(a1, 'farmhands')] = 200; H.heads[gi(a1, 'operatives')] = 210; H.heads[gi(a1, 'hands')] = 215;
  const ctx = ctxOf(s0);
  P.beginWeek(ctx); P.plan(ctx);
  LM.openings(ctx); LM.hire(ctx);
  // the mill's stock of 620 Operatives: 210 own + 100 jobless Hands (the only donor with jobless) = 310; the line is cut to 310
  const op = gi(a1, 'operatives'), ha = gi(a1, 'hands');
  near(L.hired[op], 310);
  near(L.from[op * nP + LP.ids.indexOf('hands')], 100);
  near(L.fillProd[op], 0.5);
  near(H.employed[ha], 215);
  const mill = world.buildings.findIndex((b) => b.id === 't5_a1:mill');
  near(world.buildings[mill].emp[0], 310);
  near(world.buildings[mill].run, 0.5);
  const iw = world.buildings.find((b) => b.id === 't5_a1:ironworks'), wg = world.buildings.find((b) => b.id === 't5_a1:wagons');
  const cash0 = H.cash[ha], m0 = moneyTotal(world);
  LM.payWages(ctx);
  near(world.buildings[mill].acct.wages, 310 * world.buildings[mill].wage);
  // Hands got their own lines' wages and 100/310 of the mill's
  near(H.cash[ha] - cash0, iw.acct.wages + wg.acct.wages + world.buildings[mill].acct.wages * 100 / 310);
  near(moneyTotal(world), m0);
  // need: a building below KEEP keeps 35% of its staff as need
  const farm = world.buildings.findIndex((b) => b.id === 't5_a1:farm');
  world.buildings[farm].run = 0.1;
  LM.openings(ctx); LM.hire(ctx);
  near(L.openProd[gi(a1, 'farmhands')], 200 * KEEP);
});

test('decide (P10 s.5.3, owner Q3 bands): cut at rho >= 1.2, lay off at rho <= 0.66, neither between; ride out; raise for poor workers', () => {
  const run = (pin, setup) => {
    const s0 = sim(), { world } = s0, ctx = ctxOf(s0);
    const b = world.buildings.findIndex((x) => x.id === 't5_a1:ironworks'), bd = world.buildings[b];
    world.labour.pins = [{ building: bd.id, from: 0, weeks: null, ...pin }];
    if (setup) setup(bd);
    const w0 = bd.wage, E0 = bd.emp[0];
    P.beginWeek(ctx); LM.openings(ctx); LM.hire(ctx);
    return { bd, w0, E0 };
  };
  let r = run({ margin: 0.05, rho: 1.25, reserve: 0.2, tau: 'hold' });
  near(r.bd.wage, 0.9 * r.w0); assert.equal(r.bd.cool, 4); near(r.bd.emp[0], r.E0);
  r = run({ margin: -0.05, rho: 0.6, reserve: 0.2 });                   // a real loss: staff step toward target 0, -3% of staff (18 Dec 2026)
  near(r.bd.wage, r.w0); near(r.bd.emp[0], 0.97 * r.E0);
  r = run({ margin: 0.05, rho: 0.6, reserve: 0.2, tau: 'hold' });       // M2: margin 0-10% is no loss: neither
  near(r.bd.wage, r.w0); near(r.bd.emp[0], r.E0); assert.equal(r.bd.cool, 0);
  r = run({ margin: 0.05, rho: 1.0, reserve: 0.2, tau: 'hold' });
  near(r.bd.wage, r.w0); near(r.bd.emp[0], r.E0); assert.equal(r.bd.cool, 0);
  r = run({ margin: -0.05, rho: 0.6, reserve: 0.6 });                    // ride out on the reserve: the wage holds; staff still follow the margin (-3%)
  near(r.bd.wage, r.w0); near(r.bd.emp[0], 0.97 * r.E0);
  r = run({ margin: 0.25, rho: 0.8, reserve: 0 });                       // poor workers, good margin: raise 10%
  near(r.bd.wage, 1.1 * r.w0); assert.equal(r.bd.cool, 4);
  r = run({ margin: 0.25, rho: 1.0, reserve: 0 });                       // not poor: no raise
  near(r.bd.wage, r.w0);
  r = run({ margin: 0.05, rho: 1.25, reserve: 0.2, tau: 'hold' }, (bd) => { bd.wage = 3.5; });   // a cut below the floor 3.461538: none
  near(r.bd.wage, 3.5); near(r.bd.emp[0], r.E0);
});

test('wealth levels (P10 s.7): basket by level, level steps with hysteresis, spending = the basket of the level', () => {
  const C = Float64Array.from([10, 20, 30, 40]);
  // 99 levels (owner decision 16 Dec 2026): λ = L / 24.75, so on this linear table C(L) = 40 L / 99 (baskets at 24.75k)
  near(HH.basketAt(C, 24.75), 10); near(HH.basketAt(C, 49.5), 20); near(HH.basketAt(C, 74.25), 30); near(HH.basketAt(C, 99), 40);
  for (const L of [0, 5, 12, 25, 50, 62, 64, 87, 98]) near(HH.basketAt(C, L), 40 * L / 99);
  const c = (L) => HH.basketAt(C, L);
  assert.equal(HH.levelStep(64, 26.0, C), 64);                          // inside the band 0.98 C(64) 25.34 .. 1.02 C(65) 26.79
  assert.equal(HH.levelStep(64, 1.02 * c(65) + 1e-9, C), 65);           // climb: Lup = 65, max(1, rnd(0.2)) = 1
  assert.equal(HH.levelStep(64, 1.02 * c(74) + 1e-9, C), 66);           // Lup = 74: + rnd(2) = 2
  assert.equal(HH.levelStep(64, 0.98 * c(59) + 1e-9, C), 63);           // fall (not deep): Ldn = 59: - max(1, rnd(0.5)) = 1
  assert.equal(HH.levelStep(64, 0.7 * c(64), C), 64 - Math.floor(0.5 * (64 - 45) + 0.5));   // deep (< 75%): Ldn = 45, 50% of the gap
  assert.equal(HH.levelStep(89, 0, C, { target: 39 }), 84);             // a pin replaces Lup / Ldn: - rnd(5) = 5
  assert.equal(HH.levelStep(44, 0, C, { target: 14, deep: true }), 29); // deep pin: - rnd(15) = 15
  assert.equal(HH.levelStep(98, 1e9, C), 99);                           // top level WL_MAX = 99
  // test model: the t5_a2 Hands' week-0 spending is the basket of their level (stocked market: orders fill)
  const s0 = sim(), { world } = s0, H = world.households, ctx = ctxOf(s0);
  const a2 = S('t5_a2'), g = gi(a2, 'hands');
  P.beginWeek(ctx); P.plan(ctx); LM.openings(ctx); LM.hire(ctx); LM.payWages(ctx);
  near(H.incomeAcc[g], 30 * W0);
  HH.setBudgets(ctx);
  const pr = HH.statePrices(world, T5, LP, a2);
  const Q = HH.groupQ(world, LP, a2, LP.ids.indexOf('hands'), 0);
  const Cg = HH.costs(LP, Q, pr.Pn, pr.Psv, H.heads[g]);
  [14, 20.5, 35, 71.5].forEach((c, k) => near(HH.costs(LP, Q, pr.Pn, pr.Psv, 1)[k], c * WF));
  near(H.spendPlan[g], Math.min(HH.basketAt(Cg, H.wl[g]), Math.max(0, H.cash[g])));
  assert.ok(H.budget[g] <= H.cash[g] + 1e-9);
  // expected level (owner Q6): lower strata 24.75 + 24.75 x literacy 0.30 = 32.175 (λ 1.3); rho = wl / (0.67 x 32.175)
  near(H.rho[g], H.wl[g] / (0.67 * 32.175));
  // plan() unchanged: below Subsistence, needs in table order; above Prosperous half the extra on fine goods
  const pl = HH.plan(LP, Q, pr.Pn, HH.costs(LP, Q, pr.Pn, pr.Psv, 1), 1, 12 * WF, 0.5);
  near(pl.lam, 12 / 14);
  near(pl.Qh[0], 1 * WF);
  near(pl.Qh[1], 0.1 * WF * 2 / 4);
  const C1 = HH.costs(LP, Q, pr.Pn, pr.Psv, 1), top = HH.plan(LP, Q, pr.Pn, C1, 1, C1[3] + 40, 0.5);
  near(top.lam, 4); near(top.spend, C1[3] + 20); near(top.Qh[2], 0.5 * WF + 20 / 40);
});

test('plots (s.6; Victoria 3 subsistence buildings with our stockpiles, Raymond 18 Dec 2026): made onto the shelf and sold; sales and subsistence income paid to the families; no dues', () => {
  const s0 = sim(), { world } = s0, H = world.households, a2 = S('t5_a2');
  H.heads[gi(a2, 'cottagers')] = 100;
  H.cash[gi(a2, 'cottagers')] = 1000; H.cash[gi(a2, 'farmhands')] -= 1000;
  world.nations.landReform[0] = 2;                    // commercialized agriculture: no dues
  const plot = world.buildings.findIndex((b) => b.id === 't5_a2:plots');
  const m0 = moneyTotal(world);
  runWeek(s0);
  const bd = world.buildings[plot];
  near(bd.acct.made, 0.8 * W0 / 10 * 100);
  // a new seller: its first shelf is one week of output, under its normal cover, so it asks above the normal price and
  // its shelf grows until it sells (no start shelf here: the plot had no workers when the world was made)
  for (let k = 0; k < 12 && !(bd.acct.revenue > 0); k++) runWeek(s0);
  assert.ok(bd.acct.revenue > 0 && !(bd.acct.revDues > 0));          // sold; no dues under Commercialized Agriculture
  assert.equal(bd.cash, 0);                                          // everything paid out to the families
  const Pw = plotWorkers(world, s0.tables, a2, 0);
  near(bd.acct.subsist, subsistOf(world, s0.tables, a2) * Pw);       // subsistence income, new money, per plot worker
  near(world.flows.subsist[0], bd.acct.subsist + world.buildings.filter((b) => b.plot && b !== bd && world.states.nation[b.state] === 0).reduce((x, b) => x + (b.acct.subsist ?? 0), 0));
  const rev1 = world.labour.plotRev[a2];
  runWeek(s0);
  near(world.labour.plotWage[a2], rev1 + subsistOf(world, s0.tables, a2));   // the job-switch bar: last week's sales per plot worker + subsistence income
  void m0;
});

test('people façade: hhPayIn / hhPayOut split by basis, capped by cash, money conserved; stateSums', () => {
  const { world } = sim(), a0 = S('t5_a0'), H = world.households;
  const m0 = moneyTotal(world);
  const paid = people.hhPayIn(world, HOLDER.TREASURY, 0, a0, 1000, 'heads');
  near(paid, 1000);
  let inc = 0; for (let p = 0; p < nP; p++) inc += H.incomeAcc[a0 * nP + p];
  near(inc, 1000);
  near(H.incomeAcc[gi(a0, 'farmhands')], 1000 * H.heads[gi(a0, 'farmhands')] / H.pop[a0]);
  people.hhPayIn(world, HOLDER.TREASURY, 0, a0, 50, { prof: 'hands' });
  near(H.incomeAcc[gi(a0, 'hands')], 1000 * H.heads[gi(a0, 'hands')] / H.pop[a0] + 50);
  const out = people.hhPayOut(world, a0, HOLDER.TREASURY, 0, 1e9, 'cash');
  near(out, people.stateSums(world).cash[a0] + out);   // everything they had
  near(people.stateSums(world).cash[a0], 0);
  near(moneyTotal(world), m0);
  assert.equal(people.hhPayOut(world, a0, HOLDER.TREASURY, 0, 10, 'heads'), 0);
});

test('a year on test5: labour-groups check every week (finance off; gold from mines / overseas purses is the only new money, so no money test here)', () => {
  const s0 = createSim({ tables: T5, tablesHash: 'x', seed: '1', finance: false, fiscal: false, pop: false });
  for (let w = 0; w < 52; w++) {
    runWeek(s0);
    assert.deepEqual(labourGroupsCheck.end(s0.world, T5), [], `week ${w}`);
  }
  const u = people.unemployment(s0.world, 0);
  assert.ok(u >= 0 && u <= 1);
});
