// Trade-agreement answer (V3 25_trade_privilege) and Power Blocs (V3 Trade League): design/unrest-diplomacy.md Diplomacy.
// Light: test5 worlds (two nations), state set by hand, no long runs. Walks the player's goal: form, invite, trade tariff-free, leave.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, COMMAND_HANDLERS } from '../core/tick.js';
import { NG, NLG, L, BLOC } from '../core/politics/consts.js';
import { lawInfo } from '../core/politics/laws.js';
import { answerScore, aiAccepts, agreementFactor } from '../core/politics/diplomacy.js';
import { blocOf, blocLed, advantage, leverageState, inviteScore, checkInvite, checkLeave, checkForm, monthEnd, resetBlocCache } from '../core/politics/blocs.js';
import { perLevel, resized, UNITS_PER_LEVEL } from '../core/trade/centre.js';
import * as aiBlocs from '../core/ai/blocs.js';
import { fillMissing } from '../saves/migrations.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), new URL('test5/', MAPS)]);
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);
const fresh = () => createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836 });
const A = T5.nations.index.get('t5_a'), B = T5.nations.index.get('t5_b');
const ctxOf = (sim) => ({ world: sim.world, tables: sim.tables, rng: sim.rng, scratch: {}, date: { month: 0 }, handlers: COMMAND_HANDLERS,
  reasons: [], alerts: [], issued: [], reason(r) { this.reasons.push(r); }, alert(a) { this.alerts.push(a); }, issue(c) { this.issued.push(c); } });
const send = (ctx, nation, kind, args = {}) => COMMAND_HANDLERS[kind](ctx, { kind, nation: T5.nations.rows[nation].id, args });
const zeroClout = (P) => { for (let i = 0; i < P.clout.length; i++) P.clout[i] = 0; };
const setBook = (world, imp, exp, v) => { world.trade.book.year[(imp * world.dims.nNations + exp) * world.dims.nGoods] = v; };

function setup() {
  const sim = fresh(), { world } = sim;
  world.nations.outputYear[A] = 100000; world.nations.outputYear[B] = 40000;
  zeroClout(world.politics);
  world.diplo.rel.fill(60);
  return sim;
}

test('answer score parts add up: give and receive by relative GDP and trade, no groups', () => {
  const sim = setup(), { world, tables } = sim;
  setBook(world, A, B, 100); setBook(world, B, A, 108);      // 208 a year both ways = 4 a week
  // asker A (100,000) and answerer B (40,000): cmp = 5 x 60,000 / 100,000 = 3; the smaller GDP 40,000 (floor 30,000)
  const s = answerScore(world, tables, B, A);
  near(s.give.base, -25); near(s.give.gdp, 6); near(s.give.trade, 5);                 // 2 x 3; 50,000 x 4 / 40,000
  near(s.receive.base, -5); near(s.receive.gdp, 10); near(s.receive.trade, 10);       // 4 x 3 clamped to 10; 100,000 x 4 / 40,000 = 10
  assert.equal(s.econ, 0); near(s.groups, 0);
  near(s.score, -14 + 15);
  near(s.score, s.give.base + s.give.gdp + s.give.trade + s.receive.base + s.receive.gdp + s.receive.trade + s.econ + s.groups);
  const ctx = ctxOf(sim);
  assert.equal(aiAccepts(ctx, B, A, 'pact'), true);
  // no trade: both trade parts fall to their floors (1 and 1)
  setBook(world, A, B, 0); setBook(world, B, A, 0);
  near(answerScore(world, tables, B, A).score, (-25 + 6 + 1) + (-5 + 10 + 1));
  // the smaller asker: cmp -3 -> -6 and -10 (clamped from -12)
  const r = answerScore(world, tables, A, B);
  near(r.give.gdp, -6); near(r.receive.gdp, -10);
});

test('a Planned economy on exactly one side costs 50; on both sides nothing', () => {
  const sim = setup(), { world, tables } = sim, P = world.politics, info = lawInfo(tables);
  setBook(world, A, B, 100); setBook(world, B, A, 108);
  const base = answerScore(world, tables, B, A).score;
  const row = info.ids.indexOf('economic_system.planned_economy');
  P.law[A * NLG + L.ECONOMIC_SYSTEM] = info.stepOf[row];
  near(answerScore(world, tables, B, A).score, base - 50); assert.equal(answerScore(world, tables, B, A).econ, -50);
  assert.equal(aiAccepts(ctxOf(sim), B, A, 'pact'), false);
  P.law[B * NLG + L.ECONOMIC_SYSTEM] = info.stepOf[row];
  assert.equal(answerScore(world, tables, B, A).econ, 0);
});

