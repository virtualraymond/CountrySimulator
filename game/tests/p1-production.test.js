import { economyFixture } from './economy-fixture.js';
// Package B (Phase 1): production (no upkeep, no wear), plus the households stand-in. Contract: core/market/CONTRACTS.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createWorld, makeBuilding, at, hashWorld } from '../core/state.js';
import { HOLDER, moneyTotal, pay } from '../core/money.js';
import { Book, clearUniform } from '../core/market/clearing.js';
import { CLS } from '../core/market/rationing.js';
import * as stocks from '../core/market/stocks.js';
import * as P from '../core/production.js';
import * as H from '../core/households_stub.js';
import { createSim, runWeek } from '../core/tick.js';
import { createLedger, PHASE1_CHECKS } from '../core/ledger.js';
import * as LM from '../core/labour/market.js';
import { KEEP, labourParams } from '../core/labour/params.js';

const MAPS = new URL('../maps/', import.meta.url);
const CHAIN = [new URL('testmodel/', MAPS), economyFixture('chain')];
const NETWORK = [new URL('testmodel/', MAPS), economyFixture('network')];
const FULL = [new URL('../data/tables/', import.meta.url)];
const W = 12 / 52;
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b)), `${a} != ${b}`);

function mkCtx(tables, world, date = { monthEnd: false }) {
  const reasons = [], alerts = [];
  const ctx = { tables, world, date, scratch: {}, reason: (r) => reasons.push(r), alert: (a) => alerts.push(a) };
  return { ctx, reasons, alerts };
}
async function chain() {
  const { tables, hash } = await loadTables(CHAIN);
  const world = createWorld(tables);
  const G = (id) => tables.goods.index.get(id);
  const bi = (id) => world.buildings.findIndex((b) => b.id === id);
  return { tables, hash, world, G, bi, ...mkCtx(tables, world) };
}
/** Full content tables plus a made-up 2-state, 1-nation map (data/tables has no map of its own). */
async function full() {
  const { tables: t } = await loadTables(FULL);
  const mk = (name, rows) => ({ table: name, schemaVersion: 1, rows, index: new Map(rows.map((r, i) => [r.id, i])) });
  const tables = {
    ...t,
    states: mk('states', [{ id: 's0', nation: 'n0', pop: 1000, hhCash: 5000, fertility: 1.2 }, { id: 's1', nation: 'n0', pop: 500, hhCash: 2000 }]),
    nations: mk('nations', [{ id: 'n0', capital: 's0', ownersCash: 10000 }]),
  };
  const world = createWorld(tables);
  return { tables, world, G: (id) => tables.goods.index.get(id), ...mkCtx(tables, world) };
}

test('compileRecipes: test model recipes are weekly, per job, with cost shares and services', async () => {
  const { tables } = await chain();
  const { byId, list } = P.compileRecipes(tables);
  assert.equal(P.compileRecipes(tables).byId, byId, 'cached per tables object');
  assert.equal(list.length, tables.buildings.rows.length);
  const mill = byId.get('mill#default'), row = tables.buildings.rows[tables.buildings.index.get('mill')];
  assert.deepEqual(mill.outputs.map((o) => o.item), [{ kind: 'good', idx: tables.goods.index.get('cloth') }]);
  close(mill.outputs[0].perCap, row.outPerJobWeek);
  close(mill.inputs[0].perCap, row.outPerJobWeek * 3);
  assert.equal(mill.inputs[0].costShare, 1);
  assert.deepEqual(mill.staff, [{ prof: tables.professions.index.get('operatives'), perCap: 1 }]);   // staffProf (P4-labour s.11)
  assert.deepEqual(mill.runGoods, []); assert.equal(mill.decayWeek, undefined);
  assert.equal(byId.get('wagons#default').outputs[0].item.kind, 'service');
  assert.equal(byId.get('farm#default').yieldApplies, true);
  assert.ok(Object.isFrozen(mill) && Object.isFrozen(mill.inputs[0]));
});

