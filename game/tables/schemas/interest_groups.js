import { id, name, text, source } from './common.js';
export default {
  table: 'interest_groups',
  required: true,
  fields: {
    id, name, source,
    short: { type: 'string', required: true },               // column label in laws.md (Mill, Sq ...)
    icon: { type: 'string', required: true },
    colourToken: { type: 'string', required: true },
    colour: { type: 'string' },
    story: text,
    backers: text,
    leanings: { type: 'map', keyTable: 'professions', value: { type: 'number', min: 0, max: 100, nullable: true } },
  },
};
