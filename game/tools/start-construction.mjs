#!/usr/bin/env node
// Construction sector start levels, by Victoria 3's rule (design/buildings-construction.md "The AI sizes its construction
// sector by money, as in Victoria 3"). Idempotent; reads the start as written.
//   node tools/start-construction.mjs [--share 0.65] [--weeks 13] [--dry]
// Construction points are national and sites have no crews of their own (Raymond, 17 Dec 2026), so the start sector is all
// the building a nation can do. Victoria 3's 1836 nations start with sectors making 60-70% of the construction their AI
// wants (wantedConstruction, core/ai/gaps.js), and their AI grows them from there (a level is added under 1.05x wanted).
// Rule: the start runs WEEKS weeks on the full rules (its money terms, pool and tax income, need a running economy); a nation
// keeps the sector it has (on 19 Dec 2026 they made 54-104% of their wanted points, 77% on average); one with none gets
// max(1, round(share x its wanted points a week / one level's points)) levels on the best method it knows,
// shared to its states by their present sector levels (largest remainder), or by their people when it has none.
// Never cut: below 0.75x wanted the AI builds sector levels before anything else (gaps.js CRITICAL), so a start cut to the
// share spent its first year on sector levels while ports and works waited (19 Dec 2026: shipping at the cap in all five
// port states after the settle, against one of five keeping the sector); raising Ulith's alone to the share left three. (Was: a first year's demand at an ample sector;
// at Victoria 3's construction costs that asks for every level the cap allows.)
// Rows replace any earlier 'construction' rows of startBuildings.json; the sector starts unstaffed and hires in week 1.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { loadTables } from '../data/load.js';
import { startMethodOf, techsOf } from './start-methods.js';
import { createSim, runWeek } from '../core/tick.js';
import { wantedConstruction } from '../core/ai/gaps.js';
import { shares } from './start-shipyards.mjs';
import { svcPerLevel } from './start-makers.mjs';
import { ruleSetStartOnly } from './start-guard.mjs';

const GAME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
ruleSetStartOnly(GAME, 'start-construction');
const args = process.argv.slice(2);
const arg = (k, d) => (args.includes(k) ? Number(args[args.indexOf(k) + 1]) : d);
const SHARE = arg('--share', 0.65), WEEKS = arg('--weeks', 13);
const FILE = path.join(GAME, 'data/aurelith/startBuildings.json');
const real = (st) => st.nation && st.nation !== 'unclaimed';
const BASE = 'construction.timber_and_brick';

const { tables, hash } = await loadTables([new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)]);
const techsBy = new Map(tables.nations.rows.map((n) => [n.id, techsOf(n)]));
// the method the nation's sector runs now, else the best it knows (tools/start-methods.js)
const nowMethod = new Map();
for (const r of tables.startBuildings.rows) if (r.type === 'construction') nowMethod.set(tables.states.rows[tables.states.index.get(r.state)].nation, r.method);
const methodOf = (nid) => nowMethod.get(nid) ?? startMethodOf(tables.methods.rows, 'construction', techsBy.get(nid) ?? new Set()) ?? BASE;
const capitalOf = (nid) => tables.states.rows.find((st) => st.nation === nid);
const perLevel = (nid) => svcPerLevel(tables, { id: 'plan', type: 'construction', state: capitalOf(nid).id, method: methodOf(nid) }, 'construction');   // points a level makes a week
const sim = createSim({ tables, tablesHash: hash, seed: 1 });
for (let w = 0; w < WEEKS; w++) runWeek(sim);
const ctx = { world: sim.world, tables };

const had = new Map();
for (const r of tables.startBuildings.rows) if (r.type === 'construction') had.set(r.state, (had.get(r.state) ?? 0) + (r.levels ?? 0));
const byNation = new Map();
tables.states.rows.forEach((st) => { if (real(st)) { if (!byNation.has(st.nation)) byNation.set(st.nation, []); byNation.get(st.nation).push(st); } });
const rows = [], report = [];
for (const [nid, list] of byNation) {
  const w = wantedConstruction(ctx, tables.nations.index.get(nid));
  const now = list.map((st) => had.get(st.id) ?? 0), nowL = now.reduce((a, x) => a + x, 0);
  // a nation's present sector stays; one with none gets SHARE of its wanted points
  const target = nowL > 0 ? nowL : Math.max(1, Math.round(SHARE * (w?.want ?? 0) / perLevel(nid)));
  const weights = now.some((x) => x > 0) ? now : list.map((st) => st.pop ?? 1);
  const lv = shares(target, weights);
  report.push(`${nid} ${nowL} -> ${target} (wanted ${(w?.want ?? 0).toFixed(0)}, made ${(w?.made ?? 0).toFixed(0)} a week)`);
  list.forEach((st, i) => {
    const n = lv[i];
    if (n > 0) rows.push({ id: `${st.id}:construction`, state: st.id, type: 'construction', method: methodOf(nid), levels: n, built: n,
      cash: 200 * n, held: {}, sales: Math.round(perLevel(nid) * n * 20 * 1e3) / 1e3, loan: 0 });
  });
}
const old = new Map(tables.startBuildings.rows.filter((r) => r.type === 'construction').map((r) => [r.id, r]));
if (rows.length === old.size && rows.every((r) => old.get(r.id)?.levels === r.levels)) {
  console.log('start-construction: every nation keeps its sector; nothing written');
  process.exit(0);
}
console.log(`start-construction: sector levels (a new one at ${SHARE} x Victoria 3's wanted points): ${report.join('; ')}`);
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
console.log('start-construction: wrote', rows.length, 'rows to', path.relative(GAME, FILE));
