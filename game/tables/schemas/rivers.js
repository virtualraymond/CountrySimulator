// River systems (map.md s.10 + map_edits.md; specs/P8-map-start.md s.4.4). P8-map.
import { id, name, source } from './common.js';
export default {
  table: 'rivers',
  required: false,
  fields: {
    id, name, source,
    states: { type: 'refs', table: 'states', required: true, nonEmpty: true },   // source -> mouth
    tributaries: { type: 'refs', table: 'states' },
    mouth: { type: 'ref', table: 'states', required: true },
    seaZone: { type: 'ref', table: 'sea_zones', nullable: true },
    navigableLegs: { type: 'refs', table: 'legs', required: true },
    floodMonth: { type: 'int', min: 0, max: 11, required: true },              // 0-based month (3 = April)
  },
};
