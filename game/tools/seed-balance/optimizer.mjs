import assert from 'node:assert/strict';
import {key,propose} from './search.mjs';

const loss=x=>x.score.summary.excess+x.score.blocked.length;
const better=(a,b)=>a.score.summary.pass||loss(a)<loss(b);
function *batches(base,proposed){
  yield proposed;
  // Resource and site changes share state constraints. Keep them together.
  const previous=new Map(base.map(e=>[key(e),e]));
  const changed=proposed.filter(e=>JSON.stringify(previous.get(key(e)))!==JSON.stringify(e));
  const states=[...new Set(changed.map(e=>e.state))].sort();
  if(states.length<2)return;
  const half=Math.ceil(states.length/2);
  for(const group of [states.slice(0,half),states.slice(half)]){
    const include=new Set(group);
    const next=new Map(previous);
    for(const e of changed)if(include.has(e.state))next.set(key(e),e);
    yield [...next.values()];
  }
}
export function optimize({initial,tables,profile,evaluate,maxRounds,maxEvaluations}){
  assert([maxRounds,maxEvaluations].every(n=>Number.isSafeInteger(n)&&n>=0),'Invalid search budget');
  let best=initial,stalls=0,tests=0,reason='round budget';
  const tried=new Set([JSON.stringify(initial.patch)]);
  for(let i=0;i<maxRounds&&!best.score.summary.pass;i++){
    const patch=propose(best.rows,tables,{weeks:i?2:1.25,...profile},best.patch,best.score.blocked);
    const prior=best;
    let attempted=false;
    for(const batch of batches(prior.patch,patch)){
      if(tests>=maxEvaluations){reason='evaluation budget';break;}
      const id=JSON.stringify(batch);
      if(tried.has(id))continue;
      attempted=true;tried.add(id);tests++;
      const candidate=evaluate(batch);
      if(better(candidate,best)){best=candidate;break;}
    }
    if(tests>=maxEvaluations){reason='evaluation budget';break;}
    if(!attempted&&i>0){reason='no untried changes';break;}
    stalls=best===prior?stalls+1:0;
    if(stalls>=3){reason='stalled';break;}
  }
  return {best,reason:best.score.summary.pass?'passed':reason};
}
