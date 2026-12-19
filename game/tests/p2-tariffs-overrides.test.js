// Phase 2 package C: tariffs, exceptions, overrides, exchange (core/trade/tariffs.js against core/trade/CONTRACTS.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../core/trade/tariffs.js';
import { HOLDER } from '../core/money.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);
const tbl = (rows) => ({ rows, index: new Map(rows.map((r, i) => [r.id, i])) });

// Two nations (A at par 1, B at par 0.5 gold per unit), three states, two goods, two legs.
function setup() {
  const tables = {
    nations: tbl([{ id: 'na', tariff: 'tariff.moderate_10' }, { id: 'nb', goldPar: 0.5 }]),
    states: tbl([{ id: 's0', nation: 'na' }, { id: 's1', nation: 'na' }, { id: 's2', nation: 'nb' }]),
    goods: tbl([{ id: 'grain' }, { id: 'cloth' }]),
    legs: tbl([{ id: 's0-s1', from: 's0', to: 's1' }, { id: 's1-s2', from: 's1', to: 's2' }]),
  };
  const world = { week: 10, dims: { nStates: 3, nNations: 2, nGoods: 2 },
    nations: { ownersCash: new Float64Array([1000, 1000]), treasury: new Float64Array([500, 500]) },
    states: { nation: new Int32Array([0, 0, 1]) }, households: { cash: new Float64Array([100, 100, 100]) },
    buildings: [], legs: { closed: new Uint8Array(2) }, trade: {} };
  T.initTariffs(world, tables);
  const alerts = [];
  const ctx = { world, tables, alert: (a) => alerts.push({ week: world.week, ...a }) };
  const cmd = (nation, kind, args) => T.COMMANDS[kind](ctx, { kind, nation, args });
  return { tables, world, ctx, alerts, cmd };
}
const goldTotal = (w) => (w.nations.ownersCash[0] + w.nations.treasury[0] + w.households.cash[0] + w.households.cash[1])
  + (w.nations.ownersCash[1] + w.nations.treasury[1] + w.households.cash[2]) * w.nations.par[1];

test('init, tariff rates and embargo (markets-trade.md: per-good levels under the Trade Policy caps)', () => {
  const { world, tables, alerts, cmd } = setup();
  assert.deepEqual([...world.nations.tariffLevel], [1, 0]);
  assert.deepEqual([...world.nations.par], [1, 0.5]);
  for (const levels of [world.nations.tariffImp, world.nations.tariffExp]) assert.deepEqual([...levels], [1, 1, 0, 0]);
  close(T.fxRate(world, 0, 1), 2); close(T.fxRate(world, 1, T.GOLD), 0.5);
  assert.equal(T.tariffRate(world, tables, 0, 0, 0), 0);          // internal
  close(T.tariffRate(world, tables, 0, 1, 0), 0.5 * 0.25);        // Mercantilism: import cap 50% x Low (25%)
  close(T.tariffRate(world, tables, 0, T.GOLD, 0), 0.125);        // overseas source is foreign
  assert.equal(T.tariffRate(world, tables, T.GOLD, 0, 0), 0);     // exports to regions: no tariff
  assert.equal(T.tariffRate(world, tables, 1, 0, 0), 0);          // nb is at Free Trade: cap 0
  cmd('na', 'setTariff', { level: 2 });                           // Protectionism (politics off here): cap 50% both ways
  close(T.tariffRate(world, tables, 0, 1, 0), 0.125);
  cmd('na', 'setTariffLevel', { good: 'grain', dir: 'import', level: 3 });
  close(T.tariffRate(world, tables, 0, 1, 0), 0.5);               // Maximum Tariffs x 50%
  cmd('na', 'tariffException', { good: 'grain', kind: 'embargo' });
  assert.equal(world.trade.exceptions.length, 1);
  assert.equal(T.tariffRate(world, tables, 0, 1, 0), -1);
  cmd('na', 'tariffException', { good: 'grain', kind: null });
  assert.equal(world.trade.exceptions.length, 0);
  cmd('nb', 'tariffException', { good: 'cloth', kind: 'protect' });
  assert.equal(alerts.at(-1).code, 'bad_kind');                   // the protect / subsidise exceptions are gone
  // export side: nb at Free Trade allows subventions up to 50%, no export tariff
  cmd('nb', 'setTariffLevel', { good: 'cloth', dir: 'export', level: -2 });
  close(T.subsidyRate(world, tables, 1, 1), 0.25); assert.equal(T.subsidyRate(world, tables, 1, 0), 0);
  cmd('nb', 'setTariffLevel', { good: 'grain', dir: 'export', level: 3 });
  assert.equal(T.exportTariffRate(world, tables, 1, 0), 0);       // Free Trade: export tariff cap 0
  // rejects
  cmd('na', 'setTariffLevel', { good: 'grain', dir: 'import', level: 4 }); assert.equal(alerts.at(-1).code, 'bad_level');
  cmd('na', 'setTariffLevel', { good: 'nope', dir: 'import', level: 1 }); assert.equal(alerts.at(-1).code, 'unknown_good');
  cmd('na', 'setTariffLevel', { good: 'grain', dir: 'sideways', level: 1 }); assert.equal(alerts.at(-1).code, 'bad_dir');
});

