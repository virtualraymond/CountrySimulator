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
const {tradeDesk}=await import('../Tools/views/trade-desk.mjs');
const {watch,review}=await import('../../core/ai/trade.js');
const {dialsOf}=await import('../../core/ai/personality.js');
const {capitalState,stapleGood}=await import('../../core/ai/util.js');
const {decodeValue}=await import('../../saves/codec.js');
hooks.deregister();

function context(world,tables,mode) {
  const events=[], scratch={}, handlers=mode==='no-handlers'?{}:{override:true,truce:true,setTariffLevel:true};
  return {world,tables,scratch,handlers,events,issue:x=>events.push(x),reason:x=>events.push(x)};
}

function setup(w,t,mode) {
  if(mode==='opening') return;
  const nn=w.dims.nNations, ng=w.dims.nGoods, ns=w.dims.nStates;
  const a=w.ai,N=w.nations,M=w.markets;
  const nid=n=>t.nations.rows[n].id, gid=g=>t.goods.rows[g].id, sid=s=>t.states.rows[s].id;
  w.week=90;
  w.setup={player:2};
  a.isAI.fill(1);a.isAI[2]=0;
  a.bandS.fill(1000);
  N.outputYear=new Float64Array(nn).fill(1000);
  N.outputYear[0]=12000;
  N.revenueYear=new Float64Array(nn).fill(300);
  N.tariffLevel.fill(mode==='free'?0:2);
  N.subsidyWeek=new Float64Array(nn).fill(mode==='capped'?51:50);
  N.tariffImp.fill(1); N.tariffExp.fill(1);
  N.par.fill(1.63);
  const goods=t.goods.index, grain=goods.get('grain'), staple=stapleGood(t,w);
  const cap=capitalState(w,t,0);
  const alt=w.states.nation.findIndex((owner,s)=>owner===0&&s!==cap);
  w.politics={unrest:new Float64Array(ns)};
  w.politics.unrest[alt]=99;
  w.pop={on:true,famState:new Uint8Array(ns)};
  M.hhFill.fill(.45);
  M.band.fill(1); M.price.fill(1);
  a.tw.ceil.fill(3); a.tw.below.fill(7); a.tw.floor.fill(32000);
  a.tw.loss.fill(12); a.gw.low.fill(3); a.gw.ok.fill(7);
  const D=w.diplo={hegemon:1,rel:new Float64Array(nn*nn).fill(-50),wars:[{a:0,b:2,rounds:2},{a:1,b:0,rounds:3}],
    warPts:[{importer:0,exporter:2,good:0},{importer:1,exporter:0,good:0}]};
  D.rel[1]=-40; D.rel[3]=-10;
  if(mode==='famine') w.pop.famState[cap]=1;
  if(mode==='bloc') {
    D.union=new Int16Array(nn).fill(0);
    D.blocs=[{leader:0,members:[0,1,3],principles:{market_unification:3}}];
  }
  w.trade.overrides=[
    {kind:'export_ban',nation:nid(0),good:gid(staple),until:106},
    {kind:'embargo',nation:nid(0),target:nid(3),until:110},
    {kind:'guarantee',nation:nid(0),state:sid(cap),good:gid(staple)},
    {kind:'embargo',nation:nid(0),target:nid(4),until:95},
    {kind:'export_ban',nation:nid(1),good:gid(staple),until:106},
    {kind:'embargo',nation:nid(0),target:nid(6),until:99}
  ];
  M.hhFill[cap*ng+staple]=1-1e-10;
  a.embargoes=[{n:0,target:3},{n:0,target:4},{n:0,target:5}];
  w.trade.exceptions=[{nation:nid(0),good:gid(8)}];
  a.aimed=[{n:0,at:5,good:gid(9),why:'player'},{n:1,at:0,good:gid(4),why:'hegemon'}];
  N.tariffImp[9]=2; N.tariffImp[7]=3; N.tariffExp[8]=-2;
  N.tariffImp[11]=2; N.tariffImpWk[11]=85;
  w.buildings=[{type:'farm',method:'farm.open_fields',state:cap,acct:{profit:-34}}];
  const y=w.trade.book.year;
  y.fill(0);
  function sale(i,e,g,v) {y[(i*nn+e)*ng+g]=v;}
  sale(0,1,grain,5000.125);sale(0,2,grain,5100);
  sale(1,0,grain,1945.25);
  sale(0,2,3,1500); sale(1,2,3,1100);
  sale(0,1,4,400); sale(3,0,8,700);
  if(mode==='aim'||mode==='react'||mode==='no-diplo') {
    a.tw.loss.fill(0);a.tw.floor.fill(0);
    if(mode!=='aim') D.hegemon=-1;
    if(mode==='no-diplo') delete w.diplo;
  }
  if(mode==='free') { a.tw.banWeeks[staple]=25; M.price.fill(1e6); }
  if(mode==='capped') { a.tw.banWeeks[2*ng+staple]=7; M.band.fill(-1); }
  if(['review','step','free'].includes(mode)) M.band[cap*ng+grain]=-1;
  if(mode==='step') { N.tariffImp[grain]=2; N.tariffExp[grain]=-1; }
}

