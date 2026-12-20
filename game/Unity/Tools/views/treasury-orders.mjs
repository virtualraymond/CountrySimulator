import {ensureLevies,NUDGE,addNudge} from '../core/fiscal/levies.js';
import {saleOffer} from '../core/fiscal/statebuild.js';
import {HOLDER} from '../core/money.js';

export function* treasuryOrders(ctx,cmd) {
  const {world:w,tables}=ctx, f=w.fiscal,n=tables.nations.index.get(cmd.nation),a=cmd.args??{};
  const packet={kind:cmd.kind,nation:cmd.nation,args:a,fiscal:!!f,repay:f?.repayOrder?.[n]};
  if(f&&n!==undefined&&cmd.kind==='nudge') {
    const find=id=>w.buildings.find(b=>b.id===id);
    const mine=ensureLevies(w).nudges.filter(x=>x.nation===n);
    packet.nudges=mine.map(x=>({id:x.id,kind:x.kind,type:x.type,building:x.building,
      book:x.kind==='guarantee'?find(x.building)?.book??0:0}));
    Object.assign(packet,{rateMax:NUDGE.RATE_MAX,licences:NUDGE.LICENCES,years:NUDGE.GUARANTEE_YEARS_REVENUE,
      revenue:f.taxYear?f.taxYear[n]:w.nations.revenueYear?.[n]??0});
    const b=find(a.building);
    if(b) {
      packet.building={host:w.states.nation[b.state],type:b.type,plot:!!b.plot,closed:!!b.closed,
        private:(b.ownerType??HOLDER.OWNERS)===HOLDER.OWNERS,book:b.book??0};
      if(a.cancel===undefined && a.kind==='privatize' && typeof a.on==='boolean' && packet.building.host===n) {
        const offer=saleOffer(w,tables,b,n);
        Object.assign(packet,{offer:!!offer,forced:!!offer?.forced,blocked:!!offer?.blocked});
      }
    }
  }
  const reply=yield {phase:'treasuryOrders',packet};
  if(reply.code)ctx.alert({kind:'command-rejected',command:cmd.kind,code:reply.code});
  else if(reply.issue)f.issueOrders.push(reply.issue);
  else if(reply.repay!=null)f.repayOrder[n]=reply.repay;
  else addNudge(ctx,n,a);
}
