import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { NLG } from '../../core/politics/consts.js';
await import('../../core/stages/politics.js');
const {monthEnd}=await import('../../core/politics/blocs.js');

const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
await import(pathToFileURL(resolve(content,'Runtime/core/stages/politics.js')));
const {blocMonth}=await import(pathToFileURL(resolve(content,'Runtime/views/bloc-month.mjs')));
function dotnet(args,input) {
  const r=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:32*1024*1024});
  if (r.error) throw r.error;
  if (r.status) throw Error(r.stdout+r.stderr);
  return r.stdout.trim();
}
const table=rows=>({rows,index:new Map(rows.map((r,i)=>[r.id,i]))});
function fixture(mode,weeks) {
  const col=(length,f)=>Float64Array.from({length},(_,i)=>f(i));
  const N=mode==='large'?131:10,S=N+4,G=5;
  const tables={
    nations:table(Array.from({length:N},(_,n)=>({id:n===7?'unclaimed':'n'+n,playable:n!==8,capital:n===0?'s'+N:null}))),
    states:table(Array.from({length:S},(_,s)=>({id:'s'+s}))),
    legs:table([{from:'s0',to:'s1',modes:['road']},{from:'s2',to:'s5',modes:['rail']}])};
  const b=(leader,members,cohesion)=>({leader,members,cohesion,mandates:1,mandateProgress:1995.25,
    joined:{[leader]:10},formed:5,principles:leader===0?{foreign_investment:2}:{}});
  const D={blocs:[b(0,[0,1,3,7],61.1),b(8,[8,9],55),b(2,[2,4,5],84),b(6,[6,8],.2)],
    agree:col(N*N,i=>i%3),rel:col(N*N,i=>(i%10)-5),rank:col(N,i=>[7,6,4,2][i%4]),
    union:new Int16Array(N).fill(5),leverage:col(N*N,i=>i%5?i%800+.25:0)};
  const world={week:180,dims:{nNations:N,nStates:S,nGoods:G},diplo:D,
    states:{nation:col(S,s=>s===S-1?-1:s%N)},households:{pop:col(S,s=>s*81.27)},
    politics:{law:col(N*NLG,i=>i%4)},markets:{band:col(S*G,i=>i%4===1?1:0)},
    nations:{outputYear:col(N,i=>1000+i*211),par:col(N,i=>1+i/21)},
    flows:{made:col(S*G,i=>i%17/6)},trade:{book:{year:col(N*N*G,i=>i%13/17)}},
    buildings:[{state:4,book:5,ownerNation:2},{state:4,book:3,ownerNation:4},{state:1,book:17,ownerNation:0}]};
  if (mode==='none') delete D.blocs;
  if (mode==='empty') D.blocs=[];
  if (mode==='removed') D.blocs=[b(7,[7,0],23),b(8,[8,2],56)];
  if (mode==='single') D.blocs=[b(1,[1],23)];
  if (mode==='large') D.blocs.push(b(130,[130,129,127],43));
  if (mode==='cap') {D.blocs[0].mandates=2; D.blocs[2].mandates=3;}
  if (mode==='fresh') {
    delete D.rank;delete world.trade;delete world.politics;world.nations.outputYear.fill(0);
    world.flows.made.fill(0);world.households.pop.fill(200000);
  }
  if (typeof mode==='number') {
    D.blocs[0].cohesion=mode; D.blocs[2].cohesion=mode;D.blocs[0].mandateProgress=20;
  }
  return {world,tables};
}

dotnet(['build','-c','Release']);
const tests=[];
for (const mode of ['none','empty','removed','single','large','cap','fresh','full',0,19.99,20,40,60,80,99.9,100]) {
  for (const weeks of [4,5]) {
    const ctx=fixture(mode,weeks), expected=fixture(mode,weeks);
    monthEnd(expected,weeks);
    const gen=blocMonth(ctx,weeks), next=gen.next();
    if (next.done) { assert.deepEqual(ctx.world,expected.world); continue; }
    assert.equal(next.value.phase,'blocMonth');
    tests.push({mode,weeks,ctx,expected,gen,packet:next.value.packet});
  }
}
const input=tests.map(t=>JSON.stringify(t.packet)).join('\n');
const results=dotnet(['bin/Release/net8.0/BlocMonthChecks.dll'],input).split(/\r?\n/);
assert.equal(results.length,tests.length);
let cells=0;
tests.forEach(({mode,weeks,ctx,expected,gen},i)=>{
  const result=gen.next(JSON.parse(results[i]));
  assert.ok(result.done);
  assert.deepEqual(ctx.world,expected.world,mode+' '+weeks);
  cells+=ctx.world.diplo.leverage.length;
});
console.log('BlocMonthChecks:',tests.length,'native cases,',cells,'leverage cells, customs unions, cohesion and mandates matched.');