test('compileRecipes: full tables use months x 12/52 for flows, staff units unscaled, no upkeep', async () => {
  const { tables } = await full();
  const { byId } = P.compileRecipes(tables);
  const f = byId.get('farm.open_fields');
  close(f.outputs[0].perCap, tables.methods.rows.find((m) => m.id === 'farm.open_fields').outputs[0].qty * W);
  assert.deepEqual(f.staff.map((x) => [tables.professions.rows[x.prof].id, x.perCap]), [['hands', 4], ['farmers', 1]]);
  assert.equal(f.upkeepStaff, undefined); assert.equal(f.upkeepGoods, undefined); assert.equal(f.decayWeek, undefined);   // Victoria 3: no upkeep, no wear
  assert.deepEqual(f.runGoods, []);
  assert.equal(f.yieldApplies, true);
  const rot = byId.get('farm.crop_rotation');
  assert.equal(rot.inputs.length, 1, 'fertilizer: Victoria 3 soil-enriching farming (fertilizer5; the tools are the harvesting group\'s)'); close(rot.inputs.reduce((a, x) => a + x.costShare, 0), 1);
  const wy = byId.get('wagonyard.horse_wagons');
  assert.equal(wy.outputs[0].item.kind, 'service');
  let sh = 0; for (const x of wy.inputs) sh += x.costShare; close(sh, 1);
  close(wy.inputs.find((x) => tables.goods.rows[x.item.idx].id === 'grain').costShare, 11.429 * 0.7 / (11.429 * 0.7 + 2.057 * 0.7));
  const school = byId.get('school#default');
  assert.equal(school.outputs.length, 0);
  assert.ok(school.staff.length > 0 && school.runGoods.length === 0, 'the school is the Schools institution\'s teachers: staff only, no running goods');
  const offices = byId.get('tax_offices#default');
  assert.ok(offices.staff.length > 0 && offices.runGoods.length > 0);
  // makeBuilding picks the start method; recipeOf falls back when a method is gone.
  const b = makeBuilding(tables, { id: 'x', type: 'farm', state: 0, capacity: 2 });
  assert.equal(P.recipeOf(tables, b).id, 'farm.open_fields');
  assert.equal(P.recipeOf(tables, { type: 'farm', method: 'farm.gone' }).id, 'farm.open_fields');
  assert.equal(P.recipeOf(tables, { type: 'nosuch', method: null }).outputs.length, 0);
});

// Market audit (owner answer of 16 Dec 2026, reference oversupply rule): no glut output cut; was the glut rule test.
test('cloth mills respond to a demand shock through sales and stock even when prices move the other way', async () => {
  const { world, tables, G, ctx } = await chain();
  const g = G('cloth'), i = at(world, 0, g);
  for (const demand of [5, 10, 15]) {
    const bd = { held: { cloth: 70 }, soldAvg: { cloth: 10 } };
    const book = new Book();
    book.reset(0, g, false);
    book.addSellAt(HOLDER.BUILDING, 0, 70, -1, 10, 0);
    book.addBuyAt(HOLDER.BUILDING, 1, demand, 1e9, CLS.BUILDING, -1, 0, 0);
    clearUniform(ctx, book, { base: 10, cover: 6, eta: 4 });
    close(book.soldTotal, demand);
    assert.equal(Math.sign(book.pStar - 10), Math.sign(demand - 10));
    bd.held.cloth -= book.soldTotal;
    P.noteSold(bd, 'cloth', book.soldTotal);
    const sales = 10 + (demand - 10) / 13;
    for (const quote of [2.5, 17.5]) {
      world.markets.pe[i] = quote;
      close(P.salesPlan(world, tables, bd, g, 20), sales + (6 * sales - bd.held.cloth) / 4);
    }
  }
});

test('plan: reference rule, every private building plans a full run whatever its sales and stock; no glut reasons', async () => {
  const { tables, world, ctx, reasons, G, bi } = await chain();
  const b = bi('t5_a0:farm'), bd = world.buildings[b];
  const full = bd.capacity * tables.buildings.rows[tables.buildings.index.get('farm')].outPerJobWeek * 1.4; // farmYield 1.4
  P.beginWeek(ctx); P.plan(ctx);
  assert.equal(bd.run, 1); assert.equal(reasons.length, 0);
  bd.sales = 0.1 * full;                                         // sells a tenth of its full output
  stocks.addHeld(world, tables, bd, G('grain'), 20 * bd.sales);  // and holds 20 weeks of sales
  P.plan(ctx);
  assert.equal(bd.run, 1);
  assert.equal(reasons.filter((r) => r.kind === 'produce' && (r.act === 'cut' || r.act === 'raise')).length, 0);
  // Service-only buildings (wagons) always run at 1.
  assert.equal(world.buildings[bi('t5_a0:wagons')].run, 1);
});

