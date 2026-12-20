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
    return {format:'module',shortCircuit:true,source:readFileSync(path,'utf8')+'\nexport {snapshotCosts};'};
  }
});
const {researchCosts}=await import('../Tools/views/research-costs.mjs');
const {NLG,L}=await import('../../core/politics/consts.js');
const {snapshotCosts}=await import(path);
const {decodeValue}=await import('../../saves/codec.js');
hooks.deregister();

function fixture(w,mode) {
  const {nNations:nn,nGoods:ng}=w.dims, r=w.research;
  w.week=1000;
  if(mode==='opening') return;
  const nt=r.first.length;
  w.nations.tech.forEach((_,i,a)=>a[i]=i%7<3?1:0);
  r.exp.forEach((_,i,a)=>a[i]=(i%31)/30);
  r.first.fill(1); r.firstWeek.fill(w.week-(mode==='expired'?780:779));
  r.lit.forEach((_,s,a)=>a[s]=0.15+(s%7)/10);
  if(mode==='missing') {
    delete w.diplo; delete w.politics; delete w.schools; delete w.nations.patents;
    delete w.trade;
    return;
  }
  w.schools={size:Float64Array.from({length:nn},(_,i)=>i%8)};
  w.diplo={blocs:[{leader:0,principles:{advanced_research:3}}],union:new Int32Array(nn),
    pact:Uint8Array.from({length:nn*nn},(_,i)=>i%3===0?1:0)};
  w.politics={law:new Int8Array(nn*NLG)};
  w.nations.patents=new Uint8Array(nn);
  for(let n=0;n<nn;n++){
    w.politics.law[n*NLG+L.PRESS]=n%4;
    w.nations.patents[n]=(n+1)%3;
    r.src[n*5+4]=n%2?-61.375:0;
    w.nations.tech[n*nt]=n===1?1:0;
  }
  w.trade={book:{year:Float64Array.from({length:nn*nn*ng},(_,i)=>i%17===0?(i%101)*881.209:0)}};
  for(let s=0;s<w.dims.nStates;s++) if(w.states.nation[s]===nn-1) w.households.pop[s]=0;
}

function discover(w) {
  // Change all snapshot-dependent inputs. The second call should reuse
  // bilateral trade and literacy but pick up new discoveries and firsts.
  const r=w.research, count=r.first.length;
  for(let i=0;i<w.nations.tech.length;i+=11) {
    w.nations.tech[i]=1;
    r.first[i%count]=Math.floor(i/count);
    r.firstWeek[i%count]=w.week;
  }
  r.lit.fill(0);
  w.trade?.book?.year.fill(0);
}

execFileSync('dotnet',['build','-c','Release','--nologo'],{cwd:import.meta.dirname,stdio:'inherit'});
const worker=spawn('dotnet',['bin/Release/net8.0/ResearchCostChecks.dll',dir],{cwd:import.meta.dirname,stdio:['pipe','pipe','inherit']});
const closed=once(worker,'close');
const lines=createInterface({input:worker.stdout})[Symbol.asyncIterator]();

async function run(map,world,tables,before) {
  const g=researchCosts({world,tables},before);
  const {phase,packet}=g.next().value;
  assert.equal(phase,'researchCosts');
  worker.stdin.write(JSON.stringify({...packet,map})+'\n');
  const r=g.next(JSON.parse((await lines.next()).value));
  assert.ok(r.done);
  return r.value;
}
try {
  for(const map of ['aurelith','earth','earth1836']) {
    const tables=JSON.parse(read(map+'.runtime.json'));
    for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
    const {state}=JSON.parse(gunzipSync(read(map+'.opening.gz')));
    const fields=['dims','research','states','households','nations','diplo','politics','schools'];
    const opening=decodeValue(Object.fromEntries(fields.filter(key=>key in state).map(key=>[key,state[key]])));
    opening.trade={book:{year:decodeValue(state.trade.book.year)}};
    const modes=map==='aurelith'?['opening','active','expired','missing']:['opening','active'];
    let patentSpread;
    for(const mode of modes) {
      const world=structuredClone(opening);
      fixture(world,mode);
      const expected=structuredClone(world);
      const pre=snapshotCosts(expected,tables,1850);
      const before=await run(map,world,tables);
      assert.deepEqual(world.research.cost,expected.research.cost);
      assert.deepEqual(world.research.spread,expected.research.spread);
      if(mode==='active') patentSpread=world.research.spread.slice();
      if(mode==='expired') assert.ok(world.research.spread.some((v,i)=>v>patentSpread[i]));
      discover(world);
      discover(expected);
      snapshotCosts(expected,tables,1850,pre);
      await run(map,world,tables,before);
      assert.deepEqual(world.research,expected.research);
      console.log(map,mode,'matched both snapshots for',world.research.cost.length,'costs and spreads');
    }
  }
} finally {
  worker.stdin.end();
  await closed;
}
