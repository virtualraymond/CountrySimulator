import { id, name, text, source } from './common.js';
export default {
  table: 'professions',
  required: true,
  fields: {
    id, name, source,
    code: { type: 'string', required: true },                // two-letter code used in staff columns (Fa, Ha ...)
    order: { type: 'int', min: 1, required: true },
    who: text,
    education: text,
    wageMultiplier: { type: 'number', min: 0, nullable: true },   // null = owners (no wage)
    wageNote: text,
    literacy: text,
    share1836: { type: 'number', min: 0, max: 1 },
    owner: { type: 'bool' },
  },
};
