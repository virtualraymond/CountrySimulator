import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const source=new URL('../../core/ai/index.js',import.meta.url);
const testUrl=source.href+'?desk-tests';
const hook=registerHooks({
  load(url,ctx,next) {
    if (url!==testUrl) return next(url,ctx);
    return {format:'module',shortCircuit:true,source:readFileSync(source,'utf8')+'\nexport {record,recordSpend};'};
  }
});
const {record,recordSpend}=await import(testUrl);
hook.deregister();
const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {deskRecordInputs,applyDeskRecords}=await import(pathToFileURL(resolve(content,'Runtime/views/desk-records.mjs')));
const read=name=>JSON.parse(readFileSync(resolve(content,name)));
function dotnet(args,input) {
  const result=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:32*1024*1024});
  if (result.error) throw result.error;
  if (result.status) throw Error(result.stdout+result.stderr);
  return result.stdout.trim();
}

function fixture(tables,mode) {
  const nn=tables.nations.rows.length, ns=tables.states.rows.length, ng=tables.goods.rows.length;
  const col=(n,f)=>Float64Array.from({length:n},(_,i)=>f(i));
  const ai={spendWeeks:mode==='opening'?0:12,spendRing:col(nn*13,i=>i/13),spend52:col(nn*52,i=>i/52),
    stuckWeeks:Int16Array.from({length:nn},(_,i)=>[0,51,31999,32000,32001][i%5]),
    stuck:new Uint8Array(nn).fill(1),priceRing:col(nn*16,i=>i%7/11),goldRing:col(nn*4,i=>i%9/3),
    qIn:col(nn*4,i=>i/31),override:{q:{0:{jobless:.107},1:{jobless:'none'}}}};
  const world={week:mode==='opening'?0:104,dims:{nNations:nn,nStates:ns,nGoods:ng},ai,
    flows:{treasuryOut:col(nn,i=>i/11+.3)},states:{nation:col(ns,i=>i%nn)},
    markets:{pe:col(ns*ng,i=>(i%31+.77)/7)},banks:{gold:col(nn,i=>i%4/3)},
    central:{on:col(nn,i=>i%6!==5?1:0),rate:col(nn,i=>[.02,.1,.02+1e-12,.1-1e-12,.032][i%5]),
      loansRing:col(nn*13,i=>i%7/31),ringHead:12,gold:col(nn,i=>i%4/7)},
    labour:{},households:{jobless:col(ns,i=>i%9/7),labour:col(ns,i=>i%nn===1?0:i%9+1)}};
  if (mode==='none') delete world.ai;
  if (mode==='legacy') {
    delete ai.spendWeeks; delete world.flows.treasuryOut;
    delete world.central; delete world.banks; delete world.labour;
    world.states.nation.fill(0);
  }
  if (mode==='spending') { ai.spendWeeks=13; delete world.central; }
  if (mode==='quarter') { world.week=51; world.central.ringHead=1; }
  if (mode==='wrap') { world.week=53; world.states.nation.fill(nn-1); }
  const date={year:1836,month:mode==='month'?0:mode==='quarter'?11:2,monthEnd:mode!=='opening'};
  return {world,tables,date,only:mode==='spending'};
}

dotnet(['build','-c','Release']);
let cases=0,nations=0;
for (const {id,hash} of read('catalog.json')) {
  const tables=read(id+'.runtime.json');
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const modes=['none','opening','month','quarter','legacy','wrap','spending'];
  const fixtures=modes.map(mode=>fixture(tables,mode));
  const input=fixtures.map(ctx=>JSON.stringify(deskRecordInputs(ctx,ctx.only))).join('\n');
  const results=dotnet(['bin/Release/net8.0/DeskRecordChecks.dll',content,id,hash],input).split(/\r?\n/);
  assert.equal(results.length,modes.length);
  fixtures.forEach((ctx,i)=>{
    const expected=fixture(tables,modes[i]), label=id+' '+modes[i];
    if (expected.world.ai) {
      if (ctx.only) recordSpend(expected.world);
      else record(expected);
      nations+=expected.world.dims.nNations;
    }
    applyDeskRecords(ctx,JSON.parse(results[i]));
    assert.deepEqual(ctx.world.ai,expected.world.ai,label);
    cases++;
  });
}
console.log(`DeskRecordChecks: ${cases} fixtures and ${nations} nation records, all weekly, monthly and quarterly fields matched.`);
