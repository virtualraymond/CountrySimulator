// Audit of the investment cluster (specs/AUDIT-investment.md): each mechanism tested on its own, on small hand-built
// worlds or direct calls (no warm-up, no multi-year run; owner direction of 16 Dec 2026).
// The audit's findings were todo tests; with the owner's answers of 16 Dec 2026 (mothballed levels out of K, growth: the
// nation's return decides whether, the state's own return where, reopen before new levels; every other recommendation
// accepted) each is now a 'FIXED Bx' / 'FIXED Mx' test, plus one 'ANSWER' test per answer (end of file).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createWorld, makeBuilding, openCap } from '../core/state.js';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import * as inv from '../core/finance/investment.js';
import * as banks from '../core/finance/banks.js';
import { mothballStep, FIRM } from '../core/finance/firms.js';
import * as stateBuild from '../core/fiscal/statebuild.js';
import { LINE, N_LINE } from '../core/fiscal/consts.js';
import { HOLDER } from '../core/money.js';
import { limitOf, capacityStep, reopenStep, WARM } from '../tools/warmup.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const tbl = (rows) => ({ rows, index: new Map(rows.map((r, i) => [r.id, i])) });
const tm = (name) => JSON.parse(readFileSync(new URL(`../maps/testmodel/${name}.json`, import.meta.url))).rows;
const R = inv.INVEST.RING;

// ---- hand-built world: test-model goods and types, nation na (s0, s1), nation nb (s2); no professions (no staff gate)
function makeTables() {
  return {
    goods: tbl(tm('goods')),
    buildings: tbl(tm('buildings')),
    states: tbl([
      { id: 's0', nation: 'na', pop: 1000, wageWeek: 5, allowed: [] },
      { id: 's1', nation: 'na', pop: 1000, wageWeek: 5, allowed: [] },
      { id: 's2', nation: 'nb', pop: 1000, wageWeek: 5, allowed: [] },
    ]),
    nations: tbl([{ id: 'na', ownersCash: 100000 }, { id: 'nb', ownersCash: 100000 }]),
  };
}
const ctxOf = (tables, world, monthEnd = false) => ({
  tables, world, scratch: {}, date: { monthEnd, month: 0 }, reasons: [],
  reason(r) { this.reasons.push(r); }, alert() {},
});
/** world with mills { id, state, capacity } added BEFORE invest.init (start rings), others after (no start ring). */
function worldWith(tables, atInit, later = []) {
  const world = createWorld(tables);
  for (const m of atInit) world.buildings.push(makeBuilding(tables, { id: m.id, type: m.type ?? 'mill', state: m.state, capacity: m.capacity }));
  inv.init(world, tables);
  for (const m of later) world.buildings.push(makeBuilding(tables, { id: m.id, type: m.type ?? 'mill', state: m.state, capacity: m.capacity }));
  world.nations.banking = new Int8Array(tables.nations.rows.length).fill(banks.BANKING.NONE);   // owners pay all, no loans
  const iron = tables.goods.index.get('iron');
  for (let n = 0; n < tables.nations.rows.length; n++) world.invest.supplyMonth[n * world.dims.nGoods + iron] = 1e6;   // start limit off
  return world;
}
const tIdx = (tables, type) => tables.buildings.index.get(type);
const setRing = (world, tables, s, type, older, recent) => {
  const nT = tables.buildings.rows.length, o = (s * nT + tIdx(tables, type)) * R;
  world.invest.profitRing.fill(older, o, o + 24);
  world.invest.profitRing.fill(recent, o + 24, o + R);
};
const ringAt = (world, tables, s, type) => {
  const nT = tables.buildings.rows.length, o = (s * nT + tIdx(tables, type)) * R;
  return world.invest.profitRing.subarray(o, o + R);
};
const cand = (ctx, n, s, type) => inv.candidates(ctx, n).find((c) => c.state === s && c.type === type);
/** ring value a month per unit that gives return `ret` for candidate c (no pipeline, no shortage, flat ring). */
const ringFor = (c, ret, conf = 60) => ret * c.perUnit.cost / (12 * (0.7 + 0.6 * conf / 100));
const liveSites = (world, s, type) => world.sites.filter((x) => !x.done && !x.abandoned && x.state === s && (!type || x.type === type));

// ---- test5 / full-map worlds (professions on: staff gate, fiscal on: state works queue)
const TEST5 = [new URL('../maps/testmodel/', import.meta.url), new URL('../maps/test5/', import.meta.url)];
const FULL = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const simOf = async (srcs) => { const tables = (await loadTables(srcs)).tables; const sim = createSim({ tables, tablesHash: 'h', seed: 'audit', startYear: 1836 }); return { tables, w: sim.world }; };

// =====================================================================================================================
// 1. Type return per nation (ret_nt, K)
// =====================================================================================================================

test('ret_nt: the ring of a type is capacity-weighted over the nation\'s states only; another nation\'s ring does not leak', () => {
  const tables = makeTables();
  const world = worldWith(tables, [{ id: 'a', state: 0, capacity: 10 }, { id: 'b', state: 1, capacity: 30 }, { id: 'c', state: 2, capacity: 50 }]);
  setRing(world, tables, 0, 'mill', 20, 20);
  setRing(world, tables, 1, 'mill', 40, 40);
  setRing(world, tables, 2, 'mill', -1000, -1000);          // nation nb: must not move nation na's return
  const ctx = ctxOf(tables, world);
  const a = cand(ctx, 0, 0, 'mill'), b = cand(ctx, 0, 1, 'mill');
  const E = inv.expectedProfit((10 * 20 + 30 * 40) / 40, (10 * 20 + 30 * 40) / 40, 60);
  close(a.perUnit.exp, E); close(b.perUnit.exp, E);         // same type return in every state of the nation
  assert.ok(!inv.candidates(ctx, 0).some((c) => c.state === 2), 'nation na never lists nb\'s states');
});

