import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { createInterface } from 'node:readline';
import { decodeValue } from '../../saves/codec.js';
import * as browser from '../../core/finance/banks.js';

const cwd=import.meta.dirname;
const dir=resolve(process.argv[2] ?? resolve(cwd,'../Assets/StreamingAssets/Ledger'));
const read=name=>readFileSync(resolve(dir,name));
const { loanService }=await import(pathToFileURL(resolve(dir,'Runtime/views/loan-service.mjs')));
const runtime=await import(pathToFileURL(resolve(dir,'Runtime/core/finance/banks.js')));
execFileSync('dotnet',['build','-c','Release','--nologo','-p:NuGetAudit=false'],{cwd,stdio:'inherit'});
const child=spawn('dotnet',['bin/Release/net8.0/LoanServiceChecks.dll'],{cwd,stdio:['pipe','pipe','inherit']});
const replies=createInterface({input:child.stdout})[Symbol.asyncIterator]();

function context(snapshot,tables,api,seed) {
  const world=structuredClone(snapshot), writes=[], restore=[];
  const ctx={world,tables,scratch:{},reason:x=>writes.push(x),alert:x=>writes.push(x)};
  // Install an open record before service to exercise same-week aggregation.
  if (seed) api.newLoan(ctx,{kind:'interbank',bank:1,bType:8,bId:0,principal:12});
  // Trace ordered money, loan and metal changes including callbacks that
  // create new loans while the book is being serviced.
  function watch(obj,key) {
    const original=obj[key];
    obj[key]=new Proxy(original,{
      get(t,p) {const v=t[p]; return typeof v==='function'?v.bind(t):v;},
      set(t,p,v) {writes.push([key,p,typeof v==='object'?structuredClone(v):v]);t[p]=v;return true;}
    });
    restore.push(()=>{if (obj[key]!==original && obj[key].length===original.length) obj[key]=original;});
  }
  for (const k of ['deposits','loans','capital','foreign','gold','silver']) watch(world.banks,k);
  watch(world.flows,'bankOp');
  for (let i=0;i<world.credit.loans.length;i++) watch(world.credit.loans,i);
  return {ctx,writes,finish:()=>{for(const fn of restore) fn();}};
}

async function check(snapshot,tables,seed=false) {
  const a=context(snapshot,tables,browser,seed), b=context(snapshot,tables,runtime,seed);
  browser.service(a.ctx);
  const gen=loanService(b.ctx);
  let step=gen.next(), packets=0;
  while (!step.done) {
    assert.equal(step.value.phase,'loanService');
    child.stdin.write(JSON.stringify(step.value.packet)+'\n');
    const reply=await replies.next();
    assert.ok(!reply.done);
    step=gen.next(JSON.parse(reply.value));
    assert.ok(++packets<100);
  }
  a.finish(); b.finish();
  assert.equal(a.writes.length,b.writes.length);
  for (let i=0;i<a.writes.length;i++) assert.deepEqual(b.writes[i],a.writes[i]);
  assert.deepEqual(b.ctx.scratch,a.ctx.scratch);
  for (const key of Object.keys(a.ctx.world)) assert.deepEqual(b.ctx.world[key],a.ctx.world[key],key);
  return [a.ctx.world.credit.loans.length,a.writes.length];
}

function fixture(opening,metal) {
  const w=structuredClone(opening), loans=[];
  w.week=515;
  w.credit={nextId:1000,loans};
  w.banks.conf.fill(22);
  w.banks.capital.fill(77);
  w.banks.gold.fill(metal);
  w.banks.silver.fill(metal*3.17);
  w.nations.standard[0]=0;
  w.nations.standard[1]=1;
  w.nations.par[0]=.73;
  w.nations.par[1]=1.17;
  w.nations.banking[1]=3;
  w.nations.tech?.fill(1);
  w.nations.ownersCash[0]=12.7;
  w.nations.treasury[1]=8.9;
  w.households.cash[0]=.05;
  w.continent.bullion.silverPrice=.069;
  const state=w.states.nation.findIndex(n=>n===0);
  w.buildings=[{state,cash:17.31,acct:{wages:1.9,inputs:2.38}},{state,cash:-4.7}];
  w.sites=[{cash:0,nation:0,credit:14},{cash:-.1,nation:1,credit:.04}];
  function add(kind,bType,bId,bank,cur,principal,arrears=0,start=0) {
    const id=loans.length;
    loans.push({id,kind,bType,bId,bank,cur,principal,arrears,start,rate:.091,weekly:11,arrWeek:-1});
    return id;
  }
  add('term',1,0,0,0,14,2.13);
  add('overdraft',1,0,0,0,27,1.81);
  add('term',1,1,0,0,19,.001);
  add('term',3,0,0,0,10,.03);
  add('overdraft',5,0,0,0,30);
  add('term',4,1,1,1,51,3);
  add('term',2,0,0,0,38);
  add('term',1,0,1,0,15,.21);
  add('term',1,0,1,0,1e-10);
  w.sites[0].loanId=add('site',6,0,1,0,900);
  w.sites[1].loanId=add('site',6,1,1,1,711);
  add('interbank',8,0,1,1,84,3,510);
  add('interbank',8,1,0,0,75,6,491);
  add('site',6,0,1,0,2);
  add('interbank',8,0,1,0,213,1,0);
  add('interbank',8,1,0,1,1e7,0,0);
  return w;
}

try {
  for (const {id} of JSON.parse(read('catalog.json'))) {
    const tables=JSON.parse(read(id+'.runtime.json'));
    for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
    const w=decodeValue(JSON.parse(gunzipSync(read(id+'.opening.gz'))).state);
    const opening={week:w.week,dims:w.dims,states:{nation:w.states.nation},nations:w.nations,
      banks:w.banks,credit:w.credit,central:w.central,continent:{rate:w.continent.rate,bullion:w.continent.bullion},
      flows:{bankOp:w.flows.bankOp,treasuryOut:w.flows.treasuryOut},households:{cash:w.households.cash},
      buildings:w.buildings.map(b=>({state:b.state,cash:b.cash,acct:b.acct})),sites:w.sites};
    const cases=[await check(opening,tables)];
    for (const m of [1e6,1.22,0]) cases.push(await check(fixture(opening,m),tables,m===1.22));
    const legacy=fixture(opening,.001);
    legacy.flows.bankOp=new Float64Array(legacy.dims.nNations*8);
    legacy.sites[0].loanId=-1;
    legacy.sites[1].loanId=99999;
    legacy.banks.capital[1]=-1;
    legacy.banks.conf[0]=30;
    legacy.nations.standard[0]=2;
    legacy.continent.bullion.silverPrice=.03;
    legacy.credit.loans.push({...legacy.credit.loans[0],id:901,principal:0,arrears:10});
    legacy.credit.loans.push({...legacy.credit.loans[0],id:902,bId:1,principal:1e-9,arrears:0});
    cases.push(await check(legacy,tables,true));
    console.log(id,cases.reduce((n,c)=>n+c[0],0),'loans',cases.reduce((n,c)=>n+c[1],0),'ordered writes');
  }
} finally { child.stdin.end(); }
