import { id, name, text, source } from './common.js';
export default {
  table: 'overseas_regions',
  required: true,
  fields: {
    id, name, source,
    icon: { type: 'string', required: true },
    about: text,
    sells: text,
    buys: text,
    purseMetal: text,
    sendsPeople: text,
    takesPeople: text,
    crises: text,
    sailWeeks: { type: 'map', value: { type: 'number', min: 0, nullable: true } },   // sea zone -> sail weeks
    trade: { type: 'list', of: {
      good: { type: 'ref', table: 'goods', required: true },
      side: { type: 'enum', values: ['buys', 'sells'], required: true },
      refPrice: { type: 'number', min: 0, nullable: true },
      volume: text,
      trend: text,
    } },
  },
};