test('ret_nt: steady profits give expected = 12 x monthly x confidence factor (no trend term); a falling ring lowers it more than the mean',
  () => {
    close(inv.expectedProfit(10, 10, 50), 120);
    // extrapolation: recent 6, older 10 -> 12 x (6 - 2) x 1.0 = 48 < 12 x 6
    close(inv.expectedProfit(6, 10, 50), 48);
    assert.ok(inv.expectedProfit(6, 10, 50) < 12 * 6);
  });

test('ret_nt bounds: the ring entry is profit per unit of capacity; a state with no capacity repeats its last month (no division by 0)', () => {
  const tables = makeTables();
  const world = worldWith(tables, [{ id: 'a', state: 0, capacity: 10 }]);
  world.buildings[0].capacity = 0;
  const before = ringAt(world, tables, 0, 'mill')[R - 1];
  for (let w = 0; w < 4; w++) { world.buildings[0].acct.profit = 99; inv.recordProfits(ctxOf(tables, world, w === 3)); }
  const r = ringAt(world, tables, 0, 'mill');
  close(r[R - 1], before);
  assert.ok(r.every(Number.isFinite));
});

test('FIXED B1 ret_nt K: mothballed levels are LEFT OUT of K (owner answer of 16 Dec 2026; replaces answer I)',
  () => {
    const tables = makeTables();
    const world = worldWith(tables, [{ id: 'a', state: 0, capacity: 10 }]);
    world.buildings[0].moth = 5;                              // 5 open levels earn 50 a month
    for (let w = 0; w < 4; w++) { world.buildings[0].acct.profit = 12.5; inv.recordProfits(ctxOf(tables, world, w === 3)); }
    close(ringAt(world, tables, 0, 'mill')[R - 1], 50 / 5);   // per OPEN unit
  });

test('FIXED B2 ret_nt: a new line (state that had no ring) does not drag the nation\'s return down with 35 empty months',
  () => {
    const tables = makeTables();
    // nation na: 10 mills in s0 at the start; a 5-unit mill opens in s1 later (a finished site: no start ring there)
    const world = worldWith(tables, [{ id: 'a', state: 0, capacity: 10 }], [{ id: 'b', state: 1, capacity: 5 }]);
    setRing(world, tables, 0, 'mill', 30, 30);
    for (let w = 0; w < 4; w++) {                              // both earn 30 a unit this month
      world.buildings[0].acct.profit = 10 * 30 / 4; world.buildings[1].acct.profit = 5 * 30 / 4;
      inv.recordProfits(ctxOf(tables, world, w === 3));
    }
    const c = cand(ctxOf(tables, world), 0, 0, 'mill');
    close(c.perUnit.exp, inv.expectedProfit(30, 30, 60), 1e-6);   // every unit earned 30 every month we know of
  });

test('FIXED B5 ret_nt (full map units): a nation that HAS a type is judged by its ring (rule 1), not by the new-line rule',
  async () => {
    const { tables, w } = await simOf(FULL);
    const ctx = { world: w, tables, scratch: {}, reason() {}, date: { monthEnd: true } };
    const n = 0, nT = tables.buildings.rows.length;
    const lv = new Map();
    for (const b of w.buildings) if (!b.plot && !b.closed && w.states.nation[b.state] === n) lv.set(b.type, (lv.get(b.type) ?? 0) + b.capacity);
    const c = inv.candidates(ctx, n).find((x) => x.leg === undefined && !x.place.newLine && lv.get(x.type) >= inv.INVEST.MIN_SIZE && lv.get(x.type) < 5);
    assert.ok(c, 'nation 0 has a type with 0.5-5 levels');
    const t = tIdx(tables, c.type);
    const setAll = (v) => { for (let s = 0; s < w.dims.nStates; s++) if (w.states.nation[s] === n) w.invest.profitRing.fill(v, (s * nT + t) * R, (s * nT + t + 1) * R); };
    setAll(0); const e0 = cand(ctx, n, c.state, c.type).perUnit.exp;
    setAll(1000); const e1 = cand(ctx, n, c.state, c.type).perUnit.exp;
    assert.notEqual(e0, e1, `${c.type}: ${lv.get(c.type).toFixed(2)} levels in the nation, yet its return does not read its profits`);
  });

// =====================================================================================================================
// 2. Hurdle and building equilibrium (profitable types expand, unprofitable ones do not)
// =====================================================================================================================

test('equilibrium: a type at or below the hurdle is never built; well above it, a site starts (plan)', () => {
  const tables = makeTables();
  for (const [gap, builds] of [[-0.05, false], [-1e-6, false], [0.15, true]]) {
    const world = worldWith(tables, [{ id: 'a', state: 0, capacity: 100 }]);
    const ctx = ctxOf(tables, world, true);
    const c0 = cand(ctx, 0, 0, 'mill');
    setRing(world, tables, 0, 'mill', 0, 0);
    const v = ringFor(c0, c0.perUnit.hurdle + gap);
    setRing(world, tables, 0, 'mill', v, v);
    const c = cand(ctx, 0, 0, 'mill');
    close(c.perUnit.ret, c.perUnit.hurdle + gap, 1e-9);
    assert.equal(inv.placeHold(c), builds ? null : 'below_hurdle');
    inv.plan(ctx);
    assert.equal(liveSites(world, 0, 'mill').length > 0, builds, `gap ${gap}`);
  }
});

