// V3WAY-17DEC sections 2 (monthly migration limit), 4 (famine and the standard of living), 5 (whole levels), 6 (research pace).
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { levelsOf } from '../core/state.js';
import { solOf, lsRatio } from '../core/people.js';
import { P10 } from '../core/labour/params.js';
import { POP } from '../core/pop/params.js';
import { INVEST, sizeOf, placeHold, shrinkToCash, minSizeOf, startSite } from '../core/finance/investment.js';
import { UNI_RP, LAB_RP, BASE_RP, CAP_BASE, CAP_LIT, SPREAD_V3_BASE, SPREAD_V3_LIT, SPREAD_EXCESS, PRESS_SPREAD, innovationCap } from '../core/research/research.js';
import { TIER } from '../core/research/tree.js';
import { makeEnvelope, serialiseSave, parseSave, openEnvelope } from '../saves/envelope.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e * Math.max(1, Math.abs(b)), `${a} vs ${b}`);

test('s2: one weekly rate for all land laws', () => {
  assert.equal(POP.R_W, 0.0023);
  assert.equal(POP.LAW_OUT, undefined);
  assert.equal(POP.OUT_MONTH, undefined);
  assert.equal(POP.OUT_YEAR, undefined);
});

// a minimal world for the standard-of-living rules
const mock = (wl, fE, famine = 0) => ({
  households: { cash: Float64Array.of(0), wl: Uint8Array.of(wl), fE: Float64Array.of(fE), heads: Float64Array.of(1), realSpend: Float64Array.of(10) },
  pop: { on: true, famine: Uint8Array.of(famine), E: Float64Array.of(10) },
  dims: { nStates: 1 },
});

// These two historical case names identify the regressions we guard against.
// A food shortfall used to subtract wealth and then scale real spending again.
test('s4: sol = wl - 10 (1 - fE), clamped, phi = sol / wl scales lsr', () => {
  for (const [wl, fed, famine] of [[15, 1, 0], [15, 0.8, 0], [3, 0.5, 0], [20, 0.9, 1], [0, 0.5, 0]]) {
    const w = mock(wl, fed, famine);
    near(solOf(w, 0), wl);
    near(lsRatio(w, 0, 0), 1);
    w.households.realSpend[0] = 7;
    near(lsRatio(w, 0, 0), 0.7);
  }
});

test('s4: food security does not subtract wealth a second time', () => {
  for (const fed of [1, 0.8, 0.4, 0.2, 0]) near(solOf(mock(3, fed), 0), 3);
  near(solOf({ ...mock(15, 0.8), health: { solAdd: [1] } }, 0), 16);
  near(solOf({ ...mock(99, 0.8), health: { solAdd: [1] } }, 0), 99);
});

test('s4: weekly fed share moves 25% toward the fill; the standard falls with it', async () => {
  const { tables } = await loadTables(SRC);
  const sim = createSim({ tables, seed: 'v3', startYear: 1836 });
  const H = sim.world.households;
  assert.ok(H.fE instanceof Float64Array && H.fE.length === H.wl.length);
  assert.ok(H.fE.every((x) => x === 1), 'start fE = 1');
  runWeek(sim);
  for (let g = 0; g < H.fE.length; g++) {
    assert.ok(H.fE[g] >= 0 && H.fE[g] <= 1 + 1e-12);
    near(solOf(sim.world, g), Math.min(99, H.wl[g] + (sim.world.health?.solAdd?.[g] ?? 0)));
  }
  assert.equal(P10.FE_RATE, 0.25);
});

test('s5: every building but plots has whole levels >= capacity; start rows ceil; save round trip keeps them', async () => {
  const { tables } = await loadTables(SRC);
  const sim = createSim({ tables, seed: 'v3', startYear: 1836 });
  let n = 0;
  for (const bd of sim.world.buildings) {
    if (bd.plot) { assert.equal(bd.levels, undefined); continue; }
    n++;
    assert.ok(Number.isInteger(bd.levels) && bd.levels >= 1, bd.id);
    assert.equal(bd.levels, levelsOf(bd.built));
    assert.ok(bd.capacity <= bd.levels + 1e-9, bd.id);
  }
  assert.ok(n > 100);
  assert.equal(levelsOf(0.3), 1); assert.equal(levelsOf(2), 2); assert.equal(levelsOf(2.0000001), 2); assert.equal(levelsOf(2.5), 3);
  const bd = sim.world.buildings.find((b) => !b.plot);
  const env = parseSave(serialiseSave(makeEnvelope(sim)));
  const { sim: b } = openEnvelope(env, { tables });
  assert.equal(b.world.buildings.find((x) => x.id === bd.id).levels, bd.levels);
  // an old save without levels gets them
  const old = parseSave(serialiseSave(makeEnvelope(sim)));
  const { sim: c } = openEnvelope(old, { tables });
  for (const x of c.world.buildings) if (!x.plot) delete x.levels;
  const { upgradeLevels } = await import('../core/state.js');
  assert.ok(upgradeLevels(c.world) > 100);
  assert.equal(c.world.buildings.find((x) => x.id === bd.id).levels, bd.levels);
});

