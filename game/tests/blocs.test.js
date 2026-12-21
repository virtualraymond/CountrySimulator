import { economyFixture } from './economy-fixture.js';
// Trade-agreement answer (V3 25_trade_privilege) and Power Blocs (V3 Trade League): design/unrest-diplomacy.md Diplomacy.
// Light: chain worlds (two nations), state set by hand, no long runs. Walks the player's goal: form, invite, trade tariff-free, leave.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek, COMMAND_HANDLERS } from '../core/tick.js';
import { NG, NLG, L, BLOC, PRINCIPLES } from '../core/politics/consts.js';
import { lawInfo } from '../core/politics/laws.js';
import { answerScore, aiAccepts, agreementFactor } from '../core/politics/diplomacy.js';
import { blocOf, blocLed, advantage, leverageState, inviteScore, checkInvite, checkLeave, checkForm, checkAdopt, monthEnd, resetBlocCache, syncUnion } from '../core/politics/blocs.js';
import { fx as principleFx, embargoBarred, levelOf } from '../core/politics/principles.js';
import { blocCardView } from '../worker/blocview.js';
import { runCards } from '../core/events/cards.js';
import { lawOpen } from '../core/politics/laws.js';
import * as people from '../core/people.js';
import { COL, NCOL_FLOW } from '../core/pop/params.js';
import { perLevel, resized, UNITS_PER_LEVEL } from '../core/trade/centre.js';
import * as aiBlocs from '../core/ai/blocs.js';
import { fillMissing } from '../saves/migrations.js';
import { checkChange, swapPick, resistance } from '../core/politics/blocs.js';
import { buildCut } from '../core/politics/principles.js';
import { tradeView } from '../core/trade/centre.js';
import { buildPlan } from '../worker/build-plan.js';
import { explain } from '../worker/explain/index.js';
import { blocsView } from '../worker/blocview.js';
import { principlesHtml } from '../ui/screens/diplomacy.js';
import { methodOpen, stepOpen, mixLock } from '../core/research/gates.js';
import { principleMethods } from '../core/research/automethods.js';
import { switchNow } from '../core/finance/firms.js';
import * as inv from '../core/finance/investment.js';
import { schoolState, stepSize, SCHOOLS, schoolsLevel } from '../core/progress/schools.js';
import { levelCost } from '../core/politics/bureaucracy.js';
import { spreadMult } from '../core/research/research.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);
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
  assert.deepEqual(ctx.issued.map((c) => c.kind), ['adoptPrinciple'], 'no leverage yet: no invitation, only the free principle pick');
  D.leverage[A * nN + B] = 900; blocLed(D, A).cohesion = 70;
  ctx.issued.length = 0;
  aiBlocs.run(ctx, A);
  assert.deepEqual(ctx.issued.filter((c) => c.kind !== 'adoptPrinciple').map((c) => [c.kind, c.args.target]), [['inviteToBloc', T5.nations.rows[B].id]]);
  assert.ok(world.ai.recent[A].some((r) => r.act === 'bloc_invite'));
  const cmd = ctx.issued.find((c) => c.kind === 'inviteToBloc');
  send(ctx, A, cmd.kind, cmd.args);
  assert.equal(blocOf(D, B)?.leader, A);
  // B, a member whose invite score for its own bloc is under 0, leaves once it may
  const blocA = blocLed(D, A); blocA.cohesion = 5; world.week += 30; D.leverage[A * nN + B] = 0; resetBlocCache(world);
  assert.ok(inviteScore(world, tables, A, B).score < 0);
  ctx.issued.length = 0;
  aiBlocs.run(ctx, B);
  assert.deepEqual(ctx.issued.map((c) => c.kind), ['leaveBloc']);
});

// ---------------------------------------------------------------- principles (consts.js PRINCIPLES; V3 common/power_bloc_principles)

/** an active two-member bloc led by A with B in it, the leader's mandates set */
function bloc2(sim, mandates = 0) {
  const { world } = sim, D = world.diplo, nN = world.dims.nNations, ctx = ctxOf(sim);
  send(ctx, A, 'formBloc');
  D.leverage[A * nN + B] = 900; blocLed(D, A).cohesion = 70;
  send(ctx, A, 'inviteToBloc', { target: T5.nations.rows[B].id });
  const bloc = blocLed(D, A);
  assert.equal(bloc.members.length, 2);
  bloc.mandates = mandates;
  return { ctx, bloc };
}

test('a bloc buys Food standardization with its free formation pick, then upgrades with mandates: V3 numbers, 4 groups at most, 13 weeks between new groups', () => {
  const sim = setup(), { world } = sim;
  const { ctx, bloc } = bloc2(sim);
  assert.equal(bloc.free, 1);
  send(ctx, A, 'adoptPrinciple', { group: 'food_standardization' });
  assert.equal(bloc.principles.food_standardization, 1); assert.equal(bloc.free, 0); assert.equal(bloc.mandates, 0, 'the formation pick is free');
  near(principleFx(world, B, 'agri'), 0.1); near(principleFx(world, B, 'mortality'), 0); near(principleFx(world, A, 'agri'), 0.1);
  // a second new group: no mandate and inside the 13-week cooldown (the cooldown is checked first)
  assert.equal(checkAdopt(ctx, A, 'transport'), 'cooldown');
  world.week += PRINCIPLES.COOLDOWN_WEEKS;
  assert.equal(checkAdopt(ctx, A, 'transport'), 'mandates');
  bloc.mandates = 3;
  // an upgrade is not held back by the cooldown but restarts it; the level block REPLACES the lower one (agri stays 10%, deaths -10% from level 2)
  send(ctx, A, 'adoptPrinciple', { group: 'food_standardization' });
  assert.equal(bloc.principles.food_standardization, 2); assert.equal(bloc.mandates, 2);
  near(principleFx(world, B, 'agri'), 0.1); near(principleFx(world, B, 'mortality'), -0.1);
  assert.equal(checkAdopt(ctx, A, 'transport'), 'cooldown');
  // four groups at most
  for (const g of ['transport', 'construction', 'internal_trade']) {
    world.week += PRINCIPLES.COOLDOWN_WEEKS; bloc.mandates = 3;
    assert.equal(checkAdopt(ctx, A, g), null); send(ctx, A, 'adoptPrinciple', { group: g });
  }
  assert.equal(Object.keys(bloc.principles).length, 4);
  world.week += PRINCIPLES.COOLDOWN_WEEKS; bloc.mandates = 3;
  assert.equal(checkAdopt(ctx, A, 'external_trade'), 'too_many');
  send(ctx, A, 'adoptPrinciple', { group: 'food_standardization' }); assert.equal(bloc.principles.food_standardization, 3);
  assert.equal(checkAdopt(ctx, A, 'food_standardization'), 'maxed');
  // groups add up: infrastructure from Internal trade 10% + Transport 10%; the construction speed comes at level 2 only
  near(principleFx(world, B, 'infra'), 0.2); near(principleFx(world, B, 'buildSpeed'), 0);
  assert.equal(checkAdopt(ctx, B, 'transport'), 'not_leader');
});

