import {hostRate,foreignOk} from '../core/finance/investment.js';
import {bankRateOf,loanRate,BANKING} from '../core/finance/banks.js';
import {fxRate} from '../core/trade/tariffs.js';

export function banksFor(ctx,host,room,byHost) {
  const w=ctx.world, B=w.banks, N=w.dims.nNations;
  if(!byHost[host]) {
    const eligible=byHost[host]=[];
    for(let m=0;m<N;m++)if((w.nations.banking?.[m]??BANKING.CHARTERED)!==BANKING.NONE&&
       !((B?.freezeUntil?.[m]??-1)>w.week)&&(m===host||foreignOk(ctx,m,host)))eligible.push(m);
  }
  return byHost[host].map(id=>{
    const foreign=id!==host;
    return {id,foreign,room:room[id]??0,fx:foreign?fxRate(w,host,id):1,
      abroad:B?.foreign?.[id]??0,home:B?.loans?.[id]??0,limit:w.credit?.foreignLimit?.[id]??.2,
      rate:loanRate(bankRateOf(w,id),B?.conf?.[id]??60,foreign)};
  });
}

function inputs(c,reserved) {
  const u=c.perUnit,p=c.place,st=p?.staff;
  return {whole:!!c.whole,cost:u.cost,exp:u.exp,time:u.T??0,own:p?.own?.exp??0,
    local:!!(p?.own&&(p.own.ring||p.newLine)),room:p?.room,scale:c.scale??0,max:c.maxSize,
    moth:!!p?.moth,employment:p?.employ?.share??1,hired:!!p?.employ?.hired,
    free:st?.prof>=0&&st.perCap>0?Math.max(0,st.free-reserved)/st.perCap:null};
}

// A rejection spends nothing. Consecutive quotes for the same host can share
// the bank snapshot until a start, a switch or a change of host.
export function* quoteOwner(ctx,n,c,budget,room,reserved,byHost,cache,queue,promised,peasants) {
  if(!cache.has(c)) {
    const host=c.host??n, candidates=[c], rows=[inputs(c,reserved)];
    for(let i=0;i<queue.length&&i<31;i++) {
      const next=queue[i].c;
      if(!next||(next.host??n)!==host)break;
      const st=next.place.staff, key=next.state+'|'+st.prof;
      const used=(promised.get(key)??0)+(st.pool?peasants.get(next.state)??0:0);
      candidates.push(next);
      rows.push(inputs(next,used));
    }
    const packet={budget,k:hostRate(ctx.world,n,host),banks:banksFor(ctx,host,room,byHost),rows};
    const {quotes}=yield {phase:'privateQuotes',packet};
    for(let i=0;i<candidates.length;i++)cache.set(candidates[i],quotes[i]);
  }
  const {available,missing,ret,own,hurdle,...quote}=cache.get(c);
  cache.delete(c);
  c.perUnit.hurdle=hurdle;
  c.perUnit.ret=ret;
  if(c.place?.own)c.place.own.ret=own;
  const {equity,loan,lender,size}=quote;
  c.funding={available,equity,loan,rate:lender?.rate??null,missing,size};
  return quote;
}
