// Audit of the firms cluster (specs/AUDIT-firms.md): building reserves (fill, cap, ride-out), losses passed to the
// owners (cover; the owners' pool below 0), dividends, mothballing (26 loss weeks, one level) and reopening, idle decay,
// the glut rule for goods and services (planRun, svcRun, svcSales, the KEEP staff floor), and the freight asks to the
// traders (svcUnder, nextCarry). Each mechanism is driven on its own on a test5 world through the real functions
// (production.plan / settle / decay, firms.mothballStep / cover / reopenLevel, investment.reopen / recordProfits,
// labour needs); no multi-week game runs. Tests marked { todo: 'FINDING ...' } fail on the current code by design:
// each names its finding in specs/AUDIT-firms.md (B = bug, Q = model question) and stays out of the pass count.
// Owner answers of 16 Dec 2026 (fixed here, see the report's FIXED marks): the reference oversupply rule replaces the
// glut rule (goods and services) and makes Q1 and the freight asks (J (c)) moot; B1, B2, Q3 (a), Q4 (b), Q5 (a), Q6 (a).
// B3 and Q2 (investment.js) were fixed by the investment fix (owner answers of 16 Dec 2026): FIXED below.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import { mothCap, openCap } from '../core/state.js';
import { HOLDER, pay, moneyTotal } from '../core/money.js';
import * as P from '../core/production.js';
import { mothballStep, reopenLevel, cover, levelOf, FIRM } from '../core/finance/firms.js';
import { HOOKS, INCOME } from '../core/hooks.js';
import { reopen, recordProfits, INVEST } from '../core/finance/investment.js';
import { needs, decide } from '../core/labour/market.js';
import { P10, KEEP, depositShare, fillWeeks } from '../core/labour/params.js';
import { nextCarry, TRADE } from '../core/trade/traders.js';
import { listServices } from '../core/state.js';

const TEST5 = [new URL('../maps/testmodel/', import.meta.url), new URL('../maps/test5/', import.meta.url)];
let TABLES = null;
const load = async () => (TABLES ??= (await loadTables(TEST5)).tables);

/** A test5 world with no building loans (svc 0 unless a test adds one) and a ctx for direct stage calls. */
async function world() {
  const tables = await load();
  const sim = createSim({ tables, tablesHash: 'h', seed: 'audit-firms', startYear: 1836 });
  const w = sim.world;
  for (const bd of w.buildings) bd.loanIds = [];
  const reasons = [], alerts = [];
  const ctx = { world: w, tables, scratch: {}, date: { monthEnd: false }, reason: (r) => reasons.push(r), alert: (a) => alerts.push(a) };
  const idx = (id) => w.buildings.findIndex((b) => b.id === id);
  return { tables, w, ctx, reasons, alerts, idx };
}

/** One settle week of building b with revenue R and costs C (money moved from / to its nation's treasury first). */
function settleWeek(ctx, b, R, C) {
  const w = ctx.world, bd = w.buildings[b], n = w.states.nation[bd.state];
  P.beginWeek(ctx);
  bd.acct.revenue = R; bd.acct.wages = C;
  if (C > 0) pay(w, HOLDER.BUILDING, b, HOLDER.TREASURY, n, C);       // wages leave first (cash may go below 0)
  if (R > 0) pay(w, HOLDER.TREASURY, n, HOLDER.BUILDING, b, R);
  P.settle(ctx);
}

// ------------------------------------------------------------------ reserves and dividends (production.settle)

test('reserve: deposit share is the reference band (fill 26/52/78 weeks at return 25/15/5%, kept 25-50% of profit)', () => {
  assert.equal(fillWeeks(0.30), 26); assert.equal(fillWeeks(0.15), 52); assert.equal(fillWeeks(0.02), 78);
  assert.equal(fillWeeks(0.20), 39);
  assert.equal(depositShare(400, 1, 0.3), P10.DEP_MAX);             // tiny profit: at most half kept
  assert.equal(depositShare(400, 1e6, 0.3), P10.DEP_MIN);           // huge profit: at least a quarter kept
  assert.equal(depositShare(400, -5, 0.3), P10.DEP_MIN);
  assert.ok(Math.abs(depositShare(400, 400 / (52 * 0.4), 0.15) - 0.4) < 1e-12);
});

