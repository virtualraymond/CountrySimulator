// Construction sector (specs/CONSTRUCTION-SECTOR.md s.7): construction points (CP) are a state service made by the building
// 'construction'; CP are national (one book per nation) and the only work a site gets: sites have no crews of their own. Short direct checks on the Aurelith start.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { dateOf, makeBuilding, listServices } from '../core/state.js';
import { createLedger } from '../core/ledger.js';
import { recipeOf, recipeById } from '../core/production.js';
import { composeRow } from '../core/pm.js';
import * as inv from '../core/finance/investment.js';
import { serviceOf, pointCost, pointQty, cpPrice, fallbackBill, meanCpPrice } from '../core/finance/construction.js';
import { floorMult } from '../core/services.js';
import { unitBuildCost } from '../core/finance/firms.js';
import { HOLDER } from '../core/money.js';
import { nationMean, linesOf } from '../core/labour/market.js';
import { labourParams } from '../core/labour/params.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const { tables: AUR, hash } = await loadTables(SRC);
const mkTable = (rows) => ({ table: 'startBuildings', schemaVersion: 1, rows, index: new Map(rows.map((r, i) => [r.id, i])) });
// the sector's own inputs are taken as delivered: the cold start's market sends it no timber, and production now follows deliveries
const FED = { ...AUR, methods: { ...AUR.methods, rows: AUR.methods.rows.map((m) => (m.building === 'construction' ? { ...m, inputs: [] } : m)) } };
const BARE = { ...AUR, startBuildings: mkTable(AUR.startBuildings.rows.filter((r) => r.type !== 'construction')) };   // no sector anywhere
const STATE = AUR.states.index.get('elelard');
const K = serviceOf(AUR), nK = listServices(AUR).length;

/** a world with one wagon yard site (17 CP) in elelard over 3 weeks; ample: the state's sector is 12 levels. */
function withSite(tables, { ample = false } = {}) {
  const sim = createSim({ tables, tablesHash: hash, seed: 'cs' }), w = sim.world, n = w.states.nation[STATE];
  // one level unless ample (the start had one level a state until 17 Dec 2026 night; it is now sized to the first year's demand)
  { const b = w.buildings.find((x) => x.state === STATE && x.type === 'construction'); if (b) { b.capacity = ample ? 12 : 1; b.built = b.capacity; } }
  for (const x of w.buildings) if (x.type === 'construction' && x.state !== STATE && w.states.nation[x.state] === n) { x.capacity = 0; x.built = 0; }   // points are national: the nation's only sector is elelard's
  w.sites.length = 0;
  w.fiscal.worksPaused.fill(1);   // the AI's government sites would compete for the state's crews and CP: this test isolates one site
  const ctx = { world: w, tables, scratch: {}, reason() {}, alert() {}, date: dateOf(0, 1836), rng: sim.rng };
  const cost = inv.projectCost(ctx, 'wagonyard', STATE, 1);
  const i = inv.startSite(ctx, { state: STATE, type: 'wagonyard', owner: n, size: 1, cost, equity: cost, loan: 0, bank: -1 });
  w.sites[i].weeks = 3;
  return { sim, w, site: w.sites[i], ctx };
}
/** runs weeks until the site is done (its materials are taken as delivered, see below). */
function finish(sim, site, max = 40) {
  const ledger = createLedger(), prices = [];
  let k = 0;
  for (; k < max && !site.done; k++) {
    for (const id of Object.keys(site.mat)) site.got[id] = site.mat[id];   // work waits for materials (collapse B1): the cold start's market does not deliver them, so they count as arrived
    const r = runWeek(sim, { ledger });
    assert.deepEqual(r.breaks ?? [], [], `ledger holds in week ${k}`);
    prices.push({ svc: cpPrice(sim.world, sim.tables ?? AUR, STATE), own: pointCost(sim.world, sim.tables ?? AUR, STATE), base: sim.world.services.base[STATE * sim.world.services.band.length / sim.world.dims.nStates + serviceOf(sim.tables ?? AUR)] });
  }
  return { weeks: k, prices };
}

