// Owner answers of 16 Dec 2026 to the convergence round's questions E-G and the unclaimed lands (specs/P10-employment.md,
// top owner block): E mothballing per level and reopening (firms.mothballStep / reopenLevel, production.plan and
// decay, labour.needs, investment.reopen, tools/warmup.js reopenStep), F the glut rule for service buildings
// (REPLACED 16 Dec 2026 by the reference oversupply rule, market audit: every building plans run 1), G T1 gated by any of rule 1's gates (tools/warmup.js t1Wrong), the unclaimed
// lands' spending capped at revenue with no borrowing (fiscal/budget.js capToRevenue, bonds.weekly). Owner answers I
// (FLIPPED 16 Dec 2026 by the owner's answer to the investment audit: mothballed levels are OUT of K of ret_nt;
// investment.recordProfits / candidates, tools/warmup.js capacityStep; the reopen gate's sells test became the state's
// own return) and J
// (svcSales frozen into the start tables: createWorld, warmup reloadCheck; J (c), traders ask for all freight while
// carriers run under 1, is moot under the reference rule: carriers always plan run 1).
// Stage A side over a year on test5: scenarios/p10_round5_answers.json.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { mothCap, openCap } from '../core/state.js';
import { mothballStep, reopenLevel, levelOf, FIRM } from '../core/finance/firms.js';
import { recipeOf, mainService } from '../core/production.js';
import { reopen, recordProfits, INVEST } from '../core/finance/investment.js';
import { createWorld } from '../core/state.js';
import { MODE } from '../core/trade/legs.js';
import { listServices } from '../core/state.js';
import { capToRevenue, noBorrow } from '../core/fiscal/budget.js';
import { LINE, N_LINE } from '../core/fiscal/consts.js';
import * as bonds from '../core/finance/bonds.js';
import { reopenStep, t1Wrong, capacityStep, reloadCheck, WARM } from '../tools/warmup.js';

const TEST5 = [new URL('../maps/testmodel/', import.meta.url), new URL('../maps/test5/', import.meta.url)];
const load = async () => (await loadTables(TEST5)).tables;
const sim5 = async (opts = {}) => { const tables = await load(); const sim = createSim({ tables, tablesHash: 'h', seed: 'r5', startYear: 1836, ...opts }); return { tables, sim, w: sim.world }; };
const idx = (w, id) => w.buildings.findIndex((b) => b.id === id);

// (firms audit of 16 Dec 2026: a loss week is a margin EMA below 0, Q3 (a); a test-model level is 10% of built, Q5 (a))
test('E: 26 loss weeks mothball one level at a time; the last level mothballs the building (run 0)', async () => {
  const { tables, w } = await sim5();
  const b = idx(w, 't5_a0:mill'), bd = w.buildings[b];
  bd.capacity = 40; bd.built = 40; bd.run = 1;
  const L = levelOf(tables, bd);
  assert.equal(L, 4);
  const reasons = [], ctx = { world: w, tables, reason: (r) => reasons.push(r) };
  bd.revE = 1; bd.costE = 2; bd.lossWeeks = FIRM.MOTHBALL_WEEKS - 1;
  mothballStep(ctx);
  assert.equal(bd.moth, 4); assert.equal(bd.mothballed, false);
  assert.equal(openCap(bd), 36); assert.equal(bd.run, 36 / 40); assert.equal(bd.lossWeeks, 0);
  bd.moth = 38; bd.lossWeeks = FIRM.MOTHBALL_WEEKS - 1;   // 2 open: less than a level
  mothballStep(ctx);
  assert.equal(bd.mothballed, true); assert.equal(bd.run, 0); assert.equal(mothCap(bd), 40); assert.equal(openCap(bd), 0);
  assert.deepEqual(reasons.filter((r) => r.act === 'mothball').map((r) => r.amount), [4, 2]);
});

test('E: mothballed levels run 0, have no staff and wear at the idle rate (one week of the game)', async () => {
  const { tables, sim, w } = await sim5();
  runWeek(sim);
  const b = idx(w, 't5_a1:mill'), bd = w.buildings[b], K = bd.capacity;
  bd.moth = K / 2;
  const m0 = bd.moth;
  runWeek(sim);
  assert.ok(bd.runPlan <= (K - m0) / K + 1e-12, `planned run ${bd.runPlan} <= open share ${(K - m0) / K}`);
  assert.ok(bd.run <= (K - m0) / K + 1e-12);
  assert.ok(Math.abs(bd.capStaff - (K - m0)) < 1e-9 * K, 'staff lines sized on the open levels');
  assert.ok(bd.moth < m0 && bd.moth > 0.99 * m0, 'mothballed levels wear at the idle rate');
  assert.ok(bd.moth <= bd.capacity);
});

