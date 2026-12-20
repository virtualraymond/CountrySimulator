import { deepStrictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { month } from '../../core/pop/expect.js';
import { syncTotals,meta } from '../../core/pop/state.js';

const dir=resolve(process.argv[2]);
const {totalInputs,applyTotals}=await import(pathToFileURL(resolve(dir,'Runtime/views/population-totals.mjs')));
const tables=JSON.parse(readFileSync(resolve(dir,'aurelith.runtime.json')));
for(const table of Object.values(tables)) table.index=new Map(table.rows.map((r,i)=>[r.id,i]));
const nP=meta(tables).nP, G=3*nP, fixtures=[];
const col=(n,f=i=>i*.125)=>Float64Array.from({length:n},(_,i)=>f(i));
for(const mode of [0,1,2,3,4]) {
  const date={month:mode?11:9}, factor=(mode?5:4)*12/52;
  const pop={nP,n:col(3*G,i=>i<3?0:i/7),E:col(G,i=>i%4?i*.21:0),lit:col(G,i=>i%2?.99:0),
    lsExpect:col(G,()=>99),litFrozen:mode===2,year:col(24),month:col(27),weeksAcc:5,
    fedSum:col(G),lodgAcc:col(3),trafficAcc:col(3),portAcc:col(3)};
  const world={dims:{nStates:3,nNations:2},states:{nation:[0,1,-1]},nations:{education:[2,3]},
    progress:{eduLaw:[2,3],svc:{schoolRate:mode===3?[]:[.2,1,.7]}},flows:{pop:col(24,i=>i-7)},
    households:{heads:col(G),adults:col(3),wl:col(G,i=>i%19)},pop};
  if(mode===4) delete world.progress.eduLaw;
  const I={realSpend:col(G,i=>i%3?i/101:i*120)}, C={Pr:[0,20,90],Ps:[0,5,70]};
  const ref=structuredClone(world);
  month({world:ref,tables},I,factor,date);
  syncTotals(ref);
  for(let s=0;s<3;s++) {
    for(let c=0;c<8;c++) {
      ref.pop.month[9*s+c]=ref.flows.pop[8*s+c];
      ref.pop.year[8*s+c]+=ref.flows.pop[8*s+c];
    }
    ref.pop.month[9*s+8]=C.Pr[s]>0?C.Ps[s]/C.Pr[s]:0;
  }
  for(const key of ['fedSum','lodgAcc','trafficAcc','portAcc']) ref.pop[key].fill(0);
  ref.pop.weeksAcc=0;
  const ctx={world,tables,date};
  fixtures.push({ctx,ref,packet:totalInputs(ctx,I,C,factor)});
}
const opts={cwd:import.meta.dirname,encoding:'utf8',windowsHide:true};
execFileSync('dotnet',['build','-c','Release'],opts);
const results=execFileSync('dotnet',['bin/Release/net8.0/Parity.dll','populationTotals'],
  {...opts,input:fixtures.map(f=>JSON.stringify(f.packet)).join('\n')+'\n'}).trim().split(/\r?\n/);
fixtures.forEach(({ctx,ref},i)=>{
  applyTotals(ctx,JSON.parse(results[i]),({world})=>deepStrictEqual(world.households,ref.households));
  deepStrictEqual(ctx.world,ref);
});
console.log('Five population reports matched including public and private schools, frozen literacy and empty groups');