test('step size: projectSize grows with (return - hurdle), is 0 at or below the hurdle and at most 10% of scale', () => {
  let prev = 0;
  for (let d = 0; d <= 0.5; d += 0.01) {
    const s = inv.projectSize(100, 0.1 + d, 0.1);
    assert.ok(s >= prev - 1e-12); assert.ok(s <= 0.1 * 100 + 1e-12);
    prev = s;
  }
  assert.equal(inv.projectSize(100, 0.1, 0.1), 0);
  assert.equal(inv.projectSize(100, 0.05, 0.1), 0);
});

test('FIXED M1 equilibrium: every profitable, placeable type can start at least MIN_SIZE when cash, staff and materials allow',
  () => {
    const tables = makeTables();
    const world = worldWith(tables, [{ id: 'a', state: 0, capacity: 30 }]);   // scale 30
    const ctx = ctxOf(tables, world, true);
    const c0 = cand(ctx, 0, 0, 'mill');
    const v = ringFor(c0, c0.perUnit.hurdle + 0.02);          // 2 points above the hurdle: profitable
    setRing(world, tables, 0, 'mill', v, v);
    inv.plan(ctx);
    assert.ok(liveSites(world, 0, 'mill').length > 0, 'a profitable type with cash and room expands');
    close(liveSites(world, 0, 'mill')[0].size, inv.INVEST.MIN_SIZE);   // projectSize 0.24 < MIN_SIZE: half a level
  });

test('FIXED M2 step size (full map units): one project on an existing line is at most max(MIN_SIZE, 10% of its capacity)',
  async () => {
    const { tables, w } = await simOf(FULL);
    const ctx = { world: w, tables, scratch: {}, reason() {}, date: { monthEnd: true } };
    let worst = null;
    for (let n = 0; n < w.dims.nNations; n++) {
      for (const c of inv.candidates(ctx, n)) {
        if (c.place.newLine || c.leg !== undefined) continue;
        const capNow = w.buildings.filter((b) => b.state === c.state && b.type === c.type && !b.closed).reduce((a, b) => a + openCap(b), 0);
        if (!(capNow > 0)) continue;
        const maxStep = inv.projectSize(c.scale, c.perUnit.hurdle + 1, c.perUnit.hurdle);   // the largest project
        const ratio = maxStep / Math.max(inv.INVEST.MIN_SIZE, 0.1 * capNow);
        if (!worst || ratio > worst.ratio) worst = { ratio, state: c.state, type: c.type, capNow, scale: c.scale };
      }
    }
    assert.ok(worst.ratio <= 1 + 1e-9, `largest project / max(MIN_SIZE, 10% capacity) = ${worst.ratio.toFixed(2)} (${JSON.stringify(worst)})`);
  });

// =====================================================================================================================
// 3. Growth gates: sells (run), labour room, level limit
// =====================================================================================================================

test('FIXED B4 (replaced): no sells gate on the planned run (reference oversupply rule: run 1); the state\'s own return places growth', () => {
  const tables = makeTables();
  const world = worldWith(tables, [{ id: 'a', state: 0, capacity: 10 }]);
  const bd = world.buildings[0];
  setRing(world, tables, 0, 'mill', 500, 500);              // far above the hurdle, in the nation and in s0
  const ctx = ctxOf(tables, world);
  bd.runPlan = 0.3;                                          // a glut plan no longer holds growth
  assert.equal(inv.placeHold(cand(ctx, 0, 0, 'mill')), null);
  const c = cand(ctx, 0, 0, 'mill');
  assert.equal(c.place.own.ring, true);
  close(c.place.own.ret, c.perUnit.ret);                     // one state in the nation: its own return is the nation's
  assert.equal(inv.placeHold({ ...c, place: { ...c.place, own: { ...c.place.own, ret: c.perUnit.hurdle - 1e-6 } } }), 'state_return');
  assert.equal(inv.placeHold({ ...c, place: { ...c.place, own: { ...c.place.own, ret: c.perUnit.hurdle } } }), null);   // at the hurdle: placed
});

test('labour room: free = jobless + on plots + donors\' jobless - staff of live sites; plan never promises the same workers twice', async () => {
  const { tables, w } = await simOf(TEST5);
  const ctx = { world: w, tables, scratch: {}, reason() {}, date: { monthEnd: true } };
  const s = 1;
  const c0 = cand(ctx, 0, s, 'farm');
  assert.ok(c0.place.staff.prof >= 0 && c0.place.staff.free > 0);
  // a live site of 7 farm units (perCap 1) in s: 7 su fewer free
  inv.startSite(ctx, { state: s, type: 'farm', owner: 0, size: 7, cost: 0, equity: 0, loan: 0, bank: -1 });
  const c1 = cand(ctx, 0, s, 'farm');
  close(c1.place.staff.free, Math.max(0, c0.place.staff.free - 7 * c0.place.staff.perCap));
  // staffCap: free 10, perCap 2, 3 su promised this month -> 3.5 units
  const fake = { place: { staff: { prof: 1, perCap: 2, free: 10 } } };
  close(inv.staffCap(fake, 100, 3), 3.5);
  assert.equal(inv.staffCap(fake, 100, 20), 0);
  assert.equal(inv.staffCap({ place: { staff: { prof: -1, perCap: 0, free: Infinity } } }, 4), 4);
});

