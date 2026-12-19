import { id, name, text, source, qtyList, staffList } from './common.js';
export default {
  table: 'methods',
  required: true,
  fields: {
    id, name, source,
    building: { type: 'ref', table: 'buildings', required: true },
    order: { type: 'int', min: 0, required: true },
    needs: { type: 'refs', table: 'techs', required: true },
    needsText: text,
    start: { type: 'bool', required: true },                 // available in 1836 without a tech
    openTech: { type: 'bool' },                              // "Open: no tech yet" in the design
    inputs: qtyList(),
    outputs: { ...qtyList(), required: true },                // a private building's method makes something (tables/check.js); a public building's (Government offices, University) makes nothing
    staff: { ...staffList, required: true },
    profit: { type: 'number' },
    return: { type: 'number' },
  },
  rowRules: [
    (row) => (!row.start && !row.openTech && (!row.needs || row.needs.length === 0) ? ['needs: not "start" and names no tech'] : []),
  ],
};