test('the service, the building and its methods exist; the start has sector levels where sites are built', () => {
  assert.ok(K >= 0, 'the construction service');
  assert.equal(floorMult(AUR, K), 0.7, 'its floor is the running cost, as freight');
  const row = AUR.buildings.rows[AUR.buildings.index.get('construction')];
  assert.equal(row.build.crewWeeks, 2.2);   // Victoria 3's construction sector tier 25 x K (tools/construction-tiers.mjs, 18 Dec 2026)
  assert.deepEqual(row.build.materials, [], 'points only, as Victoria 3 (required_construction)');
  const base = recipeById(AUR, 'construction.timber_and_brick');
  assert.equal(base.outputs[0].item.idx, K);
  const hands = AUR.professions.index.get('hands');
  assert.ok(Math.abs(base.staff.find((x) => x.prof === hands).perCap - 0.8) < 1e-9, '0.8 Hands a level (V3 construction sector: 800 laborers of 1,000 a staff unit, 18 Dec 2026)');
  const bill = fallbackBill(AUR).map((m) => [m.id, Math.round(m.q * 1e6) / 1e6]);
  assert.deepEqual(bill, [['fabric', 15.624953], ['timber', 46.875002]], 'the wooden-buildings bill per CP (Victoria 3: wood 75, fabric 25, at one scale: 3.93 x the bill of before)');
  assert.ok(AUR.startBuildings.rows.some((r) => r.type === 'construction' && r.levels > 0));
  // a building's own bill keeps no construction goods (19 Dec 2026): timber and tools come with every point, as V3's
  // wood and tools; goods that belong to the building (a railway's steel) stay
  const ownBill = (id) => AUR.buildings.rows[AUR.buildings.index.get(id)].build.materials.map((m) => m.good);
  assert.deepEqual(ownBill('shipyard'), []);
  assert.deepEqual(ownBill('railway'), ['steel']);
  for (const r of AUR.buildings.rows) assert.ok(!(r.build?.materials ?? []).some((m) => m.good === 'timber' || m.good === 'tools'), r.id);
  // Victoria 3: a point costs the goods the sector uses for it (no wage: the sector's staff are the treasury's); the base
  // price is those goods at local base prices
  const sim = createSim({ tables: AUR, tablesHash: hash, seed: 'p' }), w = sim.world, nG = w.dims.nGoods;
  const i = STATE * nK + K;
  assert.ok(Math.abs(w.services.base[i] - pointCost(w, AUR, STATE, (g) => w.markets.base[STATE * nG + g])) < 1e-9);
  // it starts at the price the start wrote (a settled start: the run's price, sites under way bidding for points), at base when none
  const mrow = AUR.startMarkets.rows.find((r) => r.id === 'elelard:construction');
  assert.equal(w.services.price[i], mrow ? mrow.price : w.services.base[i], 'it starts at the written price');
  assert.equal(pointCost(w, AUR, STATE, () => 0), 0, 'no wage in a point\'s price');
  // the goods are the state's sectors' own method inputs per point they make
  const secs = w.buildings.filter((bd) => bd.type === 'construction' && bd.state === STATE && bd.built > 0);
  assert.ok(secs.length > 0, 'the state has a sector');
  let W = 0; const want = new Map();
  for (const bd of secs) {
    const r = recipeOf(AUR, bd), o = r.outputs.find((x) => x.item.kind === 'service' && x.item.idx === K), wt = o.perCap * bd.built;
    W += wt;
    for (const x of r.inputs) if (x.item.kind === 'good' && x.perCap > 0) want.set(x.item.idx, (want.get(x.item.idx) ?? 0) + wt * x.perCap / o.perCap);
  }
  for (const m of pointQty(w, AUR, STATE)) assert.ok(Math.abs(m.q - want.get(m.g) / W) < 1e-9, `${m.id} per point`);
});

test('a site in a state with a sector buys CP and finishes; with no sector anywhere in the nation it waits (no work, no crew wages, no foreclosure)', () => {
  const A = withSite(FED, { ample: true });
  const a = finish(A.sim, A.site);
  assert.ok(A.site.done, 'finished');
  assert.ok(A.site.cpSector > 0.99 * A.site.crewWeeks, `bought its CP from the sector (${A.site.cpSector})`);
  assert.ok((A.site.cpOwn ?? 0) === 0, 'sites have no crews of their own');
  assert.ok(a.prices.every((p) => Math.abs(p.svc - p.base) < 1e-9 * Math.max(1, p.base)), 'no price: a point is paid at its cost every week (Raymond, 17 Dec 2026)');
  // 17 Dec 2026 (Raymond): no own crews. Without a sector in the nation nothing builds; the site waits for one.
  const B = withSite(BARE);
  const weeks = inv.INVEST.STUCK_WEEKS + 10;
  finish(B.sim, B.site, weeks);
  assert.ok(!B.site.done, 'not finished');
  assert.equal(B.site.workDone, 0, 'no work done');
  assert.equal(B.site.cpSector ?? 0, 0);
  assert.equal(B.site.cpOwn ?? 0, 0, 'no own crews');
  // no crews and no points bought (checked above): what the site's cash pays for is its fittings, which are real goods
  assert.ok(!B.site.foreclosed && !B.site.abandoned, 'waiting is not a reason to foreclose or abandon');
  assert.ok(B.site.stuck < inv.INVEST.STUCK_WEEKS, 'a site queued for points is not counted stuck');
});

