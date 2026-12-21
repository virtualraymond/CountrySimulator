import { economyFixture } from './economy-fixture.js';
// Forecast prices (Raymond, 18 Dec 2026): a new level's expected price counts the nation's queued and building levels (forecast.js,
// Victoria 3's buy/sell price, common/defines/00_defines.txt:418-419), so owners stop queuing a scarce good's levels once the next
// level would no longer pay. Direct checks on the full seed, no long runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import { createWorld, dateOf, baseOf } from '../core/state.js';
import * as inv from '../core/finance/investment.js';
import { makeBook, v3Price, queuedNote } from '../core/finance/forecast.js';
import { Book, clearUniform, coverOf, etaOf } from '../core/market/clearing.js';
import { HOLDER } from '../core/money.js';
import { CLS } from '../core/market/rationing.js';
import { recipeOf } from '../core/production.js';
import { investorView, pendingOf } from '../worker/build-plan.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const { tables: AUR } = await loadTables(SRC);
const mk = (seed = 'fc') => {
  const sim = createSim({ tables: AUR, seed, startYear: 1836 });
  const ctx = { world: sim.world, tables: AUR, scratch: {}, reason() {}, alert() {}, date: dateOf(0, 1836), rng: sim.rng };
  return { w: sim.world, ctx, sim };
};

test('v3Price: Victoria 3 buy/sell price, 1 + 0.75 t, maxed at buy = 2 x sell', () => {
  assert.equal(v3Price(5, 5), 1);
  assert.equal(v3Price(10, 5), 1.75);
  assert.equal(v3Price(100, 5), 1.75);
  assert.equal(v3Price(7.5, 5), 1.375);
  assert.equal(v3Price(5, 10), 0.25);
  assert.equal(v3Price(5, 7.5), 1 - 0.75 * 0.5);
  assert.equal(v3Price(3, 0), 1.75);
  assert.equal(v3Price(0, 0), 1);
});

test('investment prices a sustained grain surplus more sharply than the shelf after one sales window', async () => {
  const { tables } = await loadTables([new URL('../maps/testmodel/', import.meta.url), economyFixture('chain')]);
  const world = createWorld(tables), ctx = { world, tables, scratch: {} };
  const g = tables.goods.index.get('grain'), cover = coverOf(tables, g), eta = etaOf(tables, g);
  world.markets.buyLocal[g] = world.flows.made[g] = 100;
  const forecast = makeBook(ctx, world.states.nation[0]);
  for (const extra of [0, 10, 25, 50]) {
    // Begin at normal cover. Each week the 100 sales are replaced and only the extra output accumulates.
    const b = new Book();
    b.reset(0, g, false);
    b.addSellAt(HOLDER.BUILDING, 0, cover * 100 + 13 * extra + 100, -1, 100, 0);
    b.addBuyAt(HOLDER.BUILDING, 1, 100, 100, CLS.BUILDING, -1, 0, 0);
    clearUniform(ctx, b, { base: 1, cover, eta });
    const estimate = forecast.factor(g, 0, extra);
    assert.ok(Math.abs(estimate - (1 - 0.75 * extra / 100)) < 1e-12);
    assert.ok(Math.abs(b.pStar - (1 + extra / 100) ** -0.25) < 1e-6);
    if (extra) assert.ok(estimate < b.pStar && b.pStar < 1);
  }
});