test('FIXED M3 labour room counts the unfilled jobs of existing buildings as taken',
  async () => {
    const { tables, w } = await simOf(TEST5);
    const ctx = { world: w, tables, scratch: {}, reason() {}, date: { monthEnd: true } };
    const s = 1;
    const free0 = cand(ctx, 0, s, 'farm').place.staff.free;
    // a new farm vintage of 20 units with no staff yet (as openVintage leaves it): its 20 jobs are wanted now
    w.buildings.push(makeBuilding(tables, { id: 'audit:newfarm', type: 'farm', state: s, capacity: 20 }));
    const free1 = cand(ctx, 0, s, 'farm').place.staff.free;
    assert.ok(free1 <= Math.max(0, free0 - 20) + 1e-9, `free ${free1} after 20 unfilled jobs (was ${free0})`);
  });

test('FIXED B3 level limit: a (state, type) at its level limit (arable slots, deposits, harbour) is held in the game as in the warm-up',
  async () => {
    const { tables, w } = await simOf(FULL);
    const ctx = { world: w, tables, scratch: {}, reason() {}, date: { monthEnd: true } };
    const bd = w.buildings.find((b) => !b.plot && b.type === 'farm' && b.capacity >= limitOf(tables, b, w.buildings) - 1e-9);
    assert.ok(bd, 'the full map has a farm at its arable limit');
    const n = w.states.nation[bd.state];
    const c0 = cand(ctx, n, bd.state, 'farm');
    const v = ringFor(c0, c0.perUnit.hurdle + 0.5);
    for (let s = 0; s < w.dims.nStates; s++) if (w.states.nation[s] === n) setRing(w, tables, s, 'farm', v, v);
    const c = cand(ctx, n, bd.state, 'farm');
    assert.ok(c.perUnit.ret > c.perUnit.hurdle && c.place.own.ret >= c.perUnit.hurdle);
    assert.ok(c.place.room < inv.INVEST.MIN_SIZE, `room ${c.place.room}`);
    assert.equal(inv.placeHold(c), 'limit', 'held at the level limit');
    assert.equal(inv.sizeOf({ ...c, place: { ...c.place, room: 0.7 } }) <= 0.7, true, 'a project never passes the limit');
    assert.equal(limitOf, inv.levelLimit, 'one rule for the game and the warm-up');
  });

// =====================================================================================================================
// 4. New lines only where the state imports (rule 2)
// =====================================================================================================================

test('rule 2: last month\'s buys (buyLocal) vs makes (made less plot output) decide imports; a new line opens only with buys > makes', () => {
  const tables = makeTables();
  const world = worldWith(tables, []);
  const nG = world.dims.nGoods, grain = tables.goods.index.get('grain');
  const nI = world.invest.buyLast.length / world.dims.nStates;
  world.markets.buyLocal = new Float64Array(world.dims.nStates * nG);
  for (let wk = 0; wk < 4; wk++) {
    world.markets.buyLocal[0 * nG + grain] = 10; world.flows.made[0 * nG + grain] = 6;   // s0 buys 40, makes 24
    world.markets.buyLocal[1 * nG + grain] = 5; world.flows.made[1 * nG + grain] = 8;    // s1 buys 20, makes 32
    inv.recordProfits(ctxOf(tables, world, wk === 3));
  }
  close(world.invest.buyLast[0 * nI + grain], 40); close(world.invest.makeLast[0 * nI + grain], 24);
  close(world.invest.buyLast[1 * nI + grain], 20); close(world.invest.makeLast[1 * nI + grain], 32);
  setRing(world, tables, 0, 'farm', 0, 0);
  const ctx = ctxOf(tables, world);
  const f0 = cand(ctx, 0, 0, 'farm'), f1 = cand(ctx, 0, 1, 'farm');
  assert.equal(f0.place.newLine, true); assert.equal(f0.place.imports, true);
  assert.equal(f1.place.newLine, true); assert.equal(f1.place.imports, false);
  const hi = { ...f1, perUnit: { ...f1.perUnit, ret: f1.perUnit.hurdle + 1 } };
  assert.equal(inv.placeHold(hi), 'no_imports');
});

test('FIXED M4 rule 2: a new line is no bigger than the import gap it fills (at least MIN_SIZE)',
  () => {
    const tables = makeTables();
    const world = worldWith(tables, [{ id: 'a', state: 1, capacity: 100 }]);   // the nation has mills (ret_nt), s0 has none
    const nI = world.invest.buyLast.length / world.dims.nStates, cloth = tables.goods.index.get('cloth');
    world.invest.buyLast[0 * nI + cloth] = 1; world.invest.makeLast[0 * nI + cloth] = 0;   // s0 imports 1 cloth a month
    // owner answer N1 (b), 16 Dec 2026: a new line also needs s0's own estimate (today's margin there) >= hurdle; at
    // the base price a mill in s0 just loses, so cloth there is dear (1.5 x base) as in a state that imports it
    world.markets.price[0 * world.dims.nGoods + cloth] = 1.5 * tables.goods.rows[cloth].basePrice;
    const ctx = ctxOf(tables, world, true);
    const c0 = cand(ctx, 0, 0, 'mill');
    const v = ringFor(c0, c0.perUnit.hurdle + 0.5);
    setRing(world, tables, 1, 'mill', v, v);
    inv.plan(ctx);
    const site = liveSites(world, 0, 'mill')[0];
    assert.ok(site, 'a line opens where the state imports');
    const perUnitMonth = (6 / 13) * 52 / 12;                  // cloth a month per mill unit
    assert.ok(site.size * perUnitMonth <= 1 + 1e-9, `line of ${site.size} units makes ${(site.size * perUnitMonth).toFixed(1)} a month for a gap of 1`);
  });

