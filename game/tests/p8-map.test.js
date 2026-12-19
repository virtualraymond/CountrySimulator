// P8-map (specs/P8-map-start.md s.3-5, s.8.1-8.3, s.10 check 1): converted map tables, map checks C1-C12, legs
// (passes, sea legs, rivers), reserves. Light checks: the formulas match the spec's worked numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables, DEFAULT_TABLES_URL } from '../data/load.js';
import { checkTables } from '../tables/check.js';
import { createWorld } from '../core/state.js';
import * as legs from '../core/trade/legs.js';
import { dig, RESERVE } from '../core/map/reserves.js';
import { ringWeeks, SEA_ZONES, RESERVE_YEARS } from '../tools/map-convert.js';
import { exportChecks, readMapMd, EXPORT_DEFAULTS, unrle } from '../tools/map-export.js';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';

const AURELITH = new URL('../data/aurelith/', import.meta.url);
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const full = () => loadTables([DEFAULT_TABLES_URL, AURELITH]);
const row = (t, id) => t.rows[t.index.get(id)];
const legRow = (tables, a, b) => row(tables.legs, tables.legs.index.has(`${a}-${b}`) ? `${a}-${b}` : `${b}-${a}`);

test('geometry export: E1-E3 hold on data/aurelith/geometry.json; raster decodes (s.3)', { skip: !existsSync(EXPORT_DEFAULTS.design) && 'design tables not found' }, async () => {
  const geo = JSON.parse(await readFile(new URL('../data/aurelith/geometry.json', import.meta.url), 'utf8'));
  assert.deepEqual(exportChecks(geo, await readMapMd(EXPORT_DEFAULTS.design)), []);
  const r = unrle(geo.raster.data, geo.width * geo.height);
  assert.equal(new Set(r).size, 61);                                   // 60 states + sea
});

test('map tables: C1-C12 pass with no map warnings; counts as the spec (s.4, s.10 check 1)', async () => {
  const { tables } = await full();
  const { errors, warnings } = checkTables(tables);
  // known exceptions (18 Dec 2026, rebalance on Victoria 3): these techs gate nothing we model, so the tech check finds no unlock; no fake unlocks (same list as pm-groups.test.js)
  const NOTHING_YET = new Set(['P-10', 'P-17', 'P-22', 'P-25', 'P-26', 'P-28', 'P-36', 'P-38', 'T-04', 'T-11', 'T-18']);
  assert.deepEqual(errors.filter((e) => !(/^techs\[([A-Z]-\d+)\].*tech unlocks nothing/.exec(e) && NOTHING_YET.has(/^techs\[([A-Z]-\d+)\]/.exec(e)[1]))), []);
  assert.deepEqual(warnings.filter((w) => w.startsWith('map ')), []);
  assert.equal(tables.states.rows.length, 60);
  assert.equal(tables.nations.rows.length, 10);
  assert.equal(tables.legs.rows.length, 145);
  assert.equal(tables.sea_zones.rows.length, 6);
  assert.equal(tables.sea_legs.rows.length, 15);
  // seed buildings: totals of s.4.5; one sail port level in each of 25 states
  const tot = {};
  for (const b of tables.seedBuildings.rows) tot[b.type] = (tot[b.type] ?? 0) + b.levels;
  assert.deepEqual([tot.farm, tot.wagonyard, tot.fishery, tot.timbercamp, tot.port, tot.railway], [134, 69, 62, 39, 25, 2]);
  const ports = tables.seedBuildings.rows.filter((b) => b.type === 'port');
  assert.equal(new Set(ports.map((b) => b.state)).size, 25);
  assert.ok(ports.every((b) => b.levels === 1 && b.method === 'port.sailing_quays'));
});