test('reserve: an empty reserve fills in fillWeeks (within the 25-50% clamp), then every profit is paid out; money conserved', async () => {
  const { w, ctx, idx } = await world();
  const b = idx('t5_a1:mill'), bd = w.buildings[b];
  const R = 130, C = 100, Rs = P10.RES_WEEKS * C;
  bd.revE = R; bd.costE = C; bd.cash = 0;
  const m0 = moneyTotal(w);
  const k = depositShare(Rs, R - C, (R - C) / C), expect = Math.ceil(Rs / (k * (R - C)) - 1e-9);
  let weeks = 0;
  while (bd.cash < Rs - 1e-9 && weeks < 500) {
    settleWeek(ctx, b, R, C); weeks += 1;
    assert.ok(bd.cash >= -1e-9 && bd.cash <= Rs + 1e-9, `week ${weeks}: 0 <= cash ${bd.cash} <= R* ${Rs}`);
    assert.ok(Math.abs(bd.acct.dividend + bd.acct.retained - (R - C)) < 1e-9);
  }
  assert.equal(weeks, expect, `filled in ${weeks} weeks (k ${k}, fillWeeks ${fillWeeks((R - C) / C)})`);
  settleWeek(ctx, b, R, C);
  assert.ok(Math.abs(bd.acct.dividend - (R - C)) < 1e-9, 'full reserve: the whole profit is the dividend');
  assert.ok(Math.abs(bd.cash - Rs) < 1e-9);
  assert.ok(Math.abs(moneyTotal(w) - m0) < 1e-6, 'settle moves money, never makes it');
});

test('reserve: cash above R* + svc is paid out at once; a loss draws the reserve and pays no dividend (ride-out)', async () => {
  const { w, ctx, idx } = await world();
  const b = idx('t5_a1:mill'), bd = w.buildings[b];
  const C = 100, Rs = P10.RES_WEEKS * C;
  bd.revE = 100; bd.costE = C; bd.cash = 3 * Rs;
  settleWeek(ctx, b, 100, C);                                       // break-even week with a reserve 3x the cap
  assert.ok(Math.abs(bd.cash - Rs) < 1e-9, 'excess over the cap paid out');
  assert.ok(Math.abs(bd.acct.dividend - 2 * Rs) < 1e-9);
  settleWeek(ctx, b, 60, C);                                        // a loss of 40: drawn from the reserve
  assert.equal(bd.acct.dividend, 0);
  assert.ok(Math.abs(bd.cash - (Rs - 40)) < 1e-9);
});

// FIXED (firms audit Q4 (b), owner answer of 16 Dec 2026): the owners' pool has a floor at 0; short -> a level mothballs
test('cover: a building with no reserve left passes its loss to its owners up to their cash (pool floor 0); short -> a level mothballs at once', async () => {
  const { tables, w, ctx, idx, alerts, reasons } = await world();
  const b = idx('t5_a1:mill'), bd = w.buildings[b], n = w.states.nation[bd.state];
  bd.revE = 50; bd.costE = 100; bd.cash = 0;
  w.nations.ownersCash[n] = 10;                                     // less than the loss
  const m0 = moneyTotal(w);
  settleWeek(ctx, b, 50, 100);
  assert.ok(Math.abs(w.nations.ownersCash[n]) < 1e-9, 'the pool stops at 0');
  assert.ok(Math.abs(bd.cash + 40) < 1e-9, 'the unpaid 40 stays a hole in the building\'s cash (arrears / default path)');
  assert.ok(Math.abs(bd.acct.dividend + 10) < 1e-9, 'a negative dividend of what the owners could pay');
  assert.equal(mothCap(bd), levelOf(tables, bd), 'one level mothballed at once');
  assert.ok(reasons.some((r) => r.act === 'mothball' && r.because[0].factor === 'owners_cash'));
  assert.ok(Math.abs(moneyTotal(w) - m0) < 1e-6);
  ctx.date = { monthEnd: true, weekOfMonth: 3 };
  settleWeek(ctx, b, 100, 100);
  assert.ok(!alerts.some((a) => a.kind === 'owners-overdrawn'), 'no owners-overdrawn alert: the pool never goes below 0');
  assert.ok(w.nations.ownersCash[n] >= 0);
});

