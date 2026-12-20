import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { HOLDER } from '../../core/money.js';
await import('../../core/stages/politics.js');
const {outputs}=await import('../../core/progress/public.js');
const {initProgress}=await import('../../core/progress/init.js');

const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
await import(pathToFileURL(resolve(content,'Runtime/core/stages/politics.js')));
const {publicServices}=await import(pathToFileURL(resolve(content,'Runtime/views/public-services.mjs')));
function dotnet(args,input) {
  const r=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:32*1024*1024});
  if (r.error) throw r.error;
  if (r.status) throw Error(r.stdout+r.stderr);
  return r.stdout.trim();
}
const full=JSON.parse(readFileSync(resolve(content,'aurelith.runtime.json')));
function table(...rows) {
  return {rows,index:new Map(rows.map((r,i)=>[r.id,i]))};
}
function fixture(mode,test) {
  const col=(n,f)=>Float64Array.from({length:n},(_,i)=>f(i));
  const nStates=6,nGoods=3,nNations=3;
  const tables={nations:table({id:'A'},{id:'B'},{id:'C'}),goods:table({id:'tea'},{id:'shoes'},{id:'local',kind:'service'}),
    states:table(...Array.from({length:nStates},(_,s)=>({id:'s'+s,pop:1000+s*11}))),
    professions:table({id:'hands'},{id:'farmers'}),buildings:table(...['tax_offices','trade_school','government_offices','farm']
      .map(id=>({id,public:id!=='farm',jobsPerLevel:3})))};
  if (!test) for (const key of ['methods','methodsteps','techniques']) if (full[key]) tables[key]=table(...full[key].rows);
  const building=(type,state,fields={})=>({type,state,run:.71,runPlan:.92,capacity:4,staffFill:.61,
    inFill:[1,.7],runFill:[null,.39],...fields});
  const gov=(state,fields)=>building('government_offices',state,fields);
  const world={dims:{nStates,nNations,nGoods},week:41,startYear:1850,events:{},
    states:{nation:Int32Array.from([0,1,-1,1,0,2])},
    households:{cash:col(12,i=>i),budget:col(12,i=>i),heads:col(12,i=>i/9),wl:col(12,i=>i*9)},
    nations:{bureaucracy:[3,1,0],education:[2,3,1]},schools:{level:[4,2,1],size:[3.49,2.1,.8]},
    buildings:[gov(0,{method:'government_offices.telephone_switchboards'}),
      gov(0,{run:.23,ownerType:HOLDER.TREASURY,levels:2}),
      gov(1,{mothballed:true}),gov(3,{closed:true}),gov(2,{staffFill:0}),
      gov(3,{runPlan:undefined,runFill:[1,.8],inFill:undefined}),
      building('trade_school',1,{capacity:400}),building('trade_school',4,{capacity:1.25}),
      building('tax_offices',0,{inFill:[-1]}),building('tax_offices',0,{runFill:[]}),
      building('farm',1,{shares:[{type:HOLDER.TREASURY,lv:4},{type:HOLDER.OWNERS,lv:3}]})]};
  initProgress(world,tables);
  world.progress.svc.adminCap.fill(501);
  world.progress.svc.places.fill(12);
  if (mode==='legacy') { delete world.schools; delete world.nations.education; delete world.households.wl; }
  if (mode==='partial') {world.institutionDays=world.dayOfWeek=6; world.schools.size[2]=.999;}
  if (mode==='empty') {world.households.heads.fill(0);world.buildings=[];}
  if (mode==='deficit') world.buildings.push(building('farm',5,{ownerType:HOLDER.TREASURY,levels:170}));
  if (mode==='closed') {world.nations.education=[0,0,0]; for (const b of world.buildings) b.closed=true;}
  return {world,tables};
}

dotnet(['build','-c','Release']);
const tests=[];
for (const test of [true,false]) for (const mode of ['normal','partial','legacy','empty','deficit','closed']) {
  const ctx=fixture(mode,test), expected=fixture(mode,test);
  outputs(expected);
  const gen=publicServices(ctx);
  tests.push({mode:mode+' '+test,ctx,expected,gen,next:gen.next()});
}
for (let stage=0;stage<2;stage++) {
  const input=tests.map(t=>{
    assert.equal(t.next.value.phase,'publicServices');
    return JSON.stringify(t.next.value.packet);
  }).join('\n');
  const results=dotnet(['bin/Release/net8.0/PublicServiceChecks.dll'],input).split(/\r?\n/);
  assert.equal(results.length,tests.length);
  tests.forEach((t,i)=>{t.next=t.gen.next(JSON.parse(results[i]));});
}
for (const {mode,ctx,expected,next} of tests) {
  assert.ok(next.done,mode);
  assert.deepEqual(ctx.world,expected.world,mode);
}
console.log('PublicServiceChecks:',tests.length,'fixtures matched offices, school access, trade, tax and bureaucracy.');
