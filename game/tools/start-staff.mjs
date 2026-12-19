#!/usr/bin/env node
// Staff at the start (docs/ledger/COLLAPSE-STAGE2.md; Raymond, 17 Dec 2026: the start buildings must have their staff
// to begin with). Run after tools/start-chain.mjs; idempotent.
//   node tools/start-staff.mjs [--dry]
// The chain buildings start-chain adds (CHAIN below) are staffed in full: first from the jobless of each profession in
// the state, then by moving peasants (cottagers, with their share of the group's cash) into the profession. A state
// keeps at least KEEP of its people as peasants; if that leaves too few, every chain building there is staffed by the
// same share. People and their cash only change profession. Last, every state's peasants are set to the start's 20M a state
// on average spread by free arable land (design/economy-arc.md; tools/warmup.js WARM.PEASANT_HEADS, tools/slot-rules.js
// peasantHeadsOf): cash and income memory scale with the heads, so the start plot income per peasant is unchanged.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import { labourParams } from '../core/labour/params.js';
import { linesOf, workers, joblessOf } from '../core/labour/market.js';
import { WARM } from './warmup.js';
import { peasantHeadsOf } from './slot-rules.js';
import { arableUsed, freeArable, plotLevelStaff } from '../core/map/land.js';
import { ruleSetStartOnly } from './start-guard.mjs';

const GAME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
ruleSetStartOnly(GAME, 'start-staff');
const DRY = process.argv.includes('--dry');
const CHAIN = new Set(['farm', 'timbercamp', 'ironmine', 'coalmine', 'wagonyard', 'toolworks', 'steelworks']);
const KEEP = 0.3, EPS = 1e-6;   // KEEP: where the unstaffed start settled by itself after two years (peasants 29% of people)
const sig = (x) => +x.toPrecision(6);

const dir = (d) => pathToFileURL(path.join(GAME, d) + path.sep);
const { tables, hash } = await loadTables([dir('data/tables'), dir('data/aurelith')]);
const world = createSim({ tables, tablesHash: hash, seed: 1 }).world;
const LP = labourParams(tables), nP = LP.nP, nS = world.dims.nStates, H = world.households, co = LP.co;

