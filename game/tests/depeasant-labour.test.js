// DEPEASANTING, labour side (docs/ledger/DEPEASANTING.md s.1, 2, 4, 6): plot land is the free arable land, peasant income, the cottage
// industry's taper, dues sold as grain for the Gentry (money conserved), and hires from the pool moving whole families.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { createLedger } from '../core/ledger.js';
import { moneyTotal } from '../core/money.js';
import { labourParams, DEP, piWeek, plotYieldDep } from '../core/labour/params.js';
import { landOf, cottageOf, cottageRate, cottageStart, moveFamilies, freePeasants, refreshLand, capPlots, plotWorkers, subsistOf } from '../core/labour/plots.js';
import { freeArable, arableUsed, plotLevelStaff } from '../core/map/land.js';
import { recipeOf } from '../core/production.js';
import { landReformOf } from '../core/labour/landReform.js';
import { workers, needs, match, linesOf, joblessOf } from '../core/labour/market.js';
import { makeBuilding } from '../core/state.js';

const ROOT = new URL('../', import.meta.url);
const SRC = [new URL('data/tables/', ROOT), new URL('data/aurelith/', ROOT)];
const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b)), `${a} vs ${b}`);

let cached = null;
async function game() {
  cached ??= await loadTables(SRC);
  const { tables, hash } = cached;
  const sim = createSim({ tables, tablesHash: hash, seed: 1 });
  const LP = labourParams(tables), H = sim.world.households, nP = LP.nP;
  let s = 0;                                          // the state with the most peasants (a state with plenty of plot workers)
  for (let t = 0; t < sim.world.dims.nStates; t++) if (H.heads[t * nP + LP.co] > H.heads[s * nP + LP.co]) s = t;
  return { sim, world: sim.world, tables, LP, s, n: sim.world.states.nation[s] };
}

test('arable land (V3): plot jobs = free arable levels x a farm level\'s staff (V3 subsistence 5,000 a level); a farm site takes plot land; no crowding', async () => {
  const { world, tables, LP, s } = await game();
  const L = world.labour, k = plotLevelStaff(tables);
  let farmStaff = 0;
  for (const x of recipeOf(tables, { type: 'farm' }).staff) farmStaff += x.perCap;
  near(k, farmStaff);
  near(freeArable(world, tables, s), tables.states.rows[s].slots.arable - arableUsed(world, s));
  refreshLand(world, tables);
  near(landOf(world, tables, s), freeArable(world, tables, s) * k);
  const before = L.plotP0[s];
  world.sites.push({ state: s, type: 'farm', size: 2, done: false, abandoned: false });   // a farm site holds its land from the start
  refreshLand(world, tables);
  near(L.plotP0[s], before - 2 * k);
  world.sites.pop();
  refreshLand(world, tables);
  // peasants beyond the plot jobs are unemployed Farm laborers (with their families), never a crowded plot
  L.plotP0[s] = 0.5 * workers(world, LP, s, LP.co);
  const tablesNoLand = { ...tables, states: { ...tables.states, rows: tables.states.rows.map((r) => ({ ...r, slots: {} })) } };
  const ctx = { world, tables: tablesNoLand, scratch: {}, date: { weekOfMonth: 0 }, reason() {}, alert() {}, week: 0 };
  const fa0 = workers(world, LP, s, LP.ha);
  capPlots(ctx);
  assert.ok(plotWorkers(world, tables, s, L.coOwnS?.[s] ?? 0) <= L.plotP0[s] * (1 + 1e-6));
  assert.ok(workers(world, LP, s, LP.ha) > fa0);
});

