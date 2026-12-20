import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { makeable, setBudgets } from '../../core/households.js';
import { labourParams } from '../../core/labour/params.js';
import { scratchOf } from '../../core/labour/market.js';
import { decodeValue } from '../../saves/codec.js';

const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {budgetInputs,applyBudgets}=await import(pathToFileURL(resolve(content,'Runtime/views/budgets.mjs')));
const read=name=>readFileSync(resolve(content,name));
function dotnet(args,input) {
  const result=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:128*1024*1024});
  if (result.error) throw result.error;
  if (result.status) throw Error(result.stdout+result.stderr);
  return result.stdout;
}

function fixture(tables,state,mode) {
  const world=decodeValue(state), h=world.households, l=world.labour;
  const reasons=[], ctx={tables,world,scratch:{},reason:r=>reasons.push(r),reasons};
  const lp=labourParams(tables), lab=scratchOf(ctx);
  if (mode==='opening') return ctx;
  if (mode==='ages') {
    if (world.pop) world.pop.on=0;
    h.startAges=Float64Array.from({length:h.heads.length*3},(_,i)=>i%6<3 ? 0 : [.2,.73,.07][i%3]);
    delete world.markets.base;
    delete world.services.pe;
    delete l.pAvg;
    delete h.payPackages;
    world.warm={dissave:false};
  } else {
    world.warm={dissave:{rate:.11,weeks:4}};
    if (world.banks?.phase) world.banks.phase.fill(3);
  }
  l.pins=[];
  if (h.payPackages) h.payPackages.fill(7.5);
  for (const name of ['needSpend','buyG','buyK','payC','payB','payS','rho','wlE']) h[name]?.fill(9);
  for (let g=0;g<h.heads.length;g++) {
    if (g%19===0) h.heads[g]=0;
    h.cash[g]=g%7===1 ? -1 : (g+1)/17;
    h.incomeAcc[g]=g%5===1 ? -2 : (g+1)/13;
    h.wl[g]=g%99+1;
    h.incE[g]=g%4===1 ? 0 : g/17;
    h.lvlNote[g]=g%5;
    h.svcHired[g]=g%4/21;
    lab.svcPaid[g]=g%7/51;
    if (g<16) {
      const group=tables.states.rows[Math.floor(g/lp.nP)].id+':'+lp.ids[g%lp.nP];
      l.pins.push({group,target:7,from:1},{group,target:3,weeks:0},{group,target:g%2?1:99,deep:true,weeks:1});
    }
  }
  for (let s=0;s<lab.coOwn.length;s++) {
    lab.coOwn[s]=s%9/10;
    if (l.plotRev) l.plotRev[s]=s%2 ? 11/17 : -1;
  }
  return ctx;
}

let cases=0,groups=0,reasons=0,cells=0;
function compare(a,b,label) {
  if (ArrayBuffer.isView(b)) {
    assert.equal(a?.constructor,b.constructor,label);
    assert.equal(a.length,b.length,label);
    for (let i=0;i<b.length;i++) if (!Object.is(a[i],b[i])) assert.equal(a[i],b[i],label+'['+i+']');
    cells+=b.length;
  } else assert.deepEqual(a,b,label);
}

dotnet(['build','-c','Release']);
for (const {id,hash} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const {state}=JSON.parse(gunzipSync(read(id+'.opening.gz')));
  assert.equal(state.week,0);
  for (const mode of ['opening','mixed','ages']) {
    const name=id+' '+mode;
    const actual=fixture(tables,state,mode), expected=fixture(tables,state,mode);
    setBudgets(expected);
    const packet=budgetInputs(actual);
    const result=JSON.parse(dotnet(['bin/Release/net8.0/BudgetChecks.dll',content,id,hash],JSON.stringify(packet)));
    applyBudgets(actual,result);
    for (const key of ['households','labour']) {
      const a=actual.world[key], b=expected.world[key];
      assert.deepEqual(Object.keys(a).sort(),Object.keys(b).sort(),name+' '+key);
      for (const field of Object.keys(b)) compare(a[field],b[field],name+' '+key+'.'+field);
    }
    const a=actual.scratch.hh,b=expected.scratch.hh;
    b.can=makeable(expected.world,tables);
    assert.deepEqual(Object.keys(a).sort(),Object.keys(b).sort());
    for (const key of Object.keys(b)) if (key!=='curves') compare(a[key],b[key],name+' hh.'+key);
    assert.deepEqual(Object.keys(a.curves),Object.keys(b.curves),name+' active curves');
    for (const g of Object.keys(b.curves)) {
      assert.deepEqual(Object.keys(a.curves[g]),['curve'],name+' basket '+g);
      compare(a.curves[g].curve,b.curves[g].curve,name+' curve '+g);
    }
    assert.equal(actual.reasons.length,expected.reasons.length,name+' reasons');
    expected.reasons.forEach((r,i)=>compare(actual.reasons[i],r,name+' reason '+i));
    cases++;
    groups+=b.spent.length;
    reasons+=actual.reasons.length;
  }
}
console.log(`BudgetChecks: ${cases} fixtures, ${groups} groups, ${cells} exact cells, ${reasons} ordered reasons passed.`);
