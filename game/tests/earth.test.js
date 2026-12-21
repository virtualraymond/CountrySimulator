import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { check } from '../tables/check.js';
import { candidates, privateQuote } from '../core/finance/investment.js';
import { convertSeedMoney } from '../tools/map-convert.js';
import { createSim } from '../core/tick.js';
import { reservesValue } from '../core/finance/banks.js';
import { staticOf } from '../worker/snapshot.js';
import { layout } from '../ui/map/geometry.js';
import { DEFAULT_MAP, MAPS } from '../ui/session.js';
import { makeEnvelope, serialiseSave, parseSave, openEnvelope } from '../saves/envelope.js';

test('Real Earth opens independently with complete country starts and reloads', async () => {
  assert.equal(DEFAULT_MAP, 'earth1836');
  assert.deepEqual(MAPS.map(m => m.id), ['earth1836', 'aurelith']);
  const map = MAPS.find(m => m.id === 'earth1836');
  assert.equal(map.name, 'Earth 1836');
  const { tables, hash } = await loadTables([map.tables, map.map].map(p => new URL('../' + p, import.meta.url)), { check });
  const sim = createSim({ tables, tablesHash: hash, seed: '1836' });
  const us = 40019594 / (140301038 + 115104440), uk = 7076000 / 36431000;
  const B = sim.world.banks;
  for (const [id, cover] of [['usa', us], ['gbr', uk], ['fra', (us + uk) / 2]]) {
    const n = tables.nations.index.get(id), metal = reservesValue(sim.world, n);
    assert.ok(Math.abs(metal / B.deposits[n] - cover) < 1e-10, id);
    assert.ok(Math.abs(metal + B.issued[n] + B.loans[n] - B.deposits[n] - B.capital[n]) < 1e-7, id);
  }
  // Even identical nation IDs and balances on another map must keep the default vault.
  const other = { ...tables, nations: { ...tables.nations, mapId: 'other' } };
  const baseline = createSim({ tables: other, tablesHash: hash, seed: '1836' }).world.banks;
  assert.ok(baseline.issued.every(value => value === 0));
  for (const key of ['deposits', 'capital', 'loans']) assert.deepEqual(B[key], baseline[key]);
  const states = tables.states.rows.map(s => ({
    nation: s.nation, people: Object.fromEntries(Object.entries(s.profShares).map(([p, f]) => [p, f * s.pop])),
  }));
  const seeds = convertSeedMoney(states, tables.nations.rows, tables.professions.rows);
  for (const row of seeds.filter(s => s.nation)) {
    // Splitting a country into states changes the order of floating-point sums.
    assert.ok(Math.abs(sim.world.nations.ownersCash[tables.nations.index.get(row.nation)] - row.ownersCash) < 1e-9, row.nation);
  }
  // A mid-sized country that previously lacked financing even for its cheapest viable level.
  const afg = tables.nations.index.get('afg');
  assert.ok(candidates(sim, afg, afg, null, true).some(c => !privateQuote(sim, afg, c).why));
  const meta = staticOf(sim);
  const { cells } = layout(meta.geometry);
  assert.equal(cells.length, tables.states.rows.length);
  assert.ok(cells.every(c => c.path.startsWith('M') && !c.path.includes('NaN')));
  assert.ok(cells.some((c, i) => tables.states.rows[i].nation === 'idn' && c.path.split('M').length > 3));
  assert.equal(tables.nations.rows.length, 130);
  for (const n of tables.nations.rows) {
    assert.ok(n.playable);
    assert.deepEqual(new Set(Object.keys(n.laws)), new Set(tables.laws.rows.map(law => law.group)));
    const states = tables.states.rows.filter(s => s.nation === n.id);
    assert.deepEqual(states.filter(s => s.capital).map(s => s.id), [n.capital]);
    assert.ok(Math.abs(n.pop - states.reduce((a,s) => a+s.pop,0)) < 1e-6);
    assert.ok(tables.startBuildings.rows.some(b => b.state === n.capital && b.type === 'construction'));
    for (const [group,id] of Object.entries(n.laws)) assert.equal(tables.laws.rows[tables.laws.index.get(id)].group, group);
  }
  assert.equal(Math.round(sim.world.households.heads.reduce((a,b) => a+b,0)*1000), 1190906448);
  assert.equal(tables.states.rows[tables.states.index.get('tex')].nation, 'mex');
  const saved = parseSave(serialiseSave(makeEnvelope(sim, { nation: 'gbr' })));
  assert.equal(saved.nation, 'gbr');
  assert.deepEqual(openEnvelope(saved, { tables, tablesHash: hash }).sim.world.dims, sim.world.dims);
});
