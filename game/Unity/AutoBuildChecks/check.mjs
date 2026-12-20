import assert from 'node:assert/strict';
import { execFileSync,spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { fillGovernment } from '../../core/ai/works.js';
import { watchBuilds } from '../../core/finance/buildAudit.js';
import { CONSTRUCTION } from '../../core/finance/construction.js';

const root=new URL('../../core/',import.meta.url).href;
const native=readFileSync(new URL('../Tools/views/auto-build.mjs',import.meta.url),'utf8').replaceAll("from '../core/","from '"+root);
const browser=readFileSync(new URL('../../core/ai/works.js',import.meta.url),'utf8').replaceAll("from '../","from '"+root).replaceAll("from './","from '"+root+'ai/');
const load=source=>import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const {fillGovernmentNative}=await load(native);
const cwd=import.meta.dirname;
const dir=resolve(process.argv[2]??resolve(cwd,'../Assets/StreamingAssets/Ledger'));
const read=name=>readFileSync(resolve(dir,name));
execFileSync('dotnet',['build','-c','Release','--nologo','-p:NuGetAudit=false'],{cwd,stdio:'inherit'});
const proc=spawn('dotnet',['bin/Release/net8.0/AutoBuildChecks.dll'],{cwd,stdio:['pipe','pipe','inherit']});
const closed=once(proc,'close');
const reader=createInterface({input:proc.stdout})[Symbol.asyncIterator]();
let calls=0,accepted=0,rejected=0;
async function check(a,b,n,reference=fillGovernment,planner=fillGovernmentNative) {
  reference(b,n);
  const gen=planner(a,n);
  let step=gen.next(),loops=0;
  while(!step.done) {
    assert.equal(step.value.phase,'autoBuild');
    assert(++loops<500);
    const packet=step.value.packet;
    if(packet.mode==='accept')accepted++;
    if(packet.mode==='reject')rejected++;
    proc.stdin.write(JSON.stringify(packet)+'\n');
    const line=await reader.next();
    assert(!line.done);
    step=gen.next(JSON.parse(line.value));
  }
  assert.deepStrictEqual(a.world.sites,b.world.sites);
  assert.deepStrictEqual(a.world.fiscal.stateStarted,b.world.fiscal.stateStarted);
  assert.deepStrictEqual(a.world.ai.recent,b.world.ai.recent);
  assert.deepStrictEqual(a.events,b.events);
  assert.deepStrictEqual(a.audit,b.audit);
  if(a.options)for(const [i,c] of a.options.entries()){
    assert.deepStrictEqual(c.place,b.options[i].place);
    assert.deepStrictEqual(c.perUnit,b.options[i].perUnit);
  }
  calls++;
}

// Feed both loops the same changing investment forecasts. Keep the real
// capacity check, household eligibility rules, price calculations and reasons.
function fixture(source) {
  return source.replace(/candidates\(ctx,\s*n,\s*n,\s*audit\)/g,'ctx.options')
    .replace(/buildAudit\(ctx,\s*n,\s*'auto'\)/g,'ctx.recorder')
    .replace(/(?:stateBuild\.)?check\(ctx,\s*n,\s*args\)/g,'ctx.check(args)')
    .replace(/(?:stateBuild\.)?startOrder\(ctx,\s*n,\s*/g,'ctx.start(');
}
const custom=(await load(fixture(native))).fillGovernmentNative;
const original=(await load(fixture(browser))).fillGovernment;
try {
  for(const {id} of JSON.parse(read('catalog.json'))) {
    const tables=JSON.parse(read(id+'.runtime.json'));
    for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
    const opening=JSON.parse(gunzipSync(read(id+'.opening.gz'))).state;
    function context() {
      const world=decodeValue(opening),events=[];
      const b=world.buildings.find(b=>b.type===CONSTRUCTION&&!b.closed);
      const n=b?world.states.nation[b.state]:0;
      world.ai.autoBuild=new Uint8Array(world.dims.nNations).fill(1);
      world.setup.player=n;
      world.nations.treasury[n]=1e12;
      return {n,world,tables,scratch:{},events,reason:r=>events.push(r),audit:watchBuilds(world)};
    }
    const a=context(),b=context(),before=a.world.sites.length;
    await check(a,b,a.n);
    console.log(id,'actual opening orders',a.world.sites.length-before);
    if(id!=='aurelith')continue;
    function shared(kind) {
      const ctx=context(),{world:w,n,events}=ctx, s=w.states.nation.indexOf(n);
      if(kind==='paused')w.fiscal.worksPaused=new Uint8Array(w.dims.nNations).fill(1);
      if(kind==='forced')w.fiscal.forced[n]=1;
      if(kind==='short')w.nations.treasury[n]=-200;
      if(kind==='manual')w.ai.autoBuild[n]=0;
      const types=['blocked','winner','tie','other','moth','weak','idle','low','rail','fraction','away'];
      const options=ctx.options=types.map((type,i)=>{
        const state=type==='away'?s+1:s;
        const rate=type==='blocked'?.8:i<3?.5:.3;
        const staff={prof:i%2,perCap:3,free:kind==='labour'?4:12,pool:kind==='labour'?3:8};
        const c={state,type,whole:type!=='fraction',keys:new Set([i%3,'a'+(i%2)]),
          perUnit:{ret:rate,hurdle:.1},place:{room:kind==='empty'?0:3,staff,moth:type==='moth',
          employ:{share:type==='idle'?.4:.9,hired:false},own:{ring:true,ret:type==='weak'?.04:rate}}};
        if(type==='rail')c.leg=2;
        if(type==='low')c.perUnit.ret=.09;
        c.reprice=()=>{
          events.push(['reprice',type,staff.free,staff.pool]);
          if(kind==='reprice')c.perUnit.ret-=.24;
          if(kind==='own')c.place.own.ret-=.24;
        };
        return c;
      });
      options.fc={add:(...args)=>events.push(['add',...args])};
      ctx.recorder={record:(c,...args)=>events.push(['audit',c.type,...args]),finish:()=>events.push('finish')};
      ctx.check=args=>args.type==='blocked'||kind==='reject'?'unknown_type':null;
      ctx.start=(q,size)=>{
        events.push(['start',q,size]);
        return w.sites.push({...q,crewWeeks:kind==='small'?40:1,workDone:0})-1;
      };
      return ctx;
    }
    for(const kind of ['manual','paused','forced','short','empty','reject','labour','reprice','own','small','repeat']) {
      const a=shared(kind),b=shared(kind);
      await check(a,b,a.n,original,custom);
    }
  }
  assert(accepted>2 && rejected>2);
  console.log(calls,'planner checks',accepted,'starts',rejected,'rejections');
} finally {
  proc.stdin.end();
  await closed;
}
