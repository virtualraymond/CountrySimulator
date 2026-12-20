import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';

const dir=resolve(process.argv[2]??resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const read=name=>readFileSync(resolve(dir,name));
const views=new URL('../Tools/views/',import.meta.url);
const hooks=registerHooks({
  resolve(spec,ctx,next) {
    if(ctx.parentURL?.startsWith(views.href)&&spec.startsWith('../core/')) return next('../../'+spec,ctx);
    return next(spec,ctx);
  },
});
import {gunzipSync} from 'node:zlib';
const {decodeValue}=await import('../../saves/codec.js');
const {COMMANDS}=await import('../../core/commands/index.js');
const {buildingOrders}=await import('../Tools/views/building-orders.mjs');
hooks.deregister();

function context(world,tables) {
  const events=[], record=e=>events.push(e);
  return {world,tables,events,scratch:{},alert:record,reason:record,date:{year:1841,month:0,monthEnd:true}};
}
execFileSync('dotnet',['build','-c','Release','--nologo'],{cwd:import.meta.dirname,stdio:'inherit'});
const worker=spawn('dotnet',['bin/Release/net8.0/BuildingOrderChecks.dll',dir],{cwd:import.meta.dirname,stdio:['pipe','pipe','inherit']});
const closed=once(worker,'close');
const lines=createInterface({input:worker.stdout})[Symbol.asyncIterator]();

async function drive(g,map) {
  let step=g.next();
  while(!step.done) {
    const {packet,phase}=step.value;
    assert.ok(['buildingOrders'].includes(phase));
    worker.stdin.write(JSON.stringify({...packet,map,phase})+'\n');
    step=g.next(JSON.parse((await lines.next()).value));
  }
  return step.value;
}


try {
  const map='aurelith';
  const tables=JSON.parse(read(map+'.runtime.json'));
  for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const w=decodeValue(JSON.parse(gunzipSync(read(map+'.opening.gz'))).state);
  const b=w.buildings.findIndex(b=>b.type==='farm'&&!b.plot&&b.state===0);
  assert.ok(b>=0);
  const orig=w.buildings[b], n=w.states.nation[orig.state], nation=tables.nations.rows[n].id;
  w.week=90;
  w.nations.tech.fill(1);
  w.nations.econ[n]=3;
  w.sites=[];
  const a=context(w,tables), e=context(structuredClone(w),tables);
  let checks=0;
  const errors=new Set();
  async function check(kind,args,change={},options={}) {
    for(const ctx of [a,e]) {
      const world=ctx.world;
      if(!options.continue) world.buildings[b]=Object.assign(structuredClone(orig),change);
      world.nations.econ[n]=options.econ??3;
      world.nations.tech.fill(options.known??1);
      world.sites=options.busy?[{retool:{b},done:options.busy==='done'}]:[];
      ctx.scratch.prod=true;
    }
    const cmd={kind,nation:options.nation??nation,args:{building:orig.id,...args}};
    const start=a.events.length;
    COMMANDS[kind](e,cmd);
    await drive(buildingOrders(a,cmd),map);
    assert.deepEqual(a.events,e.events);
    assert.deepEqual(a.scratch,e.scratch);
    assert.deepEqual(w.buildings[b],e.world.buildings[b]);
    assert.deepEqual(w.households.employed,e.world.households.employed);
    const code=a.events.slice(start).find(x=>x.kind==='command-rejected')?.code;
    if(code) errors.add(code);
    if(options.ok) assert.equal(code,undefined,JSON.stringify(cmd));
    checks++;
  }
  for(const kind of ['set_method','set_idle','downsize']) {
    await check(kind,{building:'missing'},{},{nation:'unknown'});
    await check(kind,{building:42});
    await check(kind,{},{plot:true,bankHeld:true});
    await check(kind,{},{},{nation:tables.nations.rows[(n+1)%tables.nations.rows.length].id});
    await check(kind,{},{closed:true,bankHeld:true});
    await check(kind,{},{type:'trade_centre',bankHeld:true});
    await check(kind,{},{type:'school'});
  }
  for(const method of ['nonsense',null,1,[],orig.method,'farm.crop_rotation','farm.power.horse',
    'farm.secondary.potatoes','farm.secondary.none','farm.harvesting_process.tractors',
    'farm.open_fields+farm.power.horse+farm.secondary.apple_orchards','farm.manured_fields',
    'cottonp.secondary.worker_exploitation','powerstation.coal_dynamos+farm.secondary.none'])
    await check('set_method',{method});
  const method='farm.fertilization';
  await check('set_method',{method},{},{known:0,busy:true});
  await check('set_method',{method},{},{busy:true});
  await check('set_method',{method},{methodWeek:90},{busy:'done',ok:true});
  await check('set_method',{method},{closed:true},{ok:true});
  await check('set_method',{method:'powerstation.water_turbines_river_sites'},
    {type:'powerstation',method:'powerstation.coal_dynamos'});
  // No current methods carry gates. Insert an unmet gate in the shared
  // browser legality reader to exercise the corresponding rejection.
  const row=tables.methods.rows[tables.methods.index.get(method)];
  const prior=row.gates;
  row.gates=[{group:'secondary',min:5}];
  await check('set_method',{method},{},{busy:true});
  row.gates=prior;
  await check('set_idle',{op:'bad'},{},{econ:1});
  for(const kind of ['set_idle','downsize']) {
    await check(kind,{op:'idle'},{},{econ:1});
    await check(kind,{op:'idle'},{ownerType:4},{econ:1,ok:true});
    await check(kind,{op:'idle'},{type:'hospital'},{econ:1,ok:true});
  }
  await check('set_idle',{op:'idle'},{mothballed:true});
  await check('set_idle',{op:'open'},{moth:0});
  await check('set_idle',{op:'idle'},{bankHeld:true},{ok:true});
  for(const op of ['idle','open','open']) await check('set_idle',{op},{},{continue:true,ok:true});
  assert.ok(!('hold' in w.buildings[b]));
  await check('downsize',{},{levels:1});
  await check('downsize',{},{moth:orig.capacity},{ok:true});
  assert.deepEqual(w,e.world);
  for(const code of ['unknown_nation','unknown_building','not_own_building','closed','bank_holds','unknown_method',
    'same_method','method_locked','no_river','gate_locked','retooling','bad_op','fixed','private_owners_choose',
    'nothing_open','nothing_idle','last_level']) assert.ok(errors.has(code),code);
  console.log(checks,'orders,',errors.size,'distinct rejection codes, state and ordered events matched');
} finally {
  worker.stdin.end();
  await closed;
}
