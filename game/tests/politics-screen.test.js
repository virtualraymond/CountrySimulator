// Politics screen: Laws and Interest Groups are one screen with Victoria 3's tabs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTab, tabsHtml, POL_TABS } from '../ui/screens/politics.js';
import { SCREENS, screenById } from '../ui/screens.js';

import { institutions, modelOf } from '../ui/screens/money/index.js';
import * as budget from '../ui/screens/money/budget.js';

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
  assert.deepEqual(POL_TABS.map(([k]) => k), ['overview', 'government', 'laws', 'institutions', 'board', 'movements']);
});

test('one Politics button: Interest Groups opens the same screen and lights the Politics button', () => {
  assert.equal(screenById('laws').name, 'Politics');
  assert.equal(screenById('interests').nav, false);
  assert.equal(screenById('interests').rail, 'laws');
  assert.equal(SCREENS.filter((s) => s.group === 'Politics' && s.nav !== false).map((s) => s.id).join(), 'laws,diplomacy');
});

test('Budget links to Politics where school levels use Bureaucracy and follow the law', () => {
  const schools = { min: 1, max: 5, level: 1, size: 1, rate: .125, access: .125, costLevel: 34.6, costNow: 34.6, people: 3460000, speedBase: 1/52 };
  const cache = new Map([['schools', { data: schools }]]);
  const m = modelOf({ cache, snap: { week: 1, arrays: { spendLevel: Array(budget.LINES.length).fill(1), spendWeek: Array(budget.LINES.length).fill(0) } } });
  const cash = budget.html(m);
  assert.match(cash, /data-open="laws"[^>]*&quot;institutions&quot;/);
  assert.doesNotMatch(cash, /set_schools|sp:schools|sp:bureaucracy|sp:police|sp:health/);
  assert.equal(startTab('laws', { tab: 'institutions' }), 'institutions');
  assert.ok(institutions.wants().some(w => w.what === 'bureaucracy' && w.every === 1));
  assert.ok(!budget.wants(m).some(w => w.what === 'schools'));
  const page = institutions.html(m);
  assert.match(page, /set_schools[^>]*&quot;level&quot;:2/);
  assert.match(page, /34.6 Bureaucracy/);
  assert.doesNotMatch(page, /set_spending/);
  Object.assign(schools, { max: 0, level: 0 });
  assert.doesNotMatch(institutions.html(m), /set_schools/);
  assert.match(institutions.html(m), /data-open="laws"[^>]*&quot;education&quot;/);
});
