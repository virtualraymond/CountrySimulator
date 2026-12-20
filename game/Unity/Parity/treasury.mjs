import '../../core/tick.js';
import { run, bandNow } from '../../core/ai/treasury.js';
import { dialsOf } from '../../core/ai/personality.js';
import { decodeValue } from '../../saves/codec.js';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { deepStrictEqual, equal } from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir=resolve(process.argv[2]);
const {treasuryDesk}=await import(pathToFileURL(resolve(dir,'Runtime/views/treasury-desk.mjs')));
const read=file=>readFileSync(resolve(dir,'aurelith.'+file));
const tables=JSON.parse(read('runtime.json'));
for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
const base=decodeValue(JSON.parse(gunzipSync(read('opening.gz'))).state);
const opts={cwd:import.meta.dirname,encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024};
execFileSync('dotnet',['build','-c','Release'],opts);
let cases=[];
for(let i=0;i<128;i++) {
  const n=i%base.dims.nNations, preview=i%7===0;
  function context() {
    const events=[], w={...base};
    for(const k of ['ai','nations','fiscal','banks']) w[k]=structuredClone(base[k]);
    const a=w.ai;
    a.override={q:{[n]:{jobless:[0,.0549,.055,.09,.15][i%5]}}};
    if(i%3) a.override.spend={[n]:10};
    else { a.spendWeeks=i%14; a.spendRing.fill(i/3,n*13,n*13+13); }
    a.isAI[n]=i%2;
    a.worksOn[n]=(i>>1)%2;
    a.worksWeeks[n]=i%3?12:0;
    a.worksHold[n]=(i>>2)%2;
    a.shortWeeks[n]=a.surplusWeeks[n]=32000;
    w.nations.treasury[n]=[-50,-1e-9,0,30,130,500,50000][i%7];
    w.nations.revenueYear[n]=i%4?100:0;
    w.nations.serviceYear[n]=[0,19,20,29,30,31][i%6];
    w.fiscal.forced[n]=+(i%11===0);
    w.fiscal.works[n]=(i>>3)%2;
    if(i%13===0) delete w.fiscal;
    if(i%17===0) { delete w.labour; delete a.override.q; }
    w.banks.phase[n]=i%5;
    return {tables,world:w,date:{monthEnd:i%4===1},scratch:{},events,
      handlers:new Proxy({},{get:()=>i%9!==0}),issue:c=>events.push(['issue',c]),
      reason:r=>events.push(['reason',r]),alert:r=>events.push(['alert',r])};
  }
  const a=context(),b=context(),d=dialsOf(a.world,tables,n);
  const options={preview,works:i%8!==1,lend:false,tariff:i%4?'off':'campaign'};
  const expected=preview?bandNow(b.world,n,d):run(b,n,d,options);
  const gen=treasuryDesk(a,n,d,options);
  cases.push({gen,step:gen.next(),finish(step){
    equal(step.value,expected);
    deepStrictEqual(a.events,b.events);
    deepStrictEqual(a.world.ai,b.world.ai);
  }});
}
while(cases.length) {
  const phase=cases[0].step.value.phase;
  const batch=cases.filter(c=>c.step.value.phase===phase);
  const input=batch.map(c=>JSON.stringify(c.step.value.packet)).join('\n')+'\n';
  const replies=execFileSync('dotnet',['bin/Release/net8.0/Parity.dll',phase],{...opts,input}).trim().split(/\r?\n/);
  equal(replies.length,batch.length);
  batch.forEach((c,i)=>{
    c.step=c.gen.next(JSON.parse(replies[i]));
    if(c.step.done)c.finish(c.step);
  });
  cases=cases.filter(c=>!c.step.done);
}
console.log('Treasury matched 128 budget, Works, preview and disabled-command cases.');
