import { economyFixture } from './economy-fixture.js';
// Law-enactment events (core/politics/enactevents.js): validator, draw at checkpoints, modifiers, effects, AI, explain.
import { retryWeek } from '../core/politics/laws.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, COMMAND_HANDLERS } from '../core/tick.js';
import { NG, NLG, L, G } from '../core/politics/consts.js';
import { gather } from '../core/politics/inputs.js';
import { odds, outlook, newCampaign, runCampaigns, weeklyCost } from '../core/politics/campaigns.js';
import { setEnactEvents, validateEvents, ensureEnactEvents, eligible, enactView } from '../core/politics/enactevents.js';
import { runCards, offeredChoices } from '../core/events/cards.js';
import { enactChoice } from '../core/ai/cabinet.js';
import { EXPLAIN } from '../worker/explain/politics.js';
import { sumLines } from '../worker/explain/lines.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);
const A = T5.nations.index.get('t5_a');

const ev = (id, options, extra = {}) => ({ id, v3: 'test.1', group: 'any', when: { advance: 1, debate: 1, stall: 1 }, needs: [],
  title: 'A test title', desc: 'Test text for {law}.', because: 'It is a test of {nation}.', options, ...extra });
const opt = (...effects) => ({ text: 'An option.', effects });
const GOOD = ev('EE_good', [opt({ enact: { name: 'Public Won Over', success: 0.12 } }), opt({ phase: 1 }, { org: { who: 'A', mult: 0.05, weeks: 260 } })],
  { needs: [{ stance: 'support', as: 'A', cloutAtLeast: 0.1 }], desc: '{A} backs {law}, replacing {current}.', because: '{A} backs {law}.' });

function fixGroups(P, key, n, vals) {
  P.fix ??= {};
  P.fix[key] ??= new Float64Array(P.clout.length).fill(NaN);
  vals.forEach((v, g) => { P.fix[key][n * NG + g] = v; P[key][n * NG + g] = v; });
}
const ctxOf = (sim, x = 0.62) => ({ world: sim.world, tables: sim.tables, rng: { stream: () => ({ next: () => x }) }, scratch: {}, date: { month: 0 },
  handlers: COMMAND_HANDLERS, reasons: [], alerts: [], reason(r) { this.reasons.push(r); }, alert(a) { this.alerts.push(a); } });

/** A tariff enactment of nation A (0.62 draws a stall at the first checkpoint), events installed. */
function setup(events, x = 0.62) {
  setEnactEvents({ events }, T5);
  const sim = createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836 }), { world } = sim, P = world.politics;
  P.cabinet[A] = 3; // Cabinet includes the Industrialists and Landowners in the odds example.
  P.legitimacy[A] = 60; // Contested government, no enactment speed modifier.
  P.eventsOff = 0;                                     // political events on (new games start with them off)
  P.leader[A * NG + 0] = 0;
  fixGroups(P, 'clout', A, [0.1, 0.6, 0, 0.2, 0, 0.1, 0, 0]);   // p5-politics: pass 0.2, advance 0.4, stall 0.05
  fixGroups(P, 'approval', A, new Array(NG).fill(0));
  const ctx = ctxOf(sim, x), c = newCampaign(world, A, L.TARIFF, 1), pin = gather(ctx);
  const step = (k) => { for (let i = 0; i < k; i++) { runCampaigns(ctx, pin, 1); world.week += 1; } };
  return { sim, world, P, ctx, c, step, pin };
}
const answer = (s, id) => { const card = s.world.events.cards[0]; card.choice = id; runCards(s.ctx); return card; };

