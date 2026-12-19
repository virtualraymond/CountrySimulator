// The building page's Information tab carries Victoria 3's subsidise toggle among its action icons
// (design/ownership-investment.md "A subsidy works as in Victoria 3"); a click shows at once, before the weekly tick applies it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { subsidyIb, subsidyShown } from '../ui/screens/bpage.js';

const nu = (sub) => ({ nation: 0, private: true, subsidy: sub });

test('own building: Subsidise when off, lit Stop when on', () => {
  const off = subsidyIb(nu({ on: false }), 0);
  assert.match(off, /data-nudge="subsidy"/); assert.match(off, /aria-pressed="false"/); assert.doesNotMatch(off, /bp-ib on/);
  const on = subsidyIb(nu({ on: true, paid: 12 }), 0);
  assert.match(on, /data-nudge="unsubsidy"/); assert.match(on, /bp-ib on/); assert.match(on, /Press to stop/);
});

test('no button for another nation, or a building that cannot be subsidised', () => {
  assert.equal(subsidyIb(nu({ on: false }), 1), '');
  assert.equal(subsidyIb(nu({ eligible: false }), 0), '');
  assert.equal(subsidyIb(null, 0), '');
});

test('a click shows as ordered until the tick applies it, then the real state takes over', () => {
  const want = { id: 'b7', on: true };
  const shown = subsidyShown(nu({ on: false }), want, 'b7');
  assert.equal(shown.subsidy.on, true); assert.equal(shown.subsidy.pending, true);
  assert.match(subsidyIb(shown, 0), /data-nudge="unsubsidy"[\s\S]*next weekly tick/);
  const applied = nu({ on: true });
  assert.equal(subsidyShown(applied, want, 'b7'), applied);           // tick applied: no pending mark
  assert.equal(subsidyShown(nu({ on: false }), want, 'b8').subsidy.on, false);   // another building untouched
});
