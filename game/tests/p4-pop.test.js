import { economyFixture } from './economy-fixture.js';
// P4-population (specs/P4-population.md s.13): the formulas of births, deaths, famine, moves, cities, migration cost,
// emigrant payments, the people ledger checks and a save round trip. One-year checks live in scenarios/p4_*.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { dateOf, hashWorld, makeBuilding } from '../core/state.js';
import { HOLDER, moneyTotal } from '../core/money.js';
import { HOOKS } from '../core/hooks.js';
import { v3Birth, v3Mortality, famineWeek, month as vitalMonth } from '../core/pop/vital.js';
import { read } from '../core/pop/inputs.js';
import { update as cityUpdate } from '../core/pop/city.js';
import { moveGroup, familyTake } from '../core/pop/move.js';
import { landWeeks, moveCost, chain, UNREACHABLE } from '../core/pop/migration.js';
import { emigrate, regionProspects, landBonus } from '../core/pop/abroad.js';
import { syncTotals, meta } from '../core/pop/state.js';
import { peopleCheck, peopleOkCheck } from '../core/pop/checks.js';
import { slotsOf, MAX_SLOTS, month as profMonth } from '../core/pop/professions.js';
import { makeEnvelope, serialiseSave, parseSave, openEnvelope } from '../saves/envelope.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
const S = (id) => T5.states.index.get(id);
const M = meta(T5);
const g = (s, p) => S(s) * M.nP + M[p];

function fresh(groups = {}) {
  const sim = createSim({ tables: T5, tablesHash: 'x', seed: '1', startYear: 1836 });
  const w = sim.world;
  w.pop.n.fill(0);
  for (const [k, v] of Object.entries(groups)) { const [s, p] = k.split(':'); w.pop.n.set(v, (S(s) * M.nP + M.ids.indexOf(p)) * 3); }
  syncTotals(w);
  return sim;
}
function ctxOf(sim, week = 3) {
  const reasons = [], alerts = [];
  return { tables: sim.tables, world: sim.world, rng: sim.rng, date: dateOf(week, 1836), scratch: {}, reasons, alerts,
    reason(r) { reasons.push(r); }, alert(a) { alerts.push(a); } };
}
const MF4 = 4 * 12 / 52;

// Victoria 3 "Pop Growth Constants" (common/defines/00_defines.txt): births 0.0045 a month (54 per thousand a year) up to SoL 10,
// falling to 0.0006 at SoL 25; mortality 0.0055 at SoL 0, 0.0045 at SoL 5, 0.35 x the birthrate at SoL 15, 0.00045 from SoL 25.
test('factors: v3Birth / v3Mortality follow V3 base birthrate and mortality by standard of living', () => {
  const B15 = 0.0045 + 5 * (0.0006 - 0.0045) / 15, M15 = 0.35 * B15;      // birthrate at SoL 15 (linear 10 -> 25), mortality there
  for (const s of [0, 5, 10]) near(v3Birth(s), 0.0045);
  near(v3Birth(15), B15); near(v3Birth(17.5), 0.0045 + 7.5 * (0.0006 - 0.0045) / 15); near(v3Birth(25), 0.0006); near(v3Birth(60), 0.0006);
  near(v3Birth(10) * 12000, 54);                                          // 54 per thousand a year
  near(v3Mortality(0), 0.0055); near(v3Mortality(2.5), 0.005); near(v3Mortality(5), 0.0045);
  near(v3Mortality(10), (0.0045 + M15) / 2); near(v3Mortality(15), M15);
  near(v3Mortality(20), (M15 + 0.00045) / 2); near(v3Mortality(25), 0.00045); near(v3Mortality(99), 0.00045);
  for (let s = 0; s < 30; s += 0.5) assert.ok(v3Mortality(s + 0.5) <= v3Mortality(s) && v3Birth(s + 0.5) <= v3Birth(s), `non-increasing at ${s}`);
});

