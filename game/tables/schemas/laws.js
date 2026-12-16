import { name, text, source } from './common.js';
export default {
  table: 'laws',
  required: true,
  fields: {
    id: { type: 'id', required: true },                      // <group>.<step>
    name, source,
    group: { type: 'id', required: true },
    groupName: { type: 'string', required: true },
    groupOrder: { type: 'int', min: 1, required: true },
    order: { type: 'int', min: 1, required: true },          // step position inside the group
    effects: { type: 'string', required: true },
    stances: { type: 'map', keyTable: 'interest_groups', required: true, value: { type: 'int', min: -2, max: 2, required: true } },
    calculated: { type: 'refs', table: 'interest_groups' },  // stances marked * (recomputed yearly)
    needs: { type: 'refs', table: 'techs', required: true },
    needsText: text,
  },
};
