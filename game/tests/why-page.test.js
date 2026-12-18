// Why? page (pure helpers, fixture data in the contract's shape: ctx.detail('problems') rows, ctx.detail('why') trails).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chainHtml, rowHtml, pageHtml, alertRowHtml, actKeys, dropDrawn, actsFor } from '../ui/screens/why.js';
import { trailHtml, trailRows } from '../ui/screens/drawer.js';
import { groupAlerts, alertInfo } from '../ui/screens/alerts.js';

const T = {
  goods: { rows: [{ id: 'grain', name: 'Grain', need: 'staple' }] },
  states: { rows: [{ id: 'ulsund', name: 'Ulsund' }] },
  buildings: { rows: [{ id: 'farm', name: 'Grain farm' }] },
  methods: { rows: [{ id: 'farm.open', building: 'farm', start: true, outputs: [{ good: 'grain', qty: 30 }] }] },
};
const trail3 = {
  links: [
    { icon: 'warning', label: 'Shops lost money', value: 120, unit: 'money', week: 10, ref: 'reason:10:3' },
    { icon: 'coin', label: 'Grain price high', value: 2.5, unit: 'ratio', week: 9, ref: 'explain:price:ulsund:grain' },
    { icon: 'grain', label: 'Fed share in Ulsund', value: 0.6, unit: 'pct', week: 8, ref: null },
  ],
  stop: 'event',
};
const overrideLever = { kind: 'guarantee', label: 'Guarantee Grain', state: 'ulsund', good: 'grain', cost: '-', time: '1 wk', side: '', cmd: { kind: 'override', args: { kind: 'guarantee', state: 'ulsund', good: 'grain', weeks: 26 } } };
const buildLever = { kind: 'build', label: 'Build Grain farm', state: 'ulsund', type: 'farm', size: 2, cmd: null };
const row = (o = {}) => ({ key: 'k1', icon: 'grain', title: 'Ulsund <b>goes</b> hungry', text: 'Grain is dear.', size: 12, unit: 'qty', sizeLabel: 'short a week', ref: 'explain:fed:ulsund', trail: trail3, acts: [overrideLever, buildLever], open: { screen: 'population', args: { tab: 'famine' } }, ...o });

test('a 3-link trail draws 2 chain buttons joined by an arrow, each with its target, then the stop words', () => {
  const h = chainHtml(trail3);
  assert.equal((h.match(/<button/g) ?? []).length, 1, 'the second link has a ref, the third is plain text');
  assert.match(h, /data-pin="price:ulsund:grain"/);
  assert.doesNotMatch(h, /Shops lost money/, 'the first link is the row\'s own title');
  assert.match(h, /Fed share in Ulsund/);
  const two = chainHtml({ ...trail3, links: [trail3.links[0], trail3.links[1], { ...trail3.links[2], ref: 'reason:7:1' }] });
  assert.equal((two.match(/class="wy-link"/g) ?? []).length, 2);
  assert.match(two, /data-why="reason:7:1"/); assert.match(two, /←/);
  assert.match(two, /Stopped at an event/);
  assert.match(chainHtml({ links: [trail3.links[0]] }), /No cause found in the record held/);
  assert.equal(chainHtml(null), '');
});

test('row levers: order / build buttons, the first the main one, then Open and Full chain', () => {
  const h = rowHtml(row(), T);
  assert.match(h, /data-order=/); assert.match(h, /data-build-direct=/);
  assert.ok(h.indexOf('act-main') > 0 && h.indexOf('act-main') < h.indexOf('act-2'), 'first lever is main');
  assert.equal((h.match(/act-main/g) ?? []).length, 1);
  assert.match(h, /data-open="population"/); assert.match(h, /data-why="explain:fed:ulsund"/); assert.match(h, /Full chain/);
  assert.match(h, /12 short a week/);
});

