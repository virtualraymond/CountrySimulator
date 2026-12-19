// Collapse stage 2 (docs/ledger/COLLAPSE-STAGE2.md targets 1 and 4): the warm-up's week-0 check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { constructionGoods, week0Check, schoolNeed } from '../tools/warmup.js';
import { createWorld } from '../core/state.js';
import { CEILING } from '../core/market/shortage.js';

const { tables } = await loadTables([new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)]);
const withMarkets = (rows) => ({ ...tables, startMarkets: { ...tables.startMarkets, rows, index: new Map(rows.map((r, i) => [r.id, i])) } });
const ids = (set) => [...set].map((g) => tables.goods.rows[g].id);

test('construction goods: the build bills, the fallback crews\' bill and what makes them', () => {
  const set = ids(constructionGoods(tables));
  // iron and steel are not: start tools are crude (timber only), as Victoria 3's tooling workshop
  for (const g of ['timber', 'fabric', 'tools', 'glass', 'coal']) assert.ok(set.includes(g), `${g} is a construction good`);
  for (const g of ['grain', 'sugar', 'silk']) assert.ok(!set.includes(g), `${g} is not a construction good`);
});

test('week-0 check: a start with every price at base passes', () => {
  const w = createWorld(tables, { startYear: 1836 }), nG = w.dims.nGoods;
  const rows = tables.startMarkets.rows.map((r) => {
    const [s, g] = r.id.split(':'), gi = tables.goods.index.get(g), si = tables.states.index.get(s);
    return gi === undefined ? r : { ...r, price: w.markets.base[si * nG + gi], lastPrice: w.markets.base[si * nG + gi] };
  });
  assert.deepEqual(week0Check(withMarkets(rows)), []);
});

test('week-0 check: names the good and the state that open at the ceiling', () => {
  const w = createWorld(tables, { startYear: 1836 }), nG = w.dims.nGoods;
  const s0 = tables.states.rows[0].id, s1 = tables.states.rows[1].id;
  const rows = tables.startMarkets.rows.map((r) => {
    const [s, g] = r.id.split(':'), gi = tables.goods.index.get(g), si = tables.states.index.get(s);
    if (gi === undefined) return r;
    const base = w.markets.base[si * nG + gi];
    const atCeil = (r.id === `${s0}:timber`) || (r.id === `${s1}:grain`);   // grain is not a construction good
    return { ...r, price: atCeil ? CEILING * base : base, lastPrice: base };
  });
  const bad = week0Check(withMarkets(rows));
  assert.equal(bad.length, 1);
  assert.equal(bad[0].good, 'timber');
  assert.equal(bad[0].state, s0);
});

test('school need: the Education law\'s share of the children, 150 thousand places a level', () => {
  const w = { states: { nation: [0] }, nations: { education: [1] } };
  assert.ok(Math.abs(schoolNeed(w, 0, 1500) - 0.20 * 0.22 * 1500 / 150) < 1e-12);
});