test('validator: a good fixture passes; each kind of bad entry throws with the event id', () => {
  assert.equal(validateEvents({ events: [GOOD] }, T5).length, 1);
  const bad = [
    ev('EE_bad_cond', [opt()], { needs: [{ wibble: 1 }] }),
    ev('EE_bad_group', [opt()], { needs: [{ group: 'nobles', as: 'A' }] }),
    ev('EE_bad_law', [opt()], { needs: [{ enacting: ['tariff.nope'] }] }),
    ev('EE_bad_ph', [opt()], { desc: 'Hello {C}.' }),
    ev('EE_bad_role', [opt()], { desc: '{B} is here.', needs: [{ stance: 'support', as: 'A' }] }),
    ev('EE_bad_weight', [opt()], { when: { advance: -1, debate: 0, stall: 0 } }),
    ev('EE_bad_zero', [opt()], { when: { advance: 0, debate: 0, stall: 0 } }),
    ev('EE_bad_eff', [opt({ boom: 1 })]),
    ev('EE_bad_who', [opt({ approval: { who: 'A', value: -1, weeks: 52 } })]),
    ev('EE_bad_stat', [opt()], { needs: [{ stat: 'gold', atLeast: 1 }] }),
    ev('EE_bad_enact', [opt({ enact: { name: 'x' } })]),
    ev('EE_bad_lg', [opt()], { group: 'nothing' }),
    ev('bad_id', [opt()]),
  ];
  for (const b of bad) assert.throws(() => validateEvents({ events: [b] }, T5), new RegExp(b.id), b.id);
  assert.throws(() => validateEvents({ events: [GOOD, GOOD] }, T5), /duplicate/);
  // roles bound inside "any" are accepted (first holding branch binds)
  const any = ev('EE_any', [opt({ approval: { who: 'B', value: 1, weeks: 52 } })], { desc: '{A} and {B}.',
    needs: [{ any: [{ stance: 'support', as: 'A' }, { stance: 'oppose', as: 'B' }] }] });
  assert.equal(validateEvents({ events: [any] }, T5).length, 1);
});

test('the real enact_events table loads with the game tables and validates', async () => {
  const { tables } = await loadTables([new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)]);
  assert.ok(tables.enact_events?.rows?.length >= 100);
  assert.equal(ensureEnactEvents(tables), tables.enact_events.rows.length);
  setEnactEvents({ events: [] }, T5);
});

test('modifiers: success x moves pass by x/3 and advance by 2x/3; speed divides the interval', () => {
  const s = setup([]), { world, tables } = s.sim;
  const o0 = odds(world, tables, A, L.TARIFF, 1, s.c);
  const o1 = odds(world, tables, A, L.TARIFF, 1, { ...s.c, mods: [{ name: 'x', success: 0.12, speed: 0, ev: 't' }] });
  near(o1.pass - o0.pass, 0.04); near(o1.adv - o0.adv, 0.08); near(o1.stall, o0.stall);
  assert.equal(odds(world, tables, A, L.TARIFF, 1, { ...s.c, mods: [{ name: 's', success: 0, speed: 1 }] }).interval, 7);
  assert.equal(odds(world, tables, A, L.TARIFF, 1, { ...s.c, mods: [{ name: 's', success: 0, speed: -0.5 }] }).interval, 28);
  assert.equal(odds(world, tables, A, L.TARIFF, 1, { ...s.c, mods: [{ name: 's', success: 0, speed: -5 }] }).interval, 140);   // floor 0.1
  const neg = odds(world, tables, A, L.TARIFF, 1, { ...s.c, mods: [{ name: 'n', success: -5 }] });
  assert.equal(neg.pass, 0); assert.equal(neg.adv, 0);
});

test('a fixture fires at the checkpoint, is outside the yearly cap, and its success mod moves the odds', () => {
  const s = setup([ev('EE_fire', [opt({ enact: { name: 'Public Won Over', success: 0.12 } }), opt()])]);
  const o0 = odds(s.world, s.sim.tables, A, L.TARIFF, 1, s.c);
  s.step(14);
  assert.equal(s.c.last, 'stall');
  const cards = s.world.events.cards;
  assert.equal(cards.length, 1); assert.equal(cards[0].kind, 'enactment'); assert.equal(cards[0].event, 'EE_fire');
  assert.equal(s.world.events.cardsYear[A], 0);
  assert.deepEqual(offeredChoices(s.ctx, cards[0]), ['A', 'B']);
  const v = enactView(s.ctx, cards[0]);
  assert.match(v.desc, /Test text for .+\./); assert.ok(!v.desc.includes('{'));
  assert.ok(v.options[0].lines.some((l) => /Success \+12%/.test(l.text)));
  answer(s, 'A');
  assert.equal(s.c.mods.length, 1);
  const o1 = odds(s.world, s.sim.tables, A, L.TARIFF, 1, s.c);
  near(o1.pass - o0.pass, 0.04); near(o1.adv - o0.adv, 0.08);
  assert.equal(s.world.events.cards.length, 0);
});

