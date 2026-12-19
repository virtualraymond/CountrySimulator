import { SRC_R, SRC_L } from '../../core/politics/unrest.js';
import { solOf } from '../../core/people.js';
import { HOLDER, moneyTotal } from '../../core/money.js';
import { watchBuilds, stopWatchingBuilds } from '../../core/finance/buildAudit.js';
import { levelsOfBuilding } from '../../core/finance/shares.js';
import { CONSTRUCTION, serviceOf } from '../../core/finance/construction.js';
import { labourParams } from '../../core/labour/params.js';
import { joblessOf, workers } from '../../core/labour/market.js';
import { eosMult } from '../../core/scale.js';
import { hashWorld } from '../../core/state.js';
import { close, match } from './io.mjs';

export const profiles=['minimal','economic','financial','population','targeted','full'];
const pick=(obj,keys)=>Object.fromEntries(keys.split(' ').map(k=>[k,obj?.[k]]));
const total=xs=>xs.reduce((a,b)=>a+b,0);
export function order(ctx,b,j) {
  const {world:w,tables:t}=ctx, type=b.bType[j], posted=b.bQty[j],bid=b.bBid[j],got=b.bGot[j];
  const hh=type===HOLDER.HOUSEHOLDS, tr=type===HOLDER.TRADER;
  const eligible=bid>=b.pStar?posted:hh?posted*bid/b.pStar:0;
  const id=b.bId[j],tag=b.bTag[j],bd=type===HOLDER.BUILDING?w.buildings[id]:null;
  let current=Math.min(eligible,b.bUse?.[j]??eligible);
  if (bd && tag>=0 && eligible>0 && b.bUse?.[j]==null) {
    const prod=ctx.scratch.prod, input=prod.recipes[id].inputs[tag];
    if (input.item.kind!=='good'||input.item.idx!==b.item) throw Error('Changed input slot');
    const factor=bd.type===CONSTRUCTION&&serviceOf(t)>=0?prod.cpUse?.get(bd.state):1;
    const use=input.perCap*bd.capacity*bd.run*eosMult(w,t,bd)*factor;
    if (!Number.isFinite(use)) throw Error('Missing input use');
    current=Math.min(eligible,use);
  }
  return {actor:hh?'household':tr?'trader':bd?bd.type:type===HOLDER.SITE?'site':'store',id,tag,bid,posted,eligible,got,current,
    currentGot:Math.min(got,current),refill:eligible-current,refillGot:Math.max(0,got-current)};
}