/** a sector in a short state serves the nation's sites in queue order: runs weeks with every site's materials taken as delivered. */
function weeksOf(sim, sites, n) {
  const ledger = createLedger();
  for (let k = 0; k < n; k++) {
    for (const site of sites) if (!site.done) for (const id of Object.keys(site.mat)) site.got[id] = site.mat[id];
    assert.deepEqual(runWeek(sim, { ledger }).breaks ?? [], [], `ledger holds in week ${k}`);
  }
}

test('a short national sector serves sites in queue order, each at its full weekly rate; the later ones wait', () => {
  const S = withSite(FED);                          // one level on wooden buildings: about 1.6 CP a week, less than one site's weekly rate
  const { w, ctx, sim } = S, n = w.states.nation[STATE];
  for (const b of w.buildings) if (b.type === 'construction') b.method = 'construction.timber_and_brick';
  const cost = inv.projectCost(ctx, 'wagonyard', STATE, 1);
  const j = inv.startSite(ctx, { state: STATE, type: 'wagonyard', owner: n, size: 1, cost, equity: cost, loan: 0, bank: -1 });
  const first = S.site, second = w.sites[j];
  second.weeks = 3;
  assert.ok(first.crewWeeks / first.weeks > 2, 'a site wants more than the sector makes');
  weeksOf(sim, [first, second], 8);
  assert.ok(first.workDone > 0, 'the oldest site gets the points');
  assert.equal(second.workDone, 0, 'the second waits');
  assert.ok(second.stuck < inv.INVEST.STUCK_WEEKS && !second.abandoned && !second.foreclosed, 'waiting its turn is not being stuck');
  // a priority site goes ahead of an older one
  second.priority = true;
  const before1 = first.workDone;
  weeksOf(sim, [first, second], 4);
  assert.ok(second.workDone > 0, 'the priority site now gets the points');
  assert.ok(first.workDone - before1 < 1e-9, 'the older one waits');
});

test('a sector in one state of a nation supplies a site in another state of the same nation', () => {
  const sim = createSim({ tables: FED, tablesHash: hash, seed: 'cs-nat' }), w = sim.world;
  const n = w.states.nation[STATE];
  const other = [...w.states.nation.keys()].find((s) => s !== STATE && w.states.nation[s] === n);
  assert.ok(other >= 0, 'the nation has another state');
  for (const x of w.buildings) if (x.type === 'construction' && x.state !== STATE) { x.capacity = 0; x.built = 0; }   // elelard's is the nation's only sector
  const sec = w.buildings.find((x) => x.state === STATE && x.type === 'construction');
  sec.capacity = 12; sec.built = 12;
  w.sites.length = 0;
  w.fiscal.worksPaused.fill(1);
  const ctx = { world: w, tables: FED, scratch: {}, reason() {}, alert() {}, date: dateOf(0, 1836), rng: sim.rng };
  const cost = inv.projectCost(ctx, 'wagonyard', other, 1);
  const i = inv.startSite(ctx, { state: other, type: 'wagonyard', owner: n, size: 1, cost, equity: cost, loan: 0, bank: -1 });
  const site = w.sites[i];
  site.weeks = 3;
  finish(sim, site, 40);
  assert.ok(site.done, 'finished');
  assert.ok(site.cpSector > 0.99 * site.crewWeeks, `its points came from the sector in the other state (${site.cpSector})`);
  assert.equal(site.cpOwn ?? 0, 0);
  const k = STATE * nK + K, k2 = other * nK + K;
  assert.equal(w.services.price[k], w.services.price[k2], 'one price across the nation');
});

