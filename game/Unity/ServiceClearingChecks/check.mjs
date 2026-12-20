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
const path=new URL('../../core/services.js',import.meta.url);
const views=new URL('../Tools/views/',import.meta.url);
const hooks=registerHooks({
  resolve(spec,ctx,next) {
    if(ctx.parentURL?.startsWith(views.href)&&spec.startsWith('../core/')) return next('../../'+spec,ctx);
    return next(spec,ctx);
  },
  load(url,ctx,next) {
    if(url!==path.href) return next(url,ctx);
    return {format:'module',shortCircuit:true,source:readFileSync(path,'utf8')+'\nexport {noteCpBill};'};
  }
});
const { serviceClearing }=await import('../Tools/views/service-clearing.mjs');
const { clearServices, listServices }=await import(path);
const { Book }=await import('../../core/market/clearing.js');
const { postServiceBuys }=await import('../../core/households.js');
const { decodeValue }=await import('../../saves/codec.js');
const { HOOKS }=await import('../../core/hooks.js');
hooks.deregister();

function fixture(world,tables,loaded) {
  const events=[], book=new Book(), scratch={book,carting:new Float64Array(world.buildings.length)};
  const ctx={world,tables,scratch,events,reason:r=>events.push(r),alert:a=>events.push(a)};
  if(loaded) {
    scratch.carting.fill(0.89);
    postServiceBuys(ctx,book,0,0);
    const list=listServices(tables);
    scratch.hh.qK.forEach((_,i)=>{if(list[i%list.length].id!=='construction') scratch.hh.qK[i]=i%3?1:1e5;});
    world.households.budget.fill(1e4);
    world.households.cash.fill(1e4);
    for(const b of world.buildings) { b.run=1; b.short=true; }
    if(list.some(x=>x.id==='construction')) {
      world.sites=[0,0,world.dims.nStates-1].map((state,i)=>({state,crewWeeks:500,workDone:0,cash:1e6,credit:0,priority:i===1,cpGot:0}));
    }
    if(loaded==='empty') {
      world.states.nation=Int32Array.from(world.states.nation);
      world.states.nation[0]=-1;
      world.sites=[];
      world.buildings=[];
      world.trade.routes=[];
      world.services.price.fill(29);
      world.services.pe.fill(30);
    }
    ctx.observe={
      offers:(_,b)=>events.push(['offers',b.state,b.item,b.pStar,Array.from(b.sGot.subarray(0,b.nSell))]),
      ration:(_,b,n)=>events.push(['ration',b.state,b.item,n,b.buyTotal,b.sellTotal,Array.from(b.bGot.subarray(0,b.nBuy))])
    };
  }
  return ctx;
}
execFileSync('dotnet',['build','-c','Release','--nologo'],{cwd:import.meta.dirname,stdio:'inherit'});
const worker=spawn('dotnet',['bin/Release/net8.0/ServiceClearingChecks.dll',dir],{cwd:import.meta.dirname,stdio:['pipe','pipe','inherit']});
const closed=once(worker,'close');
const lines=createInterface({input:worker.stdout})[Symbol.asyncIterator]();
try {

  for(const id of ['aurelith','test5']) {
    const tables=JSON.parse(read(id+'.runtime.json'));
    for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
    const {state}=JSON.parse(gunzipSync(read(id+'.opening.gz')));
    for(const loaded of [false,'demand','rent-cap','empty']) {
      HOOKS.rentCap=(_,s)=>loaded==='rent-cap' && s%2===0?0.89:0;
      const expected=fixture(decodeValue(structuredClone(state)),tables,loaded);
      const actual=fixture(decodeValue(structuredClone(state)),tables,loaded);
      clearServices(expected,expected.scratch.book);
      const g=serviceClearing(actual,actual.scratch.book);
      let batches=0;
      for(let step=g.next();!step.done;) {
        assert.equal(step.value.phase,'serviceClearing');
        worker.stdin.write(JSON.stringify(step.value.packet)+'\n');
        step=g.next(JSON.parse((await lines.next()).value));
        batches++;
      }
      if(loaded==='demand'&&id==='aurelith') {
        assert.ok(actual.world.sites.some(site=>site.cpPost>0));
        assert.ok(actual.world.services.sold.some(x=>x>0));
      }
      assert.deepEqual(actual.events,expected.events);
      assert.deepEqual(actual.world.services,expected.world.services);
      assert.deepEqual(actual.world,expected.world);
      assert.deepEqual(actual.scratch.carting,expected.scratch.carting);
      assert.deepEqual(actual.scratch.hh,expected.scratch.hh);
      assert.deepEqual(actual.scratch.freightPools,expected.scratch.freightPools);
      console.log(id,loaded||'opening',batches,'batches',actual.events.length,'events matched');
    }
  }
} finally {
  worker.stdin.end();
  await closed;
}
