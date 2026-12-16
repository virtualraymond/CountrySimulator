import { id, name, text, source } from './common.js';
export default {
  table: 'archetypes',
  required: true,
  fields: {
    id, name, source,
    horizonYears: { type: 'number', min: 1, required: true },
    horizon: text,
    cashBand: { type: 'number', min: 0, required: true },
    debtCeiling: { type: 'number', min: 0, max: 1, required: true },
    rateStance: { type: 'string', required: true },
    rateShift: { type: 'number' },
    tradeStance: text,
    crisisDefault: text,
    lawLean: text,
    pactAppetite: text,
    favouriteNudge: text,
    slumpResponse: { type: 'enum', values: ['weak', 'moderate', 'strong'], required: true },
    centralBankStance: { type: 'enum', values: ['guardian', 'growth'], required: true },
  },
};
