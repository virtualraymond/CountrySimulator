// Phase 2 package C: tariffs, exceptions, overrides, exchange (core/trade/tariffs.js against core/trade/CONTRACTS.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../core/trade/tariffs.js';
import { HOLDER, cashCell } from '../core/money.js';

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

test('init, tariff rates and exceptions (markets s.6)', () => {
  const { world, tables, alerts, cmd } = setup();
  assert.deepEqual([...world.nations.tariffLevel], [1, 0]);
  assert.deepEqual([...world.nations.par], [1, 0.5]);
  close(T.fxRate(world, 0, 1), 2); close(T.fxRate(world, 1, T.GOLD), 0.5);
  assert.equal(T.tariffRate(world, tables, 0, 0, 0), 0);          // internal
  close(T.tariffRate(world, tables, 0, 1, 0), 0.10);
  close(T.tariffRate(world, tables, 0, T.GOLD, 0), 0.10);         // overseas source is foreign
  assert.equal(T.tariffRate(world, tables, T.GOLD, 0, 0), 0);     // exports to regions: no tariff
  cmd('na', 'tariffException', { good: 'grain', kind: 'protect' });
  close(T.tariffRate(world, tables, 0, 1, 0), 0.35);
  cmd('na', 'setTariff', { level: 2 });
  close(T.tariffRate(world, tables, 0, 1, 0), 0.50);
  cmd('na', 'tariffException', { good: 'grain', kind: 'embargo' });  // replaces protect
  assert.equal(world.trade.exceptions.length, 1);
  assert.equal(T.tariffRate(world, tables, 0, 1, 0), -1);
  cmd('nb', 'tariffException', { good: 'cloth', kind: 'subsidise' });
  close(T.subsidyRate(world, tables, 1, 1), 0.10); assert.equal(T.subsidyRate(world, tables, 1, 0), 0);
  cmd('na', 'tariffException', { good: 'cloth', kind: 'protect' });
  cmd('na', 'tariffException', { good: 'cloth', kind: null });
  assert.equal(world.trade.exceptions.filter((e) => e.nation === 'na').length, 1);
  // cap = 2 + floor(2 / 6) = 2: a third exception is refused
  cmd('na', 'tariffException', { good: 'cloth', kind: 'protect' });
  world.trade.exceptions.push({ nation: 'na', good: 'x', kind: 'protect' });
  cmd('na', 'tariffException', { good: 'cloth', kind: 'subsidise' });
  assert.equal(alerts.at(-1).code, 'over_cap');
});

test('landedCost with tariff: markets worked example 5 shape (border value, duty, subsidy)', () => {
  const { world, tables } = setup();
  const p = T.landedCost({ srcPrice: 4, freight: { before: 1, after: 0.5 }, rateSrcToDst: T.fxRate(world, 1, 0),
    tariff: T.tariffRate(world, tables, 0, 1, 0) });
  close(p.border, 5 * 0.5 / 0.995); close(p.duty, 0.1 * p.border); close(p.landed, p.border + 0.5 + p.duty + 0.03 * 2);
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

const traderCash = (() => { try { cashCell({ trade: { cash: [0] } }, HOLDER.TRADER, 0); return true; } catch { return false; } })();
test('chargeTariff and paySubsidy move TRADER money', { skip: !traderCash && 'money.cashCell does not know TRADER yet (integration)' }, () => {
  const { world, ctx } = setup();
  world.trade.cash = new Float64Array([100, 100]);
  close(T.chargeTariff(ctx, 0, 50, 0.1, 0), 5);
  close(world.trade.cash[0], 95); close(world.nations.treasury[0], 505); close(world.nations.tariffWeek[0], 5);
  close(T.paySubsidy(ctx, 1, 0, 40, 0.1), 4);                // B's treasury pays A's trade sector across the border
  close(world.nations.treasury[1], 496); close(world.trade.cash[0], 95 + 0.995 * 4 * 0.5); close(world.nations.subsidyWeek[1], 4);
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
