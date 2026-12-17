import { id, name, text, source } from './common.js';
export default {
  table: 'states',
  required: true,
  fields: {
    id, name, source,
    num: { type: 'int', min: 0, required: true },            // map.md's number, used by the leg list
    nation: { type: 'ref', table: 'nations', nullable: true, required: true },  // null = unclaimed
    capital: { type: 'bool', required: true },
    kind: { type: 'string', required: true },
    pop: { type: 'number', min: 0, required: true },         // thousands
    terrain: { type: 'string', required: true },
    roadFactor: { type: 'number', min: 0, required: true },
    railFactor: { type: 'number', min: 0, required: true },
    climate: { type: 'string', required: true },
    fertility: { type: 'number', min: 0, required: true },
    coast: { type: 'string', nullable: true },
    harbour: { type: 'int', min: 0, max: 3, required: true },
    seaZone: { type: 'string', nullable: true },
    river: { type: 'string', nullable: true },
    navigable: { type: 'bool' },
    risks: { type: 'object', of: { flood: { type: 'int', min: 0, required: true }, drought: { type: 'int', min: 0, required: true }, frost: { type: 'int', min: 0, required: true } } },
    deposits: { type: 'list', of: {                         // full map: minerals only (coal, iron, gold, silver, sulphur, oil)
      good: { type: 'ref', table: 'goods', required: true },
      known: { type: 'int', min: 0, required: true },
      total: { type: 'int', min: 0, required: true },
      kind: { type: 'string' },                              // gold placer | lode (PROV); seam, lode, field
      reserve: { type: 'number', min: 0 },                   // reserve0 (s.8.3)
    } },
    // P8-map (specs/P8-map-start.md s.4.2)
    people: { type: 'map', keyTable: 'professions', value: { type: 'number', min: 0 } },   // heads, thousands
    slots: { type: 'object', of: {
      arable: { type: 'int', min: 0, required: true }, forest: { type: 'int', min: 0, required: true },
      fish: { type: 'int', min: 0, required: true }, cotton: { type: 'int', min: 0, required: true },
      rubber: { type: 'int', min: 0, required: true },
      sugar: { type: 'int', min: 0, required: true }, tobacco: { type: 'int', min: 0, required: true },
      vine: { type: 'int', min: 0, required: true }, pasture: { type: 'int', min: 0, required: true },
    } },
    irrigationMax: { type: 'int', min: 0, max: 2 },
    drainageMax: { type: 'int', min: 0, max: 2 },
    isthmus: { type: 'bool' },
    edited: { type: 'any' },                                 // fields set by map_edits.md (C4 skips an edited terrain)
  },
  rowRules: [
    (row) => (row.deposits || []).filter((d) => d.known > d.total).map((d) => `deposits: ${d.good} known ${d.known} is more than total ${d.total}`),
  ],
};
