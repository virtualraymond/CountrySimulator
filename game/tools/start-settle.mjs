#!/usr/bin/env node
// The start, settled on the full game's rules (Raymond, 19 Dec 2026): the current start runs as the game runs it (finance,
// investment, banks, AI, politics on) until the first weeks' climb is gone, then tools/warmup.js freeze writes that world
// as the start, so week 0 reads as a running economy (output and revenue seeds, staff, prices, stocks, people).
//   node tools/start-settle.mjs [--weeks 104] [--dry] [--out dir]   settle the rule-set start
//   node tools/start-settle.mjs --unsettle                          put the rule-set start back, for the start tools
// The rule-set start it settled is kept in data/aurelith/rule-start/ (start tables and manifest), so a rerun always
// settles the rule-set start, never a settled one on top of itself.
// Whole years only, so the calendar and the harvest season match the 1 January start. Written as the game left it:
// buildings' own loans (no rebase), owners' pools not moved between nations, the banks' profit ring at the run's last year. Research, laws and politics are not written: the run must not change
// them (checked). Sites under way are written too (startSites), so construction carries on in week 1, and the banks' books
// (vault metal, base money, interbank loans, the world gold stock). reloadCheck then loads the written tables and compares.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadTables } from '../data/load.js';
import { createSim, runWeek, COMMAND_HANDLERS } from '../core/tick.js';
import { labourParams } from '../core/labour/params.js';
import { HOLDER } from '../core/money.js';
import { START_TABLES } from '../tables/schemas/index.js';
import { freeze, reloadCheck, writeTables, loansOn } from './warmup.js';
import { perLevel } from './start-size.mjs';
import { pointCost } from '../core/finance/construction.js';
import { shares } from './start-shipyards.mjs';
import { wantedConstruction } from '../core/ai/gaps.js';
import { svcPerLevel, addMakers, sizeMakers } from './start-makers.mjs';
import { LG_IDS, NLG } from '../core/politics/consts.js';
import { bureauOf, BUR, treasuryLevels } from '../core/politics/bureaucracy.js';
import { govBureaucracy } from '../core/progress/public.js';
import { RULE_START, settledWeeks } from './start-guard.mjs';
import { levelsOf } from '../core/state.js';
import { stateOwnedRow } from '../core/fiscal/budget.js';

const GAME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const WEEKS = +arg('--weeks', 104), DRY = process.argv.includes('--dry');
if (!(WEEKS > 0) || WEEKS % 52) throw new Error('start-settle: --weeks must be whole years (52, 104, ...)');
const SRC = path.join(GAME, 'data/aurelith'), OUT = path.resolve(arg('--out', SRC));
const dir = (d) => pathToFileURL(d + path.sep);

const RULES = path.join(GAME, RULE_START), ruleFiles = [...START_TABLES, 'manifest'].map((n) => n + '.json');
if (process.argv.includes('--unsettle')) {
  if (!settledWeeks(GAME)) { console.log('start-settle: data/aurelith already holds the rule-set start'); process.exit(0); }
  if (!fs.existsSync(RULES)) throw new Error(`start-settle: no ${RULE_START} to put back`);
  for (const f of ruleFiles) {
    const from = path.join(RULES, f), to = path.join(SRC, f);
    if (fs.existsSync(from)) fs.copyFileSync(from, to); else if (fs.existsSync(to)) fs.rmSync(to);
  }
  console.log(`start-settle: rule-set start put back from ${RULE_START}; run the start tools, then start-settle`);
  process.exit(0);
}
// the rule-set start: data/aurelith itself, or, once settled, data/aurelith with rule-start/'s tables over it
let LOAD = SRC;
if (settledWeeks(GAME) > 0) {
  if (!fs.existsSync(RULES)) throw new Error(`start-settle: data/aurelith is settled and ${RULE_START} is missing`);
  LOAD = fs.mkdtempSync(path.join(process.env.TEMP ?? process.env.TMPDIR ?? '/tmp', 'rule-start-'));
  for (const f of fs.readdirSync(SRC)) if (f.endsWith('.json') && !ruleFiles.includes(f)) fs.copyFileSync(path.join(SRC, f), path.join(LOAD, f));
  for (const f of ruleFiles) if (fs.existsSync(path.join(RULES, f))) fs.copyFileSync(path.join(RULES, f), path.join(LOAD, f));
}
const ruleRaw = Object.fromEntries(ruleFiles.filter((f) => fs.existsSync(path.join(LOAD, f))).map((f) => [f, fs.readFileSync(path.join(LOAD, f))]));
const { tables: seed, hash } = await loadTables([dir(path.join(GAME, 'data/tables')), dir(LOAD)]);
if (seed.startMeta?.rows[0]?.settledWeeks > 0) throw new Error('start-settle: the start to settle is itself settled');
// Reprice public staffing against the actual opening institutions before settlement.
// Leave the original seed intact. Released staff keep their households and cash.
const tables = { ...seed, startBuildings: { ...seed.startBuildings, rows: structuredClone(seed.startBuildings.rows) },
  startHouseholds: { ...seed.startHouseholds, rows: structuredClone(seed.startHouseholds.rows) } };
