import { id, name, text, source } from './common.js';
export default {
  table: 'goods',
  required: true,
  fields: {
    id, name, source,
    category: { type: 'enum', values: ['staple', 'raw', 'energy', 'industrial', 'consumer', 'luxury', 'military'], required: true },
    basePrice: { type: 'number', min: 0, required: true, nullable: true },   // null only for military hooks
    bulk: { type: 'number', min: 0, nullable: true },                         // null = local / sails itself
    local: { type: 'bool' },                                                  // made and used inside one state
    spoil: text,
    need: text,
    era: text,
    eraTechs: { type: 'refs', table: 'techs' },
    substitutes: text,
    icon: { type: 'string', required: true },
    colour: text,
    counted: { type: 'bool' },                                                // false for military hooks
  },
  rowRules: [
    (row) => (row.category !== 'military' && row.basePrice == null ? ['basePrice: is missing (only military hooks may leave it empty)'] : []),
  ],
};
