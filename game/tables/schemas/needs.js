import { id, name, text, source, GOODLIKE } from './common.js';
export default {
  table: 'needs',
  required: true,
  fields: {
    id, name, source,
    level: { type: 'int', min: 1, max: 4, required: true },
    goods: { type: 'list', required: true, nonEmpty: true, of: {
      good: { type: 'ref', table: GOODLIKE, required: true },
      weight: { type: 'number', min: 0, nullable: true },
      min: { type: 'number', min: 0, max: 1 },
      max: { type: 'number', min: 0, max: 1 },
    } },
    who: text,
    basket: { type: 'map', keys: ['subsistence', 'basic', 'comfortable', 'prosperous'], value: { type: 'number', min: 0, nullable: true } },
  },
  rowRules: [
    row => row.values === undefined && row.basket ? [] :
      Array.isArray(row.values) && row.values.length === 99 &&
      row.values.every(v => Number.isFinite(v) && v >= 0) ? [] : ['expected 99 nonnegative weekly need values'],
    row => row.goods?.some(g => (g.min ?? 0) > (g.max ?? 1)) ? ['invalid supply limits'] : [],
  ],
};
