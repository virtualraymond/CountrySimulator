// Country panel (ui/screens/country.js): the diplomatic actions grid, the relations breakdown, the right-click menus.
// Pure builders on small fixtures, plus one host run for the worker replies the panel reads (agreements proposals, explain rows).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countryActions, actionsHtml, relBreakdown, breakdownHtml, driftArrow, countryItems, foreignStateItems, AGREEMENTS } from '../ui/screens/country.js';
import { menuFor } from '../ui/kit/ctxmenu.js';
import { countryHeadHtml } from '../ui/screens/diplomacy.js';
import { createHost } from '../worker/host.js';
import { IN, OUT } from '../worker/protocol.js';

const ids = ['a', 'b', 'c'];
const store = (rel, over = [], week = 5) => ({
  static: { ids: { nations: ids, states: ['S1', 'S2', 'S3'] }, stateNation: [0, 1, 2], nationNames: {} },
  snap: { week, arrays: { relations: Float64Array.from(rel) } }, lists: { overrides: over },
});
const REL = (ab) => [0, ab, 0, ab, 0, 0, 0, 0, 0];   // a's relations with b
const emb = (to) => ({ cost: 1.5, gain: 0.21, max: 50, end: 50, to: { b: { on: false, goodwill: 0, blocked: null, ...to } } });
const open = (b = {}) => ({ list: [], wars: [], risk: [], embassy: emb(b.emb ?? {}), answers: [null, { score: 1, freeTrade: false, parts: [] }, null], proposals: { b: {}, c: {}, ...(b.proposals ?? {}) }, ...(b.ag ?? {}) });
const by = (list) => Object.fromEntries(list.map((x) => [x.id, x]));
const env = (rel, ag, extra = {}) => ({ store: store(rel, extra.over, extra.week), me: 0, agreements: ag, tables: { nations: { rows: [{ id: 'b', name: 'Republic of Beta' }] } } });

test('the grid lists every action with its status: available, needs relations, active, blocked', () => {
  const t = by(countryActions(env(REL(45), open({ emb: {} })), 'b'));
  assert.deepEqual(Object.keys(t), ['embassy', 'treaty', 'pact', 'union', 'guarantee', 'alliance', 'embargo', 'claim']);   // truce only in a tariff war
  // relations 45: treaty, trade agreement and guarantee are open (green, they accept); union and alliance need 60 (amber, weeks with an embassy)
  for (const k of ['treaty', 'pact', 'guarantee']) { assert.equal(t[k].tone, 'pos', k); assert.ok(t[k].cmd && !t[k].off, k); assert.match(t[k].status, /available · they accept/); }
  assert.deepEqual(t.pact.cmd, { kind: 'proposeAgreement', args: { to: 'b', kind: 'pact' } });
  for (const k of ['union', 'alliance']) { assert.equal(t[k].tone, 'warn', k); assert.ok(t[k].off && !t[k].cmd, k); assert.match(t[k].status, /^needs 60 · ~72 wk with an embassy$/); }   // 15 / 0.21 = 71.4 -> 72
  assert.match(t.embassy.status, /^available · £1\.50 a week$/); assert.deepEqual(t.embassy.cmd, { kind: 'improveRelations', args: { to: 'b' } });
  assert.deepEqual(t.embargo.cmd, { kind: 'override', args: { kind: 'embargo', target: 'b' } }); assert.equal(t.claim.dialog, 'claim');
  // every tile has a hover line saying what it does
  for (const x of Object.values(t)) assert.ok(x.tip && x.tip.length > 15, x.id);
  assert.match(t.treaty.tip, /×0\.7/); assert.match(t.pact.tip, /×0\.4/); assert.match(t.embargo.tip, /−35/); assert.match(t.embassy.tip, /0\.21 a week, up to \+50/);
  assert.deepEqual(AGREEMENTS.map((a) => a.rel), [20, 40, 60, 40, 60]);
});

test('active: signed agreements, the open embassy with its weekly cost, an embargo in force', () => {
  const ag = open({ emb: { on: true }, ag: { list: [{ nation: 'b', kind: 'pact', cut: 0.6, ally: 'guarantee', rel: 70 }] } });
  const t = by(countryActions(env(REL(70), ag, { over: [{ kind: 'embargo', nation: 'a', target: 'b', until: 30 }] }), 'b'));
  assert.equal(t.embassy.label, 'Recall embassy'); assert.match(t.embassy.status, /active · \+0\.21 a week · £1\.50 a week/); assert.deepEqual(t.embassy.cmd, { kind: 'recallEmbassy', args: { to: 'b' } });
  for (const k of ['treaty', 'pact', 'guarantee']) { assert.equal(t[k].tone, 'active', k); assert.ok(t[k].off, `${k} is signed: nothing to click`); assert.match(t[k].status, /^active/); }
  assert.match(t.pact.status, /tariffs cut 60%/);
  assert.equal(t.union.tone, 'pos'); assert.equal(t.alliance.tone, 'pos');   // a trade agreement does not fill the union slot; a guarantee not the alliance
  assert.equal(t.embargo.label, 'Lift embargo'); assert.deepEqual(t.embargo.cmd, { kind: 'override', args: { cancel: 0 } });
});