test('Market unification is closed to a Trade League (V3 blocking_identity), so its members may still embargo each other', () => {
  const sim = setup(), { world } = sim;
  const { ctx, bloc } = bloc2(sim);
  assert.equal(checkAdopt(ctx, A, 'market_unification'), 'identity');
  send(ctx, A, 'adoptPrinciple', { group: 'market_unification' });
  assert.equal(levelOf(bloc, 'market_unification'), 0);
  assert.ok(!embargoBarred(world, A, B));
  send(ctx, A, 'override', { kind: 'embargo', target: T5.nations.rows[B].id, weeks: 4 });
  assert.equal(world.trade.overrides.length, 1);
});

test('Advanced research: a member cannot enact the No Schools law', () => {
  const sim = setup(), { world } = sim;
  const { ctx } = bloc2(sim);
  assert.equal(lawOpen(ctx, people, B, L.EDUCATION, 0).code === 'bloc_schools', false);
  send(ctx, A, 'adoptPrinciple', { group: 'advanced_research' });
  assert.deepEqual(lawOpen(ctx, people, B, L.EDUCATION, 0), { ok: false, code: 'bloc_schools' });
  near(principleFx(world, B, 'schoolsCost'), -0.1); near(principleFx(world, B, 'instSpeed'), 0.25); near(principleFx(world, B, 'spread'), 0.05);
  // the Schools institution under the principle: grows 25% faster, a level costs 10% less Bureaucracy (levelCost), tech spread x level
  world.nations.education = world.nations.education ?? new Int8Array(world.dims.nNations).fill(2);
  world.nations.education[B] = 2;
  const S = schoolState(world, sim.tables);
  S.level[B] = 5; S.size[B] = 1;
  stepSize(world, sim.tables);
  near(S.size[B], 1 + SCHOOLS.SIZE_WEEK * 1.25);
  const plain = levelCost(world, sim.tables, B) / 0.9;
  near(levelCost(world, sim.tables, B), plain * 0.9);
  near(spreadMult(world, B, 0) / spreadMult({ ...world, schools: { ...world.schools, size: [0, 0] } }, B, 0), 1 + 0.05 * schoolsLevel(world, B));
});

test('an AI leader\'s invite to the player arrives as a card with the score parts; accepting makes the player a member, declining costs relations and bars an invite', () => {
  for (const choice of ['A', 'B']) {
    const sim = setup(), { world, tables } = sim, D = world.diplo, nN = world.dims.nNations, ctx = ctxOf(sim);
    world.ai.isAI.fill(1); world.ai.isAI[B] = 0; world.setup = { ...(world.setup ?? {}), player: B };
    send(ctx, A, 'formBloc');
    D.leverage[A * nN + B] = 900; blocLed(D, A).cohesion = 70;
    ctx.issued.length = 0;
    aiBlocs.run(ctx, A);
    const cmd = ctx.issued.find((c) => c.kind === 'inviteToBloc');
    assert.ok(cmd, 'the AI leader invites the human nation');
    send(ctx, A, cmd.kind, cmd.args);
    const card = world.events.cards.find((c) => c.event === 'BLOC_INVITE' && c.nation === B);
    assert.ok(card, 'the invite is a card'); assert.equal(blocOf(D, B), null, 'not joined before the player answers');
    const v = blocCardView(world, tables, card), s = inviteScore(world, tables, A, B);
    near(v.score, Math.round(s.score * 100) / 100); assert.deepEqual(Object.keys(v.parts), ['base', 'leverage', 'own', 'bloc']);
    send(ctx, A, cmd.kind, cmd.args); assert.equal(world.events.cards.filter((c) => c.event === 'BLOC_INVITE').length, 1, 'one card, not one a month');
    send(ctx, B, 'event_choose', { card: card.id, choice });
    const mem = D.memory.length;
    runCards(ctx);
    if (choice === 'A') { assert.equal(blocOf(D, B)?.leader, A); assert.equal(D.union[B], A); }
    else {
      assert.equal(blocOf(D, B), null); assert.equal(D.memory.length, mem + 1); assert.equal(D.memory.at(-1).value, -50);
      assert.equal(checkInvite(ctx, A, B), 'declined');
    }
  }
});

