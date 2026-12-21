import { economyFixture } from './economy-fixture.js';
// Full subsidy as a player toggle (levies.js): on or off per building type per nation, the treasury covers losses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { dateOf } from '../core/state.js';
import { createSim } from '../core/tick.js';
import { moneyTotal, HOLDER } from '../core/money.js';
import { LINE, N_LINE } from '../core/fiscal/consts.js';
import { COMMANDS } from '../core/fiscal/index.js';
import { runNudges, fullSubsidyOf, CARRIERS, SUBSIDISED } from '../core/fiscal/levies.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);
const A = 0, B = 1;

function setup() {
  const sim = createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836 }), { world } = sim;
  world.week = 1;
  const alerts = [];
  const ctx = { world, tables: sim.tables, rng: sim.rng, date: dateOf(1, world.startYear), scratch: {}, alerts, reasons: [], issued: [],
    handlers: { ...COMMANDS }, issue() {}, reason() {}, alert(a) { alerts.push(a); world.alerts.push(a); } };
  const send = (args) => COMMANDS.nudge(ctx, { kind: 'nudge', nation: 't5_a', args });
  const mill = world.buildings.findIndex((x) => x.type === 'mill' && world.states.nation[x.state] === A);
  assert.ok(mill >= 0);
  return { sim, world, ctx, send, alerts, mill, bd: world.buildings[mill] };
}
const losing = (bd, loss) => { bd.acct.profit = -loss; };

test('a new game has no fiscal.fullSubsidy field; the carriers are the default list', () => {
  const { world } = setup();
  assert.equal(world.fiscal.fullSubsidy, undefined);
  assert.deepEqual(fullSubsidyOf(world, A), [...SUBSIDISED]);
});

test('adding a type pays its loss from the treasury (Subsidies line) and flags the building; the field appears only then', () => {
  const { world, ctx, send, alerts, bd } = setup();
  send({ kind: 'subsidy', type: 'mill', on: true });
  assert.deepEqual(alerts, []);
  assert.deepEqual(world.fiscal.fullSubsidy[A], [...SUBSIDISED, 'mill']);
  assert.deepEqual(world.fiscal.fullSubsidy[B], [...SUBSIDISED], 'other nations keep the carriers');
  losing(bd, 120);
  const t0 = world.nations.treasury[A], c0 = bd.cash, m0 = moneyTotal(world), s0 = world.flows.spendWeek[A * N_LINE + LINE.SUBSIDIES];
  runNudges(ctx);
  assert.equal(bd.subsidised, true);
  assert.ok(Math.abs(t0 - world.nations.treasury[A] - 120) < 1e-6);
  assert.ok(Math.abs(bd.cash - c0 - 120) < 1e-6);
  assert.ok(Math.abs(world.flows.spendWeek[A * N_LINE + LINE.SUBSIDIES] - s0 - 120) < 1e-6);
  assert.ok(Math.abs(moneyTotal(world) - m0) < 1e-6);
  assert.ok(world.fiscal.subsidyTotal[A] >= 120);
});

test('switching a type off stops the payment and clears bd.subsidised next week; no on = toggle', () => {
  const { world, ctx, send, bd } = setup();
  send({ kind: 'subsidy', type: 'mill' });                           // toggle: on
  assert.ok(fullSubsidyOf(world, A).includes('mill'));
  losing(bd, 50); runNudges(ctx);
  assert.equal(bd.subsidised, true);
  send({ kind: 'subsidy', type: 'mill' });                           // toggle: off
  assert.ok(!fullSubsidyOf(world, A).includes('mill'));
  losing(bd, 50);
  const t0 = world.nations.treasury[A];
  runNudges(ctx);
  assert.equal(bd.subsidised, false);
  assert.equal(world.nations.treasury[A], t0);
});

test('a carrier can be switched off (default on) and back on', () => {
  const { world, send, alerts } = setup();
  const carrier = CARRIERS.find((c) => T5.buildings.index.has(c));
  if (!carrier) { send({ kind: 'subsidy', type: 'mill', on: true }); }
  else {
    send({ kind: 'subsidy', type: carrier, on: false });
    assert.deepEqual(alerts, []);
    assert.ok(!fullSubsidyOf(world, A).includes(carrier));
    assert.ok(fullSubsidyOf(world, B).includes(carrier));
    send({ kind: 'subsidy', type: carrier, on: true });
    assert.ok(fullSubsidyOf(world, A).includes(carrier));
  }
});