test('a law change rescales the rates and keeps the levels', () => {
  const { world, tables, cmd } = setup();
  cmd('na', 'setTariffLevel', { good: 'grain', dir: 'export', level: 2 });
  close(T.exportTariffRate(world, tables, 0, 0), 0.1);
  cmd('na', 'setTariff', { level: 2 });
  assert.equal(world.nations.tariffExp[0], 2);
  close(T.exportTariffRate(world, tables, 0, 0), 0.25);
});

test('a zero cap clears the order and its cooldown permanently', () => {
  const { world, tables, cmd } = setup();
  cmd('na', 'setTariffLevel', { good: 'grain', dir: 'import', level: 2 });
  close(T.tariffRate(world, tables, 0, 1, 0), 0.25);
  cmd('na', 'setTariff', { level: 0 });                            // Free Trade: the level resets
  assert.equal(world.nations.tariffImp[0], 0); assert.equal(T.tariffRate(world, tables, 0, 1, 0), 0);
  cmd('na', 'setTariff', { level: 2 });
  assert.equal(world.nations.tariffImp[0], 0); close(T.tariffRate(world, tables, 0, 1, 0), 0);
  assert.equal(world.nations.tariffImpWk[0], T.NEVER_CHANGED);
});

test('cooldown: undo inside a week, locked after, free again 13 weeks after the change', () => {
  const { world, cmd, alerts } = setup();
  const lv = () => world.nations.tariffImp[0];
  world.week = 20;
  cmd('na', 'setTariffLevel', { good: 'grain', dir: 'import', level: 3 }); assert.equal(lv(), 3);
  world.week = 21;
  cmd('na', 'setTariffLevel', { good: 'grain', dir: 'import', level: 1 }); assert.equal(lv(), 1);     // undo inside the grace week
  world.week = 22;
  const n = alerts.length;
  cmd('na', 'setTariffLevel', { good: 'grain', dir: 'import', level: 2 });
  assert.equal(lv(), 1); assert.equal(alerts.length, n + 1); assert.equal(alerts.at(-1).code, 'level_locked');
  const lock = T.levelLock(world, 'import', 0, 0); assert.equal(lock.locked, true); assert.equal(lock.until, 33);
  world.week = 32; cmd('na', 'setTariffLevel', { good: 'grain', dir: 'import', level: 2 }); assert.equal(lv(), 1);
  world.week = 33; cmd('na', 'setTariffLevel', { good: 'grain', dir: 'import', level: 2 }); assert.equal(lv(), 2);
  cmd('na', 'setTariffLevel', { good: 'cloth', dir: 'import', level: 2 }); assert.equal(world.nations.tariffImp[1], 2);   // each good has its own clock
});

test('save migration: protect -> import +2, subsidise -> export -1, embargo stays', () => {
  const { world, tables } = setup();
  world.trade.exceptions = [{ nation: 'na', good: 'grain', kind: 'protect' }, { nation: 'nb', good: 'cloth', kind: 'subsidise' }, { nation: 'na', good: 'cloth', kind: 'embargo' }];
  assert.equal(T.migrateTariffExceptions(world, tables), 2);
  assert.equal(world.nations.tariffImp[0 * 2 + 0], 2); assert.equal(world.nations.tariffExp[1 * 2 + 1], -1);
  assert.deepEqual(world.trade.exceptions, [{ nation: 'na', good: 'cloth', kind: 'embargo' }]);
});

test('landedCost with tariff: markets worked example 5 shape (border value, duty, subsidy)', () => {
  const { world, tables } = setup();
  const p = T.landedCost({ srcPrice: 4, freight: { before: 1, after: 0.5 }, rateSrcToDst: T.fxRate(world, 1, 0),
    tariff: T.tariffRate(world, tables, 0, 1, 0) });
  close(p.border, 5 * 0.5 / 0.995); close(p.duty, 0.125 * p.border); close(p.landed, p.border + 0.5 + p.duty + 0.03 * 2);
  // an export subvention and an import subvention lower it; an export tariff raises it
  const q = T.landedCost({ srcPrice: 4, freight: { before: 1, after: 0.5 }, rateSrcToDst: 0.5, tariff: 0, subsidy: 0.25, impSub: 0.1, expTariff: 0.2 });
  close(q.landed, q.border + 0.5 + 0.2 * 4 * 0.5 - 0.25 * 4 * 0.5 - 0.1 * q.border + 0.03 * 4 * 0.5);
});

