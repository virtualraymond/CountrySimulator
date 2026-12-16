// Warm-up seed buildings (map.md s.9 -> specs/P8-map-start.md s.4.5). Inputs to tools/warmup.js only. P8-map.
import { source } from './common.js';
export default {
  table: 'seedBuildings',
  required: false,
  fields: {
    id: { type: 'string', required: true },                // '<state>:<type>' (game building ids use ':')
    source,
    state: { type: 'ref', table: 'states', required: true },
    type: { type: 'ref', table: 'buildings', required: true },
    levels: { type: 'number', min: 0, required: true },
    method: { type: 'ref', table: 'methods' },
  },
};