/** a nation with a type that has 2+ buildable states and a plain good output: scarce good g, nobody makes it, the nation wants `want` units a week. */
function scarce(w, ctx, want, anchor = 0) {
  const nG = w.dims.nGoods;
  // Isolate marginal output. Carried garment projects also consume silk,
  // and saved construction orders can move the price before the first bid.
  w.sites = [];
  w.fiscal.queue = [];
  const used = new Set();   // goods some building takes as an input: its queued levels would add demand, so the test uses a good nobody consumes
  // Optional luxury methods can create new orders during plan() as well.
  for (const m of [...AUR.methods.rows,...AUR.methodsteps.rows]) for (const x of m.inputs ?? m.delta?.inputs ?? []) if (x.good) used.add(AUR.goods.index.get(x.good));
  for (const row of AUR.buildings.rows) { const r = recipeOf(AUR, { type: row.id }); for (const x of [...r.inputs, ...r.runGoods]) if (x.item.kind === 'good') used.add(x.item.idx); }
  for (let n = 0; n < w.dims.nNations; n++) {
    const cs = inv.candidates(ctx, n).filter((c) => !c.leg && c.whole);
    const by = new Map();
    for (const c of cs) { if (!by.has(c.type)) by.set(c.type, []); by.get(c.type).push(c); }
    for (const [type, all] of by) {
      // a type whose new levels run its first method in these states (owners value the method a level runs, inv.levelRecipe):
      // one plain recipe, so the tuned good is what every candidate sells and nothing else in its recipe moves the forecast
      const r = recipeOf(AUR, { type }), o = r.outputs[0];
      const list = all.filter((c) => inv.levelRecipe(w, AUR, type, c.state) === r && c.place.room >= 1 && inv.staffCap(c,1) === 1);   // room for new levels (land types fill up on a settled start)
      if (list.length < 3 || r.outputs.length !== 1 || !o || o.item.kind !== 'good' || used.has(o.item.idx)) continue;
      const g = o.item.idx, st = list.map((c) => c.state);
      // a settled start carries the run's sites under way: the nation's own of this type would already move the forecast
      for (const x of w.sites) if (x.type === type && x.nation === n && !x.done) x.abandoned = true;
      for (let s = 0; s < w.dims.nStates; s++) if (w.states.nation[s] === n) { const i = s * nG + g; w.flows.made[i] = 0; w.markets.buyLocal[i] = 0; w.flows.shippedIn[i] = 0; w.flows.shippedOut[i] = 0; }   // nor imports it
      // the output per unit tuned so the first level returns 1.5 x the hurdle at today's prices: the queue's effect on the price then decides whether the next ones pay
      w.mods ??= {}; w.mods.output ??= new Float64Array(w.dims.nStates * nG).fill(1);
      const setM = (m) => { for (const s of st) w.mods.output[s * nG + g] = m; };
      w.markets.buyLocal[st[0] * nG + g] = 1e9;
      let lo = 0, hi = 4;
      for (let i = 0; i < 40; i++) {
        const m = (lo + hi) / 2; setM(m);
        const u = inv.candidates(ctx, n).find((c) => c.type === type && c.state === st[anchor]).perUnit;
        if (u.ret > 1.5 * u.hurdle) hi = m; else lo = m;
      }
      setM(hi);
      const q1 = inv.outPerUnit(w, AUR, st[0], r, o);
      w.markets.buyLocal[st[0] * nG + g] = want * q1;
      return { n, type, g, q1, states: st, r };
    }
  }
  throw new Error('no nation with a plain type');
}
const levels = (w, n, type, state, k) => { for (let i = 0; i < k; i++) w.sites.push({ id: w.sites.length, type, state, nation: n, owner: n, size: 1, done: false, abandoned: false }); };

test('single state capacity checks match the full index before and after new commitments', () => {
  const { w, ctx } = mk();
  for (const type of ['farm', 'timbercamp', 'toolworks']) {
    for (const state of [0, 1]) {
      const check = () => assert.equal(inv.limitRoom(ctx, state, type), inv.limitRoom(ctx, state, type, inv.limitUse(ctx)));
      check();
      w.sites.push({ state, type, size: 1 }, { state, type, size: 2, done: true },
        { state, type, size: 3, retool: { b: 1 } });
      check();
    }
  }
});

