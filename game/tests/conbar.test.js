// Construction strip under the clock: rows for government and private projects, waiting tiles, overflow count.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { conbarHtml, MAX_TILES } from '../ui/screens/conbar.js';

const tables = { buildings: { rows: [{ id: 'wagons', name: 'Wagon yard' }] }, states: { rows: [{ id: 't5_a0', name: 'Alda' }] }, goods: { rows: [{ id: 'grain', name: 'Grain' }] } };
const site = (o) => ({ type: 'wagons', state: 't5_a0', size: 1, public: true, work: 0.4, weeksLeft: 5, stalled: false, shortages: [], ...o });

test('nothing before the first reply', () => assert.equal(conbarHtml({ tables }, null), ''));

test('government sites, then waiting projects; private row; stall shown', () => {
  const q = { queue: [{ type: 'wagons', state: 't5_a0', size: 2 }], sites: [site({}), site({ public: false, stalled: true, shortages: ['grain'], work: 0.7 })] };
  const html = conbarHtml({ tables }, q);
  assert.match(html, /data-open="works"/);
  assert.match(html, /data-kind="gov"[\s\S]*40% built[\s\S]*waiting for the construction budget[\s\S]*data-kind="priv"/);
  assert.match(html, /cb-t st/);
  assert.match(html, /waiting for Grain/);
});

test('more projects than fit: +N', () => {
  const q = { queue: [], sites: Array.from({ length: MAX_TILES + 3 }, () => site({ public: false })) };
  const priv = conbarHtml({ tables }, q).split('data-kind="priv"')[1];
  assert.equal((priv.match(/class="cb-t/g) ?? []).length, MAX_TILES);
  assert.match(priv, />\+3</);
});

test('empty rows say so', () => {
  const html = conbarHtml({ tables }, { queue: [], sites: [] });
  assert.match(html, /Nothing queued/); assert.match(html, /Investors are building nothing/);
});
