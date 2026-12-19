// P9 U10 tech tree layout (specs/P9-screens.md s.10, s.12 T6 L1) and U11 drawer helpers (s.7, T20).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { layoutTree, chainOf, overlaps, techStates, DECADES, LANES } from '../ui/screens/techlayout.js';
import { crumbPush, crumbBack, MAX_CRUMB, trailRows, MAX_TRAIL } from '../ui/screens/drawer.js';

const rows = JSON.parse(readFileSync(new URL('../data/tables/techs.json', import.meta.url), 'utf8')).rows;

// Keep the historical test ID. The current totals include security laws and technologies.
test('L1: 141 nodes, no overlaps, every needs id is an edge, no edge goes right to left', () => {
  const L = layoutTree(rows);
  assert.equal(rows.length, 145);
  assert.equal(L.nodes.length, 145);
  assert.ok(L.nodes.every(Boolean));
  assert.deepEqual(overlaps(L.nodes), []);
  const want = rows.flatMap((r) => r.needs.map((n) => `${n}>${r.id}`)).sort();
  assert.deepEqual(L.edges.map((e) => `${e.from}>${e.to}`).sort(), want);
  const at = new Map(L.nodes.map((n) => [n.id, n]));
  for (const e of L.edges) {
    const a = at.get(e.from), b = at.get(e.to);
    assert.ok(a.col <= b.col, `${e.from} -> ${e.to} goes back a decade`);
    assert.ok(e.points.at(-1)[0] >= e.points[0][0], `${e.from} -> ${e.to} ends left of its start`);
    for (let k = 1; k < e.points.length; k++) {          // orthogonal elbows only
      const [x0, y0] = e.points[k - 1], [x1, y1] = e.points[k];
      assert.ok(x0 === x1 || y0 === y1, `${e.from} -> ${e.to} has a slanted segment`);
    }
  }
});

test('L2: columns are the 6 decades, lanes P/T/S in order, strands in first-appearance order', () => {
  const L = layoutTree(rows);
  assert.deepEqual(L.cols.map((c) => c.decade), [...DECADES]);
  assert.deepEqual(L.lanes.map((l) => l.id), [...LANES]);
  const firstStrands = []; for (const r of rows) if (r.branch === 'P' && !firstStrands.includes(r.strand)) firstStrands.push(r.strand);
  assert.deepEqual(L.lanes[0].strands.map((s) => s.name), firstStrands);
  for (const n of L.nodes) {
    const r = rows.find((x) => x.id === n.id);
    assert.equal(L.cols[n.col].decade, r.decade);
    assert.equal(n.lane, r.branch);
    const lane = L.lanes.find((l) => l.id === n.lane), st = lane.strands.find((s) => s.name === r.strand);
    assert.ok(n.y >= st.y && n.y + n.h <= st.y + st.h, `${n.id} outside its strand row`);
  }
  // stacked by table order inside a cell
  const cell = rows.filter((r) => r.branch === 'T' && r.decade === 1846 && r.strand === rows.find((x) => x.branch === 'T').strand);
  const ys = cell.map((r) => L.nodes.find((n) => n.id === r.id).y);
  assert.deepEqual(ys, ys.slice().sort((a, b) => a - b));
});

test('chainOf lights the whole needs chain back and forward', () => {
  const c = chainOf(rows, 'P-02');
  assert.ok(c.back.has('P-01') && c.back.has('P-08'));
  assert.ok(c.fwd.has('P-03'));
  assert.ok(!c.back.has('P-02') && !c.fwd.has('P-02'));
});

test('techStates: known / studying / available / locked / queued / ahead of its time / rivals', () => {
  const mini = [
    { id: 'A', decade: 1836, needs: [] }, { id: 'B', decade: 1846, needs: ['A'] },
    { id: 'C', decade: 1856, needs: ['B'] }, { id: 'D', decade: 1846, needs: ['A'] },
  ];
  const simIds = ['A', 'B', 'C', 'D'];
  const tech = Uint8Array.from([1, 0, 0, 0, /* rival */ 1, 1, 0, 0]);
  const s = techStates({ rows: mini, simIds, tech, me: 0, studying: 1, queue: ['B', 'D'], year: 1840 });
  assert.equal(s.get('A').state, 'known');
  assert.equal(s.get('B').state, 'studying'); assert.equal(s.get('B').ahead, true); assert.equal(s.get('B').queued, 1);
  assert.equal(s.get('C').state, 'locked');
  assert.equal(s.get('D').state, 'available'); assert.equal(s.get('D').queued, 2); assert.equal(s.get('D').ahead, false);
  assert.deepEqual(s.get('B').rivals, [1]); assert.deepEqual(s.get('C').rivals, []);
  // no research data: every node 'none' (R8 placeholder), never a crash
  const none = techStates({ rows: mini, simIds: [], tech: undefined });
  assert.ok([...none.values()].every((x) => x.state === 'none'));
});

