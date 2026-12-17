// Construction sector (specs/CONSTRUCTION-SECTOR.md s.7): construction points (CP) are a state service made by the building
// 'construction'; sites buy CP and do the rest with their own crews. Short direct checks on the Aurelith start.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { dateOf, makeBuilding, listServices } from '../core/state.js';
import { createLedger } from '../core/ledger.js';
import { recipeOf, recipeById } from '../core/production.js';
import { composeRow } from '../core/pm.js';
import * as inv from '../core/finance/investment.js';
import { serviceOf, ownCostPerCp, cpPrice, fallbackBill } from '../core/finance/construction.js';
import { floorMult } from '../core/services.js';
import { unitBuildCost } from '../core/finance/firms.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const { tables: AUR, hash } = await loadTables(SRC);
const mkTable = (rows) => ({ table: 'startBuildings', schemaVersion: 1, rows, index: new Map(rows.map((r, i) => [r.id, i])) });
const BARE = { ...AUR, startBuildings: mkTable(AUR.startBuildings.rows.filter((r) => r.type !== 'construction')) };   // no sector anywhere
const STATE = AUR.states.index.get('elelard');
const K = serviceOf(AUR), nK = listServices(AUR).length;

/** a world with one wagon yard site (17 CP) in elelard over 3 weeks; ample: the state's sector is 12 levels. */
function withSite(tables, { ample = false } = {}) {
  const sim = createSim({ tables, tablesHash: hash, seed: 'cs' }), w = sim.world, n = w.states.nation[STATE];
  if (ample) { const b = w.buildings.find((x) => x.state === STATE && x.type === 'construction'); b.capacity = 12; b.built = 12; }
  w.sites.length = 0;
  const ctx = { world: w, tables, scratch: {}, reason() {}, alert() {}, date: dateOf(0, 1836), rng: sim.rng };
  const cost = inv.projectCost(ctx, 'wagonyard', STATE, 1);
  const i = inv.startSite(ctx, { state: STATE, type: 'wagonyard', owner: n, size: 1, cost, equity: cost, loan: 0, bank: -1 });
  w.sites[i].weeks = 3;
  return { sim, w, site: w.sites[i], ctx };
}
function finish(sim, site, max = 40) {
  const ledger = createLedger(), prices = [];
  let k = 0;
  for (; k < max && !site.done; k++) {
    const r = runWeek(sim, { ledger });
    assert.deepEqual(r.breaks ?? [], [], `ledger holds in week ${k}`);
    prices.push({ svc: cpPrice(sim.world, sim.tables ?? AUR, STATE), own: ownCostPerCp(sim.world, sim.tables ?? AUR, STATE) });
  }
  return { weeks: k, prices };
}

test('the service, the building and its methods exist; the start has sector levels where sites are built', () => {
  assert.ok(K >= 0, 'the construction service');
  assert.equal(floorMult(AUR, K), 0.7, 'its floor is the running cost, as freight');
  const row = AUR.buildings.rows[AUR.buildings.index.get('construction')];
  assert.equal(row.build.crewWeeks, 20);
  assert.deepEqual(row.build.materials, [{ good: 'tools', qty: 10 }]);
  const base = recipeById(AUR, 'construction.timber_and_brick');
  assert.equal(base.outputs[0].item.idx, K);
  const hands = AUR.professions.index.get('hands');
  assert.ok(Math.abs(base.staff.find((x) => x.prof === hands).perCap - 20) < 1e-9, '20 Hands a level');
  const bill = fallbackBill(AUR).map((m) => [m.id, Math.round(m.q * 1e6) / 1e6]);
  assert.deepEqual(bill, [['timber', 1.4], ['bricks', 3.6], ['tools', 0.4]], 'the timber-and-brick bill per CP');
  assert.ok(AUR.startBuildings.rows.some((r) => r.type === 'construction' && r.levels > 0));
  // a building's bill is its fittings: the timber and bricks per CP moved into the sector's methods
  const ship = AUR.buildings.rows[AUR.buildings.index.get('shipyard')];
  assert.deepEqual(ship.build.materials.map((m) => m.good + m.qty), ['timber63', 'tools13']);
  // the base price starts from wages: a crew-week + the bill; the sector's cost per CP is 10-20% under the fallback's
  const sim = createSim({ tables: AUR, tablesHash: hash, seed: 'p' }), w = sim.world, nG = w.dims.nGoods;
  const i = STATE * nK + K;
  assert.ok(Math.abs(w.services.base[i] - ownCostPerCp(w, AUR, STATE, (g) => w.markets.base[STATE * nG + g])) < 1e-9);
  assert.equal(w.services.price[i], w.services.base[i], 'it starts at base');
  const r = recipeOf(AUR, { type: 'construction', method: 'construction.timber_and_brick' });
  const wage = (p) => w.labour.wage[STATE * AUR.professions.rows.length + p];
  let own = 0;
  for (const x of r.staff) own += x.perCap * wage(x.prof);
  const perCp = own / r.outputs[0].perCap + (ownCostPerCp(w, AUR, STATE, (g) => w.markets.base[STATE * nG + g]) - ownCostPerCp(w, AUR, STATE, () => 0));
  const fall = ownCostPerCp(w, AUR, STATE, (g) => w.markets.base[STATE * nG + g]);
  assert.ok(perCp < fall * 0.9 && perCp > fall * 0.8, `sector ${perCp.toFixed(2)} vs fallback ${fall.toFixed(2)} a CP`);
});

