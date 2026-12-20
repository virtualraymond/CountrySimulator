import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { decodeValue, encodeValue } from '../../saves/codec.js';
import { payQueue, runEvents } from '../../core/politics/events.js';
import { createRng } from '../../core/rng.js';
import '../../core/stages/politics.js';

const root = resolve(process.argv[2]);
const { society } = await import(pathToFileURL(join(root,'Runtime/views/society-ui.mjs')));
const opts = {cwd:import.meta.dirname,encoding:'utf8',maxBuffer:128*1024*1024};
execFileSync('dotnet',['build','-c','Release','-p:NuGetAudit=false'],{...opts,stdio:'inherit'});
const id='aurelith';
const tables=JSON.parse(readFileSync(join(root,id+'.runtime.json')));
for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
const opening=JSON.parse(gunzipSync(readFileSync(join(root,id+'.opening.gz'))));
function invoke(world, extra) {
  const save={...opening,week:world.week,state:encodeValue(world)};
  const input=JSON.stringify({save,...extra})+'\n';
  return JSON.parse(execFileSync('dotnet',['bin/Release/net8.0/SocietyViewChecks.dll',root,id],{...opts,input}));
}
function match(actual,expected,path) {
  if(expected!==null && typeof expected==='object' && !ArrayBuffer.isView(expected)) {
    assert.deepEqual(Object.keys(actual).sort(),Object.keys(expected).sort(),path);
    for(const key of Object.keys(expected))match(actual[key],expected[key],path+'.'+key);
  } else assert.deepEqual(actual,expected,path);
}
for (const mode of ['initial','history','no cabinet']) {
  const world=decodeValue(opening.state),p=world.politics;
  const n=p.cabinet.findIndex(x=>x!==0);
  if (mode==='history') {
    world.week=59; p.historyStart=1;p.months=12;
    p.moodHistory=Float64Array.from({length:106*world.dims.nStates},(_,i)=>i/7);
    p.unrest.fill(51);p.gainR.fill(.3);p.gainL.fill(.6);
    p.expected.fill(12);p.taxPressure[n]=4;
    p.votes[n*8]=.73;p.confidence[n]=.65;
  }
  if(mode==='no cabinet')p.cabinet[n]=0;
  const expected=['interests','radicals','oligs'].map(route=>society({world,tables},n,route));
  expected.push({outliner:{groups:expected[2].society?.groups??[]}});
  match(invoke(world,{n}),JSON.parse(JSON.stringify(expected)),mode);
  console.log(mode,'society and outliner matched');
}
for(const enabled of [false,true]){
  const world=decodeValue(opening.state), p=world.politics;
  const {nStates:nS,nNations:nN}=world.dims,nP=tables.professions.rows.length;
  world.week=51;
  p.eventsOff=+!enabled;
  p.queue=[{kind:'mediate',nation:0,state:0,weeks:7,perWeek:2},
    {kind:'seedRepay',nation:0,state:0,weeks:2,perWeek:.1},{kind:'patron',nation:0,amount:1,weeks:1}];
  p.trig.H05[0]=1;p.unrest[0]=34;
  const pin={nP,nS,weekOutput:Array(nN).fill(5000),heads:Array(nP*nS).fill(2),rw:Array(nP*nS).fill(1)};
  const bread=Array(nS).fill(0);bread[0]=1;
  const result=invoke(world,{scratch:{bread,politicsPin:pin}});
  const reasons=[],ctx={world,tables,rng:createRng('1'),scratch:{},reason:r=>reasons.push({week:world.week,...r}),
    alert:r=>world.alerts.push({week:world.week,...r})};
  payQueue(ctx,pin,5);
  if(enabled)runEvents(ctx,pin,bread);
  match(result.reasons,reasons,'reasons');
  match(decodeValue(result.state),world,'state');
  console.log('press, repayment, mediation, patron and events matched',enabled);
}
