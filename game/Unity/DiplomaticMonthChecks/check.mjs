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
const {monthEnd,initDiplo}=await import('../../core/politics/diplomacy.js');
const {decodeValue}=await import('../../saves/codec.js');
const {capitalState}=await import('../../core/politics/campaigns.js');
hooks.deregister();

function context(world,tables) {
  const events=[], record=e=>events.push(e);
  return {world,tables,events,scratch:{},alert:record,reason:record,date:{year:1841,month:0,monthEnd:true}};
}
function setup(w,t,mode) {
  if(!w.diplo) initDiplo(w,t);
  if(mode==='opening') return;
  const d=w.diplo, N=w.nations, nn=w.dims.nNations, ng=w.dims.nGoods;
  w.week=260;
  w.setup.player=2;
  w.politics.eventsOff=mode==='silent'?1:0;
  w.ai??={};
  d.tariffMonth.fill(1234);
  N.par.fill(.95);N.par[0]=2.5;N.par[1]=2.25;
  N.outputYear.fill(200);
  N.outputYear[nn-1]=1e6;
  N.tariffLevel.fill(2); N.tariffImp.fill(1);
  d.prevTariff.fill(2);
  d.prevTariff[0]=1;d.prevTariff[3]=0;
  d.prevProtect[1]=t.goods.rows[1].id;
  N.tariffImp[ng]=3;N.tariffImp[ng+1]=2;
  N.tariffImp[ng*2+3]=-2;
  d.rel.fill(-47.125);
  d.rel[3*nn+4]=d.rel[4*nn+3]=12;
  d.agree.fill(0);d.ally.fill(0);
  d.agree[1]=d.agree[nn]=1;
  d.agree[2]=d.agree[nn*2]=2;
  d.pact[2]=d.pact[nn*2]=1;
  d.ally[1]=1;d.ally[nn]=1;
  d.ally[4]=d.ally[4*nn]=2;
  d.ally[3*nn+4]=1;
  d.strained[3*nn+4]=1;
  d.ally[2*nn+5]=1;
  d.commissions=[{debtor:1,creditor:2,until:260},{debtor:4,creditor:1,until:261}];
  d.memory=[{a:0,b:1,start:169,fade:104,value:-23.25},{a:1,b:0,start:164,fade:104,value:8.375},
    {a:4,b:0,start:160,fade:100,value:150},{a:7,b:6,start:157,fade:400,value:-300}];
  w.trade.overrides=[{nation:d.ids[0],target:d.ids[5],kind:'embargo',until:300},
    {nation:d.ids[3],target:d.ids[1],kind:'embargo',until:260}];
  d.lendPrev.fill(1);d.lendPrev[3*nn+4]=0;
  d.embassy[3]=d.embassy[4]=d.embassy[5]=d.embassy[6]=1;
  d.goodwill[3]=49.81;d.embassyFrom[4]=259;
  d.embassy[1*nn+4]=1;d.embassy[2*nn+3]=1;
  N.treasury[0]=1000000;N.treasury[1]=0;
  w.politics.weekOutput.fill(10000);
  w.banks.controls??=new Uint8Array(nn);
  w.banks.controls[0]=1;
  w.credit.defaults=[{nation:0,week:260,kind:'partial'},{nation:1,week:260,kind:'full'}];
  d.defaultsSeen=0;
  w.credit.bonds=[{issuer:0,holder:2,holderType:'bank',face:540},
    {issuer:0,holder:3,holderType:'bank',face:0},{issuer:0,holder:7,holderType:'foreign',face:300}];
  w.credit.loans=[{bank:4,bType:4,bId:0},{bank:2,bType:4,bId:0},{bank:3,bType:4,bId:1}];
  const y=w.trade.book.year;
  y.fill(0);
  const sale=(a,b,g,v)=>{y[(a*nn+b)*ng+g]=v;};
  sale(0,1,3,8000);sale(0,1,4,8000);sale(0,2,2,123);
  sale(1,0,0,750);sale(1,4,0,850);sale(4,1,1,1100);
  sale(3,5,1,10);sale(4,5,1,90);
  sale(1,7,0,755.123);sale(4,7,2,0.3);sale(4,7,3,9.7);
  d.wars=[{a:4,b:6,rounds:1,lastA:232,lastB:249,good:3},{a:3,b:2,rounds:1,lastA:229,lastB:25,good:1}];
  d.warPts=[{importer:6,exporter:4,good:1}];
  if(mode==='claims') {
    const cap=capitalState(w,t,1);
    const s=w.states.nation.findIndex((n,i)=>n===1&&i!==cap);
    assert.ok(s>=0);
    N.outputYear[0]=1000000;
    d.claims=[{state:s,claimant:0},{state:s,claimant:0},{state:s,claimant:4}];
    w.credit.loans=[];
  }
  if(mode==='free') {
    N.tariffLevel.fill(0);
    d.rel[2]=30;d.rel[2*nn]=30;
    N.outputYear.fill(0);
    delete w.trade.book;delete d.embassy;delete d.goodwill;
    delete w.banks.controls;
  }
  if(mode==='auto') delete w.ai;
}
execFileSync('dotnet',['build','-c','Release','--nologo'],{cwd:import.meta.dirname,stdio:'inherit'});
const worker=spawn('dotnet',['bin/Release/net8.0/DiplomaticMonthChecks.dll',dir],{cwd:import.meta.dirname,stdio:['pipe','pipe','inherit']});
const closed=once(worker,'close');
const lines=createInterface({input:worker.stdout})[Symbol.asyncIterator]();