// Measure the other public buildings and institutions the opening actually has,
// excluding the offices themselves. Construction during settlement changes their cost.
const { startCampaign, suspendGold, setStandard, ...handlers } = COMMAND_HANDLERS;
// Victoria 3 history/buildings/11_east_asia, Qing start. Estates own the farms,
// workshops own themselves. No inherited financial districts. Preserve the
// families, their assets and age mix before the two years of normal hiring.
const households = new Map(tables.startHouseholds.rows.map(r=>[r.id,r]));
for (const state of seed.states.rows) {
  if (!seed.nations.rows[seed.nations.index.get(state.nation)].playable) continue;
  const a = households.get(state.id+':proprietors'), b = households.get(state.id+':gentry');
  if (!a?.heads || !b) continue;
  const mix = (x,y) => (x*a.heads+y*b.heads)/(a.heads+b.heads);
  for (const k of ['young','work','old']) b.ages[k] = mix(a.ages[k],b.ages[k]);
  b.lit = mix(a.lit,b.lit);
  for (const k of ['heads','cash','incE']) { b[k] += a[k]; a[k] = 0; }
}
for (const b of tables.startBuildings.rows) {
  const state = seed.states.rows[seed.states.index.get(b.state)];
  if (seed.nations.rows[seed.nations.index.get(state.nation)].playable && !stateOwnedRow(seed,b.type))
    b.foundingLevels = levelsOf(Math.max(b.built ?? 0,b.levels));
}
const sizePackages = !!seed.needs.rows[0]?.values;
if (sizePackages) {
  const result = sizeMakers(seed,tables.startBuildings.rows,tables.startHouseholds.rows,{weeks:5,log:console.log});
  console.log('Opening capacity still missing', [...result.unmet]);
  // Landlocked leisure buyers can compete for the same vessels that run ports.
  // A port short of clippers cannot bootstrap the shipping needed to import them.
  const local = [];
  for (const port of tables.startBuildings.rows.filter(r=>r.type==='port' && r.levels>0)) {
    const yards = tables.startBuildings.rows.filter(r=>r.type==='shipyard' && r.state===port.state);
    const need = perLevel(seed,port,'clippers','inputs')*port.levels;
    const row = {id:'plan',type:'shipyard',state:port.state,method:'shipyard.wooden_sail'};
    const levels = Math.ceil(need/perLevel(seed,row,'clippers','outputs'))-yards.reduce((s,b)=>s+b.levels,0);
    if (levels>0) local.push({type:row.type,state:row.state,method:row.method,levels});
  }
  if (local.length) addMakers(seed,tables.startBuildings.rows,tables.startHouseholds.rows,local);
}
const forecast = createSim({ tables:structuredClone(tables), tablesHash:hash, seed:'1', startYear:1836 });
// Mature orders include household leisure, which does not exist at the seed's low wealth.
const clipper = seed.goods.index.get('clippers');
const clipperOrders = new Float64Array(seed.nations.rows.length);
const observe = {offers(ctx,b) {
  if (b.isService || b.item!==clipper) return;
  for (let i=0;i<b.nBuy;i++) if (b.bType[i]===HOLDER.HOUSEHOLDS || b.bType[i]===HOLDER.BUILDING)
    clipperOrders[forecast.world.states.nation[b.state]] += b.bQty[i]/5;
}};
for (let w=0;w<WEEKS;w++) runWeek(forecast,{handlers,observe:w>=WEEKS-5?observe:undefined});
const opening = forecast.world;
if (sizePackages) {
  // Recost the seed when a change in market participation alters the investment pool.
  for (const [n,nation] of seed.nations.rows.entries()) {
    if (!nation.playable) continue;
    const sectors=tables.startBuildings.rows.filter(b=>b.type==='construction' &&
      seed.states.rows[seed.states.index.get(b.state)].nation===nation.id);
    if (!sectors.length) continue;
    const w=wantedConstruction({world:opening,tables:seed},n);
    const per=svcPerLevel(seed,sectors[0],'construction');
    const current=sectors.reduce((sum,b)=>sum+b.levels,0);
    const bill = pointCost(opening,seed,seed.states.index.get(sectors[0].state));
    const funded = (Math.max(0,w.poolIn) + Math.max(0,opening.fiscal.taxAvg[n])) / bill;
    // Reserve 35% for non-construction costs. Full allocation left ten defaults in the opening trial.
    const target=Math.min(current,Math.max(1,Math.round(0.65*Math.min(w.want,funded)/per)));
    const levels=shares(target,sectors.map(b=>b.levels));
    console.log(nation.id,'construction',current,'->',target,'funded',funded,'bill',bill,'pool',w.poolIn);
    sectors.forEach((b,i)=>{
      const share=levels[i]/b.levels;
      b.cash*=share; b.sales*=share;
      b.built=b.levels=levels[i];
    });
  }
  tables.startBuildings.rows=tables.startBuildings.rows.filter(b=>b.type!=='construction'||b.levels>0);
}
const additions = [];
if (sizePackages) {
  const yards = tables.startBuildings.rows.filter(r=>r.type==='shipyard');
  const output = perLevel(seed,yards[0],'clippers','outputs');
  // Keep production near buyers. Distant yards lose their staff before routes mature.
  for (const [n,nation] of seed.nations.rows.entries()) {
    const ports = seed.states.rows.filter(s=>s.nation===nation.id && s.harbour>0);
    if (!ports.length) continue;
    const had = ports.map(s=>yards.filter(r=>r.state===s.id).reduce((a,r)=>a+r.levels,0));
    const extra = Math.max(0,Math.ceil(clipperOrders[n]/output)-had.reduce((a,b)=>a+b,0));
    const count = shares(extra,ports.map(()=>1));
    for (const [i,s] of ports.entries()) if (count[i]) additions.push({type:'shipyard',state:s.id,method:yards[0].method,levels:count[i]});
    console.log(nation.id,'clipper demand',clipperOrders[n],'additional shipyards',extra);
  }
}
for (const [n,nation] of seed.nations.rows.entries()) {
  if (!nation.playable) continue;
  const row = tables.startBuildings.rows.find(r=>r.type==='government_offices' && r.state===nation.capital);
  const office = opening.buildings.find(b=>b.id===row.id);
  const used = bureauOf(opening,seed,n).used - treasuryLevels(office)*BUR.BUILDING_LEVEL;
  const target = 1.1, net = govBureaucracy(seed,row)-target*BUR.BUILDING_LEVEL;
  if (!(net>0)) throw Error('Insufficient office productivity in '+nation.id);
  const levels = Math.max(1,Math.ceil((target*used-BUR.BASE)/net));
  console.log(nation.id+' offices '+row.levels+' -> '+levels);
  if (levels>row.levels) additions.push({type:row.type,state:row.state,method:row.method,levels:levels-row.levels});
  if (levels<row.levels) {
    row.emp = row.emp.map(q=>q*levels/row.levels);
    row.built = row.levels = levels;
  }
}
if (additions.length) addMakers(seed,tables.startBuildings.rows,tables.startHouseholds.rows,additions);
if (process.argv.includes('--plan')) {
  if (LOAD !== SRC) fs.rmSync(LOAD,{recursive:true,force:true});
  process.exit(0);
}
// All levels placed for the opening, including newly sized suppliers, have founding owners.
for (const b of tables.startBuildings.rows) if (!stateOwnedRow(seed,b.type) &&
    seed.nations.rows[seed.nations.index.get(seed.states.rows[seed.states.index.get(b.state)].nation)].playable)
  b.foundingLevels = levelsOf(Math.max(b.built ?? 0,b.levels));