test('ids never appear where the contract gives names: the title is printed as given, escaped', () => {
  const h = rowHtml(row({ title: 'Ulsund <b>goes</b> hungry', trail: null }), T);
  assert.match(h, /Ulsund &lt;b&gt;goes&lt;\/b&gt; hungry/);
  assert.doesNotMatch(h, /<b>goes/);
  assert.doesNotMatch(h, />ulsund</);
});

test('page: nothing wrong shows the calm line and the Log button; groups keep their order and show "N more"', () => {
  const none = pageHtml({ alerts: [], groups: [] }, T);
  assert.match(none, /Nothing is going wrong in your nation this week/); assert.match(none, /data-open="log"/);
  const g = (id, more = 0) => ({ id, more, rows: [row({ key: id, title: `${id} row` })] });
  const h = pageHtml({ alerts: [], groups: [g('losses'), g('hunger', 3), g('shelves')] }, T);
  const at = (s) => h.indexOf(s);
  assert.ok(at('People going hungry') < at('Empty shelves') && at('Empty shelves') < at('Buildings losing money'));
  assert.match(h, /3 more/);
  assert.doesNotMatch(h, /Nothing is going wrong/);
  assert.doesNotMatch(pageHtml({ alerts: [], groups: [g('hunger')] }, T), /Empty shelves/);
  assert.match(pageHtml({ noNation: true }), /Pick a nation/);
  assert.match(pageHtml({ error: 'boom' }), /boom/);
});

test('"Needs your attention" comes first, with the alert\'s words, levers and the trail acts', () => {
  const a = { kind: 'famine', state: 'ulsund', fed: 0.4, week: 5, index: 2, info: null };
  a.info = alertInfo(a);
  const [g] = groupAlerts([a], { week: 6 });
  const h = pageHtml({ alerts: [{ g, trail: { ...trail3, acts: [overrideLever] }, wref: 'alert:2' }], groups: [{ id: 'hunger', more: 0, rows: [row()] }] }, T);
  assert.ok(h.indexOf('Needs your attention') < h.indexOf('People going hungry'));
  assert.match(alertRowHtml({ g, trail: null, wref: 'alert:2' }, T), /data-why="alert:2"/);
});

test('trailHtml draws the worker\'s acts once; a leaf trail reads "Nothing lies behind this record"', () => {
  const h = trailHtml({ ...trail3, acts: [overrideLever, buildLever] }, 'explain:fed:ulsund', T);
  assert.equal((h.match(/data-trail-acts/g) ?? []).length, 1);
  assert.equal((h.match(/data-order=/g) ?? []).length, 1); assert.equal((h.match(/data-build-direct=/g) ?? []).length, 1);
  assert.ok(h.indexOf('Stopped at an event') < h.indexOf('data-trail-acts'));
  assert.deepEqual(trailRows({ links: [], leaf: true }).leaf, true);
  const leaf = trailHtml({ links: [trail3.links[0]], leaf: true, stop: 'start' }, 'reason:1:1', T);
  assert.match(leaf, /Nothing lies behind this record/); assert.doesNotMatch(leaf, /data-trail-acts/);
  assert.match(trailHtml({ links: [trail3.links[0], trail3.links[1]], leaf: true, stop: 'start' }, 'x', T), /Stopped at the start/);
});

test('decorate adds nothing the worker\'s acts drew: same order command or same build target', () => {
  const drawn = new Set(actKeys(trailHtml({ ...trail3, acts: [overrideLever, buildLever] }, 'x', T)));
  assert.ok(drawn.has('override:guarantee:ulsund:grain') && drawn.has('build:farm:ulsund'));
  const own = actsFor('fed:ulsund', 'Less made here', T);
  assert.match(own, /Guarantee/); assert.match(own, /Ban Grain export/);
  const left = dropDrawn(own, drawn);
  assert.doesNotMatch(left, /Guarantee/); assert.doesNotMatch(left, /data-build-direct/); assert.match(left, /Ban Grain export/);
  assert.equal(dropDrawn(own, new Set(['override:guarantee:ulsund:grain', 'override:export_ban:ulsund:grain', 'build:farm:ulsund'])), '');
});
