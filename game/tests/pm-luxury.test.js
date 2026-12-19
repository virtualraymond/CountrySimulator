// Luxury furniture as Victoria 3 makes it (design/production-methods-tech.md): a secondary group on the furniture works,
// pmg_luxury_building_furniture_manufactory (01_industry.txt:75), whose pm_luxury_furniture turns 25 of the base PM's furniture into
// luxury furniture on any technique. On at the start (Raymond, 18 Dec 2026); old saves' Cabinet makers become it.
import test from 'node:test';
import fs from 'node:fs';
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
  assert.ok(legalMixes(tables, 'furniture').some((p) => p.luxury === LUX && p.technique === 'furniture.joiners_benches'), 'open from the start');
});

test('start furniture works run luxury furniture; an old Cabinet makers id is the luxury mix', () => {
  assert.equal(partsOf(tables, 'furniture.cabinet_makers_fine').luxury, LUX);
  assert.equal(defaultsOn(tables, 'furniture.lathe'), `furniture.lathe+${LUX}`);
  assert.equal(defaultsOn(tables, 'farm.open_fields'), 'farm.open_fields', 'types without an on step keep their method');
  // the rule-set start (a settled start keeps it in rule-start/: its owners chose on price during the run)
  const dir = new URL(`../data/aurelith/${fs.existsSync(new URL('../data/aurelith/rule-start/', import.meta.url)) ? 'rule-start/' : ''}`, import.meta.url);
  const fw = JSON.parse(fs.readFileSync(new URL('startBuildings.json', dir), 'utf8')).rows.filter((r) => r.type === 'furniture' && r.levels > 0);
  assert.ok(fw.length > 0 && fw.every((r) => partsOf(tables, defaultsOn(tables, r.method)).luxury === LUX), fw.map((r) => r.method).join(', '));
});

test('owners switch luxury furniture on and off on price (as Victoria 3\'s AI), never a ladder step', async () => {
  const { switchCandidates } = await import('../core/finance/investment.js');
  const { ECON } = await import('../core/state.js');
  const { HOLDER } = await import('../core/money.js');
  const { priceSwitch } = await import('../core/pm.js');
  const sim = createSim({ tables, seed: 'lux-switch', startYear: 1836 }), w = sim.world, nG = w.dims.nGoods;
  const b = w.buildings.findIndex((x) => x.type === 'furniture' && !x.closed && x.capacity > 0);
  const bd = w.buildings[b], n = w.states.nation[bd.state];
  w.nations.econ[n] = ECON.MARKET; bd.ownerType = HOLDER.OWNERS; delete bd.playerMethod; w.week = 20;
  const ctx = { world: w, tables, rng: sim.rng, scratch: {}, reason() {}, alert() {}, issue() {} };
  const lux = tables.goods.index.get('luxury_furniture'), fur = tables.goods.index.get('furniture');
  const setP = (l, f) => { for (let s = 0; s < w.dims.nStates; s++) for (const M of [w.markets.price, w.markets.pe]) { M[s * nG + lux] = l * w.markets.base[s * nG + lux]; M[s * nG + fur] = f * w.markets.base[s * nG + fur]; } };   // owners read the expected price
  const pick = () => switchCandidates(ctx, n, -Infinity).find((c) => c.b === b);
  const tech = partsOf(tables, bd.method).technique;
  bd.method = tech; setP(1.75, 0.5);                                  // plain, luxury dear: switch on
  let c = pick();
  assert.ok([LUX, 'furniture.luxury.precision_tools'].includes(c && partsOf(tables, c.alt.id).luxury), `turns luxury on (${c?.alt.id})`);
  assert.ok(priceSwitch(tables, bd.method, c.alt.id) && partsOf(tables, c.alt.id).technique === tech, 'same technique');
  bd.method = `${tech}+${LUX}`; setP(0.25, 1.75);                     // luxury on, luxury cheap: switch off
  c = pick();
  assert.equal(c && partsOf(tables, c.alt.id).luxury, 'furniture.luxury.none', `turns luxury off (${c?.alt.id})`);
});
