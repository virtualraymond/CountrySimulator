import { OVERRIDE_WEEKS, lawCap, levelAt, levelLock, LEVEL_FRACTION } from '../core/trade/tariffs.js';
import { answerDetail } from '../worker/detail.js';
import { methodOpen, stepOpen } from '../core/research/gates.js';
import { check } from '../core/fiscal/statebuild.js';
import { listServices } from '../core/state.js';
import { isShortage } from '../core/market/shortage.js';
import { embargoBarred } from '../core/politics/principles.js';

// Keep per-good totals exact on Earth while bounding the route detail payload.
export function trade(sim, n) {
  const { world:w, tables:t } = sim;
  if (!w.trade) return null;
  const nation = t.nations.rows[n].id;
  const own = s => s >= 0 && w.states.nation[s] === n;
  const regions = t.overseas_regions?.rows ?? [];
  const end = s => s < 0 ? regions[-1-s]?.name ?? regions[-1-s]?.id ?? 'Overseas' :
    t.states.rows[s]?.name ?? t.states.rows[s]?.id;
  const goods = t.goods.rows.map(row => ({good:row.id, imports:0, exports:0, internal:0, count:0,
    blocked:0, routes:[], exportValue:0, importValue:0, gap:0, gapValue:0}));
  const partners = new Map();
  const law = w.nations.tariffLevel?.[n] ?? 0;
  const bands = Object.fromEntries(['import','export'].map(dir=>[dir,
    [-3,-2,-1,0,1,2,3].map(level=>level === 0 ? 0 :
      lawCap(law,dir.slice(0,3)+(level>0?'T':'S')) * LEVEL_FRACTION[Math.abs(level)])]));
  goods.forEach((row,g)=>{
    for (const dir of ['import','export']) {
      const {locked, until, undoUntil} = levelLock(w,dir,n,g);
      row[dir] = {level:levelAt(w,dir,n,g), locked, until, undoUntil};
    }
  });
  const services=new Set(listServices(t).map(r=>r.id));
  const local=goods.map((row,g)=>({g,demand:0,unfilled:0,short:false}));
  // As in the Chrome overview, value each state's supply gap at its own price.
  for(let s=0;s<t.states.rows.length;s++) if(own(s)) {
    goods.forEach((row,g)=>{
      const i=s*goods.length+g, gap=w.markets.supply[i]-w.markets.demand[i];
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
  for(const {g,demand,unfilled,short} of local){
    if(services.has(goods[g].good) || home<0) continue;
    const gap=goods[g].gap, tolerance=Math.max(.5,.02*demand);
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
  const build=(state,type,leg)=>{
    const args={state,type,size:1,...(leg==null?{}:{leg})};
    return {kind:'state_build',args,reason:w.fiscal?check(ctx,n,args):'no_fiscal'};
  };
  const savings=detail('savings').map(x=>({...x,order:build(x.from,'railway',x.leg)}));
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
  const recommended=[], obstacles=[];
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
      const status=block?'Blocked':flow>.01?profit<0?'Winding down':q.waiting>flow*.25?'Goods wait':'Running':
        pay>=0?'Would pay':gap<=1e-6?'No price gap':gap<p.freight?'Freight':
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
            {kind:'setTariffLevel',args:{good:id,dir:field,level:lv},lost},
            pay+cut<0?'Removing this tariff alone will not open the route.':'One week to undo before the cooldown applies.',profit+cut);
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
          if(match.length===1) add('Review '+block.replaceAll('_',' '),{kind:'review',index:match[0]},
            'Check the scope before cancelling this order.',profit);
          else if(partner) add('Diplomacy',{kind:'diplomacy',partner},'Review restrictions with the other nation.');
        }
      }
      if((status==='Freight'||status==='Goods wait')&&q.dear?.mine){
        const type={road:'wagonyard',river:'wagonyard',canal:'wagonyard',rail:'railway',coast:'port',sea:'port'}[q.dear.mode];
        if(type)add('Build '+type,build(q.dear.state,type),'Highest freight cost at '+place(q.dear.state)+'.');
      }
      if(status==='No price gap' && makeAtHome)
        add('Build '+(t.buildings?.rows[t.buildings.index.get(maker)]?.name??maker),makeAtHome,
          'Produce locally in '+place(side.at)+'. The imported good costs at least as much at source.');
      if(flow>.01 && imp && partner && partner!==nation && !block)
        add('Embargo for 26 weeks',{kind:'override',args:{kind:'embargo',target:partner,good:id,weeks:26}},
          'Stops this good in both directions and worsens relations.');
      const report={from:place(q.src),to:place(q.dst),block,flow,waiting:q.waiting,parts:p,buyer:q.buyer,
        landed:q.landed,pay,status,actions};
      if(gap>1e-6 && ['Freight','Tariff','Blocked'].includes(status))
        obstacles.push({g,report,gain:gap*qty});
      return report;
    });
    return {g,dir,qty,routes:routes.slice(0,6)};
  });
  const seen=new Set();
  const moves=recommended.sort((a,b)=>b.action.weekly-a.action.weekly).filter(({action:a})=>{
    const key=JSON.stringify([a.kind,a.args,a.partner,a.index]);
    if(seen.has(key))return false;
    seen.add(key);return true;
  }).slice(0,5);
  // Match the desk's displayed order: goods by worth and their quotes by pay.
  const stopped=obstacles.slice(0,10);
  const blocked = new Map();
  let count = 0, interrupted = 0;
  for (const r of w.trade.routes ?? []) {
    const from = own(r.src), to = own(r.dst);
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
      if (!partners.has(key)) partners.set(key,{name,exportValue:0,importValue:0});
      const value=shipped*w.markets.price[(from?r.src:r.dst)*goods.length+r.good];
      row[side]+=value;
      partners.get(key)[side]+=value;
    }
    count++;
    row.count++;
    if (r.blocked) {
      interrupted++;
      row.blocked++;
      if (!blocked.has(r.good) || (r.flow ?? 0) > (blocked.get(r.good).flow ?? 0)) blocked.set(r.good,r);
    }
    const routes = row.routes;
    const ahead = routes.findIndex(q => shipped > (q.blocked ? 0 : q.avg ?? 0) ||
      (shipped === (q.blocked ? 0 : q.avg ?? 0) && (r.flow ?? 0) > (q.flow ?? 0)));
    if (ahead >= 0) routes.splice(ahead,0,r);
    else if (routes.length < 3) routes.push(r);
    if (routes.length > 3) routes.pop();
  }
  goods.forEach((row,g) => {
    const b = blocked.get(g);
    if (b && !row.routes.includes(b)) row.routes.push(b);
    row.routes = row.routes.map(r => ({from:end(r.src), to:end(r.dst), shipped:r.blocked ? 0 : r.avg ?? 0, asked:r.flow ?? 0,
      blocked:r.blocked || null, sea:!!r.sea}));
  });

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
  return {goods, desk, moves, savings, stopped, law, bands, partners:[...partners.values()], count, interrupted, markets, weeks:OVERRIDE_WEEKS,
    income:w.nations.tariffWeek?.[n] ?? 0, subsidy:w.nations.subsidyWeek?.[n] ?? 0,
    orders:(w.trade.overrides ?? []).flatMap((o,i)=>o.nation === nation ? [{...o,index:i,left:o.until-w.week}] : []),
    // Cancellation uses the global array index. Other mutations can shift it.
    canCancel:pending.length === 0, pending:pendingCount,
    targets:t.nations.rows.filter((_,m)=>m!==n && !embargoBarred(w,n,m)).map(r=>r.id),
    embargoes:[...embargoes]
  };
}
