// A new building opens on the best open method (Raymond 18 Dec 2026; design/production-methods-tech.md): owners move a
// ladder only at a tech unlock, so opening is the other decision point. Without this a building finished in 1860 would run
// its 1836 start method until the next tech in its group.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import { openingMethod } from '../core/finance/investment.js';
import { mixLock } from '../core/research/gates.js';
import { partsOf, techniqueRow } from '../core/pm.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const { tables } = await loadTables(SRC);
const start = (type) => tables.methods.rows.find((m) => m.building === type && m.start && m.order === 1)?.id;

test('a new farm opens on the open method that pays most this week: the start method with no techs, labour saving when labour is dear', () => {
  const sim = createSim({ tables, seed: 'pm-opening', startYear: 1836 }), w = sim.world;
  const s = w.buildings.find((x) => x.type === 'farm' && !x.plot).state, n = w.states.nation[s];
  const nProf = tables.professions.rows.length, fh = tables.professions.index.get('hands'), wageNow = w.labour.wage[s * nProf + fh];
  w.nations.tech.fill(0);
  assert.equal(partsOf(tables, openingMethod(w, tables, n, 'farm', s)).technique, start('farm'), 'nothing learned: the start technique');
  w.nations.tech.fill(1);
  const cheap = openingMethod(w, tables, n, 'farm', s);
  assert.equal(mixLock(w, tables, n, cheap, s), null, `${cheap} is open and legal here`);
  w.labour.wage[s * nProf + fh] = wageNow * 6;
  const dear = openingMethod(w, tables, n, 'farm', s);
  w.labour.wage[s * nProf + fh] = wageNow;
  assert.match(dear, /harvesting_process\.(steam|tractors|compression)/, `dear labour: a labour-saving mix (${dear})`);
  assert.ok(techniqueRow(tables, partsOf(tables, dear).technique), 'a real technique');
});