test('T20 drawer: breadcrumb keeps at most 8, back pops; Why trail shows at most 5 links', () => {
  let c = [];
  for (let i = 0; i < 11; i++) c = crumbPush(c, `price:s${i}:grain`);
  assert.equal(c.length, MAX_CRUMB); assert.equal(MAX_CRUMB, 8);
  assert.equal(c.at(-1), 'price:s10:grain'); assert.equal(c[0], 'price:s3:grain');
  assert.deepEqual(crumbPush(c, c.at(-1)), c);           // same entry again: no new crumb
  c = crumbBack(c); assert.equal(c.at(-1), 'price:s9:grain'); assert.equal(c.length, 7);
  assert.deepEqual(crumbBack(['x']), ['x']);              // never pops the last one
  const trail = { links: Array.from({ length: 7 }, (_, k) => ({ week: k, icon: 'info', label: `l${k}`, value: k, unit: 'qty', ref: null })), also: [], stop: 'depth' };
  const r = trailRows(trail);
  assert.equal(MAX_TRAIL, 5); assert.equal(r.links.length, 5);
  assert.deepEqual(r.links.map((x) => x.week), [0, 6, 5, 4, 3]);   // night 3: the start stays on top (bible s.16 chain), then newest first
  assert.match(r.stop.text, /five links|5 links/);
});

test('T20 drawer entry: sums exact (T-K2 display), pending says not yet, no bad text', async () => {
  const { entryHtml, trailHtml } = await import('../ui/screens/drawer.js');
  const BAD = /\b(NaN|undefined|Infinity|null)\b|\[object/;
  const L = (key, value, link) => ({ key, label: key, icon: 'coin', value, sign: 1, link });
  const e1 = { id: 'price:a:grain', title: 'Grain', icon: 'g-grain', unit: 'money', value: 0.62, sum: true,
    lines: [L('src', 0.31, 'price:b:grain'), L('freight', 0.27), L('margin', 0.0093), L('above', 0.0307)], links: ['route:1'], hint: 'h',
    bandBar: { lo: 0.5, hi: 0.9, at: 0.62 }, spark: { field: 'price', axis: 'C', index: 0 } };
  const h1 = entryHtml(e1, { series: { fromWeek: 3, values: [[0.5, 0.6, 0.62]] } });
  assert.ok(!/rounding/.test(h1)); assert.match(h1, /£0\.62/); assert.match(h1, /data-go="price:b:grain"/);
  assert.match(h1, /since week 3/); assert.ok(!BAD.test(h1.replace(/<[^>]+>/g, '')));
  const third = 1 / 3;
  const h2 = entryHtml({ id: 'x', title: 'x', unit: 'money', value: 1, sum: true, lines: [L('a', third), L('b', third), L('c', third)] });
  assert.match(h2, /rounding/); assert.match(h2, /£1\.00/);
  const h3 = entryHtml({ id: 'wage:s:p', title: 'Going wage', icon: 'worker', pending: true, phase: 'P4', hint: 'Not yet: P4 fills this entry.' });
  assert.match(h3, /not yet/); assert.ok(!BAD.test(h3.replace(/<[^>]+>/g, '')));
  const h4 = trailHtml({ links: [{ week: 9, icon: 'g-grain', label: 'grain price', value: 0.4, unit: 'money', ref: 'explain:price:a:grain' },
    { week: 8, icon: 'info', label: 'record', value: null, unit: 'word', ref: 'reason:8:2' }], also: [], stop: 'decision' }, 'alert:3');
  assert.match(h4, /data-go="price:a:grain"/); assert.match(h4, /data-go="why:reason:8:2"/); assert.match(h4, /decision/);
  assert.ok(!BAD.test(h4.replace(/<[^>]+>/g, '')));
});
