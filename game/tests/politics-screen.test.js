// Politics screen: Laws and Interest Groups are one screen with Victoria 3's tabs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTab, tabsHtml, POL_TABS } from '../ui/screens/politics.js';
import { SCREENS, screenById } from '../ui/screens.js';

test('links open the right tab', () => {
  assert.equal(startTab('laws'), 'laws');
  assert.equal(startTab('government'), 'government');
  assert.equal(startTab('laws', { ig: 'grange' }), 'government');
  assert.equal(startTab('government', { group: 'trade' }), 'laws');
  assert.equal(startTab('laws', { tab: 'board' }), 'board');
  assert.equal(startTab('laws', { tab: 'nonsense' }), 'laws');
});

test('tab strip marks the active tab', () => {
  const h = tabsHtml('government');
  assert.equal((h.match(/class="pol-tab on"/g) ?? []).length, 1);
  assert.ok(h.includes('data-pol-tab="government" aria-selected="true"'));
  assert.deepEqual(POL_TABS.map(([k]) => k), ['overview', 'government', 'laws', 'board', 'movements']);
});

test('one Politics button: Interest Groups opens the same screen and lights the Politics button', () => {
  assert.equal(screenById('laws').name, 'Politics');
  assert.equal(screenById('interests').nav, false);
  assert.equal(screenById('interests').rail, 'laws');
  assert.equal(SCREENS.filter((s) => s.group === 'Politics' && s.nav !== false).map((s) => s.id).join(), 'laws,diplomacy');
});
