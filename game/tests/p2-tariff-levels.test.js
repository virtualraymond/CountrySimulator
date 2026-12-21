import { economyFixture } from './economy-fixture.js';
// Per-good tariff and subvention levels on real cross-border shipments (core/trade/tariffs.js, design/markets-trade.md "Tariffs and
// subventions per good"): the player's goal end to end: set a level, the right treasury pays or receives the right share, landed cost moves,
// money is conserved. Free Trade allows no tariffs, subventions work.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { dateOf } from '../core/state.js';
import { createSim } from '../core/tick.js';
import { at } from '../core/state.js';
import { LINE, N_LINE } from '../core/fiscal/consts.js';
import { COMMANDS as FISCAL } from '../core/fiscal/index.js';
import { COMMANDS as TRADE } from '../core/trade/tariffs.js';
import * as tariffs from '../core/trade/tariffs.js';
import * as traders from '../core/trade/traders.js';
import { moneyNation } from '../core/trade/checks.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
const A = 0, B = 1, Q = 10, SRC = 10, BORDER = 12;

function setup(law = 2) {
  const sim = createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836 }), { world, tables } = sim;
  world.week = 20;
  for (const n of [A, B]) tariffs.applyTradeLaw(world, n, law, true);
  const alerts = [];
  const ctx = { world, tables, rng: sim.rng, date: dateOf(20, world.startYear), scratch: {}, alerts, reasons: [], handlers: { ...FISCAL, ...TRADE },
    issue() {}, reason() {}, alert(a) { alerts.push(a); world.alerts.push(a); } };
  const cmd = (nation, args) => TRADE.setTariffLevel(ctx, { kind: 'setTariffLevel', nation, args });
  const g = tables.goods.rows.findIndex((r) => r.id === 'grain');
  const srcS = world.states.nation.indexOf(A), dstS = world.states.nation.indexOf(B);
  world.nations.ownersCash[B] = 1e6;   // the merchants' cash is the owners'
  // B's traders carry grain from A into B: the route fields as storeCosts writes them, from the rate functions
  const route = () => ({ key: 'k', nation: B, good: g, src: srcS, dst: dstS, legs: [], dir: [], modes: [], sea: null, flow: Q, order: Q, waiting: Q, bought: 0, fill: [],
    guaranteed: -1, srcPrice: SRC, border: BORDER, seaUnits: 0, costUnit: 0,
    tariff: Math.max(0, tariffs.tariffRate(world, tables, B, A, g)), subsidy: tariffs.subsidyRate(world, tables, A, g),
    expTariff: tariffs.exportTariffRate(world, tables, A, g) || undefined, impSub: tariffs.importSubventionRate(world, tables, B, g) || undefined });
  const ship = () => {
    world.trade.routes.length = 0; world.trade.routes.push(route());
    world.stocks.qty[at(world, srcS, g)] = Q;
    const memo = moneyNation.begin(world);
    const t = { A: world.nations.treasury[A], B: world.nations.treasury[B], cash: world.nations.ownersCash[B] };
    traders.dispatch(ctx);
    return { dA: world.nations.treasury[A] - t.A, dB: world.nations.treasury[B] - t.B, dCash: world.nations.ownersCash[B] - t.cash, memo,
      conserved: moneyNation.end(world, tables, memo) };
  };
  return { world, tables, ctx, cmd, g, ship, alerts, route };
}

test('(a) Maximum Tariffs on grain imports under Protectionism: 50%, the trader pays it, the importer treasury receives it', () => {
  const s = setup(2);
  s.cmd('t5_b', { good: 'grain', dir: 'import', level: 3 });
  near(tariffs.tariffRate(s.world, s.tables, B, A, s.g), 0.5);
  const r = s.ship();
  near(r.dB, 0.5 * Q * BORDER);                      // B's treasury received 50% of the border value
  assert.ok(r.dCash <= -0.5 * Q * BORDER + 1e-9, 'the trader paid at least the duty');
  assert.deepEqual(r.conserved, []);
  near(s.world.nations.tariffWeek[B], 0.5 * Q * BORDER);
  near(s.world.nations.dutyImp[B * s.world.dims.nGoods + s.g], 0.5 * Q * BORDER);   // the per-good weekly figure the Tariffs tab shows
});

test('(b) High Subventions on grain exports under Protectionism: the exporter treasury pays 25% of the value; landed cost falls', () => {
  const s = setup(2);
  const landed = (rt) => tariffs.landedCost({ srcPrice: SRC, freight: { before: 1, after: 0.5 }, rateSrcToDst: 1, tariff: rt.tariff, subsidy: rt.subsidy,
    expTariff: rt.expTariff ?? 0, impSub: rt.impSub ?? 0 }).landed;
  const before = landed(s.route());
  s.cmd('t5_a', { good: 'grain', dir: 'export', level: -2 });
  near(tariffs.subsidyRate(s.world, s.tables, A, s.g), 0.25);
  assert.ok(landed(s.route()) < before - 1, 'the subvention lowers the landed cost');
  const b0 = s.world.flows.spendWeek[A * N_LINE + LINE.EXPORT_SUBSIDY];
  const r = s.ship();
  assert.ok(r.dA < 0);
  near(-r.dA, 0.25 * Q * SRC);                       // paid in A's money
  near(s.world.flows.spendWeek[A * N_LINE + LINE.EXPORT_SUBSIDY] - b0, 0.25 * Q * SRC);   // booked on the Subventions line
  assert.deepEqual(r.conserved, []);
});