// IDs follow object identity through array compaction. Never substitute a similar
// building for one that disappeared. Snapshots are consumed synchronously.
export function observer(profile,filter,emit,meta={}) {
  if (!profiles.includes(profile)) throw Error('Unknown profile');
  const ids=new WeakMap(), pending=new Map();
  let serial=0, rows,orders=[],states,LP,sim;
  const id=x=>{if(!ids.has(x))ids.set(x,++serial);return ids.get(x)};
  const full=profile==='full', econ=full||profile==='economic'||profile==='targeted';
  const population=econ||profile==='population', financial=econ||profile==='financial';
  const select=profile==='targeted'?filter:{};
  function onStart(run) {
    sim=run.sim;
    const {world:w,tables:t}=sim;
    meta.start=hashWorld(w);
    meta.tables=sim.tablesHash;
    meta.axes=Object.fromEntries(["states","goods","nations","professions"].map(k=>[k,t[k]?.rows.map(x=>x.id)]));
    states=t.states.rows.map((s,i)=>({state:s.id,nation:t.nations.rows[w.states.nation[i]].id}));
    LP=labourParams(t);
    meta.runtime=process.version;
    meta.axes.needs=LP.needs.list.map(x=>x.id);
    if(econ) rows=watchBuilds(w);
  }
  function onBook(ctx,b) {
    if (b.isService||!econ||!match(states[b.state],select))return;
    const good=ctx.tables.goods.rows[b.item].id;
    if(select.good&&select.good!==good)return;
    const buyers=[];
    let want=0,got=0;
    for(let j=0;j<b.nBuy;j++){
      const a=order(ctx,b,j);
      if(a.actor!=='trader'){want+=a.eligible;got+=a.got}
      buyers.push(a);
    }
    const w=ctx.world,i=b.state*w.dims.nGoods+b.item;
    if(!close(want,w.markets.localWanted[i])||!close(want-got,w.markets.localWait[i])) throw Error('Order reconciliation '+good);
    orders.push({...states[b.state],good,i,price:b.pStar,base:w.markets.base[i],offered:b.sellTotal,want,got,buyers});
  }
  function onWeek({sim:{world:w,tables:t}},out) {
    const h=w.households, m=w.markets, f=w.flows;
    const frame={week:w.week,money:moneyTotal(w),population:total(h.heads),jobless:total(h.jobless),labour:total(h.labour),
      breaks:out.breaks??[],reasons:full?out.reasons:out.reasons.filter(r=>r.kind==='ai')};
    if(econ){
      for(const x of orders) {
        const i=x.i;
        Object.assign(x,{made:f.made[i],used:f.used[i],imports:f.shippedIn?.[i],exports:f.shippedOut?.[i],stock:w.stocks.qty[i],
          input:w.stocks.inQty?.[i],transit:w.stocks.inTransit?.[i],spoiled:f.spoiled?.[i],expected:m.pe[i],band:m.band?.[i]});
      }
      frame.markets=orders;orders=[];
      frame.buildings=w.buildings.flatMap((b,index)=>b.closed||b.into!=null||!match(states[b.state],select)||select.building&&select.building!==b.type?[]:
        [{...states[b.state],index,id:id(b),levels:levelsOfBuilding(b),...pick(b,'type plot subsidised subsidyWeek method capacity run wage emp runPlan inFactor inFill held inStock acct cash loanId shares idleSales hiredWk mothballed')}]);
      frame.decisions=rows.splice(0);
      for(const row of frame.decisions)for(const d of row.decisions)if(row.source==='owners'&&d.selected){
        const site=w.sites[d.site];
        if(w.week%52===0||!site||site.type!==d.type||states[site.state].state!==d.state){d.ambiguous=true;continue}
        d.identity=id(site); pending.set(site,null);
      }
      frame.opens=[];
      for(const [site] of pending){
        if(site.bOpen==null||site.bOpen<0)continue;
        const b=w.buildings[site.bOpen];
        frame.opens.push({site:id(site),building:b&&b.type===site.type&&b.state===site.state?id(b):null});
        pending.delete(site);
      }
      frame.sites=w.sites.filter(s=>!s.done&&!s.abandoned&&match(states[s.state],select)).map(s=>({...states[s.state],identity:id(s),...pick(s,'type size workDone crewWeeks cost equity loan spent cpLast owner want got')}));
      frame.routes=(w.trade?.routes??[]).map((r,index)=>({index,identity:id(r),...pick(r,'src dst good flow target order bought waiting margin landed costUnit freightUnit')}));
      frame.tradeCash=w.trade?.cash;
      frame.hiring=pick(out.scratch?.emp,'req got');
      frame.bankFlows=pick(f,'bankOp bankCross subsist metalMade');
    }
    if(population) {
      frame.groups=[];
      // Monthly causes in thousands, measured at the close of the political month.
      const P=w.politics;
      if (P && out.date.monthEnd) frame.loyalty=states.map((state,s)=>{
        const n=w.states.nation[s];
        const gains=(keys,a)=>Object.fromEntries(keys.map((k,i)=>[k,a[s*keys.length+i]*P.monthHeads[s]/100]));
        return {...state,legitimacy:P.legitimacy[n],tier:P.taxPressure[n],turmoil:P.unrest[s],
          radicals:gains(SRC_R,P.gainR),loyalists:gains(SRC_L,P.gainL)};
      });
      for(let s=0;s<states.length;s++)if(match(states[s],select))for(let p=0;p<LP.nP;p++){
        const g=s*LP.nP+p;
        frame.groups.push({...states[s],profession:t.professions?.rows[p]?.id??p,heads:h.heads[g],
          employed:h.employed[g],plot:h.onPlot?.[g]??0,workers:workers(w,LP,s,p),labourForce:!!LP.WP[p],jobless:LP.WP[p]?joblessOf(w,LP,s,p):0,
          sol:solOf(w,g),expectedSol:P?.months ? P.expected[g] : null,
          radicals:(P?.rad[g]??0)*h.heads[g],loyalists:(P?.loy[g]??0)*h.heads[g],
          cash:h.cash[g],income:h.incE?.[g],level:h.level?.[g],wealth:h.wl?.[g],literacy:w.pop?.lit?.[g]});
      }
      // Actual expenditure in state-major, need-minor order, allocated during settlement.
      frame.needSpend=h.needSpend;
      if(full||profile==='population'){frame.households=h;frame.labourState=w.labour;frame.people=w.pop}
    }
    if(financial) {
      frame.nations=t.nations.rows.map((n,i)=>({nation:n.id,treasury:w.nations.treasury[i],owners:w.nations.ownersCash[i],
        room:w.banks?.room[i],confidence:w.banks?.conf[i]}));
      if(full||profile==='financial'){frame.banks=w.banks;frame.credit=w.credit;frame.fiscal=w.fiscal;frame.nationalAccounts=w.nations}
    }
    if(full){frame.trade=w.trade;frame.flows=f;frame.ai=w.ai;frame.stocks=w.stocks}
    emit(frame);
  }
  return {onStart,onWeek,onBook:econ?onBook:null,close(){if(rows)stopWatchingBuilds(sim.world)}};
}
