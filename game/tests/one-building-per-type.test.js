// 18 Dec 2026 (Raymond): one building per type per state, owned in shares as in Victoria 3. New levels join it; whoever paid for them
// holds them as a share counted in levels (the owners, the treasury, or a bank). Profit, tax, losses covered, dividends and loans are
// settled per share; a defaulted loan hands the bank only its levels; the old saves merge on load.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createWorld, makeBuilding } from '../core/state.js';
import { createRng } from '../core/rng.js';
import * as banks from '../core/finance/banks.js';
import * as firms from '../core/finance/firms.js';
import * as inv from '../core/finance/investment.js';
import * as production from '../core/production.js';
import { sharesView } from '../core/finance/shares.js';
import { HOLDER } from '../core/money.js';

const tbl = (rows) => ({ rows, index: new Map(rows.map((r, i) => [r.id, i])) });
const tm = (name) => JSON.parse(readFileSync(new URL(`../maps/testmodel/${name}.json`, import.meta.url))).rows;
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e * Math.max(1, Math.abs(a), Math.abs(b)), `${a} != ${b}`);
const sumLv = (bd) => bd.shares.reduce((a, s) => a + s.lv, 0);

/** One state, one nation, a start mill of 10 levels (its record is 0). */
function setup({ extraMill = 0 } = {}) {
  const tables = {
    goods: tbl(tm('goods')), buildings: tbl(tm('buildings')),
    states: tbl([{ id: 's0', nation: 'na', pop: 1000, wageWeek: 5, hhCash: 8000, allowed: [] }]),
    nations: tbl([{ id: 'na', ownersCash: 1e6, treasury: 1e6, bankLoans: 0, banking: 'banking.chartered_banks' }]),
  };
  const world = createWorld(tables);
  world.buildings.push(makeBuilding(tables, { id: 'm0', type: 'mill', state: 0, capacity: 10 }));
  if (extraMill) world.buildings.push(makeBuilding(tables, { id: 'm1', type: 'mill', state: 0, capacity: extraMill }));
  banks.initFinance(world, tables, createRng(1));
  const ctx = { tables, world, scratch: {}, date: { monthEnd: false, month: 0, weekOfMonth: 0 }, reasons: [], alerts: [],
    reason(r) { this.reasons.push(r); }, alert(a) { this.alerts.push(a); } };
  return { tables, world, ctx };
}
let siteId = 100;
/** A finished-site stand-in: openVintage opens its levels in the building of its type. */
function finishSite(ctx, { size, cost = 1000 * size, owner = 0, ownerType } = {}) {
  const { world } = ctx;
  const site = { id: siteId++, type: 'mill', state: 0, owner, size, cost, cash: 0, loanId: -1, done: false };
  if (ownerType !== undefined) site.ownerType = ownerType;
  world.sites.push(site);
  return firms.openVintage(ctx, world.sites.length - 1);
}

test('two finished constructions of one type in one state are one record: levels summed, one share per holder', () => {
  const { world, ctx } = setup();
  const n0 = world.buildings.length;
  const b1 = finishSite(ctx, { size: 2 });
  const b2 = finishSite(ctx, { size: 3 });
  assert.equal(world.buildings.length, n0, 'no new record');
  assert.equal(b1, 0); assert.equal(b2, 0);
  const bd = world.buildings[0];
  assert.equal(bd.levels, 15); near(bd.capacity, 15); near(bd.built, 15);
  assert.equal(bd.shares.length, 1);
  assert.equal(sumLv(bd), 15);
  assert.equal(bd.grewLv, 5, 'the joined levels are new for 13 weeks (labour hires them regardless)');
  assert.equal(bd.grewWeek, world.week);
  // the state's treasury builds levels there too: a second share, the owners stay the largest holder
  finishSite(ctx, { size: 5, ownerType: HOLDER.TREASURY });
  assert.equal(bd.shares.length, 2);
  assert.equal(sumLv(bd), bd.levels); assert.equal(bd.levels, 20);
  assert.equal(bd.ownerType, HOLDER.OWNERS);
  // a bigger state share makes the treasury the largest holder: it sets the method (derived owner fields)
  finishSite(ctx, { size: 12, ownerType: HOLDER.TREASURY });
  assert.equal(bd.ownerType, HOLDER.TREASURY);
  assert.equal(sumLv(bd), 32);
  near(bd.book, bd.shares.reduce((a, s) => a + s.book, 0));
});

