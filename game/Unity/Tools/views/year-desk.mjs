import * as people from '../core/people.js';
import { NG, NLG, LG_IDS, G, DIPLO } from '../core/politics/consts.js';
import { lawInfo, lawRow, retryWeek, campaignOpen, windowOpen, reservesOk } from '../core/politics/laws.js';
import { odds } from '../core/politics/campaigns.js';
import { checkPropose, checkEmbassy, embassyCost, goodwillOf } from '../core/politics/diplomacy.js';
import { LAW_LEAN } from '../core/ai/personality.js';
import { issue, nid } from '../core/ai/util.js';
import { aiReason } from '../core/ai/reasons.js';

const groupSlice=(a,n)=>Array.from(a.subarray(n*NG,(n+1)*NG));

// Odds and campaign gates are shared with the player's law screen. Retain
// closed rows in the ordered list: each legislative alternative consumes work.
function proposals(ctx,n,d,info) {
  const {world:w,tables}=ctx, P=w.politics, options=[];
  for(let lg=0;lg<NLG;lg++) {
    const cur=P.law[n*NLG+lg], current=info.ids[lawRow(info,lg,cur)]??null;
    for(let step=0;step<info.nSteps[lg];step++) {
      if(step===cur) continue;
      const row=lawRow(info,lg,step), id=info.ids[row];
      if(row<0 || retryWeek(w,tables,n,lg,step)>w.week+1 ||
        P.promises.some(pr=>pr.nation===n&&pr.lg===lg&&pr.step!==step&&pr.by>w.week) ||
        !campaignOpen(ctx,people,n,lg,step).ok ||
        (w.nations.standard?.[n]===3 && id.startsWith('monetary_standard.') && !reservesOk(w,n))) {
        options.push(null);
        continue;
      }
      const o=odds(w,tables,n,lg,step);
      options.push({row,id,current,group:LG_IDS[lg],window:windowOpen(P,n,lg,w.week),votes:Array.from(o.st),
        win:o.win,support:o.S,weeks:Number.isFinite(o.W)?o.W:null});
    }
  }
  return {options,lean:LAW_LEAN[d.arch]??[],horizon:d.H,hf:d.Hf??1,low:w.ai.bandLo[n],
    output:P.weekOutput[n],mult:P.campaignCostMult[n],ruling:P.ruling[n],
    clout:groupSlice(P.clout,n),mood:groupSlice(P.mood,n),demand:groupSlice(P.demand,n)};
}

function* campaign(ctx,n,info,c) {
  if(typeof c.lg!=='number'||c.conceded?.length) return {};
  const {world:w,tables}=ctx, P=w.politics, o=odds(w,tables,n,c.lg,c.target,c);
  const {opponent:g}=yield {phase:'yearDesk',packet:{opponent:true,win:o.win,
    votes:Array.from(o.st),patrons:c.patron??[],clout:groupSlice(P.clout,n)}};
  if(g<0) return {};
  const next=odds(w,tables,n,c.lg,c.target,{...c,conceded:[g]});
  const promises=[];
  for(let lg=0;lg<NLG;lg++) if(lg!==c.lg) {
    const row=lawRow(info,lg,P.law[n*NLG+lg]);
    if(row>=0) promises.push([LG_IDS[lg],info.ids[row],info.stance[row*NG+g]]);
  }
  return {promises,group:G[g],before:o.win,after:next.win};
}

function diplomacy(ctx,n,d) {
  const {world:w,tables}=ctx, D=w.diplo, {nNations:nn,nGoods:ng}=w.dims;
  const player=w.ai.difficulty===2?w.setup?.player??-1:-1;
  const year=w.trade?.book?.year, partners=[];
  const flows=Buffer.allocUnsafe(nn*ng*(player>=0?24:16));
  let pos=0;
  function values(buyer,seller) {
    const start=(buyer*nn+seller)*ng;
    for(let g=0;g<ng;g++) pos=flows.writeDoubleLE(year?.[start+g]??0,pos);
  }
  for(let m=0;m<nn;m++) {
    const i=n*nn+m, embassy=!!D.embassy?.[i];
    let proposal=null, open=false;
    if(m!==n&&m!==D.hegemon) {
      const rel=D.rel[i], kind=rel>=DIPLO.THRESH.pact?'pact':rel>=DIPLO.THRESH.treaty?'treaty':null;
      if(kind&&!checkPropose(ctx,n,m,kind)) proposal=kind;
      if(D.embassy&&!kind&&checkPropose(ctx,n,m,'treaty')==='relations'&&!checkEmbassy(ctx,n,m)) open=true;
    }
    partners.push({id:nid(tables,m),level:D.agree[i],tariff:w.nations.tariffLevel?.[m]??0,proposal,
      open,embassy,goodwill:embassy?goodwillOf(w,n,m):0});
    values(m,n); values(n,m);
    if(player>=0) values(m,player);
  }
  return {partners,player,goods:ng,flows:flows.toString('base64'),appetite:d.pacts,
    revenue:w.nations.revenueYear?.[n]??0,par:w.nations.par?.[n]||1,
    cost:D.embassy?embassyCost(w,n):null,recall:!!ctx.handlers?.recallEmbassy&&typeof ctx.issue==='function',
    improve:!!ctx.handlers?.improveRelations&&typeof ctx.issue==='function'};
}

export function* yearDesk(ctx,n,d) {
  const {world:w,tables}=ctx, P=w.politics, info=P&&lawInfo(tables);
  if(!info&&!w.diplo) return 1;
  const packet={n,cash:w.nations.treasury[n]};
  if(info) {
    if(P.campaign[n]) packet.campaign=yield* campaign(ctx,n,info,P.campaign[n]);
    else packet.laws=proposals(ctx,n,d,info);
  }
  if(w.diplo) packet.diplo=diplomacy(ctx,n,d);
  const result=yield {phase:'yearDesk',packet};
  for(const {kind,args,act,reason} of result.commands)
    if(issue(ctx,n,kind,args)) aiReason(ctx,n,'cabinet',act,reason);
  return result.units;
}
