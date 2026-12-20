import '../../core/tick.js';
import {reopen} from '../../core/finance/investment.js';
import {HOLDER} from '../../core/money.js';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';

const {reopenLevels}=await import(pathToFileURL(resolve(process.argv[2],'Runtime/views/reopen-levels.mjs')));
const opts={cwd:import.meta.dirname,encoding:'utf8',windowsHide:true};
execFileSync('dotnet',['build','-c','Release'],opts);
const tables={nations:{rows:[{id:'a'},{id:'b'}]},buildings:{rows:[{id:'farm',output:'grain'},{id:'mill',levelSize:2}],
  index:new Map([['farm',0],['mill',1]])}};
const buildings=[{moth:4},{hold:true},{plot:true},{state:1},{closed:true},{moth:1+1e-11},
  {mothballed:true},{moth:19},{type:'mill',ownerNation:1,ownerType:HOLDER.TREASURY},{type:'mine'}, {capacity:0}]
  .map((b,id)=>({type:'farm',state:0,id,capacity:10,moth:3,lossWeeks:4,...b}));
const candidates=[1,2].map(ret=>({state:0,type:'farm',perUnit:{ret,hurdle:1}}));
function context() {
  const reasons=[];
  return {tables,world:{buildings:structuredClone(buildings),states:{nation:[0,1]}},reasons,reason:r=>reasons.push(r)};
}
const a=context(),b=context();
for(let i=0;i<4;i++) {
  reopen(a,0,candidates);
  const it=reopenLevels(b,0,candidates);
  const {phase,packet}=it.next().value;
  const reply=execFileSync('dotnet',['bin/Release/net8.0/Parity.dll',phase],{...opts,input:JSON.stringify(packet)+'\n'});
  assert.equal(it.next(JSON.parse(reply)).done,true);
  assert.deepEqual(b.world,a.world);
  assert.deepEqual(b.reasons,a.reasons);
}
console.log('Four reopening passes matched',a.reasons.length,'actions and all building fields');