test('an unanswered invite lapses without a penalty; an AI nation\'s request to the player\'s bloc is a card too', () => {
  const sim = setup(), { world } = sim, D = world.diplo, nN = world.dims.nNations, ctx = ctxOf(sim);
  world.ai.isAI.fill(1); world.ai.isAI[B] = 0; world.setup = { ...(world.setup ?? {}), player: B };
  // the player leads the bloc, the AI nation A asks to join
  world.nations.outputYear[B] = 100000; world.nations.outputYear[A] = 40000;
  send(ctx, B, 'formBloc');
  D.leverage[A * nN + B] = 0; D.leverage[B * nN + A] = 900; blocLed(D, B).cohesion = 70;
  ctx.issued.length = 0;
  aiBlocs.run(ctx, A);
  const ask = ctx.issued.find((c) => c.kind === 'askToJoin');
  assert.ok(ask, 'the AI nation asks the player\'s bloc');
  send(ctx, A, ask.kind, ask.args);
  const card = world.events.cards.find((c) => c.event === 'BLOC_ASK' && c.nation === B);
  assert.ok(card); assert.equal(blocCardView(world, sim.tables, card).kind, 'ask');
  send(ctx, B, 'event_choose', { card: card.id, choice: 'A' });
  runCards(ctx);
  assert.equal(blocOf(D, A)?.leader, B, 'accepting makes the nation a member');
  // a lapsed invite: no memory entry, but no new invite for 26 weeks
  const sim2 = setup(), w2 = sim2.world, D2 = w2.diplo, ctx2 = ctxOf(sim2);
  w2.setup = { ...(w2.setup ?? {}), player: B };
  send(ctx2, A, 'formBloc'); D2.leverage[A * w2.dims.nNations + B] = 900; blocLed(D2, A).cohesion = 70;
  send(ctx2, A, 'inviteToBloc', { target: T5.nations.rows[B].id });
  const mem = D2.memory.length; w2.week += 5;
  runCards(ctx2);
  assert.equal(blocOf(D2, B), null); assert.equal(D2.memory.length, mem); assert.equal(checkInvite(ctx2, A, B), 'declined');
  w2.week += 30; assert.notEqual(checkInvite(ctx2, A, B), 'declined');
});