const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 }), world = sim.world;
const nN = world.dims.nNations, nid = (n) => tables.nations.rows[n].id;
const tech0 = Array.from(world.nations.tech), laws0 = Array.from(world.politics.law);
const sum = (a) => Array.from(a).reduce((x, y) => x + y, 0);
const out0 = sum(world.nations.outAvg ?? []);
// Leave enactment to the player. Otherwise the economy settles under laws
// that disappear at reload, including tariffs and the currency standard.
for (let w = 0; w < WEEKS; w++) runWeek(sim,{handlers});

// what the start cannot carry: techs learned and laws changed during the run (the start's are design data)
const learned = [];
for (let i = 0; i < tech0.length; i++) if (world.nations.tech[i] !== tech0[i]) learned.push(i);
if (learned.length) console.log(`start-settle: WARNING ${learned.length} techs changed during the run; the start keeps its own`);
const changed = laws0.flatMap((v,i) => {
  const n = Math.floor(i/NLG), step = world.politics.law[i];
  return tables.nations.rows[n].playable && v !== step ? [nid(n)+' '+LG_IDS[i%NLG]+' '+v+' -> '+step] : [];
});
if (changed.length) throw Error('start-settle: laws changed during settlement: '+changed.join(', '));

// construction sites under way are written as they stand (startSites); a site's bank loan is settled from its cash
const siteLoans = sum(Object.values(loansOn(world, HOLDER.SITE)));
const sites = world.sites.filter((x) => !x.done && !x.abandoned).length;
const other = {};
for (const l of world.credit?.loans ?? []) if (l.bType !== HOLDER.BUILDING && l.bType !== HOLDER.SITE && l.kind !== 'interbank' && l.principal > 0) other[l.bType] = (other[l.bType] ?? 0) + l.principal;   // interbank: the banks' books (banks.bankBookRow)

