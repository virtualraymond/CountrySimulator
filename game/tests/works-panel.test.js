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
  const full = { ...empty, allocation: 0, queue: [{ state: 't5_a0', type: 'wagons', size: 2 }, { state: 't5_a0', type: 'wagons', size: 1 }],
    sites: [{ type: 'wagons', state: 't5_a0', size: 1, public: true, work: .4, weeksLeft: 5, stalled: false, shortages: [] },
      { type: 'wagons', state: 't5_a0', size: 3, public: false, work: .7, weeksLeft: 2, stalled: true, shortages: ['grain'] }] };
  const html = worksHtml(ctx, full, { busy: true });
  assert.match(html, /data-qmove="1"/); assert.match(html, /stalled/); assert.match(html, /no budget/);
  assert.match(worksChip({ underway: 2, waiting: 1 }), /2 under way/);
});
