// Warm-up money seeds (specs/P8-map-start.md s.4.5, PROV; stage A rescales them). One row per state, one per nation. P8-map.
import { id, source } from './common.js';
export default {
  table: 'seedMoney',
  required: false,
  fields: {
    id, source,                                            // 'state.<id>' | 'nation.<id>'
    state: { type: 'ref', table: 'states' },
    nation: { type: 'ref', table: 'nations' },
    wageMonth: { type: 'number', min: 0 },                 // W_s, own currency a month
    hhCash: { type: 'number', min: 0 },
    ownersCash: { type: 'number', min: 0 },
  },
  rowRules: [(row) => ((row.state == null) === (row.nation == null) ? ['exactly one of state or nation'] : [])],
};