const read = (name) => { const f = path.join(GAME, 'data/aurelith', name), raw = fs.readFileSync(f, 'utf8'); return { f, raw, table: JSON.parse(raw) }; };
const write = ({ f, raw, table }) => {
  const head = raw.replace(/\r\n/g, '\n').split('\n').filter((l) => !/^\s{4}\{/.test(l));
  const open = head.findIndex((l) => /"rows":\s*\[/.test(l)), rows = table.rows;
  const out = [...head.slice(0, open + 1), ...rows.map((r, i) => '    ' + JSON.stringify(r) + (i < rows.length - 1 ? ',' : '')), ...head.slice(open + 1)];
  fs.writeFileSync(f, out.join('\n').replace(/\n/g, raw.includes('\r\n') ? '\r\n' : '\n'));
};
const SB = read('startBuildings.json'), SH = read('startHouseholds.json');
const bRow = new Map(SB.table.rows.map((r) => [r.id, r])), hRow = new Map(SH.table.rows.map((r) => [r.id, r]));
const sid = (s) => tables.states.rows[s].id;

// what each chain building still needs, per state and profession
const short = Array.from({ length: nS }, () => []), want = new Float64Array(nS * nP);
for (const bd of world.buildings) {
  if (bd.plot || !CHAIN.has(bd.type) || !Array.isArray(bd.emp) || !bRow.has(bd.id)) continue;
  linesOf(tables, LP, bd).forEach((ln, i) => {
    const d = ln.perCap * bd.capacity - (bd.emp[i] ?? 0);
    if (d > EPS) { short[bd.state].push({ id: bd.id, i, p: ln.p, d }); want[bd.state * nP + ln.p] += d; }
  });
}

let staffed = 0, moved = 0, thin = 0;
for (let s = 0; s < nS; s++) {
  if (!short[s].length) continue;
  let pop = 0;
  for (let p = 0; p < nP; p++) pop += H.heads[s * nP + p];
  const cott = hRow.get(`${sid(s)}:${LP.ids[co]}`);
  const spare = Math.max(0, (cott?.heads ?? 0) - KEEP * pop);
  // heads of peasants each profession needs beyond its own jobless
  const perHead = (p) => {
    const g = s * nP + p, h = H.heads[g];
    if (h > EPS) return workers(world, LP, s, p) / h;
    const gc = s * nP + co;
    return H.heads[gc] > EPS ? workers(world, LP, s, co) / H.heads[gc] * LP.PW[p] / LP.PW[co] : 0;
  };
  const need = new Float64Array(nP);
  let needAll = 0;
  for (let p = 0; p < nP; p++) {
    const w = want[s * nP + p];
    if (!(w > EPS) || p === co) continue;
    const r = perHead(p);
    need[p] = r > 0 ? Math.max(0, w - joblessOf(world, LP, s, p)) / r : Infinity;
    if (Number.isFinite(need[p])) needAll += need[p];
  }
  const f = needAll > spare ? spare / needAll : 1;
  if (f < 1) thin += 1;
  for (let p = 0; p < nP; p++) {
    const h = need[p] * f;
    if (!(h > EPS) || !Number.isFinite(h)) continue;
    const id = `${sid(s)}:${LP.ids[p]}`;
    let to = hRow.get(id);
    if (!to) { to = { ...cott, id, heads: 0, cash: 0, onPlot: 0 }; hRow.set(id, to); SH.table.rows.push(to); }
    const cash = cott.cash * h / cott.heads;
    to.heads = sig(to.heads + h); to.cash = sig((to.cash ?? 0) + cash);
    cott.heads = sig(cott.heads - h); cott.cash = sig(cott.cash - cash);
    moved += h;
  }
  for (const x of short[s]) {
    const w = want[s * nP + x.p];
    // a profession gets its jobless plus the moved share; each of its buildings the same share of what it lacks
    const got = x.p === co || !Number.isFinite(need[x.p]) ? 0 : Math.min(w, Math.min(w, joblessOf(world, LP, s, x.p)) + Math.max(0, w - joblessOf(world, LP, s, x.p)) * f);
    const add = x.d * got / w;
    if (!(add > EPS)) continue;
    const row = bRow.get(x.id);
    row.emp ??= [];                                  // construction sector rows carry no staff fields
    for (let q = 0; q < x.i; q++) row.emp[q] ??= 0;
    row.emp[x.i] = sig((row.emp[x.i] ?? 0) + add);
    staffed += add;
  }
}

// the start's peasants, 20M a state on average spread by free arable land: the peasants who took the chain's jobs (and those
// the warm-up's sizing hired) are replaced
const SS = read('startStates.json'), sRow = new Map(SS.table.rows.map((r) => [r.id, r]));
const target = peasantHeadsOf(tables.states.rows, WARM.PEASANT_HEADS, Array.from({ length: nS }, (_, s) => arableUsed(world, s)));
let topped = 0;
for (let s = 0; s < nS; s++) {
  const cott = hRow.get(`${sid(s)}:${LP.ids[co]}`), want = sig(target[s]);
  if (!cott || !(cott.heads > 0) || Math.abs(cott.heads - want) < EPS) continue;
  const k = want / cott.heads;
  topped += want - cott.heads;
  cott.heads = want; cott.cash = sig(cott.cash * k);
  if (typeof cott.incE === 'number') cott.incE = sig(cott.incE * k);
  const st = sRow.get(sid(s));
  if (st && st.plotP0 > 0) st.plotP0 = sig(st.plotP0 * k);
}

// Victoria 3's start order: the buildings' jobs first (above), then peasants up to the plots' jobs (free arable land x a level's
// staff, as its subsistence farms), then whoever is left starts as jobless Laborers (V3 peasants are never unemployed:
// common/pop_types/peasants.txt unemployment = no). People and their cash only change profession.
let surplus = 0, over = 0;
const ratio = [];
for (let s = 0; s < nS; s++) {
  const cott = hRow.get(`${sid(s)}:${LP.ids[co]}`), g = s * nP + co;
  if (!cott || !(cott.heads > 0) || !(H.heads[g] > 0)) continue;
  const perHead = workers(world, LP, s, co) / H.heads[g], jobs = freeArable(world, tables, s) * plotLevelStaff(tables);
  if (!(perHead > 0) || !(jobs > 0)) continue;
  ratio.push(cott.heads * perHead / jobs);
  const fit = jobs / perHead;
  if (cott.heads <= fit + EPS) continue;
  over++;
  const lab = hRow.get(`${sid(s)}:${LP.ids[LP.ha]}`), k = fit / cott.heads, mh = cott.heads - fit, mc = cott.cash * (1 - k);
  if (!lab) continue;
  lab.heads = sig(lab.heads + mh); lab.cash = sig(lab.cash + mc);
  cott.heads = sig(fit); cott.cash = sig(cott.cash * k);
  if (typeof cott.incE === 'number') cott.incE = sig(cott.incE * k);
  surplus += mh;
}
ratio.sort((a, b) => a - b);
console.log(`start-staff: peasant workers per plot job median ${ratio[ratio.length >> 1]?.toFixed(2)}, range ${ratio[0]?.toFixed(2)}-${ratio[ratio.length - 1]?.toFixed(2)}; ${over} states over their plots, ${surplus.toFixed(0)} heads start as Laborers`);
console.log(`start-staff: peasants spread by arable land, ${WARM.PEASANT_HEADS} heads a state on average (${topped.toFixed(0)} heads added in all)`);
console.log(`start-staff: ${staffed.toFixed(0)} thousand workers placed in chain buildings; ${moved.toFixed(0)} thousand peasants (heads) moved into wage professions; ${thin} states short of peasants`);
if (!DRY) { write(SB); write(SH); write(SS); console.log('start-staff: wrote startBuildings.json, startHouseholds.json and startStates.json'); }
