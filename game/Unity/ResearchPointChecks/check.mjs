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
    return {format:'module',shortCircuit:true,source:readFileSync(path,'utf8')+'\nexport {spend,beginPoints};'};
  }
});
const native=await import('../Tools/views/research-points.mjs');
const {spend,beginPoints,RESEARCH_CHECK,QUEUE}=await import(path);
const {decodeValue}=await import('../../saves/codec.js');
hooks.deregister();

function context(world,tables) {
  const events=[], date={weekOfMonth:4};
  const record=e=>{
    const n=tables.nations.index.get(e.nation??e.actor.id);
    const R=world.research;
    events.push([e,Array.from(R.queue.subarray(n*QUEUE,(n+1)*QUEUE)),R.idle[n],R.pool[n],R.paid[n],R.added[n],
      e.kind==='tech'?R.first[tables.techs.index.get(e.tech)]:null]);
  };
  return {world,tables,date,events,reason:record,alert:record};
}

function setup(w,tables,mode) {
  const r=w.research, items=tables.techs.rows, count=items.length;
  w.week=24;
  r.statWeek=mode==='repeat'?24:mode==='future'?27:mode==='legacy'?null:23;
  r.sunk.fill(7); r.paid.fill(9); r.added.fill(11);
  if(mode==='opening') return;
  w.nations.tech.fill(0); r.first.fill(-1); r.firstWeek.fill(-1);
  const free=items.flatMap((row,t)=>row.tier&&!row.needs?.length?[t]:[]);
  const locked=items.findIndex(x=>x.needs?.length);
  assert.ok(free.length>=3 && locked>=0);
  r.queue.fill(-1); r.auto.fill(0);
  r.rate.fill(1.25); r.pool.fill(0.75); r.cost.fill(11.25); r.prog.fill(0);
  r.exp.fill(0.7); r.spread.fill(0.14);
  for(let n=0;n<w.dims.nNations;n++) {
    const j=QUEUE*n, index=count*n;
    switch(n%6) {
      case 0:
        r.auto[n]=1; r.pool[n]=168.25;
        break;
      case 1:
        w.nations.tech[index+free[0]]=1;
        r.queue.set([free[0],locked,free[1],free[2]],j);
        r.prog[index+free[1]]=13; // cost has fallen below old progress
        break;
      case 2:
        r.idle[n]=1;
        break;
      case 3:
        r.queue[j]=free[1]; r.prog[index+free[1]]=10.2;
        break;
      case 4:
        r.auto[n]=1; r.idle[n]=1;
        break;
      case 5:
        r.queue[j]=free[2]; r.pool[n]=26.25;
        break;
    }
  }
  if(mode==='complete') {
    r.auto[0]=1; r.pool[0]=1e6;
    r.auto[1]=1; r.pool[1]=1e6;
  }
}

execFileSync('dotnet',['build','-c','Release','--nologo'],{cwd:import.meta.dirname,stdio:'inherit'});
const worker=spawn('dotnet',['bin/Release/net8.0/ResearchPointChecks.dll',dir],{cwd:import.meta.dirname,stdio:['pipe','pipe','inherit']});
const closed=once(worker,'close');
const lines=createInterface({input:worker.stdout})[Symbol.asyncIterator]();

async function drive(g,map) {
  let step=g.next();
  while(!step.done) {
    const {packet,phase}=step.value;
    assert.ok(['researchBegin','researchSpend'].includes(phase));
    worker.stdin.write(JSON.stringify({...packet,map,phase})+'\n');
    step=g.next(JSON.parse((await lines.next()).value));
  }
  return step.value;
}
try {
  for(const map of ['aurelith','earth','earth1836']) {
    const tables=JSON.parse(read(map+'.runtime.json'));
    for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
    const {state}=JSON.parse(gunzipSync(read(map+'.opening.gz')));
    const fields=['dims','research','nations','schools','diplo','politics'];
    const opening=decodeValue(Object.fromEntries(fields.filter(key=>key in state).map(key=>[key,state[key]])));
    const modes=map==='aurelith'?['opening','legacy','repeat','future','complete']:['opening','complete'];
    for(const mode of modes) {
      const w=structuredClone(opening);
      setup(w,tables,mode);
      const actual=context(w,tables), expected=context(structuredClone(w),tables);
      const before=RESEARCH_CHECK.begin(w);
      const weeks=beginPoints(expected.world,expected.date);
      const credit=await drive(native.beginPoints(actual),map);
      assert.equal(credit,weeks);
      assert.deepEqual(w.research,expected.world.research);
      for(let n=0;n<w.dims.nNations;n++) spend(expected,n,weeks);
      await drive(native.spendPoints(actual,credit),map);
      assert.deepEqual(actual.events,expected.events);
      assert.deepEqual(w,expected.world);
      assert.deepEqual(RESEARCH_CHECK.end(w,tables,before),[]);
      console.log(map,mode,credit,'credited weeks,',actual.events.length,'ordered callbacks and point conservation matched');
    }
  }
} finally {
  worker.stdin.end();
  await closed;
}