test('cooldown: an event fired for the nation is not drawn again for 260 weeks, nor twice in one enactment', () => {
  const s = setup([ev('EE_fire', [opt()])]);
  s.step(14);
  assert.equal(s.world.events.cards.length, 1);
  assert.equal(eligible(s.ctx, A, s.c, 'stall', s.pin).length, 0);
  s.c.fired = [];                                             // the enactment memory cleared: the nation record still blocks it
  assert.equal(eligible(s.ctx, A, s.c, 'stall', s.pin).length, 0);
  s.world.week += 260;
  assert.equal(eligible(s.ctx, A, s.c, 'stall', s.pin).length, 1);
});

test('phase effect reaching the last phase passes the law through the normal path', () => {
  const s = setup([ev('EE_ph', [opt({ phase: 9 })])]);
  s.step(14);
  answer(s, 'A');
  assert.equal(s.c.phase, 3); assert.equal(s.c.progress, 1);
  assert.equal(s.P.law[A * NLG + L.TARIFF] === 1, false);
  s.step(1);
  assert.equal(s.P.campaign[A], null);
  assert.equal(s.P.law[A * NLG + L.TARIFF], 1);
  assert.equal(retryWeek(s.world, T5, A, L.TARIFF, 0), 0);
  assert.equal(retryWeek(s.world, T5, A, L.TARIFF, 2), 0);
});

test('setback to 3 fails the enactment with the 104-week lock', () => {
  const s = setup([ev('EE_sb', [opt({ setback: 3 })])]);
  s.step(14);
  answer(s, 'A');
  assert.equal(s.P.campaign[A], null);
  assert.equal(retryWeek(s.world, T5, A, L.TARIFF, 1), s.world.week + 104);
  assert.equal(retryWeek(s.world, T5, A, L.TARIFF, 2), 0);
  assert.ok(s.ctx.alerts.some((x) => x.kind === 'campaign-failed'));
});

test('the card is dropped without effect when the enactment is cancelled', () => {
  const s = setup([ev('EE_drop', [opt({ enact: { name: 'Gone', success: 0.2 } })])]);
  s.step(14);
  assert.equal(s.world.events.cards.length, 1);
  s.world.events.cards[0].choice = 'A';
  s.P.campaign[A] = null;
  const c2 = newCampaign(s.world, A, L.TARIFF, 1); c2.start = s.world.week + 1;   // a different enactment of the same law
  runCards(s.ctx);
  assert.equal(s.world.events.cards.length, 0);
  assert.equal(c2.mods.length, 0);
});

test('AI picks the open option with the best chance to pass; skips an approval loss for the ruling group', () => {
  const s = setup([ev('EE_ai', [opt({ enact: { name: 'Nothing', speed: 0.1 } }), opt({ enact: { name: 'Big', success: 0.3 } }),
    opt({ enact: { name: 'Bigger', success: 0.3 } }, { approval: { who: 'all', value: -2, weeks: 52 } })])]);
  s.P.ruling[A] = 0;
  s.step(14);
  const card = s.world.events.cards[0];
  assert.equal(enactChoice(s.ctx, card, (id) => id), 'B');
  s.P.ruling[A] = -1;
  const pick = enactChoice(s.ctx, card, (id) => id);
  assert.ok(pick === 'B' || pick === 'C');
});

