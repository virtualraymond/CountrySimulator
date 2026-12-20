import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { month } from '../../core/pop/disease.js';
import { meta } from '../../core/pop/state.js';
import { createRng, restoreRng } from '../../core/rng.js';
import { NCOL_FLOW } from '../../core/pop/params.js';
import { OVERSEAS } from '../../core/trade/overseas.js';

const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {diseaseInputs,applyDisease}=await import(pathToFileURL(resolve(content,'Runtime/views/disease.mjs')));
const read=name=>JSON.parse(readFileSync(resolve(content,name)));
function dotnet(args,input) {
  const result=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:32*1024*1024});
  if (result.error) throw result.error;
  if (result.status) throw Error(result.stdout+result.stderr);
  return result.stdout.trim();
}

function fixture(tables,mode) {
  const {nR,nP}=meta(tables), ns=tables.states.rows.length, nn=tables.nations.rows.length, ng=tables.goods.rows.length;
  const groups=ns*nP, lots=nR*ng*OVERSEAS.RING;
  const col=(length,f)=>Float64Array.from({length},(_,i)=>f(i));
  const p={nP,n:col(groups*3,i=>i%17/13),qualifications:col(groups*nP,i=>i%11/7),
    regionChol:col(nR,i=>.91+i/500),portAcc:col(ns,i=>i%13),pressure:col(ns,i=>[70,30,80,81,99,100][i%6]),
    cholera:new Int16Array(ns),immune:new Int32Array(ns),cholDead:col(ns,i=>i/113),
    cholSrc:new Int8Array(ns).fill(1),pressHigh:Uint8Array.from({length:ns},(_,i)=>i%2)};
  const overseas={shipped:col(lots,i=>i%17/3),bought:col(lots,i=>i%11/13)};
  const world={week:mode==='wrap'?1:54,dims:{nStates:ns,nGoods:ng,nNations:nn},pop:p,
    states:{nation:Int32Array.from({length:ns},(_,i)=>i%nn)},nations:{quarantine:col(nn,i=>i%2)},
    buildings:Array.from({length:ns},(_,state)=>({type:'port',state,capacity:2,run:1})),
    trade:{routes:[]},continent:mode==='inland'?{}:{overseas},
    households:{heads:col(groups,g=>p.n[3*g]+p.n[3*g+1]+p.n[3*g+2])},
    politics:{headsPrev:col(groups,g=>g+1),fired:col(groups,g=>g/5),rad:col(groups,g=>g/37),loy:col(groups,g=>g/51)},
    flows:{pop:col(ns*NCOL_FLOW,i=>i%3/7)}};
  if (mode==='active' || mode==='wrap') {
    for (let s=0;s<ns;s+=7) {
      p.cholera[s]=s%2 ? 13 : 3;
      p.immune[s]=s%3 ? 210 : 0;
      const t=(s+5)%ns;
      const r={src:t,dst:s,sea:{},flow:1};
      world.trade.routes.push(r,r,{...r,src:s,dst:t},{...r,sea:{region:0}},{...r,flow:0});
    }
    p.immune[2]=1000;
  }
  if (mode==='inland') world.buildings=[];
  if (mode==='port') { p.pressure.fill(66); world.nations.quarantine.fill(0); }
  const C={svCity:col(ns,s=>s%5/4),Pr:col(ns,s=>s%8),Ps:col(ns,s=>s%4/5)};
  let rng=createRng('disease-'+mode);
  rng.stream('other').next();
  if (mode==='wrap') {
    rng.stream('population').next();
    rng=restoreRng(rng.getState());
  }
  const events=[];
  return {tables,world,rng,C,events,weeks:mode==='wrap'?5:4,
    alert:a=>events.push(['alert',a]),reason:r=>events.push(['reason',r])};
}

dotnet(['build','-c','Release']);
let cases=0, records=0;
const sources=new Set(), acts=new Set();
for (const {id} of read('catalog.json')) {
  const tables=read(id+'.runtime.json');
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const modes=['active','inland','port','wrap','idle'];
  const fixtures=modes.map(mode=>fixture(tables,mode));
  const input=fixtures.map(ctx=>JSON.stringify(diseaseInputs(ctx,ctx.C,ctx.weeks))).join('\n');
  const results=dotnet(['bin/Release/net8.0/DiseaseChecks.dll'],input).split(/\r?\n/);
  assert.equal(results.length,modes.length);
  fixtures.forEach((ctx,i)=>{
    const expected=fixture(tables,modes[i]), label=id+' '+modes[i];
    month(expected,expected.C,expected.weeks*12/52,expected.weeks);
    applyDisease(ctx,JSON.parse(results[i]));
    assert.deepEqual(ctx.rng.getState(),expected.rng.getState(),label+' rng');
    assert.equal(ctx.rng.stream('population').nextU32(),expected.rng.stream('population').nextU32(),label+' next');
    for (const key of ['pop','politics','households','flows'])
      for (const field of Object.keys(expected.world[key]))
        assert.deepEqual(ctx.world[key][field],expected.world[key][field],label+' '+key+'.'+field);
    assert.deepEqual(ctx.events,expected.events,label+' ordered events');
    for (const [,e] of ctx.events) {
      acts.add(e.act??e.kind);
      if (e.source) sources.add(e.source);
    }
    cases++; records+=ctx.events.length;
  });
}
assert.deepEqual([...sources].sort(),[1,2,3]);
assert.ok(acts.has('cholera_end') && acts.has('disease-pressure'));
console.log(`DiseaseChecks: ${cases} fixtures, ${records} ordered records, all age, mood, qualification and RNG checks passed.`);
