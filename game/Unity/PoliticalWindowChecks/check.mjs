import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { L, NLG } from '../../core/politics/consts.js';

const source=new URL('../../core/stages/politics.js',import.meta.url);
const hook=registerHooks({
  load(url,ctx,next) {
    if (url!==source.href) return next(url,ctx);
    return {format:'module',shortCircuit:true,source:readFileSync(source,'utf8')+'\nexport {edges};'};
  }
});
const {edges}=await import(source);
hook.deregister();
const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {politicalWindows}=await import(pathToFileURL(resolve(content,'Runtime/views/political-windows.mjs')));
const read=name=>JSON.parse(readFileSync(resolve(content,name)));
function dotnet(args,input) {
  const result=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:16*1024*1024});
  if (result.error) throw result.error;
  if (result.status) throw Error(result.stdout+result.stderr);
  return result.stdout.trim();
}

function fixture(tables,mode) {
  const n=tables.nations.rows.length, s=tables.states.rows.length;
  const col=(f,Type=Uint8Array,length=n)=>Type.from({length},(_,i)=>f(i));
  const p={window:col(i=>i%3===0?700:2,Int32Array,n*NLG),law:new Uint8Array(n*NLG),
    prevPanic:col(i=>i%3===0?1:0),prevPhase:col(i=>i%4-1,Int8Array),prevCard:col(i=>i%3),
    prevCrisisWeek:100,phaseEnd:col(i=>i+1,Int32Array),endedPhase:col(i=>i%5,Int8Array),
    orgMods:[{code:'old'}],memory:[{value:7}]};
  for (let i=0;i<n;i++) p.law[i*NLG+L.COMBINATION]=i%2;
  const world={week:500,politics:p,dims:{nNations:n,nStates:s},
    states:{nation:col(i=>i%9===0?-1:i%n,Int32Array,s)},
    banks:{panic:col(i=>i%2),phase:col(i=>(i+2)%5,Int8Array)},central:{card:col(i=>(i+2)%5)},
    continent:{crisis:{lastWeek:mode==='crisis'?498:100}}};
  const pin={nS:s,famine:col(i=>i%3===0?1:0,Uint8Array,s)};
  if (mode==='absent') { delete world.central; delete world.banks; delete world.continent; }
  if (mode==='steady') {
    p.prevPanic.set(world.banks.panic); p.prevPhase.set(world.banks.phase);
    p.prevCard.set(world.central.card); pin.famine.fill(0);
  }
  if (mode==='partial') {
    delete world.banks.phase; delete world.continent;
    tables={...tables,professions:{rows:[]}};
  }
  if (mode==='limited') tables={...tables,professions:{rows:[{id:'mechanics'},{id:'hands'}]}};
  return {world,tables,pin};
}

dotnet(['build','-c','Release']);
const trials=[];
for (const {id} of read('catalog.json')) {
  const tables=read(id+'.runtime.json');
  for (const mode of ['normal','crisis','absent','partial','steady','limited']) {
    const ctx=fixture(tables,mode), expected=fixture(tables,mode);
    const gen=politicalWindows(ctx,ctx.pin);
    const {phase,packet}=gen.next().value;
    assert.equal(phase,'politicalWindows');
    trials.push({ctx,expected,gen,packet,id,mode});
  }
}
const input=trials.map(t=>JSON.stringify(t.packet)).join('\n');
const results=dotnet(['bin/Release/net8.0/PoliticalWindowChecks.dll'],input).split(/\r?\n/);
assert.equal(results.length,trials.length);
let nations=0,memory=0,mods=0;
trials.forEach(({ctx,expected,gen,id,mode},i)=>{
  expected.pin.famine.fill(0); // Reference control without emergency law windows.
  edges(expected,expected.pin);
  assert.ok(gen.next(JSON.parse(results[i])).done);
  assert.deepEqual(ctx.world,expected.world,id+' '+mode);
  nations+=ctx.world.dims.nNations;
  memory+=ctx.world.politics.memory.length-1;
  mods+=ctx.world.politics.orgMods.length-1;
});
console.log('PoliticalWindowChecks:',trials.length,'fixtures,',nations,'nations,',memory,'memories and',mods,'modifiers matched.');