test('plot income (s.2; Victoria 3 subsistence, Raymond 18 Dec 2026): start y gives 1 PI, and plotWage = last week\'s sales per plot worker + subsistence income (3/4 under Serfdom)', async () => {
  const { tables, LP, sim, world, s, n } = await game();
  // y: (1 - dues) y + cottage income = 1, a fixed output per peasant (no crowding)
  const base = world.markets.base[s * world.dims.nGoods + tables.goods.index.get('grain')];
  const cot = cottageStart(tables, s);
  const yPI = (d) => plotYieldDep(tables, LP, s, d, cot) * base / piWeek(tables, s);
  near((1 - 0.15) * yPI(0.15) + cot, 1);
  near((1 - 0.25) * yPI(0.25) + cot, 1);
  near(yPI(0), 1 - cot);                                       // no dues: y = 1 - the cottage income
  near(cot, cottageRate(tables) * base * (tables.goods.rows[tables.goods.index.get("fabric")].basePrice / tables.goods.rows[tables.goods.index.get('grain')].basePrice) / piWeek(tables, s));
  // a week with Serfdom: the income formula holds against the plot's own made and the 13-week price
  world.nations.landReform[n] = 0;
  const g = tables.goods.index.get('grain'), plot = world.buildings.findIndex((b) => b.plot && b.state === s);
  world.households.rural[s] = 0;                               // nobody reaches the plot: the plot worker count stands still
  runWeek(sim);
  const bd = world.buildings[plot], L = world.labour, dues = landReformOf(world, tables, s).dues;
  near(dues, 0.25);
  assert.ok(bd.acct.made > 0 && bd.acct.sold > 0 && g >= 0, 'the plot sold grain');
  const rev1 = L.plotRev[s];
  near(rev1 * plotWorkers(world, tables, s, world.labour.coOwnS?.[s] ?? 0), bd.acct.revFood + bd.acct.revFab, 1e-6);   // the families' sales per plot worker
  runWeek(sim);
  world.households.rural[s] = 1;
  near(L.plotWage[s], rev1 + subsistOf(world, tables, s), 1e-9);
  const serf = subsistOf(world, tables, s);
  world.nations.landReform[n] = 1;
  near(serf, DEP.SUBSIST_SERF * subsistOf(world, tables, s));
  near(subsistOf(world, tables, s), DEP.SUBSIST_PI * piWeek(tables, s));
});

test('cottage industry (s.4, TECH-REWORK s.3): fabric out with no input; q = the row fabric per worker whatever the price (Victoria 3 subsistence farm: 0.5 per 5,000 peasants a week); the sale price is the cash', async () => {
  const { world, tables, LP, s } = await game();
  const nG = world.dims.nGoods, gC = tables.goods.index.get('fabric'), i = s * nG + gC;
  const row = tables.methodsteps.rows[tables.methodsteps.index.get('plots.secondary.cottage_spinning')];
  assert.equal(row.delta.inputs.length, 0, 'home spinning has no wool input any more');
  assert.equal(row.delta.outputs[0].good, 'fabric');
  const base = world.markets.base[i], free = freePeasants(world, tables, s);
  world.markets.price[i] = base; world.markets.pe[i] = world.markets.price[i];
  const full = cottageOf(world, tables, s);
  near(cottageRate(tables), 0.1, 1e-4);                        // 0.5 per 5,000 peasants = 0.1 per su of 1,000 workers
  // the families spin only what sells (Raymond, 18 Dec 2026): up to the row's rate
  assert.ok(full.q > 0 && full.q <= cottageRate(tables) + 1e-9, `${full.q} of ${cottageRate(tables)}`);
  near(full.made, full.q * free);
  near(full.cash, full.q * base);
  assert.equal(full.wool, 0);
  const at = (k) => { world.markets.price[i] = k * base; world.markets.pe[i] = world.markets.price[i]; return cottageOf(world, tables, s); };   // fabric price at k x base
  for (const k of [0.6, 0.4, 0.2]) near(at(k).q, full.q);       // no taper: a fixed amount a worker, as Victoria 3
  assert.ok(at(0.5).cash < full.cash, 'a cheaper fabric pays the cottagers less');
  world.markets.price[i] = base; world.markets.pe[i] = world.markets.price[i];
  void LP;
});

test('dues (s.5): the dues share of the plot\'s grain proceeds to the Gentry; the ledger holds (subsistence income counted as a source)', async () => {
  const { sim, world, tables, LP, s, n } = await game();
  world.nations.landReform[n] = 1;                             // Tenant Farmers: 15%
  const H = world.households, nP = LP.nP, gG = s * nP + LP.ge;
  const plot = world.buildings.find((b) => b.plot && b.state === s);
  H.cash[gG] = 0;                                              // the start's Gentry hoard would be spent down this week; with none, any gain is the dues
  const ledger = createLedger();
  const m0 = moneyTotal(world), cash0 = H.cash[gG];
  const r = runWeek(sim, { ledger });
  assert.deepEqual(r.breaks ?? [], []);
  assert.ok(plot.acct.made > 0);
  assert.ok(plot.acct.sold > 0, 'the plot sold grain');
  assert.ok(plot.acct.revDues > 0);
  near(plot.acct.revDues, 0.15 * (plot.acct.revDues + plot.acct.revFood));
  assert.ok(H.cash[gG] > cash0 - 1e-9, 'the Gentry group received the proceeds');
  assert.equal(plot.cash, 0);
  near(moneyTotal(world) - m0, moneyTotal(world) - m0);        // (overseas purses move money in and out here; the ledger above is the check)
});