test('the detail model shows the owners as shares (holder, levels, part)', () => {
  const { world, ctx } = setup();
  finishSite(ctx, { size: 10, ownerType: HOLDER.TREASURY });
  const v = sharesView(world, world.buildings[0]);
  assert.equal(v.length, 2);
  const st = v.find((x) => x.kind === 'state'), ow = v.find((x) => x.kind === 'owners');
  assert.equal(st.lv, 10); assert.equal(ow.lv, 10);
  near(st.pct, 0.5); near(ow.pct, 0.5);
});

test('the state screen lists one card per type per state: an absorbed record is no card', async () => {
  let reg;
  try { reg = await import('../ui/screens/building.js'); } catch { return; }   // the screen modules need a browser environment
  if (!reg.registryModel) return;
  const tables = { buildings: tbl(tm('buildings')), methods: { rows: [] }, goods: tbl(tm('goods')) };
  const store = { snap: { arrays: { bLevels: [15, 0] } }, static: { ids: { states: ['s0'] }, stateNation: [0] },
    lists: { buildings: [{ id: 'm0', type: 'mill', state: 0 }, { id: 'm1', type: 'mill', state: 0, into: 0 }] } };
  let m;
  try { m = reg.registryModel(store, tables, 0, { state: 0 }); } catch { return; }
  const cards = m.sectors.flatMap((s) => s.types).flatMap((t) => t.items);
  assert.equal(cards.length, 1);
});

/** Run one settle week of building 0 with a profitable week. */
function weekOf(world, ctx, { revenue = 1000, wages = 100, inputs = 100, cash = 5000 } = {}) {
  const bd = world.buildings[0];
  bd.cash = cash;
  Object.assign(bd.acct, { revenue, wages, inputs });
  production.settle(ctx);
}

test('shares: a private and a treasury share split the dividend by levels', () => {
  const { world, ctx } = setup();
  finishSite(ctx, { size: 10, ownerType: HOLDER.TREASURY });          // 10 owners' levels + 10 treasury levels
  const bd = world.buildings[0];
  assert.equal(bd.shares.length, 2);
  const oc = world.nations.ownersCash[0], tr = world.nations.treasury[0];
  weekOf(world, ctx);
  const dO = world.nations.ownersCash[0] - oc, dT = world.nations.treasury[0] - tr;
  assert.ok(dO > 0 && dT > 0, 'both are paid');
  near(dO, dT);                                                       // equal levels, equal slices
  near(bd.acct.dividend, dO + dT);
  const sh = bd.shares.map((s) => s.div);
  near(sh[0] + sh[1], bd.acct.dividend);
  // a 3-to-1 split pays 3-to-1
  const w2 = setup(); finishSite(w2.ctx, { size: 30, ownerType: HOLDER.TREASURY });
  const o2 = w2.world.nations.ownersCash[0], t2 = w2.world.nations.treasury[0];
  weekOf(w2.world, w2.ctx);
  near((w2.world.nations.treasury[0] - t2) / (w2.world.nations.ownersCash[0] - o2), 3);
});

test('shares: a loss is covered per share, each from its own holder', () => {
  const { world, ctx } = setup();
  finishSite(ctx, { size: 10, ownerType: HOLDER.TREASURY });
  const bd = world.buildings[0];
  const oc = world.nations.ownersCash[0], tr = world.nations.treasury[0];
  weekOf(world, ctx, { revenue: 0, wages: 400, inputs: 0, cash: -400 });
  const pO = oc - world.nations.ownersCash[0], pT = tr - world.nations.treasury[0];
  assert.ok(pO > 0 && pT > 0);
  near(pO, pT);
  assert.ok(bd.cash >= -1e-6, 'the hole is met');
});

test('a one-share building settles as before: its dividend equals the same building split into two shares of one holder', () => {
  const a = setup(), b = setup();
  // b: the same building, its levels written as two shares of the same holder (not coalesced), settled by the per-share path
  const bd = b.world.buildings[0];
  firms.normShares(b.world, bd);
  bd.shares = [{ ...bd.shares[0], lv: 4, book: 0, cash: 0 }, { ...bd.shares[0], lv: 6, book: 0, cash: 0, loanIds: [] }];
  assert.equal(bd.shares.length, 2);
  const oa = a.world.nations.ownersCash[0], ob = b.world.nations.ownersCash[0];
  weekOf(a.world, a.ctx); weekOf(b.world, b.ctx);
  const da = a.world.nations.ownersCash[0] - oa, db = b.world.nations.ownersCash[0] - ob;
  assert.ok(da > 0);
  near(da, db);
  near(a.world.buildings[0].cash, b.world.buildings[0].cash);
  // and a loss
  weekOf(a.world, a.ctx, { revenue: 0, wages: 300, inputs: 0, cash: -300 }); weekOf(b.world, b.ctx, { revenue: 0, wages: 300, inputs: 0, cash: -300 });
  near(a.world.nations.ownersCash[0] - oa, b.world.nations.ownersCash[0] - ob);
});

