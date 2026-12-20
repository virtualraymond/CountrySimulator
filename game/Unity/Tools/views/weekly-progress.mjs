// Import the stage once to retain the regime-fall, mark and commission hooks.
import '../core/stages/progress.js';
import * as losses from '../core/progress/losses.js';
import * as services from '../core/progress/public.js';
import { eventTriggers } from './event-triggers.mjs';
import { weeklyPaths } from './weekly-paths.mjs';
import { publicServices } from './public-services.mjs';
import { commission } from './commission.mjs';
import { goodsMask } from '../core/progress/verdict.js';
import { campaignVerdict } from './campaign-verdict.mjs';
import { famineHeads } from '../core/people.js';

const feeds=['unemp','unrest','literacy','pop','workers','wkInc','inc','spendWeek','famineShare','greatWorks'];
const financial=['va','inc','wkInc','workers','pop','stateP','gp','made','svcSold'];
const annual=['unemp','unrest','famineMax'];
const nid=(ctx,n)=>ctx.tables.nations.rows[n]?.id??n;
function pack(...arrays) {
  return Buffer.concat(arrays.map(input=>{
    const a=input instanceof Float64Array?input:Float64Array.from(input);
    return Buffer.from(a.buffer,a.byteOffset,a.byteLength);
  })).toString('base64');
}
function install(data,...arrays) {
  const b=Buffer.from(data,'base64');
  let pos=0;
  for (const a of arrays) {
    b.copy(Buffer.from(a.buffer,a.byteOffset,a.byteLength),0,pos,pos+a.byteLength);
    pos+=a.byteLength;
  }
  if (pos!==b.length) throw Error('Progress result size mismatch');
}

// Always observe the accounts again after events. A command or retirement can
// change what the verdict sees, and scenario pins apply only to the feed.
function accounts({world:w,tables}) {
  const rows=new Float64Array(4*w.buildings.length);
  let i=0;
  for (const b of w.buildings) {
    const n=w.states.nation[b.state], a=b.acct;
    if (n<0 || !a) continue;
    rows[i++]=services.isPublic(tables,b)?~n:n;
    rows[i++]=a.wages;
    rows[i++]=a.revenue;
    rows[i++]=a.inputs;
  }
  return rows.subarray(0,i);
}

function feedPacket(ctx) {
  const w=ctx.world,p=w.progress,h=w.households,N=w.dims.nNations,S=w.dims.nStates;
  const lit=w.pop?.on && w.pop.lit?.length===h.heads.length?w.pop.lit:null;
  const unrest=w.politics?.unrest, U=unrest?.length===N || unrest?.length===S?unrest.length:0;
  const out=w.flows.treasuryOut,works=w.fiscal?.greatWorks;
  const defaults=w.credit?.defaults;
  return {N,S,P:h.heads.length/S,U,week:w.week,weeks:p.spendWeeks,hasLit:!!lit,out:!!out,works:!!works,
    defaults:defaults && defaults.length>p.defSeen?defaults:null,seen:p.defSeen,
    player:w.setup?.player??-1,difficulty:w.setup?.difficulty??0,
    data:pack(w.states.nation,p.lastOwner,h.heads,h.labour,h.jobless,
      Float64Array.from({length:S},(_,s)=>famineHeads(w,s)),lit??Float64Array.from({length:S},(_,s)=>h.lit0?.[s]??.30),
      U?unrest:[],out??[],works??[],p.spendRing,w.nations.treasury,
      ...feeds.map(k=>p.feed[k]),...feeds.map(k=>p.pin[k]),accounts(ctx))};
}

function applyFeeds(ctx,r) {
  const w=ctx.world,p=w.progress;
  install(r.data,...feeds.map(k=>p.feed[k]),p.spendRing,p.spend13);
  p.spendWeeks=r.weeks;
  for (const {n,kind,count,until,end} of r.defaults) {
    losses.mark(ctx,n,kind);
    if (count==null) continue;
    const nation=nid(ctx,n);
    if (count===1) {
      p.restlessUntil[n]=until;
      ctx.alert({kind:'creditors-restless',nation,weeksLeft:losses.WINDOW});
    } else {
      ctx.reason({kind:'loss',actor:{type:'nation',id:nation},act:'receivership',amount:count,
        because:[{factor:'defaults_10y',value:count}]});
      if (end) losses.setOver(ctx,n,'receivership');
      else {
        losses.startCommission(ctx,n,until);
        ctx.alert({kind:'receivership',nation,until:p.commissionUntil[n]});
      }
    }
  }
  if (w.credit?.defaults) p.defSeen=w.credit.defaults.length;
  for (let n=0;n<r.danger.length;n++) {
    if (p.feed.regimeFell[n]) {
      p.feed.regimeFell[n]=0;
      losses.onRegimeFall(ctx,n,p.feed.regimeHow[n]);
    }
    if (r.danger[n] && !p.danger[n]) ctx.alert({kind:'regime-danger',nation:nid(ctx,n),unrest:p.feed.unrest[n]});
    p.danger[n]=r.danger[n];
  }
  for (const s of r.changed) {
    if (p.lastOwner[s]>=0) losses.mark(ctx,p.lastOwner[s],'state_lost');
    p.lastOwner[s]=w.states.nation[s];
  }
}

function verdictPacket({world:w,tables,date}) {
  const {nNations:N,nStates:S,nGoods:G}=w.dims,V=w.verdict,A=V.acc,Y=w.progress.yearAcc,F=w.progress.feed;
  return {score:true,N,S,G,K:V.nSv,weeks:A.weeks,yearWeeks:Y.weeks,close:date.weekOfYear===51,
    data:pack(w.states.nation,w.nations.par??new Float64Array(N).fill(1),goodsMask(tables),
      w.markets.price,w.flows.made,w.services.sold,F.inc,F.wkInc,F.workers,F.pop,F.unemp,F.unrest,F.famineShare,
      ...financial.map(k=>A[k]),...annual.map(k=>Y[k]),accounts({world:w,tables}))};
}

export function* weeklyProgress(ctx) {
  const w=ctx.world,p=w.progress;
  if (!p) { yield* eventTriggers(ctx,false); return; }
  const wasOver=p.over;
  applyFeeds(ctx,yield {phase:'weeklyProgress',packet:feedPacket(ctx)});
  yield* publicServices(ctx);
  yield* commission(ctx);
  yield* eventTriggers(ctx,!!wasOver || !p.over);
  yield* weeklyPaths(ctx);
  const r=yield {phase:'weeklyProgress',packet:verdictPacket(ctx)};
  const A=w.verdict.acc,Y=p.yearAcc;
  install(r.data,...financial.map(k=>A[k]),...annual.map(k=>Y[k]));
  A.weeks=r.weeks;
  Y.weeks=r.yearWeeks;
  if (r.close) {
    for (const [n,kind] of r.marks) losses.mark(ctx,n,kind);
    yield* weeklyPaths(ctx,true);
    yield* campaignVerdict(ctx,false);
  }
  if (p.over && !p.scored) {
    yield* campaignVerdict(ctx,true);
  }
}
