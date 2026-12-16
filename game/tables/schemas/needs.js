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
    } },
    who: text,
    basket: { type: 'map', keys: ['subsistence', 'basic', 'comfortable', 'prosperous'], value: { type: 'number', min: 0, nullable: true } },
  },
};