// Wages moved to stage 2, labour (P10 s.5.8): each staff line E x bw x LADDER, idle staff paid; a new building hires.
test('payWages (labour stage, P10): staff stock x building wage to the groups by donors; money is conserved', async () => {
  const { tables, world, ctx, bi } = await chain();
  const m0 = moneyTotal(world);
  const b = bi('t5_a0:mill'), bd = world.buildings[b];
  bd.run = 0.5;
  world.buildings[bi('t5_a0:farm')].run = 0;
  const nP = tables.professions.rows.length;
  const cash0 = world.households.cash.slice(0, nP).reduce((a, x) => a + x, 0);
  const E0 = bd.emp[0];
  P.beginWeek(ctx); LM.openings(ctx); LM.hire(ctx); LM.payWages(ctx);
  const wage = tables.states.rows[0].wageWeek;
  // start bw = the state's start wage (test LADDER 1); the start mill loses (margin <= 10%) with no reserve and its
  // workers above 1.2 x their target level: one 10% wage cut in week 0 (owner Q3)
  close(bd.wage, 0.9 * wage);
  // 18 Dec 2026: lay-offs are at most 3% of staff a week (glut and decided cut together, not 5%, not stacked).
  // run 0.5: need 20, staff above 1.05 x need with no reserve: 3% glut lay-off; then (owner Q5) the cut wage x 1.10 is
  // below the t5_a0 plot income (0.8 x 6.923077 / 10 x 1.4 x 10 = 7.754): 2% of the line quits to the family plot
  close(bd.emp[0], E0 * 0.97 * 0.98);
  close(bd.acct.wages, bd.wage * bd.emp[0]);              // idle staff are paid
  close(bd.cash, -bd.acct.wages);
  const farm = world.buildings[bi('t5_a0:farm')];
  close(farm.acct.wages, farm.wage * farm.emp[0]);
  let paid = 0; for (const x of world.buildings) if (x.state === 0) paid += x.acct.wages;
  close(world.households.cash.slice(0, nP).reduce((a, x) => a + x, 0) - cash0, paid);
  close(moneyTotal(world), m0);

  const F = await full();
  F.world.buildings.push(makeBuilding(F.tables, { id: 'f', type: 'farm', state: 1, capacity: 2 }));
  const fb = F.world.buildings.at(-1);
  P.beginWeek(F.ctx); LM.openings(F.ctx); LM.hire(F.ctx); LM.payWages(F.ctx);
  const nPF = F.tables.professions.rows.length, pi = (id) => F.tables.professions.index.get(id), FL = F.world.labour;
  const w = (id) => FL.wage[nPF + pi(id)];
  // a new building: bw = 危 perCap x wage / LADDER 梅 危 perCap at the state's wages, staff 0 -> requests 5% of full staff
  let wl = 0;
  const L = LM.linesOf(F.tables, labourParams(F.tables), fb);
  L.forEach((x, l) => assert.ok(fb.emp[l] >= 0 && fb.emp[l] <= 0.05 * x.perCap * 2 + 1e-12, `line ${l}: ${fb.emp[l]}`));
  assert.ok(fb.emp[0] > 0);
  L.forEach((x, l) => { wl += fb.emp[l] * fb.wage * x.lad; });
  close(fb.acct.wages, wl);
  close(w('hands'), 0.8 * 1.3 * 2.4 * W);     // DEPEASANTING s.2: the start wage is LADDER PI (Laborers 1.3; Farm laborers merged into them 18 Dec 2026), 1 PI = 0.8 x the old anchor
});

test('postSells: output goes onto the shelf and the WHOLE shelf is offered with its normal output (no offer-back share)', async () => {
  const { tables, world, ctx, G, bi } = await chain();
  const b = bi('t5_a0:farm'), bd = world.buildings[b];
  const row = tables.buildings.rows[tables.buildings.index.get('farm')];
  const g = G('grain'), i = at(world, 0, g);
  const h0 = stocks.heldOf(tables, bd, g), q0 = world.stocks.qty[i];
  stocks.addHeld(world, tables, bd, g, 100);
  world.flows.made.fill(0);
  world.mods.output[i] = 0.6;
  bd.run = 0.5;
  P.beginWeek(ctx);
  const book = new Book(); book.reset(0, g, false);
  P.postSells(ctx, book, 0, g);
  const made = row.outPerJobWeek * bd.capacity * 0.5 * 0.6 * tables.states.rows[0].farmYield;
  close(world.flows.made[i], made);
  close(bd.acct.made, made);
  close(stocks.heldOf(tables, bd, g), h0 + 100 + made);
  close(world.stocks.qty[i], q0 + 100 + made);
  assert.equal(book.nSell, 1);
  assert.equal(book.sType[0], HOLDER.BUILDING); assert.equal(book.sId[0], b);
  close(book.sQty[0], h0 + 100 + made);                    // the whole shelf, whatever the price
  assert.ok(book.sF[0] > 0, 'it posts its normal output');
  // Other states' farms are not in this book.
  assert.ok([...book.sId.subarray(0, book.nSell)].every((x) => world.buildings[x].state === 0));
  // unsold goods stay: settling nothing sold leaves the shelf (the old loseUnsold rule is gone)
  assert.equal(P.loseUnsold, undefined);
});

