// Start makers sized to their buyers (design/economy-arc.md "Start toolworks and steelworks", Raymond 18 Dec 2026). Run after
// tools/start-chain.mjs, before tools/start-staff.mjs; rerun start-markets after it. Idempotent (it only trims).
//   node tools/start-size.mjs [--dry]
// Why: start-chain gave every state 4 toolworks and 2 steelworks levels whatever was bought there, so the start made 2-8x the
// tools its buyers can use; shelves filled, staff followed sales down and the Victoria 3 downsizing rule halved the toolworks
// in year one. Victoria 3's 1836 start places tooling workshops and steel mills where they are used (91 and 18 levels in the
// whole world, in a few states), not in every state.
// Rule, per nation, tools first (toolworks buy steel), then steel:
//   use = what every start building of the nation buys of the good a week at full staff (its start method's inputs, times its
//   economy of scale);
//   levels = ceil(use / one maker level's weekly output at the nation's start method, times the largest maker's economy of scale);
//   those levels go to the nation's states in order of their own use (largest remainder), never above a state's present
//   levels. A trimmed building keeps its share of staff, shelf and sales; one left with no level is removed (its workers are
//   jobless in their group, as start-refit does; its cash goes to the nation's largest kept maker).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTables } from '../data/load.js';
import { makeBuilding } from '../core/state.js';
import { recipeOf } from '../core/production.js';
import { hasEos, eosLevels, EOS } from '../core/scale.js';
import { ruleSetStartOnly } from './start-guard.mjs';

const GAME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DRY = process.argv.includes('--dry');
const FILE = path.join(GAME, 'data/aurelith/startBuildings.json');
export const SIZED = [['toolworks', 'tools'], ['steelworks', 'steel']];
const sig = (x) => Number(x.toPrecision(6));

/** perLevel(tables, row, good, side) -> the row's weekly input or output of `good` per level at its method (0 when none). */
export function perLevel(tables, row, good, side) {
  const s = tables.states.index.get(row.state), g = tables.goods.index.get(good);
  const r = recipeOf(tables, makeBuilding(tables, { id: row.id, type: row.type, state: s, capacity: 1, method: row.method }));
  return (r[side] ?? []).reduce((a, x) => a + (x.item.kind === 'good' && x.item.idx === g ? x.perCap : 0), 0);
}

/** eosStart(tables, row) -> the row's economy-of-scale throughput at the start (core/scale.js; base level cap, no start tech raises it). */
export const eosStart = (tables, row) => (hasEos(tables, row.type) ? 1 + EOS.PER_LEVEL * eosLevels(row.levels, EOS.BASE_CAP) : 1);

/** apportion(total, weights, caps) -> integer shares of `total` by weight (largest remainder), each at most its cap. */
export function apportion(total, weights, caps) {
  const n = weights.length, out = new Array(n).fill(0);
  let left = Math.min(total, caps.reduce((a, c) => a + Math.floor(c), 0));
  while (left > 0) {
    const open = weights.map((w, i) => i).filter((i) => out[i] < Math.floor(caps[i]));
    const W = open.reduce((a, i) => a + weights[i], 0);
    if (!open.length) break;
    const want = open.map((i) => ({ i, q: W > 0 ? left * weights[i] / W : left / open.length }));
    let given = 0;
    for (const x of want) { const k = Math.min(Math.floor(x.q), Math.floor(caps[x.i]) - out[x.i]); out[x.i] += k; given += k; x.r = x.q - Math.floor(x.q); }
    if (given === 0) {   // hand out one by one by remainder, then weight
      want.sort((a, b) => b.r - a.r || weights[b.i] - weights[a.i] || a.i - b.i);
      out[want[0].i] += 1; given = 1;
    }
    left -= given;
  }
  return out;
}

/** sizeRows(tables, rows) -> { rows, report }: the start rows with every nation's makers of SIZED trimmed to their buyers. */
export function sizeRows(tables, rows0) {
  let rows = rows0.map((r) => ({ ...r }));
  const nationOf = (r) => tables.states.rows[tables.states.index.get(r.state)].nation;
  const report = [];
  for (const [type, good] of SIZED) {
    const nations = [...new Set(rows.map(nationOf))];
    const drop = new Set();
    for (const n of nations) {
      const makers = rows.filter((r) => r.type === type && nationOf(r) === n);
      if (!makers.length) continue;
      const use = new Map();
      for (const r of rows) if (r.type !== type && nationOf(r) === n) use.set(r.state, (use.get(r.state) ?? 0) + (r.levels ?? 0) * eosStart(tables, r) * perLevel(tables, r, good, 'inputs'));
      const total = [...use.values()].reduce((a, x) => a + x, 0);
      const out = Math.max(...makers.map((r) => eosStart(tables, r) * perLevel(tables, r, good, 'outputs')));
      const want = out > 0 ? Math.ceil(total / out - 1e-9) : 0;
      const had = makers.reduce((a, r) => a + (r.levels ?? 0), 0);
      const keep = apportion(want, makers.map((r) => use.get(r.state) ?? 0), makers.map((r) => r.levels ?? 0));
      let cashOff = 0;
      makers.forEach((r, i) => {
        const L = Math.min(keep[i], r.levels ?? 0);
        if (L >= (r.levels ?? 0)) return;
        if (L <= 0) { drop.add(r.id); cashOff += r.cash ?? 0; return; }
        const k = L / r.levels;
        r.levels = L; if (r.built != null) r.built = sig(r.built * k);
        if (Array.isArray(r.emp)) r.emp = r.emp.map((e) => sig(e * k));
        if (r.sales != null) r.sales = sig(r.sales * k);
        if (r.held) r.held = Object.fromEntries(Object.entries(r.held).map(([g, q]) => [g, sig(q * k)]));
      });
      const kept = makers.filter((r) => !drop.has(r.id)).sort((a, b) => b.levels - a.levels)[0];
      if (kept && cashOff) kept.cash = sig((kept.cash ?? 0) + cashOff);
      report.push({ nation: n, type, use: total, perLevel: out, had, levels: keep.reduce((a, x) => a + x, 0) });
    }
    rows = rows.filter((r) => !drop.has(r.id));
  }
  return { rows, report };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  ruleSetStartOnly(GAME, 'start-size');
  const { tables } = await loadTables([new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)]);
  const { rows, report } = sizeRows(tables, tables.startBuildings.rows);
  for (const x of report) console.log(`start-size: ${x.nation} ${x.type} ${x.had} -> ${x.levels} levels (use ${x.use.toFixed(0)}/wk, ${x.perLevel.toFixed(1)} a level)`);
  if (!DRY) {
    const raw = fs.readFileSync(FILE, 'utf8'), crlf = raw.includes('\r\n');
    const head = raw.replace(/\r\n/g, '\n').split('\n').filter((l) => !/^\s{4}\{/.test(l));
    const open = head.findIndex((l) => /"rows":\s*\[/.test(l));
    const out = [...head.slice(0, open + 1), ...rows.map((r, i) => '    ' + JSON.stringify(r) + (i < rows.length - 1 ? ',' : '')), ...head.slice(open + 1)];
    fs.writeFileSync(FILE, out.join('\n').replace(/\n/g, crlf ? '\r\n' : '\n'));
    console.log(`start-size: wrote ${rows.length} rows to ${path.relative(GAME, FILE)}`);
  }
}
