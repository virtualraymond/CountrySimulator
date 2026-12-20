// A need's spending splits between its goods by supply share, held between each good's min and max (Victoria 3
// pop_needs; design pops-wages-needs.md, Needs and spending). Price does not enter; the default takes all when no
// good has a target; the mix moves at most 0.01 + 0.09 x the gap an update.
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
const item = (n, id) => n.items.find((it) => it.id === id), slot = (n, id) => item(n, id).slot;
const g = (id) => tables.goods.index.get(id);

test('target = weight x clamp(supply share, min, max), normalised; price does not enter', () => {
  const w = createSim({ tables, seed: 'split', startYear: 1836 }).world, nG = w.dims.nGoods, s = 0;
  w.markets.supply.fill(0);
  const sc = need('stimulants');
  for (const it of sc.items) w.markets.supply[s * nG + it.idx] = 0;
  w.markets.supply[s * nG + g('sugar')] = 90; w.markets.supply[s * nG + g('tea')] = 10;
  w.markets.price[s * nG + g('tea')] = 100;   // a dear good keeps its supply-share target
  HH.mixStep(w, tables, LP, s, true);
  const S = item(sc, 'sugar'), T = item(sc, 'tea');
  const sugar = S.weight * Math.min(S.max, 0.9), tea = T.weight * Math.max(T.min, Math.min(T.max, 0.1));
  assert.ok(Math.abs(w.households.mix[s * N.nSlots + slot(sc, 'sugar')] - sugar / (sugar + tea)) < 1e-9);
  assert.ok(Math.abs(w.households.mix[s * N.nSlots + slot(sc, 'tea')] - tea / (sugar + tea)) < 1e-9);
});

test('a good with no supply gets weight x min; with no targets the default takes it all', () => {
  const w = createSim({ tables, seed: 'split', startYear: 1836 }).world, nG = w.dims.nGoods, s = 0;
  w.markets.supply.fill(0);
  const fg = need('fine_goods'), sc = need('stimulants');
  for (const it of [...fg.items, ...sc.items]) w.markets.supply[s * nG + it.idx] = 0;
  HH.mixStep(w, tables, LP, s, true);
  const m = (n, id) => w.households.mix[s * N.nSlots + slot(n, id)];
  // silk, porcelain and fine furniture have a min of 0.1; the rest 0
  const tot = fg.items.reduce((a, it) => a + it.weight * it.min, 0), silk = item(fg, 'silk');
  assert.equal(silk.min, 0.1);
  assert.ok(Math.abs(m(fg, 'silk') - silk.weight * silk.min / tot) < 1e-9);
  assert.ok(m(fg, 'porcelain') > 0 && m(fg, 'luxury_furniture') > 0);
  assert.equal(m(sc, 'sugar'), 1, 'stimulants: every min is 0, so the default takes it all');
});

test('the mix moves at most 0.01 + 0.09 x the gap an update', () => {
  const w = createSim({ tables, seed: 'split', startYear: 1836 }).world, nG = w.dims.nGoods, s = 0;
  w.markets.supply.fill(0);
  const sc = need('stimulants'), H = w.households, iS = s * N.nSlots + slot(sc, 'sugar'), iT = s * N.nSlots + slot(sc, 'tea');
  for (const it of sc.items) { w.markets.supply[s * nG + it.idx] = 0; H.mix[s * N.nSlots + it.slot] = 0; }
  H.mix[iS] = 1;
  w.markets.supply[s * nG + g('tea')] = 10;   // tea alone on sale: target 1, gap 1
  HH.mixStep(w, tables, LP, s);
  assert.ok(Math.abs(H.mix[iT] - 0.1) < 1e-9);
  assert.ok(Math.abs(H.mix[iS] - 0.9) < 1e-9);
});