test('inputs: orders refill a 4-week stock, bids, output follows the input stock above the 50% floor, short/supplied reasons', async () => {
  const { tables, world, ctx, reasons, G, bi } = await chain();
  const b = bi('t5_a1:mill'), bd = world.buildings[b];
  const row = tables.buildings.rows[tables.buildings.index.get('mill')];
  const s = bd.state, cotton = G('cotton'), cloth = G('cloth');
  const use = row.outPerJobWeek * 3 * bd.capacity * bd.run;
  close(stocks.inOf(tables, bd, cotton), 4 * use);                  // the start stock: 4 weeks of use
  stocks.takeIn(world, tables, bd, cotton, stocks.inOf(tables, bd, cotton));
  P.beginWeek(ctx);
  const book = new Book(); book.reset(s, cotton, false);
  P.postBuys(ctx, book, s, cotton, false);
  const e = [...Array(book.nBuy).keys()].find((k) => book.bId[k] === b);
  close(book.bQty[e], use + 4 * use / 4);                           // a week's use plus a quarter of the 4-week gap
  assert.equal(book.bTag[e], 0); assert.equal(book.bCls[e], CLS.BUILDING); assert.equal(book.bType[e], HOLDER.BUILDING);
  assert.equal(book.bBuild[e], tables.buildings.index.get('mill'));
  close(book.bBid[e], 40 / 3);                                      // value added per unit cotton = cloth value / cotton per cloth
  // a full stock orders just the week's use
  stocks.addIn(world, tables, bd, cotton, 4 * use);
  book.reset(s, cotton, false); P.postBuys(ctx, book, s, cotton, false);
  close(book.bQty[[...Array(book.nBuy).keys()].find((k) => book.bId[k] === b)], use);
  // half a week of cotton in the stock: output is 75% (50% floor + half the rest), and the stock is used up
  stocks.takeIn(world, tables, bd, cotton, stocks.inOf(tables, bd, cotton) - 0.5 * use);
  book.reset(s, cloth, false);
  P.beginWeek(ctx);
  P.postSells(ctx, book, s, cloth);
  close(bd.acct.made, row.outPerJobWeek * bd.capacity * 0.75);
  close(stocks.inOf(tables, bd, cotton), 0);
  assert.equal(reasons.length, 1);
  assert.equal(reasons[0].act, 'short'); close(reasons[0].amount, 0.75);
  assert.deepEqual(reasons[0].target, { type: 'good', id: 'cotton' });
  assert.equal(reasons[0].because.length, 1); assert.equal(reasons[0].because[0].factor, 'input_fill'); close(reasons[0].because[0].value, 0.5);
  assert.equal(bd.short, true);
  const { EXPLAIN } = await import('../worker/explain/production.js');
  const use2 = EXPLAIN.buse({sim: {world, tables}}, [bd.id], 'buse:' + bd.id);
  close(use2.value, bd.run * 0.75);
  assert.deepEqual(use2.links, ['price:' + tables.states.rows[s].id + ':cotton']);
  // an empty stock still makes half
  P.beginWeek(ctx); bd.acct.made = 0;
  P.postSells(ctx, book, s, cloth);
  close(bd.acct.made, row.outPerJobWeek * bd.capacity * 0.5);
  // the next week's cotton all arrives
  stocks.addIn(world, tables, bd, cotton, 2 * use);
  P.beginWeek(ctx); bd.acct.made = 0;
  P.postSells(ctx, book, s, cloth);
  close(bd.acct.made, row.outPerJobWeek * bd.capacity);
  assert.equal(reasons.length, 2); assert.equal(reasons[1].act, 'supplied');
  P.postSells(ctx, book, s, cloth);
  assert.equal(reasons.length, 2, 'no repeat while supplied');
});