// Owner answer to I3 (b), 16 Dec 2026 (specs/AUDIT-INTEGRATION.md): was a level every week once the pool was empty
test('ANSWER I3 (b): an uncovered loss forces at most ONE mothballed level per building per 4 weeks; money conserved', async () => {
  const { tables, w, ctx, idx, reasons } = await world();
  const b = idx('t5_a1:mill'), bd = w.buildings[b], n = w.states.nation[bd.state], lvl = levelOf(tables, bd);
  bd.revE = 50; bd.costE = 100; bd.cash = 0;
  w.nations.ownersCash[n] = 0;                                      // the owners' pool is empty all along
  const m0 = moneyTotal(w), w0 = w.week, moth = [];
  for (let k = 0; k < 9; k++) {
    w.week = w0 + k;
    settleWeek(ctx, b, 50, 100);
    moth.push(mothCap(bd) / lvl);
  }
  assert.deepEqual(moth.map((x) => Math.round(x * 1e9) / 1e9), [1, 1, 1, 1, 2, 2, 2, 2, 3], 'one level at weeks 0, 4 and 8 only');
  assert.equal(reasons.filter((r) => r.act === 'mothball' && r.because[0].factor === 'owners_cash').length, 3);
  assert.equal(bd.coverMothWk, w0 + 8);
  assert.ok(bd.cash < 0, 'the unpaid losses stay a hole in its cash (arrears / default path)');
  assert.ok(w.nations.ownersCash[n] >= 0);
  assert.ok(Math.abs(moneyTotal(w) - m0) < 1e-6);
  // a building that never had a cover mothball carries no new field (its hash is unchanged)
  assert.equal('coverMothWk' in w.buildings[idx('t5_a0:farm')], false);
  assert.equal(FIRM.COVER_MOTH_WEEKS, 4);
});

test('cover: the loan service set aside is covered too, so stage 6.3 finds the cash (no arrears path for buildings)', async () => {
  const { w, ctx, idx } = await world();
  const b = idx('t5_a1:mill'), bd = w.buildings[b];
  // a term loan of the building: serviceDue = interest + instalment
  const L = { id: w.credit.nextId++, bank: 0, kind: 'term', bType: HOLDER.BUILDING, bId: b, cur: 0, principal: 520, arrears: 0,
    rate: 0.052, weekly: 1, start: w.week, missedMonths: 0, foreign: false };
  w.credit.loans.push(L); bd.loanIds = [L.id];
  bd.revE = 100; bd.costE = 100; bd.cash = 0;
  settleWeek(ctx, b, 100, 100);
  const due = 0.052 / 52 * 520 + 520 / 520;
  assert.ok(Math.abs(bd.acct.svc - due) < 1e-9);
  assert.ok(Math.abs(bd.cash - due) < 1e-9, 'cash after settle = the service due (covered by the owners)');
});

test('treasury-owned building: its loss is covered by the treasury, not the owners', async () => {
  const { w, ctx, idx } = await world();
  const b = idx('t5_a1:mill'), bd = w.buildings[b], n = w.states.nation[bd.state];
  bd.ownerType = HOLDER.TREASURY; bd.revE = 50; bd.costE = 100; bd.cash = 0;
  const own0 = w.nations.ownersCash[n], tr0 = w.nations.treasury[n];
  P.beginWeek(ctx); bd.acct.revenue = 50; bd.acct.wages = 100; bd.cash = -50;
  w.nations.treasury[n] += 50;                                       // (the net loss left the treasury's own nation)
  assert.equal(cover(ctx, b, 50), 50);
  assert.equal(w.nations.ownersCash[n], own0);
  assert.ok(Math.abs(w.nations.treasury[n] - tr0) < 1e-9);
  assert.ok(Math.abs(bd.cash) < 1e-9);
});

test('mothballed building: costs go to 0, so R* -> 0 and its reserve drains to the owners (no cash stuck in idle plant)', async () => {
  const { w, ctx, idx } = await world();
  const b = idx('t5_a1:mill'), bd = w.buildings[b], n = w.states.nation[bd.state];
  bd.revE = 100; bd.costE = 100; bd.cash = 400; bd.mothballed = true; bd.run = 0;
  const own0 = w.nations.ownersCash[n];
  for (let k = 0; k < 40; k++) settleWeek(ctx, b, 0, 0);
  assert.ok(bd.cash < 0.01 * 400, `cash left ${bd.cash}`);
  assert.ok(Math.abs(w.nations.ownersCash[n] - own0 - (400 - bd.cash)) < 1e-6);
});

