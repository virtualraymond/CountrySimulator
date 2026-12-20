import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
await import('../../core/stages/politics.js');
const {run:browserEvents}=await import('../../core/progress/events.js');
const {REGISTRY}=await import('../../core/progress/triggers.js');
const {runProgress}=await import('../../core/stages/progress.js');
const {initProgress}=await import('../../core/progress/init.js');

const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
await import(pathToFileURL(resolve(content,'Runtime/core/stages/politics.js')));
const {weeklyProgress}=await import(pathToFileURL(resolve(content,'Runtime/views/weekly-progress.mjs')));
const {eventTriggers}=await import(pathToFileURL(resolve(content,'Runtime/views/event-triggers.mjs')));
function dotnet(args,input) {
  const r=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:32*1024*1024});
  if (r.error) throw r.error;
  if (r.status) throw Error(r.stdout+r.stderr);
  return r.stdout.trim();
}

function table(...rows) {
  return {rows,index:new Map(rows.map((r,i)=>[r.id,i]))};
}
const tables={nations:table({id:'A'},{id:'B'},{id:'C'}),goods:table({id:'food'},{id:'shoes'},{id:'local',kind:'service'}),
  professions:table({id:'hands'},{id:'farmers'}),buildings:table({id:'farm'},{id:'university',public:true})};
function fixture(mode) {
  const col=(n,f)=>Float64Array.from({length:n},(_,i)=>f(i));
  const nStates=5, nGoods=3, nNations=3;
  const date={year:mode==='fork'?1851:1865,weekOfYear:mode==='year'?51:mode==='fork'?0:17,monthEnd:true};
  const world={dims:{nStates,nNations,nGoods},week:mode==='opening'?0:550,startYear:1850,events:{},
    states:{nation:Int32Array.from([0,1,-1,1,0])},setup:{player:0,difficulty:1},
    households:{cash:col(10,i=>i),budget:col(10,i=>i),heads:col(10,i=>i/9),labour:col(5,i=>i/3),
      jobless:col(5,i=>i/13),lit0:col(5,i=>.1*i)},
    pop:{on:true,lit:col(10,i=>.07*i),famState:[0,1,0,1,0]},
    politics:{unrest:[12,68,100,66,52]},fiscal:{greatWorks:[1,2,3]},
    nations:{par:[1.12,.27,0],treasury:[10,5,1],tariffWeek:[1.5,1,0],debt:[0,0,0]},
    flows:{treasuryOut:col(3,i=>5+i/3),made:col(15,i=>i/13)},
    buildings:[{type:'farm',state:0,acct:{wages:3,revenue:13.2,inputs:5.7}},
      {type:'university',state:1,capacity:0,acct:{wages:5.7,revenue:99,inputs:7}},
      {type:'farm',state:2,acct:{wages:9,revenue:22,inputs:1}},{type:'farm',state:3}],
    services:{sold:col(5,i=>i/29)},markets:{price:col(15,i=>.5+i/17)},
    credit:{defaults:[],bonds:[]}};
  initProgress(world,tables);
  const p=world.progress, a=world.verdict.acc;
  if (mode!=='opening') {
    p.spendWeeks=13;p.spendRing.set(col(39,i=>i/7));p.yearAcc.weeks=a.weeks=16;
    for (const x of Object.values(a)) if (x instanceof Float64Array) x.set(col(x.length,i=>i/19));
  }
  if (mode==='pinned') {
    Object.keys(p.pin).forEach((k,i)=>{p.pin[k][i%3]=1;p.feed[k][i%3]=i/8;});
    world.politics.unrest=[0,100,23];
    p.feed.regimeFell[1]=1;world.nations.treasury[1]=3000;
  }
  if (mode==='legacy') {
    delete world.fiscal;delete world.flows.treasuryOut;delete world.nations.par;
    delete world.politics;delete world.pop;
  }
  if (mode==='defaults'||mode==='human') {
    const n=mode==='human'?0:1;
    world.credit.defaults=[{nation:n,week:30,kind:'full'},{nation:n,week:550,kind:'partial'},
      {nation:n,week:550,kind:'reschedule'},{nation:n,week:550,kind:'full'}];
    p.defSeen=1;
  }
  if (mode==='states') {p.lastOwner.set([2,0,1,2,-1]); p.danger.fill(1);}
  if (mode==='year'||mode==='fork') {
    p.archetype[0]=0;
    p.yearAcc.unemp[1]=7;p.yearAcc.unrest[0]=900;
  }
  if (mode==='collapse') { p.feed.regimeFell[0]=1; world.nations.treasury[0]=0; }
  if (mode==='boundary') {
    world.politics.unrest=[45,45,45];
    world.nations.treasury.fill(0);
    world.fiscal.greatWorks.fill(0);
    world.credit.defaults=[{nation:1,week:31,kind:'full'},{nation:1,week:550,kind:'partial'}];
    p.commissionUntil[1]=2000; p.defSeen=1;
  }
  if (mode==='missing') delete world.progress;
  const log=[];
  return {world,tables,date,log,alert:e=>log.push(e),reason:e=>log.push(e)};
}

