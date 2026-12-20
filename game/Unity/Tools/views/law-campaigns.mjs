import {HOLDER,pay} from '../core/money.js';
import * as people from '../core/people.js';
import {bookSpend} from '../core/fiscal/budget.js';
import {LINE} from '../core/fiscal/consts.js';
import {movementOdds} from '../core/politics/movements.js';
import {legitimacyLevel} from '../core/politics/elections.js';
import {L,NLG,NG,LAW,CAMPAIGN} from '../core/politics/consts.js';
import {movementRequired,windowOpen,lawOpen,reservesOk,addMemory} from '../core/politics/laws.js';
import {weeklyCost,capitalState,cabinetVotes,failCampaign,finish} from '../core/politics/campaigns.js';
import {drawEnactEvent} from '../core/politics/enactevents.js';

export function* payPolitics(ctx,pin,weeks) {
  const {world:w,tables}=ctx,p=w.politics;
  const press=Array.from({length:w.dims.nNations},(_,n)=>[p.law[n*NLG+L.PRESS],capitalState(w,tables,n),pin.weekOutput[n]]);
  const packet={queue:p.queue,press,weeks,upkeep:LAW.PRESS_UPKEEP};
  const {payments,left}=yield {phase:'lawCampaigns',packet};
  for(const [kind,n,s,amount] of payments) {
    if(kind==='seedRepay'){
      people.hhPayOut(w,s,HOLDER.TREASURY,n,amount,{prof:'cottagers'});
      continue;
    }
    let paid=amount;
    if(kind==='patron')pay(w,HOLDER.TREASURY,n,HOLDER.OWNERS,n,amount);
    else paid=people.hhPayIn(w,HOLDER.TREASURY,n,s,amount,kind==='press'?{prof:'professionals'}:'wages');
    if(w.fiscal)bookSpend(w,n,LINE.POLITICS,paid);
  }
  p.queue.forEach((q,i)=>q.weeks=left[i]);
  p.queue=p.queue.filter(q=>q.weeks>0);
}

export function* promises(w) {
  const p=w.politics;
  if(!p.promises.length)return;
  const rows=p.promises.map(q=>[p.law[q.nation*NLG+q.lg],q.step,q.by]);
  const {keep,broken}=yield {phase:'lawCampaigns',packet:{week:w.week,promises:rows}};
  for(const i of broken){
    const q=p.promises[i];
    addMemory(p,q.nation,q.group,CAMPAIGN.BROKEN,CAMPAIGN.BROKEN_WEEKS,w.week,'promise_broken');
  }
  p.promises=keep.map(i=>p.promises[i]);
}

export function* campaigns(ctx,pin,weeks) {
  const {world:w,tables}=ctx,p=w.politics,rng=ctx.rng.stream('politics');
  for(let n=0;n<w.dims.nNations;n++) {
    const c=p.campaign[n];
    if(!c||(!c.imposed&&movementRequired(w,tables,n,c.lg,c.target)))continue;
    c.phase??=0;c.setbacks??=0;c.checks??=0;c.mods??=[];c.fired??=[];
    const cost=weeklyCost(w,pin,n),cap=capitalState(w,tables,n),nation=tables.nations.rows[n]?.id??n;
    const actor={type:'nation',id:nation};
    for(let i=0;i<Math.min(weeks,w.week+1-c.start);i++) {
      const votes=cabinetVotes(w,tables,n,c.lg,c.target);
      const groups=Array.from(votes,(vote,g)=>[vote,p.clout[n*NG+g],p.mood[n*NG+g],
        !!c.patron?.includes(g),!!c.conceded?.includes(g)]);
      const movement=movementOdds(w,tables,n,c.lg,c.target), lead=p.lead[n];
      const {paidWeeks,spent,stalled,unpaid,next,hist,phase,checks,progress,setbacks}=c;
      const packet={state:{paidWeeks,spent,stalled,unpaid,next,hist,phase,checks,progress,setbacks},
        cost,cash:w.nations.treasury[n],rules:CAMPAIGN,groups,
        speed:legitimacyLevel(p.legitimacy?.[n]??50).speed,mods:c.mods,
        half:typeof c.lg==='string'||windowOpen(p,n,c.lg,w.week),
        boost:lead>=0&&votes[lead]>0&&p.mood[n*NG+lead]===1,
        movementPass:movement.pass.map(x=>x.value),movementStall:movement.stall.map(x=>x.value),
        phases:CAMPAIGN.PHASES,max:CAMPAIGN.SETBACKS,rng:Array.from(rng.s)};
      const result=yield {phase:'lawCampaigns',packet};
      const o=result.odds;
      if(result.paid){
        if(cost>0&&cap>=0){
          const paid=people.hhPayIn(w,HOLDER.TREASURY,n,cap,cost,{prof:'professionals'});
          if(w.fiscal)bookSpend(w,n,LINE.POLITICS,paid);
        }
        p.spent[n]+=cost;
        if(result.resume)ctx.reason({kind:'law',actor,act:'resume',amount:cost});
      }
      Object.assign(c,result.state);
      if(result.stall){
        ctx.reason({kind:'law',actor,act:'stall',amount:cost});
        ctx.alert({kind:'campaign-stalled',nation});
      }
      if(result.rng){
        rng.s.set(result.rng);
        ctx.reason({kind:'law',actor,act:'checkpoint',amount:c.phase,because:[
          {factor:c.last,value:1},{factor:'pass',value:o.pass},{factor:'advance',value:o.adv},
          {factor:'stall',value:o.stall},{factor:'setbacks',value:c.setbacks}]});
        if(result.failed){failCampaign(ctx,n,c,'setbacks');break;}
        if(result.event){
          drawEnactEvent(ctx,pin,n,c,c.last,rng);
          if(p.campaign[n]!==c)break;
        }
      }
      if(c.progress>=1){
        c.progress=1;
        if(typeof c.lg==='number'){
          if(c.lg===L.MONETARY_STANDARD&&w.nations.standard?.[n]===3&&c.target!==3&&!reservesOk(w,n)){
            if(!c.held){c.held=1;ctx.alert({kind:'reserves-short',nation});}
            continue;
          }
          if(!lawOpen(ctx,people,n,c.lg,c.target).ok){
            p.campaign[n]=null;ctx.alert({kind:'campaign-failed',nation,code:'gate'});break;
          }
        }
        finish(ctx,n,c,o);
        break;
      }
    }
  }
}
