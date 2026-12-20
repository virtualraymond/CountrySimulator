import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { HOLDER } from '../../core/money.js';
import { listServices } from '../../core/state.js';
await import('../../core/stages/politics.js');
const {wantedConstruction,govRoom}=await import('../../core/ai/gaps.js');
const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
await import(pathToFileURL(resolve(content,'Runtime/core/stages/politics.js')));
const {constructionNeed}=await import(pathToFileURL(resolve(content,'Runtime/views/construction-need.mjs')));
const read=name=>JSON.parse(readFileSync(resolve(content,name)));
function dotnet(args,input) {
  const r=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:8*1024*1024});
  if (r.error) throw r.error;
  if (r.status) throw Error(r.stdout+r.stderr);
  return r.stdout.trim();
}

function fixture(tables,mode) {
  const nGoods=tables.goods.rows.length, nStates=5, ns=listServices(tables).length;
  const col=(length,f)=>Float64Array.from({length},(_,i)=>f(i));
  const sector=(state,capacity,extra={})=>({state,capacity,type:'construction',...extra});
  const site={state:1,ownerType:HOLDER.TREASURY,purpose:'state'};
  const world={dims:{nGoods,nStates},states:{nation:[0,1,1,-1,1]},
    households:{pop:[9000,11,20,99,5],ownTax:[0,.38]},
    fiscal:{taxAvg:[0,44.5],queue:[{nation:0}]},nations:{outputYear:[0,3456]},
    flows:{payoutBase:[0,145],divHH:[0,23.2]},
    services:{base:col(nStates*ns,i=>i/7+1),band:new Int8Array(nStates*ns)},
    markets:{base:col(nStates*nGoods,i=>.5+(i%13)/11)},
    buildings:[sector(0,8),sector(1,4,{moth:1,run:.9,inFactor:.2}),
      sector(2,7,{method:'construction.steel_frame',run:.21,inFactor:.77}),
      sector(4,10,{method:'construction.iron_framing',mothballed:true}),sector(1,23,{closed:true}),
      sector(1,4,{method:'construction.arc_welded'}),{state:1,type:'farm'}],
    sites:[{...site,done:true},{...site,abandoned:true},{...site,state:0},{...site,ownerType:HOLDER.OWNERS}]};
  if (mode==='missing') delete world.services;
  if (mode==='noBase') world.services.base.fill(0);
  if (mode==='none') world.states.nation.fill(0);
  if (mode==='queue') world.fiscal.queue.push({nation:1});
  if (mode==='site') {world.sites.push(site); world.buildings=[];}
  if (mode==='full') for (let i=0;i<100;i++) world.fiscal.queue.push({nation:1});
  if (mode==='pool') {world.invest={poolIn:[0,102.17]}; delete world.markets.base;}
  if (mode==='negative') {world.nations.outputYear[1]=-7;world.fiscal.taxAvg[1]=-100;world.flows.payoutBase[1]=1;}
  if (mode==='caps') {world.nations.outputYear[1]=1e7;world.fiscal.taxAvg[1]=1e8;world.households.pop[1]=1e9;}
  if (mode==='legacy') {delete world.households;delete world.fiscal;delete world.nations.outputYear;}
  return {world,tables};
}

dotnet(['build','-c','Release']);
let checks=0,available=0,blocked=0;
for (const {id,hash} of read('catalog.json')) {
  const tables=read(id+'.runtime.json');
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const m=tables.methods?.rows.find(x=>x.building==='construction');
  const staff=(m?.staff??[]).reduce((s,x)=>s+(x.qty??0),0);
  const person=staff>0?500*((m?.outputs?.[0]?.qty??0)*12/52)/staff:0;
  const modes=['base','missing','noBase','none','queue','site','full','pool','negative','caps','legacy','roomOnly'];
  const trials=modes.map(mode=>{
    const ctx=fixture(tables,mode), only=mode==='roomOnly';
    const expected={room:govRoom(ctx,1),need:only?null:wantedConstruction(ctx,1),staff,person};
    const gen=constructionNeed(ctx,1,only);
    const {phase,packet}=gen.next().value;
    assert.equal(phase,'constructionNeed');
    return {mode,gen,packet,expected};
  });
  const input=trials.map(t=>JSON.stringify(t.packet)).join('\n');
  const results=dotnet(['bin/Release/net8.0/ConstructionNeedChecks.dll',content,id,hash],input).split(/\r?\n/);
  assert.equal(results.length,trials.length);
  trials.forEach(({mode,gen,expected},i)=>{
    const actual=gen.next(JSON.parse(results[i]));
    assert.deepEqual(actual,{done:true,value:expected},id+' '+mode);
    checks++; if (expected.need) available++; if (!expected.room) blocked++;
  });
}
assert.ok(available && blocked);
console.log('ConstructionNeedChecks:',checks,'fixtures,',available,'demand breakdowns and',blocked,'blocked queues matched.');
