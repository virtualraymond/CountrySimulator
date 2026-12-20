import { eventsOff } from '../core/stages/politics.js';
import { DIPLO } from '../core/politics/consts.js';
import { borders, runEmbassies, cancelAgreement, retaliate, claimPower, TERRITORY } from '../core/politics/diplomacy.js';
import { transferState } from '../core/politics/transfer.js';
import { openCard } from '../core/events/cards.js';

const encode=a=>Buffer.from(a.buffer,a.byteOffset,a.byteLength).toString('base64');
const apply=(a,text)=>Buffer.from(text,'base64').copy(Buffer.from(a.buffer,a.byteOffset,a.byteLength));
const nid=(ctx,n)=>ctx.tables.nations.rows[n]?.id??n;
const nation=(ctx,n)=>({type:'nation',id:nid(ctx,n)});

function embargoes(w) {
  const pairs=[];
  for(const o of w.trade?.overrides??[]) if(o.kind==='embargo'&&o.until>w.week) {
    const a=w.diplo.ids.indexOf(o.nation), b=w.diplo.ids.indexOf(o.target);
    if(a>=0&&b>=0) pairs.push([a,b]);
  }
  return pairs;
}

// Carry only occupied cells. Monthly shares and tariff-war export totals
// read the same book in different orders, so both are accumulated natively.
function tradeBook(year) {
  if(!year) return '';
  let b=Buffer.allocUnsafe(4096), pos=0;
  for(let i=0;i<year.length;i++) if(year[i]) {
    if(pos+12>b.length) {
      const next=Buffer.allocUnsafe(b.length*2);
      b.copy(next,0,0,pos);
      b=next;
    }
    pos=b.writeInt32LE(i,pos);
    pos=b.writeDoubleLE(year[i],pos);
  }
  return b.toString('base64',0,pos);
}

function relations({world:w,tables},weeks) {
  const d=w.diplo, c=w.credit, N=w.nations;
  const pending=c?.defaults?.slice(d.defaultsSeen).map(x=>x.nation)??[];
  const bonds=[];
  for(const b of c?.bonds??[]) if(b.holderType==='bank'&&b.holder!==b.issuer)
    bonds.push([b.holder,b.issuer,b.face>0]);
  const loans=[];
  if(pending.length) for(const l of c.loans??[]) if(l.bType===4&&l.bank!==l.bId) loans.push([l.bank,l.bId]);
  return {stage:'relations',weeks,week:w.week,player:w.setup?.player??-1,hegemon:d.hegemon,
    rel:encode(d.rel),target:encode(d.relTarget),ally:encode(d.ally),agree:encode(d.agree),strained:encode(d.strained),
    border:encode(borders(tables,w)),goodwill:d.goodwill?encode(d.goodwill):null,
    controls:Array.from(w.banks?.controls??[]),bonds,loans,pending,embargoes:embargoes(w),
    memory:d.memory,commissions:d.commissions,wars:d.wars,hits:d.warPts.map(x=>[x.importer,x.exporter]),
    trade:tradeBook(w.trade?.book?.year),tariff:Array.from(N.tariffLevel??[]),
    levels:N.tariffImp?encode(N.tariffImp):null,prevTariff:Array.from(d.prevTariff),prevProtect:d.prevProtect};
}