const LP = labourParams(tables), meta = tables.startMeta.rows[0];
const run = { sim, tables, LP, profit52: [], HA: { rate: 0 }, staff: { mult: meta.staffMult }, years: (meta.years ?? 0) + WEEKS / 52,
  history: [{ pi: meta.priceIndex }], converged: true, hA: meta.hurdle };
const fr = freeze(run, { realLoans: true, topUp: false });
fr.tables.startMeta[0].settledWeeks = WEEKS;
console.log(`start-settle: ${WEEKS} weeks; output a week ${out0.toFixed(0)} -> ${sum(world.nations.outAvg).toFixed(0)}; ${world.buildings.length} buildings`);
console.log(`start-settle: ${sites} sites under way carried (their loans ${siteLoans.toFixed(0)} settled from their cash); other loans not carried ${JSON.stringify(other)}`);
for (let n = 0; n < nN; n++) {
  const r = fr.tables.startNations[n];
  console.log(`  ${nid(n).padEnd(11)} output ${(+r.outputWeek || 0).toFixed(0).padStart(7)} revenue ${(+r.revenueWeek || 0).toFixed(0).padStart(6)} treasury ${(+r.treasury).toFixed(0).padStart(8)} debt ${(+r.debt || 0).toFixed(0).padStart(6)} loans ${(+r.bankLoans).toFixed(0)}`);
}

// write (a copy of the map folder when --dry), then reload and compare
const dest = DRY ? fs.mkdtempSync(path.join(process.env.TEMP ?? process.env.TMPDIR ?? '/tmp', 'settle-')) : OUT;
if (dest !== SRC) for (const f of fs.readdirSync(SRC)) if (f.endsWith('.json')) fs.copyFileSync(path.join(SRC, f), path.join(dest, f));
// keep the rule-set start that was settled, for the next rerun and for --unsettle
if (!DRY && dest === SRC) {
  fs.rmSync(RULES, { recursive: true, force: true }); fs.mkdirSync(RULES, { recursive: true });
  for (const [f, raw] of Object.entries(ruleRaw)) fs.writeFileSync(path.join(RULES, f), raw);
}
await writeTables(dest, fr.tables);
const mf = JSON.parse(fs.readFileSync(path.join(dest, 'manifest.json'), 'utf8'));
mf.tables = [...mf.tables.filter((n) => !START_TABLES.includes(n)), ...START_TABLES];
fs.writeFileSync(path.join(dest, 'manifest.json'), JSON.stringify(mf, null, 2) + '\n');
const { tables: T2 } = await loadTables([dir(path.join(GAME, 'data/tables')), dir(dest)]);
const bad = reloadCheck(T2, fr.tables);
// the banks' books load as the run left them (banks.loadBankBooks): capital, vault metal and base money per nation
{
  const w2 = createSim({ tables: T2, tablesHash: 'reload', seed: '1', startYear: 1836 }).world, B = world.banks, B2 = w2.banks;
  const off = (a, b, scale) => Math.abs(a - b) > 1e-4 * Math.max(1, Math.abs(scale));
  for (let n = 0; n < nN; n++) {
    if (off(B2.capital[n], B.capital[n], B.deposits[n]) || off(B2.gold[n], B.gold[n], B.gold[n]) || off(B2.issued[n], B.issued[n], B.deposits[n]))
      bad.push(`bank ${nid(n)}: capital ${B.capital[n].toFixed(0)} -> ${B2.capital[n].toFixed(0)}, gold ${B.gold[n].toFixed(0)} -> ${B2.gold[n].toFixed(0)}`);
  }
}
console.log(`start-settle: reload ${bad.length ? 'FAILS: ' + bad.slice(0, 12).join('; ') + (bad.length > 12 ? ` (+${bad.length - 12})` : '') : 'matches'}`);
console.log(`start-settle: ${DRY ? 'dry run, written to ' + dest : 'wrote ' + Object.keys(fr.tables).join(', ')}`);
if (bad.length) process.exitCode = 1;
if (LOAD !== SRC) fs.rmSync(LOAD, { recursive: true, force: true });