test('vital: one 4-week month of births, deaths and ageing (s.5.2-5.5; V3 rates at SoL 30: births 0.0006, deaths 0.00045 a month)', () => {
  const sim = fresh({ 't5_a2:farmers': [370, 560, 70] });
  const w = sim.world;
  w.pop.pin = { fed: { '*': 1 }, sol: { '*': 30 }, lit: { '*': 0.15 }, cityShare: { '*': 0 } };
  const ctx = ctxOf(sim);
  const I = read(ctx);
  const C = cityUpdate(ctx, I, MF4);
  vitalMonth(ctx, I, C, MF4);
  const k = MF4 / 12, B = 0.0006 * 12000 * (1 - 0.25 * 0.15), Dr = 0.00045 * 12000;   // per thousand a year
  const births = B / 1000 * 1000 * k;
  const d = [1.5 * Dr / 1000 * 370 * k, 0.4 * Dr / 1000 * 560 * k, 3.1 * Dr / 1000 * 70 * k];
  const fl = w.flows.pop, s = S('t5_a2');
  near(fl[s * 8 + 0], births); near(fl[s * 8 + 1], d[0] + d[1] + d[2]);
  const c1 = 370 - d[0], w1 = 560 - d[1], o1 = 70 - d[2];
  const up1 = 0.049 * c1 * k, up2 = 0.013 * w1 * k;
  const o = g('t5_a2', 'fm') * 3;
  near(w.pop.n[o], c1 - up1 + births); near(w.pop.n[o + 1], w1 + up1 - up2); near(w.pop.n[o + 2], o1 + up2);
  syncTotals(w);
  near(w.households.heads[g('t5_a2', 'fm')], w.pop.n[o] + w.pop.n[o + 1] + w.pop.n[o + 2]);
});

test('vital: net cap floor (-4% a year) scales normal deaths; ceiling cuts births', () => {
  const sim = fresh({ 't5_a1:farmers': [370, 560, 70], 't5_b3:farmers': [370, 560, 70] });
  const w = sim.world;
  w.pop.pin = { fed: { t5_a1: 0, t5_b3: 1 }, sol: { t5_a1: 0, t5_b3: 10 }, lit: { '*': 0 }, cityShare: { '*': 0 } };   // a1 sol 0, starving: births 54 x (1 - SEVERE_BIRTH), deaths 66 x (1 + SEVERE_DEATH) a thousand
  w.health = { mort: [0, -0.7], mortW: [0, 0], food: [0, 0] };   // Health System state_mortality_mult -0.7 in b3's nation (x 0.3); b3 at SoL 10: births 54 x 1.10 (frontier) = 59.4 a thousand, deaths 0.00281 x 12000 x 0.3 = 10.1:
  w.pop.freeLand[S('t5_b3')] = 1000;                 //   births - deaths above +3% -> births cut
  const ctx = ctxOf(sim);
  const I = read(ctx);
  vitalMonth(ctx, I, cityUpdate(ctx, I, MF4), MF4);
  const fl = w.flows.pop, k = MF4 / 12;
  const s1 = S('t5_a1'), s0 = S('t5_b3');
  near(fl[s1 * 8] - fl[s1 * 8 + 1], -0.04 * 1000 * k);
  near(fl[s0 * 8] - fl[s0 * 8 + 1], 0.03 * 1000 * k);
  near(w.pop.dRate[g('t5_b3', 'fm')], 12000 * (0.0045 + 0.5 * (0.35 * (0.0045 + 5 * (0.0006 - 0.0045) / 15) - 0.0045)) * 0.3);
});

test('famine (V3): a state flips on when 35% of its people starve and 15% severely, off the week it does not (s.5.4)', () => {
  const sim = fresh({ 't5_a0:hands': [0, 100, 0] });
  const w = sim.world, ctx = ctxOf(sim), s = S('t5_a0'), G = g('t5_a0', 'ha');
  syncTotals(w);
  w.households.fE[G] = 0.3;                          // starving, not severe: no famine
  famineWeek(ctx);
  assert.equal(w.pop.famState[s], 0);
  w.households.fE[G] = 0.1;                          // severe: the whole state is in famine at once, no counters
  famineWeek(ctx);
  assert.equal(w.pop.famState[s], 1);
  assert.equal(ctx.alerts.filter((a) => a.kind === 'famine').length, 1);
  famineWeek(ctx);
  assert.equal(ctx.alerts.filter((a) => a.kind === 'famine').length, 1, 'one alert, when it turns on');
  w.households.fE[G] = 0.5;
  famineWeek(ctx);
  assert.equal(w.pop.famState[s], 0);
  assert.deepEqual(ctx.reasons.map((r) => r.act), ['famine', 'fed']);
});

