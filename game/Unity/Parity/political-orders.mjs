import {COMMAND_HANDLERS} from '../../core/tick.js';
import {lawInfo} from '../../core/politics/laws.js';
import {newCampaign,cabinetVotes} from '../../core/politics/campaigns.js';
import {G} from '../../core/politics/consts.js';
import {decodeValue} from '../../saves/codec.js';
import {deepStrictEqual,equal,ok} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {spawn,execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {once} from 'node:events';

const root=resolve(process.argv[2]),read=name=>readFileSync(resolve(root,'aurelith.'+name));
const runtime=file=>import(pathToFileURL(resolve(root,'Runtime',file)));
await runtime('core/tick.js');
const {politicalOrders}=await runtime('views/political-orders.mjs');
const tables=JSON.parse(read('runtime.json'));
for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
const base=decodeValue(JSON.parse(gunzipSync(read('opening.gz'))).state);
const info=lawInfo(tables), opts={cwd:import.meta.dirname,windowsHide:true};
execFileSync('dotnet',['build','-c','Release'],opts);
const child=spawn('dotnet',['bin/Release/net8.0/Parity.dll','politicalOrders',root],{...opts,stdio:['pipe','pipe','inherit']});
const finish=once(child,'exit'),lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
const passed={},refusals=new Set();
let count=0;
async function test(kind,args,init=()=>{},n=0) {
  const cmd={kind,args,nation:tables.nations.rows[n]?.id??'missing'};
  const state=structuredClone(base);
  init(state,state.politics);
  const context=world=>{
    const log=[];
    return {world,tables,scratch:{},log,alert:a=>log.push(a),reason:r=>log.push(r)};
  };
  const a=context(state),b=context(structuredClone(state));
  COMMAND_HANDLERS[kind](a,cmd);
  const it=politicalOrders(b,cmd);
  let step=it.next();
  while(!step.done) {
    equal(step.value.phase,'politicalOrders');
    child.stdin.write(JSON.stringify(step.value.packet)+'\n');
    const answer=await lines.next();
    ok(!answer.done);
    step=it.next(JSON.parse(answer.value));
  }
  deepStrictEqual(b.log,a.log);
  deepStrictEqual(b.world.politics,a.world.politics);
  deepStrictEqual(b.world.events,a.world.events);
  const refusal=a.log.find(x=>x.kind==='command-rejected');
  if(refusal)refusals.add(refusal.code);
  else passed[kind]=(passed[kind]??0)+1;
  count++;
}
try {
  for(const mask of [0,1,3,5,7,15,31,63,127,255,256,1.5]) {
    for(const confirmed of [false,true])await test('reform_government',{mask,confirmed},(w,p)=>{
      w.week=30;p.cabinet[0]=255;p.freeReform[0]=1;
      for(let g=0;g<G.length;g++)p.party[g]=-1;
    });
  }
  for(const kind of ['startCampaign','cancelCampaign','concede','patronage','set_law','event_choose','decree']){
    await test(kind,{},undefined,99);
    await test(kind,{});
  }
  const addCards=w=>{w.events.cards=[{id:7,event:'L03',nation:1},{id:8,event:'L03',nation:0},{id:9,event:'L03',nation:0}];};
  for(const args of [{event:'L03',choice:'A'},{card:9,choice:'B'},{card:7,choice:'A'},{card:8,choice:'invalid'}])
    await test('event_choose',args,addCards);
  for(const checks of [0,1])await test('cancelCampaign',{},w=>{newCampaign(w,0,0,1).checks=checks;});
  for(let lg=0;lg<info.rowOf.length;lg++){
    for(const i of info.rowOf[lg]) {
      const step=info.rowOf[lg].indexOf(i);
      await test('startCampaign',{step:info.ids[i]});
      if(passed.patronage)continue;
      const world=structuredClone(base);
      world.politics.cabinet[0]=255;
      const g=cabinetVotes(world,tables,0,lg,step).findIndex(x=>x<0);
      if(g<0)continue;
      const setup=(w,p)=>{p.cabinet[0]=255;newCampaign(w,0,lg,step);};
      await test('concede',{group:G[g],step:info.ids[i]},setup);
      await test('patronage',{group:g},setup);
      await test('startCampaign',{step:info.ids[i]},setup);
    }
  }
  for(const kind of ['startCampaign','cancelCampaign','concede','patronage','reform_government','event_choose'])
    ok(passed[kind],'No accepted '+kind);
  console.log(count,'political orders matched',passed,refusals.size,'refusal codes');
} finally {
  child.stdin.end();
  await finish;
}
