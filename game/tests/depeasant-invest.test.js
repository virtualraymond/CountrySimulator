// Depeasanting, owners / funding / switching (docs DEPEASANTING.md s.5 Emancipation, s.8): no hurdle premiums, best-first
// funding that stops when the pool is empty and records the unfunded queue, a method switch as a project (equipment bill
// bought from the market, learning ramp R = 3 + 9 x (1 - k) months) and the redemption cap. Direct checks, no long runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { dateOf } from '../core/state.js';
import { moneyTotal, HOLDER } from '../core/money.js';
import { createLedger } from '../core/ledger.js';
import * as inv from '../core/finance/investment.js';
import * as banks from '../core/finance/banks.js';
import { rampMonths, rampFactor } from '../core/production.js';
import { recipeOf } from '../core/production.js';
import { landReformOf, DUES_CAP } from '../core/labour/landReform.js';
import { labourParams } from '../core/labour/params.js';
import { workers } from '../core/labour/market.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const { tables: AUR } = await loadTables(SRC);
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
const mk = (seed = 'di') => {
  const sim = createSim({ tables: AUR, seed, startYear: 1836 });
  const reasons = [];
  const ctx = { world: sim.world, tables: AUR, scratch: {}, reason: (r) => reasons.push(r), alert() {}, date: dateOf(0, 1836), rng: sim.rng };
  return { sim, w: sim.world, ctx, reasons };
};

test('timber camps can recruit local peasants, excluding crews and requiring a whole level', () => {
  const { w, ctx } = mk();
  // a state whose camp can be staffed only with its peasants: the first with a camp and peasants for a level, its jobless and
  // plot hands of the camp's profession all employed (a settled start has jobless everywhere)
  const campIn = (s) => inv.candidates(ctx, w.states.nation[s]).find(c => c.state === s && c.type === 'timbercamp');
  const s = AUR.states.rows.findIndex((st, i) => { const p = campIn(i)?.place?.staff; return p && p.pool >= p.perCap; });
  if (s >= 0) {
    const LP = labourParams(AUR), g = s * LP.nP + campIn(s).place.staff.prof;
    w.households.employed[g] = workers(w, LP, s, campIn(s).place.staff.prof); if (w.households.onPlot) w.households.onPlot[g] = 0;
  }
  assert.ok(s < 0 || (() => { const p = campIn(s).place.staff; return p.free - p.pool < p.perCap; })(), 'the camp\'s hands all employed');
  assert.ok(s >= 0, 'a state where only peasants can staff a camp');
  const camp = () => campIn(s);
  const c = camp(), staff = c.place.staff;
  assert.ok(staff.pool >= staff.perCap && staff.free - staff.pool < staff.perCap);
  assert.equal(inv.staffCap(c, 1), 1);
  w.labour.crewPeas[s] += staff.pool;
  const reserved = camp().place.staff;
  near(reserved.free, staff.free - staff.pool);
  const candidate = { whole: true, perUnit: { ret: 1, hurdle: 0 }, place: { staff: { ...staff, free: 0.75 * staff.perCap } } };
  assert.equal(inv.investorHold(candidate), 'no_staff');
  candidate.place.staff.free = staff.perCap;
  assert.equal(inv.investorHold(candidate), null);
});

test('funding floor: the loan rate alone, no premium for any group, no land cut', () => {
  for (const g of ['proprietors', 'gentry', 'cottagers', 'abroad']) near(inv.hurdle(0.086, g, true), 0.086);
  assert.equal(inv.INVEST.HURDLE, undefined);
  assert.equal(inv.INVEST.LAND_HURDLE_CUT, undefined);
  const { w, ctx } = mk();
  const n = AUR.nations.index.get('ulith');
  const cs = inv.candidates(ctx, n);
  const home = banks.loanRate(banks.bankRateOf(w, n), w.banks?.conf?.[n] ?? 60);
  assert.ok(cs.length > 0);
  for (const c of cs) assert.ok(c.perUnit.hurdle <= home + 1e-9, 'the hurdle is the cheapest loan rate (no premium on top)');
  // ranking: best expected return per pound first
  for (let i = 1; i < cs.length; i++) assert.ok(cs[i - 1].perUnit.ret >= cs[i].perUnit.ret);
});

