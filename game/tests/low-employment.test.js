// Victoria 3's low-employment rule (00_ai.txt PRODUCTION_BUILDING_LOW_EMPLOYMENT_THRESHOLD = 0.8; Raymond, 18 Dec 2026):
// investors do not add levels of a type in a state whose levels are under 80% employed unless one of them hired last week.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { dateOf, openCap } from '../core/state.js';
import * as inv from '../core/finance/investment.js';
import { labourParams } from '../core/labour/params.js';
import { linesOf } from '../core/labour/market.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const { tables: AUR } = await loadTables(SRC);

test('placeHold: under 80% employed and not hiring holds; hiring or 80% employed builds; no levels builds', () => {
  const c = (employ) => ({ whole: true, perUnit: { ret: 1, hurdle: 0 }, place: { employ } });
  assert.equal(inv.placeHold(c({ share: 0.1, hired: false })), 'low_employment');
  assert.equal(inv.placeHold(c({ share: 0.1, hired: true })), null, 'a building still hiring may grow');
  assert.equal(inv.placeHold(c({ share: 0.8, hired: false })), null, 'at the threshold');
  assert.equal(inv.placeHold(c(null)), null, 'a new line has no employment to judge');
});

test('candidates read the employment and last hire of the levels already in the state', () => {
  const sim = createSim({ tables: AUR, seed: 'le', startYear: 1836 });
  const w = sim.world;
  const ctx = { world: w, tables: AUR, scratch: {}, reason() {}, alert() {}, date: dateOf(0, 1836), rng: sim.rng };
  const LP = labourParams(AUR);
  const bd = w.buildings.find((b) => !b.plot && !b.closed && b.type === 'timbercamp' && openCap(b) > 0);
  assert.ok(bd, 'a timber camp at the start');
  const same = w.buildings.filter((b) => !b.plot && !b.closed && b.type === bd.type && b.state === bd.state);
  const setShare = (k, hiredWk) => {
    for (const b of same) {
      const lines = linesOf(AUR, LP, b);
      b.emp = lines.map((x) => k * x.perCap * openCap(b));
      b.hiredWk = hiredWk;
    }
  };
  const cand = () => inv.candidates(ctx, w.states.nation[bd.state]).find((x) => x.state === bd.state && x.type === bd.type);
  setShare(0.1, -9);
  let e = cand().place.employ;
  assert.ok(Math.abs(e.share - 0.1) < 1e-9 && e.hired === false, JSON.stringify(e));
  assert.equal(inv.placeHold({ ...cand(), perUnit: { ret: 1, hurdle: 0 } }), 'low_employment');
  setShare(0.1, w.week);
  assert.equal(cand().place.employ.hired, true);
  setShare(0.9, -9);
  assert.ok(cand().place.employ.share > 0.8);
});

test('the labour stage stamps the week a building hires', () => {
  const sim = createSim({ tables: AUR, seed: 'le2', startYear: 1836 });
  for (let k = 0; k < 3; k++) runWeek(sim);
  const stamped = sim.world.buildings.filter((b) => b.hiredWk !== undefined);
  assert.ok(stamped.length > 0, 'some building hired in three weeks');
  assert.ok(stamped.every((b) => b.hiredWk <= sim.world.week));
});