function applyRelations(ctx,r) {
  const {world:w}=ctx, d=w.diplo, size=w.dims.nNations;
  apply(d.rel,r.rel);
  apply(d.relTarget,r.target);
  for(const [a,b,kind,action] of r.lapses) {
    const i=a*size+b;
    if(action==='lapse') cancelAgreement(ctx,a,b,kind,'lapse');
    else {
      if(action==='alert') ctx.alert({kind:'agreement-strained',nation:nid(ctx,a),with:nid(ctx,b),agreement:kind});
      d.strained[i]=action==='clear'?0:1;
    }
  }
  for(const {a,level,protect,starts} of r.policy) {
    d.prevTariff[a]=level;
    d.prevProtect[a]=protect;
    for(const [b,good,share] of starts) {
      d.wars.push({a,b,good,since:w.week,rounds:0,lastMove:w.week,lastA:-999,lastB:-999});
      for(const n of [a,b]) ctx.alert({kind:'tariff-war',nation:nid(ctx,n),with:nid(ctx,n===a?b:a)});
      ctx.reason({kind:'diplo',actor:nation(ctx,a),act:'war_start',target:nation(ctx,b),amount:share,
        because:[{factor:'trade_share',value:share}]});
      if(w.setup?.player===b&&!(w.politics&&eventsOff(w.politics)))
        openCard(ctx,{event:'T03',nation:b,unit:{with:a},kind:'situation'});
    }
  }
  for(const [buyer,seller,good] of r.moves) retaliate(ctx,buyer,seller,good);
  for(const [m,n] of r.defaults) {
    d.memory.push({a:m,b:n,value:DIPLO.DEFAULT[0],start:w.week,fade:DIPLO.DEFAULT[1],code:'default'});
    openCard(ctx,{event:'P5_DEFAULT',nation:m,unit:{debtor:n},kind:'diplo'});
  }
  if(w.credit?.defaults) d.defaultsSeen=w.credit.defaults.length;
}

function claims(ctx) {
  const {world:w,tables}=ctx, d=w.diplo;
  if(!d.claims?.length) return;
  // A transfer changes who defends a later claim on this state. Read the
  // owner and the current alliance commitments again after every transfer.
  for(const {claimant:a,state:s} of d.claims.splice(0)) {
    const b=w.states.nation[s];
    if(a===b) continue;
    d.memory.push({a,b,value:TERRITORY.CLAIM_REL,start:w.week,fade:TERRITORY.CLAIM_FADE,code:'claim'});
    const power=claimPower(w,a,false), holder=claimPower(w,b,true);
    const ratio=holder>0?power/holder:power>0?Infinity:0;
    ctx.reason({kind:'diplo',actor:nation(ctx,a),act:'claim',target:{type:'state',id:tables.states.rows[s].id},
      amount:ratio,because:[{factor:'power',value:power},{factor:'holder_power',value:holder},{factor:'bar',value:TERRITORY.CLAIM_RATIO}]});
    if(ratio>=TERRITORY.CLAIM_RATIO) transferState(ctx,s,a,'claim');
  }
}

export function* diplomaticMonth(ctx,weeks,embassies=null) {
  const {world:w}=ctx, d=w.diplo;
  const first=yield {phase:'diplomaticMonth',packet:{stage:'hegemon',
    output:Array.from(w.nations.outputYear??[]),par:Array.from(w.nations.par??[])}};
  d.hegemon=first.hegemon;
  if(embassies) yield* embassies(ctx,weeks);
  else runEmbassies(ctx,weeks);
  applyRelations(ctx,yield {phase:'diplomaticMonth',packet:relations(ctx,weeks)});
  claims(ctx);
  const close=yield {phase:'diplomaticMonth',packet:{stage:'close',week:w.week,rel:encode(d.rel),
    prev:encode(d.lendPrev),embargoes:embargoes(w),memory:d.memory.map(m=>[m.start,m.fade]),
    commissions:d.commissions.map(c=>c.until)}};
  d.commissions=close.commissions.map(i=>d.commissions[i]);
  d.memory=close.memory.map(i=>d.memory[i]);
  for(const [m,n,open] of close.flips) {
    const i=m*w.dims.nNations+n;
    d.lendPrev[i]=open;
    ctx.reason({kind:'diplo',actor:nation(ctx,m),act:open?'lend_open':'lend_closed',
      target:nation(ctx,n),amount:d.rel[i],because:[{factor:'relations',value:d.rel[i]}]});
  }
  d.tariffMonth.fill(0);
}
