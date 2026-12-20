import { CONSTRUCTION, serviceOf } from '../core/finance/construction.js';
import { isStateSite } from '../core/fiscal/statebuild.js';
import { openCap } from '../core/state.js';

export function* constructionNeed({world:w,tables},n,roomOnly=false) {
  const owners=w.states.nation, k=serviceOf(tables);
  const packet={n,queue:[],sites:[],buildings:[]};
  for (const q of w.fiscal?.queue??[]) packet.queue.push(q.nation);
  for (const x of w.sites??[]) if (isStateSite(x)) packet.sites.push(owners[x.state]);
  if (k>=0) for (const b of w.buildings) {
    if (b.type!==CONSTRUCTION || b.closed || owners[b.state]!==n) continue;
    packet.buildings.push({method:b.method,open:openCap(b),run:b.run??1,input:b.inFactor??1});
  }
  if (!roomOnly && k>=0 && w.services) {
    const pop=[], S=w.dims.nStates, G=w.dims.nGoods;
    let first=-1;
    for (let s=0;s<S;s++) if (owners[s]===n) {
      if (first<0) first=s;
      pop.push(w.households?.pop?.[s]??0);
    }
    if (first>=0) {
      const base=w.services.base[first*(w.services.band.length/S)+k];
      Object.assign(packet,{base,pop,prices:w.markets?.base?Array.from(w.markets.base.subarray(first*G,(first+1)*G)):null,
        output:w.nations.outputYear?.[n]??0,pool:w.invest?.poolIn?.[n]??null,payout:w.flows?.payoutBase?.[n]??0,
        dividends:w.flows?.divHH?.[n]??0,ownTax:w.households?.ownTax?.[n]??0,tax:w.fiscal?.taxAvg?.[n]??0});
    }
  }
  return yield {phase:'constructionNeed',packet};
}