// =====================================================================================================================
// 5. Mothballed levels: reopen before building
// =====================================================================================================================

test('reopen: at month end a mothballed level reopens (one per building) when ret_nt >= hurdle and the good sells', () => {
  const tables = makeTables();
  const world = worldWith(tables, [{ id: 'a', state: 0, capacity: 10 }]);
  const bd = world.buildings[0];
  bd.moth = 3; bd.runPlan = 0.7;                            // 7 open levels all planned
  setRing(world, tables, 0, 'mill', 500, 500);
  world.nations.ownersCash.fill(0);                          // no new projects, only the reopen
  inv.plan(ctxOf(tables, world, true));
  close(bd.moth, 2);
});

test('FIXED M5 reopen first: no new site in a (state, type) that still has mothballed levels',
  () => {
    const tables = makeTables();
    const world = worldWith(tables, [{ id: 'a', state: 0, capacity: 100 }]);
    const bd = world.buildings[0];
    bd.moth = 30; bd.runPlan = 0.7;                           // 70 open levels all planned: sells
    const ctx = ctxOf(tables, world, true);
    const v = ringFor(cand(ctx, 0, 0, 'mill'), 0.6);
    setRing(world, tables, 0, 'mill', v, v);
    inv.plan(ctx);
    assert.ok(bd.moth > 0, 'mothballed levels remain after one reopen');
    assert.equal(liveSites(world, 0, 'mill').length, 0, 'no new mill site while 29 levels stand idle');
    assert.equal(inv.placeHold(cand(ctx, 0, 0, 'mill')), 'mothballed');
  });

test('FIXED M6: a building losing money in its own state is NOT reopened when only the NATION\'s return clears the hurdle (no mothball / reopen cycle)', () => {
  const tables = makeTables();
  const world = worldWith(tables, [{ id: 'a', state: 0, capacity: 10 }, { id: 'b', state: 1, capacity: 90 }]);
  const loser = world.buildings[0];
  setRing(world, tables, 0, 'mill', -50, -50);               // s0 loses
  setRing(world, tables, 1, 'mill', 500, 500);               // s1 earns: the nation's return is far above the hurdle
  world.nations.ownersCash.fill(0);
  const ctx = ctxOf(tables, world, true);
  loser.run = 1; loser.runPlan = 1;
  for (let wk = 0; wk < FIRM.MOTHBALL_WEEKS; wk++) { loser.revE = 1; loser.costE = 2; mothballStep(ctx); }
  close(loser.moth, 1);                                       // 26 loss weeks: one level (10% of built) mothballed
  const c = cand(ctx, 0, 0, 'mill');
  assert.ok(c.perUnit.ret > c.perUnit.hurdle && c.place.own.ret < c.perUnit.hurdle);
  for (let m = 0; m < 6; m++) inv.plan(ctx);                  // month ends: the state's own return stays under the hurdle
  close(loser.moth, 1);
  setRing(world, tables, 0, 'mill', 500, 500);                // it would pay where it stands now: reopens
  inv.plan(ctx);
  assert.equal(loser.moth ?? 0, 0);
});

// =====================================================================================================================
// 6. Construction
// =====================================================================================================================

test('construction: a site whose owners cannot pay its crews stalls, and after STUCK_WEEKS it is abandoned (bounded)', () => {
  const tables = makeTables();
  const world = worldWith(tables, [{ id: 'a', state: 0, capacity: 10 }]);
  world.nations.ownersCash.fill(0);
  const ctx = ctxOf(tables, world);
  const i = inv.startSite(ctx, { state: 0, type: 'mill', owner: 0, size: 1, cost: 1000, equity: 0, loan: 0, bank: -1 });
  const site = world.sites[i];
  for (let wk = 0; wk < inv.INVEST.STUCK_WEEKS + 1 && !site.abandoned; wk++) {
    site.gotWeek.iron = site.want.iron; site.got.iron += site.want.iron;   // materials are not the problem
    inv.progress(ctx);
  }
  assert.equal(site.abandoned, true);
  assert.equal(site.workDone, 0);
});

test('construction: a site with cash and materials finishes in buildWeeks and opens a building of its size', () => {
  const tables = makeTables();
  const world = worldWith(tables, [{ id: 'a', state: 0, capacity: 10 }]);
  const ctx = ctxOf(tables, world);
  world.nations.ownersCash[0] = 1e6;
  const i = inv.startSite(ctx, { state: 0, type: 'mill', owner: 0, size: 2, cost: 5000, equity: 5000, loan: 0, bank: -1 });
  const site = world.sites[i], nB = world.buildings.length;
  let wk = 0;
  for (; wk < 200 && !site.done; wk++) {
    site.gotWeek.iron = site.want.iron; site.got.iron += site.want.iron;
    inv.progress(ctx);
  }
  assert.equal(site.done, true);
  assert.equal(wk, site.weeks);
  assert.equal(world.buildings.length, nB + 1);
  assert.equal(world.buildings.at(-1).capacity, 2);
});

