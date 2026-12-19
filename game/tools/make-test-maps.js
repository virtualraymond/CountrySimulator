// Writes the test-map tables (re-runnable; output is fully overwritten each run):
//   maps/testmodel/  goods + building types of the throwaway test model (replaces tables/ for test runs)
//   maps/test5/      5 states, 2 nations   (lon/design/testmodel/model3.py, = model4_scale.py world 'orig')
//   maps/mid12/      12 states, 3 nations  (lon/design/testmodel/model4_scale.py world 'scale')
// Load as loadTables([maps/testmodel/, maps/test5/]) or ([maps/testmodel/, maps/mid12/]).
//
// Units: the test model ticks monthly; the game ticks weekly. Every rate (output per job, wages, flows,
// wear, spoilage) is converted to per week here (x 12/52, or compounded for shares). Stocks of money and
// goods, prices, bulk and build bills are copied unchanged (model units: grain base price 10).
// Freight: the model's one `freight` good becomes the three approved services (goods.md C13): haulage
// (wagon yards), railfreight (railways), shipping (ports). Bulk, General and Fine are goods' freight classes (goods.md
// badge ranges), not services (markets.md s.3.1).
// Phase 2 (core/trade/CONTRACTS.md s.5): legs carry railLevels (0: rail runs once a scenario or a build adds levels),
// test5's end states have a sea zone and a harbour (no port is built at the start: a scenario adds one), the test model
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

// ---- the two maps (model4_scale.py WORLDS 'orig' and 'scale')
const ALL_GOODS = ['haulage', 'railfreight', 'shipping', 'cotton', 'grain', 'iron', 'cloth'];
const WORLDS = {
  test5: {
    prefix: 't5', note: "model3.py = model4_scale.py world 'orig'",
    NATION: [0, 0, 0, 1, 1], CAPITAL: [1, 4], MINER: 1,
    EDGES: [[0, 1], [1, 2], [2, 3], [3, 4]],
    POP: [1000, 1000, 700, 1000, 1000],
    YIELD: [1.4, 1.0, 1.0, 0.95, 0.75],
    SEA: { 0: 'west_sea', 4: 'east_sea' },   // coastal states (harbour 1); ports are added by scenarios
    HHW: [2.5, 2.5, 2.5, 2.5, 2.5], CAP0: [400000, 400000], W0: [30, 30, 30, 30, 30],
    WHERE: { plantation: [0, 3], ironworks: [1, 4] },
    INIT: {
      0: { farm: 300, plantation: 560, mill: 40, wagons: 140 },
      1: { farm: 200, mill: 620, ironworks: 90, wagons: 25 },
      2: { farm: 300, mill: 300, wagons: 30 },
      3: { farm: 300, plantation: 560, mill: 40, wagons: 140 },
      4: { farm: 200, mill: 620, ironworks: 90, wagons: 25 } },
    INIT_FLOW: [[0, 1, 'cotton', 1800], [1, 2, 'cotton', 500], [3, 4, 'cotton', 1900],
      [0, 1, 'grain', 600], [2, 1, 'grain', 150], [3, 4, 'grain', 500]],
  },
  mid12: {
    prefix: 'm12', note: "model4_scale.py world 'scale' (converged start)",
    NATION: [0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2], CAPITAL: [1, 6, 10], MINER: 1,
    EDGES: [[0, 1], [1, 2], [2, 3], [3, 4], [0, 2], [5, 6], [6, 7], [7, 8], [9, 10], [10, 11],
      [4, 5], [2, 9], [8, 11]],
    POP: [1000, 1200, 800, 700, 1000, 1000, 1000, 700, 800, 900, 900, 800],
    YIELD: [1.4, 1.0, 1.0, 0.9, 0.8, 1.3, 0.9, 1.0, 1.2, 1.2, 1.1, 0.9],
    HHW: [2.5, 2.5, 2.5, 2.5, 2.5, 2.5, 2.5, 2.5, 2.5, 1.2, 1.2, 1.2],
    CAP0: [500000, 350000, 80000],
    W0: [26.6, 21.8, 26.1, 14.7, 16.0, 23.8, 19.9, 18.4, 25.1, 20.0, 13.4, 12.5],
    WHERE: { plantation: [0, 5, 8, 9], ironworks: [1, 4, 6, 10] },
    INIT: {
      0: { farm: 244, plantation: 387, mill: 292, wagons: 53 },
      1: { farm: 866, mill: 259, ironworks: 50, wagons: 7 },
      2: { farm: 21, mill: 712, wagons: 58 },
      3: { farm: 565, mill: 43, wagons: 75 },
      4: { farm: 400, mill: 405, ironworks: 128, wagons: 47 },
      5: { farm: 275, plantation: 505, mill: 26, wagons: 162 },
      6: { farm: 602, mill: 310, ironworks: 44, wagons: 15 },
      7: { farm: 314, mill: 329, wagons: 44 },
      8: { farm: 8, plantation: 461, mill: 240, wagons: 69 },
      9: { farm: 117, plantation: 582, wagons: 181 },
      10: { farm: 807, wagons: 61 },
      11: { farm: 678, wagons: 92 } },
    INIT_FLOW: [[0, 1, 'cotton', 702], [5, 6, 'cotton', 1531], [8, 7, 'cotton', 1136], [9, 2, 'cotton', 2430],
      [2, 3, 'cotton', 80], [10, 9, 'grain', 785], [0, 1, 'cloth', 149], [2, 1, 'cotton', 66],
      [2, 1, 'cloth', 628], [2, 9, 'iron', 50], [2, 9, 'cloth', 441], [3, 2, 'grain', 456],
      [3, 2, 'iron', 71], [3, 2, 'cloth', 132], [4, 3, 'iron', 150], [4, 3, 'cloth', 149],
      [4, 5, 'cloth', 332], [5, 6, 'cloth', 83], [5, 4, 'cotton', 692], [5, 4, 'grain', 162],
      [7, 6, 'grain', 148], [7, 6, 'cloth', 359], [7, 8, 'cloth', 116], [8, 11, 'cloth', 324],
      [9, 10, 'cloth', 317], [9, 2, 'grain', 77], [11, 10, 'cloth', 122], [11, 8, 'grain', 1397]],
  },
};
const LETTERS = 'abc';