async function drive(g,map) {
  let step=g.next();
  while(!step.done) {
    const {packet,phase}=step.value;
    assert.ok(['diplomaticMonth'].includes(phase));
    worker.stdin.write(JSON.stringify({...packet,map,phase})+'\n');
    step=g.next(JSON.parse((await lines.next()).value));
  }
  return step.value;
}


try {
  const acts=new Set();
  for(const map of ['aurelith','earth','test5']) {
    const tables=JSON.parse(read(map+'.runtime.json'));
    for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
    const {state}=JSON.parse(gunzipSync(read(map+'.opening.gz')));
    const keys=['dims','week','states','diplo','nations','politics','ai','setup','events','banks','credit'];
    const opening=map==='aurelith'?decodeValue(state):decodeValue(Object.fromEntries(keys.filter(k=>k in state).map(k=>[k,state[k]])));
    for(const mode of map==='aurelith'?['opening','war','silent','free','auto','claims']:['opening']) {
      const w=structuredClone(opening);
      setup(w,tables,mode);
      const actual=context(w,tables), expected=context(structuredClone(w),tables);
      const weeks=mode==='silent'?4:5;
      monthEnd(expected,weeks);
      await drive(diplomaticMonth(actual,weeks),map);
      assert.deepEqual(actual.events,expected.events);
      assert.deepEqual(w.diplo,expected.world.diplo);
      assert.deepEqual(w,expected.world);
      for(const e of actual.events) acts.add(e.act??e.kind);
      if(mode==='war') {
        assert.equal(w.diplo.hegemon,0);
        assert.ok(w.events.cards.some(c=>c.event==='T03'));
        assert.ok(w.events.cards.some(c=>c.event==='P5_DEFAULT'));
      }
      if(mode==='silent') assert.ok(!w.events.cards.some(c=>c.event==='T03'));
      console.log(map,mode,actual.events.length,'ordered diplomatic events and full state matched');
    }
  }
  for(const act of ['war_start','war_round','lapse','agreement-strained','embassy_end','embassy_stall','claim','transfer','lend_open','lend_closed'])
    assert.ok(acts.has(act),act);
} finally {
  worker.stdin.end();
  await closed;
}
