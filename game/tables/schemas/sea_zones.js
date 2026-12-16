// Sea zones of Aurelith in ring order (specs/P8-map-start.md s.4.4). P8-map.
import { id, name, source } from './common.js';
export default {
  table: 'sea_zones',
  required: false,                                         // full map only (test maps name zones on their states)
  fields: {
    id, name, source,
    compass: { type: 'enum', values: ['W', 'NW', 'N', 'NE', 'E', 'SE', 'S', 'SW'], required: true },
    ring: { type: 'int', min: 0, required: true },         // position on the ring; sail weeks = ring steps (issue D5)
  },
};