test('moveGroup: cash per head, literacy and E head-weighted, flows in / out, payAcross between nations', () => {
  const sim = fresh({ 't5_a1:hands': [370, 560, 70], 't5_a2:hands': [0, 100, 0], 't5_b3:hands': [0, 0, 0] });
  runWeek(sim);                                       // overseas purses and the week's flows exist
  const w = sim.world, ctx = ctxOf(sim, 1);
  w.flows.pop.fill(0);
  const a1 = g('t5_a1', 'ha'), a2 = g('t5_a2', 'ha'), b3 = g('t5_b3', 'ha');
  w.households.cash[a1] = 50000; w.households.cash[a2] = 0; w.households.cash[b3] = 0;
  w.pop.lit[a1] = 0.5; w.pop.lit[a2] = 0.1; w.pop.E[a1] = 20; w.pop.E[a2] = 10;
  const take = familyTake(w, a1, 56);
  near(take[0], 37); near(take[1], 56); near(take[2], 0.25 * 0.1 * 70);
  const N0 = 1000, Mv = take[0] + take[1] + take[2];
  const total0 = moneyTotal(w);
  moveGroup(ctx, a1, a2, take);
  near(w.households.cash[a2], 50 * Mv);
  near(w.households.cash[a1] / (N0 - Mv), 50);
  near(w.pop.lit[a2], (0.1 * 100 + 0.5 * (56 + 1.75)) / (100 + 57.75));
  near(w.pop.lit[a1], 0.5);
  near(w.pop.E[a2], (10 * 100 + 20 * Mv) / (100 + Mv));
  const sa1 = S('t5_a1'), sa2 = S('t5_a2');
  near(w.flows.pop[sa1 * 8 + 4], Mv); near(w.flows.pop[sa2 * 8 + 3], Mv);
  near(moneyTotal(w), total0);
  // literate-only rule: movers literate 1, the source's literacy falls
  moveGroup(ctx, a1, g('t5_a1', 'me'), [0, 10, 0], { litOne: true });
  near(w.pop.lit[g('t5_a1', 'me')], 1);
  near(w.pop.lit[a1], (0.5 * (560 - 56 + 70 - 1.75) - 10) / (560 - 56 + 70 - 1.75 - 10));
  // across a border: payAcross (fee to the payer nation's owners), gold total unchanged
  const t0 = moneyTotal(w), cashA = w.households.cash[a2];
  moveGroup(ctx, a2, b3, [0, 50, 0]);
  near(moneyTotal(w), t0);
  near(w.households.cash[b3], cashA * 50 / (100 + Mv) * (1 - 0.005));
});

test('city: pressure worked example (Pr 280, H 154, fed 1, cover 0, traffic 15 -> 42; hungry 69.5) and rent cap hook', () => {
  const sim = fresh({ 't5_a1:hands': [0, 280, 0] });
  const w = sim.world;
  w.pop.pin = { places: { t5_a1: 154 }, housed: { t5_a1: 280 }, fed: { '*': 1 }, traffic: { '*': 15 } };
  let ctx = ctxOf(sim), I = read(ctx);
  cityUpdate(ctx, I, MF4);
  const s = S('t5_a1');
  near(w.pop.crowd[s], 0.5 * 280 / 154); near(w.pop.pressure[s], 60 * (0.5 * 280 / 154) * 0.5 + 15);
  assert.equal(Math.round(w.pop.pressure[s]), 42);
  w.pop.pin.fed = { '*': 0 };
  ctx = ctxOf(sim); I = read(ctx);
  cityUpdate(ctx, I, MF4);
  near(w.pop.pressure[s], 60 * (0.5 * 280 / 154) + 15);
  assert.ok(Math.abs(w.pop.pressure[s] - 69.5) < 0.1);
  // slums bottom-up: housed 100 of 280 -> 180 hands in slums; Rent controls: cap = 1.2 x rent memory
  w.pop.pin = { places: { t5_a1: 154 }, housed: { t5_a1: 100 }, fed: { '*': 1 }, rent: { '*': 2 } };
  w.nations.housing[w.states.nation[s]] = 2;
  ctx = ctxOf(sim); I = read(ctx); I.first = true;
  cityUpdate(ctx, I, MF4);
  near(w.pop.slum[g('t5_a1', 'ha')], 180);
  near(w.pop.rentCap[s], 2.4);
  near(HOOKS.rentCap(w, s), 2.4);
});

