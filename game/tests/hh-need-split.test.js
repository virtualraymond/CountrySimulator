import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import * as HH from '../core/households.js';
import { labourParams } from '../core/labour/params.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const { tables } = await loadTables(SRC);
const LP = labourParams(tables), N = LP.needs;
const need = (id) => N.list.find((n) => n.id === id);
const sc = need('stimulants');
const tea = sc.items.find(it => it.id === 'tea');
const sugar = sc.items.find(it => it.id === 'sugar');
const fresh = () => createSim({ tables, seed: 'split', startYear: 1836 }).world;

test('eligible stimulants use weight times local base over price, independent of supply', () => {
  const w = fresh(), m = w.markets;
  m.sellOrd?.fill(0);
  m.supply.fill(0);
  const prices = m.pe ?? m.price;
  for (const it of sc.items) prices[it.idx] = m.base[it.idx] = 12;
  prices[tea.idx] = 6;
  const total = sc.items.reduce((sum,it) => sum + it.weight, tea.weight);
  HH.mixStep(w,tables,LP,0,true);
  const mix = w.households.mix, before = mix.slice(0,N.nSlots);
  assert.ok(before[tea.slot] > 0);
  for (const it of sc.items) {
    const expected = it.weight * (it === tea ? 2 : 1) / total;
    assert.ok(Math.abs(before[it.slot] - expected) < 1e-9, it.id);
  }
  m.supply[sugar.idx] = 10000;
  if (m.sellOrd) m.sellOrd[sugar.idx] = 10000;
  HH.mixStep(w,tables,LP,0,true);
  assert.deepEqual(mix.slice(0,N.nSlots), before);
  prices[tea.idx] = 24;
  HH.mixStep(w,tables,LP,0,true);
  assert.ok(mix[tea.slot] < before[tea.slot]);
  prices[tea.idx] = 0;
  m.base[sugar.idx] = 0;
  HH.mixStep(w,tables,LP,0,true);
  assert.ok(Math.abs(mix[tea.slot] - tea.weight / (total - tea.weight)) < 1e-9);
});

test('the mix moves at most 0.01 + 0.09 x the gap an update', () => {
  const w = fresh(), mix = w.households.mix;
  const prices = w.markets.pe ?? w.markets.price;
  prices[tea.idx] = w.markets.base[tea.idx] * 1e-12;
  for (const it of sc.items) mix[it.slot] = 0;
  mix[sugar.slot] = 1;
  HH.mixStep(w,tables,LP,0);
  assert.ok(Math.abs(mix[tea.slot] - 0.1) < 1e-9);
  assert.ok(Math.abs(mix[sugar.slot] - 0.9) < 1e-9);
});