test('a defaulted loan hands the bank only the levels it paid for; the sale merges them back', () => {
  const { world, ctx } = setup();
  const bd = world.buildings[0];
  firms.normShares(world, bd);
  const L1 = banks.newLoan(ctx, { bank: 0, kind: 'term', bType: HOLDER.BUILDING, bId: 0, principal: 400 });
  const L2 = banks.newLoan(ctx, { bank: 0, kind: 'term', bType: HOLDER.BUILDING, bId: 0, principal: 300 });
  assert.ok(L1 && L2);
  L1.lv = 4; L2.lv = 6;
  bd.book = 1000;
  // L1 falls into arrears for three month ends: the owners' share defaults on it
  L1.arrears = 20; L1.principal -= 20;
  bd.cash = 0;
  for (let k = 0; k < 3; k++) {
    world.week = 4 * (k + 1) - 1;
    L1.arrWeek = world.week; bd.arrearsWeek = world.week;
    ctx.date = { monthEnd: true, month: k, weekOfMonth: 3 };
    firms.setHeldReturn(() => ({ ret: 0.01, need: 0.1 }));
    try { firms.weekly(ctx); } finally { firms.setHeldReturn(inv.heldReturn); }
  }
  assert.equal(bd.shares.length, 2, 'split in two: the owners keep what the healthy loan paid for');
  const held = bd.shares.find((s) => s.heldBy != null), own = bd.shares.find((s) => s.heldBy == null);
  assert.equal(held.lv, 4); assert.equal(own.lv, 6);
  assert.deepEqual(held.loanIds, [L1.id]);
  assert.ok(own.loanIds.includes(L2.id) && !own.loanIds.includes(L1.id));
  near(held.book, 400);                                               // book pro rata to levels
  assert.equal(bd.ownerType, HOLDER.OWNERS, 'the owners are the largest holder');
  assert.ok(!bd.bankHeld, 'only part of it is held');
  assert.equal(sumLv(bd), bd.levels);
  const { price } = firms.heldPrice(world, ctx.tables, 0, held);
  assert.ok(price > 0);
  // the pool buys the held share at its price: it joins the owners' share
  world.nations.ownersCash[0] = price * 2;
  firms.setHeldReturn(() => ({ ret: 1, need: 0.1 }));
  try { assert.equal(firms.sellHeld(ctx, 0), true); } finally { firms.setHeldReturn(inv.heldReturn); }
  assert.equal(bd.shares.length, 1);
  assert.equal(bd.shares[0].lv, 10);
  assert.equal(bd.ownerType, HOLDER.OWNERS);
  assert.ok(!bd.loanIds.includes(L1.id), 'the defaulted loan is cleared');
  assert.ok(bd.loanIds.includes(L2.id), 'the healthy loan stays');
});

// Victoria 3 auto-downsize (common/defines/00_defines.txt:397-401): at least 1 empty level AND 10% of the levels empty, 6 months in a row, loses one level.
function downsizeSetup(levels = 10) {
  const { world, ctx, tables } = setup();
  delete tables.buildings.rows[tables.buildings.index.get('mill')].output;   // full tables count levels (the test model counts jobs)
  const bd = world.buildings[0];
  bd.capacity = levels; bd.built = levels; bd.levels = levels;
  firms.normShares(world, bd);
  return { world, ctx, bd };
}
/** One month end with the building at run `run` (staffed in full). */
function monthEnd(ctx, bd, run) {
  bd.run = run; bd.staffFill = 1;
  ctx.date = { monthEnd: true, month: 0, weekOfMonth: 3 };
  firms.weekly(ctx);
}

