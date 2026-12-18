#!/usr/bin/env node
// Construction sector start levels (specs/CONSTRUCTION-SECTOR.md s.5). Run after tools/warmup.js has written
// data/aurelith/startBuildings.json (the warm-up knows nothing of the sector); idempotent.
//   node tools/start-construction.mjs [--share 0.6] [--dry]
// Construction points are national and sites have no crews of their own (Raymond, 17 Dec 2026), so the start sector is all
// the building a nation can do. Measures, with NO sector, the construction points (CP) every site of the first year needs
// (the start pipeline plus what investors and the state queue start in year one: their whole crewWeeks), per state, and
// gives each nation share x its weekly need / (CP per level) levels (at least one, so no nation is left unable to build its
// sector), spread over its states by their need. Rows replace any earlier 'construction' rows of startBuildings.json.
// A nation's weekly need is what its first year really built before the change (OLD_CP below: CP a week worked by own crews,
// measured with this tool's former run at commit 9201921): without crews nothing finishes in the measuring run, so the
// crewWeeks investors start there run away (687 CP a week) and are only used to spread the levels over the states.
const OLD_CP = { yorsevholm: 2.61, wensolmark: 1.98, ulith: 3.6, ranova: 1.67, rosrosmark: 12.22, cascoren: 8.91, joror: 10.47, roslunsund: 8.74, tirholm: 5.23 };
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';

const GAME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const SHARE = args.includes('--share') ? Number(args[args.indexOf('--share') + 1]) : 1;
const FILE = path.join(GAME, 'data/aurelith/startBuildings.json');
const mkRow = (id, rows) => ({ table: 'startBuildings', schemaVersion: 1, rows, index: new Map(rows.map((r, i) => [r.id, i])) });

const { tables, hash } = await loadTables([new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)]);
const bare = { ...tables, startBuildings: mkRow('startBuildings', tables.startBuildings.rows.filter((r) => r.type !== 'construction')) };
const sim = createSim({ tables: bare, tablesHash: hash, seed: 1 });
const nS = bare.states.rows.length, cp = new Float64Array(nS), seen = new Set();
const count = () => { for (const s of sim.world.sites) if (!seen.has(s)) { seen.add(s); if (!s.retool && s.crewWeeks > 0) cp[s.state] += s.crewWeeks; } };
count();
for (let w = 0; w < 52; w++) { runWeek(sim); count(); }
const perLevel = (() => {   // CP a level makes a week on its base method
  const m = tables.methods.rows[tables.methods.index.get('construction.timber_and_brick')];
  return m.outputs[0].qty * 12 / 52;
})();
const wk = (s) => cp[s] / 52;
const rows = [];
// whole levels: each nation gets max(1, round(share x its weekly need / CP per level)), handed out one at a time to the state
// with the most need not yet covered (the nation's first state when it needs nothing)
const byNation = new Map();
bare.states.rows.forEach((st, s) => { if (!st.nation) return; if (!byNation.has(st.nation)) byNation.set(st.nation, []); byNation.get(st.nation).push(s); });
for (const list of byNation.values()) {
  const nid = bare.states.rows[list[0]].nation, need = OLD_CP[nid];
  if (need == null) continue;
  const target = Math.max(1, Math.round(SHARE * need / perLevel));
  const all = list.reduce((a, s) => a + wk(s), 0) || 1;
  const lv = new Map();
  for (let i = 0; i < target; i++) {
    let best = list[0], gap = -Infinity;
    for (const s of list) { const g = wk(s) / all * target - (lv.get(s) ?? 0); if (g > gap) { gap = g; best = s; } }
    lv.set(best, (lv.get(best) ?? 0) + 1);
  }
  for (const [s, n] of lv) {
    const st = bare.states.rows[s];
    rows.push({ id: `${st.id}:construction`, state: st.id, type: 'construction', method: 'construction.timber_and_brick', levels: n, built: n,
      cash: 200 * n, held: {}, sales: Math.round(perLevel * n * 20 * 1e3) / 1e3, loan: 0 });
  }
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
