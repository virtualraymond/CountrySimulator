#!/usr/bin/env node
// Universities at the start, as Victoria 3's start dates (design/production-methods-tech.md "Start universities").
//   node tools/start-universities.mjs [--dry]
// Every nation gets the mean university levels of V3's start countries of 5+ states in its tech tier (common/history/
// buildings, tiers from common/history/countries effect_starting_technology_tier_N), all in its capital, staffed in full
// by moving the capital's cottagers (with their share of the group's cash) into each profession the university employs,
// as tools/start-staff.mjs does. Run before the warm-up; idempotent (sets the levels, staffs only what is missing).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import { labourParams } from '../core/labour/params.js';
import { linesOf, workers } from '../core/labour/market.js';
import { TIER_OF } from './map-convert.js';
import { ruleSetStartOnly } from './start-guard.mjs';

const GAME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
ruleSetStartOnly(GAME, 'start-universities');
const DRY = process.argv.includes('--dry');
// V3 start countries with 5+ states: tier 1 GBR 13, FRA 7, USA 6, PRU 4; tier 2 AUS 4, FIN/HUN/NET/SWE 2, five with 0;
// tier 3 RUS 6, BRZ 4, MEX/POR 2, SPA 1, six with 0; tiers 4-7 none.
export const START_UNI = Object.freeze({ 1: 7.5, 2: 1.2, 3: 1.4 });
const EPS = 1e-6, sig = (x) => +x.toPrecision(6);

const dir = (d) => pathToFileURL(path.join(GAME, d) + path.sep);
const read = (name) => { const f = path.join(GAME, 'data/aurelith', name), raw = fs.readFileSync(f, 'utf8'); return { f, raw, table: JSON.parse(raw) }; };
const write = ({ f, raw, table }) => {
  const head = raw.replace(/\r\n/g, '\n').split('\n').filter((l) => !/^\s{4}\{/.test(l));
  const open = head.findIndex((l) => /"rows":\s*\[/.test(l)), rows = table.rows;
  const out = [...head.slice(0, open + 1), ...rows.map((r, i) => '    ' + JSON.stringify(r) + (i < rows.length - 1 ? ',' : '')), ...head.slice(open + 1)];
  fs.writeFileSync(f, out.join('\n').replace(/\n/g, raw.includes('\r\n') ? '\r\n' : '\n'));
};

const SB = read('startBuildings.json'), SH = read('startHouseholds.json');
const NA = JSON.parse(fs.readFileSync(path.join(GAME, 'data/aurelith/nations.json'), 'utf8')).rows;
const bRow = new Map(SB.table.rows.map((r) => [r.id, r])), hRow = new Map(SH.table.rows.map((r) => [r.id, r]));

// 1. the levels, in each capital (a new row copies the capital's government offices' wage)
let levels = 0;
for (const n of NA) {
  const L = START_UNI[TIER_OF[n.archetype]] ?? 0, id = `${n.capital}:university`;
  let row = bRow.get(id);
  if (!row && !(L > 0)) continue;
  if (!row) {
    const gov = bRow.get(`${n.capital}:government_offices`);
    row = { id, state: n.capital, type: 'university', levels: 0, built: 0, cash: 0, held: {}, sales: 0, loan: 0, wage: gov?.wage ?? 0, emp: [], hireRate: gov?.hireRate ?? 0.05 };
    bRow.set(id, row); SB.table.rows.push(row);
  }
  row.levels = L; row.built = L; levels += L;
}

// 2. their staff, from the capital's cottagers
const { tables: T, hash } = await loadTables([dir('data/tables'), dir('data/aurelith')]);
T.startBuildings.rows = SB.table.rows;   // the loader folds older household rows; their per-head ratios are all step 2 reads
const world = createSim({ tables: T, tablesHash: hash, seed: 1 }).world;
const LP = labourParams(T), nP = LP.nP, H = world.households, co = LP.co;
const sid = (s) => T.states.rows[s].id;
let moved = 0;
for (const bd of world.buildings) {
  if (bd.type !== 'university' || !bRow.has(bd.id)) continue;
  const s = bd.state, row = bRow.get(bd.id), cott = hRow.get(`${sid(s)}:${LP.ids[co]}`);
  linesOf(T, LP, bd).forEach((ln, i) => {
    for (let q = 0; q <= i; q++) row.emp[q] ??= 0;
    const d = ln.perCap * bd.capacity - row.emp[i];
    if (!(d > EPS)) return;
    const g = s * nP + ln.p, gc = s * nP + co;
    // workers per head of the profession; with none there, the cottagers' share scaled by the ladder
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
console.log(`start-universities: ${sig(levels)} levels in the capitals; ${moved.toFixed(1)} heads of cottagers moved into their staff`);
if (!DRY) { write(SB); write(SH); console.log('start-universities: wrote startBuildings.json and startHouseholds.json'); }