test('groups: clout x stance on free trade x 12.5 enters the score; relations minimums stay the gate', () => {
  const sim = setup(), { world, tables } = sim, P = world.politics;
  const free = answerScore(world, tables, B, A).groups;
  assert.equal(free, 0);
  for (let g = 0; g < NG; g++) P.clout[B * NG + g] = 1 / NG;
  const s = answerScore(world, tables, B, A);
  near(s.groups, s.groupParts.reduce((t, v) => t + v, 0));
  world.diplo.rel[B * world.dims.nNations + A] = 10;                      // under the pact bar of 40
  assert.equal(aiAccepts(ctxOf(sim), B, A, 'pact'), false);
});

test('the player forms a bloc, invites a smaller neighbour, they trade tariff-free, and the member leaves only once leverage falls', () => {
  const sim = setup(), { world, tables } = sim, D = world.diplo, nN = world.dims.nNations, ctx = ctxOf(sim);
  assert.equal(checkForm(ctx, B), 'minor');                                // GDP 40,000 is under the 70,000 average
  assert.equal(checkForm(ctx, A), null);
  send(ctx, A, 'formBloc');
  const bloc = blocLed(D, A);
  assert.ok(bloc && bloc.members.length === 1 && bloc.cohesion >= 0 && bloc.cohesion <= 100);
  assert.equal(D.union[A], -1, 'one member: inactive, no customs union');
  assert.equal(checkForm(ctx, A), 'in_bloc');
  assert.equal(checkInvite(ctx, A, B), 'leverage');                         // no leverage yet
  // leverage drifts toward its target at the month end: 2% of the gap, at least 1, a week
  const st = leverageState(world, tables), target = st.target(0, B);
  assert.ok(target > 0);
  let v = 0; for (let k = 0; k < 4; k++) { const gap = target - v, step = Math.max(1, Math.abs(gap) * 0.02); v = Math.abs(gap) <= step ? target : v + step * Math.sign(gap); }
  monthEnd(ctx, 4); near(D.leverage[A * nN + B], v, 1e-9);
  // set the state so the advantage is over 200 and cohesion is fine
  D.leverage[A * nN + B] = 900; bloc.cohesion = 70;
  assert.ok(advantage(world, tables, A, B) >= 200);
  const sc = inviteScore(world, tables, A, B);
  near(sc.score, sc.parts.base + sc.parts.leverage + sc.parts.own + sc.parts.bloc); assert.ok(sc.score >= BLOC.ACCEPT);
  assert.equal(checkInvite(ctx, A, B), null);
  send(ctx, A, 'inviteToBloc', { target: 'ignored' });                      // unknown target: rejected
  assert.equal(blocOf(D, B), null);
  send(ctx, A, 'inviteToBloc', { target: T5.nations.rows[B].id });
  assert.equal(blocOf(D, B), bloc); assert.deepEqual(bloc.members, [A, B]);
  assert.ok(ctx.alerts.some((a) => a.kind === 'bloc' && a.act === 'bloc_joined_invited'));
  // active: customs union both ways, outsiders' tariff is the leader's
  assert.equal(D.union[A], A); assert.equal(D.union[B], A);
  assert.equal(agreementFactor(world, A, B), 0); assert.equal(agreementFactor(world, B, A), 0);
  // the leader's trade centres handle 25% more per level; a member's do not
  near(perLevel(world, A) / UNITS_PER_LEVEL, 1.25); assert.equal(perLevel(world, B), UNITS_PER_LEVEL);
  near(resized(1, 1.25 * UNITS_PER_LEVEL, perLevel(world, A)), 1); assert.ok(resized(1, 1.25 * UNITS_PER_LEVEL) > 1);
  // leaving: not for 6 months, not while the leader's advantage is over 30
  assert.equal(checkLeave(ctx, B), 'cooldown');
  world.week += BLOC.LEAVE_WEEKS;
  resetBlocCache(world);
  assert.equal(checkLeave(ctx, B), 'leverage');
  send(ctx, B, 'leaveBloc'); assert.equal(blocOf(D, B), bloc, 'the order was refused');
  D.leverage[A * nN + B] = 0;
  assert.equal(checkLeave(ctx, B), null);
  send(ctx, B, 'leaveBloc');
  assert.equal(blocOf(D, B), null); assert.equal(D.union[B], -1); assert.equal(D.union[A], -1);
  assert.equal(agreementFactor(world, A, B), 1);
  // the leader leaving disbands the bloc; forming again waits 24 months
  send(ctx, A, 'leaveBloc'); assert.equal(D.blocs.length, 0);
  assert.equal(checkForm(ctx, A), 'cooldown');
});

