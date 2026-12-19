import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import { labourParams } from '../core/labour/params.js';
import { fx } from '../core/finance/banks.js';
import { freeze } from '../tools/warmup.js';

test('a settled start restores creditors, maturities and bank assets without a second sale', async () => {
  const { tables } = await loadTables(['tables', 'aurelith'].map(d => new URL('../data/' + d + '/', import.meta.url)));
  const load = T => createSim({ tables: T, seed: '1', startYear: 1836 });
  const sim = load(tables), w = sim.world;
  w.week = 104;
  w.credit.bonds = [
    { issuer: 0, kind: '10y', face: 125.25, rate: .03, start: 70, term: 520, holderType: 'bank', holder: 0 },
    { issuer: 0, kind: '20y', face: 30, rate: .04, start: 3, term: 1040, holderType: 'foreign', holder: 1 },
    { issuer: 0, kind: 'perpetual', face: 50, rate: .05, start: 9, term: 0, holderType: 'owners', holder: 0 }
  ];
  w.nations.treasury.fill(100);
  w.nations.treasury[2] = -11;
  const fr = freeze({ sim, tables, LP: labourParams(tables), profit52: [], HA: { rate: 0 },
    staff: { mult: 1 }, years: 2, history: [{ pi: 1 }], converged: true, hA: .05 }, { realLoans: true, topUp: false });
  const rows = JSON.parse(JSON.stringify(fr.tables.startNations));
  const reload = rows => load({ ...tables, startNations: { ...tables.startNations, rows } }).world;
  const actual = reload(rows);
  const legacy = reload(rows.map(({ bonds, ...row }) => row));
  assert.equal(actual.nations.debt[0], 205.25);
  assert.equal(actual.nations.treasury[2], 0);
  assert.equal(actual.nations.debt[2], 11);
  assert.equal(actual.banks.bondsHeld[2], 11);
  assert.equal(actual.banks.bondsHeld[0], 125.25);
  assert.equal(actual.banks.foreignBonds[1], 30 * fx(actual, 0, 1));
  assert.deepEqual(actual.credit.bonds.filter(b => b.issuer === 0).map(b =>
    [b.holderType, b.holder, b.term, b.start, b.rate]), [
    ['bank', 0, 520, -34, .03], ['foreign', 1, 1040, -101, .04], ['owners', 0, 0, -95, .05]
  ]);
  assert.deepEqual(actual.nations.treasury, legacy.nations.treasury);
  assert.deepEqual(actual.nations.ownersCash, legacy.nations.ownersCash);
  for (const k of ['deposits', 'gold', 'silver', 'issued']) assert.deepEqual(actual.banks[k], legacy.banks[k]);
  for (let n = 0; n < actual.dims.nNations; n++) {
    const diff = actual.banks.capital[n] - legacy.banks.capital[n];
    assert.ok(Math.abs(diff - actual.banks.bondsHeld[n] - actual.banks.foreignBonds[n]) < 1e-8);
  }
  rows[0].debt++;
  assert.throws(() => reload(rows), /do not match debt/);
});
