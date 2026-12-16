import { id, name, text, source } from './common.js';
export default {
  table: 'states',
  required: true,
  fields: {
    id, name, source,
    num: { type: 'int', min: 0, required: true },            // map.md's number, used by the leg list
    nation: { type: 'ref', table: 'nations', nullable: true, required: true },  // null = unclaimed
    capital: { type: 'bool', required: true },
    kind: { type: 'string', required: true },
    pop: { type: 'number', min: 0, required: true },         // thousands
    terrain: { type: 'string', required: true },
    roadFactor: { type: 'number', min: 0, required: true },
    railFactor: { type: 'number', min: 0, required: true },
    climate: { type: 'string', required: true },
    fertility: { type: 'number', min: 0, required: true },
    coast: { type: 'string', nullable: true },
    harbour: { type: 'int', min: 0, max: 3, required: true },
    seaZone: { type: 'string', nullable: true },
    river: { type: 'string', nullable: true },
    navigable: { type: 'bool' },
    risks: { type: 'object', of: { flood: { type: 'int', min: 0, required: true }, drought: { type: 'int', min: 0, required: true }, frost: { type: 'int', min: 0, required: true } } },
    deposits: { type: 'list', of: {
      good: { type: 'ref', table: 'goods', required: true },
      known: { type: 'int', min: 0, required: true },
      total: { type: 'int', min: 0, required: true },
    } },
  },
  rowRules: [
    (row) => (row.deposits || []).filter((d) => d.known > d.total).map((d) => `deposits: ${d.good} known ${d.known} is more than total ${d.total}`),
  ],
};
