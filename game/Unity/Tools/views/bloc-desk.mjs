import { BLOC, IMPOSE, NLG, L } from '../core/politics/consts.js';
import { decentralized } from '../core/politics/diplomacy.js';
import { blocOf, blocLed, checkForm, checkInvite, checkAsk, checkLeave, inviteScore, askScore,
  bestPrinciple, swapPick } from '../core/politics/blocs.js';
import { checkImpose, chance } from '../core/politics/imposition.js';
import { isHuman } from '../core/people.js';
import { aiReason } from '../core/ai/reasons.js';
import { issue, nid } from '../core/ai/util.js';

function* decide(ctx,n,packet,bloc) {
  const result=yield {phase:'blocDesk',packet};
  for (const {command,args,act,amount,because} of result.orders) {
    if (!issue(ctx,n,command,args)) continue;
    // Read the live bloc after the command, as in the browser desk.
    if (command==='adoptPrinciple') because.push({factor:'mandates',value:bloc.mandates});
    const id=command==='leaveBloc'?nid(ctx.tables,bloc.leader):args.target??args.leader;
    const target=id==null?null:{type:'nation',id};
    aiReason(ctx,n,'cabinet',act,{target,amount,because});
  }
  return result.units;
}

export function* blocDesk(ctx,n) {
  const {world:w,tables}=ctx, D=w.diplo, count=w.dims.nNations;
  if (!D?.blocs || !w.politics || decentralized(tables,n))
    return yield* decide(ctx,n,{mode:'disabled'});
  const mine=blocOf(D,n);
  if (mine && mine.leader!==n) {
    const s=inviteScore(w,tables,mine.leader,n);
    return yield* decide(ctx,n,{mode:'member',score:s?.score,parts:s?.parts,
      leave:!!s && !checkLeave(ctx,n)},mine);
  }
  if (!mine && !checkForm(ctx,n))
    return yield* decide(ctx,n,{mode:'form',cooldown:BLOC.FORMATION_WEEKS});
  const led=blocLed(D,n);
  const active=t=>w.ai.isAI[t] || isHuman(w,t);
  const accept=BLOC.ACCEPT;
  if (led) {
    if (led.free>0 || led.mandates>0) {
      const swap=led.mandates>0?swapPick(ctx,n):null;
      const canSwap=!!ctx.handlers?.changePrinciple && typeof ctx.issue==='function';
      const pick=swap && canSwap?null:bestPrinciple(ctx,n);
      if (swap || pick) yield* decide(ctx,n,{mode:'principle',swap,canSwap,pick},led);
    }
    const invites=[], laws=[];
    for (let t=0;t<count;t++) {
      if (!active(t) || checkInvite(ctx,n,t)) continue;
      const s=inviteScore(w,tables,n,t);
      // checkInvite excludes current members. For non-members the returned
      // advantage is the original advantage, with no membership adjustment.
      invites.push({t,id:nid(tables,t),score:s.score,adv:s.advantage});
    }
    for (const t of led.members) {
      if (t===n || w.politics.law[t*NLG+L.EDUCATION]!==0 || checkImpose(ctx,n,t)) continue;
      const step=w.politics.law[n*NLG+L.EDUCATION];
      laws.push({id:nid(tables,t),chance:chance(w,tables,t,L.EDUCATION,step)});
    }
    return yield* decide(ctx,n,{mode:'leader',count,invites,laws,accept,threshold:IMPOSE.AI_MIN_CHANCE});
  }
  const leaders=[];
  for (let t=0;t<count;t++) {
    if (t===n || !active(t) || !blocLed(D,t) || checkAsk(ctx,n,t)) continue;
    const ask=askScore(w,tables,t,n).score, invite=inviteScore(w,tables,t,n).score;
    leaders.push({id:nid(tables,t),ask,invite,human:isHuman(w,t)});
  }
  return yield* decide(ctx,n,{mode:'outside',count,leaders,accept});
}
