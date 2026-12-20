import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { N_LINE, TAX_IDS, LINE_IDS } from '../../core/fiscal/consts.js';
await import('../../core/stages/politics.js');
const {COMMANDS}=await import('../../core/fiscal/index.js');
const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
await import(pathToFileURL(resolve(content,'Runtime/core/stages/politics.js')));
const {taxOrders}=await import(pathToFileURL(resolve(content,'Runtime/views/tax-orders.mjs')));
function dotnet(args,input) {
  const r=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:32*1024*1024});
  if (r.error) throw r.error;
  if (r.status) throw Error(r.stdout+r.stderr);
  return r.stdout.trim();
}
function table(name,ids) {
  return {table:name,schemaVersion:1,rows:ids.map(id=>({id})),index:new Map(ids.map((id,n)=>[id,n]))};
}
const base={nations:table('nations',['A','B']),goods:table('goods',['steel','tea','liquor'])};
const techs=table('techs',['S-AD1','T-28','T-36','T-42','T-31']);
function context({mode,step=1,forced=0,active=1,passed=1,week=52}) {
  const tables=mode==='tech'||mode==='locked'?{...base,techs}:base;
  const f={on:new Uint8Array(10).fill(active),passed:new Uint8Array(10).fill(passed),
    rate:new Float64Array(10),band:new Float64Array(6),duty:new Float64Array(6),
    lastQ:new Int32Array(10).fill(-1),onWeek:new Int32Array(10).fill(-1),
    forced:Uint8Array.of(0,forced),level:new Float64Array(2*N_LINE).fill(.75)};
  if (mode!=='default') f.testTech=new Uint8Array(10).fill(mode==='closed'?0:1);
  const world={week,startYear:1836,flows:{},dims:{nNations:2,nGoods:3},
    nations:{publicSpending:Int8Array.of(1,step),tech:new Uint8Array(10).fill(mode==='tech'?1:0)}};
  if (mode!=='no_fiscal') world.fiscal=f;
  if (mode==='campaign'||mode==='busy'||mode==='legacy') {
    const clout=new Float64Array(16);
    clout[8]=1;
    world.politics={campaign:[null,mode==='busy'?{lg:4}:null],cabinet:Uint8Array.of(1,1),clout,
      mods:[{code:'invite'},{code:'other'}]};
  }
  if (mode==='legacy') { f.invited=[0,1]; f.nudges=[{kind:'invite'},{kind:'other'}]; }
  if (mode==='repeat') {
    f.stampQ=new Int32Array(4).fill(4*1837);
    f.stamp=new Float64Array(4).fill(.02);
  }
  const events=[];
  const log=(kind,x)=>events.push([kind,x,structuredClone(world)]);
  return {world,tables,events,alert:x=>log('alert',x),reason:x=>log('reason',x)};
}
const tests=[];
function add(kind,args,settings={},nation='B') {
  const cmd={kind,args,nation};
  const actual=context(settings),expected=context(settings);
  const gen=taxOrders(actual,cmd),{phase,packet}=gen.next().value;
  assert.equal(phase,'taxOrders');
  COMMANDS[kind](expected,cmd);
  tests.push({gen,expected,actual,packet});
}
const kinds=['set_tax_on','set_tax','set_duty','set_spending','set_stamp'];
for (const kind of kinds) {
  add(kind);
  for (const nation of ['A','B','missing',1,null]) for (const mode of ['no_fiscal','default']) {
    add(kind,{tax:'head',on:true,rate:.05,kind:'building',good:'tea',line:3,level:.45},{mode},nation);
  }
}
for (const mode of ['campaign','busy','closed','default','tech','locked']) {
  for (const tax of [...TAX_IDS,0,3,4,5,1.5,'invalid']) for (const on of [true,false]) {
    for (const active of [0,1]) add('set_tax_on',{tax,on},{mode,active,passed:0,week:51});
  }
}
add('set_tax_on',{tax:3,on:'yes'},{mode:'busy',active:0,passed:1});
const rates=[undefined,null,NaN,Infinity,-.01,0,.03,.05,.10,.20,.5,1,1.5,1.51,'0.03',true];
for (const rate of rates) {
  for (const tax of [...TAX_IDS,1,1.5,4,'unknown']) add('set_tax',{tax,rate});
  for (const band of [0,1,2,3,1.5,'lower','middle','upper']) add('set_tax',{tax:'income',band,rate});
  add('set_tax',{tax:'profit',rate},{active:0});
  for (const mode of ['tech','locked','legacy','repeat','default']) {
    for (const kind of ['shares','building','other',0]) add('set_stamp',{kind,rate},{mode});
    for (const good of ['tea','liquor','steel','wine']) add('set_duty',{good,rate},{mode,active:0});
  }
}
for (const line of [...LINE_IDS,1,6,1.5,20,'missing']) {
  for (const level of [0,.8,.81,1,1.25,1.5,1.51,'1',null]) add('set_spending',{line,level});
}
for (const level of rates) for (const step of [0,1,2,-1]) add('set_spending',{line:'health',level},{step,forced:1});
dotnet(['build','-c','Release']);
const input=[base,...tests.map(t=>t.packet)].map(x=>JSON.stringify(x)).join('\n');
const answers=dotnet(['bin/Release/net8.0/TaxOrderChecks.dll'],input).split(/\r?\n/);
assert.equal(answers.length,tests.length);
let events=0,campaigns=0;
for (const [i,{gen,actual,expected,packet}] of tests.entries()) {
  assert.deepEqual(gen.next(JSON.parse(answers[i])),{done:true,value:undefined});
  assert.deepEqual(actual.events,expected.events,JSON.stringify(packet));
  assert.deepEqual(actual.world,expected.world,JSON.stringify(packet));
  events+=actual.events.length;
  if (actual.events.length===2) campaigns++;
}
assert.ok(campaigns>0);
console.log('TaxOrderChecks:',kinds.length,'orders,',tests.length,'cases,',events,'callbacks and',campaigns,'campaign sequences matched.');
