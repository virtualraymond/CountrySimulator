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
await import('../../core/stages/politics.js');
const {defiance}=await import('../Tools/views/defiance.mjs');
const {defiant}=await import('../../core/politics/events.js');
const {clsOf}=await import('../../core/politics/laws.js');
const {createRng}=await import('../../core/rng.js');
const {decodeValue}=await import('../../saves/codec.js');
hooks.deregister();

function context(world,tables) {
  const events=[], record=e=>events.push(e);
  return {world,tables,events,rng:createRng(1984),scratch:{},alert:record,reason:record,date:{year:1841,month:0,monthEnd:true}};
}
function setup(w,t,mode) {
  const p=w.politics,nS=w.dims.nStates,nP=t.professions.rows.length;
  const heads=new Float64Array(nS*nP);
  const pin={heads,nP,nS};
  w.week=260;
  w.setup.player=0;
  w.events.capYear=1841;
  w.events.cardsYear.fill(0);
  p.defiantCool.fill(w.week);
  p.bondRefuseUntil[0]=w.week;
  p.cool=[{code:'L03',state:-1,nation:0,until:w.week},
    {code:'L03',state:1,nation:0,until:w.week+1},{code:'L03',state:-1,nation:1,until:w.week+1}];
  w.states.nation.fill(0,0,6);
  w.states.nation[6]=1;
  const index=id=>t.professions.index.get(id);
  for(const [s,a,b,c] of [[0,10,5,85],[1,14.999,0,85.001],[2,0,100,0],[3,25,2,1],[6,30,0,0]]) {
    heads[s*nP+index('operatives')]=a;
    heads[s*nP+index('hands')]=b;
    heads[s*nP+index('farmers')]=c;
  }
  p.strikes=[0,0,4,5,6].map(state=>({state,code:'L01',until:state===5?w.week:w.week+1}));
  if(mode==='blocked') p.defiantCool.fill(w.week+1);
  if(mode==='general') p.cool[0].until++;
  if(mode==='capped') w.events.cardsYear[0]=6;
  if(mode==='auto') {delete w.ai;w.setup.player=1;}
  if(mode==='noWorkers') {p.strikes=[];heads.fill(0);}
  if(mode==='farms') {
    // Exercise classOutput's scalar output reader even on maps using multi-output recipes.
    t.buildings.rows=t.buildings.rows.map(row=>({...row,output:t.goods.rows[0].id}));
    const kind=k=>t.buildings.rows.find(b=>clsOf(t,{type:b.id})===k&&t.goods.index.has(b.output)).id;
    const farm=kind(0),works=kind(2);
    w.markets.price.fill(1);
    w.buildings=[];
    for(const [s,f,x] of [[3,15,0],[2,0,0],[1,4.99,5],[0,5,5],[6,1,0]]) {
      for(const [type,made] of [[farm,f/2],[works,x],[farm,f/2]]) w.buildings.push({type,state:s,acct:{made}});
    }
  }
  return pin;
}
execFileSync('dotnet',['build','-c','Release','--nologo'],{cwd:import.meta.dirname,stdio:'inherit'});
const worker=spawn('dotnet',['bin/Release/net8.0/DefianceChecks.dll',dir],{cwd:import.meta.dirname,stdio:['pipe','pipe','inherit']});
const closed=once(worker,'close');
const lines=createInterface({input:worker.stdout})[Symbol.asyncIterator]();

async function drive(g,map) {
  let step=g.next();
  while(!step.done) {
    const {packet,phase}=step.value;
    assert.ok(['defiance'].includes(phase));
    worker.stdin.write(JSON.stringify({...packet,map,phase})+'\n');
    step=g.next(JSON.parse((await lines.next()).value));
  }
  return step.value;
}


try {
  const map='aurelith';
  const tables=JSON.parse(read(map+'.runtime.json'));
  for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const opening=decodeValue(JSON.parse(gunzipSync(read(map+'.opening.gz'))).state);
  for(const mode of ['all','reverse','blocked','general','capped','auto','noWorkers','farms']) {
    const w=structuredClone(opening);
    const pin=setup(w,tables,mode);
    const actual=context(w,tables), expected=context(structuredClone(w),tables);
    const groups=mode==='farms'?[4]:mode==='reverse'?[1,0,3]:[0,1,2,3,4,5,6,7,3];
    for(const g of groups) {
      defiant(expected,pin,0,g);
      await drive(defiance(actual,pin,0,g),map);
      assert.deepEqual(actual.events,expected.events);
      assert.deepEqual(actual.rng.getState(),expected.rng.getState());
      assert.deepEqual(w.politics,expected.world.politics);
      assert.deepEqual(w.events,expected.world.events);
    }
    assert.deepEqual(w,expected.world);
    if(mode==='all') {
      assert.equal(actual.events.find(e=>e.act==='L03').amount,4);
      assert.equal(w.events.cards.filter(c=>c.event==='P5_PETITION').length,5);
    }
    if(mode==='general') {
      assert.ok(!actual.events.some(e=>e.act==='L03'));
      assert.equal(w.politics.strikes.filter(s=>s.code==='L03').length,3);
    }
    if(mode==='blocked') assert.deepEqual(actual.rng.getState().streams,{});
    if(mode==='farms') {
      for(const s of [0,1,2,3]) assert.equal(w.politics.unrest[s]!==opening.politics.unrest[s],s===0||s===3);
    }
    console.log(mode,groups.length,'actions matched, including RNG and event order');
  }
} finally {
  worker.stdin.end();
  await closed;
}