test('payAcross: fee, conversion, gold conserved, goldNet = nation cash change x par', () => {
  const { world, ctx } = setup();
  const g0 = goldTotal(world);
  const got = T.payAcross(ctx, HOLDER.OWNERS, 0, HOLDER.HOUSEHOLDS, 2, 100);   // A (par 1) -> B (par 0.5)
  close(got, 0.995 * 100 * 2);
  close(world.nations.ownersCash[0], 1000 - 100 + 0.5);                        // fee to A's owners
  close(world.households.cash[2], 100 + 199);
  close(world.nations.goldNet[0], -99.5); close(world.nations.goldNet[1], 99.5);
  close(goldTotal(world), g0);
  // per nation: delta cash x par = delta goldNet
  close((world.nations.ownersCash[0] + world.nations.treasury[0] + world.households.cash[0] + world.households.cash[1]) - 1700, -99.5);
  close(((world.nations.ownersCash[1] + world.nations.treasury[1] + world.households.cash[2]) - 1600) * 0.5, 99.5);
  // same nation: plain pay, no fee, no gold
  assert.equal(T.payAcross(ctx, HOLDER.HOUSEHOLDS, 0, HOLDER.HOUSEHOLDS, 1, 10), 10);
  close(world.nations.goldNet[0], -99.5);
});

test('chargeTariff and paySubsidy move TRADER money (the owners\' cash)', () => {
  const { world, ctx } = setup();
  world.nations.ownersCash[0] = 100;
  close(T.chargeTariff(ctx, 0, 50, 0.1, 0), 5);
  close(world.nations.ownersCash[0], 95); close(world.nations.treasury[0], 505); close(world.nations.tariffWeek[0], 5);
  close(T.paySubsidy(ctx, 1, 0, 40, 0.1), 4);                // B's treasury pays A's trade sector across the border
  close(world.nations.treasury[1], 496); close(world.nations.ownersCash[0], 95 + 0.995 * 4 * 0.5); close(world.nations.subsidyWeek[1], 4);
});

test('overrides: blockedBy codes, guarantee, close leg, expiry alerts', () => {
  const { world, tables, alerts, cmd, ctx } = setup();
  const r = (o) => T.blockedBy(world, tables, { trader: 0, srcNation: 1, dstNation: 0, srcState: 2, good: 0, legs: [1], ...o });
  assert.equal(r(), null);
  cmd('nb', 'override', { kind: 'embargo', target: 'na', good: 'grain', weeks: 4 });
  assert.equal(r(), 'embargo'); assert.equal(r({ good: 1 }), null);
  cmd('na', 'tariffException', { good: 'grain', kind: 'embargo' });
  assert.equal(r(), 'embargo_good');
  assert.equal(r({ srcNation: 0, srcState: 1 }), null);                       // internal trade not embargoed
  cmd('na', 'override', { kind: 'export_ban', good: 'cloth', state: 's1' });
  const ex = (o) => r({ srcNation: 0, srcState: 1, dstNation: 1, good: 1, ...o });
  assert.equal(ex(), 'export_ban'); assert.equal(ex({ srcState: 0 }), null);
  assert.equal(ex({ dstNation: T.GOLD }), 'export_ban'); assert.equal(ex({ dstNation: 0 }), null);
  cmd('na', 'override', { kind: 'guarantee', good: 'grain', state: 's1' });
  assert.equal(T.guaranteeOf(world, tables, 1, 0), 0); assert.equal(T.guaranteeOf(world, tables, 0, 0), -1);
  cmd('na', 'override', { kind: 'guarantee', good: 'grain', state: 's2' });
  assert.equal(alerts.at(-1).code, 'not_own_state');
  cmd('na', 'override', { kind: 'close_leg', leg: 's1-s2', weeks: 2 });
  assert.equal(world.legs.closed[1], 1);
  assert.equal(r({ good: 1 }), 'closed_leg');
  T.expireOverrides(ctx); assert.equal(alerts.at(-1).kind, 'override-expiring');   // close_leg: until 12, week 10
  world.week = 12; T.expireOverrides(ctx);
  assert.equal(world.legs.closed[1], 0); assert.equal(r({ good: 1 }), null);
  assert.ok(alerts.some((a) => a.kind === 'override-expired' && a.override === 'close_leg'));
  world.week = 14; T.expireOverrides(ctx);                                     // embargo until 14
  assert.ok(!world.trade.overrides.some((o) => o.kind === 'embargo'));
  const i = world.trade.overrides.findIndex((o) => o.kind === 'export_ban');
  cmd('na', 'override', { cancel: i }); assert.equal(ex(), null);
});

test('night 3: with politics running the player tariff is the Tariff law (setTariff rejected "law"); AI and politics-off still set it', () => {
  const { world, alerts, cmd } = setup();
  world.setup = { player: 0 };
  world.politics = {};
  cmd('na', 'setTariff', { level: 2 });
  assert.equal(world.nations.tariffLevel[0], 1, 'the player cannot skip the campaign');
  assert.equal(alerts.at(-1)?.code, 'law');
  cmd('na', 'setTariff', { level: 1 });           // the level it already has: no-op, not a rejection
  assert.equal(alerts.filter((a) => a.code === 'law').length, 1);
  cmd('nb', 'setTariff', { level: 2 });           // an AI nation (its own campaign logic decides)
  assert.equal(world.nations.tariffLevel[1], 2);
  world.politics = undefined;
  cmd('na', 'setTariff', { level: 2 });           // stage A: politics off
  assert.equal(world.nations.tariffLevel[0], 2);
});