test('migration paths stop at eight legs in either direction and reset for each source', () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({ id: String(i), nation: 'a' }));
  const states = { rows, index: new Map(rows.map((s, i) => [s.id, i])) };
  const legs = { rows: rows.slice(1).map((s, i) => ({ id: 'l' + i, from: String(i), to: s.id, modes: ['road'] })) };
  const times = landWeeks({ dims: { nStates: 10 } }, { states, legs });
  for (let a = 0; a < 10; a++) for (let b = 0; b < 10; b++) {
    const d = Math.abs(a - b);
    assert.equal(times[a * 10 + b], d <= 8 ? d : UNREACHABLE);
  }
});

test('migration cost: land weeks (<= 8 legs), border 13, land laws do not tax passage, chain', () => {
  const sim = fresh();
  const w = sim.world, LW = landWeeks(w, T5), nS = w.dims.nStates;
  assert.equal(LW[S('t5_a0') * nS + S('t5_a2')], 2);
  assert.equal(LW[S('t5_a0') * nS + S('t5_b4')], 4);
  assert.deepEqual(moveCost(w, S('t5_a2'), S('t5_b3'), LW), { weeks: 14, cross: true, banned: false });
  for (const step of [0, 1, 2, 3]) {
    w.nations.landReform = Int8Array.of(step, 2);
    assert.equal(moveCost(w, S('t5_a0'), S('t5_a1'), LW).weeks, 1);
    assert.deepEqual(moveCost(w, S('t5_a2'), S('t5_b3'), LW), { weeks: 14, cross: true, banned: false });
  }
  near(chain(40, 25, 1000), 40 * (1 - 0.5 * 0.5)); near(chain(40, 500, 1000), 20);
});

test('region prospects and the prairie land bonus (s.8.1)', () => {
  const sim = fresh();
  sim.world.pop.ref.handWage = 1;
  const prairie = M.regions.findIndex((r) => r.id === 'test_east'), realms = M.regions.findIndex((r) => r.id === 'test_west');
  near(regionProspects(sim.world, T5, prairie, M.ha, 1836), 1.4 + 0.5);
  near(regionProspects(sim.world, T5, realms, M.ha, 1868), 1.15 + 0.55 / 2);
  near(regionProspects(sim.world, T5, realms, M.me, 1836), 1.15 * 2.2 / 1.15);
  near(landBonus(M.regions[prairie].prof, 1895), 0.25);
});

test('emigrate: fare to the port (sail: half to the region), savings to the region, money conserved (s.10)', () => {
  const sim = fresh({ 't5_a0:hands': [370, 560, 70] });
  sim.world.buildings.push(makeBuilding(T5, { id: 't5_a0:port', type: 'port', state: S('t5_a0'), capacity: 200 }));
  runWeek(sim);
  const w = sim.world, ctx = ctxOf(sim, 1), G = g('t5_a0', 'ha'), r = M.regions.findIndex((x) => x.id === 'test_east');
  const port = w.buildings.findIndex((b) => b.id === 't5_a0:port');
  w.households.cash[G] = 50000;
  const N = w.households.heads[G], cashHead = 50000 / N;
  const port0 = w.buildings[port].cash, purse0 = w.continent.overseas.purse[r], t0 = moneyTotal(w);
  const fare = 6 * 1.0 * 12 / 52;
  const e = { kind: 'emig', s: S('t5_a0'), p: M.ha, g: G, r, t: S('t5_a0'), steam: false, fare, n: 0 };
  const Mv = emigrate(ctx, e, [3.7, 5.6, 0.175]);
  near(Mv, 9.475);
  near(w.buildings[port].cash - port0, 0.5 * Mv * fare);
  near(w.continent.overseas.purse[r] - purse0, (0.5 * Mv * fare + Mv * (cashHead - fare)) * (1 - 0.005));
  near(w.households.cash[G], 50000 - Mv * cashHead);
  near(moneyTotal(w), t0);
  near(w.pop.abroad[S('t5_a0') * M.nR + r], Mv);
});