test('the principles change real numbers: a member farm makes 10% more, deaths fall 10% (Food standardization level 2), on the Aurelith start', async () => {
  const G = (p) => new URL(`../${p}`, import.meta.url);
  const { tables, hash } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
  const mk = (principles) => {
    const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
    if (principles) {
      const D = sim.world.diplo;
      D.blocs.push({ leader: 0, members: [0, 1], cohesion: 50, mandateProgress: 0, mandates: 0, formed: 0, joined: { 0: 0, 1: 0 }, principles, free: 0, principleWeek: -1e9 });
      syncUnion(D);
    }
    return sim;
  };
  const farms = (sim, n) => sim.world.buildings.filter((b) => b.type === 'farm' && sim.world.states.nation[b.state] === n).reduce((t, b) => t + (b.acct?.made ?? 0), 0);
  const died = (sim, n) => { let d = 0; for (let s = 0; s < sim.world.dims.nStates; s++) if (sim.world.states.nation[s] === n) d += sim.world.flows.pop[s * NCOL_FLOW + COL.DIED]; return d; };
  const a = mk(null), b = mk({ food_standardization: 2 });
  runWeek(a); runWeek(b);
  assert.ok(farms(a, 0) > 0);
  near(farms(b, 0) / farms(a, 0), 1.1, 1e-6); near(farms(b, 1) / farms(a, 1), 1.1, 1e-6);
  const nonMember = (sim) => farms(sim, 2);
  near(nonMember(b) / nonMember(a), 1, 1e-6);
  for (let w = 0; w < 5 && !(died(a, 0) > 0); w++) { runWeek(a); runWeek(b); }
  assert.ok(died(a, 0) > 0);
  const r = died(b, 0) / died(a, 0);
  assert.ok(r > 0.88 && r < 0.92, `deaths ratio ${r}`);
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

// ---------------------------------------------------------------- principles: hover lines, change, production methods (Aurelith tables)

const GT = (p) => new URL(`../${p}`, import.meta.url);
const AUR = await loadTables([GT('data/tables/'), GT('data/aurelith/')]);
/** an Aurelith sim with nations 0 and 1 in an active bloc led by 0 holding `principles` (none: no bloc). */
function aurelith(principles) {
  const sim = createSim({ tables: AUR.tables, tablesHash: AUR.hash, seed: '1', startYear: 1836 });
  if (principles) {
    const D = sim.world.diplo;
    D.blocs.push({ leader: 0, members: [0, 1], cohesion: 50, mandateProgress: 0, mandates: 0, formed: 0, joined: { 0: 0, 1: 0 }, principles, free: 0, principleWeek: -1e9 });
    syncUnion(D);
  }
  return sim;
}

test('every number a principle changes shows "Trade League principle: <name> <effect>": build cost and time, trade-centre capacity, route cost, tech spread, migration, building output', () => {
  const held = { construction: 2, internal_trade: 3, external_trade: 1, advanced_research: 1, freedom_of_movement: 2 };
  const sim = aurelith(held), base = aurelith(null), { world, tables } = sim, env = { sim, hist: null, me: 0 };
  // construction: a port costs 25% less (Internal trade 3), the quote says so with the speed of Construction 2; the site charges what the quote shows
  const q = buildPlan({ sim, me: 0 }, 'port'), q0 = buildPlan({ sim: base, me: 0 }, 'port');
  assert.deepEqual(q.principles, ['Trade League principle: Internal trade -25%', 'Trade League principle: Construction +10%']);
  assert.deepEqual(q0.principles, []);
  const s = q.states.find((x) => x.cost != null), s0 = q0.states.find((x) => x.state === s.state);
  near(s.cost / s0.cost, 0.75, 1e-9);
  near(buildCut(world, 'port', tables.states.index.get(s.state)), 0.25);
  // trade centre: one level handles 25% more for the leader (identity) and 25% more for External trade; both are named
  const st = world.buildings.find((b) => b.type === 'trade_centre' && world.states.nation[b.state] === 0).state;
  const tv = tradeView(world, tables, st);
  near(tv.per, UNITS_PER_LEVEL * 1.5); assert.deepEqual(tv.lines, ['Trade League leader +25%', 'Trade League principle: External trade +25%']);
  // explain entries: research spread, the cost of a tech, migration, a port's output
  const keys = (id) => explain(env, id).lines.map((l) => l.key);
  const nid = tables.nations.rows[0].id;
  assert.ok(keys(`rp:${nid}`).includes('bloc:spread:advanced_research'));
  assert.ok(keys(`techcost:${nid}:${tables.techs.rows[0].id}`).includes('bloc:spread:advanced_research'));
  const mig = keys(`migration:${tables.states.rows[st].id}`);
  assert.ok(mig.includes('bloc:quota:freedom_of_movement') && mig.includes('bloc:attract:freedom_of_movement'));
  const port = world.buildings.findIndex((b) => b.type === 'port' && world.states.nation[b.state] === 0);
  const pl = explain(env, `buse:${world.buildings[port].id ?? port}`).lines.find((l) => l.key === 'bloc:port:internal_trade');
  assert.ok(pl, 'the port\'s use names Internal trade'); assert.equal(pl.label, 'Trade League principle: Internal trade +10%');
  // a member's route: the freight cost line is followed by External trade (traders' freight divided by 1.25)
  runWeek(sim);
  const r = world.trade.routes.find((x) => x.nation === 0 || x.nation === 1);
  assert.ok(r, 'a member route'); assert.ok(keys(`route:${r.key}`).includes('bloc:tradeAdv:external_trade'));
});

test('a leader removes or swaps a principle as V3 allows: a mandate, never within 13 weeks of the group\'s pick; the player\'s panel offers both; the AI swaps a group it no longer wants', () => {
  const sim = setup(), { world } = sim;
  const { ctx, bloc } = bloc2(sim);
  send(ctx, A, 'adoptPrinciple', { group: 'food_standardization' });
  assert.equal(checkChange(ctx, A, 'food_standardization'), 'cooldown');
  assert.equal(checkChange(ctx, A, 'transport'), 'not_held');
  assert.equal(checkChange(ctx, B, 'food_standardization'), 'not_leader');
  world.week += PRINCIPLES.COOLDOWN_WEEKS;
  assert.equal(checkChange(ctx, A, 'food_standardization', 'transport'), 'mandates');
  bloc.mandates = 2;
  assert.equal(checkChange(ctx, A, 'food_standardization', 'market_unification'), 'identity');
  assert.equal(checkChange(ctx, A, 'food_standardization', 'food_standardization'), 'held');
  // the panel: Remove open, Swap lists each group with its reason
  const P = blocsView(world, sim.tables, A).principles, g = P.groups.find((x) => x.id === 'food_standardization');
  assert.equal(g.change.remove, null); assert.equal(g.change.into.find((x) => x.id === 'transport').code, null);
  assert.equal(g.change.into.find((x) => x.id === 'market_unification').code, 'identity');
  const html = principlesHtml(P, blocLed(world.diplo, A), true);
  assert.ok(html.includes('dp-prx') && html.includes('dp-prs'), 'the bloc panel shows Remove and Swap');
  // swap: Food standardization goes, Transport comes in at level 1, the member's numbers follow at once
  send(ctx, A, 'changePrinciple', { group: 'food_standardization', into: 'transport' });
  assert.deepEqual(bloc.principles, { transport: 1 }); assert.equal(bloc.mandates, 1);
  near(principleFx(world, B, 'agri'), 0); near(principleFx(world, B, 'infra'), 0.1);
  assert.equal(checkChange(ctx, A, 'transport'), 'cooldown', 'the swapped-in group starts its own cooldown');
  world.week += PRINCIPLES.COOLDOWN_WEEKS;
  send(ctx, A, 'changePrinciple', { group: 'transport' });
  assert.deepEqual(bloc.principles, {}); assert.equal(bloc.mandates, 0); near(principleFx(world, B, 'infra'), 0);
  // AI: four groups held at level 1; External trade weighs 50 (half: Internal trade held; no free trade) while industrialists rule and favour Foreign investment (200)
  Object.assign(bloc, { principles: { internal_trade: 1, external_trade: 1, food_standardization: 1, transport: 1 }, groupWeek: {}, mandates: 1, free: 0 });
  world.politics.ruling[A] = 0; world.politics.law[A * NLG + L.TARIFF] = 2;   // protectionism: no free-trade add for External trade
  const pick = swapPick(ctx, A);
  assert.deepEqual([pick.group, pick.into], ['external_trade', 'foreign_investment']);
  ctx.issued.length = 0; aiBlocs.run(ctx, A);
  assert.deepEqual(ctx.issued.find((c) => c.kind === 'changePrinciple')?.args, { group: 'external_trade', into: 'foreign_investment' });
});

test('principle production methods: Transport 3 trains take the steam trains\' place while held and give way when not; Food standardization 3 canning is open only with it', () => {
  const sim = aurelith({ transport: 3 }), { world, tables } = sim, ctx = ctxOf(sim);
  const M = (id) => tables.methods.rows.find((r) => r.id === id);
  // the generator maps the four V3 options that match ours (tools/methods-gen.js); the trade centre and university ones have no match
  assert.deepEqual(M('railway.steam_trains_principle_transport_3').principle, { group: 'transport', level: 3 });
  assert.equal(M('railway.steam_trains_principle_transport_3').replaces, 'railway.steel_rails');
  assert.equal(M('railway.electric_trains_principle_transport_3').replaces, 'railway.electric_trains');
  assert.equal(M('railway.diesel_trains_principle_transport_3').replaces, 'railway.diesel_trains');
  const can = tables.methodsteps.rows.find((r) => r.building === 'cannery' && r.principle);
  assert.deepEqual(can.principle, { group: 'food_standardization', level: 3 });
  assert.equal(tables.methods.rows.concat(tables.methodsteps.rows).filter((r) => r.principle).length, 4);
  // the gate: tech known, principle held by nation 0, not by nation 2
  const nT = tables.techs.rows.length, t15 = tables.techs.index.get('T-15');
  for (const n of [0, 2]) world.nations.tech[n * nT + t15] = 1;
  assert.equal(methodOpen(world, tables, 0, 'railway.steam_trains_principle_transport_3'), true);
  assert.equal(methodOpen(world, tables, 2, 'railway.steam_trains_principle_transport_3'), false);
  assert.deepEqual(mixLock(world, tables, 2, 'railway.steam_trains_principle_transport_3'), { code: 'principle', text: 'needs the Trade League principle Transport 3', group: 'technique' });
  assert.equal(stepOpen(world, tables, 0, can), false, 'Food standardization 3 is not held');
  // the replacement: nation 0's railway on steam trains moves to the principle trains, and back when the principle goes
  const b = world.buildings.findIndex((x) => x.type === 'railway' && world.states.nation[x.state] === 0);
  switchNow(ctx, b, 'railway.steel_rails');
  assert.equal(principleMethods(ctx), 1);
  assert.ok(world.buildings[b].method.startsWith('railway.steam_trains_principle_transport_3'));
  world.diplo.blocs[0].principles = { transport: 2 };
  assert.equal(principleMethods(ctx), 1);
  assert.ok(world.buildings[b].method.startsWith('railway.steel_rails'));
  assert.equal(principleMethods(ctx), 0, 'nothing moves twice');
});

test('one price for a principle-cut site: what the owners plan with, the state\'s quote and the site\'s charge all take Construction\'s 25% off a wagon yard, once', () => {
  const sim = aurelith({ construction: 1 }), base = aurelith(null), { world, tables } = sim, ctx = ctxOf(sim), ctx0 = ctxOf(base);
  const s = world.buildings.find((b) => b.type === 'wagonyard' && world.states.nation[b.state] === 0)?.state ?? world.states.nation.indexOf(0);
  const c = inv.projectCost(ctx, 'wagonyard', s, 1), c0 = inv.projectCost(ctx0, 'wagonyard', s, 1);
  near(c / c0, 0.75, 1e-9);
  // the owners' candidates price the same cut (their plan, return and equity), and the site charges that price without a second cut
  const cand = inv.candidates(ctx, 0).find((x) => x.type === 'wagonyard' && x.state === s), cand0 = inv.candidates(ctx0, 0).find((x) => x.type === 'wagonyard' && x.state === s);
  assert.ok(cand && cand0, "a wagon yard candidate"); near(cand.perUnit.cost / cand0.perUnit.cost, 0.75, 1e-9);
  const i = inv.startSite(ctx, { state: s, type: 'wagonyard', owner: 0, size: 1, cost: c, equity: c, loan: 0 });
  const j = inv.startSite(ctx0, { state: s, type: 'wagonyard', owner: 0, size: 1, cost: c0, equity: c0, loan: 0 });
  near(world.sites[i].cost, c); near(world.sites[i].crewWeeks / base.world.sites[j].crewWeeks, 0.75, 1e-9);
});

test('Advanced research 3 raises the innovation cap by 5 a Schools level (V3 principle_advanced_research_3 institution_modifier country_weekly_innovation_max_add = 5): research above the old cap gains it, the hover names it', async () => {
  const { innovationCapOf: rCap, innovationCap, litPctOf, rateOf } = await import('../core/research/research.js');
  const { effectText } = await import('../core/politics/principles.js');
  const three = aurelith({ advanced_research: 3 }), two = aurelith({ advanced_research: 2 }), none = aurelith(null);
  for (const s of [three, two, none]) s.world.schools = { level: new Array(s.world.dims.nNations).fill(2), size: new Array(s.world.dims.nNations).fill(2) };   // Schools level 2
  const lit = litPctOf(three.world, 0);
  near(rCap(none.world, 0), innovationCap(lit)); near(rCap(two.world, 0), innovationCap(lit)); near(rCap(three.world, 0), innovationCap(lit) + 10);
  const noSchools = aurelith({ advanced_research: 3 }); noSchools.world.schools = { level: new Array(noSchools.world.dims.nNations).fill(0), size: new Array(noSchools.world.dims.nNations).fill(0) }; near(rCap(noSchools.world, 0), innovationCap(lit));      // no Schools institution: nothing
  for (const s of [three, none]) s.world.research.extraUni[0] = 1e4;          // produce far above the cap
  const r3 = rateOf(three.world, three.tables, 0), r0 = rateOf(none.world, none.tables, 0);
  near(r3.rate - r0.rate, 10); near(r3.cap, rCap(three.world, 0)); near(r3.src.reduce((a, b) => a + b, 0), r3.rate);
  assert.equal(effectText('innovCap', 5), '+5');
  const nid = three.tables.nations.rows[0].id, L = explain({ sim: three, hist: null, me: 0 }, `rp:${nid}`).lines;
  const b = L.find((l) => l.key === 'bloc:innovCap');
  assert.ok(b && b.label === 'Trade League principle: Advanced research +5 a Schools level × 2' && b.value === 10, JSON.stringify(b));
  near(L.find((l) => l.key === 'capv').value, rCap(three.world, 0));
  assert.ok(!explain({ sim: none, hist: null, me: 0 }, `rp:${nid}`).lines.some((l) => l.key.startsWith('bloc:innovCap')));
});

test('Advanced research 2-3 cut the Ahead of Time Penalty 5% a Schools level (V3 institution_modifier country_ahead_of_time_research_penalty_mult = -0.05); the tech cost hover shows each skipped era and the cut, adding up', async () => {
  const { costOf, aheadOf, refresh } = await import('../core/research/research.js');
  const { treeOf } = await import('../core/research/tree.js');
  const two = aurelith({ advanced_research: 2 }), one = aurelith({ advanced_research: 1 }), none = aurelith(null);
  const tr = treeOf(two.tables), nT = tr.nT, rows = two.tables.techs.rows;
  const t = rows.findIndex((r, i) => tr.real[i] && r.branch === 'P' && r.tier === 'VI');
  for (const s of [two, one, none]) {
    s.world.schools = { level: new Array(s.world.dims.nNations).fill(4), size: new Array(s.world.dims.nNations).fill(4) };   // Schools level 4
    for (let u = 0; u < nT; u++) s.world.nations.tech[u] = 0;                          // nation 0 knows nothing: every earlier production tech skipped
    refresh(s.world, s.tables);
  }
  const a0 = aheadOf(none.world, none.tables, 0, t), a2 = aheadOf(two.world, two.tables, 0, t);
  assert.ok(a0.raw > 0); near(a0.pen, a0.raw);
  near(aheadOf(one.world, one.tables, 0, t).pen, a0.raw);                 // level 1 has no cut
  near(a2.mult, -0.2); near(a2.pen, a0.raw * 0.8);
  near(costOf(two.world, two.tables, 0, t).cost / costOf(none.world, none.tables, 0, t).cost, (1 + a0.raw * 0.8) / (1 + a0.raw), 1e-9);
  const nid = two.tables.nations.rows[0].id, x = explain({ sim: two, hist: null, me: 0 }, `techcost:${nid}:${rows[t].id}`);
  const parts = x.lines.filter((l) => !(x.extraInfo && x.lines.indexOf(l) >= x.lines.length - x.extraInfo));
  assert.ok(parts.some((l) => l.key === 'ahead:2') && parts.some((l) => l.key === 'ahead:3'), JSON.stringify(parts.map((l) => l.key)));
  const sv = (l) => l.sign * l.value;
  near(sv(parts.find((l) => l.key === 'ahead:schools')), tr.baseCost[t] * a0.raw * -0.2, 1e-9);
  near(parts.filter((l) => l.key.startsWith('ahead') || l.key === 'base').reduce((s, l) => s + sv(l), 0), tr.baseCost[t] * (1 + a2.pen), 1e-9);
  assert.ok(x.lines.some((l) => l.key === 'bloc:aheadPerSchool:advanced_research'));
});

test('laws scale leverage resistance by Victoria 3 country_leverage_resistance_mult', () => {
  const { world } = fresh(), law = world.politics.law, at = (g, k) => { law[g] = k; };
  for (const g of [L.ECONOMIC_SYSTEM, L.TARIFF, L.IMMIGRATION, L.PRESS]) law[g] = g === L.ECONOMIC_SYSTEM ? 1 : g === L.PRESS ? 2 : 1;
  const base = resistance(world, 0);
  at(L.PRESS, 0); assert.ok(Math.abs(resistance(world, 0) - base * 1.5) < 1e-9);          // Outlawed Dissent +50%
  at(L.TARIFF, 0); assert.ok(Math.abs(resistance(world, 0) - base * 1.25) < 1e-9);        // and Free Trade -25%
  at(L.IMMIGRATION, 0); at(L.ECONOMIC_SYSTEM, 3); assert.ok(Math.abs(resistance(world, 0) - base * 1.75) < 1e-9);   // Closed Borders, Command Economy +25% each
});

// ---------------------------------------------------------------- law imposition (V3 Advanced research leader right; core/politics/imposition.js)
import { joinBloc } from '../core/politics/blocs.js';
import { checkImpose, imposeOf, interference, aiAsk, aiButtons, runImpositions, chance as imposeChance } from '../core/politics/imposition.js';
import { IMPOSE } from '../core/politics/consts.js';
import { fxTexts } from '../core/politics/principles.js';

function imposeSetup(player) {
  const sim = setup(), { world } = sim, ctx = ctxOf(sim), D = world.diplo, P = world.politics;
  send(ctx, A, 'formBloc');
  joinBloc(ctx, B, A, 'invite');
  const bloc = blocLed(D, A);
  bloc.cohesion = 70;
  P.law[A * NLG + L.EDUCATION] = 1; P.law[B * NLG + L.EDUCATION] = 0;   // leader: Religious Schools, member: No Schools
  P.campaign[A] = P.campaign[B] = null;
  world.setup.player = player;
  return { sim, world, ctx, D, P, bloc, nN: world.dims.nNations };
}

test('a bloc leader with Advanced research demands its Education System law; the player defers, may start no other law, then enacts it with +10% Success and may not cancel; in force: relations +20', () => {
  const { world, ctx, D, P, bloc, nN } = imposeSetup(B);
  assert.equal(checkImpose(ctx, A, B), 'principle');
  bloc.principles = { advanced_research: 1 };
  assert.equal(checkImpose(ctx, B, A), 'not_leader');
  assert.equal(checkImpose(ctx, A, B), null);
  assert.ok(fxTexts(world, A, ['imposeEdu']).some((t) => /Advanced research/.test(t)), 'the hover names the principle');
  send(ctx, A, 'imposeLaw', { target: T5.nations.rows[B].id });
  const x = imposeOf(world, B);
  assert.equal(x.stage, 'ask'); assert.equal(x.step, 1);
  const card = world.events.cards.find((c) => c.event === 'BLOC_IMPOSE' && c.nation === B);
  assert.ok(card, 'the player answers on a card');
  assert.equal(checkImpose(ctx, A, B), 'pending');
  send(ctx, B, 'event_choose', { card: card.id, choice: 'defer' });
  runCards(ctx);
  assert.equal(x.stage, 'open'); assert.equal(interference(world, B), 'start');
  const rel0 = D.rel[A * nN + B];
  send(ctx, B, 'startCampaign', { lawGroup: 'press', step: lawInfo(T5).ids.find((id) => id.startsWith('press.') && P.law[B * NLG + L.PRESS] !== lawInfo(T5).stepOf[lawInfo(T5).ids.indexOf(id)]) });
  assert.equal(P.campaign[B], null);
  assert.ok(ctx.alerts.some((a) => a.kind === 'command-rejected' && a.code === 'foreign_interference'));
  send(ctx, B, 'imposeAnswer', { choice: 'enact' });
  const c = P.campaign[B];
  assert.ok(c && c.lg === L.EDUCATION && c.target === 1);
  assert.deepEqual(c.mods, [{ name: 'agreeable_to_imposition', success: IMPOSE.SUCCESS }]);
  assert.equal(interference(world, B), 'cancel');
  send(ctx, B, 'cancelCampaign');
  assert.equal(P.campaign[B], c, 'the imposed enactment may not be cancelled');
  P.law[B * NLG + L.EDUCATION] = 1; P.campaign[B] = null;              // the law passes
  runImpositions(ctx);
  assert.equal(imposeOf(world, B), null);
  near(D.rel[A * nN + B], Math.min(100, rel0 + IMPOSE.DONE_REL));
  assert.equal(checkImpose(ctx, A, B), 'same_law');
});

test('refusing the demand costs relations 30 and cohesion 5 and bars a new one for a year; refusing later costs 50 and 10; a lost right ends it and its enactment', () => {
  const { world, ctx, D, P, bloc, nN } = imposeSetup(B);
  bloc.principles = { advanced_research: 1 };
  D.rel.fill(0);
  send(ctx, A, 'imposeLaw', { target: T5.nations.rows[B].id });
  const card = world.events.cards.find((c) => c.event === 'BLOC_IMPOSE');
  send(ctx, B, 'event_choose', { card: card.id, choice: 'refuse' });
  runCards(ctx);
  assert.equal(imposeOf(world, B), null);
  near(D.rel[A * nN + B], IMPOSE.REFUSE_REL); near(bloc.cohesion, 70 + IMPOSE.REFUSE_COH);
  assert.equal(checkImpose(ctx, A, B), 'cooldown');
  world.week += IMPOSE.COOLDOWN;
  assert.equal(checkImpose(ctx, A, B), null);
  // defer, then refuse from the open demand
  send(ctx, A, 'imposeLaw', { target: T5.nations.rows[B].id });
  const card2 = world.events.cards.find((c) => c.event === 'BLOC_IMPOSE' && c.choice === -1 && c.id !== card.id);
  send(ctx, B, 'event_choose', { card: card2.id, choice: 'enact' });
  runCards(ctx);
  assert.ok(P.campaign[B]);
  send(ctx, B, 'imposeAnswer', { choice: 'refuse' });
  assert.equal(P.campaign[B], null); assert.equal(imposeOf(world, B), null);
  near(D.rel[A * nN + B], IMPOSE.REFUSE_REL + IMPOSE.LATER_REL); near(bloc.cohesion, 70 + IMPOSE.REFUSE_COH + IMPOSE.LATER_COH);
  // lost right: the leader drops the principle while the member enacts
  world.week += IMPOSE.COOLDOWN;
  world.setup.player = -1;
  const x = { leader: A, target: B, lg: L.EDUCATION, step: 1, start: world.week, stage: 'ask', enacted: 0 };
  D.impose.push(x);
  ctx.world.diplo.imposeCool = [];
  send(ctx, B, 'imposeAnswer', { choice: 'enact' });                     // not open yet: rejected
  assert.equal(P.campaign[B], null);
  x.stage = 'open';
  send(ctx, B, 'imposeAnswer', { choice: 'enact' });
  assert.ok(P.campaign[B]);
  bloc.principles = {};
  runImpositions(ctx);
  assert.equal(imposeOf(world, B), null); assert.equal(P.campaign[B], null);
  assert.ok(ctx.alerts.some((a) => a.act === 'impose_ended'));
});

test('AI answers follow V3 ai_chance: the popup weights by enactment chance, the open demand\'s buttons by chance and age; the AI leader demands only of No Schools members', () => {
  const { world, ctx, D, P, bloc } = imposeSetup(-1);
  bloc.principles = { advanced_research: 1 };
  const x = { leader: A, target: B, lg: L.EDUCATION, step: 1, start: world.week, stage: 'ask', enacted: 0 };
  D.impose = [x];
  const ch = imposeChance(world, T5, B, L.EDUCATION, 1);
  const a = aiAsk(ctx, x);
  const n = IMPOSE.STEPS.filter((s) => ch > s).length;
  assert.equal(a.weights.enact, 10 + 10 * n); assert.equal(a.weights.enact_cancel, 0); assert.equal(a.weights.defer, 5);
  assert.equal(a.weights.refuse, ch < 0.1 ? 1 + 10 : 1);                 // relations 60 are above neutral: only the low-chance neutral term can't apply
  x.stage = 'open';
  const b = aiButtons(ctx, x);
  assert.equal(b.refuse, -25 + 15);
  world.week += 300;
  assert.equal(aiButtons(ctx, x).refuse, -25 + 15 + 40);
  D.impose = [];
  // the AI leader: a member with No Schools and a chance of 20% or more gets the demand; one with schools does not
  const issued = [];
  const aiCtx = { ...ctx, issue: (cmd) => { issued.push(cmd); return true; } };
  world.ai ??= {};
  aiBlocs.run(aiCtx, A);
  const asked = ctx.issued.concat(issued).some((c) => c.kind === 'imposeLaw');
  assert.equal(asked, ch >= IMPOSE.AI_MIN_CHANCE);
  P.law[B * NLG + L.EDUCATION] = 2;
  issued.length = 0; ctx.issued.length = 0;
  aiBlocs.run(aiCtx, A);
  assert.ok(!ctx.issued.concat(issued).some((c) => c.kind === 'imposeLaw'));
});

test('country rank as Victoria 3 (prestige from GDP against the average or the highest; a fall waits 26 weeks); Foreign investment 3 lets members build in lower-ranked members, paid through the exchange, dividends home', async () => {
  const { rankOf, rankView, updateRanks, investRight, investHosts, GREAT, MAJOR, MINOR, INSIGNIFICANT } = await import('../core/politics/rank.js');
  const { fxTexts } = await import('../core/politics/principles.js');
  const { moneyTotal, HOLDER } = await import('../core/money.js');
  const { payDividend } = await import('../core/finance/dividends.js');
  const sim = aurelith({ foreign_investment: 3 }), w = sim.world, t = sim.tables, nN = w.dims.nNations, ctx = ctxOf(sim);
  const real = []; for (let n = 0; n < nN; n++) if (t.nations.rows[n].playable !== false && t.nations.rows[n].id !== 'unclaimed') real.push(n);
  const X = 1e6, gdp = (n, g) => { w.nations.outputYear[n] = g / w.nations.par[n]; };   // yearly GDP in gold
  for (const n of real) gdp(n, X);
  gdp(0, 3 * X); gdp(1, 0.3 * X);
  assert.equal(rankOf(w, t, 0), GREAT);            // the highest: over 0.75 x the highest
  assert.equal(rankOf(w, t, 1), INSIGNIFICANT);    // 0.1 x the highest, 0.26 x the average: under both Minor bars (0.15, 0.6)
  assert.equal(rankOf(w, t, real[2]), MINOR);      // 0.33 x the highest, 0.87 x the average
  assert.ok(rankView(w, t, 0).lines.some((l) => l.includes('Great Power: 5 x the average or 0.75 x the highest')));
  // Foreign investment 3: 0 may build in 1 (lower rank), not 1 in 0; at level 2 neither
  assert.equal(investRight(w, t, 0, 1), 'lower_rank'); assert.equal(investRight(w, t, 1, 0), null);
  assert.deepEqual(investHosts(w, t, 0), [1]);
  assert.deepEqual(fxTexts(w, 0, ['investLower']), ['Trade League principle: Foreign investment yes']);
  const lvl2 = aurelith({ foreign_investment: 2 });
  for (const n of real) lvl2.world.nations.outputYear[n] = w.nations.outputYear[n];
  assert.equal(investRight(lvl2.world, t, 0, 1), null);
  assert.ok(blocsView(w, t, 0).ranks[t.nations.rows[1].id].invest.includes('a lower rank'));
  // the owners value projects in the host's states, at their own rate
  const c = inv.candidates(ctx, 0, 1);
  assert.ok(c.length > 0 && c.every((x) => w.states.nation[x.state] === 1 && x.host === 1));
  // a foreign site is paid through the exchange: the host's money in the site, n's out of the pool (the 0.5% fee stays with n's owners), gold conserved
  w.nations.par[1] = 2 * w.nations.par[0];
  w.nations.ownersCash[0] = 1e6;
  const before = moneyTotal(w);
  const i = inv.startSite(ctx, { state: c[0].state, type: c[0].type, owner: 0, size: 1, cost: 100, equity: 100, loan: 0, bank: -1, rate: 0, priority: false });
  near(w.sites[i].cash, 100, 1e-6);
  near(1e6 - w.nations.ownersCash[0], 200, 1e-6);   // 100 / (0.5 x 0.995) paid, its 0.5% fee back
  near(moneyTotal(w), before, 1e-6);
  // dividends of a level held abroad go to the owners' nation, none to the host's households
  const b = w.buildings.findIndex((bd) => !bd.closed && !bd.plot && w.states.nation[bd.state] === 1 && (bd.ownerType ?? HOLDER.OWNERS) === HOLDER.OWNERS);
  const bd = w.buildings[b]; bd.ownerNation = 0; bd.cash = 1000;
  const nP = w.households.cash.length / w.dims.nStates;
  const hhOf = (n) => { let v = 0; for (let s = 0; s < w.dims.nStates; s++) if (w.states.nation[s] === n) for (let p = 0; p < nP; p++) v += w.households.cash[s * nP + p]; return v; };
  const h0 = hhOf(0), h1 = hhOf(1);
  near(payDividend(ctx, b, 0, 100), 200 * 0.995, 1e-6);   // in nation 0's money
  near(bd.cash, 900, 1e-6);
  assert.equal(hhOf(1), h1);
  assert.ok(hhOf(0) > h0);
  // a rank falls only after 26 weeks under 90% of its bar
  updateRanks(w, t); assert.equal(w.diplo.rank[0], GREAT);
  gdp(real[2], 5 * X);   // nation 0 is now 0.6 x the highest: under 0.9 x 0.75, but Major (0.5 x the highest)
  w.week += 4; updateRanks(w, t); assert.equal(w.diplo.rank[0], GREAT);
  w.week += 25; updateRanks(w, t); assert.equal(w.diplo.rank[0], GREAT);   // under the hold bar since 25 weeks
  w.week += 1; updateRanks(w, t); assert.equal(w.diplo.rank[0], MAJOR);
});

test('Foreign investment 2 and 3 halve the nationalisation price of levels owned outside the bloc (V3 country_nationalization_cost_non_members_mult -0.5), and the quote says so', async () => {
  const { quote, basePrice } = await import('../core/fiscal/nationalize.js');
  const { normShares } = await import('../core/finance/shares.js');
  const { HOLDER } = await import('../core/money.js');
  const priced = (lvl, owner) => {
    const sim = aurelith(lvl ? { foreign_investment: lvl } : null), w = sim.world, t = sim.tables;
    const bd = w.buildings.find((b) => !b.plot && !b.closed && w.states.nation[b.state] === 0 && b.type !== 'trade_centre'
      && !t.buildings.rows[t.buildings.index.get(b.type)]?.public && normShares(w, b).length === 1 && normShares(w, b)[0].type === HOLDER.OWNERS && basePrice(w, t, b) > 0);
    normShares(w, bd)[0].id = owner; bd.ownerNation = owner; w.nations.econ[0] = 2;
    return { q: quote(w, t, 0, bd, 1), base: basePrice(w, t, bd) };
  };
  const out = priced(2, 2), member = priced(2, 1), one = priced(1, 2), three = priced(3, 2);
  near(out.q.total, 0.5 * out.base); near(three.q.total, 0.5 * three.base);
  near(member.q.total, member.base); near(one.q.total, one.base);
  assert.ok(out.q.lines.some((l) => l.label.startsWith('Trade League principle: Foreign investment') && l.value === -0.5));
  assert.ok(!member.q.lines.some((l) => l.label.startsWith('Trade League principle')));
  assert.equal(PRINCIPLES.GROUPS.foreign_investment.none.length, 0);   // every effect of the group now acts
});