test('blocked: the reason in words (embassy refusal, agreement limit and standard), proposed waits for the answer, their refusal is flagged', () => {
  const ag = open({ emb: { blocked: 'war' }, proposals: { b: { pact: 'limit', union: 'standard' } }, ag: { answers: [null, { score: -1, freeTrade: false, parts: [] }, null], wars: [{ with: 'b', rounds: 2, rel: -50 }] } });
  const t = by(countryActions(env(REL(65), ag), 'b', { treaty: 5 }));
  assert.equal(t.embassy.tone, 'neg'); assert.match(t.embassy.status, /a tariff war stands between you/); assert.ok(t.embassy.off);
  assert.match(t.pact.status, /you hold as many trade agreements as you may/); assert.equal(t.pact.tone, 'neg'); assert.ok(t.pact.off);
  assert.match(t.union.status, /standards of living/);
  assert.equal(t.treaty.tone, 'wait'); assert.match(t.treaty.status, /proposed: answer next week/); assert.ok(t.treaty.off);
  assert.match(t.guarantee.status, /available · they will refuse/); assert.ok(!t.guarantee.off);   // still sendable, the answer is in the words
  assert.equal(t.truce.tone, 'pos'); assert.deepEqual(t.truce.cmd, { kind: 'truce', args: { with: 'b' } });   // the tariff war shows Truce
  const low = by(countryActions(env(REL(-50), ag), 'b'));
  assert.equal(low.truce.tone, 'neg'); assert.match(low.truce.status, /below −40/); assert.ok(low.truce.off);
  // the proposal sent last week is settled by now
  assert.equal(by(countryActions(env(REL(65), ag, { week: 6 }), 'b', { treaty: 5 })).treaty.tone, 'warn');   // settled: available again (they refuse)
});

