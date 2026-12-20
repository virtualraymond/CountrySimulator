// Nobody wants a good that nobody can make (Raymond, 18 Dec 2026): a need's first good is wanted before it is on
// sale only when some nation has a method open that makes it or a building already makes it; a good only overseas
// regions sell is not wanted. Silk, tea and coffee have had plantations since 18 Dec 2026, so they are wanted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import * as HH from '../core/households.js';
import { labourParams } from '../core/labour/params.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const { tables } = await loadTables(SRC);
const LP = labourParams(tables);
const gB = tables.goods.index.get('telephones');
const iModern = LP.needs.list.findIndex((n) => n.id === 'communication');
const slotB = LP.needs.list[iModern].items.find((it) => it.id === 'telephones').slot;

test('1836: nobody can make telephones, so no household wants them, even where start stock lies, and transportation covers communication; grain is still wanted', () => {
  const sim = createSim({ tables, seed: 'unmakeable', startYear: 1836 }), w = sim.world;
  const can = HH.makeable(w, tables);
  assert.equal(can[gB], 0);
  assert.equal(can[tables.goods.index.get('grain')], 1);
  assert.equal(can[tables.goods.index.get('fabric')], 1, 'start plantations make fabric');
  for (const id of ['silk', 'tea', 'coffee']) assert.equal(can[tables.goods.index.get(id)], 1, `${id}: a start plantation method makes it`);
  for (let s = 0; s < w.dims.nStates; s++) {
    const pr = HH.statePrices(w, tables, LP, s);
    assert.equal(pr.share[slotB], 0);
    assert.ok(pr.Pn[iModern] > 0);
    assert.ok(pr.Pn[LP.needs.staple] > 0);
  }
});

test('once one nation knows the telephone, a telephone supplier can win a share of communication', () => {
  const sim = createSim({ tables, seed: 'unmakeable', startYear: 1836 }), w = sim.world;
  const T = tables.techs;
  for (const id of ['T-21']) w.nations.tech[0 * T.rows.length + T.index.get(id)] = 1;
  w.week += 1;   // the answer is found once a week
  assert.equal(HH.makeable(w, tables)[gB], 1);
  const s = 0;
  (w.markets.sellOrd ?? w.markets.supply)[gB] = 1000;
  HH.mixStep(w,tables,LP,s,true);
  const pr = HH.statePrices(w, tables, LP, s);
  assert.ok(pr.share[slotB] > 0 && pr.Pn[iModern] > 0);
});
