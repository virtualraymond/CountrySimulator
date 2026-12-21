import { economyFixture } from './economy-fixture.js';
// P6-research (specs/P6-research.md s.9): tree totals, gates, the cost formula, point conservation, save round trip.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadTables } from '../data/load.js';
import { hashWorld } from '../core/state.js';
import { createSim, runWeek } from '../core/tick.js';
import { createLedger } from '../core/ledger.js';
import { treeOf, treeTotals, TIER } from '../core/research/tree.js';
import { costOf, aheadOf, AHEAD, rateOf, litPctOf, innovationCap, spreadMult, PRESS_SPREAD, RESEARCH_CHECK } from '../core/research/research.js';
import { NLG, L as LG } from '../core/politics/consts.js';
import { methodOpen, bestMethod, buildingOpen, lawOpen } from '../core/research/gates.js';
import { bookIndex, initBook, noteTrade, prepareRoll, roll } from '../core/trade/book.js';

test('daily trade history matches full roll with late shipments and midweek reload', () => {
  for (const month of [0, 5, 11]) {
    const w = { dims: { nGoods: 5, nNations: 3 } };
    initBook(w);
    const b = w.trade.book;
    for (let i = 0; i < b.ring.length; i++) b.ring[i] = (i % 17) / 11;
    noteTrade(w, 0, 1, 0, 0.31);
    const original = structuredClone(w);
    let restored;
    for (let day = 0; day < 6; day++) {
      prepareRoll(w, month, day);
      if (day === 2) restored = structuredClone(w);
      else if (day > 2) prepareRoll(restored, month, day);
    }
    assert.deepEqual(w, original);
    for (const world of [w, restored, original]) {
      noteTrade(world, 0, 1, 0, 0.7);
      noteTrade(world, 2, 1, 4, 31);
      roll(world, month);
    }
    assert.deepEqual(w, original);
    assert.deepEqual(restored, original);
  }
});
import { makeEnvelope, serialiseSave, parseSave, openEnvelope } from '../saves/envelope.js';

