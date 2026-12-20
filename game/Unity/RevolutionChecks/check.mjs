import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { NG, SQ } from '../../core/politics/consts.js';
import { initCards } from '../../core/events/cards.js';
await import('../../core/stages/politics.js');
const {updateRevolution}=await import('../../core/politics/revolution.js');
const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
await import(pathToFileURL(resolve(content,'Runtime/core/stages/politics.js')));
const {revolutions}=await import(pathToFileURL(resolve(content,'Runtime/views/revolutions.mjs')));
function dotnet(args,input) {
  const r=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:16*1024*1024});
  if (r.error) throw r.error;
  if (r.status) throw Error(r.stdout+r.stderr);
  return r.stdout.trim();
}

const table=rows=>({rows,index:new Map(rows.map((r,i)=>[r.id,i]))});
function fixture(mode) {
  const N=4,S=12,P=3;
  const col=(length,f)=>Float64Array.from({length},(_,i)=>f(i));
  const tables={nations:table(['a','b','c','d'].map(id=>({id}))),states:table(Array.from({length:S},(_,i)=>({id:'s'+i}))),
    professions:table([{id:'hands'},{id:'farmers'},{id:'servants'}]),
    movements:table([{id:'reform'}]),legs:table([[0,2],[0,2],[1,3],[3,4],[0,5],[1,5],[1,7],[7,11],[9,11]]
      .map(([a,b],i)=>({id:'l'+i,from:'s'+a,to:'s'+b})))};
  const movement=(id,nation,activism)=>({id,nation,type:0,typeId:'reform',support:.48,activism,
    influences:[1,3],supports:[4,5],igSupport:col(NG,i=>i%3)});
  const record=(id,progress,last)=>({id,typeId:'reform',progress,last});
  const M={list:[movement(1,0,1),movement(2,1,1),movement(5,2,.75),movement(3,2,.75),movement(4,3,.499)],
    rev:[record(1,.75,80),record(2,.25,70),record(8,.9,70),record(4,.1,97)]};
  const p={mov:M,rev:new Int8Array([75,25,90,10]),revCool:new Int32Array(N),
    lean:col(N*P*NG,i=>i%7*11),rad:col(S*P,i=>i%9/10),headsPrev:col(S*P,i=>i/31),
    weightS:col(S*NG,i=>i%11/7),revAcc:col(S,i=>i/39),ruling:new Int8Array(N).fill(SQ),orgMult:[],mods:[],memory:[]};
  const world={week:104,startYear:1836,dims:{nNations:N,nStates:S},politics:p,setup:{player:0},ai:{},
    nations:{internalSecurity:[0,0,0,0]},states:{nation:[0,0,0,0,0,0,-1,1,2,1,2,1]}};
  initCards(world);
  if (mode==='security') {
    world.nations.internalSecurity.fill(1);world.security={home_affairs:{size:[2.2,3.9,2,1]}};
    M.rev[0].last=96;
  }
  if (mode==='decay') { M.list[0].activism=.5;M.list[1].activism=.7;M.rev[1].progress=.99; }
  if (mode==='round') { M.rev[0]=record(1,.145,97);M.rev[1]=record(2,.355,97); }
  if (mode==='cool') { p.revCool.set([105,104,0,0]);M.list[0].support=1; }
  if (mode==='support') { M.list[0].influences=[]; M.list[1].influences=[];M.list[1].supports=[]; }
  if (mode==='empty') {world.states.nation.fill(-1);p.weightS.fill(0);}
  if (mode==='zero') {p.weightS.fill(0);M.list[1].support=0;M.list[0].support=1;}
  if (mode==='reset') {M.list[0].activism=.1;M.list.push(movement(7,0,.9));}
  if (mode==='single') world.states.nation.fill(1,1);
  if (mode==='auto') delete world.ai;
  if (mode==='legacy') {delete p.revAcc;delete p.headsPrev;}
  if (mode==='missing') {delete p.mov;delete tables.movements;}
  const log=[];
  function recordEvent(e) {log.push([e,Array.from(p.rev),structuredClone(p.mov?.rev)]);}
  return {world,tables,log,date:{year:1838},scratch:{},alert:recordEvent,reason:recordEvent};
}

dotnet(['build','-c','Release']);
const tests=['normal','security','decay','round','cool','support','empty','zero','reset','single','auto','legacy','missing'].map(mode=>{
  const ctx=fixture(mode),expected=fixture(mode);
  for (let n=0;n<expected.world.dims.nNations;n++) updateRevolution(expected,null,n);
  const gen=revolutions(ctx);
  return {ctx,expected,gen,mode,next:gen.next()};
});
for (let phase=0;phase<5;phase++) {
  const current=tests.filter(t=>!t.next.done);
  if (!current.length) break;
  const input=current.map(t=>{
    assert.equal(t.next.value.phase,'revolutions');
    return JSON.stringify(t.next.value.packet);
  }).join('\n');
  const results=dotnet(['bin/Release/net8.0/RevolutionChecks.dll'],input).split(/\r?\n/);
  assert.equal(results.length,current.length);
  current.forEach((t,i)=>{t.next=t.gen.next(JSON.parse(results[i]));});
}
let events=0,cards=0;
for (const {mode,ctx,expected,next} of tests) {
  assert.ok(next.done,mode);
  assert.deepEqual(ctx.log,expected.log,mode);
  assert.deepEqual(ctx.world,expected.world,mode);
  events+=ctx.log.length;cards+=ctx.world.events.cards.length;
}
console.log('RevolutionChecks:',tests.length,'fixtures,',events,'ordered callbacks and',cards,'open cards matched.');
