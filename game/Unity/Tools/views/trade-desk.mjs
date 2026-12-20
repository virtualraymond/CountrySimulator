import { issue, foodGoods, stapleGood, serviceGoods, mainGood, capitalState } from '../core/ai/util.js';
import { aiReason } from '../core/ai/reasons.js';
import { buildWeight } from '../core/ai/personality.js';
import { defaultLevel, levelAt, levelLock } from '../core/trade/tariffs.js';
import { embargoBarred } from '../core/politics/principles.js';
import { decentralized } from '../core/politics/diplomacy.js';
import { famine } from '../core/people.js';

const fields=['ceil','below','floor','loss','banWeeks','banCool'];
const cache=new WeakMap();

// All reviewing nations see the same closed trade book in a given AI stage.
// Preserve importer, exporter and good order for export-share accumulation.
function annual(ctx) {
  const w=ctx.world, year=w.trade?.book?.year;
  if(!year) return '';
  const prior=cache.get(ctx.scratch);
  if(prior && prior.week===w.week && prior.year===year) return prior.data;
  let b=Buffer.allocUnsafe(4096), offset=0;
  for(let i=0;i<year.length;i++) if(year[i]!==0) {
    if(offset+12>b.length) {
      const grown=Buffer.allocUnsafe(2*b.length);
      b.copy(grown,0,0,offset);
      b=grown;
    }
    offset=b.writeInt32LE(i,offset);
    offset=b.writeDoubleLE(year[i],offset);
  }
  const data=b.toString('base64',0,offset);
  cache.set(ctx.scratch,{week:w.week,year,data});
  return data;
}

function packetFor(ctx,n,d,desk) {
  const {world:w,tables:t}=ctx, {nGoods:ng,nStates:ns,nNations:nn}=w.dims;
  const id=t.nations.rows[n].id, ai=w.ai, N=w.nations, D=w.diplo, M=w.markets;
  const enabled=key=>!!ctx.handlers?.[key] && typeof ctx.issue==='function';
  const watch=desk==='trade_watch';
  const packet={watch,n,week:w.week,cancels:ctx.scratch.aiCancels??[],overrides:[],firms:[],
    override:enabled('override'),tariff:enabled('setTariffLevel'),truce:enabled('truce')};
  w.trade?.overrides?.forEach((o,i)=>{if(o.nation===id) packet.overrides.push({...o,index:i});});
  for(const b of w.buildings) {
    if(w.states.nation[b.state]!==n) continue;
    const profit=b.acct?.profit??0, weighted=profit<0 && buildWeight(d.arch,b.type)>1;
    if(!weighted&&(watch||b.closed)) continue;
    const g=mainGood(t,b);
    if(g>=0) packet.firms.push([g,weighted?profit:0,!b.closed]);
  }
  if(watch) {
    packet.lag=d.lag;
    packet.food=Array.from(foodGoods(t,w));
    packet.services=Array.from(serviceGoods(t));
    packet.capital=capitalState(w,t,n);
    packet.staple=stapleGood(t,w);
    packet.counters=fields.map(f=>Array.from(ai.tw[f].subarray(n*ng,(n+1)*ng)));
    packet.states=[];
    const states=[];
    for(let s=0;s<ns;s++) if(w.states.nation[s]===n) {
      states.push(s);
      packet.states.push([s,ai.gw.low[s],ai.gw.ok[s],packet.staple<0?0:M.hhFill[s*ng+packet.staple],w.politics?.unrest?.[s]??null]);
    }
    const cells=Buffer.allocUnsafe(states.length*ng*9);
    let i=0;
    for(const s of states) for(let g=0;g<ng;g++) {
      i=cells.writeInt8(M.band[s*ng+g],i);
      i=cells.writeDoubleLE(M.price[s*ng+g],i);
    }
    packet.cells=cells.toString('base64');
  } else {
    Object.assign(packet,{limit:d.K,reacts:!!d.reacts,law:N.tariffLevel?.[n]??0,
      imp:defaultLevel(w,n,'import'),exp:defaultLevel(w,n,'export'),
      exceptions:(w.trade?.exceptions??[]).filter(e=>e.nation===id).map(e=>e.good),
      aimed:ai.aimed,embargoes:ai.embargoes,output:Array.from(ai.isAI,(_,m)=>N.outputYear?.[m]??0),
      isAI:Array.from(ai.isAI),player:w.setup?.player??-1,hegemon:D?.hegemon??-1,
      par:N.par?.[n]||1,revenue:N.revenueYear?.[n]??0,subsidy:N.subsidyWeek?.[n]??0,band:ai.bandS[n],
      year:annual(ctx),levels:Array.from({length:ng},(_,g)=>[levelAt(w,'import',n,g),levelAt(w,'export',n,g),
        levelLock(w,'import',n,g).locked,levelLock(w,'export',n,g).locked,ai.tw.loss[n*ng+g],ai.tw.floor[n*ng+g]])});
    if(D) {
      packet.famine=new Array(nn).fill(false);
      for(let s=0;s<ns;s++) if(famine(w,s)) packet.famine[w.states.nation[s]]=true;
      packet.relations=Array.from({length:nn},(_,m)=>D.rel[n*nn+m]);
      packet.blocked=Array.from({length:nn},(_,m)=>m===n||decentralized(t,m)||embargoBarred(w,n,m));
      packet.wars=D.wars.filter(x=>x.a===n||x.b===n);
      packet.points=D.warPts.filter(x=>x.importer===n||x.exporter===n);
    }
  }
  return packet;
}

export function* tradeDesk(ctx,n,d,desk) {
  const {ai,dims}=ctx.world;
  const result=yield {phase:'tradeDesk',packet:packetFor(ctx,n,d,desk)};
  if(result.counters) {
    fields.forEach((f,i)=>ai.tw[f].set(result.counters[i],n*dims.nGoods));
    for(const [s,low,ok] of result.states) {ai.gw.low[s]=low;ai.gw.ok[s]=ok;}
  } else {
    ai.aimed=result.aimed;
    ai.embargoes=result.embargoes;
  }
  if(result.cancels.length) ctx.scratch.aiCancels=result.cancels;
  for(const {kind,args,act,reason} of result.commands) {
    if(issue(ctx,n,kind,args)&&act) aiReason(ctx,n,'trade',act,reason);
  }
  return result.units;
}
