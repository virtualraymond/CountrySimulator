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
const {crisisDesk}=await import('../Tools/views/crisis-desk.mjs');
const {crisis}=await import('../../core/ai/cabinet.js');
const {ensureEnactEvents}=await import('../../core/politics/enactevents.js');
const {decodeValue}=await import('../../saves/codec.js');
const {registerEvent}=await import('../../core/events/cards.js');
await import('../../core/fiscal/events.js');
await import('../../core/progress/triggers.js');
hooks.deregister();

const tables=JSON.parse(read('aurelith.runtime.json'));
for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
const {state}=JSON.parse(gunzipSync(read('aurelith.opening.gz')));
const opening=decodeValue(state);
ensureEnactEvents(tables);
registerEvent('fixture',{choices:[{id:'x',needs:ctx=>{ctx.events.push('gate');return false;}},{id:'y'}],apply:()=>{}});
function context(world,mode) {
  const events=[], date={year:1837,month:1,monthEnd:mode!=='mid'};
  const handlers=mode==='disabled'?{}:{crisisCard:true,suspendGold:true,event_choose:true};
  const record=x=>events.push([x,world.ai.cardDone[0]]);
  return {world,tables,date,events,handlers,issue:record,reason:record};
}

function fixture(mode) {
  const w=structuredClone(opening), N=w.nations, B=w.banks, A=w.ai;
  const d={arch:'granary_crown',C:.15,crisis:'lend_then_suspend'};
  const cards=[];
  w.week=1050;
  w.events.cards=cards;
  w.setup={player:3};
  const card=(event,extra={})=>cards.push({event,id:cards.length+1,nation:0,choice:-1,...extra});
  B.panic[0]=1; w.central.card[0]=0; A.cardDone[0]=0;
  B.deposits[0]=10000; B.capital[0]=130; B.loss12[0]=50;
  N.ownersCash[0]=7; N.treasury[0]=5000;
  N.banking[0]=3; N.standard[0]=2;
  N.tech[tables.techs.index.get('T-38')]=1;
  A.goldRing.set([0,800,1000,0]);
  B.gold[0]=505; w.central.gold[0]=96;
  N.outputYear[0]=100000; N.revenueYear[0]=10000;
  w.fiscal.interestYear[0]=60; N.debt[0]=30000;
  A.band[0]=-2;
  w.credit.defaults=[];
  w.politics.ruling[0]=0;
  if(mode==='idle') { A.cardDone[0]=1; B.panic[0]=0; N.standard[0]=0; return {w,d}; }
  if(mode==='mid') { B.capital[0]=-110; d.arch='counting_house_republic'; }
  if(mode==='answered') { A.cardDone[0]=1; N.standard[0]=0; }
  if(mode==='card') w.central.card[0]=1;
  if(mode==='severe') { B.capital[0]=-5000; N.treasury[0]=0; N.banking[0]=1; d.crisis='fail'; }
  if(mode==='ties') { N.ownersCash[0]=5000; d.crisis='bailout'; }
  if(mode==='preferred') { B.capital[0]=-2; d.crisis='fail'; }
  if(mode==='limit') { N.banking[0]=2; N.debt[0]=69000; }
  if(mode==='over') { N.banking[0]=2; N.debt[0]=69000.1; }
  if(mode==='partial'||mode==='full'||mode==='closed') {
    N.banking[0]=2; N.debt[0]=90000;
    w.credit.defaults.push({nation:0,kind:'partial',week:w.week-(mode==='partial'?520:519)},
      {nation:1,kind:'partial',week:550},{nation:1,kind:'full',week:920});
    if(mode==='closed') w.politics.ruling[0]=1;
  }
  if(mode==='interest') { w.fiscal.interestYear[0]=1501; N.banking[0]=2; }
  if(mode==='not-frozen') { A.band[0]=-1; N.debt[0]=90000; }
  card('M07');card('M09',{stage:'default'});card('M09',{stage:'unavailable'});
  card('P5_DEFAULT',{unit:{debtor:1},week:1000});
  card('P5_DEFAULT',{unit:{debtor:1},week:1070});
  card('fixture');card('fixture',{choice:1});card('fixture',{nation:1});card('unregistered');
  if(mode==='enact') {
    const c={lg:0,target:1,start:1020,mods:[],phase:1,setbacks:0};
    w.politics.campaign[0]=c;
    for(const event of ['EE_coalition_clause','EE_cunning_ballot_game'])
      card(event,{kind:'enactment',unit:{...c,roles:{A:0,B:1}}});
    card('EE_coalition_clause',{kind:'enactment',unit:{...c,start:0}});
  }
  return {w,d};
}

execFileSync('dotnet',['build','-c','Release','--nologo'],{cwd:import.meta.dirname,stdio:'inherit'});
const worker=spawn('dotnet',['bin/Release/net8.0/CrisisDeskChecks.dll',dir],{cwd:import.meta.dirname,stdio:['pipe','pipe','inherit']});
const closed=once(worker,'close');
const lines=createInterface({input:worker.stdout})[Symbol.asyncIterator]();

async function drive(g) {
  let step=g.next();
  while(!step.done) {
    const {packet,phase}=step.value;
    assert.ok(['crisisDesk'].includes(phase));
    worker.stdin.write(JSON.stringify(packet)+'\n');
    step=g.next(JSON.parse((await lines.next()).value));
  }
  return step.value;
}


try {
  const choices=new Set(), panic=new Set();
  for(const mode of ['idle','panic','mid','answered','card','disabled','severe','ties','preferred','limit',
      'over','partial','full','closed','interest','not-frozen','enact']) {
    const {w,d}=fixture(mode);
    const actual=context(w,mode), expected=context(structuredClone(w),mode);
    const units=crisis(expected,0,d);
    assert.equal(await drive(crisisDesk(actual,0,d)),units);
    assert.deepEqual(actual.events,expected.events);
    assert.deepEqual(actual.world.ai,expected.world.ai);
    for(const [e] of actual.events) {
      if(e.kind==='crisisCard') panic.add(e.args.card);
      if(e.kind==='event_choose') choices.add(w.events.cards[e.args.card-1].event+':'+e.args.choice);
    }
    console.log(mode,units,'units and',actual.events.length,'ordered actions matched');
  }
  for(const action of ['fail','bailout','lend']) assert.ok(panic.has(action),action);
  for(const choice of ['M07:A','M07:B','M07:C','M09:reschedule','M09:partial','M09:full','P5_DEFAULT:C','P5_DEFAULT:B','EE_coalition_clause:A'])
    assert.ok(choices.has(choice),choice);
} finally {
  worker.stdin.end();
  await closed;
}