test('FIXED M7 construction: every site ends (finished or abandoned) within a bound, and a dead site does not block its state for ever',
  () => {
    const tables = makeTables();
    const world = worldWith(tables, [{ id: 'a', state: 0, capacity: 10 }]);
    const ctx = ctxOf(tables, world);
    world.nations.ownersCash[0] = 1e6;
    const i = inv.startSite(ctx, { state: 0, type: 'mill', owner: 0, size: 1, cost: 5000, equity: 5000, loan: 0, bank: -1 });
    const site = world.sites[i];
    let wk = 0;
    for (; wk < 3 * 104 && !site.abandoned; wk++) inv.progress(ctx);  // no iron ever arrives (none made, none imported)
    assert.ok(site.done || site.abandoned, `site still live after 6 years: work ${site.workDone}, iron ${site.got.iron}/${site.mat.iron}`);
    assert.equal(wk, inv.INVEST.STUCK_WEEKS, 'abandoned after STUCK_WEEKS weeks with no progress');
    assert.ok(world.nations.ownersCash[0] > 1e6 - 5000 - 1e-6, 'its cash went back to the owners');
  });

test('construction money: loan draws never exceed the credit line set at plan (site debt bounded)', () => {
  const tables = makeTables();
  const world = worldWith(tables, [{ id: 'a', state: 0, capacity: 10 }]);
  world.nations.banking = new Int8Array(2).fill(banks.BANKING.CHARTERED);
  world.nations.ownersCash.fill(0);
  const ctx = ctxOf(tables, world);
  const i = inv.startSite(ctx, { state: 0, type: 'mill', owner: 0, size: 1, cost: 1000, equity: 0, loan: 300, bank: -1 });
  const site = world.sites[i];
  site.credit = 300;                                          // a line with no loan record: draw() lends nothing
  for (let k = 0; k < 10; k++) inv.draw(ctx, i, 1e9);
  assert.ok(site.credit >= 0 && site.credit <= 300);
});

// =====================================================================================================================
// 7. AI state works follow the private rules (owner decision (c))
// =====================================================================================================================

test('FIXED M8 AI works: a queued state_build of an AI nation is started only if it still passes the private rules (placeHold) at its start',
  async () => {
    const { tables, w } = await simOf(TEST5);
    const ctx = { world: w, tables, scratch: {}, reason() {}, date: { monthEnd: true } };
    const n = 0, s = 1;
    const c = cand(ctx, n, s, 'mill');
    assert.ok(inv.placeHold(c) !== null, `the mill in s1 is held now (${inv.placeHold(c)})`);
    const F = stateBuild.ensureState(w);
    w.fiscal.level[n * N_LINE + LINE.STATE_WORKS] = 1;
    w.nations.treasury[n] = 1e9;
    if (w.lawFx?.stateBuild) w.lawFx.stateBuild[n] = 1;      // the Economic system lets the state build mills
    if (F.forced) F.forced[n] = 0;
    assert.ok(stateBuild.lawAllows(w, tables, n, "mill"));
    F.queue.push({ nation: n, state: s, type: 'mill', size: 1, week: 0, priority: false, leg: -1, ai: 1 });   // issued by the AI (M8 (a): AI items only)
    const before = w.sites.length;
    stateBuild.startQueued(ctx, n, 1, 4);
    assert.equal(w.sites.length, before, 'a held candidate does not start');
    assert.ok(!F.queue.some((q) => q.nation === n), 'the held AI item is dropped from the queue');
    // a player's item is unchanged (no re-check)
    F.queue.push({ nation: n, state: s, type: 'mill', size: 1, week: 0, priority: false, leg: -1 });
    stateBuild.startQueued(ctx, n, 1, 4);
    assert.equal(w.sites.length, before + 1, 'the player\'s item starts');
    // the command path tags the AI's items (cmd.src 'ai', core/ai/util.js issue)
    const { COMMANDS } = await import('../core/commands/index.js');
    const cctx = { ...ctx, alert() {} };
    COMMANDS.state_build(cctx, { kind: 'state_build', nation: tables.nations.rows[n].id, args: { state: tables.states.rows[s].id, type: 'mill' }, src: 'ai' });
    COMMANDS.state_build(cctx, { kind: 'state_build', nation: tables.nations.rows[n].id, args: { state: tables.states.rows[s].id, type: 'mill' } });
    assert.deepEqual(F.queue.filter((q) => q.nation === n).map((q) => q.ai ?? 0), [1, 0]);
  });

// =====================================================================================================================
// 8. Owner answers of 16 Dec 2026 (one test each; K out of mothballed levels: FIXED B1 above and the warm-up test here)
// =====================================================================================================================

