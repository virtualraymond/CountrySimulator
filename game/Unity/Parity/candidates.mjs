// Compare every project before the private planner filters, ranks and funds it.
import '../../core/tick.js';
import { candidates } from '../../core/finance/investment.js';
import { decodeValue } from '../../saves/codec.js';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { deepStrictEqual, ok } from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root=resolve(process.argv[2]);
const runtime=file=>import(pathToFileURL(resolve(root,'Runtime/core',file)));
await runtime('tick.js');
const {desktopCandidates}=await runtime('finance/investment.js');
const opts={cwd:import.meta.dirname,encoding:'utf8',windowsHide:true,maxBuffer:64*1024*1024};
execFileSync('dotnet',['build','-c','Release'],opts);
const read=file=>readFileSync(resolve(root,file));
const cases=[];
for(const map of ['test5','mid12','aurelith']) {
  const tables=JSON.parse(read(map+'.runtime.json'));
  for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const initial=decodeValue(JSON.parse(gunzipSync(read(map+'.opening.gz'))).state);
  for(let n=0;n<initial.dims.nNations;n++) {
    for(const h of [n,(n+1)%initial.dims.nNations]) {
      const context=()=>({tables,world:structuredClone(initial),scratch:{}});
      const expected=candidates(context(),n,h,null,true);
      const gen=desktopCandidates(context(),n,h,null,true);
      cases.push({map,n,h,expected,gen,step:gen.next()});
    }
  }
}
for(const phase of ['hostCapacity','siteCapacity','placementLimits','ownerPlanning']) {
  const batch=cases.filter(c=>!c.step.done&&c.step.value.phase===phase);
  if(!batch.length)continue;
  const input=batch.map(c=>JSON.stringify(c.step.value.packet)).join('\n')+'\n';
  const lines=execFileSync('dotnet',['bin/Release/net8.0/Parity.dll',phase],{...opts,input}).trim().split(/\r?\n/);
  batch.forEach((c,i)=>c.step=c.gen.next(JSON.parse(lines[i])));
}
let count=0;
for(const {step,expected,map,n,h} of cases) {
  ok(step.done,map+' unfinished '+n+' to '+h);
  deepStrictEqual(step.value,expected);
  count+=expected.length;
}
ok(count>0);
console.log(count,'projects matched in',cases.length,'domestic and cross-border valuations');
