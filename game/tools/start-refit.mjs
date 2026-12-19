#!/usr/bin/env node
// Start refit: the start's methods and household cash to the start rules. Run after tools/start-trim.mjs, before
// tools/start-markets.mjs (which then settles the markets on the refitted start); rerun after any change to start techs.
//   node tools/start-refit.mjs [--dry]
// 0. Retired types and goods (design/buildings-construction.md, brickworks removed 18 Dec 2026; design/goods-needs.md, Victoria 3
//    goods 18 Dec 2026): a type in MERGED becomes levels of its successor in the same state (levels, staff, cash and loan
//    added; potato farms are farms). Any other start building whose type the tables no longer have is removed: its workers go
//    back to the pool (jobless in their group), its cash pays down its loan and the rest of the loan is written off (cash beyond
//    the loan is lost with the building). A retired good (era 'retired' in
//    goods.json) leaves every start stock: buildings' held goods, markets, routes and lots in transit.
// 1. Methods (design/production-methods-tech.md "Start techs"): every start building runs the best method its nation
//    knows at the start (tools/start-methods.js). Its employed are kept per profession up to the new method's jobs; the
//    rest are jobless in their group (no one moves).
// 2. Cash (design/pops-wages-needs.md): every non-owner household group holds DISSAVE.weeks of its cash income, i.e.
//    its whole income (wages, plot sales and subsistence income are all cash): the level the dissave rule holds cash at. Spending
//    cannot be the measure (it is capped by the cash on hand, so it would shrink to nothing). Measured on the start world
//    over weeks MEASURE (the cottage cash starts once week 0-4's cloth orders set its cap); PASSES passes, as income moves a
//    little with cash.
//    A group whose cash moved gets its level (wl) and income estimate (incE) from the start pass on its new cash, as a
//    new game derives them; the others keep their frozen values. Money is not conserved here: this is the start.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { makeBuilding } from '../core/state.js';
import { labourParams, DISSAVE } from '../core/labour/params.js';
import { linesOf } from '../core/labour/market.js';
import { withStartMethods } from './start-methods.js';
import { ruleSetStartOnly } from './start-guard.mjs';

const GAME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
ruleSetStartOnly(GAME, 'start-refit');
const DRY = process.argv.includes('--dry');
const PASSES = 5, MEASURE = [5, 8];
const sig = (x) => Number(x.toPrecision(6));
const mk = (name, rows) => Object.freeze({ table: name, schemaVersion: 1, rows, index: new Map(rows.map((r, i) => [r.id, i])) });

const { tables, hash } = await loadTables([new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)]);
const LP = labourParams(tables), nP = LP.nP;

// ---- 0. retired types and goods
const RETIRED = new Set(tables.goods.rows.filter((g) => g.era === 'retired').map((g) => g.id));
const MERGED = { potfarm: 'farm' };
const add = (a, b) => (Array.isArray(a) ? a.map((x, i) => x + (b?.[i] ?? 0)) : (a ?? 0) + (b ?? 0));
let start0 = tables.startBuildings.rows.map((r) => ({ ...r }));
for (const r of start0.filter((x) => MERGED[x.type])) {
  const into = start0.find((x) => x.state === r.state && x.type === MERGED[r.type]);
  if (!into) { Object.assign(r, { id: `${r.state}:${MERGED[r.type]}`, type: MERGED[r.type], method: undefined }); continue; }
  for (const k of ['levels', 'built', 'cash', 'loan', 'sales', 'emp']) into[k] = add(into[k], r[k]);
  r.merged = true;
}
start0 = start0.filter((r) => !r.merged);
const gone = start0.filter((r) => !tables.buildings.index.has(r.type));
const lost = gone.reduce((a, r) => a + Math.max(0, (r.cash ?? 0) - (r.loan ?? 0)), 0);   // cash beyond the loan closes with the building
const goodOf = (id) => id.slice(id.lastIndexOf(':') + 1).split('|')[0];
const startMarkets = tables.startMarkets.rows.filter((r) => !RETIRED.has(goodOf(r.id)));
const startFlows = tables.startFlows.rows.filter((r) => !RETIRED.has(goodOf(r.id)));
const startLots = tables.startLots.rows.filter((r) => !RETIRED.has(goodOf(r.route ?? r.id)));
const kept = start0.filter((r) => tables.buildings.index.has(r.type)).map((r) => {
  if (!r.held || !Object.keys(r.held).some((g) => RETIRED.has(g))) return r;
  return { ...r, held: Object.fromEntries(Object.entries(r.held).filter(([g]) => !RETIRED.has(g))) };
});
console.log(`start-refit: merged ${tables.startBuildings.rows.length - start0.length} (${Object.keys(MERGED).join(', ')}); cash ${gone.reduce((a, r) => a + (r.cash ?? 0), 0).toFixed(0)} repays loans, ${gone.reduce((a, r) => a + (r.loan ?? 0) - (r.cash ?? 0), 0).toFixed(0)} written off, ${lost.toFixed(0)} cash lost`);
console.log(`start-refit: removed ${gone.length} buildings of retired types (${[...new Set(gone.map((r) => r.type))].join(', ') || 'none'}; ${gone.reduce((a, r) => a + (r.emp ?? []).reduce((x, y) => x + y, 0), 0).toFixed(0)} workers to the pool); retired goods ${[...RETIRED].join(', ') || 'none'}: ${tables.startMarkets.rows.length - startMarkets.length} market, ${tables.startFlows.rows.length - startFlows.length} route and ${tables.startLots.rows.length - startLots.length} lot rows dropped`);

