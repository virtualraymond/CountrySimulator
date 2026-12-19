import { args,dataset,report } from './diagnostics/io.mjs';
import { totals,stability } from './diagnostics/analysis.mjs';
const o=args('convergence RUN --metric meanPrice --good iron --target NUMBER [--tolerance NUMBER]. Explicit reference in metric units.');
const d=dataset(o.dataset??o.p[0]), series=new Map(), metric=o.metric??'currentUnmet';
let weeks=0;
for(const f of d.read(o)){
  weeks++;
  for(const [key,v] of totals([f],o))if(Number.isFinite(v[metric])){
    if(!series.has(key))series.set(key,[]);
    series.get(key).push(v[metric]);
  }
}
if(!series.size)throw Error('Metric not observed');
if(!Number.isFinite(Number(o.target)))throw Error('Supply a finite target');
report(o,{metric,weeks,target:+o.target,scope:'Observed deviations only. Missing weeks are not zeros. No claim of long-run stability.'},
  [...series].map(([key,x])=>({key,samples:x.length,...(x.length===weeks?stability(x,+o.target,Number(o.tolerance??1e-6)):{classification:'missing observations'})})));
