// Nobody wants a good that nobody can make (Raymond, 18 Dec 2026): a need's first good is wanted before it is on
// sale only when some nation has a method open that makes it or a building already makes it; a good only overseas
// regions sell is not wanted. Silk, tea, coffee and spices have had plantations since 18 Dec 2026, so they are wanted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import * as HH from '../core/households.js';
import { labourParams } from '../core/labour/params.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const { tables } = await loadTables(SRC);
const LP = labourParams(tables);
const gB = tables.goods.index.get('bicycles');
const iModern = LP.needs.list.findIndex((n) => n.id === 'modern_goods');
const slotB = LP.needs.list[iModern].items.find((it) => it.id === 'bicycles').slot;

test('1836: nobody can make bicycles, so no household wants them, even where start stock lies, and the need costs nothing; grain is still wanted', () => {
  const sim = createSim({ tables, seed: 'unmakeable', startYear: 1836 }), w = sim.world;
  const can = HH.makeable(w, tables);
  assert.equal(can[gB], 0);
  assert.equal(can[tables.goods.index.get('grain')], 1);
  assert.equal(can[tables.goods.index.get('cloth')], 1, 'start mills make cloth');
  for (const id of ['silk', 'tea', 'coffee', 'spices']) assert.equal(can[tables.goods.index.get(id)], 1, `${id}: a start plantation method makes it`);
  for (let s = 0; s < w.dims.nStates; s++) {
    const pr = HH.statePrices(w, tables, LP, s);
    assert.equal(pr.share[slotB], 0);
    assert.equal(pr.Pn[iModern], 0);
    assert.ok(pr.Pn[LP.needs.staple] > 0);
  }
});

test('once one nation knows Motor carriages, bicycles are wanted everywhere before they are on sale', () => {
  const sim = createSim({ tables, seed: 'unmakeable', startYear: 1836 }), w = sim.world;
  const T = tables.techs;
  for (const id of ['P-07']) w.nations.tech[0 * T.rows.length + T.index.get(id)] = 1;
  w.week += 1;   // the answer is found once a week
  assert.equal(HH.makeable(w, tables)[gB], 1);
  const pr = HH.statePrices(w, tables, LP, w.dims.nStates - 1);
  assert.ok(pr.share[slotB] > 0 && pr.Pn[iModern] > 0);
});