test('ANSWER growth: the nation\'s return decides WHETHER a type is built; only states whose own return >= hurdle get it', () => {
  const tables = makeTables();
  const run = (own0, own1) => {
    const world = worldWith(tables, [{ id: 'a', state: 0, capacity: 50 }, { id: 'b', state: 1, capacity: 50 }]);
    const ctx = ctxOf(tables, world, true);
    const c0 = cand(ctx, 0, 0, 'mill'), h = c0.perUnit.hurdle;
    const v0 = ringFor(c0, h + own0), v1 = ringFor(c0, h + own1);
    setRing(world, tables, 0, 'mill', v0, v0); setRing(world, tables, 1, 'mill', v1, v1);
    const a = cand(ctx, 0, 0, 'mill'), b = cand(ctx, 0, 1, 'mill');
    close(a.perUnit.ret, b.perUnit.ret);                         // one return for the type in the nation
    close(a.perUnit.ret, h + (own0 + own1) / 2, 1e-9);           // equal open capacity: the mean of the states
    close(a.place.own.ret, h + own0, 1e-9); close(b.place.own.ret, h + own1, 1e-9);
    inv.plan(ctx);
    return { a, b, s0: liveSites(world, 0, 'mill').length, s1: liveSites(world, 1, 'mill').length };
  };
  // nation above the hurdle (+0.1): s0 pays where it stands (+0.4) and grows; s1 (-0.2) does not
  const x = run(0.4, -0.2);
  assert.equal(inv.placeHold(x.a), null); assert.equal(inv.placeHold(x.b), 'state_return');
  assert.ok(x.s0 > 0); assert.equal(x.s1, 0);
  // nation under the hurdle (-0.2): nothing anywhere, even in s0 whose own return clears it (+0.1)
  const y = run(0.1, -0.5);
  assert.equal(inv.placeHold(y.a), 'below_hurdle');
  assert.equal(y.s0 + y.s1, 0);
});

test('ANSWER reopen: a mothballed level reopens only when the nation\'s AND the state\'s own return clear the hurdle; a state with no open level reads today\'s margin there', () => {
  const tables = makeTables();
  const world = worldWith(tables, [{ id: 'a', state: 0, capacity: 10 }, { id: 'b', state: 1, capacity: 90 }]);
  const bd = world.buildings[0];
  bd.moth = 10; bd.mothballed = true; bd.run = 0;           // s0's mills all mothballed: no own ring (out of K)
  setRing(world, tables, 1, 'mill', 500, 500);              // the nation's return (s1) far above the hurdle
  setRing(world, tables, 0, 'mill', 500, 500);              // s0's frozen ring is NOT read: it has no open level
  world.nations.ownersCash.fill(0);
  const ctx = ctxOf(tables, world, true);
  const c = cand(ctx, 0, 0, 'mill');
  assert.equal(c.place.own.ring, false);
  // today's full-run margin of a test-model mill at base prices is below the hurdle: the state's own return holds it
  assert.ok(c.place.own.ret < c.perUnit.hurdle && c.perUnit.ret > c.perUnit.hurdle);
  inv.plan(ctx);
  close(bd.moth, 10);
  // dear cloth: today's margin in s0 pays: one level (10% of built) reopens a month
  const cloth = tables.goods.index.get('cloth');
  world.markets.price[0 * world.dims.nGoods + cloth] *= 3;
  assert.ok(cand(ctx, 0, 0, 'mill').place.own.ret >= c.perUnit.hurdle);
  inv.plan(ctx);
  close(bd.moth, 9);
  assert.equal(bd.mothballed, false);
});

test('ANSWER K (warm-up): ret_nt and ret_st divide by OPEN capacity; growth only in states whose own return >= h_A and with no mothballed level left (reopen first)', async () => {
  const { tables, w } = await simOf(TEST5);
  const LP = (await import('../core/labour/params.js')).labourParams(tables);
  const ids = ['t5_a1:mill', 't5_a2:mill'].map((id) => w.buildings.findIndex((b) => b.id === id));
  const [a, m] = ids, n = w.states.nation[w.buildings[a].state];
  assert.equal(w.states.nation[w.buildings[m].state], n);
  const P = WARM.PROFIT_WEEKS, nB = w.buildings.length;
  const bs = { ring13: Array.from({ length: nB }, () => new Float64Array(P)), n13: new Float64Array(nB), runM: new Float64Array(nB), wkM: new Float64Array(nB).fill(4) };
  const set = (b, ret) => { bs.n13[b] = P; bs.ring13[b].fill(ret * openCap(w.buildings[b]) * 100 / 52); };   // cost 100 a level
  const room = new Float64Array(w.dims.nStates * LP.nP).fill(WARM.ROOM_CAP);
  const only = (bd) => bd.type === 'mill' && !bd.plot && w.states.nation[bd.state] === n;
  const D = { up: 0, own: 0, moth: 0, room: 0, limit: 0 }, dec = () => D;
  w.buildings[m].moth = w.buildings[m].capacity / 4;        // a quarter of a2's mill mothballed: out of K
  set(a, 0.30); set(m, -0.05);
  const K = [a, m].map((b) => openCap(w.buildings[b])), c0 = [a, m].map((b) => w.buildings[b].capacity);
  for (const bd of w.buildings) if (only(bd) && !ids.includes(w.buildings.indexOf(bd))) bs.n13[w.buildings.indexOf(bd)] = 0;
  const hA = 0.1;
  const ret = capacityStep(w, tables, LP, bs, room, () => 100, hA, only, dec);
  const rN = (0.30 * K[0] - 0.05 * K[1]) / (K[0] + K[1]);
  close(ret.get(`${n}|mill`), rN, 1e-12);                     // K = open levels
  close(ret.byState.get(`${w.buildings[m].state}|mill`), -0.05, 1e-12);
  assert.ok(w.buildings[a].capacity > c0[0], 'a1 (own 0.30) grows');
  assert.equal(w.buildings[m].capacity, c0[1], 'a2 (own -0.05, mothballed levels) does not');
  assert.ok(D.own > 0);
  // a2 pays where it stands but still has mothballed levels: held for them (they reopen first), and reopenStep reopens one
  set(m, 0.30);
  const D2 = { up: 0, own: 0, moth: 0, room: 0, limit: 0, reopen: 0 };
  const ret2 = capacityStep(w, tables, LP, bs, room, () => 100, hA, only, () => D2);
  assert.equal(w.buildings[m].capacity, c0[1]); assert.ok(D2.moth > 0 && D2.own === 0);
  const moth0 = w.buildings[m].moth;
  reopenStep(w, tables, bs, ret2, () => 100, null, hA, only, () => D2);
  assert.ok(w.buildings[m].moth < moth0 && D2.reopen > 0);
  // own return under h_A: no reopening although the nation's return clears it
  const m1 = w.buildings[m].moth;
  reopenStep(w, tables, bs, Object.assign(new Map([[`${n}|mill`, 0.3]]), { byState: new Map([[`${w.buildings[m].state}|mill`, 0.05]]) }), () => 100, null, hA, only, () => D2);
  assert.equal(w.buildings[m].moth, m1);
});

