// Per-wealth package allocation and shared food settlement.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import * as HH from '../core/households.js';
import { createSim } from '../core/tick.js';
import { dateOf } from '../core/state.js';
import { labourParams, V3_PKG, V3_NEED_PKG, aboveTopWeights, basketAt } from '../core/labour/params.js';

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
    H.wl[g] = 22;
    H.cash[g] = 1e10;
    const pr = HH.statePrices(world,tables,LP,s);
    const C = HH.costs(LP, HH.groupQ(world,LP,s,g%LP.nP,0),pr.Pn,pr.Psv,H.heads[g]);
    H.incE[g] = basketAt(C,22);
    H.cash[g] = H.incomeAcc[g] = H.incE[g];
    HH.setBudgets(ctx);
    const sc = ctx.scratch.hh, idx = item(N.staple, good).idx;
    const staple = sc.qSlot[g*N.nSlots+item(N.staple,good).slot], order = sc.qG[g * world.dims.nGoods + idx], extra = order - staple;
    assert.ok(staple > 0 && extra > 0);
    HH.noteBuy(ctx, g, idx, order, staple, staple * 2);
    HH.afterMarket(ctx);
    near(H.foodFill[g], staple / order);
    near(H.needSpend[s * nN + N.staple], staple * 2);
    near(H.needSpend[s * nN + luxury], 0);
    HH.noteBuy(ctx, g, idx, extra, extra, extra * 2);
    near(sc.stapleGot[g], order * HH.stapleValue(tables,N,idx));
    near(H.needSpend[s * nN + luxury], extra * 2);
    near(H.needSpend.reduce((a, b) => a + b), H.buyG[g * world.dims.nGoods + idx]);
  }
});

test('all 99 weekly base values agree for 10,000 working adults, including shrinking needs', () => {
  const Pn = Float64Array.from(N.list,n=>tables.goods.rows[n.items[0].idx].basePrice);
  const Q = {dc:1,market:1}, C = HH.costs(LP,Q,Pn,0,10);
  assert.equal(nN,15);
  for (let l=1;l<=99;l++) {
    near(C.curve[l],V3_PKG[l]*0.035);
    const pl = HH.plan(LP,Q,Pn,C,10,C.curve[l],1,l);
    for (let i=0;i<nN;i++) near(pl.Qh[i]*10*Pn[i],N.list[i].values[l-1]*0.035);
    near(pl.spend,C.curve[l]);
  }
  near(C.curve[1],151*0.035);
  near(N.packages[1*nN+at('crude_items')],0);
  near(N.packages[30*nN+N.staple],0);
  near(10*HH.stapleValue(tables,N,tables.goods.index.get('meat')),15);
});

test('peasant orders use five percent of the same package and cash limits never duplicate it', () => {
  const w=createSim({tables,seed:'packages'}).world;
  const Q=HH.groupQ(w,LP,0,LP.co,0), Pn=new Float64Array(nN).fill(1);
  const C=HH.costs(LP,Q,Pn,0,1);
  near(Q.market,0.05);
  for (const fraction of [0,0.5,1]) {
    const pl=HH.plan(LP,Q,Pn,C,1,C.curve[10]*0.05*fraction,1,10);
    near(pl.Qh.reduce((x,y)=>x+y,0),C.curve[10]*0.05*fraction);
  }
});

test('all 1485 need values agree with the installed wealth definitions', async t => {
  const {readFile} = await import('node:fs/promises');
  const {V3_DIR} = await import('../tools/v3-pms.mjs');
  const root = process.env.V3_COMMON ?? V3_DIR;
  const source = await readFile(root+'/buy_packages/00_buy_packages.txt','utf8').catch(e=>{
    if (e.code !== 'ENOENT') throw e;
  });
  if (!source) return t.skip('Local reference installation unavailable');
  const rows = new Map(tables.needs.rows.map(n=>[n.key,n.values]));
  const seen = new Set();
  let level;
  for (const line of source.split(/\r?\n/)) {
    const parts = line.split('#')[0].trim().split(/\s*=\s*/);
    if (parts[0].startsWith('wealth_')) level=Number(parts[0].slice(7));
    if (!parts[0].startsWith('popneed_')) continue;
    const key=parts[0].slice(8);
    assert.equal(rows.get(key)[level-1],Number(parts[1]),key+' at '+level);
    seen.add(key+'/'+level);
  }
  for (const [key,values] of rows) for (let l=1;l<=99;l++) {
    if (!seen.has(key+'/'+l)) assert.equal(values[l-1],0,key+' at '+l);
  }
  assert.equal(rows.size,15);
});

// Four-anchor custom tables still use the legacy above-top allocation.
{
const rows = ['fine_goods','luxury_drinks','luxury_food','modern_goods','intoxicants','household_goods']
  .map((id,i)=>({id,goods:[{good:['glass','wine','meat','telephones','liquor','paper'][i]}],basket:{subsistence:0.1,basic:0.3,comfortable:0.5,prosperous:1}}));
const LP = labourParams({...tables,needs:{rows}}), N=LP.needs, nN=N.nN;
const at = id=>N.list.findIndex(n=>n.id===id);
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
}