test('nations: laws, own-currency treasury, pars, the unclaimed pseudo-nation (s.4.1, D2, Q10)', async () => {
  const { tables } = await full();
  const ros = row(tables.nations, 'rosrosmark');
  assert.equal(ros.treasury, 800);                                     // 400 £k / 0.5
  assert.equal(ros.par0, 0.5);
  assert.equal(ros.silverPar, 0.5 * 15.5);
  assert.equal(ros.goldPar, undefined);                                // silver standard
  assert.equal(ros.laws.land_reform, 'land_reform.serfdom'); // DEPEASANTING s.5 start holders
  assert.equal(ros.economicSystem, ros.laws.economic_system);
  assert.equal(Object.keys(ros.laws).length, 16);
  const yor = row(tables.nations, 'yorsevholm');
  assert.equal(yor.tariff, 'tariff.free_trade_0');
  assert.equal(yor.monetaryStandard, 'monetary_standard.gold_standard');
  assert.equal(yor.goldPar, 1.2);
  assert.equal(row(tables.nations, 'cascoren').compactRealm, true);
  const u = row(tables.nations, 'unclaimed');
  assert.equal(u.playable, false);
  assert.equal(u.capital, null);
  assert.equal(u.banking, 'banking.no_banking');
  assert.equal(u.laws.tariff, null);
  assert.equal(tables.states.rows.filter((s) => s.nation === 'unclaimed').length, 3);
  const rosen = row(tables.states, 'rosen');                            // Q10: Cottagers and Hands, pop kept; W1 (c): a few owners
  assert.deepEqual(Object.entries(rosen.people).filter(([, k]) => k > 0).map(([p]) => p).sort(), ['cottagers', 'gentry', 'hands', 'proprietors']);
  assert.deepEqual([rosen.people.proprietors, rosen.people.gentry], [Math.round(808 * 0.0127), Math.round(808 * 0.0133)]);
  assert.equal(rosen.people.cottagers + rosen.people.hands + rosen.people.proprietors + rosen.people.gentry, 808);
  assert.ok(createWorld(tables).dims.nNations === 10);                // every state's nation resolves
});

test('states: zones, slots, minerals and reserves (s.4.2, s.8.3 worked example)', async () => {
  const { tables } = await full();
  const h = row(tables.states, 'halsund');
  assert.equal(h.seaZone, 'lantern_straits');
  assert.deepEqual(Object.keys(h.slots), ['arable', 'forest', 'fish']);   // one arable pool (tools/slot-rules.js), timber and fish caps
  assert.deepEqual(h.crops, ['cotton', 'tobacco', 'vine', 'silk', 'pasture']);   // Warm dry
  const coal = h.deposits.find((d) => d.good === 'coal');
  assert.equal(coal.reserve, 97714286);                               // 1000 levels x (19 x 12/52) x 52 x 150
  assert.equal(h.irrigationMax, 2);                                    // min(2, drought 2)
  assert.equal(h.drainageMax, 1);                                      // flood 2, not Wetlands
  assert.equal(row(tables.states, 'arlunova').isthmus, true);
  // gold placer when the mapped total was <= 3 (8 years), else lode (40 years); goldmine start output 4.3 a month; 1000 levels
  const dorvale = row(tables.states, 'dorvale').deposits.find((d) => d.good === 'gold');
  assert.equal(dorvale.kind, 'placer');
  close(dorvale.reserve, 1000 * 4.3 * 12 * RESERVE_YEARS.gold_placer / 0.35, 1e-6);
  assert.equal(row(tables.states, 'roslunum').deposits.find((d) => d.good === 'gold').kind, 'lode');
});

test('legs: passes, lengths, rivers, canal sites, rail (s.4.3) and the static graph', async () => {
  const { tables } = await full();
  const G = legs.legGraph(tables);
  assert.equal(G.n, 145);
  const passLegs = [...Array(G.n).keys()].filter((l) => G.needsPass[l]);
  assert.equal(passLegs.length, 19);
  assert.ok(passLegs.every((l) => Number.isNaN(G.rail[l]) && G.road[l] === 4.0));
  assert.equal([...G.river].filter((x) => x !== 0).length, 12);
  const R = tables.legs.rows;
  assert.equal(R.filter((l) => l.canalSite !== null).length, 68);
  assert.ok(R.every((l) => l.length >= 0.6 && l.length <= 1.6 && Math.abs(l.length * 10 - Math.round(l.length * 10)) < 1e-9));
  close(R.reduce((a, l) => a + l.length, 0) / R.length, 1, 0.05);    // lengths are seat distance / the mean (rounded)
  assert.deepEqual(R.filter((l) => l.railLevels > 0).map((l) => [l.from, l.to].sort().join('-')).sort(), ['elelard-halsund', 'ethay-wentaveck']);
  assert.ok(R.every((l) => !('maxRail' in l)));                      // rail levels have no cap (16 Dec 2026)
  // riverDir: water flows toward the mouth (Tirlunith on the Yorval; Garbrisund on the southern river)
  assert.equal(G.river[tables.legs.index.get('tirlunith-yorvalia')], -1);
  const mg = legRow(tables, 'marane', 'garbrisund');
  assert.equal(mg.riverDir === 1 ? mg.to : mg.from, 'garbrisund');
  // rivers table: mouth zone, navigable legs
  const south = row(tables.rivers, 'southern');
  assert.equal(south.seaZone, 'lantern_straits');
  assert.equal(south.navigableLegs.length, 3);
});