// Owner answers of 16 Dec 2026 to the investment fix's new questions N1 and N2.
test('ANSWER N1 (b): a NEW line also needs the state\'s own estimate (today\'s full-run margin there) >= hurdle, besides rule 2 and the nation\'s return', () => {
  const tables = makeTables();
  const world = worldWith(tables, [{ id: 'a', state: 1, capacity: 100 }]);   // the nation has mills (ret_nt); s0 has none
  const nI = world.invest.buyLast.length / world.dims.nStates, cloth = tables.goods.index.get('cloth');
  world.invest.buyLast[0 * nI + cloth] = 50; world.invest.makeLast[0 * nI + cloth] = 0;   // s0 imports cloth (rule 2)
  const ctx = ctxOf(tables, world, true);
  const c0 = cand(ctx, 0, 0, 'mill');
  const v = ringFor(c0, c0.perUnit.hurdle + 0.5);
  setRing(world, tables, 1, 'mill', v, v);                               // the nation's return clears the hurdle
  const c = cand(ctx, 0, 0, 'mill');
  assert.equal(c.place.newLine, true); assert.equal(c.place.own.ring, false);
  assert.ok(c.perUnit.ret > c.perUnit.hurdle);
  const at = (ownRet) => inv.placeHold({ ...c, place: { ...c.place, own: { ...c.place.own, ret: ownRet } } });
  assert.equal(at(c.perUnit.hurdle - 1e-6), 'state_return', 'today\'s margin in s0 under the hurdle: no new line there');
  assert.equal(at(c.perUnit.hurdle), null, 'at the hurdle: placed');
  // the estimate is today's full-run margin there (the new-line rule), so the hold follows the state's prices
  const cl = world.markets.price[0 * world.dims.nGoods + cloth];
  world.markets.price[0 * world.dims.nGoods + cloth] = 0.01 * cl;          // cloth worth nothing in s0 now
  const low = cand(ctx, 0, 0, 'mill');
  assert.ok(low.place.own.ret < low.perUnit.hurdle);
  assert.equal(inv.placeHold(low), 'state_return');
  inv.plan(ctx);
  assert.equal(liveSites(world, 0, 'mill').length, 0, 'no site where the state\'s own estimate is under the hurdle');
});

test('ANSWER N2 (a): AI state works sites keep their own 2-site pool per state, separate from the owners\' 2', () => {
  const tables = makeTables();
  const world = worldWith(tables, [{ id: 'a', state: 0, capacity: 100 }]);
  const ctx = ctxOf(tables, world, true);
  const c0 = cand(ctx, 0, 0, 'mill');
  const v = ringFor(c0, c0.perUnit.hurdle + 0.5);
  setRing(world, tables, 0, 'mill', v, v);
  assert.equal(inv.placeHold(cand(ctx, 0, 0, 'mill')), null);
  const site = (ownerType, purpose) => ({ id: `x${world.sites.length}`, state: 0, type: 'farm', owner: 0, ownerType, purpose,
    done: false, abandoned: false, size: 1 });
  const q = { state: 0, type: 'mill', size: 1, leg: -1 };
  world.sites.push(site(HOLDER.OWNERS, 'private'), site(HOLDER.OWNERS, 'private'));   // the owners' 2 are taken
  const r1 = inv.queuedCheck(ctx, 0, q);
  assert.ok(!('wait' in r1) && !('drop' in r1), `two owners' sites do not stop a state site (${JSON.stringify(r1)})`);
  world.sites.push(site(HOLDER.TREASURY, 'state'), site(HOLDER.TREASURY, 'state'));   // the state's own 2 are taken
  assert.deepEqual(inv.queuedCheck(ctx, 0, q), { wait: 'max_sites' });
  // and the other way: the state's sites do not count against the owners' 2 (plan starts an owners' site)
  world.sites = world.sites.filter((x) => x.ownerType === HOLDER.TREASURY);
  inv.plan(ctx);
  assert.ok(world.sites.some((x) => x.ownerType !== HOLDER.TREASURY && x.type === 'mill' && !x.done), 'the owners still build beside 2 state sites');
});
