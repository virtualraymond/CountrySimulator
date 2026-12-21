import { economyFixture } from './economy-fixture.js';
// Workflow audit (17 Dec): the five dead ends fixed in a row: take-over follows the worker's player, acting buttons (kit/acts.js),
// the famine card's acts and numbers, event card close + default notice, Why? chain acts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHost } from '../worker/host.js';
import { IN } from '../worker/protocol.js';
import { orderArgs, actButtonsHtml, stapleBuilding, worksButtonHtml } from '../ui/kit/acts.js';
import { alertInfo, barHtml, groupAlerts, famineText, names } from '../ui/screens/alerts.js';
import { eventCardHtml, noticeHtml } from '../ui/screens/cards.js';
import { actsFor, entryActsFor, whyTarget } from '../ui/screens/why.js';

const GAME = new URL('../', import.meta.url);
const T = {
  goods: { rows: [{ id: 'grain', name: 'Grain', need: 'staple' }] },
  states: { rows: [{ id: 'ulsund', name: 'Ulsund' }] },
  buildings: { rows: [{ id: 'farm', name: 'Grain farm' }] },
  methods: { rows: [{ id: 'farm.beet', building: 'farm', start: false, outputs: [{ good: 'grain', qty: 2 }] }, { id: 'farm.open', building: 'farm', start: true, outputs: [{ good: 'grain', qty: 30 }] }] },
};

test('take over: the worker\'s player nation follows progress_setup', async () => {
  const out = [];
  const h = createHost({ post: (m) => out.push(m) });
  await h.handle({ type: IN.INIT, seed: '1', sources: [new URL('maps/testmodel/', GAME).href, economyFixture('network').href], checks: false });
  assert.equal(h.state().me, 0);
  const other = h.sim.tables.nations.rows[1].id;
  await h.handle({ type: IN.COMMAND, cmd: { kind: 'progress_setup', nation: other, args: { player: other } } });
  await h.handle({ type: IN.STEP, weeks: 1 });
  assert.equal(h.sim.world.setup.player, 1);
  assert.equal(h.state().me, 1, 'me follows setup.player');
  const snap = out.filter((m) => m.week != null && m.me !== undefined).at(-1);
  if (snap) assert.equal(snap.me ?? 1, 1);
});

test('acts: order args, staple building and the three buttons', () => {
  assert.deepEqual(orderArgs('guarantee', 'ulsund', 'grain'), { kind: 'guarantee', state: 'ulsund', good: 'grain', weeks: 26 });
  assert.equal(stapleBuilding(T, 'grain'), 'farm');
  const h = actButtonsHtml(T, { state: 'ulsund', good: 'grain' });
  assert.match(h, /data-order=/); assert.match(h, /Guarantee supply of Grain here/); assert.match(h, /Ban Grain export from Ulsund/);
  assert.match(h, /data-build-direct=/); assert.match(h, /Build Grain farm/);
  assert.equal(actButtonsHtml(T, { state: null, good: 'grain' }), '');
  assert.match(worksButtonHtml(true), /set_works/);
});

test('famine card: acts on the card, numbers agree', () => {
  const N = names(T);
  const info = alertInfo({ kind: 'famine', state: 'ulsund', fed: 0.7 }, N);
  assert.ok(info.levers.some((l) => l.acts), 'acts lever');
  assert.deepEqual([info.levers[0].screen, info.levers[0].args.tab], ['population', 'food'], 'the first lever opens the Food Security tab');
  assert.ok(!info.levers.some((l) => l.screen === 'market'), 'plain Market lever dropped');
  const html = barHtml(groupAlerts([{ kind: 'famine', state: 'ulsund', fed: 0.7, week: 1, index: 1, info }], { week: 1 }), { tables: T });
  assert.match(html, /data-order=/); assert.match(html, /data-build-direct=/);
  assert.equal(famineText({ state: 'ulsund' }, N, { starving: 0.41, severe: 0.18 }), 'Famine in Ulsund: 41% starving, 18% severely');
  assert.match(famineText({ state: 'ulsund', starving: 0.5, severe: 0.2 }, N, null), /50% starving, 20% severely/);
  assert.match(famineText({ state: 'ulsund', fed: 0.4 }, N, null), /fed 40%/);
});

test('event cards: an answered card has a close button; the default-taken notice links to the Log', () => {
  const row = { name: 'Poor outlook', choices: 'A) Wait: nothing now. B) Relief: £ cost, unrest −5.' };
  const card = { id: 3, event: 'H01', nation: 0 };
  assert.doesNotMatch(eventCardHtml(card, row), /data-close-card/);
  assert.match(eventCardHtml(card, row, { chosen: 'A' }), /data-close-card="3"/);
  const n = noticeHtml({ id: '4:1', text: 'Ardan made no choice in "Poor outlook": A was taken', ref: 'reason:4:1' });
  assert.match(n, /data-open="log"/); assert.match(n, /data-close-note/);
});

test('why chains: acts on fed / less made here / works off / real wages', () => {
  assert.deepEqual(whyTarget('why:explain:price:ulsund:grain'), { state: 'ulsund', good: 'grain' });
  assert.deepEqual(whyTarget('fed:ulsund'), { state: 'ulsund' });
  assert.deepEqual(whyTarget(null, 'fed share in ulsund'), { state: 'ulsund' });
  assert.match(actsFor('why:explain:price:ulsund:grain', 'Less made here', T), /data-order=/);
  assert.match(actsFor('why:alert:3', 'fed share in ulsund', T), /Guarantee supply/);
  assert.match(actsFor('unemployed:ardan', 'Works programme: off', T), /set_works/);
  assert.equal(actsFor('unemployed:ardan', 'Works programme: running', T), '');
  assert.match(actsFor('x', 'Real wages below what people expect', T), /data-open="laws"/);
  assert.match(entryActsFor('fed:ulsund', T), /data-order=/);
  assert.equal(entryActsFor('price:ulsund:grain', T), '');
});
