import '../../core/tick.js';
import {worksConstruction,worksFreight,worksBureaucracy} from '../../core/ai/gaps.js';
import {decodeValue} from '../../saves/codec.js';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {execFileSync} from 'node:child_process';
import {deepStrictEqual,equal,ok} from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const dir=resolve(process.argv[2]);
const {projects}=await import(pathToFileURL(resolve(dir,'Runtime/views/public-works.mjs')));
const read=file=>readFileSync(resolve(dir,'aurelith.'+file));
const tables=JSON.parse(read('runtime.json'));
for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
const base=decodeValue(JSON.parse(gunzipSync(read('opening.gz'))).state);
const opts={cwd:import.meta.dirname,encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024};
execFileSync('dotnet',['build','-c','Release'],opts);
let cases=[],count=0;
const issued={};
for(const [mode,check] of Object.entries({construction:worksConstruction,freight:worksFreight,bureaucracy:worksBureaucracy})) {
  for(let n=0;n<base.dims.nNations;n++) for(let i=0;i<6;i++) {
    const context=()=>{
      const events=[], w={...base,week:4,ai:structuredClone(base.ai),fiscal:structuredClone(base.fiscal),
        services:structuredClone(base.services),sites:[],legs:structuredClone(base.legs)};
      w.ai.band[n]=i===1?-1:0;
      w.fiscal.queue=i===2?Array.from({length:8},()=>({nation:n,state:0,type:'port'})):[];
      if(i>=3) {
        w.services.demand.fill(1000);
        w.legs??={};
        w.legs.held??=new Float64Array(w.dims.nStates*10);
      }
      return {tables,world:w,scratch:{},events,handlers:{state_build:i!==4},
        issue:c=>events.push(c),reason:r=>events.push(r)};
    };
    const a=context(),b=context(),expected=check(b,n);
    if(expected)issued[mode]=(issued[mode]??0)+1;
    const gen=projects(a,n,mode);
    cases.push({gen,step:gen.next(),finish(step){
      equal(step.value,expected);
      deepStrictEqual(a.events,b.events);
      deepStrictEqual(a.world.ai.recent,b.world.ai.recent);
      count++;
    }});
  }
}
while(cases.length) {
  for(const c of cases)if(c.step.done)c.finish(c.step);
  cases=cases.filter(c=>!c.step.done);
  if(!cases.length)break;
  const phase=cases[0].step.value.phase;
  const batch=cases.filter(c=>c.step.value.phase===phase);
  const input=batch.map(c=>JSON.stringify(c.step.value.packet)).join('\n')+'\n';
  const replies=execFileSync('dotnet',['bin/Release/net8.0/Parity.dll',phase,...(phase==='publicWorks'?[]:[dir])],{...opts,input}).trim().split(/\r?\n/);
  equal(replies.length,batch.length);
  batch.forEach((c,i)=>c.step=c.gen.next(JSON.parse(replies[i])));
}
equal(count,180);
for(const key of ['construction','freight','bureaucracy'])ok(issued[key]>0);
console.log('Public works matched',count,'checks. Successful orders',issued);
