// Export only the existing starting snapshot. No weekly advances or table edits.
import { writeFileSync } from 'node:fs';
import { loadTables } from '../../data/load.js';
import { check } from '../../tables/check.js';
import { createSim } from '../../core/tick.js';
import { buildSnapshot } from '../../worker/snapshot.js';
import { MAPS } from '../../ui/session.js';

const scenario = MAPS.find(m => m.id === 'earth1836');
const { tables, hash } = await loadTables(
  [scenario.tables, scenario.map].map(p => new URL('../../' + p, import.meta.url)), { check });
const sim = createSim({ tables, tablesHash: hash, seed: '1836' });
const { landscape, atlasRails, atlasPorts } = buildSnapshot(sim).arrays;
const data = { states: tables.states.rows.length, legs: tables.legs.rows.length,
  landscape: Array.from(landscape), rails: Array.from(atlasRails), ports: Array.from(atlasPorts) };
writeFileSync(process.argv[2], JSON.stringify(data), { flag: 'wx' });
