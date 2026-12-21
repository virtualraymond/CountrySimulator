import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { N_LINE } from '../../core/fiscal/consts.js';
await import('../../core/stages/politics.js');
const {COMMANDS}=await import('../../core/fiscal/index.js');
const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
await import(pathToFileURL(resolve(content,'Runtime/core/stages/politics.js')));
const {worksPolicies}=await import(pathToFileURL(resolve(content,'Runtime/views/works-policies.mjs')));
function dotnet(args,input) {
  const r=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:32*1024*1024});
  if (r.error) throw r.error;
  if (r.status) throw Error(r.stdout+r.stderr);
  return r.stdout.trim();
}
const rows=[{id:'A'},{id:'B'}];
const tables={nations:{table:'nations',schemaVersion:1,rows,index:new Map(rows.map((r,n)=>[r.id,n]))}};
function context({treasury=0,previous,mode,forced=0,step=0}) {
  const f={works:Uint8Array.of(1,0),forced:Uint8Array.of(0,forced),level:new Float64Array(2*N_LINE).fill(.5),
    pace:Float64Array.of(.02,.01),keep:Float64Array.of(11,12)};
  if (previous!==undefined) {
    f.worksPaused=Uint8Array.of(1,previous);
    f.worksAutoPause=Uint8Array.of(1,1);
  }
  if (mode==='legacy') f.worksPaused=Uint8Array.of(1,2,1);
  const world={dims:{nNations:2,nStates:3},nations:{treasury:Float64Array.of(3,treasury),publicSpending:Int8Array.of(1,step)}};
  if (mode!=='no_fiscal') world.fiscal=f;
  if (mode!=='no_ai') world.ai=mode==='enabled'?{autoBudget:Uint8Array.of(1,1),autoBuild:Uint8Array.of(1,1)}:{};
  if (mode!=='no_invest') world.invest={};
  const events=[];
  const log=(kind,x)=>events.push([kind,x,structuredClone(world)]);
  return {world,tables,events,alert:x=>log('alert',x),reason:x=>log('reason',x)};
}
const tests=[];
function add(kind,args,settings={},nation='B') {
  const cmd={kind,args,nation};
  const actual=context(settings),expected=context(settings);
  const gen=worksPolicies(actual,cmd),{phase,packet}=gen.next().value;
  assert.equal(phase,'worksPolicies');
  COMMANDS[kind](expected,cmd);
  tests.push({gen,expected,actual,packet});
}
for(const on of [true,false]) add('set_auto_build',{on,transportOnly:true},{mode:'enabled'},'A');
const kinds=['set_works_pause','set_private_ban','set_works_autopause','set_works','set_auto_budget','set_auto_build','set_repay'];
for (const kind of kinds) {
  add(kind);
  for (const nation of ['A','B','missing',1,null]) for (const mode of ['no_fiscal','no_ai','no_invest','enabled']) {
    for (const on of [true,false,'false',0]) add(kind,{on,paused:on,level:1,pace:.03},{mode},nation);
  }
}
for (const previous of [undefined,0,1,2]) for (const treasury of [-1.25,0,1]) for (const on of [false,true]) {
  add('set_works_autopause',{on},{previous,treasury});
  add('set_works_pause',{paused:on},{previous,treasury});
}
add('set_works_autopause',{on:true},{mode:'legacy'});
for (const forced of [0,1]) for (const step of [0,1,2,-1,3]) for (const on of [true,false]) {
  for (const level of [undefined,-.01,0,1,1.25,1.5,1.51,NaN,Infinity,false,'1',null]) add('set_works',{on,level},{forced,step});
}
for (const pace of [undefined,null,NaN,Infinity,-.01,0,.03,.030000000000000002,'0.03',true]) {
  for (const keep of [undefined,null,0,10.5,-1,'1',Infinity,NaN]) add('set_repay',{pace,keep});
}
dotnet(['build','-c','Release']);
const input=[tables,...tests.map(t=>t.packet)].map(x=>JSON.stringify(x)).join('\n');
const answers=dotnet(['bin/Release/net8.0/WorksPolicyChecks.dll'],input).split(/\r?\n/);
assert.equal(answers.length,tests.length);
let events=0;
for (const [i,{gen,actual,expected,packet}] of tests.entries()) {
  assert.deepEqual(gen.next(JSON.parse(answers[i])),{done:true,value:undefined});
  assert.deepEqual(actual.events,expected.events,JSON.stringify(packet));
  assert.deepEqual(actual.world,expected.world,JSON.stringify(packet));
  events+=actual.events.length;
}
console.log('WorksPolicyChecks:',kinds.length,'orders,',tests.length,'cases and',events,'callbacks matched.');
