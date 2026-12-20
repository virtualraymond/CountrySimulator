import { eduStep } from '../core/progress/public.js';
import { SCHOOLS, EDU, byWealth, groupAccess } from '../core/progress/schools.js';

export function totalInputs({world:w,tables,date},I,C,factor) {
  const p=w.pop, states=w.dims.nStates, professions=p.nP, rate=w.progress?.svc?.schoolRate;
  const educate=date.month===11 && !p.litFrozen && rate?.length===states;
  const columns=[p.n,I.realSpend,p.E,p.lit,w.flows.pop,p.year,C.Pr,C.Ps];
  if(educate) {
    const access=new Float64Array(states*professions), growth=new Float64Array(states);
    for(let s=0;s<states;s++) {
      const n=w.states.nation[s];
      if(n>=0 && w.progress?.eduLaw && eduStep(w,n)>=EDU.PUBLIC) growth[s]=SCHOOLS.LIT_GROWTH;
      for(let j=0;j<professions;j++) {
        const g=s*professions+j;
        access[g]=n>=0 && byWealth(w,n)?groupAccess(w,tables,n,g):rate[s];
      }
    }
    columns.push(access,growth);
  }
  const data=Buffer.concat(columns.map(col=>{
    const a=col instanceof Float64Array?col:Float64Array.from(col);
    return Buffer.from(a.buffer,a.byteOffset,a.byteLength);
  })).toString('base64');
  return {states,professions,educate,factor,data};
}

export function applyTotals(ctx,result,fitStaff) {
  const {pop:p,households:h}=ctx.world;
  const bytes=Buffer.from(result.data,'base64');
  const values=new Float64Array(bytes.buffer,bytes.byteOffset,bytes.length/8);
  let offset=0;
  function copy(target) {
    target.set(values.subarray(offset,offset+target.length));
    offset+=target.length;
  }
  for(const target of [p.E,p.lsExpect,p.lit,h.heads,h.adults]) copy(target);
  fitStaff(ctx);
  copy(p.month);
  copy(p.year);
  if(offset!==values.length) throw new Error('Population report length');
  for(const a of [p.fedSum,p.lodgAcc,p.trafficAcc,p.portAcc]) a.fill(0);
  p.weeksAcc=0;
}
