import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { planServants, unmetStaple } from '../../core/households.js';
import { labourParams } from '../../core/labour/params.js';

const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {servantInputs,applyServants}=await import(pathToFileURL(resolve(content,'Runtime/views/servants.mjs')));
const read=name=>JSON.parse(readFileSync(resolve(content,name)));
function dotnet(args,input) {
  const result=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:32*1024*1024});
  if (result.error) throw result.error;
  if (result.status) throw Error(result.stdout+result.stderr);
  return result.stdout.trim();
}

function fixture(tables,mode) {
  const nStates=tables.states.rows.length, nGoods=tables.goods.rows.length;
  const {nP}=labourParams(tables), groups=nStates*nP;
  const column=f=>Float64Array.from({length:groups},(_,g)=>f(g));
  const heads=column(g=>g%7===0 ? 0 : (g+1)/13);
  const households={heads,svcWant:column(()=>17)};
  const ctx={tables,world:{households,dims:{nStates,nGoods}},scratch:{}};
  if (mode==='absent') return ctx;
  const ds=column(g=>g%4===0 ? 0 : (g%17)/19);
  const stapleQ=column(g=>g%3+12/17);
  const stapleGot=column(g=>mode==='filled' ? stapleQ[g] : g%3===1 ? 4 : stapleQ[g]/3);
  const qG=new Float64Array(groups*nGoods);
  for (let s=0;s<nStates;s++) for (let k=0;k<nGoods;k++) {
    if (mode==='ordered' || (mode==='partial' && (s+k)%2===1))
      qG[(s*nP+nP-1)*nGoods+k]=1e-12;
  }
  ctx.scratch.hh={ds,stapleQ,stapleGot,qG};
  return ctx;
}

dotnet(['build','-c','Release']);
let count=0,missing=0,planned=0;
for (const {id,hash} of read('catalog.json')) {
  const tables=read(id+'.runtime.json');
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const modes=['absent','filled','ordered','missing','partial'];
  const cases=modes.map(mode=>fixture(tables,mode));
  const input=cases.map(ctx=>JSON.stringify(servantInputs(ctx))).join('\n');
  const results=dotnet(['bin/Release/net8.0/ServantChecks.dll',content,id,hash],input).split(/\r?\n/);
  assert.equal(results.length,cases.length);
  cases.forEach((actual,i)=>{
    const expected=fixture(tables,modes[i]);
    planServants(expected);
    const unmet=unmetStaple(expected);
    applyServants(actual,JSON.parse(results[i]));
    const label=id+' '+modes[i];
    assert.deepEqual(actual.world.households.svcWant,expected.world.households.svcWant,label+' servant demand');
    if (actual.scratch.hh) {
      assert.deepEqual(actual.scratch.hh.unmetStaple,unmet,label+' unmet staple');
      planned+=expected.world.households.svcWant.length;
    } else assert.deepEqual(actual.scratch,{},label+' absent');
    if (unmet) missing+=unmet.filter(x=>x>0).length;
    count++;
  });
}
assert.ok(missing>0);
console.log(`ServantChecks: ${count} fixtures, ${planned} groups, ${missing} unmet state-good quantities matched.`);
