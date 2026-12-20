import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { HOLDER } from '../../core/money.js';
await import('../../core/stages/politics.js');
const {COMMANDS}=await import('../../core/fiscal/index.js');
const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
await import(pathToFileURL(resolve(content,'Runtime/core/stages/politics.js')));
const {constructionOrders}=await import(pathToFileURL(resolve(content,'Runtime/views/construction-orders.mjs')));
function dotnet(args,input) {
  const r=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:32*1024*1024});
  if (r.error) throw r.error;
  if (r.status) throw Error(r.stdout+r.stderr);
  return r.stdout.trim();
}
function table(name,rows) {
  return {table:name,schemaVersion:1,rows,index:new Map(rows.map((r,n)=>[r.id,n]))};
}
const tables={nations:table('nations',[{id:'A'},{id:'B'}]),
  states:table('states',[{id:'aa',nation:'A'},{id:'bb',nation:'B',slots:{arable:8}},{id:'cc',nation:'B'}]),
  buildings:table('buildings',['farm','stock','school','port','railway','locked','empty','factory'].map(id=>
    ({id,build:{crewWeeks:id==='empty'?0:2},retired:id==='locked',...(id==='factory'?{output:'goods',buildLabourWeeks:4}:{})}))),
  goods:table('goods',[{id:'goods'}]),services:table('services',[{id:'railfreight'}]),
  legs:table('legs',[{id:'x',from:'aa',to:'bb'},{id:'y',from:'bb',to:'cc'},{id:'z',from:'aa',to:'cc'}]),
  methods:table('methods',[{id:'track',building:'railway',outputs:[{good:'railfreight',qty:4}]}])};
function context(mode) {
  const fiscal={frontSerial:4,queue:[1,0,1,0,1,0,1].map((nation,k)=>({nation,state:nation,type:k===0?'farm':'factory',size:1+k,
    ...(k===0?{front:4}:{})}))};
  if (mode==='legacy') delete fiscal.queue;
  const site={owner:1,ownerType:HOLDER.TREASURY,purpose:'state',type:'farm',state:1,age:8,size:1,cash:11.12};
  const sites=[{}, {owner:0},{done:true},{retool:true},{age:5,size:.25,cash:0},{age:3,cash:3.14159},
    {purpose:'private',ownerType:HOLDER.OWNERS,size:.25},{abandoned:true},{state:2},{type:'factory'},{state:0}]
    .map(x=>({...site,...x}));
  const world={week:80,startYear:1836,dims:{nNations:2,nStates:3},states:{nation:Int32Array.of(0,1,1)},
    sites,buildings:[{state:1,type:'stock',capacity:2,mothballed:true}],nations:{treasury:Float64Array.of(3,.735)}};
  if (mode!=='no_fiscal') world.fiscal=fiscal;
  if (mode!=='no_rail') world.legs={closed:new Uint8Array(3).fill(mode==='closed'?1:0),want:Float64Array.of(5,mode==='tie'?5:7,3),
    railLevels:new Float64Array(3),passBuilt:new Uint8Array(3)};
  const events=[];
  const log=(kind,x)=>events.push([kind,x,structuredClone(world)]);
  return {world,tables,events,alert:x=>log('alert',x),reason:x=>log('reason',x)};
}
const tests=[];
function add(kind,args,mode='',nation='B',src='player') {
  const cmd={kind,args,nation,src};
  const actual=context(mode),expected=context(mode);
  const gen=constructionOrders(actual,cmd);
  const step=gen.next();
  COMMANDS[kind](expected,cmd);
  tests.push({gen,expected,actual,cmd,step});
}
const kinds=['state_build','state_site_cancel','state_build_cancel','state_build_move'];
for (const kind of kinds) {
  add(kind);
  for (const nation of ['A','B','missing',1,null]) for (const mode of ['no_fiscal','legacy']) {
    add(kind,{index:0,dir:'top',type:'farm',state:1,site:0,started:72},mode,nation);
  }
}
for (const index of [0,1,2,3,4,-1,null,1.4,'0']) for (const state of ['bb',1,2,undefined]) {
  for (const dir of ['top','bottom','up','down','invalid']) add('state_build_move',{index,state,dir});
  for (const type of ['farm','factory',undefined]) add('state_build_cancel',{index,state,type});
}
for (const site of [0,1,2,3,4,5,6,7,8,9,10,11,1.5,-1,'1']) for (const all of [true,false]) {
  for (const started of [72,75,77,75.5]) add('state_site_cancel',{site,all,started,state:'bb',type:'farm'});
}
for (const state of [1,0,2,1.5,'bb','unknown',-1,4]) for (const type of ['farm','factory','school','locked','missing','empty','port']) {
  add('state_build',{state,type});
}
for (const size of [undefined,null,-1,0,.5,1,1.7500000005,1.750000002,3,Infinity,'2']) {
  for (const front of [true,false]) for (const priority of [true,false]) for (const src of ['player','ai']) {
    add('state_build',{state:'bb',type:'farm',size,front,priority,freight:true},'','B',src);
  }
}
for (const leg of [undefined,0,1,2,-1,1.5,'x','y','z','missing']) for (const mode of ['','tie','closed','no_rail']) {
  add('state_build',{state:1,type:'railway',leg,priority:true},mode);
}
dotnet(['build','-c','Release']);
for (let pass=0;pass<2;pass++) {
  const pending=tests.filter(t=>!t.step.done);
  if (!pending.length) break;
  const input=[tables,...pending.map(t=>{
    assert.equal(t.step.value.phase,'constructionOrders');
    return t.step.value.packet;
  })].map(x=>JSON.stringify(x)).join('\n');
  const answers=dotnet(['bin/Release/net8.0/ConstructionOrderChecks.dll'],input).split(/\r?\n/);
  assert.equal(answers.length,pending.length);
  pending.forEach((t,i)=>{ t.step=t.gen.next(JSON.parse(answers[i])); });
}
let events=0,refunds=0,rails=0;
for (const {actual,expected,cmd,step} of tests) {
  assert.deepEqual(step,{done:true,value:undefined});
  assert.deepEqual(actual.events,expected.events,JSON.stringify(cmd));
  assert.deepEqual(actual.world,expected.world,JSON.stringify(cmd));
  events+=actual.events.length;
  if (actual.events[0]?.[1]?.refund>0) refunds++;
  if (actual.world.fiscal?.queue?.some(q=>q.leg>=0)) rails++;
}
assert.ok(refunds && rails);
console.log('ConstructionOrderChecks:',kinds.length,'orders,',tests.length,'cases,',events,'callbacks,',refunds,'refunds and',rails,'rail orders matched.');
