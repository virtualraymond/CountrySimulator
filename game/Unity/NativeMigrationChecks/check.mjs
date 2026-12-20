import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeValue, encodeValue } from '../../saves/codec.js';
import { read as inputs } from '../../core/pop/inputs.js';
import { update } from '../../core/pop/city.js';
import { landWeeks, plan, run } from '../../core/pop/migration.js';
import * as abroad from '../../core/pop/abroad.js';
import { dateOf } from '../../core/state.js';
import assert from 'node:assert/strict';

const cwd=import.meta.dirname, dir=resolve(process.argv[2]);
const read=name=>readFileSync(resolve(dir,name));
execFileSync('dotnet',['build','-c','Release','--nologo'],{cwd,stdio:'inherit'});
for (const {id} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const save=JSON.parse(gunzipSync(read(id+'.opening.gz')));
  const w=decodeValue(save.state), reasons=[], mf=48/52;
  const ctx={world:w,tables,reason:r=>reasons.push(r),date:dateOf(w.week),scratch:{}};
  w.pop.switch.migration=true;
  w.pop.switch.overseas=process.argv.includes("--overseas"); if(w.pop.switch.overseas) w.pop.ref.handWage=30;
  w.pop.migNoted[0]=1;
  const I=inputs(ctx);
  I.first=true;
  for(let i=0;i<I.wage.length;i++) I.wage[i]=1+100*(Math.floor(i/w.pop.nP)%3);
  const packet={save:{...save,state:encodeValue(w)},inputs:{}};
  for(const [k,v] of Object.entries(I)) if(ArrayBuffer.isView(v)) packet.inputs[k]=Array.from(v);
  const city=update(ctx,I,mf), exits=plan(ctx,I,mf,landWeeks(w,tables));
  const berth=abroad.berths(w,tables,mf);
  ctx.scratch.popBerthUsed=new Float64Array(w.dims.nStates);
  if(w.pop.switch.overseas) {
    abroad.decay(w,mf);
    exits.push(...abroad.planOut(ctx,I,mf,landWeeks(w,tables),ctx.date,berth));
  }
  const planned=structuredClone(exits);
  run(ctx,exits,mf,ctx.date);
  if(w.pop.switch.overseas)
    abroad.inflow(ctx,I,mf,ctx.date,berth.map((v,i)=>v-ctx.scratch.popBerthUsed[i]));
  const result=JSON.parse(execFileSync('dotnet',['bin/Release/net8.0/NativeMigrationChecks.dll',dir,id],
    {cwd,input:JSON.stringify(packet),maxBuffer:512*1024*1024,windowsHide:true}));
  for(const k in city) assert.deepStrictEqual(result.city[k],Array.from(city[k]),id+' '+k);
  assert.equal(result.planned.length,planned.length);
  for(let i=0;i<planned.length;i++) assert.deepStrictEqual(result.planned[i],planned[i],id+" plan "+i);
  assert.deepStrictEqual(result.reasons,reasons,id+' reasons');
  const state=decodeValue(result.state);
  for(const key of Object.keys(w)) assert.deepStrictEqual(state[key],w[key],id+' '+key);
  console.log(id, exits.length,'planned exits,',reasons.length,'reasons, all columns matched');
}
