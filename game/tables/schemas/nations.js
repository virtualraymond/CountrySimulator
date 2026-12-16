import { id, name, text, source } from './common.js';
export default {
  table: 'nations',
  required: true,
  fields: {
    id, name, source,
    num: { type: 'int', min: 0, required: true },
    archetype: { type: 'ref', table: 'archetypes', required: true },
    capital: { type: 'ref', table: 'states', required: true },
    stateCount: { type: 'int', min: 1 },
    pop: { type: 'number', min: 0 },
    literacy: { type: 'number', min: 0, max: 1 },
    currency: text,
    rate: { type: 'number', min: 0 },
    monetaryStandard: text,
    treasury: { type: 'number', min: 0 },
  },
};
