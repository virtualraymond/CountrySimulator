import { id, name, text, source } from './common.js';
export default {
  table: 'nations',
  required: true,
  fields: {
    id, name, source,
    num: { type: 'int', min: 0, required: true },
    archetype: { type: 'ref', table: 'archetypes', required: true, nullable: true },   // null: the unclaimed pseudo-nation
    capital: { type: 'ref', table: 'states', required: true, nullable: true },
    stateCount: { type: 'int', min: 1 },
    pop: { type: 'number', min: 0 },
    literacy: { type: 'number', min: 0, max: 1 },
    currency: text,
    rate: { type: 'number', min: 0 },
    monetaryStandard: text,                                 // full map: a laws id (copy of laws.monetary_standard)
    treasury: { type: 'number', min: 0 },                  // full map: own currency (map.md s.3 £k / rate)
    // P8-map (specs/P8-map-start.md s.4.1)
    laws: { type: 'map', value: { type: 'ref', table: 'laws', nullable: true } },     // { <law group>: <laws id> | null } (C10)
    economicSystem: { type: 'ref', table: 'laws', nullable: true },
    tariff: { type: 'ref', table: 'laws', nullable: true },
    banking: { type: 'ref', table: 'laws', nullable: true },
    par0: { type: 'number', min: 0 },
    goldPar: { type: 'number', min: 0 },
    silverPar: { type: 'number', min: 0 },
    treasuryGbp: { type: 'number', min: 0 },
    compactRealm: { type: 'bool' },
    playable: { type: 'bool' },
  },
};
