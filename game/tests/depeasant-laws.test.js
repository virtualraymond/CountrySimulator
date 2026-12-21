import { economyFixture } from './economy-fixture.js';
// Depeasanting, politics / AI / investment / population part (docs DEPEASANTING.md s.5, 7, 8): the Land Reform law group,
// peasant migration, farm levels taking plot land, the investment hurdle gap on land buildings and
// distress emigration (heads and cash conserved). Small direct checks, no long runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { dateOf, makeBuilding } from '../core/state.js';
import { moneyTotal } from '../core/money.js';
import { fullArable } from './fixtures/full-arable.js';
import { refreshLand } from '../core/labour/plots.js';
import { freeArable, plotLevelStaff } from '../core/map/land.js';
import { LG_IDS, NLG, L } from '../core/politics/consts.js';
import { lawInfo, lawRow, writeMirror } from '../core/politics/laws.js';
import * as inv from '../core/finance/investment.js';
import { canMigrate } from '../core/labour/landReform.js';
import { moveLimit } from '../core/pop/migration.js';
import { syncTotals, meta } from '../core/pop/state.js';
import { weekWatch, month as distressMonth, DISTRESS } from '../core/pop/distress.js';
import { solOf } from '../core/people.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const MAPS = new URL('../maps/', import.meta.url);
const { tables: AUR } = await loadTables(SRC);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} vs ${b}`);

// Keep the historical test ID. The current totals include security laws and technologies.
test('Land Reform replaces land_tenure and movement: 19 groups, four steps in order, start holders', () => {
  assert.equal(NLG, 21);
  assert.ok(!LG_IDS.includes('land_tenure') && !LG_IDS.includes('movement'));
  assert.equal(LG_IDS[L.LAND_REFORM], 'land_reform');
  const info = lawInfo(AUR);
  assert.deepEqual(info.rowOf[L.LAND_REFORM].map((i) => info.rows[i].id),
    ['land_reform.serfdom', 'land_reform.tenant_farmers', 'land_reform.commercialized_agriculture', 'land_reform.homesteading']);
  assert.deepEqual(info.rowOf[L.LAND_REFORM].map((i) => info.rows[i].name),
    ['Serfdom', 'Tenant Farmers', 'Commercialized Agriculture', 'Homesteading']);
  assert.ok(AUR.laws.rows.every((r) => r.group !== 'land_tenure' && r.group !== 'movement'));
  // stances: Landowners back Serfdom then Tenant Farmers; Industrialists Commercialized; Rural Folk Homesteading; Intelligentsia oppose Serfdom
  const st = (k, g) => info.rows[info.rowOf[L.LAND_REFORM][k]].stances[g];
  assert.ok(st(0, 'squires') > st(1, 'squires') && st(1, 'squires') > st(2, 'squires') && st(1, 'squires') > st(3, 'squires'));
  assert.ok(st(2, 'millmasters') > st(0, 'millmasters') && st(2, 'millmasters') >= st(3, 'millmasters'));
  assert.ok(st(3, 'grange') > st(0, 'grange') && st(3, 'grange') >= st(2, 'grange'));
  assert.ok(st(0, 'reform_clubs') < 0);
  const holder = {};
  for (const r of AUR.nations.rows) holder[r.id] = r.laws.land_reform;
  const want = { rosrosmark: 'serfdom', joror: 'serfdom', ulith: 'serfdom', roslunsund: 'serfdom',
    ranova: 'serfdom', tirholm: 'serfdom', cascoren: 'tenant_farmers', wensolmark: 'tenant_farmers',
    yorsevholm: 'tenant_farmers', unclaimed: 'homesteading' };
  for (const [id, step] of Object.entries(want)) assert.equal(holder[id], `land_reform.${step}`, id);
  const sim = createSim({ tables: AUR, seed: 'dl', startYear: 1836 });
  const w = sim.world, idx = { serfdom: 0, tenant_farmers: 1, homesteading: 3 };
  for (const [id, step] of Object.entries(want)) {
    const n = AUR.nations.index.get(id);
    assert.equal(w.politics.law[n * NLG + L.LAND_REFORM], idx[step], id);
    assert.equal(w.nations.landReform[n], idx[step], id);
  }
});

test('Land Reform restricts peasant destinations without shrinking the state allowance', () => {
  const { world: w } = createSim({ tables: AUR, seed: 'dl', startYear: 1836 });
  for (let n = 0; n < w.dims.nNations; n++) {
    const s = w.states.nation.indexOf(n);
    if (s < 0) continue;
    const limit = moveLimit(w, s, 10000);
    for (const step of [0, 1, 2, 3]) {
      writeMirror(w, n, L.LAND_REFORM, step);
      assert.equal(moveLimit(w, s, 10000), limit);
      for (const abroad of [false, true]) {
        assert.ok(canMigrate(w, AUR, n, false, abroad));
        assert.equal(canMigrate(w, AUR, n, true, abroad), abroad ? step !== 0 : step >= 2);
      }
    }
  }
});

test('arable land (V3): a farm level takes peasant plot land under every Land Reform law; no room past the arable pool', () => {
  const sim = createSim({ tables: AUR, seed: 'dl', startYear: 1836 });
  const w = sim.world, n = AUR.nations.index.get('yorsevholm'), k = plotLevelStaff(AUR);
  const ctx = { world: w, tables: AUR, scratch: {}, reason() {}, alert() {}, date: dateOf(0, 1836), rng: sim.rng };
  for (const step of [0, 1, 2, 3]) {
    w.nations.landReform[n] = step;
    const c = inv.candidates(ctx, n).find((x) => x.type === 'farm');
    assert.ok(c, `a farm candidate under step ${step}`);
    near(c.place.room, freeArable(w, AUR, c.state));             // the room is the free arable land, the plots' land included
    refreshLand(w, AUR);
    const P0 = w.labour.plotP0[c.state];
    inv.startSite(ctx, { state: c.state, type: 'farm', owner: n, size: 1, cost: 1, equity: 0, loan: 0, bank: -1 });
    refreshLand(w, AUR);
    near(w.labour.plotP0[c.state], P0 - k);                      // a farm level's staff of plot jobs a level
  }
  const TIGHT = fullArable(AUR), w2 = createSim({ tables: TIGHT, seed: 'dl', startYear: 1836 }).world;
  const ctx2 = { world: w2, tables: TIGHT, scratch: {}, reason() {}, alert() {}, date: dateOf(0, 1836), rng: sim.rng };
  for (let s = 0; s < w2.dims.nStates; s++) assert.equal(inv.limitRoom(ctx2, s, 'farm'), 0);
});

test('investment: land buildings and others share one hurdle (no land cut); a new line needs no import', () => {
  const sim = createSim({ tables: AUR, seed: 'dl', startYear: 1836 });
  const w = sim.world, n = AUR.nations.index.get('ulith');
  const ctx = { world: w, tables: AUR, scratch: {}, reason() {}, alert() {}, date: dateOf(0, 1836), rng: sim.rng };
  const cs = inv.candidates(ctx, n);
  const farm = cs.find((c) => c.type === 'farm'), other = cs.find((c) => !inv.LIMIT[c.type] && c.leg === undefined);
  assert.ok(farm && other);
  near(other.perUnit.hurdle, farm.perUnit.hurdle);
  // a new line needs no import: placeHold never answers 'no_imports'
  assert.ok(cs.every((c) => inv.placeHold(c) !== 'no_imports'));
});

test('distress emigration: 8 weeks below Subsistence (V3 SoL 5), up to 0.5% a month scaled by the shortfall; heads and cash conserved', () => {
  const sim = createSim({ tables: T5, tablesHash: 'x', seed: '1', startYear: 1836 });
  const w = sim.world, M = meta(T5), S = (id) => T5.states.index.get(id);
  w.pop.n.fill(0);
  const G = S('t5_a0') * M.nP + M.ha;
  w.pop.n.set([370, 560, 70], G * 3);
  syncTotals(w);
  runWeek(sim);
  w.households.cash[G] = 50000;
  w.households.wl = new Float64Array(w.households.heads.length).fill(99); w.households.wl[G] = 3;   // sol 3 < 5 (V3 wealth 5, the Subsistence basket)
  w.pop.ref.handWage = 1;
  const ctx = { tables: T5, world: w, rng: sim.rng, date: dateOf(3, 1836), scratch: {}, reasons: [], reason(r) { this.reasons.push(r); }, alert() {} };
  const mf = 4 * 12 / 52;
  for (let k = 0; k < DISTRESS.WEEKS - 1; k++) weekWatch(ctx);
  assert.equal(distressMonth(ctx, mf), 0, 'seven weeks: nobody leaves');
  weekWatch(ctx);
  const people = () => w.pop.n.reduce((a, b) => a + b, 0), t0 = moneyTotal(w), p0 = people(), cash0 = w.households.cash[G];
  const e0 = w.flows.pop[S('t5_a0') * 8 + 5];
  const [a0, a1, a2] = w.pop.n.slice(G * 3, G * 3 + 3);
  const moved = distressMonth(ctx, mf);
  const f = DISTRESS.RATE * (1 - solOf(w, G) / DISTRESS.SUBSISTENCE) * mf;
  near(moved, f * (a0 + a1 + 0.25 * a2));
  near(p0 - people(), moved);                                      // heads: out of the group, booked as emigrants
  near(w.flows.pop[S('t5_a0') * 8 + 5] - e0, moved);
  const Pp = w.pop, R = M.nR;
  assert.ok(Pp.distress.reduce((a, b) => a + b, 0) > 0);
  near(Pp.distress.reduce((a, b) => a + b, 0), moved);
  near(cash0 - w.households.cash[G], Pp.distressCash.reduce((a, b) => a + b, 0));   // cash: all of it went to the overseas account
  near(moneyTotal(w), t0);
  assert.ok(R > 0 && ctx.reasons.some((r) => r.act === 'distress'));
});
