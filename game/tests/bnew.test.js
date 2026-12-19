// A building still being built has its own page (Victoria 3's "0+1" building page): its progress, what holds it, who pays,
// Cancel and +1 level; links to it from the queue and the planner open that page, and a finished first level opens the real one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newPageHtml, parseNew, newArg, projectsOf } from '../ui/screens/bnew.js';
import { openBuildingAt } from '../ui/kit/buildlink.js';

const tables = { buildings: { rows: [{ id: 'university', name: 'University' }] }, states: { rows: [{ id: 'minsk', name: 'Minsk' }] }, goods: { rows: [{ id: 'tools', name: 'Tools' }] } };
const site = { type: 'university', state: 'minsk', size: 1, public: true, work: 0.4, weeksLeft: 12, cp: { got: 3 },
  cost: { paid: 1000, week: 100, left: 2000, payer: 'treasury' }, cancel: { site: 7, state: 'minsk', type: 'university', size: 1 }, shortages: [], needs: [] };
const clean = (h) => h.replace(/<[^>]*>/g, ' ');

test('the arg round-trips type and state', () => {
  assert.deepEqual(parseNew(newArg('university', 'minsk')), { type: 'university', state: 'minsk' });
  assert.equal(parseNew('12'), null); assert.equal(parseNew('new:university'), null);
});

test('the page shows 0+N, progress, payer, cost and a Cancel the player can press', () => {
  const q = { sites: [site], queue: [{ type: 'university', state: 'minsk', size: 1, why: 'share' }, { type: 'other', state: 'minsk', size: 1 }] };
  const h = newPageHtml({ tables, type: 'university', state: 'minsk', own: true, q });
  assert.equal(projectsOf(q, 'university', 'minsk').levels, 2);
  assert.match(h, /University/); assert.match(h, /Minsk/);
  assert.match(h, /<b>0<small>\+2<\/small><\/b>/);
  assert.match(h, /40(\.0)?% of its first level built/);
  assert.match(h, /Government \(treasury\)/);
  assert.match(h, /data-site-cancel=/); assert.match(h, /data-qcancel="0"/); assert.doesNotMatch(h, /data-qcancel="1"/);
  assert.match(h, /data-build-direct=/);
  assert.match(h, /data-open="works"/);
  assert.ok(!/\b(NaN|undefined|null)\b/.test(clean(h)));
});

test('materials holding it are named; private projects cannot be cancelled; foreign states get no +', () => {
  const s = { ...site, public: false, stalled: true, shortages: ['tools'], cost: { ...site.cost, payer: 'owners' } };
  const h = newPageHtml({ tables, type: 'university', state: 'minsk', own: false, q: { sites: [s], queue: [] } });
  assert.match(h, /Waiting for materials: Tools/); assert.match(h, /Private owners/);
  assert.doesNotMatch(h, /data-site-cancel=/); assert.doesNotMatch(h, /data-build-direct=/);
});

test('nothing under way, or still loading, says so', () => {
  assert.match(newPageHtml({ tables, type: 'university', state: 'minsk', own: true, q: { sites: [], queue: [] } }), /Nothing of University is being built in Minsk now/);
  assert.match(newPageHtml({ tables, type: 'university', state: 'minsk', own: true, q: null }), /loading/);
});

test('a link to a building with no record yet opens its under-construction page; a built one opens its own page', () => {
  const opened = [];
  const store = { lists: { buildings: [{ id: 'b9', type: 'university', state: 0 }] }, static: { ids: { states: ['minsk', 'kiev'] } }, snap: { arrays: { bLevels: [1] } } };
  const ctx = { store, open: (s, a) => opened.push([s, a]) };
  openBuildingAt(ctx, 'university', 'kiev'); openBuildingAt(ctx, 'university', 'minsk');
  assert.deepEqual(opened, [['building', { building: 'new:university@kiev' }], ['building', { building: 'b9' }]]);
});