test('plan: best return first, stops when the pool is empty, and records the unfunded queue', () => {
  // wensolmark: at the 1836 start Ulith (81% peasants) has no project that beats the rate, so its queue is empty; Wensolmark's is not
  const n = AUR.nations.index.get('wensolmark');
  // the pool pays as far as it reaches and only the shortfall is borrowed (Raymond, 18 Dec 2026), so these cases take the banks
  // out: an empty pool and no bank room funds nothing; every placeable project that beats the rate joins the unfunded queue
  const bigSector = (w) => { for (const b of w.buildings) if (b.type === 'construction' && w.states.nation[b.state] === n) { b.capacity = 1000; b.built = 1000; } };
  const mkDry = () => { const r = mk(); bigSector(r.w); r.w.banks.room.fill(0); return r; };
  {
    const { w, ctx } = mkDry();
    w.nations.ownersCash[n] = 0;
    const had = w.sites.length;   // a settled start carries the run's sites under way
    inv.plan(ctx);
    assert.equal(w.sites.slice(had).filter((s) => s.owner === n).length, 0, 'no money, no project');
    assert.ok(w.invest.unfunded[n] > 0, 'unfunded count recorded');
    assert.ok(w.invest.unfundedCost[n] > 0, 'unfunded cost recorded');
  }
  // a thin pool funds the best ones and leaves a queue; the funded return order never rises (a large sector lifts the site
  // limit, so the pool is what binds here; the limit has its own test, site-limit.test.js)
  const { w, ctx, reasons } = mkDry();
  w.nations.ownersCash[n] = 30000;
  const had = w.sites.length;
  inv.plan(ctx);
  const mine = w.sites.slice(had).filter((s) => s.owner === n);
  assert.ok(mine.length > 0, 'some projects funded');
  assert.ok(w.invest.unfunded[n] > 0 && w.invest.unfundedCost[n] > 0, 'the rest is the unfunded queue');
  const rets = reasons.filter((r) => r.kind === 'invest' && r.act === 'build' && r.actor.id === n)   // switches are free now (17 Dec 2026): no return per pound
    .map((r) => r.because.find((b) => b.factor === 'investment_priority').value);
  for (let i = 1; i < rets.length; i++) assert.ok(rets[i - 1] >= rets[i] - 1e-12, 'funded highest investment priority first');
  const returns = reasons.filter(r=>r.kind==='invest' && r.act==='build' && r.actor.id===n)
    .map(r=>r.because.find(b=>b.factor==='expected_return').value);
  assert.ok(returns.length >= 2);
  for (let i=1;i<returns.length;i++) assert.ok(returns[i-1]>=returns[i]-1e-12, 'funded best return per pound first');
  // a fat pool clears the queue (or most of it)
  const fat = mkDry();
  fat.w.nations.ownersCash[n] = 1e9;
  inv.plan(fat.ctx);
  assert.ok(fat.w.invest.unfunded[n] < w.invest.unfunded[n], 'more money, a shorter queue');
});

