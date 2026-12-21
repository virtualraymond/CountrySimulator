import { economyFixture } from './economy-fixture.js';
// Interaction review priorities 6-7: the People map lenses (jobless, wages, living) and the Watching list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addWatch, tripped, readWatch, watchHtml, MAX_WATCH, MAX_GOODS } from '../ui/screens/watch.js';
import { createHost } from '../worker/host.js';
import { IN, OUT } from '../worker/protocol.js';

const GAME = new URL('../', import.meta.url);
async function hostAt(map, weeks) {
  const out = [];
  const h = createHost({ post: (m) => out.push(m) });
  await h.handle({ type: IN.INIT, seed: '1', sources: [new URL('maps/testmodel/', GAME).href, economyFixture(map).href], checks: false });
  if (weeks) await h.handle({ type: IN.STEP, weeks });
  let reqId = 1;
  return { detail: async (what, id, args) => {
    out.length = 0;
    const r = reqId++;
    await h.handle({ type: IN.DETAIL, what, id, args, reqId: r });
    h.flush();
    const m = out.find((x) => x.reqId === r);
    if (m.type === OUT.ERROR) throw new Error(m.message);
    return m.data;
  } };
}

test('watch: add keeps no duplicates, default conditions, alert trips above / below', () => {
  let l = addWatch([], { kind: 'treasury' });
  l = addWatch(l, { kind: 'treasury' });
  assert.equal(l.length, 1);
  assert.deepEqual(l[0].cond, { op: 'below', v: 0 });
  l = addWatch(l, { kind: 'price', good: 'grain', state: 's1' });
  assert.equal(l[1].cond, null, 'a price has no default alert');
  for (let i = 0; i < 30; i++) l = addWatch(l, { kind: 'price', good: `g${i}`, state: 's1' });
  assert.equal(l.filter((w) => w.kind === 'price').length, MAX_GOODS, 'pinned goods have their own cap');
  assert.equal(l[0].kind, 'treasury', 'pinning goods never pushes out another row');
  for (let i = 0; i < 12; i++) l = addWatch(l, { kind: 'building', building: `b${i}` });
  assert.equal(l.filter((w) => w.kind !== 'price').length, MAX_WATCH);
  assert.equal(tripped({ cond: { op: 'below', v: 0 } }, -1), true);
  assert.equal(tripped({ cond: { op: 'above', v: 2 } }, 1), false);
  assert.equal(tripped({ cond: null }, 5), false);
  assert.equal(tripped({ cond: { op: 'below', v: 0 } }, null), false);
});

test('watch: reads the snapshot and draws rows', () => {
  const env = { me: 0, tables: { goods: { rows: [{ id: 'grain', name: 'Grain' }] }, states: { rows: [{ id: 's1', name: 'Ashford' }] } },
    store: { static: { ids: { states: ['s1'], goods: ['grain'] } }, lists: { buildings: [] } },
    snap: { arrays: { price: [1.5], treasury: [-20] } } };
  const r = readWatch({ kind: 'price', good: 'grain', state: 's1' }, env);
  assert.equal(r.v, 1.5); assert.equal(r.label, 'Grain in Ashford');
  const t = readWatch({ kind: 'treasury' }, env);
  const html = watchHtml([{ w: { kind: 'treasury', cond: { op: 'below', v: 0 } }, r: t, hit: true, i: 0 }]);
  assert.match(html, /wt-r hit/);
  assert.match(html, /Treasury/);
});

test('map: jobless, wages and living lenses have data and bands', async () => {
  const h = await hostAt('network', 2);
  for (const [ov, args] of [['jobless', {}], ['wages', { prof: 'hands' }], ['living', {}], ['jobless', { prof: 'hands' }]]) {
    const r = await h.detail('overlay', ov, args);
    assert.ok(!r.locked, `${ov} unlocked`);
    assert.ok(r.states.some((s) => s.v != null), `${ov} has values`);
    assert.ok(r.legend.length >= 3, `${ov} has a legend`);
  }
});
