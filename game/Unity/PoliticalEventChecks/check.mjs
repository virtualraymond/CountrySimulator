import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { NG, NLG, L } from '../../core/politics/consts.js';
import { initCards } from '../../core/events/cards.js';
await import('../../core/stages/politics.js');
const {runEvents}=await import('../../core/politics/events.js');
const {ensureTurmoil}=await import('../../core/politics/unrest.js');
const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
await import(pathToFileURL(resolve(content,'Runtime/core/stages/politics.js')));
const {politicalEvents}=await import(pathToFileURL(resolve(content,'Runtime/views/political-events.mjs')));
function dotnet(args,input) {
  const r=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:32*1024*1024});
  if (r.error) throw r.error;
  if (r.status) throw Error(r.stdout+r.stderr);
  return r.stdout.trim();
}

const table=rows=>({rows,index:new Map(rows.map((r,i)=>[r.id,i]))});
function fixture(mode) {
  const N=4,S=12,P=3;
  const col=(length,f)=>Float64Array.from({length},(_,i)=>f(i));
  const tables={nations:table(['a','b','c','d'].map(id=>({id}))),states:table(Array.from({length:S},(_,i)=>({id:'s'+i}))),
    professions:table([{id:'operatives'},{id:'hands'},{id:'mechanics'}]),goods:table([{id:'grain'}]),
    buildings:table([{id:'mill',group:'Works'},{id:'farm',group:'Land'},{id:'pit',group:'Mines'}]),
    laws:table([{id:'tariff.free',group:'tariff'}])};
  const flags=len=>new Uint8Array(len).fill(mode==='once'?0:1);
  const p={trig:{L01:flags(S),L02:flags(N),H05:flags(S),L06:flags(N),L07:flags(N*NG),L10:flags(S)},
    cool:[{code:'L01',nation:0,state:1,until:300},{code:'L07',nation:1,state:-1,until:220}],
    strikes:[0,1,2,2,6,7].map(state=>({state,until:250})),
    mods:[{code:'L03',nation:1},{code:'L02',nation:0}],months:15,grainN:4,
    rwHist:col(S*4,i=>1),worksRing:col(N*12,i=>Math.floor((14-i+1200)%12/3)+1),
    mood:col(N*NG,i=>-1),clout:col(N*NG,i=>.25),demand:col(N*NG,i=>0),demandSince:col(N*NG,i=>116),
    weightS:col(S*NG,i=>i%5),grainYear:col(N*4,i=>i%4+1),
    law:new Uint8Array(N*NLG),window:new Int32Array(N*NLG),memory:[],queue:[]};
  ensureTurmoil(p,S,P);
  p.headsPrev.fill(1);
  p.unrest.set([25,24,16,76,15,25,76,85,34,50,80,60]);
  for (let s=0;s<S;s++) p.rad.fill(p.unrest[s]/100,s*P,(s+1)*P);
  for (let n=0;n<N;n++) p.law[n*NLG+L.COMBINATION]=n;
  const world={week:220,startYear:1836,dims:{nNations:N,nStates:S,nGoods:1},politics:p,setup:{player:0},ai:{},
    states:{nation:[0,0,0,0,1,1,1,1,2,2,2,-1]},households:{cash:col(S*P,i=>1)},
    labour:{wage:col(S*P,i=>1),wageMonth:col(S*P,i=>2),wp:[1,0,1]},
    buildings:Array.from({length:S},(_,s)=>({state:s,type:s===9?'pit':'mill',wage:1,closed:s===10,acct:{wages:s%4}}))};
  initCards(world);
  world.events.capYear=1840;
  const pin={heads:col(S*P,i=>i%6),rw:col(S*P,i=>i%3/2)};
  const bread=Uint8Array.from({length:S},(_,i)=>i%3!==2);
  if (mode==='auto') delete world.ai;
  if (mode==='capped') world.events.cardsYear.fill(6);
  if (mode==='cool') {
    for (const code of ['L01','L02','H05','L03','L06','L07','L10']) p.cool.push({code,nation:0,state:-1,until:221});
    p.mods.push({code:'L03',nation:0});
  }
  if (mode==='early') {p.months=2;p.grainN=3;p.demandSince.fill(117);}
  if (mode==='ties') {
    p.strikes[2].until=p.strikes[3].until=220;
    world.buildings.forEach(b=>b.acct.wages=3);p.weightS.fill(0);
    p.mood.fill(0);pin.rw.fill(1);
  }
  if (mode==='sparse') {
    tables.professions.rows[2].id='other';pin.heads.fill(0);
    p.clout.fill(.149);p.unrest.fill(5);
  }
  if (mode==='changes') {
    p.strikes=[]; world.events.cardsYear.fill(6);
    p.unrest.fill(16);p.rad.fill(.16);bread.fill(1);
  }
  const log=[],draws=[];
  const observe=e=>log.push([e,structuredClone(p.trig),p.cool.length,p.strikes.length]);
  const rng={stream:name=>({next(){draws.push([name,'next']);return draws.length%2?.24:.5;},
    int(top){draws.push([name,'int',top]);return top-1;}})};
  return {world,tables,pin,bread,log,draws,rng,date:{year:1840},scratch:{},alert:observe,reason:observe};
}
dotnet(['build','-c','Release']);
const tests=['normal','once','auto','capped','cool','early','ties','sparse','changes'].map(mode=>{
  const ctx=fixture(mode),expected=fixture(mode);
  runEvents(expected,expected.pin,expected.bread);
  const gen=politicalEvents(ctx,ctx.pin,ctx.bread);
  return {ctx,expected,gen,mode,next:gen.next()};
});
for (let stage=0;stage<3;stage++) {
  const input=tests.map(t=>{
    assert.equal(t.next.value.phase,'politicalEvents');
    return JSON.stringify(t.next.value.packet);
  }).join('\n');
  const results=dotnet(['bin/Release/net8.0/PoliticalEventChecks.dll'],input).split(/\r?\n/);
  assert.equal(results.length,tests.length);
  tests.forEach((t,i)=>{t.next=t.gen.next(JSON.parse(results[i]));});
}
let events=0,draws=0;
const triggers=new Set();
for (const {mode,ctx,expected,next} of tests) {
  assert.ok(next.done,mode);
  assert.deepEqual(ctx.draws,expected.draws,mode);
  assert.deepEqual(ctx.log,expected.log,mode);
  assert.deepEqual(ctx.world,expected.world,mode);
  events+=ctx.log.length;draws+=ctx.draws.length;
  for (const [e] of ctx.log) if (e.act && /^[LH]\d\d$/.test(e.act)) triggers.add(e.act);
}
assert.equal(triggers.size,7);
console.log('PoliticalEventChecks:',tests.length,'fixtures,',triggers.size,'event types,',events,'ordered callbacks and',draws,'draws matched.');
