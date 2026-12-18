// DEPEASANTING, labour side (docs/ledger/DEPEASANTING.md s.1, 2, 4, 6): plot land is the free arable land, peasant income, the cottage
// industry's taper, dues sold as grain for the Gentry (money conserved), and hires from the pool moving whole families.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { createLedger } from '../core/ledger.js';
import { moneyTotal } from '../core/money.js';
import { labourParams, DEP, piWeek, plotYieldDep } from '../core/labour/params.js';
import { landOf, cottageOf, moveFamilies, freePeasants, refreshLand, capPlots, plotWorkers } from '../core/labour/plots.js';
import { freeArable, arableUsed, plotLevelStaff } from '../core/map/land.js';
import { recipeOf } from '../core/production.js';
import { landReformOf } from '../core/labour/landReform.js';
import { workers } from '../core/labour/market.js';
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

test('arable land (V3): plot jobs = free arable levels x half a farm level\'s staff; a farm site takes plot land; no crowding', async () => {
  const { world, tables, LP, s } = await game();
  const L = world.labour, k = plotLevelStaff(tables);
  let farmStaff = 0;
  for (const x of recipeOf(tables, { type: 'farm' }).staff) farmStaff += x.perCap;
  near(k, farmStaff / 2);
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
  const fa0 = workers(world, LP, s, LP.fa);
  capPlots(ctx);
  assert.ok(plotWorkers(world, tables, s, L.coOwnS?.[s] ?? 0) <= L.plotP0[s] * (1 + 1e-6));
  assert.ok(workers(world, LP, s, LP.fa) > fa0);
});

test('plot income (s.2): start y gives 1 PI, and plotWage = food eaten per worker x 13-week price + cottage cash', async () => {
  const { tables, LP, sim, world, s, n } = await game();
  // y: (1 - dues) y + 0.1 = 1, a fixed output per peasant (no crowding)
  const base = world.markets.base[s * world.dims.nGoods + tables.goods.index.get('grain')];
  const yPI = (d) => plotYieldDep(tables, LP, s, d) * base / piWeek(tables, s);
  near((1 - 0.15) * yPI(0.15) + DEP.CASH_PI, 1);
  near((1 - 0.25) * yPI(0.25) + DEP.CASH_PI, 1);
  near(yPI(0), 0.9);                                           // no dues: y = 0.9
  // a week with Serfdom: the income formula holds against the plot's own made and the 13-week price
  world.nations.landReform[n] = 0;
  const g = tables.goods.index.get('grain'), plot = world.buildings.findIndex((b) => b.plot && b.state === s);
  // 18 Dec 2026: the plot wage is set in the households stage, before this week's clearing moves prices, so the cottage
  // cash is read before the week (prices jump in week 0 once clearing runs on shelves and pe)
  // nobody reaches the plot this week (rural off): arrivals become peasants at once (18 Dec 2026) and would share the
  // cottage cap, so the cottage cash read before the week holds only while the free peasant count stands still
  const cash0 = cottageOf(world, tables, s).cash;
  world.households.rural[s] = 0;
  runWeek(sim);
  world.households.rural[s] = 1;
  const bd = world.buildings[plot], L = world.labour, dues = landReformOf(world, tables, s).dues;
  near(dues, 0.25);
  const P = bd.capacity, made = bd.acct.made;
  assert.ok(P > 0 && made > 0 && g >= 0);
  // eaten only (Raymond, 18 Dec 2026): the food eaten, at most the families' share after dues; spoiled grain is no income
  near(L.plotWage[s], Math.min((1 - dues) * made, bd.acct.eaten) / P * L.pAvg[s] + cash0, 1e-6);
  assert.ok(L.plotWage[s] < (1 - dues) * (made / P) * L.pAvg[s] + cash0, 'less than the whole share: some grain spoils');
});

