#!/usr/bin/env node
// Chain industries at the start (docs/ledger/COLLAPSE-STAGE2.md, Raymond go 17 Dec 2026). Run after tools/warmup.js and
// tools/start-construction.mjs have written data/aurelith/startBuildings.json; idempotent (it only adds what is missing).
//   node tools/start-chain.mjs [--dry]
// Why: haulage is bought in the state a route leg starts in, so a state with no wagon yard blocks every route through it,
// and bulky goods have to be made near their buyers. The warm-up leaves 26 states with no wagon yard, bricks in 1 state
// and iron in 1. This gives every state the carriers and bulk makers the map allows:
//   - wagon yards 4 levels, tool works 4, iron and steel works 2, in every state;
//   - iron and coal mines: the state's known deposit levels;
//   - timber camps: three quarters of the state's forest slots;
//   - grain farms: half the state's arable slots (depeasanting: wage farms feed the people who leave the plots), and at least
//     enough levels that farms plus the plots' Victoria 3 subsistence grain (methodsteps plots.base.subsistence_farming) cover
//     the state's grain demand in startMarkets (design/economy-arc.md: the start carries the wage farms that feed the market,
//     as V3 1836 starts do; a farm level takes plot land). --farms runs only this step (the other levels were trimmed since).
//   The map (states.json) was enlarged with it: forest slots x4, arable slots x2, so room to build is left.
// Raymond, 17 Dec 2026: the shortage is solved by resources, not by limiting investors. Measured in COLLAPSE-STAGE2.md.
// New levels start with no staff and hire in the first months (carriers are subsidised, so they hire to full).
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { startMethodOf, techsOf } from './start-methods.js';
import { ruleSetStartOnly } from './start-guard.mjs';

const GAME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
ruleSetStartOnly(GAME, 'start-chain');
const DRY = process.argv.includes('--dry'), FARMS_ONLY = process.argv.includes('--farms');
const FILE = path.join(GAME, 'data/aurelith/startBuildings.json');
const EVERYWHERE = { wagonyard: 4, toolworks: 4, steelworks: 2 };
const MINES = { iron: 'ironmine', coal: 'coalmine' };

const raw = fs.readFileSync(FILE, 'utf8'), crlf = raw.includes('\r\n');
const table = JSON.parse(raw);
const states = JSON.parse(fs.readFileSync(path.join(GAME, 'data/aurelith/states.json'), 'utf8')).rows;
const rows = table.rows;
// grain demand per state and the plot's grain per peasant worker a week (the methodsteps row is per 100 Cottagers a month)
const demandOf = new Map(JSON.parse(fs.readFileSync(path.join(GAME, 'data/aurelith/startMarkets.json'), 'utf8')).rows.filter((r) => r.id.endsWith(':grain')).map((r) => [r.id.slice(0, -6), r.demand]));
const grainRow = JSON.parse(fs.readFileSync(path.join(GAME, 'data/tables/methodsteps.json'), 'utf8')).rows.find((r) => r.id === 'plots.base.subsistence_farming');
const plotGrain = grainRow ? grainRow.delta.outputs[0].qty / grainRow.delta.staff[0].qty * 12 / 52 : 0;
const AGRI = new Set(['farm', 'cottonp', 'sugarp', 'tobaccop', 'teap', 'coffeep', 'silkp', 'vineyard', 'stock']);   // core/map/land.js LIMIT arable
// a new row runs the best method its nation knows at the start (tools/start-methods.js), else the template's
const methods = JSON.parse(fs.readFileSync(path.join(GAME, 'data/tables/methods.json'), 'utf8')).rows;
const techsBy = new Map(JSON.parse(fs.readFileSync(path.join(GAME, 'data/aurelith/nations.json'), 'utf8')).rows.map((n) => [n.id, techsOf(n)]));
const methodIn = (type, st, fallback) => startMethodOf(methods, type, techsBy.get(st.nation) ?? new Set(), fallback) ?? fallback;
const template = (type) => rows.find((r) => r.type === type);
const at = (type, state) => rows.findIndex((r) => r.type === type && r.state === state);
const blank = (type, st, levels) => {
  const t = template(type);
  if (!t) throw new Error(`start-chain: no ${type} row to copy the method and wage from`);
  return { ...t, id: `${st.id}:${type}`, state: st.id, method: methodIn(type, st, t.method), levels, built: levels, cash: 0, held: {}, sales: 0, loan: 0, emp: t.emp.map(() => 0) };
};