// ------------------------------------------------------------------ mothballing and reopening (firms, investment)

// (firms audit Q3 (a) and Q5 (a), 16 Dec 2026: a loss week is a margin EMA below 0; a test-model level is 10% of built)
test('mothball: exactly 26 loss weeks in a row mothball one level; a week with the margin EMA at 0 or above restarts the count', async () => {
  const { tables, w, ctx, idx } = await world();
  const b = idx('t5_a1:mill'), bd = w.buildings[b], K = bd.capacity, L = levelOf(tables, bd);
  bd.run = 1; bd.lossWeeks = 0;
  for (let k = 0; k < 25; k++) { bd.revE = 1; bd.costE = 2; mothballStep(ctx); }
  bd.revE = 2; bd.costE = 2; mothballStep(ctx);                      // margin 0 is not a loss
  assert.equal(bd.lossWeeks, 0); assert.equal(mothCap(bd), 0);
  for (let k = 0; k < 25; k++) { bd.revE = 1; bd.costE = 2; mothballStep(ctx); }
  assert.equal(mothCap(bd), 0);
  bd.revE = 1; bd.costE = 2; mothballStep(ctx);
  assert.equal(mothCap(bd), L); assert.equal(bd.lossWeeks, 0);
  assert.ok(Math.abs(bd.run - (K - L) / K) < 1e-12, 'run capped at the open share');
});

// FIXED (firms audit Q5 (a), owner answer of 16 Dec 2026)
test('mothball level size (levelOf): a buildings row\'s levelSize; test model 10% of built; full tables one capacity unit', async () => {
  const { tables, w, idx } = await world();
  const bd = w.buildings[idx('t5_a1:mill')];
  assert.equal(levelOf(tables, bd), 0.1 * bd.built);
  assert.equal(levelOf(tables, { ...bd, built: 40 }), 4);
  const row = { id: 'x', levelSize: 3 }, t2 = { buildings: { rows: [row], index: new Map([['x', 0]]) } };
  assert.equal(levelOf(t2, { type: 'x', built: 100 }), 3);
  const full = { buildings: { rows: [{ id: 'y', inputs: {} }], index: new Map([['y', 0]]) } };   // no `output`: full tables
  assert.equal(levelOf(full, { type: 'y', built: 100 }), FIRM.MOTHBALL_LEVEL);
});

test('mothball: public buildings and plots never count loss weeks', async () => {
  const { w, ctx } = await world();
  const plot = w.buildings.find((x) => x.plot);
  plot.acct.profit = -1; plot.revE = 1; plot.costE = 2; plot.lossWeeks = 0;
  for (let k = 0; k < 30; k++) mothballStep(ctx);
  assert.equal(plot.lossWeeks, 0); assert.equal(mothCap(plot), 0);
});

// FIXED (firms audit B1, 16 Dec 2026): the loss count no longer skips a building planned or staffed down to run 0
test('mothball: a building at run 0 still paying its KEEP staff counts loss weeks and mothballs', async () => {
    const { w, ctx, idx } = await world();
    const b = idx('t5_a1:mill'), bd = w.buildings[b];
    // the KEEP floor: at run 0 the production lines still need KEEP x full staff (labour.needs), so wages are paid
    P.beginWeek(ctx); bd.run = 0; needs(ctx);
    assert.ok(bd.capStaff > 0 && KEEP > 0, 'run 0 still staffs KEEP x full');
    bd.lossWeeks = 0;
    for (let k = 0; k < FIRM.MOTHBALL_WEEKS; k++) { bd.run = 0; bd.revE = 0; bd.costE = 5; mothballStep(ctx); }
    assert.ok(mothCap(bd) > 0, `lossWeeks ${bd.lossWeeks}, moth ${bd.moth}: a building losing at run 0 is never mothballed`);
  });

