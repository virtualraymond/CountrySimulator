// Construction queue panel: the worksQueue detail agrees with buildPlan's queue, and the screen's HTML renders.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import { worksQueue } from '../worker/works-queue.js';
import { buildPlan } from '../worker/build-plan.js';
import { worksHtml } from '../ui/screens/works.js';
import { worksChip } from '../ui/screens/topbar.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables } = await loadTables([new URL('testmodel/', MAPS), new URL('test5/', MAPS)]);
const sim = createSim({ tables, tablesHash: 'h', seed: '1', startYear: 1836 });

test('worksQueue lists sites and the same waiting queue as buildPlan', () => {
  const q = worksQueue(sim, 0);
  assert.ok(Array.isArray(q.sites) && Array.isArray(q.queue));
  assert.deepEqual(q.queue, buildPlan({ sim, me: 0 }, null).queue);
  assert.equal(q.maxQueue, buildPlan({ sim, me: 0 }, null).maxQueue);
});

test('the screen renders for an empty and a non-empty queue', () => {
  const ctx = { tables };
  assert.match(worksHtml(ctx, null, {}), /Loading/);
  const empty = worksQueue(sim, 0);
  assert.match(worksHtml(ctx, empty, {}), /Construction queue/);
  const full = { ...empty, queue: [{ state: 't5_a0', type: 'wagons', size: 2 }, { state: 't5_a0', type: 'wagons', size: 1 }],
    sites: [{ type: 'wagons', state: 't5_a0', size: 1, public: true, work: .4, weeksLeft: 5, stalled: false, shortages: [] },
      { type: 'wagons', state: 't5_a0', size: 3, public: false, work: .7, weeksLeft: 2, stalled: true, shortages: ['grain'] }] };
  const html = worksHtml(ctx, full, { busy: true });
  assert.match(html, /data-qmove="1"/); assert.match(html, /materials: /); assert.doesNotMatch(html, /no budget/);
  assert.match(worksChip({ underway: 2, waiting: 1 }), /2 under way/);
});

test('levels of one building are one row; points made against queued carry the order that closes the gap', () => {
  const ctx = { tables, me: 0 };
  const q = { ...worksQueue(sim, 0), points: { made: 4, queued: 800, weeks: 200 },
    sites: [{ type: 'wagons', state: 't5_a0', size: 35, all: 35, active: 2, got: 4, left: 700, allWeeks: 175, public: true, work: .6, weeksLeft: 3,
      stalled: false, shortages: [], cp: { got: 3, rate: 3, ahead: 0 }, cancel: { site: 34, started: 0, state: 't5_a0', type: 'wagons', size: 1, cash: 0, levels: 35 } }] };
  const html = worksHtml(ctx, q, {});
  assert.match(html, /× 35/); assert.match(html, /2 building · 33 waiting/); assert.match(html, /60% next level/);
  assert.match(html, /<b>4<\/b> points made a week · <b>800<\/b> queued · about <b>200<\/b> weeks/);
  assert.match(html, /data-build-direct="[^"]*construction[^"]*priority/);
  assert.match(html, /levels&quot;:35|levels":35/);
  assert.doesNotMatch(worksHtml(ctx, { ...q, points: { made: 4, queued: 0, weeks: null } }, {}), /wk-pts/);
});
