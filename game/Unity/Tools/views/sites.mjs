import {HOLDER} from '../core/money.js';
import {wageWeek} from '../core/households.js';
import {labourParams} from '../core/labour/params.js';
import {cpPrice} from '../core/finance/construction.js';
import {siteSpeed,hostRate,ownersToSite,rampWeeks} from '../core/finance/investment.js';
import {foreclose,openLevels,finishRetool,openVintage,sellHeld} from '../core/finance/firms.js';
import {RAIL_TYPE} from '../core/trade/rail.js';

export function siteInputs({world:w,tables}) {
  const lp=labourParams(tables),rows=[];
  for(let i=0;i<w.sites.length;i++) {
    const a=w.sites[i];
    if(a.done||a.abandoned) continue;
    const s=a.state,materials=[],deliveries=[];
    for(const id of Object.keys(a.mat)) {
      const price=w.markets.price[s*w.dims.nGoods+tables.goods.index.get(id)];
      materials.push([id,a.mat[id],a.got[id],a.skip?.[id]??0,a.fb?.[id]??0,price]);
    }
    for(const id of Object.keys(a.gotWeek)) deliveries.push([a.gotWeek[id],a.want[id]??0]);
    rows.push({i,age:a.age,weeks:a.weeks,work:a.workDone,total:a.crewWeeks,rate:a.rate,
      wage:wageWeek(w,tables,s,lp.ha),price:cpPrice(w,tables,s),speed:siteSpeed(w,s),
      cash:a.cash,credit:a.credit,private:!a.foreclosed&&(a.ownerType??HOLDER.OWNERS)===HOLDER.OWNERS,
      ask:a.cpAsk,post:a.cpPost,cp:a.cpWk,sector:a.cpSector,pay:a.payWk,
      stall:a.stall===1,stuck:a.stuck,retool:!!a.retool,rail:a.type===RAIL_TYPE||a.leg>=0,
      size:a.size,all:a.sizeAll,materials,deliveries});
  }
  return {rows,crew:lp.ha<0?1:lp.CREW};
}

export function applySites(ctx,result) {
  const {world:w,tables}=ctx,receipts=[];
  if(w.invest) w.invest.constructionReceipts=receipts;
  for(const r of result.rows) {
    const i=r.i,a=w.sites[i],s=a.state,n=a.owner;
    const actor={type:'owners',id:n},target={type:'site',id:i};
    a.age=r.age;
    // Earlier completions can refund this pool, and foreign payments include
    // an exchange fee. Check the live balance in queue order.
    if(r.topup>0 && w.nations.ownersCash[n]*hostRate(w,n,a.nation)>r.cover) ownersToSite(ctx,n,i,r.topup);
    a.cpWk=0;
    if(r.sector!=null) { a.workDone=r.work; a.cpSector=r.sector; }
    a.cpLast=r.bought; a.ownLast=0;
    a.payLast=r.pay; a.payWk=0;
    a.payLastG=a.payWkG??null; a.payWkG=null;
    if(r.receipt) receipts.push({state:s,ownerType:a.ownerType,purpose:a.purpose,payLast:a.payLast,payLastG:a.payLastG});
    for(const id of Object.keys(a.gotWeek)) a.gotWeek[id]=0;
    if(r.fill!=null) {
      a.matFill=r.fill;
      if(r.skip) Object.assign(a.skip??={},r.skip);
    }
    if(r.stall!=null) {
      a.stall=r.stall;
      ctx.reason({kind:'invest',actor,act:a.stall?'stall':'resume',target,amount:r.fraction});
    }
    a.cpPostLast=r.post; a.cpAsk=0; a.cpPost=0; a.stuck=r.stuck;
    if(r.foreclose) foreclose(ctx,i,[r.foreclose]);
    if(a.foreclosed) {
      const need=r.bill-a.cash-a.credit;
      if(need>0) a.credit+=need;
    }
    if(!a.foreclosed && r.levels>0) {
      const b=openLevels(ctx,i,r.levels);
      ctx.reason({kind:'invest',actor,act:'finish',target,amount:r.levels,building:b});
    }
    if(r.finish) {
      if(a.retool) {
        const ramp=rampWeeks(w,tables,a);
        if(finishRetool(ctx,i,ramp)) ctx.reason({kind:'invest',actor,act:'method',target:{type:'building',id:a.type},
          where:{state:s},amount:ramp/(52/12)});
      } else {
        const b=openVintage(ctx,i);
        a.done=true;
        ctx.reason({kind:'invest',actor,act:'finish',target,amount:a.size,building:b});
        if(a.foreclosed) sellHeld(ctx,b);
      }
    } else Object.assign(a.want,r.want);
  }
}