test('bad input is refused; an old save\'s rate subsidy record becomes "type in the list"', () => {
  const { world, ctx, send, alerts } = setup();
  send({ kind: 'subsidy', type: 'nonesuch', on: true });
  send({ kind: 'subsidy', type: 'mill', on: 'yes' });
  assert.deepEqual(alerts.filter((a) => a.kind === 'command-rejected').map((a) => a.code), ['unknown_type', 'range']);
  world.fiscal.nudges = [{ id: 9, nation: A, kind: 'subsidy', type: 'farm', state: -1, building: null, rate: 0.05, until: 1e9 }];
  runNudges(ctx);
  assert.ok(fullSubsidyOf(world, A).includes('farm'));
  assert.equal(world.fiscal.nudges.length, 0);
});

// ---- per building (Victoria 3 SET_SUBSIDIZED): the order is on the building, any owner
test('subsidise ONE state-owned building: its loss is paid, a sibling of the same type is not; money is conserved', () => {
  const { world, ctx, send, alerts } = setup();
  const [b1, b2] = world.buildings.filter((x) => x.type === 'mill' && world.states.nation[x.state] === A);
  assert.ok(b1 && b2, 'two mills in nation A');
  b1.ownerType = HOLDER.TREASURY;                       // state-owned: it was excluded before
  send({ kind: 'subsidy', building: b1.id, on: true });
  assert.deepEqual(alerts, []);
  assert.equal(b1.subsidyOrder, true); assert.equal(b2.subsidyOrder, undefined);
  assert.ok(!fullSubsidyOf(world, A).includes('mill'), 'the type list is untouched by a per-building order');
  losing(b1, 90); losing(b2, 70);
  const t0 = world.nations.treasury[A], m0 = moneyTotal(world);
  runNudges(ctx);
  assert.equal(b1.subsidised, true); assert.equal(b2.subsidised, undefined);
  assert.ok(Math.abs(t0 - world.nations.treasury[A] - 90) < 1e-6, 'only the ordered building is paid');
  assert.ok(Math.abs(moneyTotal(world) - m0) < 1e-6);
  assert.equal(b1.subsidyWeek, 90);
  // stopping it on this building only
  send({ kind: 'subsidy', building: b1.id, on: false });
  assert.equal(b1.subsidyOrder, false);
  losing(b1, 90);
  const t1 = world.nations.treasury[A];
  runNudges(ctx);
  assert.equal(world.nations.treasury[A], t1); assert.equal(b1.subsidised, false);
});

test('a type-wide order sets every building of the type in the nation and keeps the type list as the default; plots and the construction sector never', () => {
  const { world, ctx, send, alerts } = setup();
  const mills = world.buildings.filter((x) => x.type === 'mill' && world.states.nation[x.state] === A);
  const foreign = world.buildings.find((x) => x.type === 'mill' && world.states.nation[x.state] === B);
  send({ kind: 'subsidy', type: 'mill', on: true });
  assert.ok(mills.every((b) => b.subsidyOrder === true));
  assert.ok(fullSubsidyOf(world, A).includes('mill'));
  assert.ok(!foreign || foreign.subsidyOrder === undefined, 'another nation\'s buildings are untouched');
  send({ kind: 'subsidy', type: 'mill', on: false });
  assert.ok(mills.every((b) => b.subsidyOrder === false));
  send({ kind: 'subsidy', building: 'no-such-building', on: true });
  send({ kind: 'subsidy', building: foreign?.id ?? mills[0].id + 'x', on: true });
  assert.deepEqual(alerts.filter((a) => a.kind === 'command-rejected').map((a) => a.code), ['unknown_building', foreign ? 'not_own_building' : 'unknown_building']);
  mills[0].closed = true;
  losing(mills[0], 50);
  const t0 = world.nations.treasury[A];
  mills[0].subsidyOrder = true;
  runNudges(ctx);
  assert.equal(world.nations.treasury[A], t0, 'a closed building is never paid');
});
