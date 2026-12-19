#!/usr/bin/env node
// Start shipyards sized to their buyers (design/economy-arc.md "Start makers are sized to their buyers").
//   node tools/start-shipyards.mjs [--dry]
// Why: the start had no shipyard, so ports and fisheries bought clippers no one made; ports ran without their input,
// shipping stayed dear in port states and goods waited for freight. Victoria 3's 1836 start places building_shipyard
// (pm_basic_shipbuilding) in a few port states (common/history/buildings, 58 in the whole world).
// Rule: use = clippers every start building buys a week at full staff (its start method's inputs); the continent gets
// ceil(use / one shipyard level's output) levels, shared out to nations by their use (largest remainder), then inside a
// nation to its harbour states by their own use. One level makes more clippers than most nations use, so rounding up per
// nation would make about twice the use. New levels are staffed in full by moving the state's cottagers (with their
// share of the group's cash) into each profession, as tools/start-staff.mjs does.
// Run after start-staff and start-universities, before start-settle (which writes the markets). Idempotent (it only adds what is missing).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import { labourParams } from '../core/labour/params.js';
import { linesOf, workers } from '../core/labour/market.js';
import { perLevel } from './start-size.mjs';
import { ruleSetStartOnly } from './start-guard.mjs';

const GAME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPE = 'shipyard', GOOD = 'clippers', METHOD = 'shipyard.wooden_sail';
const EPS = 1e-6, sig = (x) => +x.toPrecision(6);

/** shares(total, weights) -> integer shares of `total` by weight, largest remainder (ties: larger weight, then order). */
export function shares(total, weights) {
  const W = weights.reduce((a, x) => a + x, 0);
  if (!(W > 0)) return weights.map(() => 0);
  const q = weights.map((x) => total * x / W), out = q.map(Math.floor);
  const order = q.map((x, i) => i).sort((i, j) => (q[j] - out[j]) - (q[i] - out[i]) || weights[j] - weights[i] || i - j);
  for (let k = 0, left = total - out.reduce((a, x) => a + x, 0); k < left; k++) out[order[k]] += 1;
  return out;
}

/** clipperUse(tables, rows) -> Map(state id -> clippers bought a week at full staff by the start rows there). */
export function clipperUse(tables, rows) {
  const users = new Set(tables.methods.rows.filter((m) => (m.inputs ?? []).some((x) => x.good === GOOD)).map((m) => m.id));
  const use = new Map();
  for (const r of rows) if (users.has(r.method)) use.set(r.state, (use.get(r.state) ?? 0) + (r.levels ?? 0) * perLevel(tables, r, GOOD, 'inputs'));
  return use;
}

/** planShipyards(tables, rows) -> [{ state, levels }]: the shipyard levels each harbour state should hold. */
export function planShipyards(tables, rows) {
  const st = (id) => tables.states.rows[tables.states.index.get(id)];
  const use = clipperUse(tables, rows), harbour = tables.states.rows.filter((s) => (s.harbour ?? 0) > 0);
  const nations = [...new Set(harbour.map((s) => s.nation))];
  const nUse = nations.map((n) => harbour.filter((s) => s.nation === n).reduce((a, s) => a + (use.get(s.id) ?? 0), 0)
    + [...use].filter(([s]) => st(s).nation === n && !((st(s).harbour ?? 0) > 0)).reduce((a, [, u]) => a + u, 0));
  const out = perLevel(tables, { id: 'plan', type: TYPE, state: harbour[0].id, method: METHOD }, GOOD, 'outputs');
  const total = out > 0 ? Math.ceil(nUse.reduce((a, x) => a + x, 0) / out - 1e-9) : 0;
  const byNation = shares(total, nUse);
  const plan = [];
  nations.forEach((n, i) => {
    if (!byNation[i]) return;
    const hs = harbour.filter((s) => s.nation === n), w = hs.map((s) => use.get(s.id) ?? 0);
    const lv = shares(byNation[i], w.some((x) => x > 0) ? w : hs.map(() => 1));
    hs.forEach((s, k) => { if (lv[k] > 0) plan.push({ state: s.id, levels: lv[k] }); });
  });
  return plan;
}

/**
 * addShipyards(T, bRows, hRows) -> { levels, moved }: brings bRows (start buildings) to the plan and staffs the new levels
 * from hRows (start households), both changed in place. T: loaded tables (its startBuildings rows are replaced by bRows).
 */