test('professions: gap rates, openings scaled pro rata, servants leave at marriage (s.7 P3, P4, P12)', () => {
  const sim = fresh({ 't5_a1:hands': [0, 1000, 0], 't5_a1:servants': [0, 100, 0] });
  const w = sim.world;
  w.households.cash.fill(0);
  w.pop.pin = { wage: { '*': 0.5, 't5_a1:hands': 1, 't5_a1:operatives': 2 }, lit: { '*': 0 }, jobless: { '*': 0 },
    openings: { '*': 0, 't5_a1:hands': 0.1, 't5_a1:operatives': 1000 } };
  const ctx = ctxOf(sim), I = read(ctx);
  profMonth(ctx, I, MF4);
  const wsv = 0.5 + 0.3 * 1;                           // servants count board: 0.5 + 0.3 x the Laborers' wage 1
  const p3o = 0.02 * 1 * MF4 * 1000;                   // Laborers -> Machinists, gap 2 / 1 - 1
  const p4h = 0.03 * (1 / wsv - 1) * MF4 * 100, p4o = 0.03 * (2 / wsv - 1) * MF4 * 100, p12 = 0.008 * MF4 * 100;
  const k = 0.1 / p4h;                                 // Laborers' openings 0.1 < requests: pro rata
  near(w.pop.n[g('t5_a1', 'ha') * 3 + 1], 1000 - p3o + 0.1 + p12);
  near(w.pop.n[g('t5_a1', 'op') * 3 + 1], p3o + p4o);
  near(w.pop.n[g('t5_a1', 'sv') * 3 + 1], 100 - p4o - p4h * k - p12);
  assert.ok(ctx.reasons.some((r) => r.kind === 'profession' && r.target.id === 'operatives'));
});

test('ledger checks: people (ΔN = flows) and people-ok catch a leak; rule slots fit', () => {
  const sim = fresh({ 't5_a0:hands': [0, 100, 0] });
  const w = sim.world;
  const memo = peopleCheck.begin(w, T5);
  w.pop.n[g('t5_a0', 'ha') * 3 + 1] += 1;
  assert.equal(peopleCheck.end(w, T5, memo).length, 1);
  w.flows.pop[S('t5_a0') * 8 + 0] = 1;                // a birth explains it
  assert.equal(peopleCheck.end(w, T5, memo).length, 0);
  w.pop.n[0] = -1;
  assert.equal(peopleOkCheck.end(w, T5).length, 1);
  assert.ok(slotsOf(T5).length <= MAX_SLOTS);
});

test('init: test model starts everyone in the work age; pop: false leaves the population off', () => {
  const sim = createSim({ tables: T5, tablesHash: 'x', seed: '1', startYear: 1836 });
  const w = sim.world;
  assert.equal(w.pop.on, 1);
  let child = 0, work = 0;
  for (let i = 0; i < w.pop.n.length; i += 3) { child += w.pop.n[i]; work += w.pop.n[i + 1]; }
  assert.equal(child, 0);
  assert.ok(work > 0);
  near(w.pop.lit[0], 0.30);
  const off = createSim({ tables: T5, tablesHash: 'x', seed: '1', startYear: 1836, pop: false });
  assert.equal(off.world.pop.on, 0);
  for (let i = 0; i < 5; i++) runWeek(off);
  assert.equal(off.world.pop.n.reduce((a, b) => a + b, 0), 0);
});

test('save round trip: 6 weeks, save, load, 4 more weeks = the same world', () => {
  const a = createSim({ tables: T5, tablesHash: 'h', seed: '7', startYear: 1836 });
  for (let i = 0; i < 6; i++) runWeek(a);
  const env = parseSave(serialiseSave(makeEnvelope(a)));
  const { sim: b } = openEnvelope(env, { tables: T5, tablesHash: 'h' });
  for (let i = 0; i < 4; i++) { runWeek(a); runWeek(b); }
  assert.equal(hashWorld(b.world), hashWorld(a.world));
  assert.ok(a.world.pop.ref.set === 1);
  void HOLDER;
});
