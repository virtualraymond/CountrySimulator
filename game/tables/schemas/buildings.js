import { id, name, text, source, qtyList, staffList } from './common.js';
export default {
  table: 'buildings',
  required: true,
  fields: {
    id, name, source,
    group: { type: 'string', required: true },
    public: { type: 'bool', required: true },                 // public buildings are paid from the budget, no methods
    unlock: text,
    unlockTechs: { type: 'refs', table: 'techs' },
    start: { type: 'bool' },
    limit: text,
    build: { type: 'object', of: {
      crewWeeks: { type: 'number', min: 0, required: true },
      materials: qtyList(),
      cost: { type: 'number', min: 0 },
      months: { type: 'number', min: 0 },
    } },
    upkeep: { type: 'object', of: { staff: staffList, materials: qtyList(), cost: { type: 'number', min: 0 } } },
    staff: staffList,                                        // public buildings: staff per level
    materials: qtyList(),                                    // public buildings: materials per month
    effect: text,
    max: text,
  },
  rowRules: [
    (row) => (!row.public && !row.build ? ['build: a market building needs a build bill'] : []),
  ],
};
