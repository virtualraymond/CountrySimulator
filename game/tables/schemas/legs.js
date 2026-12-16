import { id, source } from './common.js';
export default {
  table: 'legs',
  required: true,
  fields: {
    id, source,
    from: { type: 'ref', table: 'states', required: true },
    to: { type: 'ref', table: 'states', required: true },
    terrain: { type: 'string', required: true },
    roadFactor: { type: 'number', min: 0, required: true },
    railFactor: { type: 'number', min: 0, required: true, nullable: true },   // null = no rail (a pass leg before its pass)
    pass: { type: 'bool', required: true },
    river: { type: 'string', nullable: true },              // full map: rivers id
    // P8-map (specs/P8-map-start.md s.4.3)
    needsPass: { type: 'bool' },
    navigable: { type: 'bool' },
    riverDir: { type: 'enum', values: [1, -1], nullable: true },   // +1 water flows from -> to
    length: { type: 'number', min: 0 },
    canalSite: { type: 'number', min: 0, nullable: true },  // cost multiplier of the canal works (issue D9)
    maxRail: { type: 'int', min: 0 },
    railLevels: { type: 'number', min: 0 },
    edited: { type: 'any' },                                 // fields set by map_edits.md (C4 skips an edited terrain)
  },
  rowRules: [(row) => (row.from && row.from === row.to ? ['from and to are the same state'] : [])],
};