function mapTables(w) {
  const sid = (s) => `${w.prefix}_${LETTERS[w.NATION[s]]}${s}`;
  const nid = (n) => `${w.prefix}_${LETTERS[n]}`;
  const nations = w.CAPITAL.map((cap, n) => ({
    id: nid(n), name: `Test nation ${LETTERS[n].toUpperCase()}`,
    capital: sid(cap), ownersCash: w.CAP0[n], goldMiner: n === w.MINER,
  }));
  const states = w.NATION.map((n, s) => ({
    id: sid(s), name: `${LETTERS[n].toUpperCase()}-${s}`, nation: nid(n),
    pop: w.POP[s],
    farmYield: w.YIELD[s],
    wageWeek: perWeek(w.W0[s]),
    hhCash: w.HHW[s] * w.POP[s] * w.W0[s],            // household deposits: HHW months of income at W0
    allowed: Object.entries(w.WHERE).filter(([, ss]) => ss.includes(s)).map(([b]) => b),
    stocks: Object.fromEntries(ALL_GOODS.filter((g) => !services.some((x) => x.id === g)).map((g) => [g, 0])),
    ...(w.SEA?.[s] ? { seaZone: w.SEA[s], harbour: 1 } : {}),
  }));
  const legs = w.EDGES.map(([a, b]) => ({
    id: `${sid(a)}-${sid(b)}`, from: sid(a), to: sid(b), length: 1.0, terrain: 1.0,
    modes: ['road', 'rail'],                          // rail only once a railway is built (from 1840)
    railLevels: 0,                                    // rail capacity 100 goods a week per level (Phase 2)
    border: w.NATION[a] !== w.NATION[b],
  }));
  const startBuildings = [];
  for (let s = 0; s < w.NATION.length; s++) {
    for (const [type, jobs] of Object.entries(w.INIT[s])) startBuildings.push({ id: `${sid(s)}:${type}`, state: sid(s), type, jobs });
  }
  const startFlows = w.INIT_FLOW.map(([a, d, g, q]) => ({ id: `${sid(a)}>${sid(d)}:${g}`, from: sid(a), to: sid(d), good: g, qtyWeek: perWeek(q) }));
  return { nations, states, legs, startBuildings, startFlows };
}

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
for (const [dir, w] of Object.entries(WORLDS)) await writeSource(dir, `${SRC} (${w.note})`, mapTables(w));
