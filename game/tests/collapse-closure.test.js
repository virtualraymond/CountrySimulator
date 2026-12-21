import { economyFixture } from './economy-fixture.js';
// Collapse stage 1, section C (17 Dec 2026 closure rule): no loss mothballing, lay-offs with no dead band and no floor,
// an unpaid cover lays off next week, default only on missed loan payments. Small direct calls on the chain world.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import { dateOf } from '../core/state.js';
import * as LM from '../core/labour/market.js';
import { P10 } from '../core/labour/params.js';
import { mothballStep, cover, FIRM } from '../core/finance/firms.js';
import * as firms from '../core/finance/firms.js';

const MAPS = new URL('../maps/', import.meta.url);
const T5 = (await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')])).tables;
function sim() { return createSim({ tables: T5, tablesHash: 'x', seed: '1', fiscal: false, pop: false }); }
function ctxOf(s, week = 0) {
  const reasons = [];
  return { tables: s.tables, world: s.world, rng: s.rng, date: dateOf(week), scratch: {}, reasons, alerts: [],
    reason(r) { reasons.push(r); }, alert() {} };
}
const bOf = (world, id) => world.buildings.findIndex((x) => x.id === id);
function pinAll(world, own) {
  world.labour.pins = [own, ...world.buildings.filter((b) => !b.plot).map((b) => ({ building: b.id, margin: 0.12, rho: 1, reserve: 0.3 }))];
}
function labourWeek(ctx, w) { ctx.world.week = w; LM.needs(ctx); LM.decide(ctx); LM.separate(ctx); LM.match(ctx); }

test('26+ loss weeks no longer mothball (loss weeks still count)', () => {
  const s = sim(), ctx = ctxOf(s), bd = s.world.buildings[bOf(s.world, 't5_a1:ironworks')];
  bd.run = 1; bd.lossWeeks = 0;
  for (let k = 0; k < FIRM.MOTHBALL_WEEKS + 10; k++) { bd.revE = 1; bd.costE = 2; mothballStep(ctx); }
  assert.equal(bd.lossWeeks, FIRM.MOTHBALL_WEEKS + 10);
  assert.ok(!(bd.moth > 0)); assert.equal(bd.mothballed, false); assert.equal(bd.run, 1);
});

test('an unpaid cover does not mothball: it records the week, and next week decide lays off one step', () => {
  const s = sim(), { world } = s, ctx = ctxOf(s), b = bOf(world, 't5_a1:ironworks'), bd = world.buildings[b];
  const n = world.states.nation[bd.state];
  world.nations.ownersCash[n] = 0; bd.cash = -100;
  world.week = 30;
  assert.equal(cover(ctx, b, 100), 0);
  assert.ok(!(bd.moth > 0)); assert.equal(bd.coverShortWk, 30);
  // riding-out signals (reserve above half, positive margin): only the unpaid cover can trigger the lay-off
  pinAll(world, { building: bd.id, margin: 0.3, rho: 1, reserve: 0.9 });
  const E0 = bd.emp[0];
  labourWeek(ctx, 31);
  assert.ok(bd.emp[0] < E0, 'laid off one step');
  assert.ok(ctx.reasons.some((r) => r.act === 'layoff' && r.because[0].factor === 'unpaid_cover'));
});

test('a losing building between the old rho bands lays off (no dead band)', () => {
  const s = sim(), { world } = s, ctx = ctxOf(s), bd = world.buildings[bOf(world, 't5_a1:ironworks')];
  // rho 1.0: above the old 0.66 lay-off band, below the 1.2 cut band: used to be "neither"
  pinAll(world, { building: bd.id, margin: -0.05, rho: 1.0, reserve: 0.1 });
  const E0 = bd.emp[0];
  labourWeek(ctx, 20);
  assert.ok(bd.emp[0] < E0);
});

test('repeated lay-offs run staff toward zero, 3% of current staff a week (no KEEP floor; 18 Dec 2026 staffing rule)', () => {
  const s = sim(), { world } = s, ctx = ctxOf(s), bd = world.buildings[bOf(world, 't5_a1:ironworks')];
  pinAll(world, { building: bd.id, margin: -0.2, tau: null, rho: 0.6, reserve: 0.1 });
  const E0 = bd.emp[0];
  let prev = E0;
  for (let w = 20; w < 520; w++) { labourWeek(ctx, w); assert.ok(Math.abs(bd.emp[0] - prev * (1 - LM.STAFF.FIRE_CAP)) < 1e-9 * Math.max(1, prev)); prev = bd.emp[0]; }
  assert.ok(bd.emp[0] < 1e-3 * E0, `staff left ${bd.emp[0]}`);
});

test('negative cash alone is not a missed month; loan arrears are', () => {
  const s = sim(), { world } = s, ctx = ctxOf(s), b = bOf(world, 't5_a0:mill'), bd = world.buildings[b];
  bd.loanIds = []; bd.arrearsWeek = -1; bd.cash = -500; bd.missedMonths = 0;
  const w = 3; world.week = w; ctx.date = { ...dateOf(w), monthEnd: true };
  firms.weekly(ctx);
  assert.equal(bd.missedMonths, 0);
  bd.arrearsWeek = w;
  firms.weekly(ctx);
  assert.equal(bd.missedMonths, 1);
});
