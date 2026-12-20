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
      return {...result,source:result.source+'\nexport {sitesNow};'};
    return result;
  },
  resolve(spec,ctx,next) {
    if(ctx.parentURL?.startsWith(views.href)&&spec.startsWith('../core/')) return next('../../'+spec,ctx);
    return next(spec,ctx);
  },
});
await import('../../core/stages/politics.js');
const {sitesNow,recipeMemo}=await import('../../core/finance/investment.js');
const {siteCapacity}=await import('../Tools/views/site-capacity.mjs');
const {labourParams}=await import('../../core/labour/params.js');
const {linesOf}=await import('../../core/labour/market.js');
const {decodeValue}=await import('../../saves/codec.js');
hooks.deregister();

execFileSync('dotnet',['build','-c','Release','--nologo'],{cwd:import.meta.dirname,stdio:'inherit'});
const worker=spawn('dotnet',['bin/Release/net8.0/SiteCapacityChecks.dll',dir],{cwd:import.meta.dirname,stdio:['pipe','pipe','inherit']});
const closed=once(worker,'close');
const lines=createInterface({input:worker.stdout})[Symbol.asyncIterator]();

async function drive(g) {
  let step=g.next();
  while(!step.done) {
    const {packet,phase}=step.value;
    assert.ok(['siteCapacity'].includes(phase));
    worker.stdin.write(JSON.stringify(packet)+'\n');
    step=g.next(JSON.parse((await lines.next()).value));
  }
  return step.value;
}


function localView(w,t,h) {
  const offset=new Int32Array(w.dims.nStates),indices=[];
  let cells=0;
  for(let s=0;s<offset.length;s++) if(w.states.nation[s]===h) {
    offset[s]=cells;
    cells+=t.buildings.rows.length;
  }
  for(const [b,bd] of w.buildings.entries()) if(w.states.nation[bd.state]===h) indices.push(b);
  const sites=w.sites.filter(x=>w.states.nation[x.state]===h);
  return {offset,cells,indices,sites,recipes:{site:x=>({staff:x.staff})}};
}

function scenario(w,t,mode) {
  const ctx={world:w,tables:t,scratch:{}}, LP=labourParams(t), P=LP.nP;
  const h=mode==='empty'?w.dims.nNations:0;
  const states=[];
  for(let s=0;s<w.dims.nStates;s++) if(w.states.nation[s]===h) states.push(s);
  if(mode==='opening'||mode==='empty') {
    const local=localView(w,t,h);
    local.recipes=recipeMemo(w,t);
    return {ctx,h,local};
  }
  const s=states[0], u=states.at(-1);
  assert.ok(s>=0);
  const type=t.buildings.rows[0].id;
  const staff=[{prof:-1,perCap:.125},{prof:LP.op>=0?LP.op:0,perCap:1.5},{prof:-1,perCap:.35}];
  if(LP.sv>=0) staff.push({prof:LP.sv,perCap:2});
  const base={state:s,type,size:2.75,staff};
  w.sites=[base,{...base,size:.375},{...base,type:'unknown',size:1},{...base,state:u,size:6},
    {...base,done:true},{...base,retool:{b:0}},{...base,abandoned:true}];
  const local=localView(w,t,h);
  if(mode==='noLabour') {delete w.labour;return {ctx,h,local};}
  if(!w.households.employed||!w.labour) return {ctx,h,local};
  const active=local.indices.find(b=>{
    const bd=w.buildings[b];
    return !bd.plot&&!bd.closed&&!bd.mothballed&&bd.capacity>0&&linesOf(t,LP,bd).length;
  });
  if(active!=null) {
    const bd=w.buildings[active];
    for(const props of [{plot:true},{mothballed:true},{closed:true},{capacity:0},{moth:1000},
      {moth:1,runPlan:2},{runPlan:.3},{runPlan:0},{emp:null},{runPlan:null}]) {
      const b=w.buildings.push({...bd,capacity:4.25,emp:[.125],...props})-1;
      local.indices.push(b);
    }
  }
  if(mode==='asked'||mode==='sparse') {
    const req=[],got=[];
    for(const b of local.indices) {
      if(b%3===1) continue;
      req[b]=[.125,3,1.4];
      if(b%2) got[b]=[.25,1.5];
    }
    ctx.scratch.emp=mode==='asked'?{req,got}:{req};
  }
  if(!LP.test&&LP.co>=0) {
    const L=w.labour,H=w.households;
    L.plotWage=new Float64Array(w.dims.nStates).fill(.75);
    L.coOwnS=new Float64Array(w.dims.nStates).fill(.125);
    L.crewPeas=new Float64Array(w.dims.nStates).fill(.25);
    if(states.length>2) L.plotWage[states[1]]=0;
    w.pop={on:false};
    if(mode!=='unqualified') w.pop.qualifications=new Float64Array(H.heads.length*P).fill(1.2);
    H.heads.fill(.015);H.employed.fill(.01);H.onPlot=new Float64Array(H.heads.length).fill(.001);
    delete H.startAges;
    H.heads[s*P+LP.co]=300000;
    if(mode==='adults') {
      w.pop.on=true;
      w.pop.n=new Float64Array(H.heads.length*3).fill(.01);
      w.pop.n[(s*P+LP.co)*3+1]=300000;
    }
    if(mode==='ages') H.startAges=new Float64Array(H.heads.length*3).fill(.33);
  }
  return {ctx,h,local};
}

try {
  for(const map of ['aurelith','test5']) {
    const tables=JSON.parse(read(map+'.runtime.json'));
    for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
    const opening=decodeValue(JSON.parse(gunzipSync(read(map+'.opening.gz'))).state);
    for(const mode of ['opening','empty','before','asked','sparse','noLabour','adults','ages','unqualified']) {
      const {ctx,h,local}=scenario(structuredClone(opening),tables,mode);
      const t=tables.buildings.rows.length;
      const expected=sitesNow(ctx,t,h,local);
      const actual=await drive(siteCapacity(ctx,t,h,local));
      assert.deepEqual(actual,expected);
      if(mode!=='opening'&&local.sites.length) assert.equal(actual.liveST.reduce((a,b)=>a+b,0),3);
      if(map==='aurelith'&&['before','asked','adults','ages'].includes(mode)) assert.ok(actual.peasants.some(x=>x>0));
      console.log(map,mode,local.indices.length,'building rows, all capacity columns matched');
    }
  }
} finally {
  worker.stdin.end();
  await closed;
}
