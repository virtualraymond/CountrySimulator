import { id, source } from './common.js';
export default {
  table: 'legs',
  required: true,
  fields: {
    id, source,
    from: { type: 'ref', table: 'states', required: true },
    to: { type: 'ref', table: 'states', required: true },
    terrain: { type: 'string', required: true },
    roadFactor: { type: 'number', min: 0, required: true },
    railFactor: { type: 'number', min: 0, required: true },
    pass: { type: 'bool', required: true },
    river: { type: 'string', nullable: true },
  },
  rowRules: [(row) => (row.from && row.from === row.to ? ['from and to are the same state'] : [])],
};
