import { HOLDER } from '../core/money.js';
import { bookSpend } from '../core/fiscal/budget.js';
import { LINE } from '../core/fiscal/consts.js';
import { payAcross } from '../core/trade/tariffs.js';
import { treeOf } from '../core/research/tree.js';
import { techId } from '../core/pm.js';

export function* licences(ctx,weeks,learn) {
  const {world:w,tables}=ctx, R=w.research, N=w.nations, tr=treeOf(tables);
  if(R.orders.length) {
    const orders=R.orders.splice(0);
    const packet={week:w.week,orders,tech:Buffer.from(N.tech).toString('base64'),
      base:Array.from(tr.baseCost),cash:Array.from(N.treasury),par:Array.from(N.par),
      patents:Array.from(N.treasury,(_,i)=>N.patents?.[i]??1),
      sells:Array.from(N.treasury,(_,i)=>R.sells?.[i]??1)};
    const {decisions}=yield {phase:'licences',packet};
    for(const {i,error,amount,until} of decisions) {
      const {nation:n,seller:m,tech:t,mode}=orders[i], nation=tables.nations.rows[n].id;
      if(error) { ctx.alert({kind:'command-rejected',command:'buyLicence',nation,code:error}); continue; }
      if(mode==='sum') {
        payAcross(ctx,HOLDER.TREASURY,n,HOLDER.TREASURY,m,amount);
        if(w.fiscal) bookSpend(w,n,LINE.LICENCES,amount);
      }
      R.sunk[n]+=R.prog[n*tr.nT+t];
      R.prog[n*tr.nT+t]=0;
      learn(ctx,n,t,'licence');
      R.licences.push({tech:t,buyer:n,seller:m,mode,week:w.week,until});
      ctx.reason({kind:'research',actor:{type:'nation',id:nation},act:'licence',
        target:{type:'tech',id:tables.techs.rows[t].id},amount,
        because:[{factor:'seller',value:m},{factor:'mode',value:mode}]});
    }
  }
  R.royaltyMonth.fill(0);
  if(!tables.methods || !R.licences.some(l=>l.mode==='royalty' && l.until>w.week)) return;
  const buildings=[];
  w.buildings.forEach((b,i)=>{
    if(b.method==null) return;
    const index=tables.methods.index.get(techId(tables,b.method));
    if(index===undefined || !tr.methodNeeds[index].length) return;
    buildings.push([i,w.states.nation[b.state],b.acct.revenue,b.cash,Array.from(tr.methodNeeds[index])]);
  });
  const {payments}=yield {phase:'royalties',packet:{weeks,week:w.week,licences:R.licences,buildings}};
  for(const [i,buyer,seller,amount] of payments) {
    payAcross(ctx,HOLDER.BUILDING,i,HOLDER.TREASURY,seller,amount);
    R.royaltyMonth[buyer]+=amount;
  }
}
