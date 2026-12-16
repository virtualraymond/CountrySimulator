// Table schemas, the checker (tables/check.js) and the Markdown converter (tools/md2json.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { checkTables, check, checkPartial } from '../tables/check.js';
import { SCHEMAS, CONTENT_TABLES, MAP_TABLES, START_TABLES } from '../tables/schemas/index.js';
import { parseMarkdown, qtyList, staffList, num, techIds, slug, convertAll, tableJson, DEFAULTS } from '../tools/md2json.js';
import { loadTables } from '../data/load.js';

// A tiny but complete set of tables that passes every check.
function goodTables() {
  return {
    goods: [
      { id: 'grain', name: 'Grain', category: 'staple', basePrice: 2, bulk: 1, icon: 'wheat ear' },
      { id: 'tools', name: 'Tools', category: 'industrial', basePrice: 8, bulk: 0.3, icon: 'hammer' },
    ],
    services: [{ id: 'haulage', name: 'Haulage', basePrice: 0.6, icon: 'wagon wheel' }],
    professions: [
      { id: 'farmhands', name: 'Farmhands', code: 'Fa', order: 1, wageMultiplier: 1 },
      { id: 'hands', name: 'Hands', code: 'Ha', order: 2, wageMultiplier: 1.15 },
    ],
    buildings: [{ id: 'farm', name: 'Grain farm', group: 'Land', public: false, start: true, unlockTechs: [],
      build: { crewWeeks: 25, materials: [{ good: 'tools', qty: 12 }], cost: 661, months: 14 },
      upkeep: { staff: [{ profession: 'farmhands', qty: 0.5 }], materials: [], cost: 3.7 } }],
    methods: [
      { id: 'farm.open', name: 'Open fields', building: 'farm', order: 1, needs: [], start: true, inputs: [], outputs: [{ good: 'grain', qty: 17 }], staff: [{ profession: 'farmhands', qty: 9 }] },
      { id: 'farm.rotation', name: 'Crop rotation', building: 'farm', order: 2, needs: ['P-01'], start: false, inputs: [{ good: 'tools', qty: 0.4 }], outputs: [{ good: 'grain', qty: 21 }], staff: [{ profession: 'farmhands', qty: 8.5 }] },
    ],
    needs: [{ id: 'staple_food', name: 'Staple food', level: 1, goods: [{ good: 'grain', weight: 1 }], basket: { subsistence: 1, basic: 1.1 } }],
    techs: [
      { id: 'P-01', name: 'Rotation', branch: 'P', decade: 1836, tier: 'I', modifiers: [], startPool: true, needs: [], unlocks: 'Crop rotation (`farm`)', unlockIds: ['farm'] },
      { id: 'P-02', name: 'Better rotation', branch: 'P', decade: 1846, tier: 'II', modifiers: ['K'], startPool: false, needs: ['P-01'], unlocks: 'Farm output shown in text only.' },
    ],
    interest_groups: [{ id: 'grange', name: 'The Grange', short: 'Gr', icon: 'wheat sheaf', colourToken: '--ig-grange', leanings: { farmhands: 100, hands: 100 } }],
    laws: [
      { id: 'tariff.free', name: 'Free trade', group: 'tariff', groupName: 'Tariff', groupOrder: 1, order: 1, effects: 'No duty.', stances: { grange: -1 }, needs: [] },
      { id: 'tariff.protect', name: 'Protectionist', group: 'tariff', groupName: 'Tariff', groupOrder: 1, order: 2, effects: '25% duty.', stances: { grange: 2 }, calculated: ['grange'], needs: [] },
    ],
    archetypes: [{ id: 'granary_crown', name: 'Granary Crown', horizonYears: 10, cashBand: 1, debtCeiling: 0.12, rateStance: 'neutral', slumpResponse: 'weak', centralBankStance: 'guardian' }],
    nations: [{ id: 'ulith', num: 2, name: 'Grand Duchy of Ulith', archetype: 'granary_crown', capital: 'north', stateCount: 2 }],
    states: [
      { id: 'north', num: 1, name: 'North', nation: 'ulith', capital: true, kind: 'capital', pop: 500, terrain: 'Plains', roadFactor: 1, railFactor: 1, climate: 'Cold north', fertility: 1, harbour: 0, deposits: [{ good: 'grain', known: 3, total: 4 }] },
      { id: 'south', num: 2, name: 'South', nation: 'ulith', capital: false, kind: 'rural', pop: 300, terrain: 'Hills', roadFactor: 1.6, railFactor: 1.3, climate: 'Temperate', fertility: 0.9, harbour: 1 },
    ],
    legs: [{ id: 'north-south', from: 'north', to: 'south', terrain: 'Hills', roadFactor: 1.6, railFactor: 1.3, pass: false }],
    overseas_regions: [{ id: 'old_realms', name: 'The Old Realms', icon: 'crown', sailWeeks: { western_sea: 4 }, trade: [{ good: 'grain', side: 'buys', refPrice: 1.2 }] }],
    events: [{ id: 'H01', name: 'Poor outlook', kind: 'event', category: 'Harvest', trigger: 'poor outlook', choices: 'A) Wait.', targets: ['POP'] }],
    difficulty: [{ id: 'standard', name: 'Standard', order: 1, dials: { noise: '±10%' } }],
  };
}

