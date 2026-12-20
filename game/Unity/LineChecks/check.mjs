import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { clampLevels, runCaps, payBonus, payRelief } from '../../core/fiscal/budget.js';
import { N_LINE } from '../../core/fiscal/consts.js';

const cwd=import.meta.dirname;
const dir=resolve(process.argv[2] ?? resolve(cwd,'../Assets/StreamingAssets/Ledger'));
const read=name=>readFileSync(resolve(dir,name));
const { budgetLineInputs, applyBudgetLines }=await import(pathToFileURL(resolve(dir,'Runtime/views/budget-lines.mjs')));
execFileSync('dotnet',['build','-c','Release','--nologo','-p:NuGetAudit=false'],{cwd,stdio:'inherit'});

function context(snapshot,tables) {
  const world=structuredClone(snapshot), writes=[], restore=[];
  function watch(obj,key) {
    const v=obj[key];
    if (!v) return;
    obj[key]=new Proxy(v,{
      get(t,p) {const item=t[p];return typeof item==='function'?item.bind(t):item;},
      set(t,p,value) {writes.push([key,p,value]);t[p]=value;return true;}
    });
    restore.push(()=>{obj[key]=v;});
  }
  watch(world.nations,'treasury');
  for (const k of ['cash','incomeAcc']) watch(world.households,k);
  for (const k of ['treasuryOut','spendWeek','wageBase']) watch(world.flows,k);
  for (const k of ['spendTotal','spendMonth']) watch(world.fiscal,k);
  return {world,tables,writes,finish:()=>restore.forEach(f=>f())};
}

function stress(base,legacy) {
  const w=structuredClone(base), f=w.fiscal, N=w.dims.nNations;
  f.level.fill(1.77);
  f.works.fill(1);
  f.pace.fill(.021);
  if (legacy) { delete w.socsec; delete f.lineMonth; delete f.obl4; delete w.research; delete w.households.onPlot; }
  else f.obl4=Float64Array.from({length:N*32},(_,i)=>i%17/29);
  w.credit.bonds=[];
  w.sites=[];
  for (let n=0;n<N;n++) {
    f.forced[n]=n%4===1?1:0;
    w.nations.publicSpending[n]=n%3===0?2:n%2;
    w.nations.poorRelief[n]=n===0?3:n%4;
    w.nations.debt[n]=n+12.7;
    w.credit.bonds.push({issuer:n,rate:.061,face:10.1},{issuer:n,rate:.03,face:-5},{issuer:n,rate:.034,face:2.2});
    for (const purpose of ['state','other']) for (const retool of [false,true])
      w.sites.push({ownerType:4,owner:n,purpose,weeks:n%7,cost:71.13,retool});
  }
  w.labour.wage.fill(6.18);
  w.labour.supply.fill(7.5);
  w.households.employed.fill(1.1);
  w.households.onPlot?.fill(.11);
  for (const b of w.buildings) {
    b.run=.81;
    b.wage=.001;
    b.acct={wages:1.3,inputs:2.4,revenue:1.5};
    b.emp?.fill?.(.21);
  }
  const s=w.states.nation.indexOf(0);
  for (const type of ['school','hospital','government_offices','construction','telegraph_office','port','other'])
    for (const ownerType of [undefined,4,3]) {
      const shares=ownerType===3?[{type:3,lv:1},{type:4,lv:1,heldBy:1},{type:4,lv:2.8}]:undefined;
      w.buildings.push({type,ownerType,shares,state:s,ownerNation:0,run:0,capacity:1,
        acct:{wages:3.1,inputs:1.7,revenue:1.5}});
    }
  return w;
}

for (const {id} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const w=decodeValue(JSON.parse(gunzipSync(read(id+'.opening.gz'))).state);
  const {wp,wage,supply}=w.labour, {heads,cash,incomeAcc,employed,onPlot}=w.households;
  const {treasury,publicSpending,poorRelief,debt}=w.nations;
  const {treasuryOut,spendWeek,wageBase}=w.flows;
  const base={dims:w.dims,fiscal:w.fiscal,nations:{treasury,publicSpending,poorRelief,debt},socsec:w.socsec,
    households:{heads,cash,incomeAcc,employed,onPlot},flows:{treasuryOut,spendWeek,wageBase},
    labour:{wp,wage,supply},states:{nation:w.states.nation},research:{fund:new Float64Array(w.dims.nNations)},
    buildings:w.buildings,sites:w.sites,credit:{bonds:w.credit?.bonds}};
  const cases=[base,stress(base,false),stress(base,true)];
  const input=cases.map(world=>JSON.stringify(budgetLineInputs({world,tables}))).join('\n');
  const out=execFileSync('dotnet',['bin/Release/net8.0/LineChecks.dll',dir,id],
    {cwd,input,encoding:'utf8',maxBuffer:64*1024*1024});
  const results=out.trim().split('\n').map(row=>JSON.parse(row));
  assert.equal(results.length,cases.length);
  let writes=0;
  for (const [i,snapshot] of cases.entries()) {
    const a=context(snapshot,tables), b=context(snapshot,tables);
    for (let n=0;n<w.dims.nNations;n++) clampLevels(a.world,n);
    runCaps(a);
    payBonus(a);
    payRelief(a);
    applyBudgetLines(b,results[i]);
    a.finish(); b.finish();
    assert.equal(b.writes.length,a.writes.length);
    for (let j=0;j<a.writes.length;j++) assert.deepEqual(b.writes[j],a.writes[j]);
    for (const k in a.world) {
      if (k==='buildings') {
        for (let j=0;j<a.world.buildings.length;j++) assert.deepEqual(b.world.buildings[j],a.world.buildings[j]);
      } else assert.deepEqual(b.world[k],a.world[k],id+' case '+i+' '+k);
    }
    writes+=a.writes.length;
  }
  console.log(id,cases.length*w.dims.nNations*N_LINE,'line totals',writes,'ordered payment writes');
}