test('E: reopenLevel gives back one level; the game reopens only at or above the hurdle where the state\'s own return clears it too', async () => {
  const { tables, w } = await sim5();
  const b = idx(w, 't5_a1:mill'), bd = w.buildings[b];
  const reasons = [], ctx = { world: w, tables, reason: (r) => reasons.push(r) };
  const L = levelOf(tables, bd, FIRM.REOPEN_LEVEL);   // test model: 10% of built (firms audit Q5 (a))
  assert.equal(L, 62);
  bd.moth = 2.5 * L;
  assert.equal(reopenLevel(ctx, b), L); assert.equal(bd.moth, 1.5 * L);
  const n = w.states.nation[bd.state];
  // place.own: the state's own return of the type (investment audit M6 (a), owner answer of 16 Dec 2026; was the sells gate)
  const cand = (ret, own) => [{ state: bd.state, type: bd.type, perUnit: { ret, hurdle: 0.1 }, place: { own: { ret: own } } }];
  reopen(ctx, n, cand(0.09, 0.2)); assert.equal(bd.moth, 1.5 * L, 'below the hurdle: stays');
  reopen(ctx, n, cand(0.2, 0.0999)); assert.equal(bd.moth, 1.5 * L, 'the state\'s own return under the hurdle: stays');
  reopen(ctx, n, cand(0.1, 0.1)); assert.equal(bd.moth, 0.5 * L, 'both at the hurdle: one level');
  reopen(ctx, n, cand(0.2, 0.2)); assert.equal(bd.moth, undefined); assert.equal(mothCap(bd), 0);
  assert.deepEqual(reasons.filter((r) => r.act === 'reopen').map((r) => r.amount), [L, L, 0.5 * L]);
});

test('E: warm-up reopenStep: ret_nt >= h_A and the state\'s own return ret_st >= h_A (was: month run >= GROW_RUN)', async () => {
  const { tables, w } = await sim5({ finance: false });
  const b = idx(w, 't5_a1:mill'), bd = w.buildings[b], n = w.states.nation[bd.state];
  const bs = { runM: w.buildings.map(() => 0), wkM: w.buildings.map(() => 4) };
  const dec = new Map(), decOf = (t, m) => { const k = `${m}|${t}`; if (!dec.has(k)) dec.set(k, { reopen: 0 }); return dec.get(k); };
  const step = (r, own) => {
    const m = new Map([[`${n}|${bd.type}`, r]]);
    m.byState = new Map([[`${bd.state}|${bd.type}`, own]]);
    reopenStep(w, tables, bs, m, () => 1, null, 0.1, (x) => !x.plot, decOf);
  };
  const L = levelOf(tables, bd, FIRM.REOPEN_LEVEL);   // test model: 10% of built (firms audit Q5 (a), 16 Dec 2026)
  bd.moth = 3 * L;
  step(0.05, 1); assert.equal(bd.moth, 3 * L);
  bs.runM[b] = 0;                                      // the run no longer matters (reference oversupply rule)
  step(0.2, 0.0999); assert.equal(bd.moth, 3 * L);
  step(0.2, 0.1); assert.equal(bd.moth, 2 * L);
  assert.equal(dec.get(`${n}|${bd.type}`).reopen, L);
});

// F replaced (owner answer of 16 Dec 2026 to the market audit: reference oversupply rule): service buildings plan a
// full run of their open levels and offer it all; over-capacity shows in the price, not in the run.
test('F (replaced): service buildings plan run 1 of their open levels whatever their sales (reference rule)', async () => {
  const { tables, sim, w } = await sim5();
  const b = idx(w, 't5_a0:wagons'), bd = w.buildings[b], so = mainService(recipeOf(tables, bd));
  assert.ok(so, 'wagons sell a service and no good');
  for (let k = 0; k < 6; k++) {
    runWeek(sim);
    const cap = bd.moth > 0 ? openCap(bd) / bd.capacity : 1;
    assert.equal(bd.runPlan, cap, `week ${w.week}: planned run = open share`);
  }
});

