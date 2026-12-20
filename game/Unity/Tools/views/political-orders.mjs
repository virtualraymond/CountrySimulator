import * as people from '../core/people.js';
import {G,NG,NLG,L,SQ,REF,CAMPAIGN} from '../core/politics/consts.js';
import {lawInfo,lawGroupOf,stepOfId,retryWeek,delayRetry,campaignOpen,enact,addMemory,addUnrest} from '../core/politics/laws.js';
import {odds,cabinetVotes} from '../core/politics/campaigns.js';
import {interference} from '../core/politics/imposition.js';
import {legitimacy,legitimacyParts,appoint,blocMask,relevant} from '../core/politics/elections.js';
import {available} from '../core/events/cards.js';

const order=packet=>({phase:'politicalOrders',packet});

function cabinet(w,n,a,p) {
  const P=w.politics,old=P.cabinet[n],mask=a.mask;
  const valid=Number.isInteger(mask)&&mask>0&&mask<(1<<NG);
  const charge=!!old&&w.week>=P.freeReform[n];
  Object.assign(p,{old,mask:valid?mask:0,rebels:P.insurrection?.[n]??0,charge,
    confirm:!!mask&&!a.confirmed&&legitimacy(P,n,mask)<25,
    groups:G.map((_,g)=>[blocMask(P,n,g),!!relevant(P,n*NG+g),P.clout[n*NG+g],P.supporters[n*NG+g]])});
  const states=[];
  if(valid && charge && (old & ~mask)) {
    const np=P.lean.length/P.clout.length;
    for(let s=0;s<w.dims.nStates;s++)if(w.states.nation[s]===n)states.push(s);
    p.shares=states.map(s=>Array.from({length:np},(_,i)=>G.map((_,g)=>
      P.memberShares?.[(s*np+i)*NG+g]??P.lean[(n*np+i)*NG+g]/100)));
  }
  return states;
}

export function* politicalOrders(ctx,cmd) {
  const {world:w,tables}=ctx,P=w.politics,kind=cmd.kind,a=cmd.args??{},n=tables.nations.index.get(cmd.nation);
  const packet={nation:cmd.nation,kind,week:w.week,politics:!!P};
  const reject=code=>ctx.alert({kind:'command-rejected',command:kind,code});
  if(kind==='event_choose') {
    const cards=w.events?.cards??[],byId=a.card!=null;
    packet.key=byId?a.card:a.event;
    packet.cards=cards.map((c,index)=>({index,nation:c.nation,key:byId?c.id:c.event}));
    const match=yield order(packet);
    if(match.code)return reject(match.code);
    const card=cards[match.index];
    const check=yield order({kind,nation:cmd.nation,available:available(ctx,card,a.choice)});
    if(check.code)return reject(check.code);
    card.choice=a.choice;
    return;
  }
  const c=P?.campaign?.[n];
  let states;
  if(P&&n!==undefined&&kind!=='decree') {
    packet.active=!!c;
    if(kind==='reform_government')states=cabinet(w,n,a,packet);
    if(kind==='cancelCampaign'||kind==='startCampaign') {
      packet.interference=interference(w,n);
      packet.checks=c?.checks??0;
    }
    if(kind==='startCampaign'||kind==='set_law'||kind==='concede') {
      const info=lawInfo(tables);
      packet.lg=lawGroupOf(a.lawGroup??a.step);
      packet.step=packet.lg>=0?stepOfId(info,packet.lg,a.step):-1;
      if(packet.lg>=0)packet.current=P.law[n*NLG+packet.lg];
    }
    if(c && (kind==='concede'||kind==='patronage')) {
      const g=typeof a.group==='number'?a.group:G.indexOf(a.group);
      packet.group=g;
      packet.used=!!c.conceded.length;
      if(kind!=='concede'||!packet.used)packet.opponent=!!(g>=0&&cabinetVotes(w,tables,n,c.lg,c.target)[g]<0);
      Object.assign(packet,{promiseWeeks:CAMPAIGN.PROMISE_WEEKS,output:P.weekOutput[n],multiplier:P.campaignCostMult[n],
        press:P.law[n*NLG+L.PRESS],cost:CAMPAIGN.COST,patronMult:CAMPAIGN.PATRON_MULT});
    }
  }
  const {lg,step,group}=packet;
  let r=yield order(packet);
  if(r.observe==='retry') {
    packet.retry=retryWeek(w,tables,n,lg,step)??0;
    r=yield order(packet);
  }
  if(r.observe==='eligibility') {
    const status=campaignOpen(ctx,people,n,lg,step);
    packet.eligible=!!status.ok;
    packet.why=status.code;
    r=yield order(packet);
  }
  if(r.code)return reject(r.code);
  switch(kind) {
    case 'set_law': enact(ctx,n,lg,step,'set'); break;
    case 'cancelCampaign':
      if(r.delay)delayRetry(ctx,n,c);
      P.campaign[n]=null;
      break;
    case 'concede':
      c.conceded.push(group);
      P.promises.push(r.promise);
      if(group===SQ)P.boycott[n]=0;
      break;
    case 'patronage':
      c.patron.push(group);
      P.queue.push(r.queue);
      addMemory(P,n,REF,CAMPAIGN.PATRON_REF,CAMPAIGN.PATRON_WEEKS,w.week,'patronage');
      if(r.unrest)for(let s=0;s<w.dims.nStates;s++)if(w.states.nation[s]===n)addUnrest(P,s,CAMPAIGN.PATRON_UNREST);
      break;
    case 'startCampaign': {
      P.campaign[n]=r.campaign;
      const o=odds(w,tables,n,lg,step,r.campaign), info=lawInfo(tables);
      ctx.reason({kind:'law',actor:{type:'nation',id:cmd.nation},act:'campaign',
        target:{type:'law',id:info.ids[info.rowOf[lg][step]]},amount:o.W,
        because:[{factor:'support',value:o.S},{factor:'pass',value:o.pass},{factor:'stall',value:o.stall},{factor:'win',value:o.win}]});
      break;
    }
    case 'reform_government':
      r.states?.forEach((row,i)=>addUnrest(P,states[i],25,Float64Array.from(row)));
      if(P.governance?.[n]===3&&P.headGroup[n]!==r.leader)appoint(w,n,r.leader);
      P.freeReform[n]=-1;
      P.cabinet[n]=a.mask;
      P.ruling[n]=r.leader;
      P.rulingSince[n]=w.week;
      P.legitimacy[n]=legitimacy(P,n,a.mask);
      ctx.reason?.({kind:'politics',actor:{type:'nation',id:cmd.nation},act:'reform_government',
        target:{type:'group',id:G[r.leader]},amount:a.mask,because:[{factor:'legitimacy',value:P.legitimacy[n]},
          {factor:'population_exposed',value:r.exposed},{factor:'incoherence',value:legitimacyParts(P,n,a.mask).incoherence}]});
      break;
  }
}
