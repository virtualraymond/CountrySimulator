import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { N_TAX,N_LINE,LINE,TAX } from '../../core/fiscal/consts.js';
import { L,NLG,NG } from '../../core/politics/consts.js';
import { quarterOf } from '../../core/fiscal/taxes.js';

const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const source=new URL('../../core/ai/treasury.js',import.meta.url), test=source.href+'?orders-test';
const view=pathToFileURL(resolve(content,'Runtime/views/budget-desk.mjs')).href;
await import('../../core/stages/politics.js');
await import(pathToFileURL(resolve(content,'Runtime/core/stages/politics.js')));
// Hold player eligibility and institution room constant on both sides of the desk.
const registry=`
  export const INSTITUTIONS=['schools','workplace'].map((id,i)=>({id,cmd:'invest_'+id,
    range:w=>[0,w.room?4:0],level:w=>2-i,score:10}));
  export const bureauOf=w=>({produced:100,used:w.cut?120:80});
  export const levelCost=()=>15;
  export const campaignOpen=ctx=>({ok:!ctx.world.blocked});
  export const retryWeek=()=>0;
`;
const hook=registerHooks({
  resolve(spec,ctx,next) {
    if ([view,test].includes(ctx.parentURL) && /politics\/(laws|bureaucracy)\.js$/.test(spec))
      return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(registry)};
    return next(spec,ctx);
  },
  load(url,ctx,next) {
    if (url!==test) return next(url,ctx);
    return {format:'module',shortCircuit:true,source:readFileSync(source,'utf8')+'\nexport {orders};'};
  }
});
const {trackBases,orders}=await import(test);
const {trackBudget,budgetOrders}=await import(view);
hook.deregister();

function dotnet(args,input) {
  const r=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:32*1024*1024});
  if (r.error) throw r.error;
  if (r.status) throw Error(r.stdout+r.stderr);
  return r.stdout.trim();
}

const n=1, d={lag:4}, ids=['tea','sugar','grain'];
const tables={nations:{rows:[{id:'one'},{id:'two'}]},goods:{rows:ids.map(id=>({id})),index:new Map(ids.map((id,i)=>[id,i]))}};
function fixture(mode) {
  const a={lastTax:[-100,-100],lastStep:[-100,-100],lastGuaranteeNote:[-100,-100],
    surplusWeeks:[0,0],shortWeeks:[0,0],recent:[[],[]]};
  const nat={tariffLevel:[0,0],publicSpending:[1,1],outputYear:[0,1000],debt:[0,0],revenueYear:[0,500]};
  const F={on:new Uint8Array(10),rate:new Float64Array(10),band:new Float64Array(6),
    level:new Float64Array(2*N_LINE).fill(1),need:new Float64Array(2*N_LINE),forced:new Uint8Array(2),
    revTotal:new Float64Array(12),lastQ:new Int32Array(10).fill(-1),testTech:new Uint8Array(10).fill(1),
    collect:[1,.75,.91],duty:new Float64Array(6)};
  const P={campaign:[null,null],law:new Uint8Array(2*NLG),clout:new Float64Array(2*NG).fill(1/NG)};
  const w={week:55,startYear:1836,dims:{nNations:2,nGoods:3},ai:a,fiscal:F,politics:P,nations:nat,
    flows:{},states:{nation:[0,1,1]},diplo:{union:[-1,-1]}};
  const date={monthEnd:mode.startsWith('track')};
  const band={S:15,hi:300,cash:600,st:0};
  const handlers=Object.fromEntries(['set_tax','set_tax_on','set_duty','nudge','set_spending','setTariff',
    'startCampaign','repay_now','setTariffLevel','invest_schools','invest_workplace'].map(k=>[k,true]));
  const events=[];
  const observe=e=>events.push([e,a.lastTax[n],a.lastStep[n],a.lastGuaranteeNote[n],a.surplusWeeks[n]]);
  const ctx={world:w,tables,date,handlers,issue:observe,reason:observe};
  F.revTotal.set([75,30,2,5,1,3],6);
  F.band[5]=.05;
  const set=(t,rate)=>{F.on[N_TAX+t]=1; F.rate[N_TAX+t]=rate;};
  if (mode.startsWith('track')) {
    set(TAX.HEAD,.65); set(TAX.LAND,0); set(TAX.PROFIT,.12); set(TAX.INCOME,0);
    if (mode!=='trackFirst') {
      a.taxBaseE=new Float64Array(10).fill(.3); a.taxBaseOk=new Uint8Array(10).fill(1);
      a.otherE=new Float64Array(2).fill(.5); a.otherOk=new Uint8Array(2).fill(1);
      a.taxSeen=new Float64Array(12).fill(1.25); a.taxSeenWeek=new Int32Array([0,mode==='trackSame'?55:51]);
      if (mode==='trackNew') { a.taxBaseOk.fill(0); a.otherOk.fill(0); }
    }
  }
  if (mode.startsWith('sur')) {
    a.surplusWeeks[n]=13; band.st=2;
    if (mode==='surRepay') nat.debt[n]=800;
    if (mode==='surHated') { set(0,.8); set(1,.65); }
    if (mode==='surHighest') { set(0,.8); set(1,.75); P.clout.fill(0); }
    if (mode==='surLine') {
      for (const i of [1,2,6]) { F.level[N_LINE+i]=.3; F.need[N_LINE+i]=i; }
    }
    if (mode==='surBureau') w.room=true;
    if (mode==='surDuty') { set(2,0); F.duty.set([.12,.12,0],3); }
    if (mode==='surOff') set(4,0);
    if (mode==='surLicence') F.nudges=[4,3,6].map(id=>({kind:'licence',nation:n,id}));
    if (mode.startsWith('surTariff')) {
      nat.tariffLevel[n]=P.law[NLG+L.TARIFF]=2;
      if (mode.endsWith('Blocked')) w.blocked=true;
      if (mode.endsWith('Member')) w.diplo.union[n]=0;
    }
  }
  if (mode.startsWith('def')) {
    band.st=-1; a.shortWeeks[n]=4;
    set(0,.6); set(1,.55);
    if (mode==='defCut') { F.on.fill(0); w.cut=w.room=true; }
    if (mode==='defClosed') nat.revenueYear[n]=800;
    if (mode==='defLocked') F.lastQ.fill(quarterOf(w,w.week+1));
    if (mode==='defNoTax') delete handlers.set_tax;
    if (mode==='defFreeze') { band.st=-2; set(0,1.40); set(1,.95); }
    if (mode==='defNote' || mode==='defSubsidy') F.need[N_LINE+LINE.FOOD_GUARANTEE]=4;
    if (mode==='defSubsidy') {
      F.need[N_LINE+LINE.EXPORT_SUBSIDY]=1; nat.tariffLevel[n]=2;
      nat.tariffExp=[0,0,0,-2,-3,0]; nat.tariffImp=[0,0,0,0,0,-2];
      w.trade={book:{year:[0,0,0,15,80,0,0,0,200,0,0,0]}};
    }
  }
  if (mode==='floor') { set(0,.25); set(1,.171); }
  if (mode==='recovery') { set(0,1.45); set(3,.20); nat.revenueYear[n]=999; }
  if (mode==='guard') { set(0,1.39); nat.debt[n]=700; }
  if (mode.startsWith('adopt')) {
    band.st=-1;
    if (mode==='adoptIncome') F.testTech[N_TAX+3]=0;
    if (mode==='adoptCampaign') P.campaign[n]={};
    if (mode==='adoptLow') F.collect[1]=0;
  }
  return {ctx,events,band,options:[true,mode==='surTariffDirect',mode==='surTariffOff']};
}

