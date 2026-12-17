#!/usr/bin/env node
// Construction sector start levels (specs/CONSTRUCTION-SECTOR.md s.5). Run after tools/warmup.js has written
// data/aurelith/startBuildings.json (the warm-up knows nothing of the sector); idempotent.
//   node tools/start-construction.mjs [--share 0.6] [--dry]
// Measures the first year's average weekly construction points (CP) worked in each state with NO sector (every site on its own
// crews: the start pipeline plus what investors and the state queue start in year one), then gives each state with demand
// share x that demand / (CP per level) levels of the sector on its base method, so the service price starts near base and
// the fallback crews cover the peaks. Rows replace any earlier 'construction' rows of startBuildings.json.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';

const GAME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const SHARE = args.includes('--share') ? Number(args[args.indexOf('--share') + 1]) : 0.6;
const FILE = path.join(GAME, 'data/aurelith/startBuildings.json');
const mkRow = (id, rows) => ({ table: 'startBuildings', schemaVersion: 1, rows, index: new Map(rows.map((r, i) => [r.id, i])) });

const { tables, hash } = await loadTables([new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)]);
const bare = { ...tables, startBuildings: mkRow('startBuildings', tables.startBuildings.rows.filter((r) => r.type !== 'construction')) };
const sim = createSim({ tables: bare, tablesHash: hash, seed: 1 });
const nS = bare.states.rows.length, cp = new Float64Array(nS), prev = new Map();
for (let w = 0; w < 52; w++) {
  runWeek(sim);
  for (const s of sim.world.sites) { cp[s.state] += s.workDone - (prev.get(s) ?? 0); prev.set(s, s.workDone); }
}
const perLevel = (() => {   // CP a level makes a week on its base method
  const m = tables.methods.rows[tables.methods.index.get('construction.timber_and_brick')];
  return m.outputs[0].qty * 12 / 52;
})();
const wk = (s) => cp[s] / 52;
const rows = [];
// whole levels, only in states with demand: each nation gets share x its demand / (CP per level) levels (rounded), one each
// in its states of greatest demand
const byNation = new Map();
bare.states.rows.forEach((st, s) => { if (wk(s) > 0) { if (!byNation.has(st.nation)) byNation.set(st.nation, []); byNation.get(st.nation).push(s); } });
for (const list of byNation.values()) {
  const target = Math.round(SHARE * list.reduce((a, s) => a + wk(s), 0) / perLevel);
  list.sort((x, y) => wk(y) - wk(x)).slice(0, target).forEach((s) => {
    const st = bare.states.rows[s];
    rows.push({ id: `${st.id}:construction`, state: st.id, type: 'construction', method: 'construction.timber_and_brick', levels: 1, built: 1,
      cash: 200, held: {}, sales: Math.round(Math.min(perLevel, SHARE * wk(s) * 2) * 20 * 1e3) / 1e3, loan: 0 });
  });
}
const total = rows.reduce((a, r) => a + r.levels, 0);
console.log(`demand ${(cp.reduce((a, b) => a + b, 0) / 52).toFixed(2)} CP/week in ${rows.length} states; sector ${total.toFixed(3)} levels (${(total * perLevel).toFixed(2)} CP/week at ${perLevel.toFixed(2)} a level)`);
if (args.includes('--dry')) process.exit(0);

const raw = fs.readFileSync(FILE, 'utf8');
const crlf = raw.includes('\r\n');
const lines = raw.replace(/\r\n/g, '\n').split('\n');
const keep = lines.filter((l) => !/^\s{4}\{"id":"[^"]+:construction"/.test(l));
const isRow = (l) => /^\s{4}\{/.test(l);
let last = -1; keep.forEach((l, i) => { if (isRow(l)) last = i; });
keep[last] = keep[last].replace(/,?\s*$/, ',');
keep.splice(last + 1, 0, ...rows.map((r, i) => '    ' + JSON.stringify(r) + (i < rows.length - 1 ? ',' : '')));
fs.writeFileSync(FILE, keep.join('\n').replace(/\n/g, crlf ? '\r\n' : '\n'));
console.log('wrote', rows.length, 'rows to', path.relative(GAME, FILE));