const added = {}, raised = {};
const note = (o, type, levels) => { o[type] = (o[type] ?? 0) + levels; };
for (const st of states) {
  if (FARMS_ONLY) { farmsFor(st); continue; }
  const forest = Math.floor((st.slots?.forest ?? 0) * 3 / 4);
  if (forest > 0) {
    const i = at('timbercamp', st.id);
    if (i < 0) { rows.push(blank('timbercamp', st, forest)); note(added, 'timbercamp', forest); }
    else if (rows[i].levels < forest) { note(raised, 'timbercamp', forest - rows[i].levels); rows[i] = { ...rows[i], levels: forest, built: Math.max(rows[i].built ?? 0, forest) }; }
  }
  const atLeast = (type, levels) => {
    const i = at(type, st.id);
    if (i < 0) { rows.push(blank(type, st, levels)); note(added, type, levels); }
    else if (rows[i].levels < levels) { note(raised, type, levels - rows[i].levels); rows[i] = { ...rows[i], levels, built: Math.max(rows[i].built ?? 0, levels) }; }
  };
  for (const d of st.deposits ?? []) if (MINES[d.good] && d.known > 0) atLeast(MINES[d.good], d.known);
  for (const [type, levels] of Object.entries(EVERYWHERE)) atLeast(type, levels);
  if (st.slots?.arable >= 2) atLeast('farm', Math.floor(st.slots.arable / 2));
  farmsFor(st);
}

// farmsFor(st): farm levels so that farms (their start method's grain) plus the plots on the arable land they leave cover
// the state's grain demand: F x Y + (free - F) x k x g >= demand / fertility, k = a plot level's peasant jobs (a farm
// level's staff, core/map/land.js plotLevelStaff), g = the plot's grain per peasant worker; at most the free arable land.
function farmsFor(st) {
  const arable = st.slots?.arable ?? 0, d = demandOf.get(st.id) ?? 0;
  const i = at('farm', st.id), row = i >= 0 ? rows[i] : template('farm');
  if (!(arable > 0) || !(d > 0) || !row) return;
  const m = methods.find((x) => x.id === row.method), Y = (m?.outputs.find((o) => o.good === 'grain')?.qty ?? 0) * 12 / 52;
  const k = (methods.find((x) => x.id === 'farm.open_fields')?.staff ?? []).reduce((a, x) => a + x.qty, 0) / 2;
  const fy = st.farmYield ?? st.fertility ?? 1;
  let other = 0;
  for (const r of rows) if (r.state === st.id && r.type !== 'farm' && AGRI.has(r.type)) other += r.levels;
  const free = Math.max(0, arable - other);
  if (!(Y > k * plotGrain) || !(fy > 0)) return;
  const need = Math.min(free, Math.ceil((d / fy - free * k * plotGrain) / (Y - k * plotGrain)));
  if (need > 0) atLeastFarm(st, need);
}
function atLeastFarm(st, levels) {
  const i = at('farm', st.id);
  if (i < 0) { rows.push(blank('farm', st, levels)); note(added, 'farm', levels); }
  else if (rows[i].levels < levels) { note(raised, 'farm', levels - rows[i].levels); rows[i] = { ...rows[i], levels, built: Math.max(rows[i].built ?? 0, levels) }; }
}

// Raymond, 17 Dec 2026: the enlarged buildings start with no loans (their old loans were sized for the smaller buildings
// and 46 of them went bankrupt in two years). The banks' start book is the sum of these rows (banks.init), so the
// nations' bankLoans figure is rewritten to match.
const CHAIN_TYPES = new Set(['farm', 'timbercamp', 'ironmine', 'coalmine', 'wagonyard', 'toolworks', 'steelworks']);
let cleared = 0;
if (!FARMS_ONLY) rows.forEach((r, i) => { if (CHAIN_TYPES.has(r.type) && r.loan > 0) { cleared += r.loan; rows[i] = { ...r, loan: 0 }; } });
console.log('start-chain: start loans removed from the chain buildings: ' + cleared.toFixed(0));

const fmt = (o) => Object.entries(o).map(([k, v]) => `${k} +${+v.toFixed(1)}`).join(', ') || 'none';
console.log(`start-chain: new buildings: ${fmt(added)}; levels raised: ${fmt(raised)}`);
if (!DRY) {
  // keep the file's layout: a header, then one row a line
  const head = raw.replace(/\r\n/g, '\n').split('\n').filter((l) => !/^\s{4}\{/.test(l));
  const open = head.findIndex((l) => /"rows":\s*\[/.test(l));
  const out = [...head.slice(0, open + 1), ...rows.map((r, i) => '    ' + JSON.stringify(r) + (i < rows.length - 1 ? ',' : '')), ...head.slice(open + 1)];
  fs.writeFileSync(FILE, out.join('\n').replace(/\n/g, crlf ? '\r\n' : '\n'));
  console.log(`start-chain: wrote ${rows.length} rows to ${path.relative(GAME, FILE)}`);
  if (cleared > 0) {
    const NF = path.join(GAME, 'data/aurelith/startNations.json');
    let nraw = fs.readFileSync(NF, 'utf8');
    const nationOf = new Map(states.map((s) => [s.id, s.nation])), sum = {};
    for (const r of rows) sum[nationOf.get(r.state)] = (sum[nationOf.get(r.state)] ?? 0) + (r.loan ?? 0);
    nraw = nraw.replace(/(\{"id":"([a-z]+)"[^\n]*?"bankLoans":)[0-9.e+-]+/g, (m, head, id) => head + +(sum[id] ?? 0).toPrecision(6));
    fs.writeFileSync(NF, nraw);
    console.log('start-chain: bankLoans rewritten in startNations.json');
  }
}
