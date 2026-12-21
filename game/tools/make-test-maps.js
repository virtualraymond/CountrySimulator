// Regenerate the test model economy tables only.
// Units: the test model ticks monthly; the game ticks weekly. Every rate (output per job, wages, flows,
// wear, spoilage) is converted to per week here (x 12/52, or compounded for shares). Stocks of money and
// goods, prices, bulk and build bills are copied unchanged (model units: grain base price 10).
// Freight: the model's one `freight` good becomes the three approved services (goods.md C13): haulage
// (wagon yards), railfreight (railways), shipping (ports). Bulk, General and Fine are goods' freight classes (goods.md
// badge ranges), not services (markets.md s.3.1).
// Phase 2 (core/trade/CONTRACTS.md s.5): legs carry railLevels (0: rail runs once a scenario or a build adds levels),
// the chain fixture's end states have a sea zone and a harbour (no port is built at the start: a scenario adds one), the test model
// has a `port` building type (shipping; coast capacity 40 goods a week per job) and two small overseas regions
// (test-only names and numbers; volumes are shares of week-0 output x 52 as in overseas.md).
// Wave 0 (specs/INDEX.md s.3, R24): the test model also carries `professions`, `laws`, `interest_groups` (copied rows of
// data/tables, so the test maps have the same profession, law and group ids as the game), P4-labour's test `needs`
// (s.11: staple {grain}, clothing {cloth}, fine goods {cloth}), `staffProf` on the test building types, and the 7 public
// building rows of P6-paths s.4.1 (capacity in jobs, levels = capacity / jobsPerLevel, no output, wear as farm).
// The Phase 1-3 code keeps its test-model behaviour with these tables present (it tells the test model by the
// missing `methods` table): one worker per job at the state's wageWeek, the model3 basket, crews of one worker.
// Usage: node tools/make-test-maps.js

import { mkdir, writeFile, readFile } from 'node:fs/promises';

// Write only when the text changed, so tests reading the maps in parallel never see a half-written file.
async function writeIfChanged(url, text) {
  const old = await readFile(url, 'utf8').catch(() => null);
  if (old === text) return;
  if (process.argv.includes('--check')) throw new Error('Stale test map ' + url.pathname);
  await writeFile(url, text);
}

const W = 12 / 52;                                   // months per week
const perWeek = (x) => x * W;                        // a monthly rate -> weekly
const shareWeek = (m) => 1 - Math.pow(1 - m, W);     // a monthly share (spoilage) -> weekly
const SCHEMA = 1;

// ---- goods: clearing order (inputs before outputs), as the model's GOODS with freight split in three
const BASE = { freight: 2.0, cotton: 10.0, grain: 10.0, iron: 50.0, cloth: 40.0 };
const BULK = { cotton: 1.0, grain: 1.0, iron: 1.5, cloth: 0.5 };   // freight units per unit per leg
const SPOIL_MONTH = { grain: 0.08, cotton: 0.01, iron: 0.01, cloth: 0.01 };
const bulkClass = (b) => (b >= 0.8 ? 'bulk' : b > 0.1 ? 'general' : 'fine');   // goods.md badge ranges

const services = [
  { id: 'haulage', name: 'Haulage', carrier: 'wagons', legModes: ['road'] },
  { id: 'railfreight', name: 'Rail freight', carrier: 'railway', legModes: ['rail'] },
  { id: 'shipping', name: 'Shipping', carrier: 'port', legModes: ['coast', 'sea'] },
].map((s) => ({ id: s.id, name: s.name, kind: 'freight', basePrice: BASE.freight, bulk: null, bulkClass: 'local',
  spoilWeek: 1, carrier: s.carrier, legModes: s.legModes }));
const goods = ['cotton', 'grain', 'iron', 'cloth'].map((g) => ({
  id: g, name: g[0].toUpperCase() + g.slice(1), kind: 'good', basePrice: BASE[g], bulk: BULK[g],
  bulkClass: bulkClass(BULK[g]), spoilWeek: shareWeek(SPOIL_MONTH[g]),
}));

// ---- building types (model BT). q: output per job per month at productivity 1; iron, clab: build bill per job
const BT = {
  farm:       { out: 'grain', q: 4.0, inp: {}, iron: 8, clab: 12 },
  plantation: { out: 'cotton', q: 4.0, inp: {}, iron: 8, clab: 12 },
  mill:       { out: 'cloth', q: 2.0, inp: { cotton: 3.0 }, iron: 20, clab: 20 },
  ironworks:  { out: 'iron', q: 1.5, inp: {}, iron: 2, clab: 36 },
  wagons:     { out: 'haulage', q: 20.0, inp: {}, iron: 6, clab: 8 },
  railway:    { out: 'railfreight', q: 160.0, inp: {}, iron: 150, clab: 80, fromYear: 1840 },
  port:       { out: 'shipping', q: 20.0, inp: {}, iron: 10, clab: 10 },
};
// staffProf (P4-labour s.11): the profession that staffs each test building type
const STAFF_PROF = { farm: 'farmers', plantation: 'farmers', mill: 'operatives', ironworks: 'hands', wagons: 'hands',
  railway: 'hands', port: 'hands' };
