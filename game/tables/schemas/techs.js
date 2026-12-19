import { name, text, source, DECADES } from './common.js';
export default {
  table: 'techs',
  required: true,
  fields: {
    id: { type: 'id', required: true },
    name, source,
    branch: { type: 'enum', values: ['P', 'T', 'S'], required: true },
    strand: text,
    decade: { type: 'enum', values: DECADES, required: true },
    tier: { type: 'enum', values: ['I', 'II', 'III', 'IV', 'V', 'VI', 'retired'], required: true },   // retired: kept so saves load, never researched or shown
    startPool: { type: 'bool', required: true },
    needs: { type: 'refs', table: 'techs', required: true },
    unlocks: text,
    unlockIds: { type: 'any' },                               // building ids the grants touch; resolved in check.js
    grants: { type: 'any' },                                  // what the tech unlocks: [{ kind: method|building|law|budget|project|order, id, name }] (tools/techs-grants.js)
    expFrom: text,
    anchor: text,
  },
  rowRules: [
    (row) => ((row.modifiers || []).length ? ['modifiers: cost modifiers are gone (TECH-REWORK s.4)'] : []),
  ],
};
