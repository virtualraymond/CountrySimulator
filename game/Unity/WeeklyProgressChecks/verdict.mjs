import '../../core/tick.js';
import {score,closeYear} from '../../core/progress/verdict.js';
import {decodeValue} from '../../saves/codec.js';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {deepStrictEqual,equal} from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const dir=resolve(process.argv[2]);
const read=name=>readFileSync(resolve(dir,name));
const {campaignVerdict}=await import(pathToFileURL(resolve(dir,'Runtime/views/campaign-verdict.mjs')));
const opts={cwd:import.meta.dirname,encoding:'utf8',windowsHide:true,maxBuffer:96*1024*1024};
execFileSync('dotnet',['build','-c','Release'],opts);
for(const {id} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const world=decodeValue(JSON.parse(gunzipSync(read(id+'.opening.gz'))).state);
  if(!world.progress)continue;
  const {verdict,progress}=world;
  const cases=id.startsWith('earth')?['final']:['year','early','frozen','final'];
  for(const mode of cases) {
    const early=mode==='early';
    const year=mode==='final'?1900:world.startYear;
    const seed=structuredClone({verdict,progress});
    for(const acc of [seed.verdict.acc,seed.progress.yearAcc]){
      acc.weeks=early?13:52;
      for(const a of Object.values(acc))if(ArrayBuffer.isView(a))
        for(let i=0;i<a.length;i++)a[i]=((i*17+3)%67)/9;
    }
    if(early)seed.progress.over={kind:'collapse',nation:0,week:12};
    seed.progress.scored=+(mode==='frozen');
    function context(){
      const log=[];
      return {tables,date:{year},world:{...world,...structuredClone(seed),week:(year-world.startYear)*52+(early?12:51)},
        log,reason:x=>log.push(x),alert:x=>log.push(x)};
    }
    const a=context(),b=context();
    if(early){score(b,{early});b.world.progress.scored=1;}else closeYear(b);
    const gen=campaignVerdict(a,early),input=JSON.stringify(gen.next().value)+'\n';
    const output=execFileSync('dotnet',['bin/Release/net8.0/WeeklyProgressChecks.dll',dir,id],{...opts,input});
    equal(gen.next(JSON.parse(output)).done,true);
    for(const key of Object.keys(b.world.verdict))
      deepStrictEqual(a.world.verdict[key],b.world.verdict[key],id+' '+mode+' '+key);
    deepStrictEqual(a.world.progress,b.world.progress);
    deepStrictEqual(a.log,b.log);
  }
  console.log(id,cases.join(', '),'verdicts matched, including full score arrays, rankings and end messages');
}