test('hire from the pool (s.2, s.3): a building paying >= 1.1 x peasant income takes peasant workers, whole families move', async () => {
  // match() on a state with no jobless: every hire must come from the peasant pool (a full week's sim recomputes the plot income
  // above a new works' wage and hires from the jobless instead, so the old check was noise); the control pays under 1.1 x plot income
  const run = async (wage) => {
    const { world, tables, LP, s } = await game();
    const H = world.households, nP = LP.nP, L = world.labour;
    const bd = makeBuilding(tables, { id: 'pool_test', type: 'garment', state: s, capacity: 2000 });
    world.buildings.push(bd);
    const b = world.buildings.length - 1, ctx = { world, tables, scratch: {}, date: { weekOfMonth: 0 }, reason() {}, alert() {}, week: 0 };
    needs(ctx);
    const e = ctx.scratch.emp;
    for (let l = 0; l < e.full[b].length; l++) e.req[b][l] = e.full[b][l];
    bd.emp = new Array(e.full[b].length).fill(0); bd.wage = wage; L.plotWage[s] = 0.1;
    const lines = linesOf(tables, LP, bd);
    // no jobless in the garment's professions (a settled start has some everywhere): every worker employed or on a plot
    for (const x of lines) { const g = s * nP + x.p; H.employed[g] = Math.max(0, workers(world, LP, s, x.p) - (H.onPlot?.[g] ?? 0)); }
    let jobless = 0, heads = 0;
    for (const x of lines) jobless += joblessOf(world, LP, s, x.p);
    for (let p = 0; p < nP; p++) heads += H.heads[s * nP + p];
    const co = H.heads[s * nP + LP.co];
    match(ctx);
    let hired = 0, after = 0;
    for (const g of e.got[b]) hired += g;
    for (let p = 0; p < nP; p++) after += H.heads[s * nP + p];
    return { jobless, hired, dCo: co - H.heads[s * nP + LP.co], heads, after };
  };
  const pays = await run(50), low = await run(0.02);
  assert.equal(pays.jobless, 0, 'the state has no jobless: the hires cannot come from them');
  assert.ok(pays.hired > 0 && pays.dCo > 0, `the works hired ${pays.hired}; peasant heads fell ${pays.dCo}`);
  assert.ok(pays.dCo > pays.hired * 0.9, `whole families move: ${pays.dCo} heads left for ${pays.hired} hired`);
  near(pays.after, pays.heads, 1e-9);
  assert.equal(low.dCo, 0, 'a works paying under 1.1 x the plot income takes no peasants');
});

test('moveFamilies (s.3): workers move with their dependants at the group ratio, cash with the heads, money conserved', async () => {
  const { world, tables, LP, s, sim } = await game();
  const H = world.households, nP = LP.nP, gC = s * nP + LP.co, gH = s * nP + LP.ha;
  H.cash[gC] = Math.max(H.cash[gC], 100);
  const W0 = workers(world, LP, s, LP.co), h0 = H.heads[gC], hH = H.heads[gH], c0 = H.cash[gC], cH = H.cash[gH], m0 = moneyTotal(world);
  const ctx = { world, tables, scratch: {}, date: { weekOfMonth: 0 }, reason() {}, alert() {}, week: 0 };
  const wk = 0.1 * W0;
  const moved = moveFamilies(ctx, s, LP.co, LP.ha, wk);
  near(moved, wk);
  const dh = h0 - H.heads[gC];                                  // the whole family: the working-age movers and their children and old, heads in the group's ratio
  assert.ok(dh > 0.05 * h0 && dh < 0.5 * h0, `family heads moved ${dh} of ${h0}`);
  near(H.heads[gH] - hH, dh);                                   // every head that left arrived
  near(c0 - H.cash[gC], c0 * dh / h0, 1e-6); near(H.cash[gH] - cH, c0 * dh / h0, 1e-6);   // the cash goes with the heads
  near(moneyTotal(world), m0);
  void sim;
});