test('sea legs: ring of 6, sail weeks min(|a-b|, 6-|a-b|) (D5); hop weeks by zone, 0 in one zone', async () => {
  assert.deepEqual(SEA_ZONES.map((z) => z[0]), ['sunset_sea', 'hoarfrost_sound', 'northern_reach', 'amber_sea', 'warm_gulf', 'lantern_straits']);
  assert.deepEqual([ringWeeks(0, 1), ringWeeks(0, 3), ringWeeks(0, 5), ringWeeks(2, 5), ringWeeks(4, 4)], [1, 3, 1, 3, 0]);
  const { tables } = await full();
  const G = legs.legGraph(tables), s = (id) => tables.states.index.get(id);
  assert.equal(legs.seaHopWeeks(G, s('briay'), s('fenholm')), 1);    // Amber Sea -> Northern Reach
  assert.equal(legs.seaHopWeeks(G, s('elelard'), s('halsund')), 0);  // both Lantern Straits
  assert.equal(legs.seaHopWeeks(G, s('valquinvale'), s('jorholm')), 3); // Sunset Sea -> Amber Sea
  // overseas sail weeks are keyed by the same zone ids (s.8.2)
  assert.equal(row(tables.overseas_regions, 'old_realms').sailWeeks.sunset_sea, 4);
});

test('freight units on the full map: worked route 2.5 L1 + 1.5 L2 + 1.0 L3; rail; pass built 2.5 / 3.5 (s.8.1)', async () => {
  const { tables } = await full();
  const world = createWorld(tables);
  const L = (a, b) => legRow(tables, a, b), li = (a, b) => tables.legs.index.get(L(a, b).id), s = (id) => tables.states.index.get(id);
  const units = (a, b, m) => legs.legUnitsAt(world, tables, li(a, b), m, s(a), 1, legs.CLS.BULK);
  const { ROAD, RAIL, COAST, SEA, RIVER } = legs.MODE;
  const road = units('dorlunholm', 'wenverith', ROAD) + units('wenverith', 'osdunith', ROAD) + units('osdunith', 'jorholm', ROAD);
  close(road, 0.1 * (2.5 * L('dorlunholm', 'wenverith').length + 1.5 * L('wenverith', 'osdunith').length + 1.0 * L('osdunith', 'jorholm').length));
  assert.equal(units('dorlunholm', 'wenverith', RAIL), Infinity);    // no rail level yet
  for (const [a, b] of [['dorlunholm', 'wenverith'], ['wenverith', 'osdunith'], ['osdunith', 'jorholm']]) world.legs.railLevels[li(a, b)] = 1;
  const rail = units('dorlunholm', 'wenverith', RAIL) + units('wenverith', 'osdunith', RAIL) + units('osdunith', 'jorholm', RAIL);
  close(rail, 0.1 * (0.375 * L('dorlunholm', 'wenverith').length + 0.2125 * L('wenverith', 'osdunith').length + 0.125 * L('osdunith', 'jorholm').length));
  const sea = (a, b) => legs.legUnitsAt(world, tables, s(a), COAST, s(a), 1, legs.CLS.BULK)
    + legs.legUnitsAt(world, tables, -1, SEA, s(a), 1, legs.CLS.BULK, s(b)) + legs.legUnitsAt(world, tables, s(b), COAST, s(b), 1, legs.CLS.BULK);
  close(sea('briay', 'fenholm'), 0.036);
  close(sea('elelard', 'halsund'), 0.020);   // tier-1 start ports run steam berths (T-07 screw_frigate, 18 Dec 2026)
  // the pass leg: road 0.40 x L, no rail; once built road 0.25, rail 3.5 x 0.0125 (with a level)
  const p = li('jorard', 'ulsund'), len = L('jorard', 'ulsund').length;
  world.legs.railLevels[p] = 1;
  close(units('jorard', 'ulsund', ROAD), 0.40 * len);
  assert.equal(units('jorard', 'ulsund', RAIL), Infinity);
  assert.equal(legs.legCapacity(world, tables, p, RAIL), 0);
  const reasons = [];
  legs.buildPass({ world, tables, reason: (r) => reasons.push(r) }, p);
  close(units('jorard', 'ulsund', ROAD), 0.25 * len);
  close(units('jorard', 'ulsund', RAIL), 3.5 * 0.0125 * len);
  assert.equal(legs.legCapacity(world, tables, p, RAIL), 1000);
  assert.deepEqual(reasons.map((r) => [r.kind, r.act, r.actor.id]), [['freight', 'pass', 'jorard-ulsund']]);
  // a navigable river leg: downstream 0.025, upstream 0.040 (casarum -> pelay, Hills)
  close(units('casarum', 'pelay', RIVER), 0.025 * 1.5 * L('casarum', 'pelay').length);
  close(units('pelay', 'casarum', RIVER), 0.040 * 1.5 * L('casarum', 'pelay').length);
});