test('method switch: iron frame + electric cranes makes 1.6 x the frame\'s points and buys its V3 materials and electricity per CP', () => {
  const frame = composeRow(AUR, 'construction.iron_framing'), mix = composeRow(AUR, 'construction.iron_framing+construction.power.electric');
  const out = (r) => r.outputs.find((x) => x.good === 'construction').qty;
  const per = (r, good) => (r.inputs.find((x) => x.good === good)?.qty ?? 0) / out(r);
  assert.ok(Math.abs(out(mix) / out(frame) - 1.6) < 1e-6, 'electric cranes x1.6');
  assert.ok(Math.abs(mix.staff.find((x) => x.profession === 'mechanics').qty - (frame.staff.find((x) => x.profession === 'mechanics')?.qty ?? 0) - 0.39) < 1e-9, '+0.39 mechanics (0.6 x 0.65, baked)');
  assert.ok(Math.abs(per(mix, 'iron') - per(frame, 'iron') / 1.6) < 1e-6 || Math.abs(per(mix, 'iron') - per(frame, 'iron')) < 1e-6, 'the frame\'s materials per CP');
  assert.ok(Math.abs(per(mix, 'electricity') - 1.429) < 1e-6 && per(mix, 'coal') === 0, 'electricity 1.429 per CP, no coal');
  const base = composeRow(AUR, 'construction.timber_and_brick'), steam = composeRow(AUR, 'construction.timber_and_brick+construction.power.steam');
  assert.ok(Math.abs(out(steam) / out(base) - 1.3) < 1e-6 && Math.abs(per(steam, 'coal') - 0.952) < 1e-6, 'steam cranes: x1.3, coal 0.952 a CP');
  const r = recipeOf(AUR, makeBuilding(AUR, { id: 'x', type: 'construction', state: STATE, capacity: 1, method: 'construction.iron_framing+construction.power.electric' }));
  assert.ok(Math.abs(r.outputs[0].perCap - 1.6 * out(frame) * 12 / 52) < 1e-6, 'a level makes 1.6 x the frame\'s points a week');
  const iron = AUR.goods.index.get('iron'), elec = AUR.goods.index.get('electricity');
  assert.ok(r.inputs.some((x) => x.item.idx === iron) && r.inputs.some((x) => x.item.idx === elec));
});

test('unsold sector capacity is not made, and a sector that loses is not mothballed (17 Dec 2026 closure rule; week 0 has no demand record, so it orders in full once)', () => {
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
  assert.ok(!b.mothballed && !(b.moth > 0), 'not mothballed after the loss weeks: labour lays it off instead');
});

test('investors count CP at the construction price: the building bill is CP x price + fittings', () => {
  const sim = createSim({ tables: AUR, tablesHash: hash, seed: 'cost' }), w = sim.world;
  const row = AUR.buildings.rows[AUR.buildings.index.get('shipyard')];
  const nG = w.dims.nGoods;
  const base = unitBuildCost(w, AUR, 'shipyard', STATE, { base: true });
  const fit = row.build.materials.reduce((a, m) => a + m.qty * (AUR.goods.rows[AUR.goods.index.get(m.good)].basePrice ?? 1), 0);
  const cp = pointCost(w, AUR, STATE, (g) => AUR.goods.rows[g].basePrice ?? 1);
  assert.ok(Math.abs(base - (row.build.crewWeeks * cp + fit)) < 1e-6, 'base cost = CP x the CP bill + fittings');
  // today's construction price sets today's cost
  w.services.price[STATE * nK + K] = 0.5 * w.services.base[STATE * nK + K];
  const cheap = unitBuildCost(w, AUR, 'shipyard', STATE);
  w.services.price[STATE * nK + K] = 100;
  const dear = unitBuildCost(w, AUR, 'shipyard', STATE);
  assert.ok(cheap < dear, 'cheaper CP, cheaper building');
  const ctx = { world: w, tables: AUR, scratch: {}, reason() {}, alert() {}, date: dateOf(0, 1836), rng: sim.rng };
  assert.equal(inv.cpCost(w, AUR, STATE), meanCpPrice(w, AUR, STATE), 'owners count points at their 12-month mean price');
  assert.ok(inv.projectCost(ctx, 'shipyard', STATE, 1) > 0);
});

test('live sites of an older save (no CP fields) run on: new site fields are default-safe', () => {
  const S = withSite(FED);
  for (const f of ['fb', 'cpWk', 'cpLast', 'ownLast', 'cpSector', 'cpOwn']) delete S.site[f];
  finish(S.sim, S.site, 80);
  assert.ok(S.site.done, 'finished without the fields');
  assert.ok((S.site.cpSector ?? 0) > 0.98 * S.site.crewWeeks);
});

