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
  load(url,ctx,next) {
    const result=next(url,ctx);
    if(url.endsWith('/core/finance/investment.js'))
      return {...result,source:result.source+'\nexport {fundSwitch,cheapestRate,foreignOk};'};
    return result;
  },
  resolve(spec,ctx,next) {
    if(ctx.parentURL?.startsWith(views.href)&&spec.startsWith('../core/')) return next('../../'+spec,ctx);
    return next(spec,ctx);
  },
});
await import('../../core/stages/politics.js');
const {fundSwitch,cheapestRate}=await import('../../core/finance/investment.js');
const {switchFunding}=await import('../Tools/views/switch-funding.mjs');
const {decodeValue}=await import('../../saves/codec.js');
hooks.deregister();

function context(world,tables) {
  const events=[], record=e=>events.push(e);
  return {world,tables,events,scratch:{prod:true},alert:record,reason:record,date:{year:1841,month:0,monthEnd:true}};
}
const tables=JSON.parse(read('aurelith.runtime.json'));
for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
const opening=decodeValue(JSON.parse(gunzipSync(read('aurelith.opening.gz'))).state);
function fixture(mode) {
  const w=structuredClone(opening), ctx=context(w,tables);
  const {nations:N,banks:B,credit:C}=w;
  w.week=91;
  w.states.nation[0]=0;
  N.ownersCash.fill(1000);
  N.par.fill(1);N.par[1]=2;N.par[2]=.5;
  N.banking.fill(0);
  B.room.fill(10000);B.conf.fill(60);B.loans.fill(10000);B.foreign.fill(0);
  B.freezeUntil.fill(w.week);
  C.controls.fill(0);C.foreignLimit.fill(.2);
  const tech=tables.techs.index.get('T-43');
  for(const m of [0,1,2]) N.tech[m*tables.techs.rows.length+tech]=1;
  const owner=mode==='owner'||mode==='rejectOwner'?1:0;
  if(mode==='loan'||mode==='eps'||mode==='noRoom'||mode==='partial'||mode==='siteReject') N.banking[0]=2;
  if(['abroad','tie','limit','frozen','controls'].includes(mode)) {
    N.banking[1]=2;
    w.central.on.fill(0);
    if(mode==='tie'||mode==='abroad') N.banking[2]=2;
    if(mode==='abroad'){w.central.on[1]=1;w.central.rate[1]=.2;}
    if(mode==='limit') C.foreignLimit[1]=.001;
    if(mode==='frozen') B.freezeUntil[1]=w.week+1;
    if(mode==='controls') C.controls[0]=1;
  }
  let budget=mode==='equity'||mode==='owner'?150:mode==='eps'?100-5e-10:mode==='loan'?-1:40;
  const roomLeft=B.room.slice();
  if(mode==='noRoom') roomLeft[0]=59.999999;
  if(mode==='siteReject') B.room[0]=0;
  if(mode==='partial') roomLeft[0]=60;
  const queue=[];
  function candidate(cost) {
    const b=w.buildings.push({state:0,type:'farm',capacity:2.125,method:'old',ramp:{},retool:3})-1;
    queue.push({b,sw:true,alt:{id:'new'},gain:22.52,lost:2,k:.125,levels:2.125,
      ret:cost ? .25 : Infinity,bill:[{id:'timber',q:2},{id:'iron',q:2.5},{id:'timber',q:2.125}],equipVal:cost});
  }
  if(mode==='free') for(let i=0;i<6;i++) candidate(0);
  else if(mode==='partial') {candidate(0);candidate(100);candidate(100);candidate(0);}
  else candidate(100);
  const options=()=>({budget,roomLeft,queue,conf:60,
    unf(cost){ctx.events.push(['unfunded',cost]);},
    set(v){budget=v;ctx.events.push(['budget',v]);}});
  return {ctx,owner,queue,options};
}
execFileSync('dotnet',['build','-c','Release','--nologo'],{cwd:import.meta.dirname,stdio:'inherit'});
const worker=spawn('dotnet',['bin/Release/net8.0/SwitchFundingChecks.dll',dir],{cwd:import.meta.dirname,stdio:['pipe','pipe','inherit']});
const closed=once(worker,'close');
const lines=createInterface({input:worker.stdout})[Symbol.asyncIterator]();

async function drive(g) {
  let step=g.next();
  while(!step.done) {
    const {packet,phase}=step.value;
    assert.ok(['switchFunding'].includes(phase));
    requests++;
    worker.stdin.write(JSON.stringify(packet)+'\n');
    step=g.next(JSON.parse((await lines.next()).value));
  }
  return step.value;
}


let requests=0;
try {
  for(const mode of ['free','equity','loan','eps','partial','noRoom','owner','rejectOwner','abroad','tie','limit','frozen','controls','siteReject']) {
    const a=fixture(mode), b=fixture(mode);
    const calls=[];
    const rate=(ctx,n)=>{calls.push([ctx.world.sites.length,n]);return cheapestRate(ctx,n);};
    const outcomes=[];
    requests=0;
    while(a.queue.length) {
      const it=a.queue.shift(), original=b.queue.shift();
      const expected=fundSwitch(b.ctx,b.owner,original,b.options());
      const actual=await drive(switchFunding(a.ctx,a.owner,it,rate,a.options()));
      assert.equal(actual,expected);
      assert.deepEqual(a.ctx.events,b.ctx.events);
      assert.deepEqual(a.ctx.scratch,b.ctx.scratch);
      assert.deepEqual(a.options().roomLeft,b.options().roomLeft);
      assert.equal(a.options().budget,b.options().budget);
      outcomes.push(actual);
    }
    assert.deepEqual(a.ctx.world,b.ctx.world);
    assert.equal(calls.length,outcomes.filter(x=>x==='paid_switch').length);
    if(mode==='free') assert.equal(requests,1);
    if(mode==='tie'||mode==='abroad') assert.equal(a.ctx.world.credit.loans.at(-1).bank,mode==='tie'?1:2);
    if(mode==='partial') assert.deepEqual(outcomes,['free_switch','paid_switch','switch_unfunded','free_switch']);
    if(['noRoom','rejectOwner','limit','frozen','controls'].includes(mode)) assert.equal(outcomes[0],'switch_unfunded');
    console.log(mode,outcomes.join(','),'state and callbacks matched');
  }
} finally {
  worker.stdin.end();
  await closed;
}