test('a declined invitation costs relations both ways and bars a new invite for two years', () => {
  const sim = setup(), { world, tables } = sim, D = world.diplo, nN = world.dims.nNations, ctx = ctxOf(sim);
  send(ctx, A, 'formBloc');
  const bloc = blocLed(D, A);
  D.leverage[A * nN + B] = 900; bloc.cohesion = 5;                          // a failing bloc: its cohesion term sinks the score
  assert.ok(inviteScore(world, tables, A, B).score < BLOC.ACCEPT);
  const before = D.memory.length;
  send(ctx, A, 'inviteToBloc', { target: T5.nations.rows[B].id });
  assert.equal(blocOf(D, B), null); assert.equal(D.memory.length, before + 1); assert.equal(D.memory.at(-1).value, -50);
  assert.equal(checkInvite(ctx, A, B), 'declined');
  world.week += 104; assert.notEqual(checkInvite(ctx, A, B), 'declined');
});

test('an AI nation forms a bloc and invites by the same rules, recording its reasons', () => {
  const sim = setup(), { world, tables } = sim, D = world.diplo, nN = world.dims.nNations, ctx = ctxOf(sim);
  world.ai.isAI.fill(1);
  aiBlocs.run(ctx, A);
  assert.deepEqual(ctx.issued.map((c) => c.kind), ['formBloc']);
  assert.ok(world.ai.recent[A].some((r) => r.act === 'bloc_form'));
  send(ctx, A, 'formBloc');
  ctx.issued.length = 0;
  aiBlocs.run(ctx, A);
  assert.equal(ctx.issued.length, 0, 'no leverage yet: no invitation');
  D.leverage[A * nN + B] = 900; blocLed(D, A).cohesion = 70;
  aiBlocs.run(ctx, A);
  assert.deepEqual(ctx.issued.map((c) => [c.kind, c.args.target]), [['inviteToBloc', T5.nations.rows[B].id]]);
  assert.ok(world.ai.recent[A].some((r) => r.act === 'bloc_invite'));
  const cmd = ctx.issued[0];
  send(ctx, A, cmd.kind, cmd.args);
  assert.equal(blocOf(D, B)?.leader, A);
  // B, a member whose invite score for its own bloc is under 0, leaves once it may
  const blocA = blocLed(D, A); blocA.cohesion = 5; world.week += 30; D.leverage[A * nN + B] = 0; resetBlocCache(world);
  assert.ok(inviteScore(world, tables, A, B).score < 0);
  ctx.issued.length = 0;
  aiBlocs.run(ctx, B);
  assert.deepEqual(ctx.issued.map((c) => c.kind), ['leaveBloc']);
});

test('an old save with a two-nation customs union loads: the union drops to a trade agreement and the blocs are empty', () => {
  const sim = setup(), { world } = sim, D = world.diplo, nN = world.dims.nNations;
  D.agree[A * nN + B] = D.agree[B * nN + A] = 3; D.union[A] = D.union[B] = A; D.sway = new Float64Array(nN * nN);
  delete D.blocs; delete D.leverage; delete D.blocCooldown; delete D.declined;
  const filled = fillMissing(world, setup().world);
  assert.equal(D.agree[A * nN + B], 2); assert.equal(D.agree[B * nN + A], 2);
  assert.equal(D.union[A], -1); assert.equal(D.union[B], -1); assert.equal(D.sway, undefined);
  assert.deepEqual(D.blocs, []); assert.equal(D.leverage.length, nN * nN); assert.ok(filled.includes('diplo.blocs'));
  assert.equal(agreementFactor(world, A, B), 0.4);
});