test('input factor is the lowest stock share (stock / this week\'s need, at most 1) above the 50% floor; no stock = 0.5; a service input counts last week\'s fill; price does not matter', async () => {
  const { tables, world, G } = await chain();
  const ids = [G('cotton'), G('grain')], [cot, grn] = ids.map((g) => tables.goods.rows[g].id);
  const recipe = { inputs: ids.map(idx => ({ item:{kind:'good', idx}, perCap:1 })) };
  for (const i of ids) world.markets.price[i] = 1.75 * world.markets.base[i];
  const mk = (stock, inFill = []) => ({ state: 0, capacity: 1, run: 1, inStock: stock, inFill });
  assert.deepEqual(P.inputFactor(world,tables,mk({ [cot]: 4, [grn]: 1 }),recipe), {factor:1,shortages:[]});
  const f = P.inputFactor(world,tables,mk({ [cot]: 0.8, [grn]: 0.5 }),recipe);
  close(f.factor, 0.75); assert.deepEqual(f.shortages,[0,1]);
  assert.deepEqual(P.inputFactor(world,tables,mk({}),recipe), {factor:0.5,shortages:[0,1]});
  const idle = { ...mk({}), run: 0 };
  assert.deepEqual(P.inputFactor(world,tables,idle,recipe), {factor:1,shortages:[]});   // needs nothing, so lacks nothing
  const sv = { inputs: [{ item: { kind: 'service', idx: 0 }, perCap: 1 }] };
  close(P.inputFactor(world,tables,mk({}, [0.4]),sv).factor, 0.7);
  assert.equal(P.inputFactor(world,tables,mk({}, []),sv).factor, 1);
});

test('running goods of a public building and carting: tags -3 - slot / -2, a funded bid, booked as acct.inputs, carting from goods sold, halved with a railway', async () => {
  const F = await full();
  const { tables, world, ctx, G } = F;
  const office = makeBuilding(tables, { id: 'gov', type: 'government_offices', state: 0, capacity: 1 });
  office.runFill = [0];
  world.buildings.push(office);
  world.buildings.push(makeBuilding(tables, { id: 'sch', type: 'tax_offices', state: 0, capacity: 2 }));
  const sch = world.buildings.length - 1;
  world.buildings.push(makeBuilding(tables, { id: 'f', type: 'farm', state: 0, capacity: 2 }));
  const f = world.buildings.length - 1;   // after the Cottagers' plots (P4-labour: one per state, appended at the start)
  P.beginWeek(ctx);
  const book = new Book(); book.reset(0, G('paper'), false);
  P.postBuys(ctx, book, 0, G('paper'), false);
  assert.deepEqual(office.runFill, [], 'basic administration has no paper requirement or stale shortage');
  assert.equal(book.nBuy, 1); assert.equal(book.bTag[0], P.RUN_TAG(0));   // the farm has no running goods: only the tax offices' paper
  assert.ok(book.bBid[0] > 0);                                          // pricing audit 19 Dec 2026: public buildings bid, not 0
  assert.equal(world.buildings[sch].runFill[0], 0);                      // missing until delivered
  assert.equal(book.bId[0], sch);
  close(book.bQty[0], 1 * W * 2);
  P.noteBuy(ctx, sch, P.RUN_TAG(0), book.bQty[0], book.bQty[0] / 2, 7);
  assert.equal(world.buildings[sch].runFill[0], 0.5);
  assert.equal(world.buildings[sch].acct.inputs, 7);
  // Carting: 0.01 x bulk per unit sold.
  const cart = 0.01 * tables.goods.rows[G('grain')].bulk * 50;
  P.noteSale(ctx, f, G('grain'), false, 50, 100);
  close(ctx.scratch.carting[f], cart);
  assert.equal(world.buildings[f].acct.revenue, 100); assert.equal(world.buildings[f].acct.sold, 50);
  const kH = tables.services.index.get('haulage');
  book.reset(0, kH, true);
  P.postBuys(ctx, book, 0, kH, true);
  assert.equal(book.nBuy, 1); assert.equal(book.bTag[0], -2); close(book.bQty[0], cart);
  P.noteBuy(ctx, f, -2, cart, cart, 3);
  assert.equal(world.buildings[f].acct.inputs, 3);
  P.noteSale(ctx, f, kH, true, 1, 1);
  close(ctx.scratch.carting[f], cart, 1e-12);
  // With a railway in the state carting halves.
  world.buildings.push(makeBuilding(tables, { id: 'r', type: 'railway', state: 0, capacity: 1 }));
  P.beginWeek(ctx);
  P.noteSale(ctx, f, G('grain'), false, 50, 100);
  close(ctx.scratch.carting[f], cart / 2);
});

test('postServiceSells: carriers offer capacity x run x input factor; nothing is stored', async () => {
  const { tables, world, ctx, bi } = await chain();
  const b = bi('t5_a0:wagons'), bd = world.buildings[b];
  const row = tables.buildings.rows[tables.buildings.index.get('wagons')];
  const q0 = Float64Array.from(world.stocks.qty);
  P.beginWeek(ctx);
  const book = new Book(); book.reset(0, 0, true);
  P.postServiceSells(ctx, book, 0, 0); // service 0 = haulage
  assert.equal(book.nSell, 1); assert.equal(book.sId[0], b);
  close(book.sQty[0], row.outPerJobWeek * bd.capacity);
  assert.deepEqual(world.stocks.qty, q0);
  assert.equal(bd.acct.made, 0);
});

