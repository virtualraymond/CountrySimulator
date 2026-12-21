import { linesOf } from '../core/labour/market.js';
// Expansion returns include remaining demand and the change in income on existing levels.
// The first maker can attract household spending, replace imports and serve unfilled orders.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import { dateOf } from '../core/state.js';
import * as inv from '../core/finance/investment.js';
import { shelfPrice, PRICE } from '../core/market/clearing.js';
import { labourParams } from '../core/labour/params.js';
import { coverOf } from '../core/market/curve.js';
import { recipeOf } from '../core/production.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const { tables: AUR } = await loadTables(SRC);
const mk = () => {
  const sim = createSim({ tables: AUR, seed: 'st', startYear: 1836 });
  const ctx = { world: sim.world, tables: AUR, scratch: {}, reason() {}, alert() {}, date: dateOf(0, 1836), rng: sim.rng };
  return { w: sim.world, ctx };
};
const nT = AUR.buildings.rows.length;
const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} vs ${b}`);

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

test('a type selling none of its output gets no return; before settlement a type selling all of it keeps its full run', () => {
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
  // a building makes only what sells (Raymond, 19 Dec 2026): selling none it makes none, so it earns and costs nothing
  assert.ok(none.ret < none.hurdle && none.exp === 0, `selling none: exp ${none.exp}, ret ${none.ret}`);
  assert.ok(none.rev === 0, 'selling none earns no revenue');
  // and plan() starts no level of it (a settled start carries the run's sites under way: only new ones count)
  const had = (w.sites ?? []).length;
  inv.plan({ ...ctx, date: { ...ctx.date, monthEnd: true } });
  assert.ok(!(w.sites ?? []).slice(had).some((s) => s.type === pick.c.type && w.states.nation[s.state] === pick.n && !s.retool), 'a level of a type that sells nothing was started');
});

for (const mode of ['open', 'queued', 'plan', 'fixed demand']) {
  const completed = mode === 'open';
  test(`iron overtakes timber when four more camps absorb the same buyers (${mode})`, () => {
    const { w, ctx } = mk(), n = 3, m = w.markets, nG = w.dims.nGoods;
    w.sites = []; w.fiscal.queue = [];
    const wood = AUR.goods.index.get('timber'), iron = AUR.goods.index.get('iron');
    const camps = w.buildings.filter(b => b.type === 'timbercamp' && w.states.nation[b.state] === n);
    assert.equal(camps.length, 6);
    const L = w.dims.nNations * nT, I = w.invest;
    I.stRev = new Float64Array(L).fill(100);
    I.stMade = I.stRev.slice();
    I.stSeen = new Uint8Array(L).fill(1);
    m.sellOrd = new Float64Array(m.pe.length);
    m.localWanted = new Float64Array(m.pe.length);
    m.localWait = new Float64Array(m.pe.length);
    // Both mills and mines consume tools. Hold their price at the shortage
    // cap so queued mills cannot change the return on existing mine levels.
    m.localWanted[camps[0].state * nG + AUR.goods.index.get('tools')] = 1e6;
    // Six sawmills make 360 timber against 540 orders. Buyers still want much more iron.
    for (const b of camps) {
      b.capacity = b.levels = b.built = b.run = 1;
      // A settled camp can be waiting for buyers with very few workers.
      // The experiment assumes a fully staffed level selling sixty units.
      b.emp = linesOf(AUR,labourParams(AUR),b).map(line=>line.perCap);
      b.soldAvg = { timber: 60 };
      b.held.timber = 60 * coverOf(AUR, wood);
      const i = b.state * nG;
      m.pe[i + wood] = 1.3 * m.base[i + wood];
      m.pe[i + iron] = 1.4 * m.base[i + iron];
      w.flows.made[i + wood] = m.sellOrd[i + wood] = 60;
      m.localWanted[i + wood] = 90;
      m.localWait[i + wood] = 30;
      m.localWanted[i + iron] = 300;
      m.localWait[i + iron] = 300;
    }
    for (const b of w.buildings) {
      if (b.type !== 'ironmine' || w.states.nation[b.state] !== n) continue;
      // Hold installed mine capacity constant across opening-map revisions.
      // The comparison requires a viable alternative with actual deposit room.
      b.capacity = b.levels = b.built = b.run = 1;
      b.emp = linesOf(AUR,labourParams(AUR),b).map(line=>line.perCap);
      const i = b.state * nG + iron;
      w.flows.made[i] = m.sellOrd[i] = 40 * b.capacity;
      m.localWait[i] -= w.flows.made[i];
    }
    const rank = () => {
      const cs = inv.candidates(ctx, n);
      const camp = cs.find(c => c.type === 'timbercamp' && c.place.room >= 1);
      const mine = cs.find(c => c.type === 'ironmine' && !inv.placeHold(c));
      assert.ok(camp && mine && mine.perUnit.ret > mine.perUnit.hurdle);
      return { camp, mine, run: camp.detail().at.run };
    };
    const before = rank();
    assert.equal(inv.placeHold(before.camp), null);
    assert.ok(before.camp.perUnit.ret > before.mine.perUnit.ret && before.run > 0);
    if (mode === 'fixed demand') {
      // Repeatedly offer both opportunities after each commitment. No elapsed
      // time, cash or site limit can terminate this controlled comparison.
      const pair = [before.camp, before.mine], picks = [];
      while (picks.length < 100) {
        const best = pair.filter(c => c.perUnit.ret > c.perUnit.hurdle)
          .sort((a, b) => b.perUnit.ret - a.perUnit.ret)[0];
        if (!best) break;
        picks.push(best.type);
        best.book.add(best.state, best.type, 1);
        for (const c of pair) c.reprice();
      }
      assert.equal(picks[0], 'timbercamp');
      assert.ok(picks.includes('ironmine'));
      assert.ok(picks.length < 100 && pair.every(c => c.perUnit.ret <= c.perUnit.hurdle));
      for (const c of pair) {
        const ret = c.perUnit.ret;
        c.reprice();
        near(c.perUnit.ret, ret);
      }
      return;
    }
    if (mode === 'plan') {
      // Iron leads on value per worker. Give timber a real shortage in one
      // state so the first camp fills it and removes its priority bonus.
      m.band = new Int8Array(m.pe.length);
      m.useWait = new Float64Array(m.pe.length);
      const i = before.camp.state * nG + wood;
      m.band[i] = 1;
      m.useWait[i] = 1;
      // Leave money and slots for either industry. The ranking must switch
      // during actual commitments, before any new camp can start producing.
      w.nations.ownersCash[n] = 1e9;
      for (const b of w.buildings) if (b.type === 'construction' && w.states.nation[b.state] === n) b.capacity *= 15;
      inv.plan({ ...ctx, date: { ...ctx.date, monthEnd: true } });
      const starts = w.sites.filter(x => x.nation === n && !x.retool).map(x => x.type);
      const firstMine = starts.indexOf('ironmine');
      assert.ok(firstMine > 0 && firstMine < camps.length, starts.join(', '));
      assert.ok(starts.slice(0, firstMine).every(t => t === 'timbercamp'));
      return;
    }
    const expansion = camps.find(b => b.state === 18);
    if (completed) {
      expansion.capacity = expansion.levels = expansion.built = 5;
      // At least 600 potential, only 540 made and sold. Prices and realized sell-through stay high.
      for (const b of camps) {
        const i = b.state * nG + wood;
        b.run = 0.9;
        w.flows.made[i] = m.sellOrd[i] = 54 * b.capacity;
        b.soldAvg.timber = w.flows.made[i];
        b.held.timber = b.soldAvg.timber * coverOf(AUR, wood);
        m.localWait[i] = 0;
        if (b === expansion) w.flows.shippedOut[i] = 180;
        else w.flows.shippedIn[i] = 36;
      }
    } else {
      ctx.pending = [{ state: expansion.state, type: expansion.type, size: 4 }];
    }
    const after = rank();
    assert.ok(after.run < before.run, `timber run ${before.run} -> ${after.run}`);
    assert.ok(after.camp.perUnit.ret < after.mine.perUnit.ret);
    near(after.mine.perUnit.ret, before.mine.perUnit.ret);
    if (completed) {
      // Existing crews can resume enough production to meet 36 further orders.
      const i = expansion.state * nG + wood;
      m.localWanted[i] += 36;
      m.localWait[i] += 36;
      near(rank().run, 0);
      // The same orders count if the incumbents now plan to run flat out.
      for (const b of camps) b.soldAvg = {};
      assert.ok(rank().run > 0);
      for (const b of camps) b.soldAvg.timber = w.flows.made[b.state * nG + wood];
    }
    // New buyers can still make another camp worthwhile without any change in price.
    for (const b of camps) {
      const i = b.state * nG + wood;
      m.localWanted[i] += 90;
      m.localWait[i] += 90;
    }
    const rebound = rank();
    assert.ok(rebound.run > after.run && rebound.camp.perUnit.ret > rebound.mine.perUnit.ret);
  });
}

test('first-maker household orders follow local expected prices independently of offered output', () => {
  const { w, ctx } = mk(), n = w.states.nation[0], N = labourParams(AUR).needs;
  const m = w.markets, r = recipeOf(AUR, { type: 'cannery' }), o = r.outputs[0], g = o.item.idx;
  w.households.needSpend = new Float64Array(w.dims.nStates * N.nN);
  w.households.needSpend[N.staple] = 100;
  m.sellOrd = new Float64Array(m.pe.length);
  m.base = new Float64Array(m.pe.length).fill(1);
  m.pe = m.base.slice();
  const orders = () => inv.nationDemand(ctx, n);
  const before = orders(), money = before.target[g];
  assert.ok(money > 0 && money < 100);
  m.sellOrd[g] = 1e6;
  near(orders().target[g], money);
  const queued = { qs: new Float64Array(w.dims.nGoods) };
  queued.qs[g] = 1000;
  const added = book => inv.newOrders(ctx, orders(), 0, r, o, book, () => 1).add;
  near(added(null), money);
  near(added(queued), money);
  m.pe[g] = 0.5;
  near(orders().target[g], 200 * money / (100 + money));
  m.pe[g] = 0;
  near(orders().target[g], money);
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


test('a new good is credited the households\' spending on it, not that spending at today\'s price re-priced at the forecast floor', () => {
  const { w, ctx } = mk();
  const LP = labourParams(AUR), nG = w.dims.nGoods, nP = LP.nP;
  const nd = LP.needs.list[LP.needs.staple], grain = nd.items[0].idx, gro = AUR.goods.index.get('groceries');
  w.households.buyG ??= new Float64Array(w.households.cash.length * nG);
  w.markets.sellOrd ??= new Float64Array(w.dims.nStates * nG);
  for (let s = 0; s < w.dims.nStates; s++) { w.households.buyG[(s * nP) * nG + grain] = 10; w.markets.sellOrd[s * nG + grain] = 1000; w.markets.sellOrd[s * nG + gro] = 0; }
  const r = recipeOf(AUR, { type: 'cannery' }), o = r.outputs[0], s = 0, n = w.states.nation[s];
  const D = inv.nationDemand(ctx, n), q = inv.outPerUnit(w, AUR, s, r, o);
  // the money: a share of staple spending fixed at expected prices; at any agreed price p, units x p = that money (plus unfilled orders x p)
  const money = inv.newOrders(ctx, D, s, r, o, null, () => 1).st * q * 1 - D.wait[gro];
  assert.ok(money > 0 && money < q, `money ${money}`);
  for (const c of [0.4, 0.8, 1.2]) {
    const d = inv.newOrders(ctx, D, s, r, o, null, () => c);
    near(d.st * q * c, Math.min(q * c, money + D.wait[gro] * c), 1e-6);
    near(d.add * c, money - D.gSpend[gro], 1e-6);   // the new orders it puts in the book
  }
  // a price that falls as orders fall (the forecast): solved where the price and the orders agree
  const b0 = w.markets.base[s * nG + gro], pr = (u) => Math.max(0.25 * b0, Math.min(1.75 * b0, b0 * u / q));
  const d = inv.newOrders(ctx, D, s, r, o, null, pr), p = pr(d.add);
  near(d.st * q * p, Math.min(q * p, money + D.wait[gro] * p), 1e-4);
});


test('a first maker takes the orders its nation now fills by imports, and pays inputs and wages only for what it makes (19 Dec 2026)', () => {
  const { w, ctx } = mk();
  const nG = w.dims.nGoods;
  w.markets.sellOrd ??= new Float64Array(w.dims.nStates * nG);   // a market week has run
  w.markets.bldWait ??= new Float64Array(w.dims.nStates * nG);
  // a nation with no level of a type whose output households do not buy
  let pick = null;
  for (let n = 0; n < w.dims.nNations && !pick; n++) {
    for (const c of inv.candidates(ctx, n)) {
      if (c.leg || !c.whole || !c.place.newLine) continue;
      const r = inv.levelRecipe(w, AUR, c.type, c.state), o = r?.outputs[0];
      if (!o || o.item.kind !== 'good' || r.outputs.length !== 1) continue;
      const D = inv.nationDemand(ctx, n);
      if (D.gSpend[o.item.idx] > 0 || D.wait[o.item.idx] > 0) continue;
      pick = { n, c, r, o, g: o.item.idx }; break;
    }
  }
  assert.ok(pick, 'no first maker of a good households do not buy');
  const { n, r, o, g } = pick, s = pick.c.state, q = inv.outPerUnit(w, AUR, s, r, o);
  const val = () => inv.candidates(ctx, n).find((x) => x.type === pick.c.type && x.state === s).detail().now;
  const nothing = val();
  near(nothing.run, 0, 1e-12); near(nothing.bal, 0, 1e-9);   // nobody buys: it would make, buy and pay nothing
  w.flows.shippedIn[s * nG + g] = q / 2;   // half a level's output imported a week
  const D = inv.nationDemand(ctx, n);
  near(inv.newOrders(ctx, D, s, r, o).st, 0.5, 1e-9);
  const half = val();
  near(half.run, 0.5, 1e-9);
  near(half.in.reduce((a, x) => a + x.qty, 0), 0.5 * [...r.inputs, ...r.runGoods].reduce((a, x) => a + x.perCap, 0), 1e-9);
  near(half.staff.reduce((a, x) => a + x.n, 0), 0.5 * r.staff.reduce((a, x) => a + x.perCap, 0), 1e-9);
});

test('a purchase counts once across needs even when both baskets contain meat', () => {
  const { w, ctx } = mk(), n = w.states.nation[0], N = labourParams(AUR).needs;
  const meat = AUR.goods.index.get('meat');
  const uses = N.list.flatMap((nd,j) => nd.items.some(it => it.kind === 'good' && it.idx === meat) ? [j] : []);
  assert.ok(uses.length >= 2);
  const H = w.households;
  H.buyG = new Float64Array(H.cash.length * w.dims.nGoods);
  H.buyG[meat] = 100;
  const sum = () => inv.nationDemand(ctx, n).spend.reduce((a, b) => a + b, 0);
  near(sum(), 100);
  H.needSpend = new Float64Array(w.dims.nStates * N.nN);
  H.needSpend[uses[0]] = 65; H.needSpend[uses[1]] = 35;
  const D = inv.nationDemand(ctx, n);
  near(sum(), 100); near(D.spend[uses[0]], 65); near(D.spend[uses[1]], 35);
});

test('local input availability excludes exports and buyers unable to pay', () => {
  const { w, ctx } = mk(), m = w.markets, invState = w.invest;
  m.localWanted = new Float64Array(m.demand.length);
  m.localWait = new Float64Array(m.demand.length);
  m.fill.fill(0.1); invState.fillAcc.fill(0);
  m.localWanted[0] = 10; m.localWanted[1] = 10; m.localWait[1] = 4;
  inv.recordProfits(ctx);
  near(invState.fillAcc[0], 1); near(invState.fillAcc[1], 0.6); near(invState.fillAcc[2], 1);
});