export function addShipyards(T, bRows, hRows) {
  const bRow = new Map(bRows.map((r) => [r.id, r])), hRow = new Map(hRows.map((r) => [r.id, r]));
  let levels = 0;
  for (const { state, levels: L } of planShipyards(T, bRows)) {
    const id = `${state}:${TYPE}`;
    let row = bRow.get(id);
    if (!row) {   // a new row takes the wage and hiring of the state's port (the harbour's other works)
      const near = bRow.get(`${state}:port`) ?? bRows.find((r) => r.state === state && r.wage > 0);
      row = { id, state, type: TYPE, method: METHOD, levels: 0, built: 0, cash: 0, held: {}, sales: 0, loan: 0, wage: near?.wage ?? 0, emp: [], hireRate: near?.hireRate ?? 0.05 };
      bRow.set(id, row); bRows.push(row);
    }
    if ((row.levels ?? 0) >= L) continue;
    row.levels = L; row.built = L; levels += L;
  }
  T.startBuildings.rows = bRows;
  const world = createSim({ tables: T, tablesHash: 'start-shipyards', seed: 1 }).world;
  const LP = labourParams(T), nP = LP.nP, H = world.households, co = LP.co, sid = (s) => T.states.rows[s].id;
  let moved = 0;
  for (const bd of world.buildings) {
    if (bd.type !== TYPE || !bRow.has(bd.id)) continue;
    const s = bd.state, row = bRow.get(bd.id), cott = hRow.get(`${sid(s)}:${LP.ids[co]}`);
    if (!cott) continue;
    linesOf(T, LP, bd).forEach((ln, i) => {
      for (let q = 0; q <= i; q++) row.emp[q] ??= 0;
      const d = ln.perCap * bd.capacity - row.emp[i];
      if (!(d > EPS)) return;
      const g = s * nP + ln.p, gc = s * nP + co;
      // workers per head of the profession; with none there, the cottagers' share
      const r = H.heads[g] > EPS ? workers(world, LP, s, ln.p) / H.heads[g] : workers(world, LP, s, co) / H.heads[gc];
      const h = d / r, hid = `${sid(s)}:${LP.ids[ln.p]}`;
      let to = hRow.get(hid);
      if (!to) { to = { ...cott, id: hid, heads: 0, cash: 0, onPlot: 0 }; hRow.set(hid, to); hRows.push(to); }
      const cash = cott.cash * h / cott.heads;
      to.heads = sig(to.heads + h); to.cash = sig((to.cash ?? 0) + cash);
      cott.heads = sig(cott.heads - h); cott.cash = sig(cott.cash - cash);
      row.emp[i] = sig(row.emp[i] + d);
      moved += h;
    });
  }
  return { levels, moved };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  ruleSetStartOnly(GAME, 'start-shipyards');
  const DRY = process.argv.includes('--dry');
  const dir = (d) => pathToFileURL(path.join(GAME, d) + path.sep);
  const read = (name) => { const f = path.join(GAME, 'data/aurelith', name), raw = fs.readFileSync(f, 'utf8'); return { f, raw, table: JSON.parse(raw) }; };
  const write = ({ f, raw, table }) => {
    const head = raw.replace(/\r\n/g, '\n').split('\n').filter((l) => !/^\s{4}\{/.test(l));
    const open = head.findIndex((l) => /"rows":\s*\[/.test(l)), rows = table.rows;
    const out = [...head.slice(0, open + 1), ...rows.map((r, i) => '    ' + JSON.stringify(r) + (i < rows.length - 1 ? ',' : '')), ...head.slice(open + 1)];
    fs.writeFileSync(f, out.join('\n').replace(/\n/g, raw.includes('\r\n') ? '\r\n' : '\n'));
  };
  const SB = read('startBuildings.json'), SH = read('startHouseholds.json');
  const { tables: T } = await loadTables([dir('data/tables'), dir('data/aurelith')]);
  for (const p of planShipyards(T, SB.table.rows)) console.log(`start-shipyards: ${p.state} ${p.levels} levels`);
  const { levels, moved } = addShipyards(T, SB.table.rows, SH.table.rows);
  console.log(`start-shipyards: ${levels} levels added; ${moved.toFixed(1)} heads of cottagers moved into their staff`);
  if (!DRY) { write(SB); write(SH); console.log('start-shipyards: wrote startBuildings.json and startHouseholds.json'); }
}