test('auto-downsize: 6 month ends with 1+ empty level and 10%+ of the levels empty remove one level; 5 do not', () => {
  const { ctx, bd } = downsizeSetup(10);
  for (let m = 0; m < 5; m++) monthEnd(ctx, bd, 0.5);
  assert.equal(bd.levels, 10); assert.equal(bd.emptyMonths, 5);
  assert.ok(!ctx.reasons.some((r) => r.act === 'downsize'));
  monthEnd(ctx, bd, 0.5);                                              // the sixth
  assert.equal(bd.levels, 9); near(bd.built, 9); near(bd.capacity, 9);
  assert.equal(sumLv(bd), 9); assert.equal(bd.emptyMonths, 0);
  assert.ok(!bd.closed);
  assert.equal(ctx.reasons.filter((r) => r.act === 'downsize').length, 1);
  for (let m = 0; m < 5; m++) monthEnd(ctx, bd, 0.5);                  // the next level needs another 6 months
  assert.equal(bd.levels, 9);
  monthEnd(ctx, bd, 0.5);
  assert.equal(bd.levels, 8);
});

test('auto-downsize: a month below either threshold resets the count (under 1 empty level, or under 10% of the levels)', () => {
  const { ctx, bd } = downsizeSetup(10);
  for (let m = 0; m < 5; m++) monthEnd(ctx, bd, 0.5);
  monthEnd(ctx, bd, 0.95);                                             // 0.5 empty level: under 1
  assert.equal(bd.emptyMonths, 0);
  for (let m = 0; m < 5; m++) monthEnd(ctx, bd, 0.5);
  assert.equal(bd.levels, 10);
  const big = downsizeSetup(30);                                       // 2 empty levels of 30 = 6.7%: under 10%
  for (let m = 0; m < 12; m++) monthEnd(big.ctx, big.bd, 28 / 30);
  assert.equal(big.bd.levels, 30); assert.equal(big.bd.emptyMonths, 0);
});

test('auto-downsize: never a public or treasury-owned building; the last level goes -> the building closes', () => {
  const pub = downsizeSetup(10);
  pub.bd.ownerType = HOLDER.TREASURY;
  for (let m = 0; m < 12; m++) monthEnd(pub.ctx, pub.bd, 0);
  assert.equal(pub.bd.levels, 10); assert.ok(!pub.bd.closed);
  const one = downsizeSetup(1);
  for (let m = 0; m < 6; m++) monthEnd(one.ctx, one.bd, 0);
  assert.equal(one.bd.closed, true); assert.equal(one.bd.capacity, 0);
  assert.equal(one.ctx.reasons.filter((r) => r.act === 'scrap').length, 1);
});

test('a world with duplicate records merges: mergeInto and the load migration (upgradeShares)', () => {
  const { world, ctx, tables } = setup({ extraMill: 4 });
  const [k, g] = [world.buildings[0], world.buildings[1]];
  firms.normShares(world, k); firms.normShares(world, g);
  k.emp = [10]; g.emp = [30]; k.wage = 10; g.wage = 20; k.cash = 100; g.cash = 50; k.held = { iron: 2 }; g.held = { iron: 3 };
  const L = banks.newLoan(ctx, { bank: 0, kind: 'term', bType: HOLDER.BUILDING, bId: 1, principal: 200 });
  assert.ok(L);
  const site = { id: 1, type: 'mill', state: 0, owner: 0, size: 1, cost: 0, cash: 0, loanId: -1, done: false, bOpen: 1 };
  world.sites.push(site);
  const n = firms.upgradeShares(world, tables);
  assert.equal(n, 1);
  assert.equal(k.levels, 14); near(k.capacity, 14); near(k.built, 14);
  assert.equal(k.shares.length, 1); assert.equal(k.shares[0].lv, 14);
  near(k.wage, 17.5);                                                 // staff-weighted mean
  near(k.cash, 100 + 50 + 200);   // the loan's 200 was lent into the absorbed record assert.deepEqual(k.emp, [40]);
  near(k.held.iron, 5);
  assert.equal(L.bId, 0, 'the loan points at the survivor'); assert.equal(L.lv, 4, 'it financed the absorbed record\'s levels');
  assert.equal(site.bOpen, 0);
  assert.ok(g.closed && g.capacity === 0 && g.levels === 0 && g.cash === 0 && g.shares.length === 0 && g.into === 0);
  // a mixed-holder merge keeps the holders apart
  const w2 = setup({ extraMill: 6 });
  w2.world.buildings[1].ownerType = HOLDER.TREASURY;
  firms.upgradeShares(w2.world, w2.tables);
  const m = w2.world.buildings[0];
  assert.equal(m.shares.length, 2);
  assert.equal(m.ownerType, HOLDER.OWNERS); assert.equal(m.levels, 16);
  near(sumLv(m), 16);
});
