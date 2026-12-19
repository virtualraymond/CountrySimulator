// Spending above the last table basket (Victoria 3 wealth 25) splits over needs as V3's buy packages grow
// (common/buy_packages/00_buy_packages.txt), among the needs with goods on sale; design pops-wages-needs.md, Needs and spending.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import * as HH from '../core/households.js';
import { createSim } from '../core/tick.js';
import { dateOf } from '../core/state.js';
import { labourParams, V3_NEED_PKG, aboveTopWeights, basketAt } from '../core/labour/params.js';

const { tables } = await loadTables([new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)]);
const LP = labourParams(tables), N = LP.needs, nN = N.nN;
const at = (id) => N.list.findIndex((n) => n.id === id);
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e * Math.max(1, Math.abs(b)), `${a} vs ${b}`);

test('shared meat and groceries feed staples first and each pound funds only one need', () => {
  const { world, rng } = createSim({ tables, tablesHash: 'x', seed: '1' });
  const ctx = { world, tables, rng, date: dateOf(1), scratch: {}, reason() {}, alert() {} };
  const H = world.households, g = H.heads.findIndex((h, i) => h > 0 && LP.OWNER[i % LP.nP]);
  assert.ok(g >= 0);
  const s = Math.floor(g / LP.nP), luxury = at('luxury_food');
  const item = (need, good) => N.list[need].items.find(it => it.id === good);
  for (const good of ['meat', 'groceries']) {
    for (const need of [N.staple, luxury]) {
      for (const it of N.list[need].items) H.mix[s * N.nSlots + it.slot] = +(it.id === good);
    }
    H.wl[g] = 40;
    H.cash[g] = H.incE[g] = 1e10;
    HH.setBudgets(ctx);
    const sc = ctx.scratch.hh, idx = item(N.staple, good).idx;
    const staple = sc.stapleQ[g], order = sc.qG[g * world.dims.nGoods + idx], extra = order - staple;
    assert.ok(staple > 0 && extra > 0);
    HH.noteBuy(ctx, g, idx, order, staple, staple * 2);
    HH.afterMarket(ctx);
    near(H.foodFill[g], 1);
    near(H.needSpend[s * nN + N.staple], staple * 2);
    near(H.needSpend[s * nN + luxury], 0);
    HH.noteBuy(ctx, g, idx, extra, extra, extra * 2);
    near(sc.stapleGot[g], staple);
    near(H.needSpend[s * nN + luxury], extra * 2);
    near(H.needSpend.reduce((a, b) => a + b), H.buyG[g * world.dims.nGoods + idx]);
  }
});

test('a rich household at wealth 80 puts its extra into fine goods, luxury drinks and luxury food in V3 package proportion, not all into fine goods', () => {
  const Pn = new Float64Array(nN).fill(1);
  Pn[at('modern_goods')] = 0;                       // no motorcars or telephones on sale yet: its part falls to the others
  const Q = { q: new Float64Array(nN * 4), ds: new Float64Array(4) };
  for (let i = 0; i < nN; i++) for (let k = 0; k < 4; k++) Q.q[i * 4 + k] = N.Bq[i * 4 + k];
  const C = new Float64Array(4);
  for (let k = 0; k < 4; k++) for (let i = 0; i < nN; i++) C[k] += Q.q[i * 4 + k] * Pn[i];
  const X = basketAt(C, 80), pl = HH.plan(LP, Q, Pn, C, 1, X, 1);
  near(pl.spend, X);                                // all of it spent (f = 1), as before
  const d = (k) => V3_NEED_PKG[k][80 - 25] - V3_NEED_PKG[k][0];
  const fine = d('luxury_items'), drinks = d('luxury_drinks'), food = d('luxury_food'), intox = Math.max(0, d('intoxicants')), hh = Math.max(0, d('household_items'));
  const tot = fine + drinks + food + intox + hh, E = X - C[3];
  near(pl.Qh[at('fine_goods')] - Q.q[at('fine_goods') * 4 + 3], E * fine / tot);
  near(pl.Qh[at('luxury_drinks')] - Q.q[at('luxury_drinks') * 4 + 3], E * drinks / tot);
  near(pl.Qh[at('luxury_food')] - Q.q[at('luxury_food') * 4 + 3], E * food / tot);
  assert.equal(pl.Qh[at('modern_goods')], Q.q[at('modern_goods') * 4 + 3]);
  assert.ok(fine / tot < 0.7 && drinks / tot > 0.15 && food / tot > 0.15);
});

test('above-top weights: every need non-negative from wealth 25 to 99, fine goods the largest at every level', () => {
  for (let L = 25; L <= 99; L += 0.5) {
    const w = aboveTopWeights(N, L);
    for (const v of w) assert.ok(v >= 0);
    assert.equal(Math.max(...w), w[at('fine_goods')]);
  }
});
