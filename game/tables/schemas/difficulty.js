import { id, name, source } from './common.js';
export default {
  table: 'difficulty',
  required: true,
  fields: {
    id, name, source,
    order: { type: 'int', min: 1, required: true },
    dials: { type: 'map', required: true, value: { type: 'string', required: true } },
  },
};
