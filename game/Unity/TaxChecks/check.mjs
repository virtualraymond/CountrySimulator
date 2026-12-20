import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { collectWeekly } from '../../core/fiscal/taxes.js';
import { mintWeekly } from '../../core/fiscal/index.js';
import { decodeValue } from '../../saves/codec.js';

const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {taxInputs,applyTaxes}=await import(pathToFileURL(resolve(content,'Runtime/views/taxes.mjs')));
const read=name=>readFileSync(resolve(content,name));
function dotnet(args,input) {
  const result=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:32*1024*1024});
  if (result.error) throw result.error;
  if (result.status) throw Error(result.stdout+result.stderr);
  return result.stdout.trim();
}

const pick=(obj,keys)=>Object.fromEntries(keys.filter(k=>obj?.[k]!=null).map(k=>[k,obj[k]]));
function fixture(tables,base,mode) {
  const w=structuredClone(base), ctx={world:w,tables}, h=w.households, f=w.fiscal, fl=w.flows;
  if (mode==='opening') return ctx;
  const {nNations:nn,nStates:ns}=w.dims, np=h.cash.length/ns;
  w.week=26;
  if (mode==='legacy') {
    delete w.progress;
    delete h.adults;
    delete h.ownTax;
    delete w.banks.issued;
    w.pop.on=0;
    for (let s=0;s<ns;s++) w.buildings.push({state:s,type:'tax_offices',capacity:s%5,run:.68});
  }
  if (mode==='disabled') {
    w.fin.on=0;
    f.on.fill(0);
    delete w.nations.tariffWeek;
    return ctx;
  }
  f.on.fill(1);
  f.stamp=new Float64Array(nn*2).fill(.13);
  f.tariffState.fill(1);
  f.duty.fill(.15);
  f.rate.fill(.33);
  f.band.fill(.21);
  for (let i=0;i<f.onWeek.length;i++) f.onWeek[i]=i%3===0 ? -1 : 7;
  w.nations.tariffLevel=new Float64Array(nn).fill(.1);
  w.nations.tariffWeek=new Float64Array(nn).fill(.27);
  w.politics={stateTaxMult:new Float64Array(ns).fill(.89),farmTaxMult:new Float64Array(nn).fill(.93)};
  w.bureau={d:new Float64Array(nn).fill(.07)};
  fl.divG=new Float64Array(h.cash.length);
  fl.divHH=new Float64Array(nn);
  fl.divPool=new Float64Array(nn);
  fl.mintWeek=new Float64Array(nn).fill(.51);
  fl.dutyBase.fill(.19);
  fl.wageBase.fill(1.39);
  fl.payoutBase.fill(2.14);
  h.taxG=new Float64Array(h.cash.length*5).fill(.125);
  h.ownTax=new Float64Array(nn).fill(.125);
  for (let n=0;n<nn;n++) {
    w.nations.outputYear[n]=[1e10,-1,3141592][n%3];
    w.nations.ownersCash[n]=n%2 ? 1e-4 : 50;
    fl.divPool[n]=n%5;
  }
  for (let s=0;s<ns;s++) {
    const n=w.states.nation[s];
    f.capBonus[s]=s%3/13;
    for (let g=s*np;g<(s+1)*np;g++) {
      h.cash[g]=mode==='short' ? (g%6-1)/131 : (g%7+1)*3.19;
      h.employed[g]=g%5/17;
      fl.divG[g]=g%3/7;
      fl.divHH[n]+=fl.divG[g];
    }
  }
  return ctx;
}

dotnet(['build','-c','Release']);
let cases=0, assessments=0, upper=0;
for (const {id,hash} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const {state:w}=JSON.parse(gunzipSync(read(id+'.opening.gz')));
  const {week,dims,fiscal,nations,banks}=w;
  const base=decodeValue({week,dims,fiscal,nations,banks,fin:{on:w.fin.on},continent:{bullion:{}},
    buildings:w.buildings.filter(b=>b.type==='tax_offices'),states:{nation:w.states.nation},
    households:pick(w.households,['heads','adults','cash','employed','pop','ownTax','taxG','startAges']),
    politics:pick(w.politics,['stateTaxMult','farmTaxMult']),bureau:pick(w.bureau,['d']),
    progress:{svc:pick(w.progress?.svc,['collectCap'])},pop:pick(w.pop,['on','n']),
    labour:pick(w.labour,['wage','wp','crewPeas','coOwnS']),
    flows:pick(w.flows,['bankOp','mintWeek','taxWeek','taxState','wasteState','owedState','dutyBase','wageBase','payoutBase'])});
  const modes=['opening','disabled','mixed','short','legacy'];
  const actual=modes.map(mode=>fixture(tables,base,mode));
  const input=actual.map(ctx=>JSON.stringify(taxInputs(ctx))).join('\n');
  const results=dotnet(['bin/Release/net8.0/TaxChecks.dll',content,id,hash],input).split(/\r?\n/);
  assert.equal(results.length,modes.length);
  actual.forEach((ctx,i)=>{
    const expected=fixture(tables,base,modes[i]);
    collectWeekly(expected);
    mintWeekly(expected);
    const result=JSON.parse(results[i]);
    applyTaxes(ctx,result);
    for (const key of ['households','nations','banks','flows','fiscal']) {
      const a=ctx.world[key], b=expected.world[key], label=id+' '+modes[i]+' '+key;
      assert.deepEqual(Object.keys(a).sort(),Object.keys(b).sort(),label);
      for (const field of Object.keys(b)) assert.deepEqual(a[field],b[field],label+'.'+field);
    }
    assessments+=result.assessments;
    upper+=result.upper;
    cases++;
  });
}
assert.ok(assessments>0 && upper>0);
console.log(`TaxChecks: ${cases} fixtures, ${assessments} state and ${upper} upper-band assessments, all mint and tax balances matched.`);