// FIXED (firms audit Q3 (a), 16 Dec 2026): loss weeks are weeks with the margin EMA (revE < costE) below 0
test('mothball: a building losing on average (25 loss weeks, 1 small profit week) is eventually mothballed', async () => {
    const { w, ctx, idx } = await world();
    const b = idx('t5_a2:mill'), bd = w.buildings[b];
    bd.run = 1; bd.lossWeeks = 0; bd.revE = 100; bd.costE = 100;
    let sum = 0;
    for (let k = 0; k < 260; k++) {
      const p = k % 26 === 25 ? 1 : -5; sum += p;                     // settle's margin EMAs on a cost of 100 a week
      bd.revE += P10.MARGIN_EMA * (100 + p - bd.revE); bd.costE += P10.MARGIN_EMA * (100 - bd.costE);
      mothballStep(ctx);
    }
    assert.ok(sum < 0);
    assert.ok(mothCap(bd) > 0, `5 years, mean profit ${sum / 260} a week, owners paid ${-sum}: never mothballed`);
  });

// FIXED Q2 (a) (investment fix, owner answer of 16 Dec 2026): reopen also needs the state's own return >= the hurdle
// (candidates' place.own: its own ring; tests/audit-investment.test.js FIXED M6 drives it through the real rings)
test('FIXED Q2 mothball/reopen: a level mothballed for losses does not reopen while the building would still lose (no 30-week cycle)', async () => {
    const { w, ctx, idx } = await world();
    const b = idx('t5_a1:mill'), bd = w.buildings[b], n = w.states.nation[bd.state];
    bd.capacity = 0.8; bd.built = 8; bd.run = 1; bd.lossWeeks = 0;              // decayed to one level (10% of built)
    const cands = [{ state: bd.state, type: bd.type, perUnit: { ret: 0.2, hurdle: 0.1 }, place: { own: { ret: -0.05 } } }];  // the nation's type pays, not here
    let mothballs = 0, reopens = 0, lossWeeksPaid = 0;
    for (let wk = 0; wk < 156; wk++) {
      if (!bd.mothballed) { bd.run = 1; bd.revE = 1; bd.costE = 2; lossWeeksPaid += 1; } else { bd.revE = 0; bd.costE = 0; }
      const was = bd.mothballed;
      mothballStep(ctx);
      if (!was && bd.mothballed) mothballs += 1;
      if (wk % 4 === 3) { const m = mothCap(bd); reopen(ctx, n, cands); if (mothCap(bd) < m) reopens += 1; }
    }
    assert.ok(reopens === 0, `3 years: ${mothballs} mothballs, ${reopens} reopens, owners paid ${lossWeeksPaid} loss weeks of 156`);
  });

test('reopen: one level a month, only at/above the hurdle (nation and state\'s own return); what decay took stays lost', async () => {
  const { w, ctx, idx } = await world();
  const b = idx('t5_a1:mill'), bd = w.buildings[b], n = w.states.nation[bd.state];
  const L = levelOf(ctx.tables, bd, FIRM.REOPEN_LEVEL);              // test model: 10% of built (Q5 (a))
  bd.moth = 2.5 * L;
  const cand = (ret, own) => [{ state: bd.state, type: bd.type, perUnit: { ret, hurdle: 0.1 }, place: { own: { ret: own } } }];
  reopen(ctx, n, cand(0.0999, 0.5)); assert.equal(bd.moth, 2.5 * L);
  reopen(ctx, n, cand(0.5, 0.0999)); assert.equal(bd.moth, 2.5 * L);
  reopen(ctx, n, cand(0.1, 0.1)); assert.equal(bd.moth, 1.5 * L);
  assert.equal(reopenLevel(ctx, b), L); assert.equal(reopenLevel(ctx, b), 0.5 * L); assert.equal(reopenLevel(ctx, b), 0);
  assert.equal(mothCap(bd), 0);
});

