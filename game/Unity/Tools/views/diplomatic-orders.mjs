import { DIPLO } from '../core/politics/consts.js';
import { liveEmbargo, goodwillOf, bookYear, openEmbassy, endEmbassy, answerProposal,
  cancelAgreement, retaliate, truce } from '../core/politics/diplomacy.js';

function inputs({world:w,tables},cmd) {
  const {kind,nation}=cmd,args=cmd.args??{};
  const partner=kind==='retaliate'||kind==='truce'?args.with:args.to;
  const p={kind,nation,partner,politics:!!w.politics,agreement:args.kind};
  const a=tables.nations.index.get(nation),b=tables.nations.index.get(partner);
  if(!p.politics || a===undefined || b===undefined) return p;
  const D=w.diplo,N=w.dims.nNations,i=a*N+b;
  p.relation=D.rel[i];
  if(kind==='improveRelations'||kind==='truce'||kind==='retaliate')
    p.war=D.wars.some(x=>(x.a===a&&x.b===b)||(x.a===b&&x.b===a));
  if(kind==='retaliate') {
    p.good=args.good;
    if(p.war && !tables.goods.index.has(args.good))
      p.imports=Array.from({length:w.dims.nGoods},(_,g)=>bookYear(w,a,b,g));
  } else if(kind==='truce') {
    p.human=w.setup?.player===b;
    p.truce=DIPLO.TRUCE_REL;
  } else if(kind==='improveRelations'||kind==='recallEmbassy') {
    p.embassy=!!D.embassy[i];
    if(kind==='improveRelations') {
      p.end=DIPLO.EMBASSY_END_REL;
      p.maximum=DIPLO.EMBASSY_MAX;
      p.goodwill=goodwillOf(w,a,b);
      p.embargo=liveEmbargo(w,a,b);
    }
  } else {
    p.agreed=D.agree[i];
    p.ally=D.ally[i];
    p.reverse=D.ally[b*N+a];
    if(kind==='proposeAgreement') {
      p.thresholds=DIPLO.THRESH;
      p.limit=DIPLO.LIMIT;
      if(!p.agreed && (args.kind==='treaty'||args.kind==='pact')) {
        const T=tables.techs?.rows.length??0;
        const side=n=>({agreements:Array.from(D.agree.subarray(n*N,(n+1)*N)),
          known:Array.from(w.nations.tech?.subarray(n*T,(n+1)*T)??[])});
        p.from=side(a);
        p.to=side(b);
      }
    }
  }
  return p;
}

// Use the same effect handlers as diplomacy's monthly decisions and event
// cards, including the original alert/reason order and any tariff locks.
export function* diplomaticOrders(ctx,cmd) {
  const {alert,act,a,b,good}=yield {phase:'diplomaticOrders',packet:inputs(ctx,cmd)};
  if(alert) { ctx.alert(alert); return; }
  switch(act) {
    case 'open': openEmbassy(ctx,a,b); break;
    case 'recall': endEmbassy(ctx,a,b,'recalled'); break;
    case 'propose': answerProposal(ctx,a,b,cmd.args.kind); break;
    case 'cancel': cancelAgreement(ctx,a,b,cmd.args.kind); break;
    case 'retaliate': retaliate(ctx,a,b,good); break;
    case 'truce': truce(ctx,a,b); break;
  }
}
