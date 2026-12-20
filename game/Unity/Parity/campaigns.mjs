import '../../core/tick.js';
import {newCampaign,runCampaigns,checkPromises} from '../../core/politics/campaigns.js';
import {payQueue} from '../../core/politics/events.js';
import {L,NLG} from '../../core/politics/consts.js';
import {gather} from '../../core/politics/inputs.js';
import {createRng} from '../../core/rng.js';
import {decodeValue} from '../../saves/codec.js';
import {deepStrictEqual,equal,ok} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const dir=resolve(process.argv[2]),read=name=>readFileSync(resolve(dir,'aurelith.'+name));
const {payPolitics,campaigns,promises}=await import(pathToFileURL(resolve(dir,'Runtime/views/law-campaigns.mjs')));
const tables=JSON.parse(read('runtime.json'));
for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
const base=decodeValue(JSON.parse(gunzipSync(read('opening.gz'))).state);
const pin=gather({world:base,tables});
const opts={cwd:import.meta.dirname,encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024};
execFileSync('dotnet',['build','-c','Release'],opts);
function context(i){
  const log=[],w=structuredClone(base),p=w.politics;
  w.week=30;
  p.eventsOff=+(i%3===0);
  p.queue=[{kind:'mediate',state:0,nation:0,weeks:2,perWeek:1.1},
    {kind:'seedRepay',state:1,nation:0,weeks:7,perWeek:1.2},{kind:'patron',nation:0,weeks:1,amount:3}];
  p.promises=[20,30,40].map(by=>({nation:0,lg:L.TARIFF,step:99,group:1,by}));
  p.promises.push({nation:0,lg:L.TARIFF,step:p.law[L.TARIFF],group:0,by:3});
  for(let n=0;n<3;n++){
    p.law[n*NLG+L.PRESS]=n;
    const c=newCampaign(w,n,L.TARIFF,(p.law[n*NLG+L.TARIFF]+1)%3);
    c.start=25;c.next=i%4+1;c.imposed=1;
    if(i>=6){c.mods=[{success:-.04,speed:.2},{success:.13}];c.patron=[1,4];c.conceded=[2,5];}
    c.stalled=+(n===0);c.setbacks=i%3;c.phase=i%3;
    w.nations.treasury[n]=n===2?-100:1e7;
    if(i===1&&n===1)c.progress=1;
  }
  return {world:w,tables,scratch:{},date:{year:1836,month:7},rng:createRng(i+3),reason:r=>log.push(r),alert:r=>log.push(r),log};
}
function* native(ctx) {
  yield* payPolitics(ctx,pin,5);
  yield* campaigns(ctx,pin,5);
  yield* promises(ctx.world);
}
let count=0;
const events=new Set();
for(let pass=0;pass<2;pass++) {
  const cases=Array.from({length:6},(_,i)=>{
    const a=context(i+pass*6),b=context(i+pass*6);
    payQueue(b,pin,5);runCampaigns(b,pin,5);checkPromises(b.world);
    const gen=native(a);
    return {a,b,gen,step:gen.next()};
  });
  for(;;){
    const pending=cases.filter(c=>!c.step.done);
    if(!pending.length)break;
    const input=pending.map(c=>JSON.stringify(c.step.value.packet)).join('\n')+'\n';
    const output=execFileSync('dotnet',['bin/Release/net8.0/Parity.dll','lawCampaigns'],{...opts,input}).trim().split(/\r?\n/);
    equal(pending.length,output.length);
    pending.forEach((c,i)=>{c.step=c.gen.next(JSON.parse(output[i]));count++;});
  }
  for(const {a,b} of cases){
    deepStrictEqual(a.log,b.log);
    deepStrictEqual(a.rng.getState(),b.rng.getState());
    deepStrictEqual(a.world,b.world);
    for(const e of b.log)if(e.act)events.add(e.act);
  }
}
for(const name of ['checkpoint','stall','resume','enact'])ok(events.has(name),name);
console.log(count,'campaign, payment and promise packets matched',Array.from(events));