test('settle (P10 s.6.1, owner Q2): dividend = max(kept share rule, cash above 4 weeks of costs), owners pay losses in (reason), overdrawn alert', async () => {
  const { tables, world, ctx, reasons, alerts, bi } = await chain();
  P.beginWeek(ctx);
  const m0 = moneyTotal(world);
  const a = world.buildings[bi('t5_a0:farm')], b = world.buildings[bi('t5_b3:mill')];
  pay(world, HOLDER.OWNERS, 0, HOLDER.BUILDING, bi('t5_a0:farm'), 1000);
  a.acct.revenue = 300; a.acct.wages = 130; a.acct.inputs = 20;
  // EMAs at this week's values: R* = 4 x 150 = 600; return 150 / 150 = 1 -> 26-week fill, k = max(0.25, 600 / (26 x 150))
  // = 0.25: rule 0.75 x 150 = 112.5 < cash above the cap 1000 - 600 = 400 -> dividend 400, cash 600
  a.revE = 300; a.costE = 150; b.revE = 0; b.costE = 50;
  pay(world, HOLDER.BUILDING, bi('t5_b3:mill'), HOLDER.HOUSEHOLDS, H.poolOf(world, 3), 50);
  b.acct.wages = 50;
  const o0 = world.nations.ownersCash[0], o1 = world.nations.ownersCash[1];
  P.settle(ctx);
  assert.equal(a.acct.profit, 150);
  assert.equal(a.cash, 600);                       // 4 x 150 kept
  close(world.flows.divPool[0] + world.flows.divHH[0], 400);   // the V3 split (finance/dividends.js): pool + owners' income
  close(world.nations.ownersCash[0], o0 + world.flows.divPool[0]);
  assert.equal(a.acct.dividend, 400); assert.equal(a.acct.retained, 150 - 400);
  assert.equal(b.acct.dividend, -50);              // a loss with no reserve: the owners pay it in (negative dividend)
  assert.equal(b.cash, 0); assert.equal(b.acct.profit, -50);
  close(world.nations.ownersCash[1], o1 - 50);
  close(moneyTotal(world), m0);
  assert.equal(reasons.length, 0, 'cover reasons come once a month');
  assert.equal(alerts.length, 0);
  pay(world, HOLDER.BUILDING, bi('t5_b3:mill'), HOLDER.HOUSEHOLDS, H.poolOf(world, 3), 30);
  world.nations.ownersCash[1] = 10;
  ctx.date = { monthEnd: true };
  P.settle(ctx);
  assert.equal(reasons.length, 1);
  assert.deepEqual(reasons[0], {
    kind: 'finance', actor: { type: 'owners', id: 't5_b' }, act: 'cover',
    target: { type: 'building', id: 't5_b3:mill' }, amount: 80, because: [{ factor: 'loss', value: -100 }],
  });
  assert.equal(b.coverMonth, 0);
  assert.deepEqual(alerts.map((x) => [x.kind, x.nation]), [['owners-overdrawn', 't5_b']]);
  P.settle(ctx);
  assert.equal(reasons.length, 1, 'nothing covered since');
});

/** The Phase 1 stand-in keeps a state's money in its pool group: put each state's group cash back there (money unchanged). */
function poolCash(world) {
  const nP = H.nProfOf(world), c = world.households.cash;
  for (let s = 0; s < world.dims.nStates; s++) {
    let t = 0;
    for (let p = 0; p < nP; p++) { t += c[s * nP + p]; c[s * nP + p] = 0; }
    c[H.poolOf(world, s)] = t;
  }
}

