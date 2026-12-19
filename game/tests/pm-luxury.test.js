// Luxury furniture as Victoria 3 makes it (design/production-methods-tech.md): a secondary group on the furniture works,
// pmg_luxury_building_furniture_manufactory (01_industry.txt:75), whose pm_luxury_furniture turns 25 of the base PM's furniture into
// luxury furniture on any technique. On at the start (Raymond, 18 Dec 2026); old saves' Cabinet makers become it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import { partsOf, composeRow, defaultsOn, legalMixes } from '../core/pm.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const { tables } = await loadTables(SRC);
const LUX = 'furniture.secondary.luxury_furniture';
const qty = (list, g) => list.find((x) => x.good === g)?.qty ?? 0;

test('the luxury step stacks on every technique: furniture into luxury furniture, the rest of the recipe kept', () => {
  for (const t of ['furniture.joiners_benches', 'furniture.lathe', 'furniture.mechanized_workshops']) {
    const plain = composeRow(tables, t), lux = composeRow(tables, `${t}+${LUX}`);
    assert.ok(qty(lux.outputs, 'luxury_furniture') > 0, `${t}: makes luxury furniture`);
    assert.ok(Math.abs(qty(plain.outputs, 'furniture') - qty(lux.outputs, 'furniture') - qty(lux.outputs, 'luxury_furniture')) < 1e-6, `${t}: one for one, as V3's 25 for 25`);
    assert.ok(qty(lux.inputs, 'fabric') === qty(plain.inputs, 'fabric') && qty(lux.inputs, 'timber') > qty(plain.inputs, 'timber'), `${t}: dearer wood (V3 hardwood), same fabric`);
  }
  assert.ok(legalMixes(tables, 'furniture').some((p) => p.secondary === LUX && p.technique === 'furniture.joiners_benches'), 'open from the start');
});

test('start furniture works run luxury furniture; an old Cabinet makers id is the luxury mix', () => {
  assert.equal(partsOf(tables, 'furniture.cabinet_makers_fine').secondary, LUX);
  assert.equal(defaultsOn(tables, 'furniture.lathe'), `furniture.lathe+${LUX}`);
  assert.equal(defaultsOn(tables, 'farm.open_fields'), 'farm.open_fields', 'types without an on step keep their method');
  const w = createSim({ tables, seed: 'lux', startYear: 1836 }).world;
  const fw = w.buildings.filter((b) => b.type === 'furniture' && !b.closed);
  assert.ok(fw.length > 0 && fw.every((b) => partsOf(tables, b.method).secondary === LUX), fw.map((b) => b.method).join(', '));
});
