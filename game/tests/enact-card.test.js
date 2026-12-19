// The law enactment card in the outliner (ui/screens/enactcard.js, V3's enactment widget): phases, Success / Stall,
// Negotiate count, setbacks, and the link to the law.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enactCard, enactCardHtml } from '../ui/screens/enactcard.js';

const g = { id: 'tariff', name: 'Trade Policy', steps: [{ id: 'a', name: 'Free Trade' }, { id: 'b', name: 'Mercantilism' }] };
const c = { lg: 1, target: 1, phase: 2, phases: 3, setbacks: 1, maxSetbacks: 3, pass: 0.24, adv: 0.5, stall: 0.02, debate: 0.24, win: 0.9,
  next: 4, interval: 14, opp: [{ id: 'squires', conceded: false, patron: false }, { id: 'exchange', conceded: true, patron: false }] };

test('enactment card: Success = pass + advance, Stall, two phases ticked and Adoption current, Negotiate 1, one setback, opens the law', () => {
  const e = enactCard(c, g);
  assert.equal(e.name, 'Mercantilism'); assert.equal(e.open, 1);
  const h = enactCardHtml(e);
  assert.match(h, /Enacting <b>Mercantilism<\/b>/);
  assert.match(h, /Success: <b class="pos">74%<\/b>/); assert.match(h, /Stall: <b class="neg">2\.0%<\/b>/);
  assert.equal((h.match(/class="ec-ph done"/g) ?? []).length, 2);
  assert.match(h, /class="ec-ph cur">Adoption/);
  assert.match(h, /Negotiate<b class="ec-cnt">1<\/b>/);
  assert.equal((h.match(/<i class="on"><\/i>/g) ?? []).length, 1);
  assert.match(h, /data-open="laws" data-args="\{&quot;lg&quot;:1\}"/);
  assert.equal(enactCardHtml(enactCard(null, g)), '');
  assert.match(enactCardHtml(enactCard({ ...c, stalled: 1, opp: [] }, g)), /halted/);
});
