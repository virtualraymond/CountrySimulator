// Site limit, as in Victoria 3 (design/ownership-investment.md, 18 Dec 2026): a nation's private owners keep at most
// 1 + its construction points a week ÷ 3 of production sites open (V3 1 + 0.05 x points, in our units); at the limit plan starts none.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import { dateOf } from '../core/state.js';
import { HOLDER } from '../core/money.js';
import * as inv from '../core/finance/investment.js';
import { RAIL_TYPE } from '../core/trade/rail.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const { tables: AUR, hash } = await loadTables(SRC);

function setup() {
  const sim = createSim({ tables: AUR, tablesHash: hash, seed: 'sl' }), w = sim.world;
  w.sites.length = 0;
  w.nations.ownersCash.fill(1e9);
  const ctx = { world: w, tables: AUR, scratch: {}, reason() {}, alert() {}, date: dateOf(0, 1836), rng: sim.rng };
  return { w, ctx };
}
const fake = (state, type) => ({ id: -1, type, state, size: 1, owner: 0, ownerType: HOLDER.OWNERS, done: false, abandoned: false,
  mat: {}, got: {}, want: {}, gotWeek: {}, crewWeeks: 10, workDone: 0, weeks: 10, age: 0, cash: 0, credit: 0, loanId: -1 });
const newPrivate = (w, n, from) => w.sites.slice(from).filter((x) => x.nation === n && (x.ownerType ?? HOLDER.OWNERS) === HOLDER.OWNERS
  && !x.retool && x.type !== RAIL_TYPE && !(x.leg >= 0));

test('siteLimit: 1 + INVEST.SITES_PER_CP x the sector\'s points a week; counts private production sites only', () => {
  const { w, ctx } = setup();
  const n = 0, s = w.states.nation.indexOf(n);
  const lim = inv.siteLimit(ctx, n);
  assert.ok(lim.cp > 0, 'the start has a construction sector');
  assert.ok(Math.abs(lim.limit - (1 + inv.INVEST.SITES_PER_CP * lim.cp)) < 1e-9);
  w.sites.push(fake(s, 'wagonyard'), { ...fake(s, 'wagonyard'), ownerType: HOLDER.TREASURY }, { ...fake(s, 'wagonyard'), done: true },
    { ...fake(s, 'wagonyard'), retool: 1 }, fake(s, 'construction'));
  assert.equal(inv.siteLimit(ctx, n).open, 1);
});

test('plan: a nation at the site limit starts no production site; under it, it does', () => {
  const { w, ctx } = setup();
  // under the limit: some nation's owners start at least one site
  inv.plan(ctx);
  let n = -1;
  for (let m = 0; m < w.dims.nNations; m++) if (newPrivate(w, m, 0).length) { n = m; break; }
  assert.ok(n >= 0, 'with cash and no sites open, owners start a site somewhere');
  assert.ok(newPrivate(w, n, 0).length <= Math.ceil(inv.siteLimit(ctx, n).limit), 'never past the limit in one round');
  // at the limit: the same nation starts none
  const { w: w2, ctx: ctx2 } = setup();
  const lim = inv.siteLimit(ctx2, n), s = w2.states.nation.indexOf(n);
  for (let i = 0; i < Math.ceil(lim.limit); i++) w2.sites.push(fake(s, 'wagonyard'));
  for (const b of w2.buildings) b.hiredWk = w2.week;   // every building hiring: the site limit is the only gate (not V3's low-employment rule)
  const before = w2.sites.length;
  // owners hold candidates that pass every placement rule: only the site limit can stop them
  assert.ok(inv.candidates(ctx2, n).some((c) => !inv.placeHold(c)), 'a placeable candidate above the hurdle');
  inv.plan(ctx2);
  assert.equal(newPrivate(w2, n, before).length, 0);
  // held names the best candidate's hold: site_limit, or a placement rule when that candidate cannot be placed at all
  assert.ok(['site_limit', 'limit', 'state_return', 'mothballed', 'low_employment'].includes(w2.invest.held[n]?.why), w2.invest.held[n]?.why);
});
