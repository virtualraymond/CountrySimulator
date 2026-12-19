// Owners count only what sells (Raymond, 18 Dec 2026; design/ownership-investment.md): a new level is valued at its output x
// the share its type's existing levels in the nation really sell, or, for a type the nation lacks, the orders it could take
// (households' spending on the need under Victoria 3's sell-order split, plus buildings' unfilled orders). A fuller shelf
// always asks less (markets-trade.md: no shelf cap). Direct checks on the full seed, no runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import { dateOf } from '../core/state.js';
import * as inv from '../core/finance/investment.js';
import { shelfPrice, PRICE } from '../core/market/clearing.js';
import { labourParams } from '../core/labour/params.js';
import { recipeOf } from '../core/production.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const { tables: AUR } = await loadTables(SRC);
const mk = () => {
  const sim = createSim({ tables: AUR, seed: 'st', startYear: 1836 });
  const ctx = { world: sim.world, tables: AUR, scratch: {}, reason() {}, alert() {}, date: dateOf(0, 1836), rng: sim.rng };
  return { w: sim.world, ctx };
};
const nT = AUR.buildings.rows.length;

test('a fuller shelf keeps lowering the ask, down to the floor of the price range', () => {
  const a = 10, F = 100, cov = 6;
  let last = Infinity;
  for (const r of [1, 10, 20, 40, 100, 200]) {
    const p = shelfPrice(a, 4, r * F * cov, F, cov);
    assert.ok(p < last, `ratio ${r}: ${p} not below ${last}`);
    assert.ok(Math.abs(p - Math.max(a * PRICE.FLOOR, a * Math.pow(r, -0.25))) < 1e-9);
    last = p;
  }
  assert.equal(shelfPrice(a, 4, 1e12, F, cov), a * PRICE.FLOOR);
});

test('a type selling none of its output gets no return; one selling all of it keeps today\'s full value', () => {
  const { w, ctx } = mk();
  // every type sells all it makes; then a nation and a private type with open levels in it that pays
  const L = w.dims.nNations * nT, I = w.invest;
  w.markets.sellOrd = new Float64Array(w.dims.nStates * w.dims.nGoods);   // a market week has run
  I.stRev = new Float64Array(L).fill(100); I.stMade = new Float64Array(L).fill(100); I.stSeen = new Uint8Array(L).fill(1);
  let pick = null;
  for (let n = 0; n < w.dims.nNations && !pick; n++) {
    const cs = inv.candidates(ctx, n).filter((c) => c.whole && !c.leg && c.place.own.ring && c.perUnit.ret > c.perUnit.hurdle);
    if (cs.length) pick = { n, c: cs[0] };
  }
  assert.ok(pick, 'no nation has a paying type with open levels');
  const t = AUR.buildings.index.get(pick.c.type), c = pick.n * nT + t;
  const val = () => inv.candidates(ctx, pick.n).find((x) => x.type === pick.c.type && x.state === pick.c.state).perUnit;
  I.stSeen[c] = 1; I.stMade[c] = 100; I.stRev[c] = 100;
  const all = val();
  I.stRev[c] = 0;
  const none = val();
  assert.ok(all.ret > all.hurdle, `selling all: ret ${all.ret} under the hurdle ${all.hurdle}`);
  assert.ok(none.ret < none.hurdle && none.exp < 0, `selling none: exp ${none.exp}, ret ${none.ret}`);
  assert.ok(none.rev === 0, 'selling none earns no revenue');
  // and plan() starts no level of it
  inv.plan({ ...ctx, date: { ...ctx.date, monthEnd: true } });
  assert.ok(!(w.sites ?? []).some((s) => s.type === pick.c.type && w.states.nation[s.state] === pick.n && !s.retool), 'a level of a type that sells nothing was started');
});

test('a cannery with no groceries made yet is valued by what households spend on staple food', () => {
  const { w, ctx } = mk();
  const LP = labourParams(AUR), nG = w.dims.nGoods, nP = LP.nP;
  const t = AUR.buildings.index.get('cannery');
  const nd = LP.needs.list[LP.needs.staple];
  const grain = nd.items[0].idx;
  // households of every state spend on grain this week; no building orders groceries
  w.households.buyG ??= new Float64Array(w.households.cash.length * nG);
  for (let s = 0; s < w.dims.nStates; s++) w.households.buyG[(s * nP) * nG + grain] = 1000;
  w.markets.sellOrd ??= new Float64Array(w.dims.nStates * nG);
  for (let s = 0; s < w.dims.nStates; s++) w.markets.sellOrd[s * nG + grain] = 1000 / Math.max(1e-9, w.markets.pe[s * nG + grain]);
  let found = false;
  for (let n = 0; n < w.dims.nNations && !found; n++) {
    if (w.buildings.some((b) => b.type === 'cannery' && w.states.nation[b.state] === n && !b.closed)) continue;
    const c = inv.candidates(ctx, n).find((x) => x.type === 'cannery');
    if (!c) continue;
    found = true;
    assert.ok(c.perUnit.rev > 0, `cannery revenue ${c.perUnit.rev}`);
    // and it is capped by the level's output: never above the full-output value
    const D = inv.nationDemand(ctx, n), r = recipeOf(AUR, { type: "cannery" });
    const st = inv.sellThroughNew(ctx, D, c.state, r, r.outputs[0]);
    assert.ok(st > 0 && st <= 1, `share ${st}`);
  }
  assert.ok(found, 'no nation could value a cannery');
  assert.ok(t !== undefined);
});

