// Depeasanting, politics / AI / investment / population part (docs DEPEASANTING.md s.5, 7, 8): the Land Reform law group,
// the migration out-limit mapped from it, enclosure taking plot land, the investment hurdle gap on land buildings and
// distress emigration (heads and cash conserved). Small direct checks, no long runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { dateOf, makeBuilding } from '../core/state.js';
import { moneyTotal } from '../core/money.js';
import { LG_IDS, NLG, L, MOVEMENT_OF } from '../core/politics/consts.js';
import { lawInfo, lawRow, writeMirror } from '../core/politics/laws.js';
import * as inv from '../core/finance/investment.js';
import { POP } from '../core/pop/params.js';
import { syncTotals, meta } from '../core/pop/state.js';
import { weekWatch, month as distressMonth, DISTRESS } from '../core/pop/distress.js';
import { solOf } from '../core/people.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const MAPS = new URL('../maps/', import.meta.url);
const { tables: AUR } = await loadTables(SRC);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), new URL('test5/', MAPS)]);
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} vs ${b}`);

test('Land Reform replaces land_tenure and movement: 16 groups, four steps in order, start holders', () => {
  assert.equal(NLG, 16);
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
  const want = { rosrosmark: 'serfdom', joror: 'serfdom', cascoren: 'homesteading', unclaimed: 'homesteading',
    ulith: 'tenant_farmers', roslunsund: 'tenant_farmers', wensolmark: 'tenant_farmers', ranova: 'tenant_farmers', tirholm: 'tenant_farmers',
    yorsevholm: 'tenant_farmers' };
  for (const [id, step] of Object.entries(want)) assert.equal(holder[id], `land_reform.${step}`, id);
  const sim = createSim({ tables: AUR, seed: 'dl', startYear: 1836 });
  const w = sim.world, idx = { serfdom: 0, tenant_farmers: 1, homesteading: 3 };
  for (const [id, step] of Object.entries(want)) {
    const n = AUR.nations.index.get(id);
    assert.equal(w.politics.law[n * NLG + L.LAND_REFORM], idx[step], id);
    assert.equal(w.nations.landReform[n], idx[step], id);
  }
});

test('migration out-limit maps from Land Reform: Serfdom tied (x0.25), Tenant Farmers passports (x0.5), the rest free (x1)', () => {
  assert.deepEqual([...MOVEMENT_OF], [0, 1, 2, 2]);
  const sim = createSim({ tables: AUR, seed: 'dl', startYear: 1836 });
  const w = sim.world, n = AUR.nations.index.get('ulith');
  const out = [];
  for (const step of [0, 1, 2, 3]) { writeMirror(w, n, L.LAND_REFORM, step); out.push(POP.LAW_OUT[w.nations.movement[n]]); }
  assert.deepEqual(out, [0.25, 0.5, 1, 1]);
});

test('enclosure: under Commercialized Agriculture a farm level past the free slots takes 2 x its staff from plotP0, never below 0', () => {
  // the start leaves half the arable slots free: this map has them full
  const TIGHT = ((T) => ({ ...T, states: { ...T.states, rows: T.states.rows.map((r) => ({ ...r, slots: { ...r.slots, arable: Math.floor((r.slots?.arable ?? 0) / 2) } })) } }))(AUR);
  const sim = createSim({ tables: TIGHT, seed: 'dl', startYear: 1836 });
  const w = sim.world, n = AUR.nations.index.get('yorsevholm');   // a state of full slots with plot land
  const ctx = { world: w, tables: TIGHT, scratch: {}, reason() {}, alert() {}, date: dateOf(0, 1836), rng: sim.rng };
  const farms = () => inv.candidates(ctx, n).filter((c) => c.type === 'farm' && c.place.enclose);
  w.nations.landReform[n] = 1;                                    // Tenant Farmers: no enclosure
  assert.equal(farms().length, 0);
  w.nations.landReform[n] = 2;
  const c = farms().find((x) => x.place.enclose.slotRoom < 1 && w.labour.plotP0[x.state] > 0);
  assert.ok(c, 'a state with full slots and plot land');
  const { landPerLevel } = c.place.enclose, P0 = w.labour.plotP0[c.state];
  assert.ok(c.place.room >= 1, 'room counts the levels the plots could give up');
  inv.startSite(ctx, { state: c.state, type: 'farm', owner: n, size: 1, cost: 1, equity: 0, loan: 0, bank: -1, enclose: c.place.enclose });
  near(w.labour.plotP0[c.state], Math.max(0, P0 - landPerLevel));
  assert.equal(w.sites.at(-1).enclosed, Math.min(P0, landPerLevel));
  w.labour.plotP0[c.state] = landPerLevel / 4;                    // a quarter of a level of land left: the cut stops at 0
  inv.startSite(ctx, { state: c.state, type: 'farm', owner: n, size: 1, cost: 1, equity: 0, loan: 0, bank: -1, enclose: c.place.enclose });
  assert.equal(w.labour.plotP0[c.state], 0);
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

test('distress emigration: 8 weeks below Subsistence, up to 0.5% a month scaled by the shortfall; heads and cash conserved', () => {
  const sim = createSim({ tables: T5, tablesHash: 'x', seed: '1', startYear: 1836 });
  const w = sim.world, M = meta(T5), S = (id) => T5.states.index.get(id);
  w.pop.n.fill(0);
  const G = S('t5_a0') * M.nP + M.ha;
  w.pop.n.set([370, 560, 70], G * 3);
  syncTotals(w);
  runWeek(sim);
  w.households.cash[G] = 50000;
  w.households.wl = new Float64Array(w.households.heads.length).fill(99); w.households.wl[G] = 10;   // sol 10 < 24.75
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