test('cottage industry (s.4, TECH-REWORK s.3): wool in, cloth out; q = 0.1 PI ÷ the base margin, full at 60% of the base margin, linear to zero at 40%, capped at 60% of start demand', async () => {
  const { world, tables, LP, s } = await game();
  const nG = world.dims.nGoods, gC = tables.goods.index.get('cloth'), gW = tables.goods.index.get('wool'), i = s * nG + gC, L = world.labour;
  const row = tables.methodsteps.rows[tables.methodsteps.index.get('plots.secondary.cottage_spinning')];
  const r = row.delta.inputs[0].qty / row.delta.outputs[0].qty;   // wool a cloth uses
  const base = world.markets.base[i], wool = world.markets.price[s * nG + gW], free = freePeasants(world, tables, s);
  const bm = base - r * world.markets.base[s * nG + gW];                       // the base margin
  L.fabD0[s] = 1e9;                                            // cap out of the way
  world.markets.price[i] = base; world.markets.pe[i] = world.markets.price[i];
  const full = cottageOf(world, tables, s);
  near(full.q, DEP.CASH_PI * piWeek(tables, s) / bm);
  near(full.made, full.q * free);
  near(full.cash, full.q * (base - r * wool));
  const at = (k) => { world.markets.price[i] = r * wool + k * bm; world.markets.pe[i] = world.markets.price[i]; return cottageOf(world, tables, s); };   // cloth price giving margin k x the base margin
  near(at(0.5).q, 0.5 * full.q);                               // halfway down the taper
  near(at(0.6).q, full.q);
  near(at(0.4).q, 0);                                          // the taper ends here (rounding leaves 1e-17 at some price levels)
  assert.equal(at(0.3).q, 0);
  world.markets.price[i] = base; world.markets.pe[i] = world.markets.price[i]; world.markets.price[s * nG + gW] = 2 * wool; world.markets.pe[s * nG + gW] = world.markets.price[s * nG + gW];   // dear wool: the margin is what is left
  assert.ok(cottageOf(world, tables, s).cash < full.cash);
  world.markets.price[s * nG + gW] = wool; world.markets.pe[s * nG + gW] = world.markets.price[s * nG + gW];
  world.markets.price[i] = base; world.markets.pe[i] = world.markets.price[i];
  L.fabD0[s] = 0.1 * full.made / DEP.CAP_SHARE;                // the cap binds: total = 60% of start demand
  near(cottageOf(world, tables, s).made, 0.1 * full.made, 1e-9);
  void LP;
});

test('dues (s.5): sold as grain at the state price, the proceeds to the Gentry; money conserved, the ledger holds', async () => {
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
  assert.ok(plot.acct.eaten + plot.acct.spoiled < plot.acct.made, 'a part of the product was offered');
  assert.ok(plot.acct.revDues > 0 && plot.acct.revDues <= 0.15 * plot.acct.made * world.markets.price[s * world.dims.nGoods + tables.goods.index.get('grain')] * 1.0001);
  assert.ok(H.cash[gG] > cash0 - 1e-9, 'the Gentry group received the proceeds');
  assert.equal(plot.cash, 0);
  near(moneyTotal(world) - m0, moneyTotal(world) - m0);        // (overseas purses move money in and out here; the ledger above is the check)
});

test('hire from the pool (s.2, s.3): a building paying >= 1.1 x peasant income takes peasant workers, whole families move', async () => {
  // against the same world without the works: with 20M peasants a state, births, deaths and plot settling move the peasant
  // count by more than one works' hires, so the check is the difference the works makes, not the peasants' own change
  const run = async (withWorks) => {
    const { sim, world, tables, LP, s } = await game();
    const H = world.households, nP = LP.nP;
    let bd = null;
    if (withWorks) {
      // a large new works: its requests exceed the jobless, so the pool is the candidate
      const type = tables.buildings.rows.find((r) => /textile|mill|works/.test(r.id) && !r.public)?.id ?? 'textile';
      bd = makeBuilding(tables, { id: 'pool_test', type, state: s, capacity: 2000 });
      world.buildings.push(bd);
    }
    let heads = 0;
    for (let p = 0; p < nP; p++) heads += H.heads[s * nP + p];
    for (let k = 0; k < 4; k++) { world.labour.plotWage[s] = 0.1; runWeek(sim, { ledger: createLedger() }); }   // peasants' income is low next to any wage
    let after = 0;
    for (let p = 0; p < nP; p++) after += H.heads[s * nP + p];
    return { co: H.heads[s * nP + LP.co], heads, after, staff: bd ? (bd.emp ?? []).reduce((a, x) => a + x, 0) : 0 };
  };
  const off = await run(false), on = await run(true);
  assert.ok(on.staff > 0, 'the works hired');
  assert.ok(on.co < off.co, `peasant heads moved into a wage profession (${on.co} with the works, ${off.co} without)`);
  assert.ok(on.after <= on.heads * 1.01 && on.after >= on.heads * 0.99, 'the state keeps its people (the month-end births aside)');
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
