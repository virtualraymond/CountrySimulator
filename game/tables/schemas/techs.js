import { name, text, source, DECADES } from './common.js';
export default {
  table: 'techs',
  required: true,
  fields: {
    id: { type: 'id', required: true },
    name, source,
    branch: { type: 'enum', values: ['P', 'T', 'S'], required: true },
    strand: text,
    decade: { type: 'enum', values: DECADES, required: true },
    tier: { type: 'enum', values: ['I', 'II', 'III', 'IV', 'V', 'VI'], required: true },
    modifiers: { type: 'any' },                // checked below (K, light, heavy)
    startPool: { type: 'bool', required: true },
    needs: { type: 'refs', table: 'techs', required: true },
    unlocks: text,
    unlockIds: { type: 'any' },                               // backticked ids in the unlock text; resolved in check.js
    expFrom: text,
    anchor: text,
  },
  rowRules: [
    (row) => (row.modifiers || []).filter((m) => !['K', 'light', 'heavy'].includes(m)).map((m) => `modifiers: "${m}" is not K, light or heavy`),
  ],
};
