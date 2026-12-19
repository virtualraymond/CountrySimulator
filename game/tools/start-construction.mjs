#!/usr/bin/env node
// Construction sector start levels (specs/CONSTRUCTION-SECTOR.md s.5). Run after tools/warmup.js has written
// data/aurelith/startBuildings.json (the warm-up knows nothing of the sector); idempotent.
//   node tools/start-construction.mjs [--share 1] [--dry]
// Construction points (CP) are national and sites have no crews of their own (Raymond, 17 Dec 2026), so the start sector is
// all the building a nation can do; sized up so the first year is not held back (Raymond, 17 Dec 2026, later). Runs a first
// year with an AMPLE sector (AMPLE levels in every state, so points never run short), takes each nation's mean CP bought a
// week (the national market's sold) and gives it share x that / (CP per level) levels (at least one), spread over its states
// by the CP its sites used there. Peaks above the mean queue, so growing the sector still matters.
// Rows replace any earlier 'construction' rows of startBuildings.json.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { loadTables } from '../data/load.js';
import { startMethodOf, techsOf } from './start-methods.js';
import { createSim, runWeek } from '../core/tick.js';
import { serviceOf } from '../core/finance/construction.js';
import { ruleSetStartOnly } from './start-guard.mjs';

const GAME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
ruleSetStartOnly(GAME, 'start-construction');
const args = process.argv.slice(2);
const SHARE = args.includes('--share') ? Number(args[args.indexOf('--share') + 1]) : 1;
const AMPLE = 6;
const FILE = path.join(GAME, 'data/aurelith/startBuildings.json');
const mkRow = (id, rows) => ({ table: 'startBuildings', schemaVersion: 1, rows, index: new Map(rows.map((r, i) => [r.id, i])) });
const real = (st) => st.nation && st.nation !== 'unclaimed';
const BASE = 'construction.timber_and_brick';

const { tables, hash } = await loadTables([new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)]);
const ample = tables.startBuildings.rows.filter((r) => r.type !== 'construction');
// each nation's sector runs the best method it knows at the start (tools/start-methods.js)
const techsBy = new Map(tables.nations.rows.map((n) => [n.id, techsOf(n)]));
const methodOf = (nid) => startMethodOf(tables.methods.rows, 'construction', techsBy.get(nid) ?? new Set()) ?? BASE;
for (const st of tables.states.rows) if (real(st)) ample.push({ id: `${st.id}:construction`, state: st.id, type: 'construction',
  method: methodOf(st.nation), levels: AMPLE, built: AMPLE, cash: 200 * AMPLE, held: {}, sales: 0, loan: 0 });
const bare = { ...tables, startBuildings: mkRow('startBuildings', ample) };
const sim = createSim({ tables: bare, tablesHash: hash, seed: 1 });
const W = sim.world, K = serviceOf(bare), NK = W.services.band.length / W.dims.nStates;
const nS = bare.states.rows.length, cp = new Float64Array(nS), used = new Map();
const first = new Map();
bare.states.rows.forEach((st, s) => { if (real(st) && !first.has(st.nation)) first.set(st.nation, s); });
for (let w = 0; w < 52; w++) {
  runWeek(sim);
  for (const s of W.sites) if (s.cpLast > 0 && !s.retool) cp[s.state] += s.cpLast;
  for (const [n, s] of first) used.set(n, (used.get(n) ?? 0) + W.services.sold[s * NK + K] / 52);   // national: the same in every state
}
const perLevel = (nid) => {   // CP a level makes a week on the nation's method
  const m = tables.methods.rows[tables.methods.index.get(methodOf(nid))];
  return m.outputs[0].qty * 12 / 52;
};
const rows = [];
// whole levels: each nation gets max(1, round(share x its CP a week / CP per level)), handed out one at a time to the state
// whose share of the nation's site CP is least covered (the nation's first state when its sites used none)
const byNation = new Map();
bare.states.rows.forEach((st, s) => { if (!real(st)) return; if (!byNation.has(st.nation)) byNation.set(st.nation, []); byNation.get(st.nation).push(s); });
for (const [nid, list] of byNation) {
  const target = Math.max(1, Math.round(SHARE * (used.get(nid) ?? 0) / perLevel(nid)));
  const all = list.reduce((a, s) => a + cp[s], 0) || 1;
  const lv = new Map();
  for (let i = 0; i < target; i++) {
    let best = list[0], gap = -Infinity;
    for (const s of list) { const g = cp[s] / all * target - (lv.get(s) ?? 0); if (g > gap) { gap = g; best = s; } }
    lv.set(best, (lv.get(best) ?? 0) + 1);
  }
  for (const [s, n] of lv) {
    const st = bare.states.rows[s];
    rows.push({ id: `${st.id}:construction`, state: st.id, type: 'construction', method: methodOf(nid), levels: n, built: n,
      cash: 200 * n, held: {}, sales: Math.round(perLevel(nid) * n * 20 * 1e3) / 1e3, loan: 0 });
  }
}
const total = rows.reduce((a, r) => a + r.levels, 0);
console.log(`used ${[...used].map(([n, v]) => `${n} ${v.toFixed(1)}`).join(', ')} CP/week; sector ${total} levels in ${rows.length} states (${rows.reduce((a, r) => a + r.levels * perLevel(bare.states.rows[bare.states.index.get(r.state)].nation), 0).toFixed(1)} CP/week)`);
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