test('Unclaimed lands: spending capped at revenue (capToRevenue) and no deficit bonds', async () => {
  const tables = await load();
  const nrows = tables.nations.rows.map((r, i) => (i === 1 ? { ...r, playable: false } : r));
  const t2 = { ...tables, nations: { ...tables.nations, rows: nrows } };
  const sim = createSim({ tables: t2, tablesHash: 'h', seed: 'r5', startYear: 1836 }), w = sim.world, F = w.fiscal;
  assert.equal(noBorrow(t2, 1), true); assert.equal(noBorrow(t2, 0), false);
  const reasons = [], ctx = { world: w, tables: t2, reason: (r) => reasons.push(r), alert() {}, date: { monthEnd: false } };
  w.week = 10;
  for (let j = 0; j < 4; j++) F.taxRing[52 + 10 - j] = 25;            // the month's taxes: 100
  F.spendMonth[1] = 160; w.nations.treasury[1] = -20;                    // allowed: 100 - 20 = 80
  F.lineMonth[1] = 160;                                                   // all of it on lines 0-7 (answer M5's P)
  const lv0 = Array.from({ length: N_LINE }, (_, l) => F.level[N_LINE + l]);
  capToRevenue(ctx, 1, 4);
  for (let l = 0; l < N_LINE; l++) assert.equal(F.level[N_LINE + l], l <= LINE.RELIEF ? lv0[l] * 0.5 : lv0[l]);
  assert.equal(reasons.filter((r) => r.act === 'revenue_cap').length, 1);
  F.spendMonth[1] = 50; capToRevenue(ctx, 1, 4);                         // under revenue: unchanged
  assert.equal(F.level[N_LINE + LINE.ADMIN], lv0[LINE.ADMIN] * 0.5);
  // bonds: the claimed nation borrows its deficit, the unclaimed one does not (a farm's value added gives nation 0 a
  // credit limit: owner answer K (a), the limit is hard)
  w.buildings.find((b) => w.states.nation[b.state] === 0 && b.acct).acct.revenue = 100;
  const d0 = Float64Array.from(w.nations.debt);
  w.nations.treasury[0] = -50; w.nations.treasury[1] = -50;
  bonds.weekly(ctx);
  assert.ok(w.nations.debt[0] > d0[0], 'a claimed nation issues a deficit bond');
  assert.equal(w.nations.debt[1], d0[1]); assert.equal(w.nations.treasury[1], -50);
});

test('G: T1 counts a profitable (nation, type) held by any growth gate as constrained (t1Wrong)', () => {
  // gates (investment audit answers of 16 Dec 2026): own = the state's own return under h_A (was run, the sells gate),
  // moth = mothballed levels reopen first, room, limit
  const hA = 0.1, row = (dec) => ({ uncon: true, ret: hA + 0.05, dcap: -0.03, dec });
  const none = { own: 0, moth: 0, room: 0, limit: 0 };
  assert.equal(t1Wrong(row(null), hA), true);
  assert.equal(t1Wrong(row(none), hA), true);
  for (const g of ['own', 'moth', 'room', 'limit']) assert.equal(t1Wrong(row({ ...none, [g]: 0.01 }), hA), false, g);
  assert.equal(t1Wrong(row({ ...none, own: 0.1, room: 0.01 }), hA), false);   // more than one gate (was wrong under Q5)
  assert.equal(t1Wrong({ uncon: true, ret: hA - 0.05, dcap: 0.02, dec: { ...none, own: 1 } }, hA), true);   // losing and grew
});

test('I (flipped): game rings divide the month\'s profit by the OPEN capacity, mothballed levels out of K', async () => {
  const { tables, sim, w } = await sim5();
  runWeek(sim);
  const b = idx(w, 't5_a1:mill'), bd = w.buildings[b], inv = w.invest;
  const nT = tables.buildings.rows.length, t = tables.buildings.index.get(bd.type), c = bd.state * nT + t;
  bd.moth = bd.capacity / 2;
  let K = 0;
  for (const x of w.buildings) if (!x.closed && x.state === bd.state && x.type === bd.type) K += openCap(x);
  for (const x of w.buildings) if (x.acct) x.acct.profit = 0;
  bd.acct.profit = 12;
  inv.profitCell.fill(0);
  recordProfits({ world: w, tables, scratch: {}, reason() {}, alert() {}, date: { monthEnd: true } });
  const R = INVEST.RING, last = inv.profitRing[c * R + R - 1];
  assert.ok(Math.abs(last - 12 / K) < 1e-12 * Math.max(1, 12 / K), `ring ${last} = 12 / open K ${K} (not 12 / all ${bd.capacity})`);
});