// FIXED (firms audit B2, 16 Dec 2026): reopenLevel restarts the level like a new vintage (expected-week EMAs, opened)
test('reopen: a reopened building hires its open levels (it is not stuck on its pre-mothball margin)', async () => {
    const { w, ctx, idx } = await world();
    const b = idx('t5_a1:mill'), bd = w.buildings[b];
    bd.capacity = 0.8; bd.built = 8; bd.held = {}; bd.emp.fill(0);        // decayed to one level (10% of built)
    bd.revE = 100; bd.costE = 130; bd.cash = 0; bd.mothballed = true; bd.moth = 0.8; bd.run = 0;
    for (let k = 0; k < 30; k++) settleWeek(ctx, b, 0, 0);               // half a year mothballed
    const m = (bd.revE - bd.costE) / bd.revE;
    assert.ok(Math.abs(m - (100 - 130) / 100) < 1e-9, `margin frozen at ${m}`);
    assert.ok(reopenLevel(ctx, b) > 0 && !bd.mothballed);
    assert.equal(bd.opened, w.week); assert.equal(bd.lossWeeks, 0);
    assert.ok(bd.revE !== 100 || bd.costE !== 130, 'the EMAs restart from the expected week');
    P.beginWeek(ctx); P.plan(ctx); needs(ctx); decide(ctx);
    const req = ctx.scratch.emp.req[b], need = ctx.scratch.emp.need[b];
    assert.ok(need.reduce((x, y) => x + y, 0) > 0, 'the open levels need staff');
    assert.ok(req.reduce((x, y) => x + y, 0) > 0, `no hiring request after reopening (margin ${m}, reserve ${bd.cash})`);
  });

test('idle decay: capacity never rises, 0 <= moth <= capacity and open capacity >= 0 for any run, upkeep fill and moth', async () => {
  const { w, ctx } = await world();
  const B = w.buildings.filter((x) => !x.plot);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  P.beginWeek(ctx);
  for (const bd of B) { bd.moth = rnd() * bd.capacity; }
  for (let wk = 0; wk < 300; wk++) {
    const before = B.map((bd) => [bd.capacity, openCap(bd)]);
    for (const bd of B) { const open = openCap(bd) / bd.capacity; bd.run = rnd() * open; bd.upkeepFill = rnd(); }
    ctx.date = { monthEnd: wk % 4 === 3 };
    P.decay(ctx);
    B.forEach((bd, i) => {
      assert.ok(bd.capacity <= before[i][0] + 1e-12 && bd.capacity >= 0);
      assert.ok(mothCap(bd) >= 0 && (bd.moth ?? 0) <= bd.capacity + 1e-9, `${bd.id}: moth ${bd.moth} <= K ${bd.capacity}`);
      assert.ok(openCap(bd) >= -1e-12);
    });
  }
});

test('idle decay: a fully idle building falls below the 40% scrap line in about 19 years (0.4% a month)', async () => {
  const { w, ctx, idx } = await world();
  const b = idx('t5_a1:mill'), bd = w.buildings[b];
  bd.mothballed = true; P.beginWeek(ctx);
  let wk = 0;
  while (bd.capacity >= FIRM.SCRAP_SHARE * bd.built && wk < 5000) { bd.run = 0; P.decay(ctx); wk += 1; }
  assert.ok(wk > 900 && wk < 1100, `${wk} weeks`);
});

test('FIXED B3 (investment fix) K of the type return: profit per unit over OPEN capacity (owner decision after answer I: mothballed levels out of K)', async () => {
    const { tables, w, idx } = await world();
    const b = idx('t5_a1:mill'), bd = w.buildings[b], inv = w.invest;
    const nT = tables.buildings.rows.length, t = tables.buildings.index.get(bd.type), c = bd.state * nT + t;
    let open = 0;
    bd.moth = bd.capacity / 2;
    for (const x of w.buildings) if (!x.closed && x.state === bd.state && x.type === bd.type) open += openCap(x);
    for (const x of w.buildings) if (x.acct) x.acct.profit = 0;
    bd.acct.profit = 12; inv.profitCell.fill(0);
    recordProfits({ world: w, tables, scratch: {}, reason() {}, alert() {}, date: { monthEnd: true } });
    const last = inv.profitRing[c * INVEST.RING + INVEST.RING - 1];
    assert.ok(Math.abs(last - 12 / open) < 1e-12 * (12 / open), `ring ${last} = 12 / open ${open}`);
  });

// ------------------------------------------------------------------ oversupply: the reference rule (production.plan + settle)
// Owner answer of 16 Dec 2026: the glut rule (goods and services, answer F) is replaced; Q1 and J (c) are moot.

