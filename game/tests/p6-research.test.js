// P6-research (specs/P6-research.md s.9): tree totals, gates, the cost formula, point conservation, save round trip.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadTables } from '../data/load.js';
import { hashWorld } from '../core/state.js';
import { createSim, runWeek } from '../core/tick.js';
import { createLedger } from '../core/ledger.js';
import { treeOf, treeTotals, COST_SCALE } from '../core/research/tree.js';
import { costOf, publicRP, rateOf, RESEARCH_CHECK } from '../core/research/research.js';
import { methodOpen, bestMethod, buildingOpen, lawOpen } from '../core/research/gates.js';
import { bookIndex } from '../core/trade/book.js';
import { makeEnvelope, serialiseSave, parseSave, openEnvelope } from '../saves/envelope.js';

const MAPS = new URL('../maps/', import.meta.url);
const full = await loadTables();                                         // data/tables (techs, methods, buildings, laws)
const t5 = await loadTables([new URL('testmodel/', MAPS), new URL('test5/', MAPS)]);
const techRows = JSON.parse(await readFile(new URL('../data/tables/techs.json', import.meta.url), 'utf8')).rows;
const T5 = Object.freeze({ ...t5.tables, techs: Object.freeze({ table: 'techs', rows: techRows, index: new Map(techRows.map((r, i) => [r.id, i])) }) });
const T = (id) => T5.techs.index.get(id);
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} vs ${b}`);

test('tree: 129 techs, totals per decade and 357,500 x COST_SCALE in all (S-AD8 moved from 1888 tier VI to 1866 tier IV, 18 Dec 2026; P-35 retired 18 Dec 2026, tier II, no cost; V3WAY s.6 tier costs 400/900/1800/3000/5000/7000; no cost modifiers since TECH-REWORK; x COST_SCALE since 17 Dec 2026)', () => {
  const tr = treeOf(full.tables);
  assert.equal(tr.nT, 129);
  const { total, byDecade } = treeTotals(full.tables);
  assert.equal(total, 357500 * COST_SCALE);
  const K = (o) => Object.fromEntries(Object.entries(o).map(([y, v]) => [y, v * COST_SCALE]));
  assert.deepEqual(byDecade, K({ 1836: 10000, 1846: 20700, 1856: 37800, 1866: 66000, 1876: 90000, 1888: 133000 }));
  assert.deepEqual(tr.warnings, []);
  const P33 = full.tables.techs.index.get('P-33');
  assert.deepEqual([...tr.expTypes[P33]], [full.tables.buildings.index.get('farm')]);
});

// a hand-built world over the full tables: only nations.tech and the date matter to the gates
function gateWorld(known) {
  const nT = full.tables.techs.rows.length;
  const tech = new Uint8Array(nT);
  for (const id of known) tech[full.tables.techs.index.get(id)] = 1;
  return { startYear: 1836, week: 0, nations: { tech } };
}

test('gates: methodOpen with two needs, bestMethod, buildingOpen, lawOpen', () => {
  const tb = full.tables, m = 'tobaccop.electric_rollers';                   // needs P-41 and P-04 (Victoria 3 rollers: engines and electricity)
  assert.equal(methodOpen(gateWorld(['P-04']), tb, 0, m), false);
  assert.equal(methodOpen(gateWorld(['P-04', 'P-41']), tb, 0, m), true);
  assert.equal(methodOpen(gateWorld(['P-21']), tb, 0, 'cementworks.rotary_kilns'), false);   // needs P-16 (it had no tech before the rework)
  assert.equal(methodOpen(gateWorld(['P-21', 'P-16']), tb, 0, 'cementworks.rotary_kilns'), true);
  assert.equal(bestMethod(gateWorld(['P-27']), tb, 0, 'textile'), tb.methods.index.get('textile.water_frames_and_hand_looms'));
  assert.equal(bestMethod(gateWorld(['P-27', 'P-29']), tb, 0, 'textile'), tb.methods.index.get('textile.power_looms'));   // (TECH-REWORK: the steam spinning ladder step became technique Power looms + the power group)
  assert.equal(bestMethod(gateWorld([]), tb, 0, 'textile'), -1);
  assert.equal(buildingOpen(gateWorld([]), tb, 0, 'textile'), false);              // start building, no open method (D10)
  assert.equal(buildingOpen(gateWorld(['P-27']), tb, 0, 'textile'), true);
  assert.equal(buildingOpen(gateWorld([]), tb, 0, 'cementworks'), false);
  assert.equal(buildingOpen(gateWorld(['P-21']), tb, 0, 'cementworks'), true);      // shaft kilns open
  assert.equal(buildingOpen(gateWorld([]), tb, 0, 'university'), true);            // start row; S-ED4/5 are upgrades (D11)
  assert.equal(lawOpen(gateWorld([]), tb, 0, 'economic_system.mixed_economy'), false);
  assert.equal(lawOpen(gateWorld(['S-ST1']), tb, 0, 'economic_system.mixed_economy'), true);
});

test('points: public RP knee and the test5 rates (V3WAY s.6)', () => {
  near(publicRP(810000), 20.25);
  near(publicRP(1000000), 25);
  near(publicRP(2000000), 25 * Math.sqrt(2));
  near(publicRP(8000000), 25 * Math.sqrt(8));
  near(publicRP(353000) + 8, 16.8250);   // Joror (spec check: about 16.8 RP a week)
  const sim = createSim({ tables: T5, tablesHash: 'x', seed: '1', startYear: 1836 });
  // P4-labour s.9 adds Proprietors (1% of nation pop) in each capital: A pop 2,727k -> public 8.181; B 2,020k -> 6.06 (seam-1)
  near(rateOf(sim.world, T5, 0).rate, 8.181 * 100000 / 40000 + 8);
  near(rateOf(sim.world, T5, 1).rate, 6.06 * 100000 / 40000 + 8);
  sim.world.research.extraUni[0] = 5;
  near(rateOf(sim.world, T5, 0).rate, 8.181 * 100000 / 40000 + 8 + 50);   // 5 extra uni levels x 10
  sim.world.nations.patents = Uint8Array.from([2, 1]);
  near(rateOf(sim.world, T5, 0).rate, (8.181 * 100000 / 40000 + 8 + 50) * 1.10);
});

test('cost: each discount alone, the early penalty and the 70% cap', () => {
  const mk = () => createSim({ tables: T5, tablesHash: 'x', seed: '1', startYear: 1836 }).world;
  const t = T('T-25'), nT = T5.techs.rows.length;
  const c = (w, year = 1836) => costOf(w, T5, 0, t, year).cost / COST_SCALE;   // in era-I units (400)
  let w = mk();
  assert.equal(w.research.exp[t], 0);                     // trade centre: not on the test model
  near(c(w), 400);
  near(c(w, 1826), 800);                                 // ten whole years early: x2
  w.research.exp[t] = 1; near(c(w), 260);                 // experience alone: 35%
  w = mk(); w.nations.tech[nT + t] = 1;                   // B knows it: neighbour 6% x absorb 30/60
  near(c(w), 388);
  for (let s = 0; s < 3; s++) w.research.lit[s] = 0.6;    // full absorption
  near(c(w), 376);
  w.diplo = { pact: Uint8Array.from([0, 1, 1, 0]) }; near(c(w), 360);     // + pact 4%
  w.diplo = null;
  w.trade.book.year[bookIndex(w, 0, 1, 0)] = 1e6; near(c(w), 336);       // + trade 0.01 x 10
  w.nations.patents = Uint8Array.from([0, 1]); near(c(w), 400 * (1 - 0.16 * 1.5));   // own Patents none: x1.5 after the cap
  w.nations.patents = Uint8Array.from([1, 2]); w.research.first[t] = 1; w.research.firstWeek[t] = 0;
  near(c(w), 400 * (1 - 0.16 * 0.5));                    // inventor's Strong patents halve the spread
  w.research.first[t] = -1; w.nations.patents = null;
  w.trade.book.year[bookIndex(w, 0, 1, 0)] = 1e8;         // spread capped at 40%
  near(c(w), 240);
  w.research.exp[t] = 1; near(c(w), 120);                 // 35% + 40% -> 70% cap
});

function runYears(sim, weeks, ledger) { for (let k = 0; k < weeks; k++) runWeek(sim, { ledger }); }

test('point conservation over 24 months with learning, a licence and auto-pick', () => {
  const sim = createSim({ tables: T5, tablesHash: 'x', seed: '1', startYear: 1836 });
  const nT = T5.techs.rows.length;
  sim.world.research.extraUni[0] = 400; sim.world.research.extraUni[1] = 160;   // x20: COST_SCALE 225, public share no longer covers the margin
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
  a.world.research.extraUni[0] = 150;   // x15 with COST_SCALE 225
  a.inbox.push({ kind: 'researchQueue', nation: 't5_a', args: { ids: ['T-25'] }, seq: 0 });
  runYears(a, 20);
  const env = parseSave(serialiseSave(makeEnvelope(a)));
  const { sim: b } = openEnvelope(env, { tables: T5, tablesHash: 'h' });
  runYears(a, 52); runYears(b, 52);
  assert.equal(hashWorld(b.world), hashWorld(a.world));
  assert.ok(a.world.research.first[T('T-25')] === 0);
});