test('the tiles render as buttons that carry their command; disabled ones cannot be clicked', () => {
  const html = actionsHtml(countryActions(env(REL(45), open()), 'b'));
  assert.equal((html.match(/class="cp-tile/g) ?? []).length, 8);
  assert.match(html, /data-cp-cmd="[^"]*proposeAgreement/); assert.match(html, /data-cp-dialog="claim"/);
  assert.equal((html.match(/class="cp-tile [^"]*cp-off"[^>]* disabled/g) ?? []).length, 2);   // union and alliance
  assert.match(html, /tn-pos/); assert.match(html, /tn-warn/);
  assert.doesNotMatch(html, /undefined|NaN|\[object/);
});

test('the breakdown rows add up to the relations target; the head chip shows the drift and their answer', () => {
  const line = (key, label, icon, signed) => ({ key, label, icon, value: Math.abs(signed), sign: Math.sign(signed) });
  const lines = [line('trade', 'Trade between them (12 months)', 'trade', 12.5), line('agree', 'Agreement', 'scroll', 15), line('war', 'Tariff war', 'barred-gate', -20),
    line('memory', 'Remembered', 'scroll', 0), line('border', 'Shared border', 'state', -10), line('gap', 'Gap still closing', 'timer', 7.5),
    { key: 'target', label: 'Where relations are heading', icon: 'diplomacy', value: -2.5, sign: 0 }, { key: 'target_month', label: 'm', icon: 'calendar', value: 0, sign: 0 }];
  const b = relBreakdown({ lines, value: 5 });
  assert.deepEqual(b.rows.map((r) => r.key), ['trade', 'agree', 'war', 'border']);   // zero terms and the gap are not rows
  assert.equal(b.rows.reduce((s, r) => s + r.v, 0), -2.5); assert.equal(b.sum, b.target);
  const html = breakdownHtml(b);
  assert.match(html, /Heading to/); assert.match(html, /−2\.5/); assert.match(html, /\+12\.5/); assert.match(html, /tn-neg/);
  assert.match(breakdownHtml(null), /loading/);
  const d = driftArrow(5, -2.5);
  assert.equal(d.ar, '▼'); assert.match(d.word, /falling to −2\.5/); assert.equal(driftArrow(0, 0.4).word, 'steady');
  const head = countryHeadHtml({ name: 'Republic of Beta', nid: 'b', r: 5, share: 0.18, rank: 2, drift: d, answer: '<p>Their answer: accepts</p>', me: 'a' });
  assert.match(head, /Republic of Beta/); assert.match(head, /18% of the continent/); assert.match(head, /#2/); assert.match(head, /Neutral · \+5/); assert.match(head, /falling to/); assert.match(head, /Their answer: accepts/); assert.match(head, /data-cp-back/);
});

test('right-click a nation: the actions open now are listed, locked ones are not; your own nation lists none', () => {
  const e = env(REL(45), open());
  const m = menuFor({ open: 'diplomacy', args: { nation: 'b' } }, e);
  const labels = m.items.filter((x) => !x.sep).map((x) => x.label);
  assert.deepEqual(labels, ['Improve relations', 'Propose Trade Agreement', 'Propose Guarantee', 'Embargo', 'Open Republic of Beta']);   // union / alliance locked: absent
  assert.deepEqual(m.items.find((x) => x.label === 'Propose Trade Agreement').act, { send: { kind: 'proposeAgreement', args: { to: 'b', kind: 'pact' } } });
  assert.deepEqual(m.items.at(-1).act, { open: ['diplomacy', { nation: 'b' }] });
  // the highest tier available is offered: at 65 it is the union and the alliance
  assert.deepEqual(countryItems(env(REL(65), open()), 'b').map((x) => x.label), ['Improve relations', 'Propose Customs union', 'Propose Alliance', 'Embargo']);
  // an embassy open and an embargo in force: Recall and Lift take their place; a signed trade agreement is not offered again
  const ag = open({ emb: { on: true }, ag: { list: [{ nation: 'b', kind: 'pact', cut: 0.6, ally: null, rel: 45 }] } });
  assert.deepEqual(countryItems(env(REL(45), ag, { over: [{ kind: 'embargo', nation: 'a', target: 'b', until: 30 }] }), 'b').map((x) => x.label), ['Recall embassy', 'Propose Guarantee', 'Lift embargo']);
  // without the agreements reply yet (still loading) only the panel link shows; for yourself too
  assert.deepEqual(menuFor({ open: 'diplomacy', args: { nation: 'b' } }, { ...e, agreements: null }).items.map((x) => x.label), ['Open Republic of Beta']);
  assert.deepEqual(menuFor({ open: 'diplomacy', args: { nation: 'a' } }, e).items.map((x) => x.label), ['Open A']);
});

test('map menu: a state of another nation adds its nation actions, your own state does not', () => {
  const e = env(REL(45), open());
  const foreign = foreignStateItems(e, 'S2');
  assert.deepEqual(foreign.map((x) => x.label), ['Open Republic of Beta', 'Improve relations', 'Propose Trade Agreement', 'Propose Guarantee', 'Embargo']);
  assert.deepEqual(foreign[0].act, { open: ['diplomacy', { nation: 'b' }] });
  assert.deepEqual(foreignStateItems(e, 'S1'), []);   // yours
  assert.deepEqual(foreignStateItems(e, 'nowhere'), []);
  assert.deepEqual(foreignStateItems({ ...e, agreements: null }, 'S2').map((x) => x.label), ['Open Republic of Beta']);
});

test('the worker replies the panel reads: proposals per nation, and breakdown rows that sum to the target', async () => {
  const GAME = new URL('../', import.meta.url), out = [];
  const h = createHost({ post: (m) => out.push(m) });
  await h.handle({ type: IN.INIT, seed: '1', sources: [new URL('maps/testmodel/', GAME).href, new URL('maps/test5/', GAME).href], checks: false });
  await h.handle({ type: IN.STEP, weeks: 6 });
  const N = h.sim.tables.nations.rows.map((r) => r.id), me = h.sim.world.setup?.player >= 0 ? h.sim.world.setup.player : 0;
  const ask = async (what, id, args) => { out.length = 0; h.handle({ type: IN.DETAIL, what, id, args, reqId: 1 }); h.flush(); return out.find((m) => m.type === OUT.DETAIL)?.data; };
  const ag = await ask('agreements', null, {});
  const other = N.find((_, i) => i !== me);
  assert.deepEqual(Object.keys(ag.proposals[other]).sort(), ['alliance', 'guarantee', 'pact', 'treaty', 'union']);
  assert.ok(Object.values(ag.proposals[other]).every((v) => v === null || typeof v === 'string'));
  const e = await ask('explain', `relations:${N[me]}:${other}`);
  const b = relBreakdown(e);
  assert.ok(Math.abs(b.sum - b.target) < 1e-6, `rows ${b.sum} vs target ${b.target}`);
  assert.ok(b.rows.length >= 1 && Number.isFinite(b.now));
});