test('s5: a full-table project is one whole level, all or nothing; rail legs and the test model keep fractions', async () => {
  const c = { whole: true, perUnit: { ret: 0.3, hurdle: 0.1 }, place: { room: 4 }, scale: 3 };
  assert.equal(minSizeOf(c), 1);
  assert.equal(sizeOf(c), 1);
  assert.equal(sizeOf({ ...c, place: { room: 0.7 } }), 0);
  assert.equal(placeHold({ ...c, place: { room: 0.7 } }), 'limit');
  assert.equal(placeHold({ ...c, place: { room: 1 } }), null);
  assert.equal(sizeOf({ ...c, perUnit: { ret: 0.05, hurdle: 0.1 } }), 0);
  // owners' cash: 1 level costs 10 equity; 9 in the budget -> nothing (not a smaller level)
  assert.equal(shrinkToCash(1, 10, 9, 1).size, 0);
  assert.equal(shrinkToCash(1, 10, 10, 1).size, 1);
  const f = { perUnit: { ret: 0.3, hurdle: 0.1 }, place: { room: 4 }, scale: 3, maxSize: 0.4 };
  assert.equal(minSizeOf(f), INVEST.MIN_SIZE);
  assert.ok(sizeOf(f) > 0 && sizeOf(f) < 1 && sizeOf(f) <= 0.4);   // fractional, capped by maxSize
});

test('s5: startSite on the full tables makes whole levels; new building = 1 level, capacity = built = levels', async () => {
  const { tables } = await loadTables(SRC);
  const sim = createSim({ tables, seed: 'v3', startYear: 1836 });
  const w = sim.world, ctx = { world: w, tables, reason() {}, alert() {} };
  const i = startSite(ctx, { state: 0, type: 'farm', owner: 0, size: 0.3, cost: 30, equity: 0, loan: 0, bank: -1 });
  assert.equal(w.sites[i].size, 1);
  near(w.sites[i].cost, 100);
  const j = startSite(ctx, { state: 0, type: 'farm', owner: 0, size: 1, cost: 30, equity: 0, loan: 0, bank: -1 });
  assert.equal(w.sites[j].size, 1); assert.equal(w.sites[j].cost, 30);
  const { openVintage } = await import('../core/finance/firms.js');
  const farm0 = w.buildings.find((x) => x.type === 'farm' && x.state === 0 && !x.plot), cap0 = farm0?.capacity ?? 0, lv0 = farm0?.levels ?? 0;
  const b = openVintage(ctx, j);
  const bd = w.buildings[b];
  // one building per type per state (18 Dec 2026): the new level joins the state's farm record (a new record of 1 level when there is none)
  assert.ok(Math.abs(bd.capacity - cap0 - 1) < 1e-9); assert.ok(Math.abs(bd.built - cap0 - 1) < 1e-9); assert.equal(bd.levels, lv0 + 1);
});

test('s6: research pace is Victoria 3\'s: Innovation constants and tier costs', () => {
  // static_modifiers/00_code_static_modifiers.txt, production_methods/07_government.txt, laws/02_free_speech.txt
  assert.equal(BASE_RP, 50); assert.equal(CAP_BASE, 50); assert.equal(CAP_LIT, 150);
  assert.equal(UNI_RP, 1); assert.equal(LAB_RP, 2);
  assert.equal(SPREAD_V3_BASE, 25); assert.equal(SPREAD_V3_LIT, 75); assert.equal(SPREAD_EXCESS, 0.2);
  assert.deepEqual([...PRESS_SPREAD], [-0.15, -0.10, 0, 0.25]);
  near(innovationCap(30), 95); near(innovationCap(100), 200);
  assert.deepEqual({ ...TIER }, { I: 10000, II: 10000, III: 10000, IV: 12500, V: 12500, VI: 15000 });   // V3's era costs, 18 Dec 2026
  near(TIER.I / BASE_RP / 52, 3.85, 0.01);                   // a start tech on the base alone: under 4 years
});
