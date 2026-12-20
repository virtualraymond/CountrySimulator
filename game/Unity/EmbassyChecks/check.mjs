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
const {diplomaticMonth}=await import('../Tools/views/diplomatic-month.mjs');
const {embassies}=await import('../Tools/views/embassies.mjs');
const {monthEnd,runEmbassies}=await import('../../core/politics/diplomacy.js');
const {decodeValue}=await import('../../saves/codec.js');
hooks.deregister();

function context(world,tables) {
  const events=[], record=e=>events.push(e);
  return {world,tables,events,scratch:{},alert:record,reason:record,date:{year:1841,month:0,monthEnd:true}};
}
function setup(w,mode) {
  const d=w.diplo, n=w.dims.nNations;
  if(mode==='missing') {delete d.embassy;return;}
  if(mode==='empty') {d.embassy.fill(0);return;}
  w.week=51;
  w.setup.player=0;
  w.politics.weekOutput.fill(10000);
  w.nations.treasury.fill(10000);
  d.rel.fill(-2);
  d.embassy.fill(0);
  d.goodwill.fill(0);
  const mission=(a,b,from=0)=>{const k=a*n+b;d.embassy[k]=1;d.embassyFrom[k]=from;return k;};
  d.goodwill[mission(0,1)]=24;
  d.goodwill[mission(1,0)]=24.923;
  d.rel[mission(0,2)]=49.58;
  mission(0,3,51);
  mission(0,4,52);
  mission(0,5);
  mission(0,6);
  mission(0,n-1);
  mission(n-1,0);
  mission(2,3);
  mission(2,1);
  mission(3,0);
  mission(3,1);
  d.embassyStall[mission(4,2)]=1;
  mission(4,3);
  w.nations.treasury[2]=15*6;
  w.nations.treasury[3]=0;
  w.nations.treasury[4]=0;
  w.politics.weekOutput[3]=0;
  d.wars=[{a:5,b:0},{a:3,b:4}];
  w.trade.overrides=[5,6].map(b=>({nation:d.ids[b],target:d.ids[0],kind:'embargo',until:52}));
  if(mode==='fallback') {
    w.labour.profIds=w.labour.profIds.map((id,i)=>'other'+i);
    w.politics.weekOutput[2]=123.456;
    w.nations.treasury[2]=w.politics.weekOutput[2]*.0015*6;
  }
  if(mode==='free') {
    delete w.fiscal;
    delete w.politics.weekOutput;
    d.rel[2]=50;
  }
  if(mode==='tight') {
    w.nations.treasury[0]=15;
    d.embassyStall[1]=1;
  }
}
execFileSync('dotnet',['build','-c','Release','--nologo'],{cwd:import.meta.dirname,stdio:'inherit'});
const worker=spawn('dotnet',['bin/Release/net8.0/EmbassyChecks.dll',dir],{cwd:import.meta.dirname,stdio:['pipe','pipe','inherit']});
const closed=once(worker,'close');
const lines=createInterface({input:worker.stdout})[Symbol.asyncIterator]();

async function drive(g,map) {
  let step=g.next();
  while(!step.done) {
    const {packet,phase}=step.value;
    assert.ok(['diplomaticMonth','embassies'].includes(phase));
    worker.stdin.write(JSON.stringify({...packet,map,phase})+'\n');
    step=g.next(JSON.parse((await lines.next()).value));
  }
  return step.value;
}


try {
  const acts=new Set();
  const map='aurelith';
  const tables=JSON.parse(read(map+'.runtime.json'));
  for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const opening=decodeValue(JSON.parse(gunzipSync(read(map+'.opening.gz'))).state);
  const recalls=new Set();
  for(const mode of ['missing','empty','paid','tight','free','fallback','integrated']) {
    const w=structuredClone(opening);
    setup(w,mode);
    const actual=context(w,tables), expected=context(structuredClone(w),tables);
    const weeks=mode==='tight'?4:5;
    if(mode==='integrated') {
      monthEnd(expected,weeks);
      await drive(diplomaticMonth(actual,weeks,embassies),map);
    } else {
      runEmbassies(expected,weeks);
      await drive(embassies(actual,weeks),map);
    }
    assert.deepEqual(actual.events,expected.events);
    assert.deepEqual(w.diplo,expected.world.diplo);
    assert.deepEqual(w,expected.world);
    for(const e of actual.events) {
      acts.add(e.act??e.kind);
      if(e.act==='embassy_end') recalls.add(e.because[0].factor);
    }
    if(mode==='paid') {
      assert.equal(w.nations.treasury[2],0);
      assert.equal(w.diplo.embassyStall[2*w.dims.nNations+3],1);
    }
    console.log(mode,actual.events.length,'ordered events and full state matched');
  }
  for(const act of ['embassy_end','embassy-ended','embassy_stall']) assert.ok(acts.has(act),act);
  for(const why of ['goodwill','amicable','war','embargo','decentralized']) assert.ok(recalls.has(why),why);
} finally {
  worker.stdin.end();
  await closed;
}
