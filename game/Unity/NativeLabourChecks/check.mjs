import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {deepStrictEqual} from 'node:assert';
import {decodeValue,encodeValue} from '../../saves/codec.js';
import {dateOf} from '../../core/state.js';
import {monthStart,needs,decide} from '../../core/labour/market.js';
import '../../core/tick.js';
import { runLabour } from '../../core/stages/labour.js';
const mode=process.argv[4]??'full';

const root=resolve(process.argv[2]);
const read=file=>readFileSync(join(root,file));
const opts={cwd:import.meta.dirname,windowsHide:true,maxBuffer:512*1024*1024};
execFileSync('dotnet',['build','-c','Release'],{...opts,stdio:'inherit'});
for(const {id} of JSON.parse(read('catalog.json'))) {
  if(process.argv[3] && process.argv[3]!==id) continue;
  const tables=JSON.parse(read(id+'.runtime.json'));
  for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const save=JSON.parse(gunzipSync(read(id+'.opening.gz')));
  const world=decodeValue(save.state), reasons=[], scratch={};
  if(mode==='changed') {
    world.week=save.week=7;
    world.labour.lrPrev=new Int8Array(world.dims.nNations);
    world.labour.emancWeek=new Int32Array(world.dims.nNations).fill(-1);
    for(const [i,b] of world.buildings.entries()) {
      if(b.plot)continue;
      if(b.run>0)b.runPlan=b.run+Number.EPSILON;
      if(b.capacity>0)b.capStaff=b.capacity*(1+Number.EPSILON);
      if(i%7===0) {
        for(const key of ['emp','wage','revE','costE','hireRate','opened']) delete b[key];
      } else if(i%5===0) {
        b.empP=b.emp.map((_,j)=>j%2);
        b.emp=b.emp.map((x,j)=>x+1+j*.3);
      } else if(i%3===0) b.moth=.25*b.capacity;
      if(i%11===0) b.closed=true;
    }
    save.state=encodeValue(world);
  }
  const ctx={world,tables,scratch,reason:r=>reasons.push({week:world.week,...r}),alert:a=>world.alerts.push({week:world.week,...a}),date:dateOf(world.week,1836)};
  const actual=JSON.parse(execFileSync('dotnet',['bin/Release/net8.0/NativeLabourChecks.dll',root,id,mode],{...opts,input:JSON.stringify(save)}));
  if(mode==="full") runLabour(ctx); else {
    if(ctx.date.weekOfMonth===0)monthStart(ctx);
    needs(ctx);decide(ctx);
  }
  const plain=val=>JSON.parse(JSON.stringify(val,(_,v)=>ArrayBuffer.isView(v)?Array.from(v):v));
  const expected=encodeValue(world);
  for(const [i,b] of expected.buildings.entries()) deepStrictEqual(actual.state.buildings[i],b);
  deepStrictEqual(actual.reasons,reasons);
  deepStrictEqual(actual.emp,plain(scratch.emp));
  deepStrictEqual(Object.keys(actual.state).sort(),Object.keys(expected).sort());
  for(const key of Object.keys(expected))deepStrictEqual(actual.state[key],expected[key]);
  console.log(id,world.buildings.length,'employers',reasons.length,'reasons');
}