test('export tariff and import subvention: the other two flows (trader pays the exporter; the importer treasury pays the trader)', () => {
  const s = setup(2);
  s.cmd('t5_a', { good: 'grain', dir: 'export', level: 3 });
  s.cmd('t5_b', { good: 'grain', dir: 'import', level: -3 });
  near(tariffs.exportTariffRate(s.world, s.tables, A, s.g), 0.5);
  near(tariffs.importSubventionRate(s.world, s.tables, B, s.g), 0.5);
  assert.equal(tariffs.tariffRate(s.world, s.tables, B, A, s.g), 0, 'a subvention level charges no tariff');
  const r = s.ship();
  assert.ok(r.dA > 0.49 * Q * SRC, 'the exporter treasury received the export tariff (less the exchange fee)');
  assert.ok(r.dB < 0); near(-r.dB, 0.5 * Q * BORDER);
  assert.deepEqual(r.conserved, []);
});

test('(c) Free Trade: tariff steps give 0 and subventions still work', () => {
  const s = setup(0);
  s.cmd('t5_b', { good: 'grain', dir: 'import', level: 3 });
  assert.equal(s.alerts.at(-1).code, 'law');
  assert.equal(tariffs.levelAt(s.world, 'import', B, s.g), 0);
  assert.equal(tariffs.tariffRate(s.world, s.tables, B, A, s.g), 0);
  assert.equal(tariffs.exportTariffRate(s.world, s.tables, A, s.g), 0);
  s.cmd('t5_a', { good: 'grain', dir: 'export', level: -3 });
  near(tariffs.subsidyRate(s.world, s.tables, A, s.g), 0.5);
  const r = s.ship();
  assert.equal(s.world.nations.tariffWeek[B], 0);
  near(-r.dA, 0.5 * Q * SRC);
  assert.deepEqual(r.conserved, []);
  // the law moves to Protectionism: rejected orders cannot reactivate
  tariffs.applyTradeLaw(s.world, B, 2);
  near(tariffs.tariffRate(s.world, s.tables, B, A, s.g), 0);
});

test('(d) the AI uses the same command and cooldown: a locked level is left alone, an open one moves', () => {
  const s = setup(2);
  assert.equal(tariffs.setLevel(s.world, 'import', B, s.g, 2), null);
  s.world.week += 5;
  assert.equal(tariffs.setLevel(s.world, 'import', B, s.g, 3), 'level_locked');
  s.world.week += 8;
  assert.equal(tariffs.setLevel(s.world, 'import', B, s.g, 3), null);
});

test('a current save clears illegal orders and retaliation only, retaining legal subventions and locks', async () => {
  const { makeEnvelope, openEnvelope } = await import('../saves/envelope.js');
  const sim = createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836 });
  const w = sim.world, g = T5.goods.index.get('grain');
  w.week = 10;
  w.nations.tariffImp[g] = 3;
  w.nations.tariffImpWk[g] = 6;
  w.nations.tariffExp[g] = -2;
  w.nations.tariffExpWk[g] = 6;
  w.ai.aimed.push({ n: A, at: B, good: 'grain', why: 'player' });
  w.diplo.warPts.push({ importer: A, exporter: B, good: g });
  assert.equal(tariffs.tariffRate(w, T5, A, B, g), 0);
  const loaded = openEnvelope(JSON.parse(JSON.stringify(makeEnvelope(sim))), { tables: T5 }).sim.world;
  assert.equal(loaded.nations.tariffImp[g], 0);
  assert.equal(loaded.nations.tariffImpWk[g], tariffs.NEVER_CHANGED);
  assert.equal(loaded.nations.tariffExp[g], -2);
  assert.equal(loaded.nations.tariffExpWk[g], 6);
  assert.deepEqual(loaded.diplo.warPts, []);
  assert.deepEqual(loaded.ai.aimed, []);
  tariffs.applyTradeLaw(loaded, A, 2);
  assert.equal(tariffs.tariffRate(loaded, T5, A, B, g), 0);
});

test('a zero subvention cap affects only that direction and sign', () => {
  const caps = { ...tariffs.LAW_CAPS[2], impS: 0 };
  for (const level of [1, 2, 3]) {
    assert.equal(tariffs.legalLevel(caps, 'import', -level), 0);
    assert.equal(tariffs.legalLevel(caps, 'import', level), level);
    assert.equal(tariffs.legalLevel(caps, 'export', -level), -level);
    assert.equal(tariffs.subventionPart(-level, caps.impS), 0);
  }
});

test('(e) an old save with protect / subsidise exceptions and no level tables opens with the levels migrated', async () => {
  const { makeEnvelope, openEnvelope } = await import('../saves/envelope.js');
  const sim = createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836 }), { world } = sim;
  world.trade.exceptions = [{ nation: 't5_a', good: 'grain', kind: 'protect' }, { nation: 't5_b', good: 'cloth', kind: 'subsidise' }, { nation: 't5_a', good: 'iron', kind: 'embargo' }];
  const env = makeEnvelope(sim);
  for (const k of ['tariffImp', 'tariffExp', 'tariffImpWk', 'tariffExpWk', 'dutyImp', 'dutyExp']) delete env.state.nations[k];   // a save from before the levels
  const { sim: loaded } = openEnvelope(JSON.parse(JSON.stringify(env)), { tables: T5 });
  const w = loaded.world, nG = w.dims.nGoods, gi = (id) => T5.goods.index.get(id);
  assert.equal(w.nations.tariffImp[A * nG + gi('grain')], 0, 'Free Trade clears migrated protection');
  assert.equal(w.nations.tariffExp[B * nG + gi('cloth')], -1, 'subsidise -> Low Subventions on exports');
  assert.equal(w.nations.tariffImp[B * nG + gi('grain')], 0, 'Free Trade starts other goods at None');
  assert.deepEqual(w.trade.exceptions, [{ nation: 't5_a', good: 'iron', kind: 'embargo' }], 'only the embargo stays an exception');
});