execFileSync('dotnet',['build','-c','Release','--nologo'],{cwd:import.meta.dirname,stdio:'inherit'});
const worker=spawn('dotnet',['bin/Release/net8.0/TradeDeskChecks.dll',dir],{cwd:import.meta.dirname,stdio:['pipe','pipe','inherit']});
const closed=once(worker,'close');
const lines=createInterface({input:worker.stdout})[Symbol.asyncIterator]();

async function drive(g,map) {
  let step=g.next();
  while(!step.done) {
    const {packet,phase}=step.value;
    assert.ok(['tradeDesk'].includes(phase));
    worker.stdin.write(JSON.stringify({...packet,map,phase})+'\n');
    step=g.next(JSON.parse((await lines.next()).value));
  }
  return step.value;
}


try {
  const acts=new Set();
  for(const map of ['aurelith','earth1836']) {
    const tables=JSON.parse(read(map+'.runtime.json'));
    for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
    const {state}=JSON.parse(gunzipSync(read(map+'.opening.gz')));
    const fields=['week','dims','nations','states','markets','setup','buildings','ai','politics','pop','households','diplo'];
    const opening=decodeValue(Object.fromEntries(fields.filter(key=>key in state).map(key=>[key,state[key]])));
    opening.trade={overrides:[],exceptions:[],book:{year:decodeValue(state.trade.book.year)}};
    for(const mode of map==='aurelith'?['opening','review','famine','bloc','free','capped','aim','react','no-diplo','no-handlers','step']:['opening']) {
      const world=structuredClone(opening);
      setup(world,tables,mode);
      const actual=context(world,tables,mode), expected=context(structuredClone(world),tables,mode);
      expected.world.pop?.famState?.fill(0);
      for(let n=0;n<Math.min(4,world.dims.nNations);n++) {
        const d=mode==='opening'?dialsOf(world,tables,n):{arch:'granary_crown',lag:4,K:12,reacts:true};
        for(const [id,fn] of [['trade_watch',watch],['trade_review',review]]) {
          const units=fn(expected,n,d);
          assert.equal(await drive(tradeDesk(actual,n,d,id),map),units);
          stripRetiredReason(expected.events);
          stripRetiredReason(expected.world.ai);
          assert.deepEqual(actual.events,expected.events);
          assert.deepEqual(actual.world.ai,expected.world.ai);
          assert.deepEqual(actual.scratch,expected.scratch);
        }
      }
      for(const event of actual.events) if(event.act) acts.add(event.act);
      if(mode==='aim') assert.ok(actual.world.ai.aimed.some(x=>x.n===0&&x.why==='hegemon'));
      if(mode==='react') assert.ok(actual.world.ai.aimed.some(x=>x.n===0&&x.why==='player'));
      console.log(map,mode,actual.events.length,'commands and reasons matched');
    }
  }
  for(const act of ['protect','drop','subsidise','guarantee','lift_ban','export_ban','embargo','truce']) assert.ok(acts.has(act),act);
} finally {
  worker.stdin.end();
  await closed;
}

// The historical reader stores each explanation in both events and AI history.
function stripRetiredReason(value) {
  if(!value || typeof value!=='object' || ArrayBuffer.isView(value))return;
  if(Array.isArray(value.because))value.because=value.because.filter(reason=>{
    if(reason.factor!=='famine')return true;
    assert.equal(reason.value,0);
    return false;
  });
  for(const child of Object.values(value))stripRetiredReason(child);
}