test('households stand-in: budgets, model3 basket, owners at the capital only, budget never overspent', async () => {
  const { tables, world, ctx, G } = await chain();
  poolCash(world);
  H.setBudgets(ctx);
  close(world.households.budget[H.poolOf(world, 0)], 0.25 * 75000);
  world.households.cash[H.poolOf(world, 2)] = -10; H.setBudgets(ctx);
  assert.equal(world.households.budget[H.poolOf(world, 2)], 0);
  const grain = G('grain'), cloth = G('cloth'), book = new Book();
  book.reset(0, grain, false); H.postBuys(ctx, book, 0, grain);
  assert.equal(book.nBuy, 1);
  close(book.bQty[0], Math.min(1000 * W, 0.8 * 18750 / 10));
  assert.equal(book.bCls[0], CLS.HH); assert.equal(book.bType[0], HOLDER.HOUSEHOLDS);
  close(book.bBid[0], 18750 / book.bQty[0]);
  assert.equal(book.bId[0], H.poolOf(world, 0));
  H.noteBuy(ctx, H.poolOf(world, 0), grain, book.bQty[0], book.bQty[0], book.bQty[0] * 10);
  close(world.households.budget[H.poolOf(world, 0)], 18750 - book.bQty[0] * 10);
  book.reset(0, cloth, false); H.postBuys(ctx, book, 0, cloth);
  close(book.bQty[0] * 40, world.households.budget[0], 1e-12);   // the rest of the budget on cloth
  book.reset(0, G('iron'), false); H.postBuys(ctx, book, 0, G('iron'));
  assert.equal(book.nBuy, 0);
  // Owners buy cloth at their capital (t5_a1) only.
  book.reset(1, cloth, false); H.postBuys(ctx, book, 1, cloth);
  const o = [...Array(book.nBuy).keys()].find((k) => book.bType[k] === HOLDER.OWNERS);
  assert.ok(o !== undefined);
  close(book.bQty[o] * 40, H.OWNERS_SPEND_WEEK * world.nations.ownersCash[0]);   // all 400000: no trade purse (one pot)
  close(world.nations.ownersCash[0], 400000);
  assert.equal(book.bCls[o], CLS.ELITE); close(book.bBid[o], 1.75 * 40); assert.equal(book.bId[o], 0);
  book.reset(0, cloth, false); H.postBuys(ctx, book, 0, cloth);
  assert.ok([...book.bType.subarray(0, book.nBuy)].every((t) => t !== HOLDER.OWNERS));
  // wageWeek: test model per job; full tables anchor x multiplier.
  assert.equal(H.wageWeek(world, tables, 0, -1), tables.states.rows[0].wageWeek);
});

test('households stand-in, full tables: wealth 10 within budget, no separate lodging or shop trade', async () => {
  const { tables, world, ctx, G } = await full();
  poolCash(world);
  const B = H.basketOf(tables);
  assert.equal(B.test, false);
  assert.deepEqual(['grain', 'fabric', 'timber', 'furniture', 'sugar'].map((id) => !!B.goods[G(id)]), [true, true, true, true, true]);
  const kL = tables.services.index.get('lodging');
  assert.equal(tables.services.index.get('shoptrade'), undefined);
  assert.equal(B.services[kL],null);
  H.setBudgets(ctx);
  const budget = world.households.budget[0];
  let spent = 0;
  const book = new Book();
  for (let g = 0; g < tables.goods.rows.length; g++) {
    book.reset(0, g, false); H.postBuys(ctx, book, 0, g);
    for (let k = 0; k < book.nBuy; k++) {
      if (book.bType[k] !== HOLDER.HOUSEHOLDS) continue;
      const cost = book.bQty[k] * world.markets.price[at(world, 0, g)];
      spent += cost;
      H.noteBuy(ctx, 0, g, book.bQty[k], book.bQty[k], cost);
    }
  }
  assert.ok(spent > 0 && spent <= budget + 1e-9, `${spent} <= ${budget}`);
  book.reset(0, kL, true); H.postServiceBuys(ctx, book, 0, kL);
  assert.equal(book.nBuy, 0);
  assert.equal(H.capitalOf(tables)[0], 0);
  close(H.wageWeek(world, tables, 0, tables.professions.index.get('mechanics')),
    2.4 * W * tables.professions.rows[tables.professions.index.get('mechanics')].wageMultiplier);
});

test('remapBuildings: removed states drop buildings, removed goods drop held stock, gone methods fall back', async () => {
  const { tables } = await full();
  const recs = [
    { ...makeBuilding(tables, { id: 'a', type: 'farm', state: 0, capacity: 1 }), held: { grain: 3, nosuch: 2 }, inFill: [1] },
    { ...makeBuilding(tables, { id: 'b', type: 'farm', state: 1, capacity: 1 }), method: 'farm.gone', inFill: [0.5] },
  ];
  const out = P.remapBuildings(recs, { states: [-1, 0], goods: [], nations: [0] }, tables);
  assert.equal(out.length, 1);
  assert.equal(out[0].id, 'b'); assert.equal(out[0].state, 0);
  assert.equal(out[0].method, 'farm.open_fields'); assert.deepEqual(out[0].inFill, []);
  const out2 = P.remapBuildings(recs.slice(0, 1), { states: [1, 0] }, tables);
  assert.deepEqual(out2[0].held, { grain: 3 }); assert.equal(out2[0].state, 1);
  assert.notEqual(out2[0].acct, recs[0].acct);
});