test('a site in a state with a sector buys CP and finishes; with no sector it finishes on its own crews, slower and dearer', () => {
  const A = withSite(AUR, { ample: true });
  const a = finish(A.sim, A.site);
  assert.ok(A.site.done, 'finished');
  assert.ok(A.site.cpSector > 0.99 * A.site.crewWeeks, `bought its CP from the sector (${A.site.cpSector})`);
  assert.ok((A.site.cpOwn ?? 0) < 0.01 * A.site.crewWeeks);
  assert.ok(a.prices.some((p) => p.svc < p.own), 'the sector sold under what its own crews cost');
  const B = withSite(BARE);
  const b = finish(B.sim, B.site);
  assert.ok(B.site.done, 'finished on fallback crews');
  assert.equal(B.site.cpSector ?? 0, 0);
  assert.ok(Math.abs(B.site.cpOwn - B.site.crewWeeks) < 0.02 * B.site.crewWeeks, 'its own crews did all the work');
  assert.ok(Object.keys(B.site.fb).length === 3 && B.site.fb.timber > 0, 'and bought their own timber, bricks and tools');
  assert.ok(b.weeks > a.weeks, `slower without a sector (${b.weeks} vs ${a.weeks} weeks)`);
  assert.ok(b.prices.every((p) => p.own >= 0.9 * b.prices[0].own), 'priced at its own crews');
});

test('a short sector sells what it has; the site\'s own crews do the rest', () => {
  const S = withSite(AUR);
  finish(S.sim, S.site);
  assert.ok(S.site.done);
  assert.ok(S.site.cpSector > 0 && S.site.cpOwn > 0, `both: ${S.site.cpSector.toFixed(1)} bought, ${S.site.cpOwn.toFixed(1)} own`);
  assert.ok(Math.abs(S.site.cpSector + S.site.cpOwn - S.site.crewWeeks) < 0.02 * S.site.crewWeeks);
});

test('method switch: steel frame + electric cranes makes 2.4x CP per Hand and buys steel and electricity per CP', () => {
  const base = composeRow(AUR, 'construction.timber_and_brick'), mix = composeRow(AUR, 'construction.steel_frame+construction.power.electric');
  const hands = (r) => r.staff.find((x) => x.profession === 'hands').qty;
  const out = (r) => r.outputs.find((x) => x.good === 'construction').qty;
  assert.ok(Math.abs(out(mix) / hands(mix) / (out(base) / hands(base)) - 2.4) < 1e-6, 'x1.5 (frame) x 1.6 (cranes)');
  assert.equal(mix.staff.find((x) => x.profession === 'mechanics').qty, 0.4 + 0.6, '+0.6 mechanics');
  const per = (r, good) => (r.inputs.find((x) => x.good === good)?.qty ?? 0) / out(r);
  assert.ok(Math.abs(per(mix, 'steel') - 0.6) < 1e-6 && Math.abs(per(mix, 'electricity') - 0.3) < 1e-6, 'steel 0.6 and electricity 0.3 per CP');
  assert.ok(Math.abs(per(mix, 'timber') - 0.35) < 1e-6 && Math.abs(per(mix, 'bricks') - 1.2) < 1e-6 && Math.abs(per(mix, 'tools') - 0.4) < 1e-6, 'the rest of the frame bill per CP');
  assert.equal(per(mix, 'coal'), 0);
  const steam = composeRow(AUR, 'construction.timber_and_brick+construction.power.steam');
  assert.ok(Math.abs(out(steam) / out(base) - 1.3) < 1e-6 && Math.abs(per(steam, 'coal') - 0.4) < 1e-6, 'steam cranes: x1.3, coal 0.4 a CP');
  // the compiled weekly recipe a building runs
  const r = recipeOf(AUR, makeBuilding(AUR, { id: 'x', type: 'construction', state: STATE, capacity: 1, method: 'construction.steel_frame+construction.power.electric' }));
  assert.ok(Math.abs(r.outputs[0].perCap - 1.6 * 2.4) < 1e-6, '3.84 CP a level a week');
  const steel = AUR.goods.index.get('steel'), elec = AUR.goods.index.get('electricity');
  assert.ok(r.inputs.some((x) => x.item.idx === steel) && r.inputs.some((x) => x.item.idx === elec));
  assert.ok(Math.abs(r.inputs.find((x) => x.item.idx === steel).perCap / r.outputs[0].perCap - 0.6) < 1e-6);
});