dotnet(['build','-c','Release']);
const tests=['opening','pinned','legacy','defaults','human','states','year','fork','collapse','boundary','missing'].map(mode=>{
  const ctx=fixture(mode), expected=fixture(mode);
  runProgress(expected);
  const gen=weeklyProgress(ctx);
  return {mode,ctx,expected,gen,next:gen.next()};
});
// Give every registered condition a chance to fire, to be suppressed and to close.
const {readFileSync}=await import('node:fs');
const {gunzipSync}=await import('node:zlib');
const {decodeValue}=await import('../../saves/codec.js');
const read=file=>readFileSync(resolve(content,'aurelith.'+file));
const source=JSON.parse(gunzipSync(read('opening.gz'))).state;
const reference=JSON.parse(read('runtime.json'));
for(const t of Object.values(reference))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
function triggerFixture(mode) {
  const world=decodeValue(source), E=world.events, B=world.banks;
  const stride=Math.max(world.dims.nNations,world.dims.nStates);
  world.week=300;
  world.setup.player=0;
  world.politics.eventsOff=+(mode==='off');
  B.panic.fill(mode==='closing'?0:1);
  B.phase.fill(mode==='closing'?0:2);
  B.loss12.fill(100); B.capital.fill(10); B.conf.fill(30);
  world.central.card.fill(0);
  world.nations.standard.fill(2);
  world.progress.feed.unemp.fill(mode==='closing'?.054:.071);
  B.gold.fill(89); B.gold[1]=90; E.goldRing.fill(100);
  E.ids=Object.keys(REGISTRY);
  E.hold=new Int16Array(stride*E.ids.length);
  E.stage=new Int8Array(E.hold.length);
  E.last=new Int32Array(E.hold.length).fill(mode==='cooldown'?299:0);
  E.endHold=new Int16Array(E.hold.length);
  E.ids.forEach((id,i)=>{
    const ev=REGISTRY[id], begin=i*stride;
    E.hold.fill(mode==='saturated'?32767:(ev.hold??1)-1,begin,begin+stride);
    if(mode==='closing'&&ev.kind==='situation'){
      E.stage.fill(1,begin,begin+stride);
      E.endHold.fill(ev.endWeeks-1,begin,begin+stride);
    }
  });
  const log=[];
  return {world,tables:reference,date:{year:1841},log,reason:e=>log.push(e),alert:e=>log.push(e)};
}
for(const mode of ['fire','cooldown','closing','off','saturated','skip']) {
  const ctx=triggerFixture(mode),expected=triggerFixture(mode);
  browserEvents(expected,{fire:mode!=='skip'});
  const gen=eventTriggers(ctx,mode!=='skip');
  tests.push({mode,ctx,expected,gen,next:gen.next()});
  if(mode==='fire')assert.deepEqual(new Set(expected.log.filter(x=>x.act==='fire').map(x=>x.target.id)),new Set(Object.keys(REGISTRY)));
  if(mode==='closing')assert.ok(expected.log.some(x=>x.act==='end'));
}
// Timers run before cards, and earlier choices can invalidate later ones.
for(const cards of [await import('../../core/events/cards.js'),await import(pathToFileURL(resolve(content,'Runtime/core/events/cards.js')))]) {
  cards.registerEvent('test-order',{
    stale:({world},card)=>world.fired&&card.id===2,
    choices:[{id:'A',needs:({world})=>!world.fired},{id:'B'}],
    apply:({world,log},card,choice)=>{log.push([card.id,choice]);world.fired=true;}
  });
}
function cardFixture() {
  const log=[];
  const cards=[['A',8],['B',9],['A',10],['A',11],[-1,9]].map(([choice,due],i)=>({
    id:i+1,event:'test-order',nation:0,choice,due}));
  const timers=[{week:9,kind:'start',nation:1},{week:11,kind:'later',nation:'B'},{week:10,kind:'unknown',nation:0}];
  const events={cards,timers,capYear:1850,cardsYear:new Int16Array([4,6,2])};
  return {world:{events,week:10,dims:{nNations:3}},date:{year:1851},tables,log,handlers:{
    start:({world},cmd)=>{log.push(cmd);world.events.timers.push({week:12,kind:'next',nation:1});}
  },reason:x=>log.push(x),alert:x=>log.push(x)};
}
{
  const ctx=cardFixture(),expected=cardFixture();
  browserEvents(expected,{fire:false});
  const gen=eventTriggers(ctx,false);
  tests.push({mode:'cards',ctx,expected,gen,next:gen.next()});
}
while (tests.some(t=>!t.next.done)) {
  const current=tests.filter(t=>!t.next.done);
  const input=current.map(t=>{
    const request=t.next.value;
    if(request.phase==='campaignVerdict')request.tables=Object.fromEntries(Object.entries(t.ctx.tables)
      .map(([table,{rows}])=>[table,{table,schemaVersion:1,rows}]));
    return JSON.stringify(request);
  }).join('\n');
  const results=dotnet(['bin/Release/net8.0/WeeklyProgressChecks.dll'],input).split(/\r?\n/);
  assert.equal(results.length,current.length);
  current.forEach((t,i)=>{t.next=t.gen.next(JSON.parse(results[i]));});
}
let events=0;
for (const {mode,ctx,expected,next} of tests) {
  assert.ok(next.done,mode);
  assert.deepEqual(ctx.log,expected.log,mode);
  assert.deepEqual(ctx.world,expected.world,mode);
  events+=ctx.log.length;
}
console.log('WeeklyProgressChecks:',tests.length,'isolated fixtures and',events,'ordered reasons and alerts matched.');