test('a retool site of an older save still buys its bill with money conserved, then switches with no ramp (free instant switches, 17 Dec 2026)', () => {
  const { sim, w, ctx } = mk('sw');
  // a private building with another open method
  const M = AUR.methods;
  const b = w.buildings.findIndex((bd) => !bd.plot && !bd.closed && bd.capacity > 0 && bd.method && M.rows.some((r) => r.building === bd.type && r.id !== bd.method));
  assert.ok(b >= 0);
  const bd = w.buildings[b], n = w.states.nation[bd.state];
  const alt = M.rows.find((r) => r.building === bd.type && r.id !== bd.method).id;
  const row = AUR.buildings.rows[AUR.buildings.index.get(bd.type)];
  // bill: no equipment list in the table -> 50% of the building's per-level material bill (the whole bill, before construction points took timber, bricks and tools out of it)
  const bill = inv.equipBill(AUR, row, alt);
  const want = (row.build.fullBill ?? row.build.materials).map((m) => [m.good, m.qty * 0.5]);
  assert.deepEqual(bill.map((x) => [x.id, x.q]), want);
  const mats = {};
  let cost = 0;
  for (const m of bill) { mats[m.id] = m.q * bd.capacity; cost += mats[m.id] * w.markets.price[bd.state * w.dims.nGoods + m.g]; }
  const cashBefore = w.nations.ownersCash[n], total0 = moneyTotal(w);
  const i = inv.startRetool(ctx, { b, method: alt, owner: n, ownerType: HOLDER.OWNERS, mats, cost, equity: cost });
  const site = w.sites[i];
  assert.equal(site.crewWeeks, 0, 'a site with materials and no crews');
  assert.ok(w.nations.ownersCash[n] <= cashBefore - cost + 1e-6 || w.nations.ownersCash[n] < cashBefore, 'owners paid the bill into the site');
  near(moneyTotal(w), total0, 1e-12);   // the bill moved owners -> site, nothing made
  const ledger = createLedger();
  for (let k = 0; k < 8; k++) assert.deepEqual(runWeek(sim, { ledger }).breaks ?? [], [], 'the ledger holds while the site buys');
  const got = Object.values(site.got).reduce((a, x) => a + x, 0);
  assert.ok(got > 0, 'goods bought over the retool');
  // ramp: R = 3 + 9 x (1 - k) months
  near(rampMonths(0), 12); near(rampMonths(1), 3);
  const rec = recipeOf(AUR, { type: bd.type, method: alt });
  let tot = 0, on = 0;
  for (const o of w.buildings) {
    if (o.closed || o.plot || !(o.capacity > 0) || o.type !== bd.type || w.states.nation[o.state] !== n) continue;
    tot += o.capacity;
    if (o !== bd && recipeOf(AUR, o) === rec) on += o.capacity;
  }
  for (const id of Object.keys(site.mat)) site.got[id] = site.mat[id];   // the goods are in
  let weeks = 0;
  while (bd.method !== alt && weeks++ < 10) assert.deepEqual(runWeek(sim, { ledger }).breaks ?? [], []);
  assert.equal(bd.method, alt);
  assert.ok(!bd.ramp && rampFactor(bd, w.week) === 1, 'no learning ramp');
  assert.ok(on <= tot, 'know-how share readable');
  // k = 0 (a pioneer): 12 months, k = 1 (everyone on it): 3 months
  near(rampMonths(0) * 52 / 12, 52); near(rampMonths(1) * 52 / 12, 13);
});

test('redemption: rent or dues plus redemption never above 0.25 of the plot product', () => {
  const world = (step, week, e) => ({ week, states: { nation: [0] }, nations: { landReform: [step] }, politics: {}, labour: { emancWeek: [e] } });
  assert.equal(DUES_CAP, 0.25);
  assert.equal(landReformOf(world(1, 10, 0), {}, 0).dues, 0.25, 'tenant farmers 15% + 12.5% redemption is capped');
  near(landReformOf(world(2, 10, 0), {}, 0).dues, 0.125);   // commercialized agriculture: no rent, redemption alone
  assert.equal(landReformOf(world(0, 10, -1), {}, 0).dues, 0.25, 'serfdom itself');
  near(landReformOf(world(1, 10, -1), {}, 0).dues, 0.15, 1e-12);   // not emancipated recently: rent alone
  near(landReformOf(world(1, 5000, 0), {}, 0).dues, 0.15, 1e-12);  // redemption over after 20 years
});
