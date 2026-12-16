import { id, name, text, source } from './common.js';
export default {
  table: 'events',
  required: true,
  fields: {
    id, name, source,
    kind: { type: 'enum', values: ['event', 'situation'], required: true },
    category: { type: 'string', required: true },
    provisional: { type: 'bool' },
    trigger: { type: 'string', required: true },
    choices: { type: 'string', required: true },
    targets: { type: 'any' },                   // history target codes, checked below
  },
  rowRules: [
    (row) => (row.targets || []).filter((t) => !TARGETS.includes(t)).map((t) => `targets: "${t}" is not a history target code (${TARGETS.join(' ')})`),
  ],
};
export const TARGETS = ['POP', 'UNEMP', 'CRISES', 'FALL', 'GOLD', 'FREIGHT', 'GAPS', 'LAND', 'LIVING', 'DIV', 'TECH'];