/** Run the checker on goodTables() after `mutate`, return the error list. */
function errorsAfter(mutate) {
  const t = goodTables();
  mutate(t);
  return checkTables(t).errors;
}
const hasError = (errors, re) => assert.ok(errors.some((e) => re.test(e)), `expected an error matching ${re}, got:\n  ${errors.join('\n  ')}`);

test('schemas: one per table named in the build plan, plus nations', () => {
  for (const n of ['goods', 'services', 'buildings', 'methods', 'professions', 'needs', 'techs', 'laws', 'interest_groups',
    'states', 'legs', 'overseas_regions', 'events', 'archetypes', 'difficulty', 'nations']) {
    assert.ok(SCHEMAS[n], `schema for ${n}`);
    assert.equal(SCHEMAS[n].table, n);
  }
  assert.deepEqual([...CONTENT_TABLES, ...MAP_TABLES, ...START_TABLES].sort(), Object.keys(SCHEMAS).sort()); // P8-start: START_TABLES
});

test('checker: a clean set passes with no errors', () => {
  const { errors } = checkTables(goodTables());
  assert.deepEqual(errors, []);
});

test('checker: refuses missing and duplicate ids', () => {
  hasError(errorsAfter((t) => { delete t.goods[0].id; }), /goods\[#0\].*has no id/);
  hasError(errorsAfter((t) => { t.goods.push({ ...t.goods[0] }); }), /goods\[grain\].*duplicate id "grain"/);
  hasError(errorsAfter((t) => { t.goods[1].id = 'Bad Id!'; }), /not a valid id/);
});

test('checker: refuses dangling references', () => {
  hasError(errorsAfter((t) => { t.methods[0].outputs[0].good = 'freight'; }), /methods\[farm\.open\]\.outputs\[0\]\.good: "freight" is not a goods or services id \(dangling reference\)/);
  hasError(errorsAfter((t) => { t.methods[1].needs = ['P-99']; }), /methods\[farm\.rotation\]\.needs\[0\]: "P-99" is not a techs id/);
  hasError(errorsAfter((t) => { t.methods[0].staff[0].profession = 'Zz'; }), /"Zz" is not a professions id/);
  hasError(errorsAfter((t) => { t.states[0].nation = 'atlantis'; }), /states\[north\]\.nation: "atlantis" is not a nations id/);
  hasError(errorsAfter((t) => { t.laws[0].stances.squires = 1; }), /laws\[tariff\.free\]\.stances key: "squires" is not a interest_groups id/);
  hasError(errorsAfter((t) => { t.nations[0].archetype = 'pirate_kingdom'; }), /"pirate_kingdom" is not a archetypes id/);
});

test('checker: refuses a method with no building, and a building with no method', () => {
  hasError(errorsAfter((t) => { t.methods[0].building = 'mill'; }), /methods\[farm\.open\]: method has no building \("mill" does not exist\)/);
  hasError(errorsAfter((t) => { delete t.methods[0].building; }), /methods\[farm\.open\]: method has no building/);
  hasError(errorsAfter((t) => { t.methods = []; }), /buildings\[farm\]: building has no production methods/);
});

test('checker: refuses a tech that unlocks nothing, and prerequisite cycles', () => {
  hasError(errorsAfter((t) => { t.techs[1].unlocks = '—'; }), /techs\[P-02\]: tech unlocks nothing/);
  // P-01 has empty text but a method needs it: that is an unlock, so no error.
  assert.deepEqual(errorsAfter((t) => { t.techs[0].unlocks = ''; }), []);
  hasError(errorsAfter((t) => { t.techs[0].needs = ['P-02']; }), /prerequisite cycle P-0\d -> P-0\d -> P-0\d/);
  hasError(errorsAfter((t) => { t.techs[0].tier = 'VII'; }), /tier: "VII" is not one of/);
});

test('checker: refuses a leg with no terrain and other bad map rows', () => {
  hasError(errorsAfter((t) => { t.legs[0].terrain = ''; }), /legs\[north-south\]: leg has no terrain/);
  hasError(errorsAfter((t) => { delete t.legs[0].terrain; }), /legs\[north-south\]\.terrain: is missing/);
  hasError(errorsAfter((t) => { t.legs.push({ ...t.legs[0], id: 'south-north', from: 'south', to: 'north' }); }), /same two states as leg north-south/);
  hasError(errorsAfter((t) => { t.states[0].deposits[0].known = 9; }), /grain known 9 is more than total 4/);
  hasError(errorsAfter((t) => { t.nations[0].capital = 'nowhere'; }), /nations\[ulith\]\.capital: "nowhere" is not a states id/);
});

test('checker: refuses bad numbers, enums and missing tables; messages carry the source line', () => {
  hasError(errorsAfter((t) => { t.goods[0].basePrice = '2'; }), /goods\[grain\]\.basePrice: should be a number, got "2"/);
  hasError(errorsAfter((t) => { t.goods[0].basePrice = null; }), /only military hooks may leave it empty/);
  hasError(errorsAfter((t) => { t.laws[0].stances.grange = 3; }), /stances\.grange: 3 is above the maximum 2/);
  hasError(errorsAfter((t) => { t.events[0].targets = ['WAR']; }), /"WAR" is not a history target code/);
  hasError(errorsAfter((t) => { delete t.difficulty; }), /^difficulty: table is missing$/);
  hasError(errorsAfter((t) => { t.goods[0].source = 'goods.md:88'; t.goods[0].icon = ''; }), /goods\[grain\] \(goods\.md:88\)\.icon: is empty/);
});

test('checker: partial mode and the loader hook', async () => {
  // The architect's fixtures hold only goods (and a map). Partial check: no "missing table" errors, only real ones.
  const fix = new URL('./fixtures/tables/', import.meta.url);
  const rows = { goods: [{ id: 'grain', name: 'Grain', category: 'staple', basePrice: 2, icon: 'x' }] };
  assert.deepEqual(checkPartial(rows), []);
  assert.ok(check(rows).some((e) => /techs: table is missing/.test(e)));
  // Loader hook: errors throw with the message inside.
  await assert.rejects(loadTables([fix], { check }), /table check failed:[\s\S]*goods\[grain\]\.name: is missing/);
});

test('md2json: Markdown grid and cell parsers', () => {
  const md = '# T\n\n## 2. Goods\n\n| id | Name |\n|---|---|\n| grain | Grain |\n| a \\| b | Pipe |\n\ntext line\n';
  const blocks = parseMarkdown(md, 'x.md');
  const t = blocks.find((b) => b.type === 'table');
  assert.deepEqual(t.header, ['id', 'Name']);
  assert.deepEqual(t.headings, ['T', '2. Goods']);
  assert.deepEqual(t.rows.map((r) => [r.cells, r.line]), [[['grain', 'Grain'], 7], [['a | b', 'Pipe'], 8]]);
  const bad = [];
  assert.deepEqual(qtyList('fertilizer 2, machinery 0.6, coal 0.5 (pumps)', bad), [{ good: 'fertilizer', qty: 2 }, { good: 'machinery', qty: 0.6 }, { good: 'coal', qty: 0.5 }]);
  assert.deepEqual(qtyList('60 timber, 12 tools', bad), [{ good: 'timber', qty: 60 }, { good: 'tools', qty: 12 }]);
  assert.deepEqual(qtyList('—', bad), []);
  assert.deepEqual(bad, []);
  qtyList('lots of grain', bad);
  assert.equal(bad.length, 1);
  assert.deepEqual(staffList('9 Fa, 0.5 Bk', []), [{ profession: 'farmhands', qty: 9 }, { profession: 'bookkeepers', qty: 0.5 }]);
  assert.equal(num('£1,477.5 (12%)'), 1477.5);
  assert.equal(num('−2'), -2);
  assert.deepEqual(techIds('P-38 + P-02 (1846); S-ED5 and T-11'), ['P-38', 'P-02', 'S-ED5', 'T-11']);
  assert.equal(slug("Mechanics' institutes & more"), 'mechanics_institutes_and_more');
});

test('md2json: converts the design tables, same output twice, output loads', { skip: !existsSync(DEFAULTS.design) && 'design tables not found' }, async () => {
  const a = await convertAll();
  const b = await convertAll();
  for (const n of [...CONTENT_TABLES, ...MAP_TABLES]) {
    assert.ok(a.tables[n].length > 0, `${n} has rows`);
    assert.equal(tableJson(n, a.tables[n], 'x'), tableJson(n, b.tables[n], 'x'), `${n} converts the same way twice`);
    for (const r of a.tables[n]) assert.equal(typeof r.source, 'string', `${n} ${r.id} has a source line`);
  }
  assert.equal(a.tables.professions.length, 11);
  assert.equal(a.tables.techs.length, 124);
  assert.equal(a.tables.interest_groups.length, 6);
  assert.equal(new Set(a.tables.laws.map((l) => l.group)).size, 17);
  // The checker runs over the real data and returns plain messages (the findings themselves go to CHECK-REPORT.md).
  const { errors, warnings } = checkTables(a.tables);
  for (const m of [...errors, ...warnings]) assert.equal(typeof m, 'string');
});

test('generated data folders load through data/load.js', { skip: !existsSync(fileURLToPath(new URL('../data/tables/manifest.json', import.meta.url))) && 'run tools/md2json.js first' }, async () => {
  const { tables, hash } = await loadTables([new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)]);
  assert.match(hash, /^[0-9a-f]{16}$/);
  assert.equal(tables.techs.index.get('P-01') !== undefined, true);
  assert.equal(tables.states.rows.length, 60);
});
