import { id, name, text, source } from './common.js';
export default {
  table: 'services',
  required: true,
  fields: {
    id, name, source,
    basePrice: { type: 'number', min: 0, nullable: true, required: true },   // null = priced from wages (domestic service)
    priceNote: text,
    madeBy: text,
    boughtBy: text,
    era: text,
    eraTechs: { type: 'refs', table: 'techs' },
    substitutes: text,
    icon: { type: 'string', required: true },
    colour: text,
  },
};
