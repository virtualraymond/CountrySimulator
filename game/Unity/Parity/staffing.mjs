import { readFileSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { deepStrictEqual } from 'node:assert';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { monthStart,needs,nationMean } from '../../core/labour/market.js';
import { labourParams } from '../../core/labour/params.js';
import { dateOf } from '../../core/state.js';

const dir=resolve(process.argv[2]);
const {staffingInputs,applyStaffing}=await import(pathToFileURL(join(dir,'Runtime/views/staffing.mjs')));
const read=name=>readFileSync(join(dir,name));
const opts={cwd:import.meta.dirname,windowsHide:true};
execFileSync('dotnet',['build','-c','Release','--nologo'],opts);
for(const {id} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const {state}=JSON.parse(gunzipSync(read(id+'.opening.gz')));
  const {week,dims,labour,states,households,nations,politics,buildings}=state;
  const data=decodeValue({week,dims,labour,states,households:{cash:households.cash},nations,
    politics:politics?{fired:politics.fired}:null,buildings});
  for(const variant of [0,1]) {
    const w=structuredClone(data);
    if(variant) {
      w.week=7;
      w.labour.lrPrev=new Int8Array(w.dims.nNations);
      w.labour.emancWeek=new Int32Array(w.dims.nNations).fill(-1);
      w.buildings.forEach((b,i)=>{
        if(b.plot)return;
        b.run=(i%8)/8;
        if(i%4===0)b.moth=b.capacity*.6;
        if(i%7===0)b.mothballed=true;
        if(i%9===0)b.closed=true;
        if(i%5===0)delete b.empP;
        else if(i%3===0&&b.emp?.length) {
          b.empP=b.emp.map((_,l)=>l%2);
          b.emp=b.emp.map((x,l)=>x+1+l*.3);
        }
      });
    }
    const date=dateOf(w.week,1836);
    const ref={world:w,tables,scratch:{},date};
    const actual={world:structuredClone(w),tables,scratch:{},date};
    if(!date.weekOfMonth)monthStart(ref);
    needs(ref);
    const packet=staffingInputs(actual);
    const result=JSON.parse(execFileSync('dotnet',['bin/Release/net8.0/Parity.dll','demand'],
      {...opts,input:JSON.stringify(packet)+'\n',maxBuffer:32*1024*1024}));
    applyStaffing(actual,result);
    deepStrictEqual(result.means,[...nationMean(w,tables,labourParams(tables))],id+' national wage means');
    deepStrictEqual(actual.scratch,ref.scratch,id+' staffing grids');
    deepStrictEqual(actual.world,w,id+' building, labour and dismissals');
  }
  console.log(id,buildings.length,'buildings matched for opening and changed occupations');
}
