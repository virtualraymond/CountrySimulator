// Sea legs between two zones (specs/P8-map-start.md s.4.4, issue D5): sailWeeks = min(|ia - ib|, 6 - |ia - ib|). P8-map.
import { id, source } from './common.js';
export default {
  table: 'sea_legs',
  required: false,
  fields: {
    id, source,
    from: { type: 'ref', table: 'sea_zones', required: true },
    to: { type: 'ref', table: 'sea_zones', required: true },
    sailWeeks: { type: 'number', min: 0, required: true },
  },
  rowRules: [(row) => (row.from && row.from === row.to ? ['from and to are the same zone (one zone has no sea leg)'] : [])],
};
