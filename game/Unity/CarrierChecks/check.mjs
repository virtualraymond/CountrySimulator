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
const {carrierNeeds}=await import('../Tools/views/carrier-needs.mjs');
const {freightNeeds}=await import('../../core/ai/gaps.js');
const {listServices}=await import('../../core/state.js');
const {recipeOf}=await import('../../core/production.js');
const {HELD}=await import('../../core/trade/legs.js');
const {HOOKS}=await import('../../core/hooks.js');
const {decodeValue}=await import('../../saves/codec.js');
hooks.deregister();

function setup(w,tables,mode) {
  const services=listServices(tables), k=id=>services.findIndex(x=>x.id===id);
  function ask(s,id,v) {w.services.demand[s*services.length+k(id)]=v;}
  if(mode==='opening') return;
  w.services.demand.fill(0);
  for(let s=0;s<w.dims.nStates;s++) {
    ask(s,'haulage',s%2?1100:2.99); ask(s,'shipping',1200+s/5); ask(s,'railfreight',930.99);
  }
  w.legs.portUsed=new Float64Array(w.dims.nStates);
  w.legs.held=new Float64Array(w.dims.nStates*HELD.N);
  if(mode==='busy') return;
  w.buildings=[];
  const type=tables.buildings.index.has('wagonyard')?'wagonyard':'wagons';
  function add(s,type,capacity,moth=0,closed=false,method) {
    w.buildings.push({state:s,type,capacity,moth,closed,method,levels:Math.ceil(capacity)});
  }
  if(mode==='ports') {
    w.services.demand.fill(0);
    for(let s=0;s<w.dims.nStates;s++) {
      if(s%2) w.legs.portUsed[s]=1;
      else w.legs.held[s*HELD.N+HELD.port]=2;
      if(s%4===1) add(s,'port',2.5,.5);
      if(s%4===2) add(s,'port',3.5,3.5);
      if(s%4===3) add(s,'port',3,0,true);
    }
    return;
  }
  if(mode==='threshold') {
    w.services.demand.fill(0);
    for(const [building,id] of [[type,'haulage'],['port','shipping'],['railway','railfreight']]) {
      const per=recipeOf(tables,{type:building}).outputs.find(o=>o.item.kind==='service'&&o.item.idx===k(id))?.perCap;
      if(!(per>0)) continue;
      for(let s=0;s<3;s++) {
        add(s,building,1);
        ask(s,id,per/1.2+(s-1)*1e-10);
      }
    }
    return;
  }
  for(let s=0;s<w.dims.nStates;s++) {
    add(s,type,2.15,.4);
    add(s,type,3.99,0,false,'wagonyard.motor_lorries');
    add(s,'port',2.3,.2,false,'port.modern_port');
    add(s,'railway',2.1,.33,false,'railway.steel_rails');
    add(s,'railway',2,1.2,false,'railway.diesel_trains');
    add(s,'railway',1000,0,true);
    add(s,'port',1,2);
  }
}

execFileSync('dotnet',['build','-c','Release','--nologo'],{cwd:import.meta.dirname,stdio:'inherit'});
const worker=spawn('dotnet',['bin/Release/net8.0/CarrierChecks.dll',dir],{cwd:import.meta.dirname,stdio:['pipe','pipe','inherit']});
const closed=once(worker,'close');
const lines=createInterface({input:worker.stdout})[Symbol.asyncIterator]();

async function drive(g,map) {
  let step=g.next();
  while(!step.done) {
    const {packet,phase}=step.value;
    assert.ok(['carrierNeeds'].includes(phase));
    worker.stdin.write(JSON.stringify({...packet,map,phase})+'\n');
    step=g.next(JSON.parse((await lines.next()).value));
  }
  return step.value;
}


const previous=HOOKS.blocOut;
try {
  const types=new Set();
  for(const map of ['test5','mid12','aurelith','earth','earth1836']) {
    const tables=JSON.parse(read(map+'.runtime.json'));
    for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
    const {state}=JSON.parse(gunzipSync(read(map+'.opening.gz')));
    const keys=['dims','states','nations','services','legs','buildings','diplo'];
    const world=decodeValue(Object.fromEntries(keys.filter(k=>k in state).map(k=>[k,state[k]])));
    const modes=map.startsWith('earth')?['opening','busy']:['opening','busy','ports','threshold','methods'];
    for(const mode of modes) {
      HOOKS.blocOut=mode==='methods'?(_w,_t,b)=>b.state%2===0?1.15:0.87:previous;
      setup(world,tables,mode);
      const ctx={world,tables};
      let count=0;
      for(let n=0;n<world.dims.nNations;n++) {
        const expected=freightNeeds(ctx,n);
        const actual=await drive(carrierNeeds(ctx,n),map);
        assert.deepEqual(actual,expected);
        count+=actual.length;
        for(const need of actual) types.add(need.type);
      }
      if(mode==='ports') assert.equal(count,Array.from(world.states.nation).filter((n,s)=>n>=0&&s%4!==1).length);
      console.log(map,mode,count,'ordered carrier recommendations matched');
    }
  }
  assert.deepEqual([...types].sort(),['port','railway','wagonyard']);
} finally {
  HOOKS.blocOut=previous;
  worker.stdin.end();
  await closed;
}