test('enactsuccess ledger still sums exactly with enactment modifiers', () => {
  const s = setup([]);
  s.c.mods.push({ name: 'Public Won Over', success: 0.12, speed: 0.2, ev: 't' });
  const e = EXPLAIN.enactsuccess({ sim: s.sim }, ['t5_a'], 'enactsuccess:t5_a');
  const o = odds(s.world, s.sim.tables, A, L.TARIFF, 1, s.c);
  near(e.value, o.pass + o.adv, 1e-12); near(sumLines(e.lines), e.value, 1e-9);
  assert.ok(e.lines.some((l) => /From past checkpoints: Public Won Over/.test(l.label)));
  const cm = EXPLAIN.campaign({ sim: s.sim }, ['t5_a'], 'campaign:t5_a');
  assert.ok(cm.lines.some((l) => l.key === 'speed'));
});

test('roles inside any bind the first holding branch; an unbound role skips its effect', () => {
  const s = setup([ev('EE_any', [opt({ approval: { who: 'B', value: -1, weeks: 52 } }, { approval: { who: 'A', value: 1, weeks: 52 } })],
    { desc: '{A}.', needs: [{ any: [{ group: 'squires', as: 'A' }, { group: 'millmasters', as: 'B' }] }] })]);
  s.step(14);
  const card = s.world.events.cards[0];
  assert.deepEqual(card.unit.roles, { A: G.indexOf('squires') });
  const n0 = s.P.memory.length;
  answer(s, 'A');
  assert.equal(s.P.memory.length, n0 + 1);
});

test('the political events switch stops enactment events', () => {
  const s = setup([GOOD]);
  s.P.eventsOff = 1;
  s.step(16);
  assert.equal(s.world.events.cards.length, 0);
  assert.equal(s.c.fired.length, 0);
});

test('text: verbs and pronouns agree with the group name; possessives and articles read right', () => {
  const T = ev('EE_text', [opt({ enact: { name: 'Words', success: 0.05 } })], { needs: [{ stance: 'support', as: 'A' }],
    desc: '{A} {A:opposes|oppose} it on {A:its|their} own terms; {A}\'s men and the ruling {A} wait.', because: 'So.' });
  const s = setup([T]);
  const view = (g) => enactView(s.ctx, { event: 'EE_text', nation: A, unit: { ev: 'EE_text', roles: { A: g }, lg: s.c.lg, target: s.c.target } }).desc;
  assert.equal(view(G.indexOf('millmasters')), 'Industrialists oppose it on their own terms; Industrialists\' men and the ruling Industrialists wait.');
  assert.equal(view(G.indexOf('squires')), 'Landowners oppose it on their own terms; Landowners\' men and the ruling Landowners wait.');
  assert.throws(() => validateEvents({ events: [{ ...T, desc: '{A:opposes}' }] }, T5), /bad placeholder/);
});

test('pay: the treasury pays k weeks of enactment cost to the group\'s households; closed when the treasury is short', () => {
  const PAY = ev('EE_pay', [opt({ pay: { who: 'A', k: 2 } }), opt({ enact: { name: 'Words', success: 0.05 } })], { needs: [{ stance: 'support', as: 'A' }] });
  const s = setup([PAY]), { world } = s, n = A;
  s.step(16);
  const card = world.events.cards[0];
  assert.equal(card?.event, 'EE_pay');
  (world.nations.outputYear ??= new Float64Array(world.dims.nNations))[n] = 52000;   // a year's output, so the cost is not zero
  const cost = 2 * weeklyCost(world, gather(s.ctx), n);
  assert.ok(cost > 0);
  world.nations.treasury[n] = cost * 0.5;
  assert.deepEqual(offeredChoices(s.ctx, card), ['B']);
  world.nations.treasury[n] = cost * 10;
  const t0 = world.nations.treasury[n], h0 = world.households.cash.reduce((a, x) => a + x, 0);
  answer(s, 'A');
  near(t0 - world.nations.treasury[n], cost, 1e-6);
  near(world.households.cash.reduce((a, x) => a + x, 0) - h0, cost, 1e-6);
});
