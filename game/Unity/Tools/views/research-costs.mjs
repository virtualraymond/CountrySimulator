import { tradeYear } from '../core/trade/book.js';
import { NSRC } from '../core/research/research.js';
import { fx } from '../core/politics/principles.js';
import { NLG, L } from '../core/politics/consts.js';

const encode=a=>Buffer.from(a.buffer,a.byteOffset,a.byteLength).toString('base64');
const apply=(a,text)=>Buffer.from(text,'base64').copy(Buffer.from(a.buffer,a.byteOffset,a.byteLength));

// A closed trade year is symmetric. Only its lower triangle is needed for
// the two snapshots, even when spending has changed the list of inventors.
function bilateral(w,count) {
  const values=new Float64Array(count*(count-1)/2);
  let i=0;
  for(let n=0;n<count;n++) for(let m=0;m<n;m++) values[i++]=tradeYear(w,n,m);
  return encode(values);
}

export function* researchCosts({world:w},before=null) {
  const r=w.research, count=w.dims.nNations;
  const packet={week:w.week,trade:before?.trade??bilateral(w,count),
    known:encode(w.nations.tech),exp:encode(r.exp),first:encode(r.first),firstWeek:encode(r.firstWeek),
    policy:Array.from({length:count},(_,n)=>[
      w.nations.patents?.[n]??1,w.politics?.law?.[n*NLG+L.PRESS]??-1,
      w.schools?.size?.[n]??0,fx(w,n,'spread'),fx(w,n,'aheadPerSchool'),r.src?.[n*NSRC+4]??0
    ])};
  if(w.diplo?.pact) packet.pact=encode(Uint8Array.from(w.diplo.pact));
  if(before) packet.litPct=before.litPct;
  else {
    packet.owners=encode(Int32Array.from(w.states.nation));
    packet.pop=encode(w.households.pop);
    packet.lit=encode(r.lit);
  }
  const result=yield {phase:'researchCosts',packet};
  apply(r.cost,result.cost);
  apply(r.spread,result.spread);
  return before??{trade:packet.trade,litPct:result.litPct};
}
