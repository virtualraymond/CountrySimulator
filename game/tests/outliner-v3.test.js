// Outliner sections in the V3 layout (ui/screens/outline.js): the market's movers and the foldable section header.
import test from 'node:test';
import assert from 'node:assert/strict';
import { marketMovers, sectionHead } from '../ui/screens/outline.js';

test('outliner Markets: dearest four above base, cheapest four below, near-base prices left out', () => {
  const rows = [
    { gid: 'a', price: 3, base: 1 }, { gid: 'b', price: 1.5, base: 1 }, { gid: 'c', price: 1.001, base: 1 },
    { gid: 'd', price: 0.5, base: 1 }, { gid: 'e', price: 0.9, base: 1 }, { gid: 'f', price: null, base: 1 }, { gid: 'g', price: 2, base: 0 },
  ];
  const { up, down } = marketMovers(rows);
  assert.deepEqual(up.map((r) => r.gid), ['a', 'b']);
  assert.deepEqual(down.map((r) => r.gid), ['d', 'e']);
  assert.ok(Math.abs(up[0].vs - 2) < 1e-9);
  const many = Array.from({ length: 9 }, (_, i) => ({ gid: `x${i}`, price: 1 + (i + 1) / 10, base: 1 }));
  assert.equal(marketMovers(many).up.length, 4);
});

test('outliner section header: a fold button that names the section and its count', () => {
  const h = sectionHead('igs', 'Interest Groups', 6, 'interests');
  assert.match(h, /data-fold="igs"/);
  assert.match(h, /aria-expanded="true"/);
  assert.match(h, /Interest Groups<b>6<\/b>/);
});
