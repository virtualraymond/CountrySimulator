import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { month } from '../../core/pop/distress.js';
import { meta } from '../../core/pop/state.js';
import { NCOL_FLOW } from '../../core/pop/params.js';

const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {distressInputs,applyDistress}=await import(pathToFileURL(resolve(content,'Runtime/views/distress.mjs')));
const read=name=>JSON.parse(readFileSync(resolve(content,name)));
function dotnet(args,input) {
  const result=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:32*1024*1024});
  if (result.error) throw result.error;
  if (result.status) throw Error(result.stdout+result.stderr);
  return result.stdout.trim();
}

function fixture(tables,mode) {
  const M=meta(tables), P=M.nP, R=M.nR, S=tables.states.rows.length, N=tables.nations.rows.length, G=S*P;
  const col=(n,f)=>Float64Array.from({length:n},(_,i)=>f(i)), zero=n=>new Float64Array(n);
  const ages=col(G*3,i=>(i%19)/13);
  const size=g=>ages[g*3]+ages[g*3+1]+ages[g*3+2];
  const pop={nP:P,n:ages,ref:{handWage:mode==='no reference'?0:3.17},qualifications:col(G*P,g=>g/509),
    subWeeks:Uint8Array.from({length:G},(_,g)=>[7,8,9,255,8][g%5]),
    abroad:zero(S*R),abroad5:zero(S*R),abroad10:zero(S*R)};
  const world={dims:{nStates:S,nNations:N},pop,fin:{on:1},
    states:{nation:Int32Array.from({length:S},(_,i)=>i%N)},
    households:{heads:col(G,size),cash:col(G,g=>g%7-1.3),wl:col(G,g=>g%6)},
    health:{solAdd:col(G,g=>g%4/13)},
    politics:{headsPrev:col(G,size),fired:col(G,i=>i/5),rad:col(G,i=>i/11),loy:col(G,i=>i/19)},
    nations:{par:col(N,n=>.7+n%3/5),ownersCash:zero(N),goldNet:zero(N),
      standard:col(N,n=>n%3),landReform:col(N,n=>mode==='serfdom'?0:n%4)},
    banks:{deposits:col(N,()=>5000),gold:col(N,()=>1000),silver:col(N,()=>1000)},
    continent:{overseas:{purse:zero(R)},bullion:{silverPrice:1/15.5}},
    flows:{bankCross:zero(2*N),pop:col(S*NCOL_FLOW,i=>i/31)}};
  if (mode==='legacy') pop.subWeeks=new Uint8Array(1);
  if (mode==='no overseas') delete world.continent.overseas;
  if (mode==='no levels') delete world.households.wl;
  if (mode==='late') {
    pop.distress=col(S*R,i=>i/37);
    pop.distressCash=col(S*R,i=>i/23);
    pop.subWeeks.fill(8);
  }
  const reasons=[];
  return {tables,world,mf:(mode==='late'?5:4)*12/52,date:{year:mode==='late'?1896:1836,weekOfYear:27},
    reasons,reason:r=>reasons.push(r)};
}

dotnet(['build','-c','Release']);
let cases=0, notes=0, paid=0;
for (const {id} of read('catalog.json')) {
  const tables=read(id+'.runtime.json');
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const modes=['legacy','no reference','no overseas','no levels','mixed','serfdom','late'];
  const fixtures=modes.map(mode=>fixture(tables,mode));
  const input=fixtures.map(ctx=>JSON.stringify(distressInputs(ctx,ctx.mf))).join('\n');
  const results=dotnet(['bin/Release/net8.0/DistressChecks.dll'],input).split(/\r?\n/);
  assert.equal(results.length,modes.length);
  fixtures.forEach((ctx,i)=>{
    const expected=fixture(tables,modes[i]), label=id+' '+modes[i];
    const total=month(expected,expected.mf);
    assert.equal(applyDistress(ctx,JSON.parse(results[i])),total,label+' heads');
    assert.deepEqual(ctx.reasons,expected.reasons,label+' reasons');
    for (const key of Object.keys(expected.world))
      assert.deepEqual(ctx.world[key],expected.world[key],label+' '+key);
    cases++; notes+=ctx.reasons.length;
    if (ctx.world.flows.bankCross.some(x=>x>0)) paid++;
  });
}
assert.ok(notes>0 && paid>0);
console.log(`DistressChecks: ${cases} fixtures, ${notes} ordered reasons, exact population, mood, remitted cash and metal balances.`);