// ---- 1. methods
const before = kept, after = withStartMethods(tables, before);
const moved = {};
const rowsB = after.map((r, i) => {
  const o = before[i];
  if (r.method === o.method) return r;
  moved[`${o.method ?? o.type} -> ${r.method}`] = (moved[`${o.method ?? o.type} -> ${r.method}`] ?? 0) + 1;
  if (!Array.isArray(o.emp)) return r;
  const s = tables.states.index.get(r.state), lv = r.levels ?? 0;
  const lineOf = (row) => linesOf(tables, LP, makeBuilding(tables, { id: row.id, type: row.type, state: s, capacity: lv, method: row.method }));
  const had = new Map();
  lineOf(o).forEach((l, k) => had.set(l.p, (had.get(l.p) ?? 0) + (o.emp[k] ?? 0)));
  const emp = lineOf(r).map((l) => { const e = Math.min(had.get(l.p) ?? 0, l.perCap * lv); had.set(l.p, (had.get(l.p) ?? 0) - e); return sig(e); });
  return { ...r, emp };
});
console.log(`start-refit: methods moved: ${Object.entries(moved).map(([k, v]) => `${k} x${v}`).join(', ') || 'none'}`);

// ---- 2. cash
const hh = tables.startHouseholds.rows.map((r) => ({ ...r }));
const ids = hh.map((r) => r.id.split(':')), gOf = hh.map(() => 0);
hh.forEach((r, i) => { const [sid, pid] = ids[i]; gOf[i] = tables.states.index.get(sid) * nP + LP.ids.indexOf(pid); });
const owner = hh.map((r, i) => !!LP.OWNER[gOf[i] % nP]);
const cash0 = hh.map((r) => r.cash ?? 0);
const changed = hh.map(() => false);
const tablesOf = () => ({ ...tables, startBuildings: mk('startBuildings', rowsB), startMarkets: mk('startMarkets', startMarkets),
  startFlows: mk('startFlows', startFlows), startLots: mk('startLots', startLots),
  startHouseholds: mk('startHouseholds', hh.map((r, i) => { if (!changed[i]) return r; const { wl, incE, ...x } = r; return x; })) });
for (let pass = 0; pass < PASSES; pass++) {
  const sim = createSim({ tables: tablesOf(), tablesHash: hash, seed: '1', startYear: 1836 }), H = sim.world.households;
  const inc = new Float64Array(H.cash.length);
  for (let k = 1; k <= MEASURE[1]; k++) {
    runWeek(sim);
    if (k >= MEASURE[0]) for (let g = 0; g < inc.length; g++) inc[g] += H.incomeLast[g] / (MEASURE[1] - MEASURE[0] + 1);
  }
  let tot = 0, was = 0;
  hh.forEach((r, i) => {
    if (owner[i]) return;
    const g = gOf[i], c = DISSAVE.weeks * Math.max(0, inc[g]);
    was += r.cash ?? 0; tot += c;
    if (Math.abs(c - cash0[i]) > 0.01 * Math.max(1, cash0[i])) changed[i] = true;
    r.cash = sig(c);
  });
  const byP = {};
  hh.forEach((r, i) => { if (!owner[i]) { const p = LP.ids[gOf[i] % nP]; byP[p] = (byP[p] ?? 0) + r.cash; } });
  console.log(`start-refit: cash pass ${pass + 1}: households' cash ${was.toFixed(0)} -> ${tot.toFixed(0)} (${Object.entries(byP).map(([p, v]) => `${p} ${v.toFixed(0)}`).join(', ')})`);
}
// the level and income estimate of the moved groups from the start pass on their new cash
{
  const sim = createSim({ tables: tablesOf(), tablesHash: hash, seed: '1', startYear: 1836 }), H = sim.world.households;
  hh.forEach((r, i) => { if (changed[i]) { r.wlV3 = H.wl[gOf[i]]; delete r.wl; r.incE = sig(H.incE[gOf[i]]); } });
}
const coIds = hh.map((r, i) => (gOf[i] % nP === LP.co ? i : -1)).filter((i) => i >= 0);
const sum = (a, f) => a.reduce((x, i) => x + f(i), 0);
console.log(`start-refit: cottagers' cash ${sum(coIds, (i) => cash0[i]).toFixed(0)} -> ${sum(coIds, (i) => hh[i].cash).toFixed(0)}; groups re-levelled: ${changed.filter(Boolean).length}`);

if (!DRY) {
  const write = (file, rows) => {
    const F = path.join(GAME, 'data/aurelith', file), raw = fs.readFileSync(F, 'utf8'), crlf = raw.includes('\r\n');
    const head = raw.replace(/\r\n/g, '\n').split('\n').filter((l) => !/^\s{4}\{/.test(l));
    const open = head.findIndex((l) => /"rows":\s*\[/.test(l));
    const out = [...head.slice(0, open + 1), ...rows.map((r, i) => '    ' + JSON.stringify(r) + (i < rows.length - 1 ? ',' : '')), ...head.slice(open + 1)];
    fs.writeFileSync(F, out.join('\n').replace(/\n/g, crlf ? '\r\n' : '\n'));
    console.log(`start-refit: wrote ${rows.length} rows to data/aurelith/${file}`);
  };
  write('startBuildings.json', rowsB);
  write('startHouseholds.json', hh);
  if (startMarkets.length < tables.startMarkets.rows.length) write('startMarkets.json', startMarkets);
  if (startFlows.length < tables.startFlows.rows.length) write('startFlows.json', startFlows);
  if (startLots.length < tables.startLots.rows.length) write('startLots.json', startLots);
}