test('single-good price search agrees with the complete forecast after each new order', () => {
  const { w, ctx } = mk();
  const bd = w.buildings.find(b => b.type === 'toolworks'), s = bd.state;
  const book = makeBook(ctx, w.states.nation[s]);
  const recipe = inv.levelRecipe(w, AUR, bd.type, s);
  const item = recipe.outputs.find(x => x.item.kind === 'good').item;
  const base = () => w.markets.pe[s * w.dims.nGoods + item.idx];
  // Repeated output and input lines for the same good must all count.
  const r = { ...recipe, outputs: [...recipe.outputs, { item, perCap: .17 }],
    inputs: [...recipe.inputs, { item, perCap: .41 }], runGoods: [...recipe.runGoods, { item, perCap: .35 }] };
  for (const own of [false, true]) {
    const quote = book.goodQuote(r, s, item.idx, own, 1.13);
    for (const share of [0, .47, 1]) {
      const price = book.priceFn(r, s, base, own, new Map([[item.idx, .39]]), share * 1.13);
      assert.equal(quote(.39, share), price(w, AUR, s, item));
      book.add(s, bd.type, 1);
      assert.equal(quote(.39, share), price(w, AUR, s, item));
    }
  }
});

test('queued expansions scale both sides of production on existing levels, only within their state', () => {
  const { w, ctx } = mk(), type = 'toolworks';
  const bd = w.buildings.find(b => b.type === type), state = bd.state, n = w.states.nation[state];
  bd.levels = 2;
  w.sites = [];
  w.fiscal.queue = [];
  const book = makeBook(ctx, n), r = inv.levelRecipe(w, AUR, type, state);
  const other = w.states.nation.findIndex((owner, i) => owner === n && i !== state);
  assert.ok(other >= 0);
  const away = book.marginal(other, type);
  const close = (x, y) => assert.ok(Math.abs(x - y) < 1e-8, x + ' vs ' + y);
  close(book.marginal(state, type), 1.04);
  book.add(state, type, 3);
  const delta = 5 * 1.04 - 2 * 1.01, o = r.outputs[0], input = r.inputs[0];
  close(book.qs[o.item.idx], delta * inv.outPerUnit(w, AUR, state, r, o));
  close(book.qb[input.item.idx], delta * input.perCap);
  assert.equal(book.levels(state, type), 5);
  close(book.marginal(state, type), 1.10);
  assert.equal(book.marginal(other, type), away);
  assert.equal(bd.levels, 2);
});

test('queued levels of a scarce good lower the next level\'s forecast in that state and in the others', () => {
  const { w, ctx } = mk();
  const f = scarce(w, ctx, 10);
  const at = (s) => inv.candidates(ctx, f.n).find((c) => c.type === f.type && c.state === s).perUnit;
  const [a, b] = f.states, before = [at(a).bal, at(b).bal], retBefore = at(a).ret;
  const had = queuedNote(ctx, f.n, f.type)[0]?.levels ?? 0;   // a settled start carries the run's sites under way
  levels(w, f.n, f.type, a, 6);   // 6 queued + the candidate = 7 of the 10 wanted: price factor falls
  const mid = [at(a).bal, at(b).bal];
  levels(w, f.n, f.type, a, 6);   // 13 > 10 wanted: below today's
  const late = [at(a).bal, at(b).bal];
  for (let i = 0; i < 2; i++) assert.ok(mid[i] < before[i] && late[i] < mid[i], `state ${i}: ${before[i]} > ${mid[i]} > ${late[i]}`);
  assert.ok(at(a).ret < retBefore);
  assert.deepEqual(queuedNote(ctx, f.n, f.type), [{ type: f.type, levels: had + 12 }]);
});

test('plan() stops starting levels of a scarce good once the forecast return falls below the hurdle', () => {
  const started = (want) => {
    const { w, ctx } = mk();
    // With scale, the largest incumbent can clear the hurdle alone. Tune
    // the second opportunity so the wide market really can fund several.
    const f = scarce(w, ctx, want, 1);
    if (want > 100) assert.ok(inv.candidates(ctx, f.n).filter(c =>
      c.type === f.type && !inv.placeHold(c)).length >= 2);
    // Isolate the loan hurdle the fixture is calibrated against.
    w.nations.ownersCash[f.n] = 0;
    w.banks.room[f.n] = 1e12;
    // construction for every passing project (the site limit, 1 + 0.05 x weekly V3 construction, would otherwise fill with better returns first)
    for (const b of w.buildings) if (b.type === 'construction' && w.states.nation[b.state] === f.n) b.capacity *= 20;
    const before = w.sites.length;
    inv.plan(ctx);
    return w.sites.slice(before).filter((x) => x.type === f.type && x.nation === f.n).length;
  };
  const wide = started(1e6), tight = started(1);
  assert.ok(wide >= 2, `with plenty wanted owners start several (${wide})`);
  assert.ok(tight < wide, `a small market fills after fewer levels (${tight} < ${wide})`);
});