test('test maps keep their shape: no sea_legs (1 sail week a hop), no passBuilt, no reserves', async () => {
  const { tables } = await loadTables([new URL('../maps/testmodel/', import.meta.url), new URL('../maps/test5/', import.meta.url)]);
  const G = legs.legGraph(tables);
  assert.equal(G.sailWeeks, null);
  assert.equal(legs.seaHopWeeks(G, 0, 1), legs.SEA_WEEKS_PER_HOP);
  const world = createWorld(tables);
  assert.equal(world.legs.passBuilt, undefined);
  assert.equal(world.states.reserve, undefined);
});

test('reserves: the spec sequence (s.10 check 5): output 1 a week, R0 10', () => {
  const tables = {
    buildings: { rows: [{ id: 'coalmine', limit: 'deposit levels; reserve' }, { id: 'farm', limit: 'arable land slots' }], index: new Map([['coalmine', 0], ['farm', 1]]) },
    methods: { rows: [] },
    goods: { rows: [{ id: 'coal' }], index: new Map([['coal', 0]]) },
    states: { rows: [{ id: 's0', deposits: [{ good: 'coal', reserve: 10 }] }], index: new Map([['s0', 0]]) },
  };
  const world = { dims: { nStates: 1, nGoods: 1 }, states: {}, buildings: [{ id: 's0:coalmine', type: 'coalmine' }, { id: 's0:farm', type: 'farm' }] };
  const reasons = [], alerts = [];
  const ctx = { world, tables, reason: (r) => reasons.push(r), alert: (a) => alerts.push(a) };
  assert.equal(dig(ctx, 1, 0, 0, 1), 1);                               // a farm does not dig a reserve
  const made = [], left = [];
  for (let w = 1; w <= 30; w++) { made.push(dig(ctx, 0, 0, 0, 1)); left.push(world.states.reserve[0]); }
  for (let w = 1; w <= 6; w++) assert.equal(made[w - 1], 1, `week ${w}`);
  close(made[6], 0.8);                                                 // week 7: f = 2 x 4 / 10
  for (let w = 8; w <= 22; w++) close(made[w - 1], 0.8 * made[w - 2]);
  for (let w = 6; w <= 22; w++) close(left[w - 1], 4 * 0.8 ** (w - 6));   // R = 4 x 0.8^(w-6)
  close(made[22], 4 * 0.8 ** 16);                                      // week 23 digs the last 0.1126
  assert.ok(4 * 0.8 ** 16 * (1 - 0.2) < RESERVE.TAIL * 10);            // 0.1126 - 0.0225 < 0.1
  for (let w = 24; w <= 30; w++) assert.equal(made[w - 1], 0);
  close(made.reduce((a, b) => a + b, 0), 10, 1e-12);
  assert.equal(world.states.reserve[0], 0);
  assert.deepEqual(reasons.map((r) => [r.act, r.actor.id]), [['depleting', 's0:coalmine'], ['exhausted', 's0:coalmine']]);
  close(reasons[0].amount, 4);                                         // reserve when f first falls below 1
  assert.deepEqual(alerts, [{ kind: 'mine-exhausted', state: 's0', good: 'coal' }]);
});
