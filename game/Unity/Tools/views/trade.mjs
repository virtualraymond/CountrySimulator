import * as journal from './interface.mjs';
import { reasonNamer, reasonText } from '../ui/kit/reasons.js';
import { MODE_IDS } from '../core/trade/legs.js';
import { OVERRIDE_WEEKS, lawCap, levelAt, levelLock, LEVEL_FRACTION } from '../core/trade/tariffs.js';
import { answerDetail } from '../worker/detail.js';
import { methodOpen, stepOpen } from '../core/research/gates.js';
import { check } from '../core/fiscal/statebuild.js';
import { projectCost, projectRate, buildWeeks, crewPerUnit } from '../core/finance/investment.js';
import { RAIL_TYPE, linesOn, bestLegAt } from '../core/trade/rail.js';
import { buildMult } from '../core/politics/principles.js';
import { listServices } from '../core/state.js';
import { isShortage } from '../core/market/shortage.js';
import { embargoBarred } from '../core/politics/principles.js';

// Presentation reader for the Trade panel. No orders are issued while browsing.
export function trade(sim, n) {
  const { world:w, tables:t } = sim;
  if (!w.trade) return null;
  const nation = t.nations.rows[n].id;
  const own = s => s >= 0 && w.states.nation[s] === n;
  const regions = t.overseas_regions?.rows ?? [];
  const end = s => s < 0 ? regions[-1-s]?.name ?? regions[-1-s]?.id ?? 'Overseas' :
    t.states.rows[s]?.name ?? t.states.rows[s]?.id;
  const goods = t.goods.rows.map(row => ({good:row.id, imports:0, exports:0, internal:0, count:0,
    blocked:0, exportValue:0, importValue:0, gap:0, gapValue:0}));
  const partners = new Map();
  const law = w.nations.tariffLevel?.[n] ?? 0;
  const bands = Object.fromEntries(['import','export'].map(dir=>[dir,
    [-3,-2,-1,0,1,2,3].map(level=>level === 0 ? 0 :
      lawCap(law,dir.slice(0,3)+(level>0?'T':'S')) * LEVEL_FRACTION[Math.abs(level)])]));
  goods.forEach((row,g)=>{
    for (const dir of ['import','export']) {
      const {locked, until, undoUntil} = levelLock(w,dir,n,g);
      row[dir] = {net:w.nations[dir==='import'?'dutyImp':'dutyExp']?.[n*goods.length+g]??0,level:levelAt(w,dir,n,g), locked, until, undoUntil};
    }
  });
  const services=new Set(listServices(t).map(r=>r.id));
  const local=goods.map((row,g)=>({g,supply:0,demand:0,unfilled:0,short:false}));
  // As in the Chrome overview, value each state's supply gap at its own price.
  for(let s=0;s<t.states.rows.length;s++) if(own(s)) {
    goods.forEach((row,g)=>{
      const i=s*goods.length+g, gap=w.markets.supply[i]-w.markets.demand[i];
      local[g].supply+=w.markets.supply[i];
      local[g].demand+=w.markets.demand[i];
      local[g].unfilled+=w.markets.demand[i]*Math.max(0,1-w.markets.fill[i]);
      local[g].short ||= isShortage(w.markets.band[i]);
      row.gap+=gap;
      row.gapValue+=gap*w.markets.price[i];
    });
  }
  // Match Trade Desk's per-side cap. Quote once per inspection, never on ticks.
  const importList=[], exportList=[], capital=t.states.index.get(t.nations.rows[n].capital);
  const home=own(capital)?capital:t.states.rows.findIndex((_,s)=>own(s));
  for(const {g,supply,demand,unfilled,short} of local){
    if(services.has(goods[g].good) || home<0) continue;
    const gap=supply-demand, tolerance=Math.max(.5,.02*demand);
    const need=short || gap< -tolerance;
    const qty=need?Math.max(-gap,unfilled):gap;
    if(need?qty<=.05:qty<=tolerance)continue;
    const worth=qty*w.markets.price[home*goods.length+g];
    (need?importList:exportList).push({g,dir:need?'imp':'exp',qty,worth});
  }
  const ranked=rows=>rows.sort((a,b)=>b.worth-a.worth||
    (t.goods.rows[a.g].name??goods[a.g].good).localeCompare(t.goods.rows[b.g].name??goods[b.g].good)).slice(0,20);
  const ask=[...ranked(importList),...ranked(exportList)];
  const detail=(what,args={})=>answerDetail({sim,me:n},{what,args});
  const ctx={tables:t,world:{...w,fiscal:{...w.fiscal}}};
  const builds=new Map();
  // Only the named state is needed here. Use the same one-level quotation as buildPlan.
  const build=(state,type)=>{
    const key=state+'|'+type;
    if(builds.has(key))return builds.get(key);
    const args={state,type,size:1}, s=t.states.index.get(state);
    const row=t.buildings.rows[t.buildings.index.get(type)];
    const crew=row?crewPerUnit(row):0;
    const rail=type===RAIL_TYPE && linesOn(w,t);
    const link=rail?bestLegAt(w,t,s):null;
    const duration=crew>0?buildWeeks(crew*buildMult(w,type,s),projectRate(w,t,s)):null;
    const cost=duration&&(!rail||link)?projectCost(ctx,type,s,link?.size??1):null;
    const quote={kind:'state_build',args,duration,cost,reason:w.fiscal?check(ctx,n,args):'no_fiscal'};
    builds.set(key,quote);
    return quote;
  };
  const savings=detail('savings');
  const rail=t.buildings?.rows[t.buildings.index.get('railway')];
  const railwayResearch=w.nations.tech&&t.techs?.rows.length?(rail?.unlockTechs??[]).filter(id=>
    w.nations.tech[n*t.techs.rows.length+t.techs.index.get(id)]!==1):[];
  const wanted=ask.map(r=>goods[r.g].good);
  const quotes=new Map(wanted.length ? detail('tradeDesk',{goods:wanted}).map(r=>[r.good,r]):[]);
  const place=id=>t.states.rows[t.states.index.get(id)]?.name??regions.find(x=>x.id===id)?.name??id;
  const makers=new Map(), sites=new Map();
  for(const b of w.buildings) if(own(b.state)) sites.set(b.type,(sites.get(b.type)??0)+1);
  function producer(type,outputs){
    if(!type)return;
    for(const out of outputs??[]) if(out.qty>0){
      const old=makers.get(out.good);
      if(!old || (sites.get(type)??0)>(sites.get(old)??0)) makers.set(out.good,type);
    }
  }
  if(ask.length){
    t.methods?.rows.forEach((m,i)=>{if(methodOpen(w,t,n,i))producer(m.building,m.outputs);});
    for(const step of t.methodsteps?.rows??[])if(stepOpen(w,t,n,step))producer(step.building,step.delta?.outputs);
  }
  const recommended=[], obstacles=[], counts={'No transport':0,'Freight full':0,'Freight cost':0,'Tariff':0,'Blocked':0,'No price gap':0};
  const desk=ask.map(({g,dir,qty})=>{
    const row=goods[g],id=row.good,side=quotes.get(id)?.[dir];
    const list=(side?.quotes??[]).slice().sort((a,b)=>b.pay-a.pay);
    const maker=makers.get(id);
    const makeAtHome=maker && dir==='imp' && side?.at ? build(side.at,maker) : null;
    const routes=list.map(q=>{
      const {parts:p,pay,flow,partner,block}=q;
      const imp=dir==='imp', field=imp?'import':'export', duty=imp?'impDuty':'expDuty';
      const mine=p[duty],other=p[imp?'expDuty':'impDuty'],gap=q.buyer-p.src;
      const profit=pay+p.margin,volume=flow>.01?flow:qty;
      // The browser reference records no freight room, so no leg is named here.
      const turned=q.turned??0, missing=null;
      const status=block?'Blocked':flow>.01?profit<0?'Winding down':turned>flow*.25?'Freight full':'Running':
        pay>=0?turned>.01?'Freight full':'Would pay':gap<=1e-6?'No price gap':gap<p.freight?'Freight cost':
        gap-p.freight<mine+other-p.sub?'Tariff':'Too thin';
      const actions=[];
      const add=(label,order,catchText,after=null)=>{
        const action={label,...order,catchText,profit,after,upTo:flow<=.01,
          weekly:after!=null&&after>=p.margin?after*volume:null};
        actions.push(action);
        if(action.weekly>.005)recommended.push({g,from:place(q.src),to:place(q.dst),action});
      };
      if(status==='Tariff'){
        const level=row[field].level, rates=bands[field];
        if(mine>=other && mine>0 && level>0 && !row[field].locked && rates[3+level]>0){
          let lv=level,cut=0;
          do {lv--;cut=mine*(1-rates[lv+3]/rates[level+3]);}while(lv>0 && pay+cut<0);
          const lost=cut/mine*list.reduce((sum,r)=>sum+(!r.block && r.flow>.01?r.flow*r.parts[duty]:0),0);
          add('Cut '+field+' tariff to level '+lv,
            {kind:'setTariffLevel',args:{good:id,dir:field,level:lv},lost,beforeDuty:mine,afterDuty:mine-cut},
            pay+cut<0?'Removing this tariff alone will not open the route.':'One week to undo. Locked until week 13 after the change.',profit+cut);
        } else if(other>mine && partner) {
          add('Seek agreement',{kind:'diplomacy',partner},'Partner approval required. Their duty would fall by 30%.',profit+.3*other);
        }
      }
      if(status==='Blocked'){
        if(block==='embargo_good' && imp)
          add('Lift import embargo',{kind:'tariffException',args:{good:id,kind:null}},'Your import tariff applies again.',profit);
        else {
          const match=(w.trade.overrides??[]).flatMap((o,index)=>o.nation===nation && (!o.good||o.good===id) &&
            ((block==='embargo'&&o.kind==='embargo'&&o.target===partner)||
             (block==='export_ban'&&o.kind==='export_ban'&&(!o.state||o.state===q.src))||
             (block==='closed_leg'&&o.kind==='close_leg'))?[index]:[]);
          if(match.length===1) add('Cancel '+block.replaceAll('_',' '),{kind:'override',args:{cancel:match[0]}},
            'This order will no longer protect the market.',profit);
          else if(match.length>1)add('Review orders',{kind:'review'},'Multiple orders match this restriction. Check their scope before cancelling.');
          else if(partner) add('Diplomacy',{kind:'diplomacy',partner},'Review restrictions with the other nation.');
        }
      }
      if(status==='Freight cost'&&q.dear){
        const type={road:'wagonyard',river:'wagonyard',canal:'wagonyard',rail:'railway',coast:'port',sea:'port'}[q.dear.mode];
        if(type && q.dear.mine)add('Build '+(t.buildings?.rows[t.buildings.index.get(type)]?.name??type),
          build(q.dear.state,type),'Highest freight cost at '+place(q.dear.state)+'.');
        else if(type)add('',{kind:'note'},'The most expensive freight leg starts abroad in '+place(q.dear.state)+'.');
      }
      if(status==='No price gap' && makeAtHome)
        add('Build '+(t.buildings?.rows[t.buildings.index.get(maker)]?.name??maker),makeAtHome,
          'Produce locally in '+place(side.at)+'. The imported good costs at least as much at source.');
      if(flow>.01 && imp && partner && partner!==nation && !block)
        add('Embargo for 26 weeks',{kind:'override',impact:-profit*flow,args:{kind:'embargo',target:partner,good:id,weeks:26}},
          'Stops this good in both directions and worsens relations.');
      const report={dir,partner,region:q.region,src:q.src,dst:q.dst,from:place(q.src),to:place(q.dst),block,flow,turned,missing,parts:p,buyer:q.buyer,
        landed:q.landed,pay,status,actions};
      if((gap>1e-6 || status==='No price gap') && status in counts)counts[status]++;
      if(gap>1e-6 && flow<=.01 && ['Freight full','Freight cost','Tariff','Blocked'].includes(status))
        obstacles.push({g,report,gain:gap*qty});
      return report;
    });
    // Same lead as Chrome's pickBest: prefer the busiest viable running route.
    const running=routes.filter(r=>!r.block&&r.flow>.01).sort((a,b)=>b.flow-a.flow);
    const best=running.find(r=>r.pay+r.parts.margin>=0)??running[0]??routes.find(r=>!r.block)??routes[0];
    if(best)routes.unshift(...routes.splice(routes.indexOf(best),1));
    return {g,dir,qty,short:local[g].short,at:side?.at,routes:routes.slice(0,6)};
  });
  const seen=new Set();
  const moves=recommended.sort((a,b)=>b.action.weekly-a.action.weekly).filter(({action:a})=>{
    const key=JSON.stringify([a.kind,a.args,a.partner,a.index]);
    if(seen.has(key))return false;
    seen.add(key);return true;
  }).slice(0,5);
  // The largest price gap for each good that something stops.
  const widest=new Map();
  for(const o of obstacles)if(!(widest.get(o.g)?.gain>=o.gain))widest.set(o.g,o);
  const stopped=[...widest.values()].sort((a,b)=>b.gain-a.gain||a.g-b.g).slice(0,10);
  const live=[], perGood=goods.map(()=>new Map());
  const endpoint=s=>s<0?regions[-1-s]?.id:t.states.rows[s]?.id;
  let count = 0, interrupted = 0;
  for (const r of w.trade.routes ?? []) {
    const from = own(r.src), to = own(r.dst);
    if(r.flow>0 && !r.blocked){
      const landed=r.landed??(r.dst>=0?w.markets.price[r.dst*goods.length+r.good]:0);
      live.push({key:r.key,g:r.good,from:end(r.src),to:end(r.dst),src:endpoint(r.src),dst:endpoint(r.dst),
        fromSea:r.src<0,toSea:r.dst<0,mine:from||to||r.nation===n,nation:t.nations.rows[r.nation]?.id,
        shipped:r.avg??0,asked:r.flow,landed,value:(r.avg??0)*landed,margin:r.margin,
        freight:r.freightUnit??0,tariff:r.tariff>0&&r.border>0?r.tariff*r.border:0,
        modes:Array.from(r.modes??[],m=>MODE_IDS[m]??'?').join(' / ')||(r.sea?'sea':'')});
    }
    if (!from && !to) continue;
    const row = goods[r.good];
    const shipped = r.blocked ? 0 : r.avg ?? 0;
    if (from && to) row.internal += shipped;
    else if (from) row.exports += shipped;
    else row.imports += shipped;
    if (from!==to && shipped>0) {
      const other=from?r.dst:r.src, side=from?'exportValue':'importValue';
      const key=other<0?'sea'+other:'nation'+w.states.nation[other];
      const name=other<0?end(other):t.nations.rows[w.states.nation[other]]?.name ?? end(other);
      const id=other<0?endpoint(other):t.nations.rows[w.states.nation[other]]?.id;
      const link={id,name,panel:other<0?'overseas':'diplomacy'};
      if (!partners.has(key)) partners.set(key,{...link,exportValue:0,importValue:0});
      const m=perGood[r.good];
      if(!m.has(key))m.set(key,{...link,imports:0,exports:0,value:0});
      m.get(key)[from?'exports':'imports']+=shipped;
      const value=shipped*w.markets.price[(from?r.src:r.dst)*goods.length+r.good];
      m.get(key).value+=value;
      row[side]+=value;
      partners.get(key)[side]+=value;
    }
    count++;
    row.count++;
    if (r.blocked) {
      interrupted++;
      row.blocked++;
    }
  }
  goods.forEach((row,g)=>{
    row.service=services.has(row.good);
    row.category=t.goods.rows[g].category;
    row.partners=[...perGood[g].values()].sort((a,b)=>b.value-a.value).slice(0,6);
  });
  const catalogue=new Map();
  for(const method of [...(t.methods?.rows??[]),...(t.methodsteps?.rows??[])]){
    for(const out of method.delta?.outputs??method.outputs??[]){
      if(!(out.qty>0)||!method.building)continue;
      if(!catalogue.has(out.good))catalogue.set(out.good,new Set());
      catalogue.get(out.good).add(method.building);
    }
  }
  for(const row of goods)row.makers=[...(catalogue.get(row.good)??[])].slice(0,4)
    .map(type=>({type,count:sites.get(type)??0}));
  // Chrome requests one latest record for each of the 20 largest requested
  // routes in the selected scope. Limit queries to the union of both scopes.
  const requested=live.slice().sort((a,b)=>b.asked*b.landed-a.asked*a.landed);
  const name=reasonNamer(t);
  for(const route of new Set([...requested.slice(0,20),...requested.filter(r=>r.mine).slice(0,20)])){
    const rec=journal.tradeRecords?.(sim,{kinds:['trade'],target:{type:'good',id:goods[route.g].good},
      where:{from:route.src,to:route.dst},limit:1})?.[0];
    if(rec)route.last=reasonText(rec,{name}).text;
  }
  const payments=journal.tradeRecords?.(sim,{kinds:['finance'],acts:['guarantee'],actor:{id:nation},from:w.week-1,limit:200});
  const cost=o=>o.kind!=='guarantee'?null:payments?.reduce((sum,r)=>sum+(!o.good||r.target?.id===o.good?r.amount??0:0),0);
  const agreements=detail('agreements');

  const par = w.nations.par?.[n] || 1;
  const overseas = w.continent?.overseas;
  const markets = !overseas ? [] : regions.map((region,k) => {
    const rows = [];
    for (let g=0;g<goods.length;g++) {
      const i = k*goods.length+g, side = overseas.side[i];
      if (!side) continue;
      const ring = side > 0 ? overseas.shipped : overseas.bought;
      let moved = 0;
      for (let j=0;j<52;j++) moved += ring[i*52+j];
      rows.push({good:goods[g].good, side:side > 0 ? 'Buys' : 'Sells', price:overseas.price[i]/par,
        normal:overseas.ref[i]/par, share:overseas.normal[i] > 0 ? moved/overseas.normal[i] : null,
        status:['normal','glut','thin','barter'][overseas.status?.[i] ?? 0] ?? 'normal'});
    }
    return {name:region.name ?? region.id, purse:overseas.purse[k]/par, goods:rows};
  });
  const pending = (sim.inbox ?? []).filter(c => c.kind === 'override');
  const embargoes = new Set((w.trade.exceptions ?? []).filter(x=>x.nation===nation && x.kind==='embargo').map(x=>x.good));
  let pendingCount = pending.filter(c=>c.nation === nation).length;
  for (const cmd of sim.inbox ?? []) {
    if (cmd.nation !== nation || cmd.kind !== 'tariffException') continue;
    pendingCount++;
    if (cmd.args.kind === 'embargo') embargoes.add(cmd.args.good);
    else embargoes.delete(cmd.args.good);
  }
  for (const cmd of sim.inbox ?? []) {
    if (cmd.nation!==nation || cmd.kind!=='setTariffLevel') continue;
    const row=goods.find(x=>x.good===cmd.args.good);
    if (row && ['import','export'].includes(cmd.args.dir)) row[cmd.args.dir].pending=cmd.args.level;
    pendingCount++;
  }
  return {goods, desk, counts, live, agreements, moves, savings, railwayResearch, stopped, law, bands, partners:[...partners.values()], count, interrupted, markets, weeks:OVERRIDE_WEEKS,
    income:w.nations.tariffWeek?.[n] ?? 0, subsidy:w.nations.subsidyWeek?.[n] ?? 0,
    orders:(w.trade.overrides ?? []).flatMap((o,i)=>o.nation === nation ? [{...o,index:i,left:o.until-w.week,cost:cost(o)}] : []),
    // Cancellation uses the global array index. Other mutations can shift it.
    canCancel:pending.length === 0, pending:pendingCount,
    targets:t.nations.rows.filter((_,m)=>m!==n && !embargoBarred(w,n,m)).map(r=>r.id),
    embargoes:[...embargoes]
  };
}