const MAPS = new URL('../maps/', import.meta.url);
const full = await loadTables();                                         // data/tables (techs, methods, buildings, laws)
const t5 = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);
const techRows = JSON.parse(await readFile(new URL('../data/tables/techs.json', import.meta.url), 'utf8')).rows;
const T5 = Object.freeze({ ...t5.tables, techs: Object.freeze({ table: 'techs', rows: techRows, index: new Map(techRows.map((r, i) => [r.id, i])) }) });
const T = (id) => T5.techs.index.get(id);
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} vs ${b}`);

test('Innovation credits each actual week once across 4, 4 and 5 week months', () => {
  const sim = createSim({ tables: T5, tablesHash: 'x', seed: '1', startYear: 1836 });
  const w = sim.world, R = w.research;
  R.auto.fill(0);
  let earned = 0;
  const rates = new Set();
  for (let week = 0; week < 13; week++) {
    R.extraUni[0] = week % 2 ? 0 : 4;
    const memo = RESEARCH_CHECK.begin(w);
    runWeek(sim);
    const rate = rateOf(w, T5, 0).rate;
    rates.add(rate);
    near(R.added[0], rate);
    earned += rate;
    near(R.pool[0], earned);
    assert.deepEqual(RESEARCH_CHECK.end({ ...w, week }, T5, memo), []);
  }
  assert.ok(rates.size > 1);
});

// Keep the historical test ID. The current totals include security laws and technologies.
test('tree: 141 techs (11 V3 political-thought techs and Enclosure added, Academia is S-ED4, 19 Dec 2026), totals per decade and 1,487,500 in all (S-LB3 and P-31 retired 19 Dec 2026; P-16 P-19 P-21 P-27 P-32 P-47 retired, no cost, 18 Dec 2026; P-28 P-37 T-04 retired 19 Dec 2026) (S-AD8 moved from 1888 tier VI to 1866 tier IV, 18 Dec 2026; P-35 retired 18 Dec 2026, tier II, no cost; V3 era costs 10,000 / 12,500 / 15,000, 18 Dec 2026; no cost modifiers since TECH-REWORK)', () => {
  const tr = treeOf(full.tables);
  assert.equal(tr.nT, 145);
  const { total, byDecade } = treeTotals(full.tables);
  assert.equal(total, 1535000);
  assert.deepEqual(byDecade, { 1836: 260000, 1846: 230000, 1856: 220000, 1866: 300000, 1876: 225000, 1888: 300000 });
  assert.deepEqual(tr.warnings, []);
  const P33 = full.tables.techs.index.get('P-33');
  assert.deepEqual([...tr.expTypes[P33]], [full.tables.buildings.index.get('farm')]);
});

test('Ahead of Time Penalty (V3 TECH_AHEAD_OF_TIME_PENALTY_FACTOR 0.25): each unknown earlier-era tech of the branch adds 25% x eras apart; other branches and the same era add nothing', () => {
  const w = createSim({ tables: T5, tablesHash: 'x', seed: '1', startYear: 1836 }).world;
  const tr = treeOf(T5), nT = tr.nT, tech = w.nations.tech, rows = T5.techs.rows;
  const ids = (br, tiers) => rows.map((r, i) => i).filter((i) => tr.real[i] && rows[i].branch === br && tiers.includes(rows[i].tier));
  for (let u = 0; u < nT; u++) tech[u] = tr.era[u] <= 3 ? 1 : 0;          // nation 0 knows every 1836-86 tech
  const p4 = ids('P', ['IV']).find((i) => !tech[i]) ?? ids('P', ['IV'])[0]; tech[p4] = 0;
  const p6 = ids('P', ['VI'])[0], s4 = ids('S', ['IV'])[0];
  const base = (t) => tr.baseCost[t], cost = (t) => costOf(w, T5, 0, t, 1836).cost;
  near(cost(p6), base(p6) * (1 + AHEAD));                                // its one unknown era-3 production tech (p4), one era apart
  const [a, b] = ids('P', ['I', 'II', 'III']); tech[a] = 0; tech[b] = 0;    // two unknown 1836-61 production techs, two eras before VI
  near(cost(p6), base(p6) * (1 + AHEAD * (1 + 2 * 2)));
  near(cost(p4), base(p4) * (1 + AHEAD * 2));                            // one era before IV
  tech[s4] = 0; near(cost(s4), base(s4));                                // society: none skipped
  const sk = aheadOf(w, T5, 0, p6).skipped;
  assert.deepEqual(sk, [{ era: 2, count: 2 }, { era: 3, count: 1 }]);
  const i1 = ids('P', ['II'])[0]; tech[i1] = 0;
  assert.equal(aheadOf(w, T5, 0, ids('P', ['III'])[0]).raw, 0);          // same V3 era (1836-61): no penalty
});

// a hand-built world over the full tables: only nations.tech and the date matter to the gates
function gateWorld(known) {
  const nT = full.tables.techs.rows.length;
  const tech = new Uint8Array(nT);
  for (const id of known) tech[full.tables.techs.index.get(id)] = 1;
  return { startYear: 1836, week: 0, nations: { tech } };
}

test('gates: methodOpen with two needs, bestMethod, buildingOpen, lawOpen', () => {
  const tb = full.tables, m = 'derrick.cable_tool_well';                   // needs P-23 and P-01 (rock-oil stills and the steam engine)
  assert.equal(methodOpen(gateWorld(['P-23']), tb, 0, m), false);
  assert.equal(methodOpen(gateWorld(['P-23', 'P-01']), tb, 0, m), true);
  assert.equal(methodOpen(gateWorld([]), tb, 0, 'garment.sewing_machines'), false);   // needs P-45
  assert.equal(methodOpen(gateWorld(['P-45']), tb, 0, 'garment.sewing_machines'), true);
  assert.equal(bestMethod(gateWorld([]), tb, 0, 'garment'), tb.methods.index.get('garment.sewing_rooms'));   // V3 manufacturies: open at the start
  assert.equal(bestMethod(gateWorld(['P-45']), tb, 0, 'garment'), tb.methods.index.get('garment.sewing_machines'));
  assert.equal(buildingOpen(gateWorld([]), tb, 0, 'garment'), true);
  assert.equal(buildingOpen(gateWorld([]), tb, 0, 'electrical'), false);
  assert.equal(buildingOpen(gateWorld(['T-21']), tb, 0, 'electrical'), true);      // telephones open it
  assert.equal(buildingOpen(gateWorld([]), tb, 0, 'university'), true);            // start row; S-ED4/5 are upgrades (D11)
  assert.equal(lawOpen(gateWorld([]), tb, 0, 'economic_system.mixed_economy'), false);
  assert.equal(lawOpen(gateWorld(['S-ST1']), tb, 0, 'economic_system.mixed_economy'), true);
});

test('points: Victoria 3 Innovation, base 50 + universities, capped at 50 + 150 x literacy, the excess speeding spread', () => {
  const sim = createSim({ tables: T5, tablesHash: 'x', seed: '1', startYear: 1836 });
  const w = sim.world, lit = litPctOf(w, 0);
  near(innovationCap(lit), 50 + 1.5 * lit);
  near(innovationCap(30), 95);                                       // V3 at 30% literacy
  near(rateOf(w, T5, 0).rate, 50);                                   // base only: no universities, no public share
  w.research.extraUni[0] = 5;
  near(rateOf(w, T5, 0).produced, 55);                               // 5 staffed levels x 1 (pm_scholastic_education)
  w.research.extraUni[0] = 1000;
  const r = rateOf(w, T5, 0);
  near(r.rate, innovationCap(lit)); near(r.src.reduce((a, b) => a + b, 0), r.rate);   // capped; the ledger adds up
  w.research.src[4] = r.src[4];                                      // excess above the cap -> spread x (1 + 0.2 x excess / (25 + 75 x lit))
  const press = 1 + PRESS_SPREAD[w.politics.law[LG.PRESS]];        // laws/02_free_speech.txt by our Press step
  near(spreadMult(w, 0, lit), press * (1 + 0.2 * (1050 - innovationCap(lit)) / (25 + 0.75 * lit)));
  w.research.extraUni[0] = 5; w.nations.patents = Uint8Array.from([2, 1]);
  near(rateOf(w, T5, 0).produced, 55 * 1.10);
});

test('cost: each discount alone and the 70% cap; the year alone adds nothing', () => {
  const mk = () => createSim({ tables: T5, tablesHash: 'x', seed: '1', startYear: 1836 }).world;
  const t = T('T-25'), nT = T5.techs.rows.length;
  const c = (w, year = 1836) => costOf(w, T5, 0, t, year).cost / (TIER.I / 400);   // in units where era I = 400
  let w = mk();
  assert.equal(w.research.exp[t], 0);                     // trade centre: not on the test model
  near(c(w), 400);
  near(c(w, 1826), 400);                                 // V3: no calendar penalty, only skipped techs
  w.research.exp[t] = 1; near(c(w), 260);                 // experience alone: 35%
  w = mk(); w.nations.tech[nT + t] = 1;                   // B knows it: neighbour 6% x absorb 30/60
  const k = spreadMult(w, 0, litPctOf(w, 0));             // V3 free-speech multiplier of A's Press step (no excess here)
  near(k, 1 + PRESS_SPREAD[w.politics.law[LG.PRESS]]);
  near(c(w), 400 * (1 - 0.06 * k * 0.5));
  for (let s = 0; s < 3; s++) w.research.lit[s] = 0.6;    // full absorption
  near(c(w), 400 * (1 - 0.06 * k));
  w.diplo = { pact: Uint8Array.from([0, 1, 1, 0]) }; near(c(w), 400 * (1 - 0.10 * k));     // + pact 4%
  w.diplo = null;
  w.trade.book.year[bookIndex(w, 0, 1, 0)] = 1e6; near(c(w), 400 * (1 - 0.16 * k));       // + trade 0.01 x 10
  w.nations.patents = Uint8Array.from([0, 1]); near(c(w), 400 * (1 - 0.16 * k * 1.5));   // own Patents none: x1.5 after the cap
  w.nations.patents = Uint8Array.from([1, 2]); w.research.first[t] = 1; w.research.firstWeek[t] = 0;
  near(c(w), 400 * (1 - 0.16 * k * 0.5));                // inventor's Strong patents halve the spread
  w.research.first[t] = -1; w.nations.patents = null;
  w.trade.book.year[bookIndex(w, 0, 1, 0)] = 1e8;         // spread capped at 40%
  near(c(w), 240);
  w.research.exp[t] = 1; near(c(w), 120);                 // 35% + 40% -> 70% cap
});

function runYears(sim, weeks, ledger) { for (let k = 0; k < weeks; k++) runWeek(sim, { ledger }); }

test('point conservation over 24 months with learning, a licence and auto-pick', () => {
  const sim = createSim({ tables: T5, tablesHash: 'x', seed: '1', startYear: 1836 });
  const nT = T5.techs.rows.length;
  sim.world.research.pool[0] = 30000; sim.world.research.pool[1] = 12000;   // banked Innovation so they learn within the window (the V3 cap stops extra universities doing it)
  sim.world.nations.tech[nT + T('T-25')] = 1;
  sim.world.nations.treasury[0] = 10000;
  sim.inbox.push({ kind: 'researchQueue', nation: 't5_a', args: { ids: ['P-33', 'S-ED1'] }, seq: 0 },
    { kind: 'buyLicence', nation: 't5_a', args: { tech: 'T-25', seller: 't5_b', mode: 'sum' }, seq: 1 });
  const ledger = createLedger([RESEARCH_CHECK]);
  runYears(sim, 104, ledger);                             // throws LedgerError on a break
  let known = 0;
  for (let i = 0; i < nT; i++) known += sim.world.nations.tech[i];
  assert.ok(known >= 4, `A learned ${known}`);
  assert.equal(sim.world.nations.tech[T('T-25')], 1);
});

test('save -> load -> 52 weeks: same hash as the unbroken run (research on)', () => {
  const a = createSim({ tables: T5, tablesHash: 'h', seed: '7', startYear: 1836 });
  a.world.research.pool[0] = 12000;   // banked Innovation so it learns within the window
  a.inbox.push({ kind: 'researchQueue', nation: 't5_a', args: { ids: ['T-25'] }, seq: 0 });
  runYears(a, 20);
  const env = parseSave(serialiseSave(makeEnvelope(a)));
  const { sim: b } = openEnvelope(env, { tables: T5, tablesHash: 'h' });
  runYears(a, 52); runYears(b, 52);
  assert.equal(hashWorld(b.world), hashWorld(a.world));
  assert.ok(a.world.research.first[T('T-25')] === 0);
});
