// Export only the existing starting snapshot. No weekly advances or table edits.
import { writeFileSync } from 'node:fs';
import { loadTables } from '../../data/load.js';
import { check } from '../../tables/check.js';
import { createSim } from '../../core/tick.js';
import assert from 'node:assert/strict';
import { earthActivity, buildSnapshot } from '../../worker/snapshot.js';
import { MAPS } from '../../ui/session.js';

const scenario = MAPS.find(m => m.id === 'earth1836');
const { tables, hash } = await loadTables(
  [scenario.tables, scenario.map].map(p => new URL('../../' + p, import.meta.url)), { check });
const sim = createSim({ tables, tablesHash: hash, seed: '1836' });
const { landscape, atlasRails, atlasPorts } = buildSnapshot(sim).arrays;
const direct = earthActivity(sim.world);
assert.deepEqual(direct, { landscape, atlasRails, atlasPorts });
// Test the visual reader with isolated fixtures, without running a game week.
const factory = { type:'steelworks', state:300, levels:3, built:1, acct:{ made:13 } };
const fixture = { dims:{nStates:301}, buildings:[factory], legs:{railLevels:[2],portUsed:[0]} };
const heads = new Float64Array(301);
heads[300] = 19;
const read = () => Array.from(earthActivity(fixture,heads).landscape.slice(-7));
assert.deepEqual(read(),[19,0,0,0,3,13,0]);
factory.acct.made = 0;
factory.levels = 5;
assert.deepEqual(read(),[19,0,0,0,5,0,0]);
factory.built = 0;
assert.deepEqual(read(),[19,0,0,0,0,0,0]);
factory.built = 1;
factory.plot = true;
assert.deepEqual(read(),[19,0,0,0,0,0,0]);
const data = { states: tables.states.rows.length, legs: tables.legs.rows.length,
  landscape: Array.from(landscape), rails: Array.from(atlasRails), ports: Array.from(atlasPorts) };
writeFileSync(process.argv[2], JSON.stringify(data), { flag: 'wx' });