// Raymond, 17 Dec 2026 (night): the construction sector is government owned, pays the nation's mean wage, and buys materials only for the points wanted.
test('a new game\'s construction sectors are the treasury\'s, and private investors never pick the type', () => {
  const sim = createSim({ tables: AUR, tablesHash: hash, seed: 'gov' }), w = sim.world;
  const secs = w.buildings.filter((x) => x.type === 'construction');
  assert.ok(secs.length >= 6);
  for (const b of secs) assert.equal(b.ownerType, HOLDER.TREASURY, b.id);
  const ctx = { world: w, tables: AUR, scratch: {}, reason() {}, alert() {}, date: dateOf(0, 1836), rng: sim.rng };
  for (let n = 0; n < w.dims.nNations; n++) assert.ok(!inv.candidates(ctx, n).some((c) => c.type === 'construction'), 'no private candidate of the type');
});

test('a sector with no points wanted buys no materials; with sites it buys for them; wages are paid either way', () => {
  const sim = createSim({ tables: AUR, tablesHash: hash, seed: 'use' }), w = sim.world;
  w.sites.length = 0;
  w.fiscal.worksPaused.fill(1);   // points are national: no government and no private site anywhere in the nation may want them
  const pool = w.nations.ownersCash[w.states.nation[STATE]];
  w.nations.ownersCash[w.states.nation[STATE]] = 0;
  const b = w.buildings.find((x) => x.state === STATE && x.type === 'construction');
  const ledger = createLedger();
  for (let k = 0; k < 3; k++) assert.deepEqual(runWeek(sim, { ledger }).breaks ?? [], []);
  assert.equal(w.services.demand[STATE * nK + K], 0, 'nobody wants points');
  assert.equal(b.acct.inputs, 0, 'no points wanted: no materials bought');
  assert.ok(b.acct.wages > 0, 'the staff it has is paid all the same');
  // the treasury keeps the sector at full employment with nothing to build (Raymond, 18 Dec 2026)
  const LP = labourParams(AUR), lines = linesOf(AUR, LP, b);
  const full = lines.reduce((a, x) => a + x.perCap * b.capacity, 0), staff = b.emp.reduce((a, x) => a + x, 0);
  assert.ok(staff >= 0.95 * full, `idle sector fully staffed: ${staff} of ${full}`);
  assert.ok(b.acct.profit >= -1e-6 || b.cash >= -1e-6, 'the treasury covers the idle wages');
  const ctx = { world: w, tables: AUR, scratch: {}, reason() {}, alert() {}, date: dateOf(0, 1836), rng: sim.rng };
  const n = w.states.nation[STATE], cost = inv.projectCost(ctx, 'wagonyard', STATE, 1);
  w.nations.ownersCash[n] = pool;
  const stock = () => Object.values(b.inStock).reduce((a, x) => a + x, 0);
  const s0 = stock();
  inv.startSite(ctx, { state: STATE, type: 'wagonyard', owner: n, size: 1, cost, equity: cost, loan: 0, bank: -1 });
  runWeek(sim, { ledger });
  assert.ok(w.services.demand[STATE * nK + K] > 0, 'the site wants points');
  // the sector holds a 4-week stock of materials: points wanted use it up (and are refilled by purchases)
  assert.ok(stock() < s0 || b.acct.inputs > 0, 'points wanted: materials used from the stock or bought for them');
});

test('the sector pays the nation\'s mean wage per profession and does not move with its margin', () => {
  const sim = createSim({ tables: AUR, tablesHash: hash, seed: 'wage' }), w = sim.world;
  w.sites.length = 0;
  const b = w.buildings.find((x) => x.state === STATE && x.type === 'construction');
  const LP = labourParams(AUR), ledger = createLedger();
  runWeek(sim, { ledger }); runWeek(sim, { ledger });
  const lines = linesOf(AUR, LP, b), n = w.states.nation[STATE];
  const mean = nationMean(w, AUR, LP)[n * LP.nP + (lines[0].p === LP.co ? LP.fa : lines[0].p)];
  assert.ok(mean > 0 && Math.abs(b.wage * lines[0].lad / mean - 1) < 0.06, `wage ${b.wage * lines[0].lad} ~ the nation mean ${mean}`);
  const before = b.wage;
  b.revE = 0; b.costE = 1000; b.lossWeeks = 40;      // a deep loss: a private building would cut or lay off
  runWeek(sim, { ledger }); runWeek(sim, { ledger });
  const mean2 = nationMean(w, AUR, LP)[n * LP.nP + (lines[0].p === LP.co ? LP.fa : lines[0].p)];
  assert.ok(Math.abs(b.wage * lines[0].lad / mean2 - 1) < 0.06, 'still the nation mean');
  assert.ok(b.wage > 0.9 * before, 'no cut for a loss');
});
