#!/usr/bin/env node
// Bureaucracy at the start, as Victoria 3's start dates (design/unrest-diplomacy.md "Bureaucracy, as Victoria 3").
//   node tools/start-bureaucracy.mjs [--dry] [--target dir]   (dir default data/aurelith; also run it on data/aurelith/rule-start)
// V3 countries start near balance (produced about 1.1 x used). Each nation's Government offices (in its capital) get the whole
// levels that make produced = 100 + (the start method's Bureaucracy a level) x levels reach 1.1 x used, where used (core/politics/bureaucracy.js bureauOf) counts the
// nation's states, its Schools level, and its treasury-owned building levels (each Government office level is one of them), staffed in
// full by moving the capital's cottagers (with their share of the group's cash) into the profession lines, as start-universities.mjs does.
// The old school buildings (the Schools institution has no teachers now) are dropped from the start; their professionals stay as people.
// Idempotent. Unlike the other start tools it may run on a settled start: it only adds offices and removes the schools, and the
// settle run (start-settle.mjs) carries both on from rule-start.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { labourParams } from '../core/labour/params.js';
import { linesOf, workers } from '../core/labour/market.js';
import { bureauOf, BUR } from '../core/politics/bureaucracy.js';
import { govBureaucracy } from '../core/progress/public.js';

const GAME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DRY = process.argv.includes('--dry');
const ti = process.argv.indexOf('--target');
const TARGET = path.resolve(GAME, ti > 0 ? process.argv[ti + 1] : 'data/aurelith');
export const RATIO = 1.1;   // produced / used at the start
const EPS = 1e-6, sig = (x) => +x.toPrecision(6);
const dir = (d) => pathToFileURL(path.join(GAME, d) + path.sep);
const read = (name) => { const f = path.join(TARGET, name), raw = fs.readFileSync(f, 'utf8'); return { f, raw, table: JSON.parse(raw) }; };
const write = ({ f, raw, table }) => {
  const head = raw.replace(/\r\n/g, '\n').split('\n').filter((l) => !/^\s{4}\{/.test(l));
  const open = head.findIndex((l) => /"rows":\s*\[/.test(l)), rows = table.rows;
  const out = [...head.slice(0, open + 1), ...rows.map((r, i) => '    ' + JSON.stringify(r) + (i < rows.length - 1 ? ',' : '')), ...head.slice(open + 1)];
  fs.writeFileSync(f, out.join('\n').replace(/\n/g, raw.includes('\r\n') ? '\r\n' : '\n'));
};

const SB = read('startBuildings.json'), SH = read('startHouseholds.json');
SB.table.rows = SB.table.rows.filter((r) => r.type !== 'school');
const NA = JSON.parse(fs.readFileSync(path.join(GAME, 'data/aurelith/nations.json'), 'utf8')).rows;
const bRow = new Map(SB.table.rows.map((r) => [r.id, r])), hRow = new Map(SH.table.rows.map((r) => [r.id, r]));
const { tables: T, hash } = await loadTables([dir('data/tables'), dir('data/aurelith')]);
const build = () => { T.startBuildings.rows = SB.table.rows; return createSim({ tables: T, tablesHash: hash, seed: 1 }).world; };

// 1. levels: used without the offices' own levels, then the whole levels that reach RATIO x used
// one week first: the law mirrors (Education step, so the Schools level) are set by the first weekly run; used does not depend on it otherwise
const sim0 = { ...createSim({ tables: (T.startBuildings.rows = SB.table.rows, T), tablesHash: hash, seed: 1 }) };
runWeek(sim0);
let world = sim0.world;
const levels = new Map();
for (const n of NA) {
  const nIdx = T.nations.index.get(n.id), row = bRow.get(`${n.capital}:government_offices`);
  if (!row || n.id === 'unclaimed' || n.playable === false && !row) continue;
  const own = Math.max(1, Math.ceil(row.levels - 1e-6)), used = bureauOf(world, T, nIdx).used - own;   // adminCap is 0 at week 0: used does not depend on it
  const per = govBureaucracy(T, row);   // Bureaucracy a level of the office's start method (V3 10 / 50 / 65 / 100)
  const L = Math.max(own, Math.ceil((RATIO * used - BUR.BASE) / (per - RATIO)));
  if (!Number.isFinite(L)) throw new Error(`start-bureaucracy: ${n.id}: no level count (Bureaucracy a level ${per}, used ${used})`);
  levels.set(n.id, { L, per, used: used + L, nIdx });
  row.levels = L; row.built = L;
}
// 2. staff, from the capital's cottagers
world = build();
const LP = labourParams(T), nP = LP.nP, H = world.households, co = LP.co, sid = (s) => T.states.rows[s].id;
let moved = 0;
for (const bd of world.buildings) {
  if (bd.type !== 'government_offices' || !bRow.has(bd.id)) continue;
  const s = bd.state, row = bRow.get(bd.id), cott = hRow.get(`${sid(s)}:${LP.ids[co]}`);
  linesOf(T, LP, bd).forEach((ln, i) => {
    for (let q = 0; q <= i; q++) row.emp[q] ??= 0;
    const d = ln.perCap * bd.capacity - row.emp[i];
    if (!(d > EPS)) return;
    const g = s * nP + ln.p, gc = s * nP + co;
    const r = H.heads[g] > EPS ? workers(world, LP, s, ln.p) / H.heads[g] : workers(world, LP, s, co) / H.heads[gc];
    const h = d / r, id = `${sid(s)}:${LP.ids[ln.p]}`;
    let to = hRow.get(id);
    if (!to) { to = { ...cott, id, heads: 0, cash: 0, onPlot: 0 }; hRow.set(id, to); SH.table.rows.push(to); }
    const cash = cott.cash * h / cott.heads;
    to.heads = sig(to.heads + h); to.cash = sig((to.cash ?? 0) + cash);
    cott.heads = sig(cott.heads - h); cott.cash = sig(cott.cash - cash);
    row.emp[i] = sig(row.emp[i] + d);
    moved += h;
  });
}
for (const [id, v] of levels) console.log(`start-bureaucracy: ${id} government offices ${v.L} levels, produced ${BUR.BASE + v.per * v.L}, used ${v.used.toFixed(1)}`);
console.log(`start-bureaucracy: ${moved.toFixed(1)} heads of cottagers moved into their staff`);
if (!DRY) { write(SB); write(SH); console.log('start-bureaucracy: wrote startBuildings.json and startHouseholds.json in ' + TARGET); }
