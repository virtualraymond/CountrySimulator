// Budget deficit banner (BACKLOG dead ends): "Raise a tax" must name a rate, its £ a week and apply it from the banner.
import test from 'node:test';
import assert from 'node:assert/strict';
import { budgetAdvice, cashBand } from '../ui/screens/money/budget.js';
import { modelOf } from '../ui/screens/money/index.js';

test('deficit banner suggests a head-tax rate, its £ a week, and carries the set_tax order', () => {
  // head tax on at 0.50 bringing 7.5 a week: one more whole unit of rate is 15 a week; 17 spent against 7.5 -> 9.5 short
  const snap = { week: 5, arrays: { taxOn: [1, 0, 0, 0, 0], taxRate: [0.5, 0, 0, 0, 0], taxOpen: [1, 1, 1, 1, 1], taxUnit: [15, NaN, NaN, NaN, NaN], treasury: [100] } };
  const m = modelOf({ snap, stat: { ids: { nations: ['a'] } }, me: 0, tables: {} });
  const h = JSON.stringify(budgetAdvice(m, { tTax: 7.5, tSpend: 17, cb: cashBand(100, 17), taxes: [7.5, 0, 0, 0, 0], spend: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 17] }));
  assert.match(h, /Head tax to .* a head a year would bring in about/);
  assert.match(h, /set_tax/);
  assert.match(h, /&quot;rate&quot;:1\.15/);   // 0.50 + 9.5/15 = 1.133, the next 0.05 step up is 1.15: +9.75 a week closes the 9.50 deficit
});
