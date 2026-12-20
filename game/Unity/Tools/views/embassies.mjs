import '../core/stages/politics.js';
import { endEmbassy, liveEmbargo } from '../core/politics/diplomacy.js';
import { capitalState } from '../core/politics/campaigns.js';
import { hhPayIn } from '../core/people.js';
import { HOLDER } from '../core/money.js';
import { bookSpend } from '../core/fiscal/budget.js';
import { LINE } from '../core/fiscal/consts.js';

export function* embassies(ctx,weeks) {
  const {world:w,tables}=ctx;
  const d=w.diplo, n=w.dims.nNations, missions=[], senders=[];
  if(!d.embassy) return;
  for(let a=0;a<n;a++) {
    let sender=null;
    for(let b=0;b<n;b++) {
      const i=a*n+b, j=b*n+a;
      if(!d.embassy[i]) continue;
      if(!sender) {
        const cap=capitalState(w,tables,a);
        sender={a,cap,cash:w.nations.treasury[a],output:w.politics?.weekOutput?.[a]??0};
        // A missing Professionals group makes hhPayIn debit one share per group.
        if(cap>=0&&w.households) {
          const np=w.households.cash.length/w.dims.nStates;
          const prof=w.labour?.profIds?.indexOf('professionals')??-1;
          if(prof<0||prof>=np) sender.heads=Array.from(w.households.heads.slice(cap*np,(cap+1)*np));
        }
        senders.push(sender);
      }
      missions.push({a,b,from:d.embassyFrom[i],rel:d.rel[i],stall:d.embassyStall[i],
        earned:d.goodwill[i],reverse:d.goodwill[j],embargo:liveEmbargo(w,a,b)});
    }
  }
  if(!missions.length) return;
  const packet={weeks,week:w.week,senders,missions,wars:d.wars.map(x=>[x.a,x.b])};
  const {orders}=yield {phase:'embassies',packet};
  const nation=a=>({type:'nation',id:tables.nations.rows[a]?.id??a});
  for(const {a,b,cost,cap,payments,stall,notify,earned,rel,why} of orders) {
    const i=a*n+b;
    for(let k=0;k<payments;k++) {
      const paid=hhPayIn(w,HOLDER.TREASURY,a,cap,cost,{prof:'professionals'});
      if(w.fiscal) bookSpend(w,a,LINE.EMBASSIES,paid);
    }
    d.goodwill[i]=earned;
    if(rel!=null) d.rel[i]=d.rel[b*n+a]=rel;
    d.embassyStall[i]=stall;
    if(notify) ctx.reason({kind:'diplo',actor:nation(a),act:'embassy_stall',target:nation(b),amount:cost});
    if(why) {
      d.embassyStall[i]=0;
      endEmbassy(ctx,a,b,why);
    }
  }
}
