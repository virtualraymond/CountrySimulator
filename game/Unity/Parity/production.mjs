import { COMMANDS } from '../../core/commands/index.js';
import { createSim } from '../../core/tick.js';
import { encodeValue } from '../../saves/codec.js';
import { runProduction } from '../../core/stages/production.js';
import { dateOf } from '../../core/state.js';
import { readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { deepStrictEqual } from 'node:assert';
import { join, resolve } from 'node:path';
import { MAPS } from '../../ui/session.js';
import { loadTables } from '../../data/load.js';
import { compileRecipes, recipeById } from '../../core/production.js';
import { mixLock } from '../../core/research/gates.js';
import { idOf, legalMixes, partsOf } from '../../core/pm.js';
import { clearingOrder } from '../../core/market/clearing.js';

const dir = resolve(process.argv[2]);
const checks = [];
const flows = arr => arr.map(f => [f.item.kind === 'service', f.item.idx, f.perCap, f.costShare ?? 0, !!f.minor]);
const preview = process.argv.includes('--campaign-preview');
for (const map of MAPS) {
  if (preview && !['aurelith','mid12','test5'].includes(map.id)) continue;
  const {tables:t} = await loadTables([map.tables, map.map].map(p => new URL('../../' + p, import.meta.url)));
  const ids = new Set(compileRecipes(t).list.map(r => r.id));
  for (const b of t.buildings.rows) for (const mix of legalMixes(t,b.id)) ids.add(idOf(t,mix));
  for (const step of t.methodsteps?.rows ?? []) if (step.group === 'alias') ids.add(step.id);
  const expected = [[...clearingOrder(t)]];
  for (const id of ids) {
    const r = recipeById(t, id);
    expected.push(r ? [r.id, r.type, r.typeIdx, r.yieldApplies, flows(r.inputs), flows(r.outputs),
      flows(r.runGoods), r.staff.map(s => [s.prof, s.perCap])] : null);
  }
  const {world} = createSim({tables:t, seed:'1'});
  const commands=[], receipts=[];
  world.nations.econ.fill(3);
  const ctx = {world,tables:t,scratch:{},reason:r=>receipts.push({week:0,...r}),alert:a=>world.alerts.push({week:0,...a})};
  for(const b of world.buildings.filter(b=>!b.plot).slice(0,6)) {
    const n=world.states.nation[b.state], nation=t.nations.rows[n].id;
    function order(kind,extra,who=nation) {
      const cmd={kind,nation:who,args:{building:b.id,...extra}};
      commands.push(cmd);
      COMMANDS[kind](ctx,cmd);
    }
    order('set_method',{method:b.method});
    order('set_method',{method:'missing'});
    order('set_idle',{op:'idle'},'noSuchNation');
    order('set_idle',{op:'bad'});
    order('set_idle',{op:'idle'});
    order('set_idle',{op:'open'});
    order('downsize',{});
    for(const method of (t.methods?.rows ?? []).filter(m=>m.building===b.type))
      order('set_method',{method:method.id});
  }
  await writeFile(join(dir,map.id+'.commands'),JSON.stringify(commands));
  checks.push({map, expected, names: ['order', ...ids], effects: [encodeValue(world.buildings),world.alerts,receipts]});
  await writeFile(join(dir, map.id + '.ids'), [...ids].join('\n'));
}
execFileSync('dotnet', ['run', '-c', 'Release', '--', dir, 'production'], {cwd:import.meta.dirname, stdio:'inherit'});
for (const {map, expected, names, effects} of checks) {
  const actualEffects=JSON.parse(await readFile(join(dir,map.id+'.effects'),'utf8'));
  deepStrictEqual(actualEffects,JSON.parse(JSON.stringify(effects)));
  const actual = JSON.parse(await readFile(join(dir, map.id + '.recipes'), 'utf8'));
  deepStrictEqual(actual.length, expected.length);
  expected.forEach((value,i) => deepStrictEqual(actual[i], value, map.id + ' ' + names[i]));
  const {tables, hash} = await loadTables([map.tables, map.map].map(p => new URL('../../' + p, import.meta.url)));
  const {world} = createSim({tables, tablesHash:hash, seed:'1'});
  const gates = JSON.parse(await readFile(join(dir, map.id + '.gates'), 'utf8'));
  const lock = (n,id,s) => mixLock(world,tables,n,id,s)?.code ?? null;
  deepStrictEqual(gates,names.slice(1).map(id => [partsOf(tables,id),lock(0,id,0),
    lock(tables.nations.rows.length-1,id,tables.states.rows.length-1)]));
  const reasons = [];
  const ctx = {world, tables, scratch:{}, reason: r => reasons.push({week:0, ...r})};
  world.buildings.forEach((b,i) => {
    b.run = 0.9999999999999999;
    if (!(i % 11)) b.closed = true;
    if (!(i % 13)) b.mothballed = true;
    if (!(i % 7)) b.moth = b.capacity * .25;
    if (!(i % 5)) b.runCap = .4;
  });
  ctx.date = dateOf(world.week, world.startYear);
  runProduction(ctx);
  const {sellG,sellK,buyG,buyK,plots,rail} = ctx.scratch.prod;
  const orders = JSON.parse(await readFile(join(dir, map.id + '.orders'), 'utf8'));
  const reference = [encodeValue(world.buildings),reasons,sellG,sellK,buyG,buyK,[...plots],[...rail].map(Boolean),[encodeValue(world.services),encodeValue(world.harvest ?? null)]];
  for (const [group, list] of reference.entries()) {
    deepStrictEqual(orders[group].length,list.length, map.id + ' group ' + group);
    if (group === 2 || group === 4) deepStrictEqual(orders[group], JSON.parse(JSON.stringify(list)), map.id + " sparse postings " + group);
    else list.forEach((value,i) => deepStrictEqual(orders[group][i], JSON.parse(JSON.stringify(value)), map.id + ' group ' + group + ' row ' + i));
  }
  console.log(map.id, world.buildings.length, 'building plans and order indices matched');
  console.log(map.id, expected.length - 1, 'recipes, aliases and market order matched');
}