test('Build orders given this week count at once: each + lowers the next level\'s balance until it turns red (build panel, as in Victoria 3)', () => {
  const { w, ctx, sim } = mk();
  const f = scarce(w, ctx, 10);
  const id = (s) => AUR.states.rows[s].id, nat = AUR.nations.rows[f.n].id;
  const bal = () => investorView(sim, f.n, f.type).states.find((x) => x.state === id(f.states[1])).bal;
  const seen = [bal()];
  for (let k = 0; k < 8 && seen.at(-1) >= 0; k++) {
    for (let i = 0; i < 4; i++) sim.inbox.push({ kind: 'state_build', nation: nat, args: { type: f.type, state: id(f.states[0]), size: 1 } });
    seen.push(bal());
  }
  assert.ok(pendingOf(sim, f.n).length > 0, 'the orders pass the week\'s own check');
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i] <= seen[i - 1], `balance never rises: ${seen.join(' > ')}`);
  assert.ok(seen[0] > 0 && seen.at(-1) < 0, `turns red: ${seen.join(' > ')}`);
});

test('the book counts the foreign need its routes reach, and new home output replaces net imports before it adds supply (19 Dec 2026)', async () => {
  const { makeBook } = await import('../core/finance/forecast.js');
  const { w, ctx } = mk();
  const nG = w.dims.nGoods, m = w.markets, f = w.flows, g = AUR.goods.index.get('engines'), n = 0, nat = w.states.nation;
  w.sites = []; w.fiscal.queue = [];
  m.sellOrd ??= new Float64Array(w.dims.nStates * nG); m.expWait ??= new Float64Array(w.dims.nStates * nG);   // a market week has run
  for (let s = 0; s < w.dims.nStates; s++) { const i = s * nG + g; m.buyLocal[i] = 0; m.demand[i] = 0; m.fill[i] = 1; f.made[i] = 0; f.shippedIn[i] = 0; f.shippedOut[i] = 0; }
  const own = [], away = [];
  for (let s = 0; s < w.dims.nStates; s++) (nat[s] === n ? own : away).push(s);
  const i0 = own[0] * nG + g;
  // a foreign state wants 12 engines a week and gets a quarter of them: 9 unmet
  const d = away.find((s) => AUR.nations.rows[nat[s]].id !== 'unclaimed'), j = d * nG + g;
  m.buyLocal[j] = 12; m.demand[j] = 12; m.fill[j] = 0.25;
  const need = inv.foreignNeed({ ...w, week: w.week + 0.5 }, AUR, n)[g];   // a fresh week for the cache
  assert.ok(Math.abs(need - 9) < 1e-9, `foreign need ${need}`);
  let b = makeBook({ ...ctx, world: { ...w, week: w.week + 0.5 } }, n);
  assert.ok(Math.abs(b.buy[g] - 9) < 1e-9, 'unmet foreign orders are buy orders');
  // The first live book separates unaffordable orders and exports from local rationing.
  m.localWait = new Float64Array(m.demand.length);
  m.localWait[j] = 2;
  const corrected = makeBook({ ...ctx, world: { ...w, week: w.week + 0.6 } }, n);
  assert.equal(corrected.buy[g], 2, 'only two eligible local units remain unfilled');
  m.localWait[j] = 0;
  m.buyLocal[j] = 0; m.demand[j] = 0; m.fill[j] = 1;
  m.buyLocal[i0] = 30; f.shippedIn[i0] = 30;   // 30 bought at home, all imported
  b = makeBook({ ...ctx, world: { ...w, week: w.week + 0.75 } }, n);
  assert.equal(b.imp[g], 30);
  assert.equal(b.factor(g, 0, 30), 1, 'home output up to the imports leaves the price');
  assert.ok(b.factor(g, 0, 60) < 1, 'beyond the imports it lowers the price');
});
