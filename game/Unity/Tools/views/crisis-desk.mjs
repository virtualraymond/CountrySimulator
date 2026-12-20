import { bankRateOf } from '../core/finance/banks.js';
import { tools } from '../core/finance/centralbank.js';
import { STANDARD } from '../core/finance/currency.js';
import { premiumOf, loanRateMult } from '../core/finance/bonds.js';
import { defaultChoice, available } from '../core/events/cards.js';
import { scoreOptions } from '../core/politics/enactevents.js';
import { odds, outlook } from '../core/politics/campaigns.js';
import { enactWhy } from '../core/ai/cabinet.js';
import { aiReason } from '../core/ai/reasons.js';
import { issue } from '../core/ai/util.js';

// Evaluate card gates at the original decision point. Each earlier command
// and its reason are recorded before consulting the next card's callbacks.
function* chooseCard(ctx,n,d,card) {
  const {world:w}=ctx, N=w.nations, event=card.event;
  const defaults=who=>(w.credit?.defaults??[]).filter(x=>x.nation===who).map(({kind,week})=>({kind,week}));
  let packet={event};
  if(card.kind==='enactment') {
    packet.options=scoreOptions(ctx,card,odds,outlook);
  } else if(event==='P5_DEFAULT') {
    Object.assign(packet,{arch:d.arch,week:card.week??w.week,defaults:defaults(card.unit?.debtor)});
  } else if(event==='M07'||event==='M09') {
    Object.assign(packet,{output:N.outputYear?.[n]??0,revenue:N.revenueYear?.[n]??0,
      debt:N.debt[n],interest:w.fiscal?.interestYear?.[n]??0,ceiling:d.C});
    if(event==='M09') Object.assign(packet,{band:w.ai.band[n],defaults:defaults(n),week:w.week});
    else {
      packet.rateTool=available(ctx,card,'A');
      if(!packet.rateTool) Object.assign(packet,{deposits:w.banks?.deposits?.[n]??0,
        bankRate:bankRateOf(w,n),premium:premiumOf(w,n).total,mult:loanRateMult(w,n)});
    }
  } else return defaultChoice(ctx,card);
  let {choice}=yield {phase:'crisisDesk',packet};
  if(packet.options&&choice!=null || packet.rateTool) return choice;
  if(event==='P5_DEFAULT'&&choice==='C'&&!available(ctx,card,'C')) choice='B';
  return available(ctx,card,choice)?choice:defaultChoice(ctx,card);
}

export function* crisisDesk(ctx,n,d) {
  const {world:w,tables,date}=ctx, ai=w.ai, B=w.banks, c=w.central, N=w.nations;
  if(B&&c&&B.panic[n]!==1) ai.cardDone[n]=0;
  let units=0;
  const packet={};
  if(B&&c&&B.panic[n]===1&&!c.card[n]&&!ai.cardDone[n]) {
    packet.panic={crisis:d.crisis,deposits:B.deposits[n],capital:B.capital[n],loss:B.loss12[n],
      owners:N.ownersCash[n],treasury:N.treasury[n],banking:N.banking[n],lolr:tools(w,tables,n).lolr};
  }
  if(d.crisis==='lend_then_suspend'&&B&&N.standard?.[n]===STANDARD.GOLD) {
    packet.gold={year:date.year,month:date.month,end:!!date.monthEnd,ring:Array.from(ai.goldRing.subarray(n*4,n*4+4)),
      bank:B.gold?.[n]??0,central:c?.gold?.[n]??0};
  }
  if(packet.panic||packet.gold) {
    const result=yield {phase:'crisisDesk',packet};
    units+=result.units;
    const bank=result.panic;
    if(bank?.card&&issue(ctx,n,'crisisCard',{card:bank.card})) {
      ai.cardDone[n]=1;
      aiReason(ctx,n,'cabinet','card',{target:{type:'card',id:bank.card},amount:bank.amount,because:[
        {factor:'cost_fail',value:bank.fail},{factor:'cost_bailout',value:bank.bailout},
        {factor:'cost_lend',value:bank.lend},{factor:'hole',value:bank.hole},{factor:'default',value:bank.preferred}]});
    }
    if(result.suspend!=null&&issue(ctx,n,'suspendGold',{})) {
      aiReason(ctx,n,'cabinet','card',{target:{type:'card',id:'suspend_gold'},amount:result.suspend,
        because:[{factor:'gold_lost',value:result.suspend}]});
    }
  }
  const open=(w.events?.cards??[]).filter(card=>card.nation===n&&card.choice===-1);
  for(const card of open) {
    units++;
    const choice=yield* chooseCard(ctx,n,d,card);
    if(choice==null||!issue(ctx,n,'event_choose',{card:card.id,choice})) continue;
    aiReason(ctx,n,'cabinet','event',{target:{type:'event',id:card.event},amount:card.id,
      because:[{factor:'choice',value:choice},...(card.kind==='enactment'?enactWhy(ctx,card,choice):[])]});
  }
  return units;
}