const modes=['trackFirst','trackNew','trackSame','trackSmooth','surRepay','surHated','surLine','surHighest','surBureau',
  'surDuty','surOff','surLicence','surTariff','surTariffDirect','surTariffOff','surTariffMember','surTariffBlocked',
  'defCut','defClosed','defLocked','defNoTax','defFreeze','defNote','defSubsidy','floor','recovery','guard',
  'adopt','adoptIncome','adoptCampaign','adoptLow'];
dotnet(['build','-c','Release']);
const tests=modes.map(mode=>{
  const f=fixture(mode), expected=fixture(mode);
  trackBases(expected.ctx.world,n,expected.ctx.date.monthEnd);
  orders(expected.ctx,n,d,expected.band,...expected.options);
  function* native() {
    yield* trackBudget(f.ctx,n);
    yield* budgetOrders(f.ctx,n,d,f.band,...f.options);
  }
  const gen=native();
  return {mode,f,expected,gen,next:gen.next()};
});
for (let stage=0;stage<10;stage++) {
  const current=tests.filter(t=>!t.next.done);
  if (!current.length) break;
  const input=current.map(t=>{
    assert.equal(t.next.value.phase,'budgetDesk');
    return JSON.stringify(t.next.value.packet);
  }).join('\n');
  const results=dotnet(['bin/Release/net8.0/BudgetDeskChecks.dll'],input).split(/\r?\n/);
  assert.equal(results.length,current.length);
  current.forEach((t,i)=>{t.next=t.gen.next(JSON.parse(results[i]));});
}
let commands=0;
const acts=new Set();
for (const {mode,f,expected,next} of tests) {
  assert.ok(next.done,mode);
  assert.deepEqual(f.events,expected.events,mode);
  assert.deepEqual(f.ctx.world,expected.ctx.world,mode);
  for (const [e] of f.events) if (e.src==='ai') commands++; else acts.add(e.act);
}
console.log('BudgetDeskChecks:',tests.length,'fixtures,',commands,'commands and',Array.from(acts).join(', '),'matched.');
