import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
await import('../../core/stages/politics.js');
const {repaceSites}=await import('../../core/finance/investment.js');
const adapter=process.argv[2]?pathToFileURL(resolve(process.argv[2],'Runtime/views/site-migration.mjs')):
  new URL('../Tools/views/site-migration.mjs',import.meta.url);
const {siteMigrationInputs,applySiteMigration}=await import(adapter);
const table=rows=>({rows,index:new Map(rows.map((r,i)=>[r.id,i]))});
const tables={buildings:table(['port','wagonyard','railway','university','factory','empty','test'].map((id,i)=>
    id==='test'?{id}:{id,build:{crewWeeks:id==='empty'?0:35.25+i*7.625}})),
  techs:table(['T-12','unrelated','S-HE5','S-AD8','P-14'].map(id=>({id})))};
const base={state:0,type:'port',size:1,crewWeeks:20,workDone:10,cpLast:8,cash:312.75,cost:471.25,age:19};
const cases=[];
let skipped=0;
function add(label,world,t=tables,skip=false) {
  const actual=structuredClone(world),reference=structuredClone(world),original=actual.sites?.slice()??[];
  const packet=siteMigrationInputs(actual,t);
  assert.deepEqual(actual,world,label+' input mutation');
  repaceSites(reference,t);
  if (skip) {
    assert.equal(packet,null,label);
    applySiteMigration(actual,null);
    assert.deepEqual(actual,reference,label);
    skipped++;
    return;
  }
  assert.ok(packet,label);
  cases.push({packet,check(reply) {
    applySiteMigration(actual,reply);
    assert.deepEqual(actual,reference,label);
    original.forEach((site,i)=>assert.equal(actual.sites[i],site,label+' site identity'));
  }});
}
add('absent',{},tables,true);
add('empty',{sites:[]},tables,true);
const inactive=[{done:1},{abandoned:true},{retool:true},{crewWeeks:0},{size:-1},{size:0}].map(v=>({...base,...v}));
add('inactive',{sites:inactive},tables,true);
add('missing tables',{sites:[base]},null);
add('missing techs',{sites:[base,{...base,type:'unknown'}]},{buildings:tables.buildings});
const sites=[...inactive,{...base,type:'unknown'},{...base,type:'empty'},{...base,type:'test'},
  {...base,rate:0,workDone:undefined},{...base,rate:18,weeks:9,crewWeeks:80.000001},
  {...base,rate:null,workDone:undefined},{...base,workDone:33.4},{...base,rate:12,crewWeeks:40}];
for (const type of ['port','wagonyard','railway','university','factory']) {
  for (const crewWeeks of [.125,17,34.8,69.7,410.7]) {
    sites.push({...base,type,state:1,crewWeeks,workDone:crewWeeks*.77,size:.625,sizeAll:3});
    sites.push({...base,type,state:2,crewWeeks,workDone:crewWeeks/3,size:.75});
  }
}
add('no nation tech array',{sites,states:{nation:[1,0,1]},nations:{}});
for (let mask=0;mask<16;mask++) {
  const tech=Uint8Array.from([mask&1,1,(mask>>1)&1,(mask>>2)&1,(mask>>3)&1,1,1,1,1,1]);
  const world={sites,states:{nation:Int32Array.of(1,0,1)},nations:{tech}};
  add('progress mask '+mask,world);
  const current=structuredClone(world);
  repaceSites(current,tables);
  add('already migrated '+mask,current);
}
const input=cases.map(t=>JSON.stringify(t.packet)).join('\n')+'\n';
const results=execFileSync('dotnet',['bin/Release/net8.0/Parity.dll','siteMigration'],
  {cwd:import.meta.dirname,encoding:'utf8',input}).trim().split(/\r?\n/);
assert.equal(results.length,cases.length);
cases.forEach((t,i)=>t.check(JSON.parse(results[i])));
console.log('Site migration:',cases.length,'packets and',skipped,'empty or inactive worlds matched.');