test('unsold sector capacity is not made, and a sector that loses mothballs like any building', () => {
  const sim = createSim({ tables: AUR, tablesHash: hash, seed: 'moth' }), w = sim.world;
  const b = w.buildings.find((x) => x.state === STATE && x.type === 'construction');
  b.capacity = 1; b.built = 1; w.sites.length = 0;
  const n = w.states.nation[STATE];
  w.nations.ownersCash[n] = 0;                       // no new sites: nobody buys
  b.lossWeeks = 24;
  const ledger = createLedger();
  assert.deepEqual(runWeek(sim, { ledger }).breaks ?? [], []);
  assert.equal(w.services.sold[STATE * nK + K], 0, 'nothing sold: unsold capacity is not made');
  assert.equal(b.acct.revenue ?? 0, 0, 'no revenue');
  assert.ok((b.acct.profit ?? 0) < 0, 'wages and inputs are paid all the same: a loss');
  assert.deepEqual(runWeek(sim, { ledger }).breaks ?? [], []);
  assert.ok(b.mothballed || b.moth > 0, 'mothballed after the loss weeks');
});

test('investors count CP at the construction price: the building bill is CP x price + fittings', () => {
  const sim = createSim({ tables: AUR, tablesHash: hash, seed: 'cost' }), w = sim.world;
  const row = AUR.buildings.rows[AUR.buildings.index.get('shipyard')];
  const nG = w.dims.nGoods;
  const base = unitBuildCost(w, AUR, 'shipyard', STATE, { base: true });
  const fit = row.build.materials.reduce((a, m) => a + m.qty * (AUR.goods.rows[AUR.goods.index.get(m.good)].basePrice ?? 1), 0);
  const cp = ownCostPerCp(w, AUR, STATE, (g) => AUR.goods.rows[g].basePrice ?? 1);
  assert.ok(Math.abs(base - (row.build.crewWeeks * cp + fit)) < 1e-6, 'base cost = CP x the CP bill + fittings');
  // a cheap construction price (a sector with room) lowers today's cost; the own-crew cost caps it
  w.services.price[STATE * nK + K] = 0.5 * w.services.base[STATE * nK + K];
  const cheap = unitBuildCost(w, AUR, 'shipyard', STATE);
  w.services.price[STATE * nK + K] = 100;
  const dear = unitBuildCost(w, AUR, 'shipyard', STATE);
  assert.ok(cheap < dear, 'cheaper CP, cheaper building');
  const ctx = { world: w, tables: AUR, scratch: {}, reason() {}, alert() {}, date: dateOf(0, 1836), rng: sim.rng };
  assert.ok(inv.cpCost(w, AUR, STATE) <= ownCostPerCp(w, AUR, STATE, (g) => w.invest.avgPrice[STATE * nG + g] / Math.max(inv.INVEST.FILL_FLOOR, w.invest.fillLast[STATE * nG + g])) + 1e-9, 'owners never count more than their own crews');
  assert.ok(inv.projectCost(ctx, 'shipyard', STATE, 1) > 0);
});

test('live sites of an older save (no CP fields) run on: new site fields are default-safe', () => {
  const S = withSite(AUR);
  for (const f of ['fb', 'cpWk', 'cpLast', 'ownLast', 'cpSector', 'cpOwn']) delete S.site[f];
  finish(S.sim, S.site);
  assert.ok(S.site.done, 'finished without the fields');
  assert.ok(S.site.cpSector + S.site.cpOwn > 0.98 * S.site.crewWeeks);
});
