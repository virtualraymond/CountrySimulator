import { readFileSync, writeFileSync, mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { tmpdir } from 'node:os';
import { openEnvelope, makeEnvelope } from '../../saves/envelope.js';
import { popWeekly, runPopulation } from '../../core/stages/population.js';
import { dateOf } from '../../core/state.js';

const root=resolve(process.argv[2]);
const dll=process.argv[3] || join(import.meta.dirname,'bin/Release/net8.0/PopulationNativeChecks.dll');
const dir=join(tmpdir(),process.env.CODEX_THREAD_ID??'popcheck');
mkdirSync(dir,{recursive:true});
const d=mkdtempSync(join(dir,'pop-'));
const input=join(d,'input.json'), output=join(d,'output.json');
function diff(a,b,path='') {
  if(isDeepStrictEqual(a,b)) return;
  if(a && b && typeof a==='object' && typeof b==='object') {
    for(const key of new Set([...Object.keys(a),...Object.keys(b)])) diff(a[key],b[key],path+'.'+key);
  }
  throw Error(path+' '+String(a).slice(0,80)+' vs '+String(b).slice(0,80));
}
for(const map of ['aurelith']) {
  const tables=JSON.parse(readFileSync(join(root,map+'.runtime.json')));
  for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  for(const mode of ['weekly','month','stress','disabled']) {
    const start=JSON.parse(gunzipSync(readFileSync(join(root,map+'.opening.gz'))));
    start.nation??=tables.nations.rows[0].id;
    const {sim}=openEnvelope(start,{tables,tablesHash:start.tablesHash});
    const {world:w,rng}=sim, reasons=[];
    w.week=mode==='stress'?51:3;
    const ctx={world:w,tables,rng,scratch:{},date:dateOf(w.week,w.startYear),
      reason:r=>reasons.push({week:w.week,...r}),alert:a=>w.alerts.push({week:w.week,...a})};
    if(mode==='disabled') w.pop.on=0;
    if(mode==='stress') {
      w.pop.pin={...w.pop.pin,fed:{'*':0}};
    }
    for (const key of ['cholera','pressure','portAcc','trafficAcc'])
      if (key in w.pop) throw Error('Unexpected population field '+key);
    const save=()=>makeEnvelope(sim,{nation:start.nation,gameVersion:start.gameVersion});
    writeFileSync(input,JSON.stringify(save()));
    popWeekly(ctx);
    if(mode!=='weekly') runPopulation(ctx);
    execFileSync('dotnet',[dll,root,map,input,output,mode==='weekly'?'weekly':'month'],{stdio:'inherit'});
    const actual=JSON.parse(readFileSync(output));
    // NativeWeek adds timestamps after each stage.
    for (const reason of actual.reasons) reason.week??=w.week;
    diff(JSON.parse(JSON.stringify({save:save(),reasons})),actual);
    console.log(map,mode,reasons.length,'matched');
  }
}
rmSync(d,{recursive:true});