test('I (flipped): warm-up ret_nt divides by the OPEN capacity, mothballed levels out of K (capacityStep)', async () => {
  const { tables, w } = await sim5({ finance: false });
  const a = idx(w, 't5_a1:mill'), m = idx(w, 't5_a2:mill');
  const n = w.states.nation[w.buildings[a].state];
  assert.equal(w.states.nation[w.buildings[m].state], n);
  const P = WARM.PROFIT_WEEKS, bs = { ring13: [], n13: [], runM: [], wkM: [] };
  w.buildings.forEach((_, b) => { bs.ring13.push(new Float64Array(P)); bs.n13.push(0); bs.runM.push(0); bs.wkM.push(1); });
  for (const b of [a, m]) { bs.ring13[b].fill(1); bs.n13[b] = P; }
  w.buildings[m].moth = w.buildings[m].capacity / 4;
  const caps = [a, m].map((b) => openCap(w.buildings[b])), c0 = [a, m].map((b) => w.buildings[b].capacity);
  const dec = () => ({ up: 0, own: 0, moth: 0, room: 0, limit: 0 });
  const only = (bd) => bd.type === w.buildings[a].type && !bd.plot;
  const ret = capacityStep(w, tables, null, bs, null, () => 1, 1e9, only, dec);   // hurdle out of reach: no growth
  const want = 2 * 52 * P / P / (caps[0] + caps[1]);
  assert.ok(Math.abs(ret.get(`${n}|${w.buildings[a].type}`) - want) < 1e-12 * want, 'K = open capacity of the nation\'s buildings of the type');
  assert.deepEqual([a, m].map((b) => w.buildings[b].capacity), c0, 'no growth under the hurdle');
});

test('J (b): start tables carry svcSales; createWorld loads it and the reload check compares it', async () => {
  const tables = await load();
  const rows = tables.startBuildings.rows.map((r) => (r.id === 't5_a0:wagons' ? { ...r, svcSales: 6 } : r));
  const t2 = { ...tables, startBuildings: { ...tables.startBuildings, rows } };
  const w = createWorld(t2), bd = w.buildings[idx(w, 't5_a0:wagons')];
  assert.equal(bd.svcSales, 6);
  const so = mainService(recipeOf(t2, bd));
  const sim = createSim({ tables: t2, tablesHash: 'h', seed: 'r5', startYear: 1836 });
  const bd0 = sim.world.buildings[idx(sim.world, 't5_a0:wagons')];
  assert.ok(so);
  runWeek(sim);
  // reference oversupply rule (16 Dec 2026): the frozen sales EMA no longer sets the run (svcSales is kept data only)
  assert.equal(bd0.runPlan, 1, 'week 0 plans a full run');
  const fr = (sv) => rows.map((r) => ({ ...r, held: {}, ...(r.id === 't5_a0:wagons' ? { svcSales: sv } : {}) }));
  const frozen = (sv) => ({ startBuildings: fr(sv), startHouseholds: [], startStates: [], startNations: [], startMarkets: [] });
  assert.ok(reloadCheck(t2, frozen(5)).includes('building t5_a0:wagons: sales'));
  assert.ok(!reloadCheck(t2, frozen(6)).some((x) => x.endsWith(': sales')));
});

// J (c) moot (reference rule of 16 Dec 2026): carriers always plan run 1, so no route is left without a carry for it;
// a carry held on a full freight market now holds instead of growing (market audit T3, tests/audit-market.test.js).
test('J (c) (moot): carriers plan run 1 every week, so production has no "under 1" flag for traders', async () => {
  const { tables, sim, w } = await sim5();
  const P = await import('../core/production.js');
  assert.equal(P.svcUnder, undefined);
  for (let wk = 0; wk < 4; wk++) {
    runWeek(sim);
    for (const x of w.buildings) {
      if (x.plot || x.closed || !mainService(recipeOf(tables, x))) continue;
      assert.equal(x.runPlan, x.moth > 0 ? openCap(x) / x.capacity : 1, `${x.id} week ${w.week}`);
    }
  }
});
