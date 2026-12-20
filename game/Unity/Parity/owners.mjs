import '../../core/tick.js';
import { notePoolIn } from '../../core/ai/gaps.js';
import { compactSites } from '../../core/finance/investment.js';
import { createRng } from '../../core/rng.js';
import { HOLDER } from '../../core/money.js';
import { execFileSync } from 'node:child_process';
import { deepStrictEqual, equal } from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir=resolve(process.argv[2]);
const {poolIncome,compact,rankOwners,rankCandidates}=await import(pathToFileURL(resolve(dir,'Runtime/views/owner-planning.mjs')));
const options={cwd:import.meta.dirname,encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024};
execFileSync('dotnet',['build','-c','Release'],options);
const cases=[];
function add(gen,check){
  const {value}=gen.next();
  equal(value.phase,'ownerPlanning');
  cases.push({gen,check,packet:value.packet});
}
for(let seed=1;seed<=32;seed++){
  const a={world:{invest:{},nations:{ownersCash:[0,0]},flows:{payoutBase:[seed,1/seed],divHH:[2,3]},
    households:{ownTax:[.1,5]},sites:Array.from({length:32},(_,id)=>({id,done:id%2,abandoned:id%3,cash:[0,1e-9,-2e-9,.3][(id+seed)%4]})),
    credit:{loans:[{bType:HOLDER.SITE,bId:seed-1},{bType:HOLDER.SITE,bId:5},{bType:HOLDER.SITE+1,bId:0}]}},scratch:{invLoans:[]}};
  if(seed%2)a.world.invest.poolIn=Float64Array.of(2.5,4);
  const b=structuredClone(a);
  notePoolIn(b.world);
  compactSites(b);
  add(poolIncome(a.world),()=>deepStrictEqual(a.world.invest,b.world.invest));
  add(compact(a),()=>deepStrictEqual(a,b));
  const rng=createRng(seed).stream('private-investment'), ref=createRng(seed).stream('private-investment');
  const types=new Map(),states=new Map();
  const draw=(cache,key,width)=>{
    if(!cache.has(key))cache.set(key,ref.range(1-width,1+width));
    return cache.get(key);
  };
  const candidates=Array.from({length:51},(_,i)=>({id:i,perUnit:{ret:[-Infinity,Infinity,0,3.5,-1,3.5,0][(i+seed)%7]}}));
  const book={seed};
  Object.defineProperty(candidates,'fc',{value:book});
  const ordered=candidates.slice().sort((a,b)=>b.perUnit.ret-a.perUnit.ret);
  add(rankCandidates(candidates),()=>{
    equal(candidates.fc,book);
    ordered.forEach((c,i)=>equal(candidates[i],c));
  });
  const queue=Array.from({length:70},(_,i)=>({id:i,ret:i%4,c:{state:i%7,type:'t'+i%8,priority:i%3?{score:i%5}:null}}));
  queue.push({sw:true,ret:2,score:Infinity},{sw:true,ret:1,score:Infinity});
  const expected=structuredClone(queue);
  for(const item of expected)if(item.c) {
    const c=item.c;
    item.variation=c.priority?draw(types,c.type,.2)*draw(states,c.state,.0075):1;
    item.score=(c.priority?.score??item.ret)*item.variation;
  }
  const rank=(x,y)=>y.score-x.score||y.ret-x.ret;
  expected.sort(rank);
  add(rankOwners(queue,rng),()=>{
    deepStrictEqual(queue,expected);
    deepStrictEqual(rng.s,ref.s);
  });
  const rerank=structuredClone(expected);
  for(const item of rerank)if(item.c?.priority)item.c.priority.score=-item.id;
  const sorted=structuredClone(rerank);
  for(const item of sorted)if(item.c)item.score=(item.c.priority?.score??item.ret)*item.variation;
  sorted.sort(rank);
  add(rankOwners(rerank),()=>deepStrictEqual(rerank,sorted));
}
const input=cases.map(c=>JSON.stringify(c.packet)).join('\n')+'\n';
const answers=execFileSync('dotnet',['bin/Release/net8.0/Parity.dll','ownerPlanning'],{...options,input}).trim().split(/\r?\n/);
equal(answers.length,cases.length);
cases.forEach(({gen,check},i)=>{equal(gen.next(JSON.parse(answers[i])).done,true);check();});
console.log('Private investment matched',cases.length,'pool, loan remap, ranking and repricing checks.');
