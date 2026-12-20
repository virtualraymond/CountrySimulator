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
const views=new URL('../Tools/views/',import.meta.url);
const hooks=registerHooks({
  resolve(spec,ctx,next) {
    if(ctx.parentURL?.startsWith(views.href)&&spec.startsWith('../core/')) return next('../../'+spec,ctx);
    return next(spec,ctx);
  },
});
const {queuedBuilds}=await import('../Tools/views/queued-builds.mjs');
const {ensureState,startQueued}=await import('../../core/fiscal/statebuild.js');
const {legSize}=await import('../../core/trade/rail.js');
const {decodeValue}=await import('../../saves/codec.js');
hooks.deregister();

const tables=JSON.parse(read('aurelith.runtime.json'));
for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
const {state}=JSON.parse(gunzipSync(read('aurelith.opening.gz')));
const opening=decodeValue(state);
const rail=tables.legs.rows.findIndex((_,i)=>legSize(opening,tables,i)>0&&legSize(opening,tables,i)%1!==0);
assert.ok(rail>=0);
const foreign=opening.states.nation.findIndex(n=>n===1);

function context(world) {
  const events=[];
  const reason=e=>events.push({e,queue:world.fiscal.queue.map(x=>x.type),sites:world.sites.length,
    started:world.fiscal.stateStarted[0]});
  return {world,tables,scratch:{},events,reason,date:{year:1837,month:1},alert:e=>events.push(e)};
}
function setup(mode) {
  const w=structuredClone(opening), F=ensureState(w);
  w.week=65;
  w.sites=[];
  F.queue=[];
  F.stateStarted.fill(0);
  w.nations.tech.fill(1);
  w.lawFx.stateBuild[0]=1;
  w.ai.autoBuild=new Uint8Array(w.dims.nNations);
  function add(type,extra={}) {
    F.queue.push({type,size:2,state:0,nation:0,priority:0,week:63,...extra});
  }
  if(['normal','paused','forced','auto','marker','legacy'].includes(mode)) {
    add('port',{front:8,size:2,priority:1});
    add('garment',{front:7,size:3.5});
    add('railway',{size:3.1,leg:rail,end:1,priority:1});
    add('garment',{state:foreign,nation:1});
    add('garment',{state:foreign});
    add('hospital');
    add('port',{state:2});
    add('construction',{ai:1});
    add('port',{ai:1,freight:1});
    add('garment',{size:0});
    if(mode==='paused') F.worksPaused[0]=1;
    if(mode==='forced') F.forced[0]=1;
    if(mode==='auto') { F.worksAutoPause[0]=1;w.nations.treasury[0]=0; }
    if(mode==='marker') F.worksPaused[0]=2;
    if(mode==='legacy') {
      delete F.worksAutoPause;delete F.worksPaused;delete F.stateStarted;
      delete w.invest;
    }
  }
  if(['limit','private','epsilon'].includes(mode)) {
    const slot=tables.states.rows[0].slots.arable;
    w.buildings=[{type:'farm',state:0,capacity:slot-2-(mode==='epsilon'?-1e-10:0)}];
    if(mode==='private') w.sites.push({state:0,owner:0,type:'stock',size:2,purpose:'private'});
    add('farm',{size:5});
    add('stock');
    add('port');
  }
  if(mode==='share') {
    w.lawFx.stateBuild[0]=0;
    w.invest.unfunded[0]=1;
    w.buildings=w.buildings.filter(b=>b.type!=='construction');
    add('garment');
    add('port');
    add('garment',{state:foreign});
  }
  if(mode==='ai') {
    add('farm',{ai:1});
    add('port',{ai:1,state:2});
    add('garment',{ai:1});
    add('railway',{ai:1,leg:rail,front:3});
  }
  return w;
}

execFileSync('dotnet',['build','-c','Release','--nologo'],{cwd:import.meta.dirname,stdio:'inherit'});
const worker=spawn('dotnet',['bin/Release/net8.0/QueuedBuildChecks.dll',dir],{cwd:import.meta.dirname,stdio:['pipe','pipe','inherit']});
const closed=once(worker,'close');
const lines=createInterface({input:worker.stdout})[Symbol.asyncIterator]();

async function drive(g) {
  let step=g.next();
  while(!step.done) {
    const {packet,phase}=step.value;
    assert.ok(['queuedBuilds'].includes(phase));
    worker.stdin.write(JSON.stringify(packet)+'\n');
    step=g.next(JSON.parse((await lines.next()).value));
  }
  return step.value;
}



try {
  for(const mode of ['normal','paused','forced','auto','marker','legacy','limit','private','epsilon','share','ai']) {
    const w=setup(mode), actual=context(w), expected=context(structuredClone(w));
    for(const frontOnly of [true,false]) {
      startQueued(expected,0,{frontOnly});
      await drive(queuedBuilds(actual,0,{frontOnly}));
      assert.deepEqual(actual.events,expected.events);
      assert.deepEqual(w.fiscal,expected.world.fiscal);
      assert.deepEqual(w.sites,expected.world.sites);
      if(frontOnly&&mode==='normal') assert.deepEqual(w.sites.map(s=>s.front),[8,8,7,7,7,7]);
    }
    if(mode==='normal') assert.ok(w.sites.some(x=>x.leg===rail && x.end===1));
    if(mode==='private') assert.deepEqual(w.fiscal.queue.map(q=>q.type),['farm','stock']);
    if(mode==='share') assert.deepEqual(w.fiscal.queue.map(q=>q.type),['garment']);
    if(mode==='limit'||mode==='epsilon') {
      assert.equal(w.sites.filter(s=>s.type==='farm').length,2);
      assert.ok(actual.events.some(x=>x.e?.because?.[0]?.factor==='no_room'));
    }
    console.log(mode,w.sites.length,'sites,',w.fiscal.queue.length,'waiting,',actual.events.length,'ordered events matched');
  }
} finally {
  worker.stdin.end();
  await closed;
}
