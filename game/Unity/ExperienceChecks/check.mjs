import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { gunzipSync } from 'node:zlib';

const dir=resolve(process.argv[2]??resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const read=name=>readFileSync(resolve(dir,name));
const path=new URL('../../core/research/research.js',import.meta.url);
const views=new URL('../Tools/views/',import.meta.url);
const hooks=registerHooks({
  resolve(spec,ctx,next) {
    if(ctx.parentURL?.startsWith(views.href)&&spec.startsWith('../core/')) return next('../../'+spec,ctx);
    return next(spec,ctx);
  },
  load(url,ctx,next) {
    if(url!==path.href) return next(url,ctx);
    return {format:'module',shortCircuit:true,source:readFileSync(path,'utf8')+'\nexport {refreshLiteracy,computeSources,updateExperience};'};
  }
});
const {experience}=await import('../Tools/views/experience.mjs');
const {refreshLiteracy,computeSources,updateExperience}=await import(path);
const {decodeValue}=await import('../../saves/codec.js');
hooks.deregister();

let tables, opening;

function fixture(mode) {
  const w=structuredClone(opening);
  if(mode==='opening') return w;
  w.research.exp.forEach((_,i,a)=>a[i]=(i%19)/19);
  w.research.lit.fill(0.58);
  w.pop.on=mode!=='disabled';
  const nP=tables.professions.rows.length, heads=w.households.heads;
  w.pop.lit=Float64Array.from(heads,(_,i)=>(i%11)/11);
  heads.fill(0,0,nP);
  if(mode==='legacy') {
    w.pop.lit=new Float64Array(1);
    w.households.lit0=Float64Array.from(w.research.lit,(_,i)=>i%2?0.31:0.41);
  }
  if(mode==='missing') {
    delete w.pop.lit; delete w.households.lit0;
    delete w.fin;
  } else {
    w.banks.loans=Float64Array.from(w.research.pool,(_,i)=>i%2?123456:987654);
  }
  w.nations.tech.fill(mode==='locked'?0:1);
  const n=w.states.nation[0];
  w.diplo={union:new Int32Array(w.dims.nNations).fill(n),blocs:[{leader:n,principles:{transport:mode==='locked'?1:3}}]};
  w.buildings=[
    {type:'research_laboratory',state:0,capacity:1,staffFill:1},
    {type:'timbercamp',state:0,capacity:mode==='below'?4.99:5,method:'timbercamp.electric_saw_mills'},
    {type:'timbercamp',state:0,capacity:3,method:'timbercamp.electric_saw_mills'},
    {type:'timbercamp',state:0,capacity:6,method:'timbercamp.axe_and_saw'},
    {type:'railway',state:0,capacity:7,method:'railway.steam_trains_principle_transport_3'},
    {type:'railway',state:0,capacity:2,method:'railway.steam_trains'},
    {type:'railway',state:0,capacity:2},
    {type:'retired',state:0,capacity:10,method:'steam'}
  ];
  return w;
}

execFileSync('dotnet',['build','-c','Release','--nologo'],{cwd:import.meta.dirname,stdio:'inherit'});
const worker=spawn('dotnet',['bin/Release/net8.0/ExperienceChecks.dll',dir],{cwd:import.meta.dirname,stdio:['pipe','pipe','inherit']});
const closed=once(worker,'close');
const lines=createInterface({input:worker.stdout})[Symbol.asyncIterator]();
try {


  for(const map of ['aurelith','earth','earth1836']) {
    tables=JSON.parse(read(map+'.runtime.json'));
    for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
    const {state}=JSON.parse(gunzipSync(read(map+'.opening.gz')));
    const fields=['dims','research','states','households','pop','fin','banks','nations','buildings','diplo','politics','lawFx','institutions'];
    opening=decodeValue(Object.fromEntries(fields.filter(key=>key in state).map(key=>[key,state[key]])));
    const modes=map==='aurelith'?['opening','below','threshold','locked','disabled','legacy','missing']:['opening'];
    for(const mode of modes) {
      const world=fixture(mode), expected=structuredClone(world);
      refreshLiteracy(expected,tables);
      computeSources(expected,tables);
      const g=experience({world,tables},(w,t)=>{
        assert.deepEqual(w.research.lit,expected.research.lit);
        assert.deepEqual(w.research.exp,expected.research.exp);
        computeSources(w,t);
      });
      const {phase,packet}=g.next().value;
      assert.equal(phase,'experience');
      worker.stdin.write(JSON.stringify({...packet,map})+'\n');
      assert.equal(g.next(JSON.parse((await lines.next()).value)).done,true);
      updateExperience(expected,tables);
      assert.deepEqual(world.research,expected.research);
      console.log(map,mode,world.research.exp.length,'experience values and literacy, rates and sources matched');
    }
  }
} finally {
  worker.stdin.end();
  await closed;
}