const buildings = Object.entries(BT).map(([id, b]) => ({
  id, output: b.out, staffProf: STAFF_PROF[id],
  outPerJobWeek: perWeek(b.q),
  inputsPerUnit: b.inp,                              // units of input per unit of output (model: per unit)
  buildIron: b.iron,                                 // iron per job of new capacity (one-off)
  buildLabourWeeks: b.clab / W,                      // construction worker-weeks per job (model: worker-months)
  yieldApplies: id === 'farm',                       // state farmYield and the yearly harvest scale output
  fromYear: b.fromYear ?? null,
  restricted: id === 'plantation' || id === 'ironworks',   // only where the state's `allowed` lists it
}));
// Public buildings (P6-paths s.4.1): jobs per level = the buildings.md s.9 staff sums; TREASURY-owned (P5-budget R11).
const PUBLIC = [['school', 4, 'education'], ['trade_school', 4.5, 'education'], ['university', 10, 'education'],
  ['hospital', 8, 'health'], ['sanitation_works', 4.3, 'health'], ['tax_offices', 5.5, 'administration'],
  ['government_offices', 7, 'administration']];
for (const [id, jobsPerLevel, line] of PUBLIC) {
  buildings.push({ id, ...(line === 'health' ? { retired: true } : {}), public: true, line, jobsPerLevel, outPerJobWeek: 0, inputsPerUnit: {}, buildIron: 0, buildLabourWeeks: 0,
    yieldApplies: false, fromYear: null, restricted: false });
}

// Test needs (P4-labour s.11): per head per month, levels subsistence / basic / comfortable / prosperous.
const needs = [
  { id: 'staple_food', name: 'Staple food', level: 1, goods: [{ good: 'grain', weight: 1 }], who: 'everyone',
    basket: { subsistence: 1.0, basic: 1.05, comfortable: 1.1, prosperous: 1.15 } },
  { id: 'clothing', name: 'Clothing', level: 1, goods: [{ good: 'cloth', weight: 1 }], who: 'everyone',
    basket: { subsistence: 0.1, basic: 0.25, comfortable: 0.5, prosperous: 1.0 } },
  { id: 'fine_goods', name: 'Fine goods', level: 3, goods: [{ good: 'cloth', weight: 1 }], who: 'everyone',
    basket: { subsistence: null, basic: null, comfortable: 0.1, prosperous: 0.5 } },
];
// Copied tables (rows unchanged; the game's ids): professions, laws, interest groups.
const copyRows = async (name) => JSON.parse(await readFile(new URL(`../data/tables/${name}.json`, import.meta.url), 'utf8')).rows;
const professions = await copyRows('professions');
const laws = await copyRows('laws');
const interest_groups = await copyRows('interest_groups');

async function writeSource(dir, source, tables) {
  const url = new URL(`../maps/${dir}/`, import.meta.url);
  if (!process.argv.includes('--check')) await mkdir(url, { recursive: true });
  const names = Object.keys(tables);
  await writeIfChanged(new URL('manifest.json', url), JSON.stringify({ schemaVersion: SCHEMA, tables: names }, null, 1) + '\n');
  for (const name of names) {
    const rows = tables[name].map((r) => '  ' + JSON.stringify(r)).join(',\n');
    const text = `{ "table": ${JSON.stringify(name)}, "schemaVersion": ${SCHEMA},\n "source": ${JSON.stringify(source)},\n "rows": [\n${rows}\n] }\n`;
    await writeIfChanged(new URL(`${name}.json`, url), text);
  }
  console.log(`maps/${dir}: ${names.map((n) => `${n} ${tables[n].length}`).join(', ')}`);
}

const SRC = 'generated by tools/make-test-maps.js from lon/design/testmodel; rates per week; do not hand-edit';
// Two test overseas regions (sail weeks from each test sea zone; trade rows as overseas.md: side, refPrice x base, volume).
const overseas_regions = [
  { id: 'test_west', name: 'Western test region', sailWeeks: { west_sea: 3, east_sea: 6 }, trade: [
    { good: 'grain', side: 'buys', refPrice: 1.2, volume: '6%' }, { good: 'cotton', side: 'buys', refPrice: 1.25, volume: '15%' },
    { good: 'cloth', side: 'sells', refPrice: 0.9, volume: '10%' }, { good: 'iron', side: 'sells', refPrice: 1.0, volume: '5%' }] },
  { id: 'test_east', name: 'Eastern test region', sailWeeks: { west_sea: 6, east_sea: 3 }, trade: [
    { good: 'grain', side: 'sells', refPrice: 1.3, volume: '2%' }, { good: 'cloth', side: 'buys', refPrice: 1.2, volume: '5%' },
    { good: 'iron', side: 'buys', refPrice: 1.1, volume: '4%' }] },
];
await writeSource('testmodel', `${SRC} (model3.py GOODS, BASE, BULK, BT)`,
  { goods: [...services, ...goods], buildings, overseas_regions, professions, needs, laws, interest_groups });