test('whole weeks with PHASE1_CHECKS: chain and network make goods, pay wages, keep the ledgers, deterministic', async () => {
  for (const src of [CHAIN, NETWORK]) {
    const { tables, hash } = await loadTables(src);
    const run = () => {
      const sim = createSim({ tables, tablesHash: hash, seed: 7, finance: false });
      const ledger = createLedger(PHASE1_CHECKS);
      let made = 0, wages = 0, reasons = 0;
      for (let w = 0; w < 104; w++) {
        const r = runWeek(sim, { ledger });
        reasons += r.reasons.length;
        for (let i = 0; i < sim.world.flows.made.length; i++) made += sim.world.flows.made[i];
        for (const b of sim.world.buildings) wages += b.acct.wages;
        for (const b of sim.world.buildings) {
          assert.ok(b.run >= 0 && b.run <= 1 && (b.plot ? b.capacity >= 0 : b.capacity > 0) && b.capacity <= b.built, b.id);
          assert.ok(Number.isFinite(b.cash) && b.cash >= 0, `${b.id} cash ${b.cash} after settle`);
        }
      }
      return { made, wages, reasons, hash: hashWorld(sim.world) };
    };
    const a = run(), b = run();
    assert.ok(a.made > 0 && a.wages > 0, JSON.stringify(a));
    assert.deepEqual(a, b);
  }
});

test('night 3: a two-output method (stock: meat + fabric) makes both goods; the second posting reads the cached input factor as a number', async () => {
  const { tables, world, ctx, G } = await full();
  world.buildings.push(makeBuilding(tables, { id: 'r', type: 'stock', state: 0, capacity: 1, method: 'stock.fenced_pasture+stock.sheep_ranch.sheep_ranch' }));   // meat from the base group, fabric from the sheep group (V3's two outputs)
  const bd = world.buildings.at(-1);
  P.initStocks(world, tables);                       // the start stocks: 4 weeks of every goods input
  bd.run = 1;
  P.beginWeek(ctx);
  const book = new Book();
  book.reset(0, G('meat'), false); P.postSells(ctx, book, 0, G('meat'));
  const afterMeat = bd.acct.made;
  assert.ok(afterMeat > 0, 'meat made');
  book.reset(0, G('fabric'), false); P.postSells(ctx, book, 0, G('fabric'));
  assert.ok(bd.acct.made > afterMeat, `fabric made too (was NaN -> 0): ${bd.acct.made} vs ${afterMeat}`);
});

// Custom scenarios may still supply an explicit lodging basket.
test('households stand-in, full tables: needs basket within budget shares; lodging; no shop trade', async () => {
  const { tables, world, ctx, G } = await full();
  tables.needs = {...tables.needs,rows:[...tables.needs.rows,
    {id:'lodging',level:1,goods:[{good:'lodging'}],basket:{basic:0.5}}]};
  poolCash(world);
  const B = H.basketOf(tables);
  assert.equal(B.test, false);
  assert.deepEqual(['grain', 'fabric', 'timber', 'furniture', 'sugar'].map((id) => !!B.goods[G(id)]), [true, true, true, true, true]);
  const kL = tables.services.index.get('lodging');
  assert.equal(tables.services.index.get('shoptrade'), undefined);
  assert.ok(B.services[kL]);
  H.setBudgets(ctx);
  const budget = world.households.budget[0];
  let spent = 0;
  const book = new Book();
  for (let g = 0; g < tables.goods.rows.length; g++) {
    book.reset(0, g, false); H.postBuys(ctx, book, 0, g);
    for (let k = 0; k < book.nBuy; k++) {
      if (book.bType[k] !== HOLDER.HOUSEHOLDS) continue;
      const cost = book.bQty[k] * world.markets.price[at(world, 0, g)];
      spent += cost;
      H.noteBuy(ctx, 0, g, book.bQty[k], book.bQty[k], cost);
    }
  }
  assert.ok(spent > 0 && spent <= budget + 1e-9, `${spent} <= ${budget}`);
  book.reset(0, kL, true); H.postServiceBuys(ctx, book, 0, kL);
  assert.equal(book.nBuy, 1);
  assert.ok(book.bQty[0] * world.services.price[kL] <= world.households.budget[0] + 1e-9);
  assert.equal(H.capitalOf(tables)[0], 0);
  close(H.wageWeek(world, tables, 0, tables.professions.index.get('mechanics')),
    2.4 * W * tables.professions.rows[tables.professions.index.get('mechanics')].wageMultiplier);
});
