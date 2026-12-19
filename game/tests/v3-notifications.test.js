// Pauses only on tech and events; other red alerts become Victoria 3 notifications (Raymond, 17 Dec).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { notifyOf, toastHtml } from '../ui/screens/toasts.js';
import { pauseFor } from '../ui/screens/cards.js';

test('famine, tax crisis and revolution notify instead of pausing', () => {
  for (const kind of ['famine', 'tax-crisis', 'revolution']) assert.equal(pauseFor({ kind }, true), false, kind);
  const f = notifyOf({ kind: 'famine', state: 'jorosum', fed: 0.4 });
  assert.equal(f.title, 'Famine'); assert.equal(f.kind, 'bad'); assert.match(f.text, /Famine in/);
  assert.equal(f.open.screen, 'population'); assert.equal(f.open.args.tab, 'food');   // a famine notification opens the Food Security tab
  const html = toastHtml(f);
  assert.match(html, /class="toast [^"]* nt"/); assert.match(html, /data-go="population"/); assert.match(html, /data-x/);
  assert.equal(notifyOf({ kind: 'tech' }), null); assert.equal(notifyOf({ kind: 'event-card' }), null);
});
