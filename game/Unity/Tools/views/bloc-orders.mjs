import * as people from '../core/people.js';
import { L, NLG } from '../core/politics/consts.js';
import { gdpOf, leverageState, formBloc, invite, askToJoin, leaveBloc, adoptPrinciple, changePrinciple } from '../core/politics/blocs.js';
import { fx, GROUP_IDS } from '../core/politics/principles.js';
import { rankOf } from '../core/politics/rank.js';
import { impose, imposeOf, coolUntil, answer } from '../core/politics/imposition.js';
import { lawOpen, retryWeek } from '../core/politics/laws.js';
import { principleMethods } from '../core/research/automethods.js';

function inputs({world:w,tables},cmd) {
  const P=w.politics,D=w.diplo,kind=cmd.kind,args=cmd.args??{};
  const packet={kind,nation:cmd.nation,args,week:w.week,politics:!!P};
  const n=tables.nations.index.get(cmd.nation);
  if(n===undefined||!P) return packet;
  const blocs=D?.blocs??[];
  packet.blocs=blocs.map(({leader,members})=>({leader,members}));
  if(kind==='formBloc') {
    packet.rank=rankOf(w,tables,n);
    packet.last=D.blocCooldown[n];
  } else if(kind==='leaveBloc') {
    packet.joined=blocs.find(b=>b.members.includes(n))?.joined[n];
  } else if(kind==='adoptPrinciple'||kind==='changePrinciple') {
    const b=blocs.find(x=>x.leader===n);
    if(b) Object.assign(packet,{groups:GROUP_IDS,levels:b.principles??{},mandates:b.mandates,free:b.free,
      last:b.principleWeek,picked:b.groupWeek,immigration:P.law?.[n*NLG+L.IMMIGRATION]});
  } else if(kind==='imposeAnswer') {
    const x=imposeOf(w,n);
    if(x) {
      const c=P.campaign[n];
      packet.demand={stage:x.stage,lg:x.lg,step:x.step};
      if(c) packet.campaign={lg:c.lg,target:c.target};
    }
  } else {
    const t=tables.nations.index.get(kind==='askToJoin'?args.leader:args.target);
    if(t===undefined) return packet;
    if(kind==='imposeLaw') Object.assign(packet,{union:D?.union?.[t],right:fx(w,n,'imposeEdu'),
      step:P.law[n*NLG+L.EDUCATION],other:P.law[t*NLG+L.EDUCATION],pending:!!imposeOf(w,t),until:coolUntil(w,t)});
    else Object.assign(packet,{own:gdpOf(w,n),other:gdpOf(w,t)});
  }
  return packet;
}

export function* blocOrders(ctx,cmd) {
  const {world:w,tables}=ctx,D=w.diplo;
  let r=yield {phase:'blocOrders',packet:inputs(ctx,cmd)};
  // Avoid building the leverage matrix or asking about law eligibility for
  // malformed orders. Both observations depend on earlier orders this week.
  if(r.observe) {
    const {kind}=cmd, {n,t,leader,member}=r, packet={kind,n,t,observe:r.observe,week:w.week};
    if(r.observe==='leverage') {
      const state=leverageState(w,tables),N=w.dims.nNations;
      packet.resistance=state.own[member];
      packet.influence=D.leverage[leader*N+member];
      packet.rivals=D.blocs.filter(x=>x.leader!==leader).map(x=>D.leverage[x.leader*N+member]);
      if(kind==='inviteToBloc') packet.declined=D.declined.filter(x=>x.leader===leader&&x.target===member).map(x=>x.week);
    } else if(r.observe==='answer') {
      const x=imposeOf(w,n);
      packet.retry=retryWeek(w,tables,n,x.lg,x.step);
      if(packet.retry<=w.week) packet.open=lawOpen(ctx,people,n,x.lg,x.step).ok;
    } else packet.open=lawOpen(ctx,people,t,L.EDUCATION,r.step).ok;
    r=yield {phase:'blocOrders',packet};
  }
  if(r.alert) {ctx.alert(r.alert);return;}
  const {n,t}=r;
  switch(r.kind) {
    case 'formBloc': formBloc(ctx,n); break;
    case 'inviteToBloc': invite(ctx,n,t); break;
    case 'askToJoin': askToJoin(ctx,n,t); break;
    case 'leaveBloc': leaveBloc(ctx,n); break;
    case 'imposeLaw': impose(ctx,n,t); break;
    case 'imposeAnswer': answer(ctx,imposeOf(w,n),r.choice); break;
    case 'adoptPrinciple': adoptPrinciple(ctx,n,r.group); principleMethods(ctx); break;
    case 'changePrinciple': changePrinciple(ctx,n,r.group,r.into??null); principleMethods(ctx); break;
  }
}