test('reference rule (goods): every private building plans run 1 whatever its sales EMA and held stock', async () => {
  const { w, ctx, idx, tables } = await world();
  const b = idx('t5_a1:mill'), bd = w.buildings[b];
  const gid = tables.goods.rows[P.recipeOf(tables, bd).outputs[0].item.idx].id;
  for (const [sales, held] of [[0, 0], [1, 1000], [50, 5], [1e6, 0]]) {
    bd.sales = sales; bd.held = { ...bd.held, [gid]: held };
    P.beginWeek(ctx); P.plan(ctx);
    assert.equal(bd.run, 1, `sales ${sales} held ${held}`);
  }
  assert.equal(P.planRun, undefined);
});

test('reference rule (services, was Q1): carriers plan run 1 every week, so the run cannot swing', async () => {
  const { w, ctx, idx } = await world();
  const b = idx('t5_a0:wagons'), bd = w.buildings[b];
  for (const s of [null, 0, 1, 1e6]) {
    bd.svcSales = s;
    P.beginWeek(ctx); P.plan(ctx);
    assert.equal(bd.run, 1);
  }
  assert.equal(P.svcRun, undefined); assert.equal(P.svcUnder, undefined);
});

// FIXED (firms audit Q6 (a), owner answer of 16 Dec 2026): the UPPER income-tax base is dividends less covers, per nation
test('income-tax base: per nation once a week, the owners\' dividends less the covers they paid in (floor 0)', async () => {
  const { w, ctx, idx } = await world();
  const a = idx('t5_a1:mill'), c = idx('t5_a2:mill'), n = w.states.nation[w.buildings[a].state];
  assert.equal(w.states.nation[w.buildings[c].state], n);
  const seen = [], was = HOOKS.noteIncome;
  HOOKS.noteIncome = (world, kind, k, amount) => seen.push([kind, k, amount]);
  try {
    for (const x of w.buildings) { x.cash = 0; x.revE = 100; x.costE = 100; }
    w.buildings[a].cash = 5 * P10.RES_WEEKS * 100;                        // pays out what is above its R*
    w.buildings[c].cash = -30;                                          // the owners cover 30
    w.nations.ownersCash[n] = 1e6;
    P.beginWeek(ctx); P.settle(ctx);
  } finally { HOOKS.noteIncome = was; }
  const upper = seen.filter(([kind, k]) => kind === INCOME.UPPER && k === n);
  assert.equal(upper.length, 1, 'once per nation');
  const da = w.buildings[a].acct.dividend, dc = w.buildings[c].acct.dividend;
  assert.ok(da > 0 && Math.abs(dc + 30) < 1e-9, `dividends ${da}, ${dc}`);
  assert.ok(Math.abs(upper[0][2] - (da - 30)) < 1e-6, `base ${upper[0][2]} = ${da} paid out - 30 covered`);
});

test('staff floor: need = full x max(run, KEEP) on the open levels (mothballed levels have no staff)', async () => {
  const { w, ctx, idx } = await world();
  const b = idx('t5_a1:mill'), bd = w.buildings[b], K = bd.capacity;
  P.beginWeek(ctx);
  for (const x of w.buildings) if (!x.plot) x.run = 1;
  bd.run = 0.1; bd.moth = K / 4;
  needs(ctx);
  assert.ok(Math.abs(bd.capStaff - 0.75 * K) < 1e-9, 'lines sized on the open levels');
  assert.equal(bd.runPlan, 0.1);
});

// ------------------------------------------------------------------ freight asks to the traders (J (c), moot)

test('freight asks: nextCarry caps at what the tightest leg carried; at the cap it grows 25% only with spare freight offer, else holds', () => {
  assert.equal(nextCarry(null, 100, 0.4), 40);
  assert.equal(nextCarry(null, 2, 0.4), TRADE.CARRY_MIN);
  assert.equal(nextCarry(40, 40, 1, true), 40 * (1 + TRADE.CARRY_GROW));
  assert.equal(nextCarry(40, 40, 1), 40);                             // market audit T3: a full freight market holds it
  assert.equal(nextCarry(40, 10, 1), null);
  assert.equal(nextCarry(null, 10, 1), null);
  // bounded: from any carry, with spare freight offer the cap grows past the flow instead of ratcheting down
  let c = 5;
  for (let k = 0; k < 30; k++) c = nextCarry(c, Math.min(c, 100), 1, true) ?? c;
  assert.ok(c > 100, 'the cap grows past the flow instead of ratcheting down');
});
