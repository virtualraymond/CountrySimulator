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
const {yearDesk}=await import('../Tools/views/year-desk.mjs');
const {year}=await import('../../core/ai/cabinet.js');
const {dialsOf}=await import('../../core/ai/personality.js');
const {lawInfo,lawRow}=await import('../../core/politics/laws.js');
const {NG,NLG}=await import('../../core/politics/consts.js');
const {odds,cabinetVotes}=await import('../../core/politics/campaigns.js');
const {decodeValue}=await import('../../saves/codec.js');
hooks.deregister();

const tables=JSON.parse(read('aurelith.runtime.json'));
for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
const {state}=JSON.parse(gunzipSync(read('aurelith.opening.gz')));
const opening=decodeValue(state), info=lawInfo(tables);

function context(world,mode) {
  const events=[], handlers=mode==='disabled'?{}:{
    startCampaign:true,concede:true,proposeAgreement:true,recallEmbassy:true,improveRelations:true};
  return {world,tables,events,handlers,issue:e=>events.push(e),reason:e=>events.push(e)};
}

// Use real law stances and the live odds calculator to find a cabinet
// where conceding to its largest opponent takes approval past both bars.
function concession(w) {
  const P=w.politics;
  P.cabinet[0]=(1<<NG)-1;
  P.mood.fill(0);
  for(let lg=0;lg<NLG;lg++) for(let target=0;target<info.nSteps[lg];target++) {
    if(P.law[lg]===target) continue;
    const st=cabinetVotes(w,tables,0,lg,target);
    for(let g=0;g<NG;g++) {
      if(st[g]>=0 || !Array.from({length:NLG},(_,j)=>j!==lg&&info.stance[lawRow(info,j,P.law[j])*NG+g]>0).some(Boolean)) continue;
      const neutral=st.findIndex(x=>x===0);
      if(neutral<0) continue;
      const c={lg,target,start:1};
      for(const clout of [.5,.6,.7,.8,.9]) {
        P.clout.fill(0,0,NG);
        P.clout[g]=clout; P.clout[neutral]=1-clout;
        const before=odds(w,tables,0,lg,target,c), after=odds(w,tables,0,lg,target,{...c,conceded:[g]});
        if(before.win<.4 && after.win>.6) return {c,g};
      }
    }
  }
  throw Error('Missing concession fixture');
}

function fixture(mode) {
  const w=structuredClone(opening), P=w.politics, N=w.nations, D=w.diplo, A=w.ai;
  const nn=w.dims.nNations, ng=w.dims.nGoods;
  const d={...dialsOf(w,tables,0),pacts:4,H:22,Hf:1.3,arch:'merchant_admiralty'};
  if(mode==='opening') return {w,d};
  w.week=260;
  w.setup.player=4;
  A.difficulty=2;
  N.tech.fill(1);
  N.tariffLevel.fill(2);
  N.revenueYear[0]=3000;
  N.treasury[0]=1e6;
  N.par[0]=1.1;
  P.weekOutput[0]=10000;
  P.campaignCostMult[0]=0.5;
  P.window.fill(300);
  P.cabinet[0]=(1<<NG)-1;
  P.mood[0]=-1;
  P.clout.fill(.5/(NG-1),0,NG);
  P.clout[0]=.5;
  A.bandLo[0]=150;
  D.hegemon=3;
  D.agree.fill(0);D.rel.fill(0);
  D.rel[1]=40;D.rel[2]=20;D.rel[3]=90;
  D.embassy.fill(0);D.goodwill.fill(0);
  const y=w.trade.book.year;
  y.fill(0);
  function trade(i,e,v) { y[(i*nn+e)*ng]=v; y[(i*nn+e)*ng+1]=v/99; }
  trade(1,0,1000);trade(0,2,1700);trade(0,3,1e6);
  trade(2,4,303);trade(5,4,404);trade(6,4,505);
  trade(0,5,2000);trade(0,6,2000);
  if(mode==='recall'||mode==='disabled') {
    N.treasury[0]=31;
    D.embassy[1]=D.embassy[2]=D.embassy[3]=1;
    D.goodwill[1]=15;D.goodwill[2]=2;D.goodwill[3]=2;
  }
  if(mode==='locks') {
    P.lockUntil=new Int32Array(nn*info.nL).fill(500);
    D.agree[2]=D.agree[2*nn]=1;
    d.pacts=1;
  }
  if(mode==='promise') {
    P.promises=Array.from({length:NLG},(_,lg)=>({nation:0,lg,step:P.law[lg],by:w.week+1}));
    D.agree[1]=D.agree[nn]=1;
    A.difficulty=1;
  }
  if(mode==='normal') A.difficulty=1;
  if(mode==='concede'||mode==='patron'||mode==='prior'||mode==='no-win') {
    const {c,g}=concession(w);
    P.campaign[0]=c;
    if(mode==='patron') c.patron=[g];
    if(mode==='prior') c.conceded=[g];
    if(mode==='no-win') c.setbacks=2;
  }
  if(mode==='tax') P.campaign[0]={lg:'tax:head'};
  if(mode==='bare') { delete w.diplo;delete w.politics; }
  if(mode==='no-law') delete w.politics;
  if(mode==='no-trade') {delete w.trade;delete D.embassy;}
  return {w,d};
}

execFileSync('dotnet',['build','-c','Release','--nologo'],{cwd:import.meta.dirname,stdio:'inherit'});
const worker=spawn('dotnet',['bin/Release/net8.0/YearDeskChecks.dll',dir],{cwd:import.meta.dirname,stdio:['pipe','pipe','inherit']});
const closed=once(worker,'close');
const lines=createInterface({input:worker.stdout})[Symbol.asyncIterator]();

async function drive(g) {
  let step=g.next();
  while(!step.done) {
    const {packet,phase}=step.value;
    assert.ok(['yearDesk'].includes(phase));
    worker.stdin.write(JSON.stringify(packet)+'\n');
    step=g.next(JSON.parse((await lines.next()).value));
  }
  return step.value;
}



try {
  const acts=new Set();
  for(const mode of ['opening','hard','normal','recall','disabled','locks','promise','concede','patron',
    'prior','no-win','tax','bare','no-law','no-trade']) {
    const {w,d}=fixture(mode);
    const actual=context(w,mode), expected=context(structuredClone(w),mode);
    const units=year(expected,0,d);
    assert.equal(await drive(yearDesk(actual,0,d)),units);
    assert.deepEqual(actual.events,expected.events);
    assert.deepEqual(actual.world.ai,expected.world.ai);
    for(const e of actual.events) if(e.act) acts.add(e.act);
    if(mode==='hard'||mode==='normal') assert.equal(actual.events.find(e=>e.kind==='proposeAgreement').args.to,
      tables.nations.rows[mode==='hard'?2:1].id);
    if(mode==='concede') assert.ok(actual.events.some(e=>e.kind==='concede'));
    if(mode==='recall') assert.deepEqual(actual.events.filter(e=>e.kind==='recallEmbassy').map(e=>e.args.to),
      [2,3].map(n=>tables.nations.rows[n].id));
    console.log(mode,units,'units and',actual.events.length,'ordered commands and reasons matched');
  }
  for(const act of ['campaign','concede','pact','embassy','embassy_recall']) assert.ok(acts.has(act),act);
} finally {
  worker.stdin.end();
  await closed;
}
