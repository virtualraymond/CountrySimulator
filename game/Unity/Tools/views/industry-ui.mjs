import { HOOKS } from '../core/hooks.js';
import { explain } from '../worker/explain/index.js';
import { switchesOf } from '../worker/snapshot.js';
import { answerDetail } from '../worker/detail.js';
import { listServices } from '../core/state.js';
import { band } from '../ui/kit/fmt.js';
import { buildSnapshot } from '../worker/snapshot.js';
import { LIMIT, isArable, hasArable, arableUsed } from '../core/map/land.js';
import { HOLDER } from '../core/money.js';
import { subsidisedOf } from '../core/fiscal/levies.js';
import { operatingSignals, signals } from '../core/labour/market.js';
import { staffNumbers } from '../worker/explain/staff.js';
import { LEVEL_NAMES, LEVEL_FRACTION, fxRate, lawCap, levelAt, levelLock } from '../core/trade/tariffs.js';
import { median } from '../worker/overlays.js';
import { saleOffer } from '../core/fiscal/statebuild.js';
import { levelLimit, liveRetools } from '../core/finance/investment.js';
import { knows, mixLock, stepOpen } from '../core/research/gates.js';
import { canonical, groupsOf, stepsOf, partsOf, groupName, idOf, methodRow, stapleMaker, reachParts, replacePart } from '../core/pm.js';

// Per-level effects in the building-list picker use current prices and wages.
// Unlike the site forecast, a step is compared against the base of its group.
function directoryMethods(w,t,n) {
  const cache=new Map(),busy=liveRetools(w),switching=switchesOf(w),techniques=new Map();
  for(const m of t.methods?.rows??[]){
    if(!techniques.has(m.building))techniques.set(m.building,[]);
    techniques.get(m.building).push(m);
  }
  function effect(parts,group,row){
    const key=idOf(t,parts)+'|'+group+'|'+row.id;
    if(cache.has(key))return cache.get(key);
    const p={...parts,[group]:row.id}, base={...parts};
    const technique=group==='technique';
    if(technique){
      for(const g of groupsOf(t,p.type))if(g!=='technique')p[g]=stepsOf(t,p.type,g)[0]?.id;
    }else base[group]=stepsOf(t,p.type,group)[0]?.id;
    const a=methodRow(t,p.type,idOf(t,p)),z=technique?null:methodRow(t,p.type,idOf(t,base));
    const scale=t.startMeta?.rows?.[0]?.staffMult||1;
    const effects=[];
    for(const field of ['inputs','outputs','staff']){
      const jobs=field==='staff', key=jobs?'profession':'good',table=jobs?t.professions:t.goods;
      const sums=new Map();
      for(const [recipe,sign] of [[a,1],[z,-1]])for(const x of recipe?.[field]??[])
        sums.set(x[key],(sums.get(x[key])??0)+sign*x.qty*scale*(jobs?1:12/52));
      for(const [id,qty] of sums)if(Math.abs(qty)>.0005){
        const index=table.index.get(id);
        effects.push({field,index,name:table.rows[index]?.name??id,qty});
      }
    }
    const result={effects,bureaucracy:technique?row.bureaucracy:0};
    cache.set(key,result);
    return result;
  }
  return (b,i)=>{
    const parts=partsOf(t,b.method),change=switching.get(i);
    const pending=change?partsOf(t,change.to):null;
    if(!parts)return [];
    const plates=[];
    for(const group of groupsOf(t,b.type)){
      const tech=group==='technique';
      const rows=tech?(techniques.get(b.type)??[]):stepsOf(t,b.type,group);
      if(rows.length<(tech?1:2))continue;
      const active=rows.find(r=>r.id===parts[group])??rows[0];
      const value=({effects})=>effects.reduce((sum,{field,index,qty})=>{
        const wage=field==='staff';
        const price=wage?w.labour?.wage?.[b.state*t.professions.rows.length+index]:w.markets.price[b.state*t.goods.rows.length+index];
        return sum+(field==='outputs'?1:-1)*qty*(price??0);
      },0);
      const current=value(effect(parts,group,active));
      const options=rows.map(row=>{
        const result=reachParts(t,{...parts,[group]:row.id},group,r=>stepOpen(w,t,n,r));
        const method=idOf(t,result.parts);
        const lock=busy.has(i)?'Retooling is underway':b.bankHeld?'Bank controlled':mixLock(w,t,n,method,b.state)?.text;
        const info=effect(parts,group,row);
        return {id:row.id,name:row.name,method,lock,delivery:pending?.[group]===row.id?change.got:null,requires:result.with,...info,delta:value(info)-current};
      });
      const rank=row=>tech?row.order??0:row.step??0;
      const fresh=options.filter((o,j)=>!o.lock&&!rows[j].start&&rank(rows[j])>rank(active)).map(o=>o.name);
      plates.push({group,label:groupName(t,b.type,group),id:active.id,name:active.name,options,fresh});
    }
    return plates;
  };
}


// Match snapshot.comingOf and the browser's buildingCore and productivityAverages readers.
export function directoryFacts(w,t,n,worldAverages=false) {
  const methods=worldAverages?null:directoryMethods(w,t,n);
  const byId={}, pending=new Map(), types=new Map();
  let queuedLevels=0,unfunded=0,staff=0,value=0;
  function add({type,state,size,nation}){
    if(nation!==n || !(size>0))return;
    const key=type+'|'+state;
    queuedLevels+=size;
    pending.set(key,(pending.get(key)??0)+size);
  }
  for(const x of w.sites??[]) if(!x.done&&!x.abandoned&&!x.retool){
    add(x);
    if(x.nation===n&&x.stall)unfunded++;
  }
  for(const x of w.fiscal?.queue??[]) if(!(x.leg>=0))add(x);
  // Resource slots shared across types are counted once, as in snapshot.bMax.
  const slotUse=new Map(),slotKey=b=>!b.plot&&LIMIT[b.type]?.[0]==='slot'?b.state+'|'+LIMIT[b.type][1]:null;
  for(const b of w.buildings){
    const key=slotKey(b);
    if(key)slotUse.set(key,(slotUse.get(key)??0)+b.capacity);
  }
  const strikes=new Set((w.politics?.strikes??[]).filter(x=>x.until>w.week).map(x=>x.state));
  w.buildings.forEach((b,i)=>{
    const local=w.states.nation[b.state]===n;
    if(b.plot||b.type==='plots'||(!local&&!worldAverages))return;
    const {E,need}=Array.isArray(b.emp)?staffNumbers(w,t,b):{E:0,need:0};
    if(worldAverages&&E>0){
      const amount=((b.acct?.revenue??0)-(b.acct?.inputs??0))*52;
      const group=types.get(b.type)??{staff:0,value:0};
      group.staff+=E; group.value+=amount; types.set(b.type,group);
      staff+=E; value+=amount;
    }
    if(!local||b.into!=null)return;
    const key=b.type+'|'+b.state;
    const cap=levelLimit(t,b),slot=slotKey(b);
    const limit=Number.isFinite(cap)?(slot?Math.max(0,cap-(slotUse.get(slot)-b.capacity)):cap):null;
    byId[b.id]={plates:methods?.(b,i),limit,staff:E,need,staffFill:need>0?Math.min(1,Math.max(0,E/need)):null,
      reserve:Array.isArray(b.emp)?operatingSignals(w,b).res:null,
      strike:strikes.has(b.state)&&HOOKS.outMult(w,b.state,i)===0,queued:pending.get(key)??0};
    pending.delete(key);
  });
  return {byId,queuedLevels,unfunded,worldAverage:staff>0?value/staff:null,
    typeAverages:Object.fromEntries([...types].map(([id,x])=>[id,x.value/x.staff]))};
}

function registry(w,t,n,own) {
  const {byId,queuedLevels,unfunded,worldAverage,typeAverages}=directoryFacts(w,t,n,true);
  const busy=liveRetools(w), sites=[];
  const baseRecipes=Object.create(null);
  const staffMult=t.startMeta?.rows?.[0]?.staffMult;
  const scale=staffMult>0?staffMult:1;
  const weekly=flows=>flows.map(({good,qty})=>({good,qty:qty*(12/52)*scale}));
  w.buildings.forEach((b,i)=>{
    if(!own.has(b.state) || b.plot || b.type==='plots' || b.into!=null) return;
    const {id,type,method,capacity,run}=b;
    const options=[];
    if(!busy.has(i) && !b.bankHeld) for(const m of t.methods?.rows ?? []){
      if(m.building!==type) continue;
      const change=replacePart(t,method,m.id);
      if(!change) continue;
      const result=reachParts(t,change,'technique',r=>stepOpen(w,t,n,r));
      const target=idOf(t,result.parts);
      if(target===canonical(t,method) || mixLock(w,t,n,target,b.state)) continue;
      options.push({id:m.id,name:m.name,method:target,requires:result.with});
    }
    const owner=b.ownerType===HOLDER.TREASURY?'Government':b.ownerNation!=null&&b.ownerNation!==n?'Foreign':'Private';
    const recipe=methodRow(t,type,method),parts=partsOf(t,method);
    // Fallback rows name the goods but cannot establish quantities for an unresolved method.
    if(parts?.type===type && recipe?.building===type && !baseRecipes[method] &&
        Array.isArray(recipe.inputs) && Array.isArray(recipe.outputs))
      baseRecipes[method]={inputs:weekly(recipe.inputs),outputs:weekly(recipe.outputs)};
    const plates=parts?groupsOf(t,type).filter(g=>g==='technique'||stepsOf(t,type,g).length>1).map(g=>parts[g]):[];
    sites.push({id,type,method,capacity,levels:b.levels,...byId[id],plates,worldAverage,typeAverage:typeAverages[type],run,state:t.states.rows[b.state].id,
      owner,cash:b.cash,
      profit:b.acct?.profit,inputs:b.acct?.inputs,wages:b.acct?.wages,
      consumes:recipe?.inputs?.map(x=>x.good)??[],makes:recipe?.outputs?.map(x=>x.good)??[],
      subsidised:!!subsidisedOf(w,n,b),idle:!!b.mothballed,
      revenue:b.acct?.revenue,closed:!!b.closed,short:!!b.short,sale:saleOffer(w,t,b,n),options});
  });
  return {sites,baseRecipes,queuedLevels,unfunded};
}
// Read-only projection. National prices use the capital while orders and stocks
 // cover the entire country, matching the Market and its outliner.
import { plotWorkers } from '../core/labour/plots.js';
import * as people from '../core/people.js';
import { trends } from './construction.mjs';

// State overview tiles follow the browser's snapshot and smodel presentation.
const outputHistory = new WeakMap();
export function recordIndustry(sim) {
  const w=sim.world, points=outputHistory.get(sim) ?? [];
  if(points.at(-1)?.week===w.week) return;
  const pending=observers.get(sim);
  if(pending) {
    const {tally,n}=pending, book=tally.last(w,n);
    if(book && book.week===w.week-1) completed.set(sim,{last:(world,me)=>
      world===sim.world && me===n && world.week===book.week+1 ? book : null});
    else completed.delete(sim);
    observers.delete(sim);
  }
  const output=new Float64Array(w.dims.nStates);
  const siteData=new Float32Array(3*w.buildings.length);
  w.buildings.forEach((b,i)=>{
    output[b.state]+=(b.acct?.revenue??0)-(b.acct?.inputs??0);
    siteData[3*i]=b.acct?.profit??0;
    siteData[3*i+1]=b.acct?.made??0;
    for(const v of b.emp??[])siteData[3*i+2]+=v;
  });
  points.push({week:w.week,output,siteData});
  if(points.length>52) points.shift();
  outputHistory.set(sim,points);
}

function stateBooks(sim,states) {
  const {world:w,tables:t}=sim, history=outputHistory.get(sim) ?? [];
  const rows = new Map(states.map(s=>{
    const workforce = (t.professions?.rows ?? []).flatMap(({id,name},p)=>{
      const k=people.groupOf(w,s,p), heads=w.households.heads[k];
      return [{id,name:name||id,heads,living:people.solOf(w,k),food:people.fed(w,s,p),
        wage:w.labour?.wage?.[k],vacant:w.labour?.vacant?.[k],real:w.households.cpi?.[s]>0?w.labour?.wage?.[k]/w.households.cpi[s]:null,
        literacy:w.pop?.lit?.[k],plots:w.households.onPlot?.[k],employed:w.households.employed[k],jobless:people.joblessGroup(w,s,p)}];
    });
    // Chrome's census table includes every profession (e.g. officers at
    // zero heads with a posted wage). The composition legend excludes them.
    const professions=workforce.filter(row=>row.heads>0);
    const heads=professions.reduce((a,r)=>a+r.heads,0);
    return [s,{id:t.states.rows[s].id,professions,workforce,heads,output:0,history:history.map(x=>x.output[s]),taxes:w.flows.taxState?.[s],
      crowd:w.labour?.plotP0?.[s]>0 ? (w.households.rural?.[s] ? plotWorkers(w,t,s,w.labour.coOwnS?.[s]??0) : 0)/w.labour.plotP0[s] : null,jobless:people.jobless(w,s),fed:people.fedState(w,s),
      living:heads>0 ? professions.reduce((a,r)=>a+r.heads*r.living,0)/heads : null,
      transport:0,used:0}];
  }));
  for(const b of w.buildings) {
    const row=rows.get(b.state);
    if(!row) continue;
    row.output+=((b.acct?.revenue??0)-(b.acct?.inputs??0))*52;
    if(t.buildings?.rows[t.buildings.index.get(b.type)]?.group==='Transport' && b.levels>0) {
      row.transport+=b.levels;
      row.used+=b.levels*Math.max(0,Math.min(1,b.run??1));
    }
  }
  return Object.fromEntries([...rows.values()].map(r=>[r.id,r]));
}

import { ordersRows, ordersTally } from '../worker/orders.js';

// Keep the completed book visible while the next week runs. Midweek views
// read a copy of the opening world, so key by campaign, nation and week.
const observers=new WeakMap(), completed=new WeakMap();
export function industryObserver(sim,n) {
  const tally=ordersTally(()=>n);
  observers.set(sim,{tally,n});
  return tally.observe;
}
export function industryOrders(sim) {
  return completed.get(sim);
}

// As in bmodel.productivityAverages, compare annual value added per
// thousand employees, ranking ties in the original building order.
function comparisons(w,t,site) {
  let all=0,workers=0,type=0,staff=0;
  const rows=[],peers=[];
  for(const b of w.buildings) {
    if(b.plot||b.type==='plots')continue;
    // bpage.find passes siteModel({any:true}) to rankOf. Unlike the separate
    // productivity rank, balance includes sites without a current workforce.
    if(b.type===site.type && b.into==null)peers.push(b);
    if(!Array.isArray(b.emp))continue;
    const heads=staffNumbers(w,t,b).E*1000;
    if(!(heads>0))continue;
    const value=((b.acct?.revenue??0)-(b.acct?.inputs??0))*52*1000;
    all+=value;workers+=heads;
    if(b.type===site.type){type+=value;staff+=heads;}
    rows.push({b,p:value/heads});
  }
  rows.sort((a,b)=>b.p-a.p);
  const same=rows.filter(r=>r.b.type===site.type);
  const rank=list=>list.findIndex(r=>r.b===site)+1||null;
  peers.sort((a,b)=>(b.acct?.profit??-Infinity)-(a.acct?.profit??-Infinity));
  return {balanceRank:peers.indexOf(site)+1||null,balancePeers:peers.length,
    rankAll:rank(rows),ofAll:rows.length,rankType:rank(same),ofType:same.length,
    typeAvg:staff?type/staff:null,allAvg:workers?all/workers:null};
}

import { stateMood } from '../ui/screens/radicals.js';

// Project the method and step rows used by gmodel. Count queued levels by
// building type, but current levels only by the recipe actually in use.
function applications(w,t,n,own) {
  const rows=new Map(), levels=new Map(), active=new Map(), coming=new Map();
  const key=(state,good)=>state+'|'+good;
  function add(map,k,qty){map.set(k,(map.get(k)??0)+qty);}
  for(const b of w.buildings) {
    if(!own.has(b.state)||b.plot||b.type==='plots'||b.into!=null)continue;
    const method=methodRow(t,b.type,b.method);
    for(const id of String(b.method).split('+'))add(active,id,1);
    for(const id of new Set(method?.outputs?.map(o=>o.good)))add(levels,key(b.state,id),b.levels??b.built??0);
  }
  const products=new Map();
  for(const row of [...(t.methods?.rows??[]),...(t.methodsteps?.rows??[])]) {
    const type=row.building;
    if(!type||row.group==='alias'||(row.delta&&type==='plots'))continue;
    const def=t.buildings.rows[t.buildings.index.get(type)];
    const needs=[...new Set([...(row.needs??[]),...(row.delta?[]:def?.unlockTechs??[])])]
      .filter(id=>t.techs&&!knows(w,t,n,id));
    for(const side of ['outputs','inputs'])for(const x of (row.delta??row)[side]??[]) {
      if(!(x.qty>0))continue;
      if(!rows.has(x.good))rows.set(x.good,[]);
      rows.get(x.good).push({side,type,name:row.name??row.id,qty:x.qty,needs,sites:active.get(row.id)??0});
      if(side==='outputs'&&!row.delta){
        if(!products.has(type))products.set(type,new Set());
        products.get(type).add(x.good);
      }
    }
  }
  for(const x of [...(w.sites??[]),...(w.fiscal?.queue??[])]) {
    if(!own.has(x.state)||x.abandoned||x.done||x.type==='plots')continue;
    for(const id of products.get(x.type)??[])add(coming,key(x.state,id),x.size??0);
  }
  return (id,item)=>{
    item.uses=(rows.get(id)??[]).sort((a,b)=>Number(!!a.needs.length)-Number(!!b.needs.length)||b.sites-a.sites);
    item.maker=item.uses.find(x=>x.side==='outputs'&&!x.needs.length)?.type??null;
    const limit=LIMIT[item.maker];
    for(const state of own) {
      const row=t.states.rows[state],local=item.local[row.id];
      local.levels=levels.get(key(state,id))??0;
      local.queued=coming.get(key(state,id))??0;
      local.host=!!item.maker&&(!limit||(limit[0]==='dep'?
        row.deposits?.some(d=>d.good===limit[1]&&d.known>0)===true:
        row.slots?.[limit[1]]>0&&(!limit[2]||row.crops?.includes(limit[2])===true)));
    }
  };
}

// Match goodcard.goodFacts when no settled order tally is available. The
// primary output gives throughput, not sell orders, so keep these as estimates.
function throughputs(w,t,own) {
  const out=new Map();
  for(const b of w.buildings) {
    if(!own.has(b.state)||!b.method) continue;
    const recipe=methodRow(t,b.type,b.method);
    const primary=recipe?.outputs?.[0]?.qty;
    if(!(primary>0)) continue;
    const k=(b.acct?.made || b.acct?.sold || 0)/primary;
    for(const side of ['outputs','inputs']) for(const {good,qty} of recipe[side]??[]) {
      if(!(qty>0)) continue;
      if(!out.has(good)) out.set(good,{outputs:new Map(),inputs:new Map()});
      const book=out.get(good)[side];
      if(!book.has(b.type)) book.set(b.type,{type:b.type,levels:0,amount:0});
      const row=book.get(b.type);
      row.amount+=k*qty;
      row.levels+=(b.plot?b.built:b.levels)??0;
    }
  }
  return out;
}

// Match the browser building process lines. Physical throughput is separate
// from sales and purchases because stocked goods can cross weeks.
function siteProcess(w,t,b) {
  const method=methodRow(t,b.type,b.method);
  if(!method)return null;
  const throughput=(b.run??1)*(b.inFactor??1);
  function lines(parts,total,made) {
    const rows=(parts??[]).filter(x=>x.qty>0).map(({good,qty})=>{
      const g=t.goods.index.get(good);
      const price=g==null?0:w.markets.price[b.state*w.dims.nGoods+g];
      return {good,price,qty:qty*b.capacity*throughput};
    });
    const units=rows.reduce((sum,x)=>sum+x.qty,0);
    const scale=Number.isFinite(made)&&units>0?made/units:1;
    const worth=rows.reduce((sum,x)=>sum+x.qty*scale*x.price,0);
    return rows.map(({good,price,qty})=>({good,price,qty:qty*scale,
      value:!Number.isFinite(total)?qty*scale*price:worth>0?total*qty*scale*price/worth:total/rows.length}));
  }
  const a=b.acct??{};
  return {throughput,inputs:lines(method.inputs,a.inputs??0),outputs:lines(method.outputs,a.revenue??0,a.made??0)};
}

export function industry(sim, n, route, selected, hhBuy) {
  const {world:w,tables:t}=sim;
  const states = t.states.rows.flatMap((_,s)=>w.states.nation[s]===n ? [s] : []);
  const own = new Set(states);
  if (route==='registry') return registry(w,t,n,own);
  if(route==='site'){
    const index=w.buildings.findIndex(b=>b.id===selected && own.has(b.state));
    if(index<0) return {record:null};
    const record=answerDetail({sim,me:n,hhBuy},{what:'building',id:String(index)});
    const {shares,levels,nudges,loans,workforce,hires,staffShort,stockView,trade,admin}=record;
    const history=(outputHistory.get(sim)??[]).filter(x=>x.siteData.length>3*index)
      .map(x=>({week:x.week,profit:x.siteData[3*index],made:x.siteData[3*index+1],staff:x.siteData[3*index+2]}));
    const b=w.buildings[index];
    return {record:{bstaff:explain({sim,me:n},'bstaff:'+selected),buse:explain({sim,me:n},'buse:'+selected),
      methods:record.methods,staffFill:b.staffFill,bOutM:HOOKS.outMult(w,b.state,index),
      bReserve:Array.isArray(b.emp)?operatingSignals(w,b).res:null,...comparisons(w,t,b),
      shares,levels,nudges,loans,workforce,hires,staffShort,stockView,trade,admin,history,
      process:siteProcess(w,t,w.buildings[index])}};
  }
  // The desk's common state indices cover domestic holdings. For a foreign
  // visit, append only the requested state and keep population aligned.
  const target=route==='state'?t.states.index.get(selected):undefined;
  const foreign=target!==undefined && !own.has(target);
  if(foreign) states.push(target);
  const extra=foreign?{foreign:t.nations.rows[w.states.nation[target]]?.id??'unclaimed',
    states:states.map(s=>t.states.rows[s].id),population:states.map(s=>w.households.pop[s])}:{};
  const sites = route==='state' ? w.buildings
    .filter(b=>(own.has(b.state)||b.state===target) && !b.plot && b.into==null)
    .map(({id,type,state,method,levels,capacity,staffFill,run,acct,closed,short})=>({
      id,type,state:t.states.rows[state].id,method,levels,capacity,staffFill,run,
      revenue:acct?.revenue,closed:!!closed,short:!!short
    })) : [];
  if (!states.length) return {sites,commodities:[]};
  const capital = t.states.index.get(t.nations.rows[n].capital);
  const cap = own.has(capital) ? capital : states[0];
  if(route==='state') {
    const s=target??cap, hv=w.harvest?.on?w.harvest:null;
    const snapshot=buildSnapshot(sim,{me:n,compactRoutes:true}).arrays;
    const detail=answerDetail({sim,me:n},{what:'state',id:t.states.rows[s].id});
    extra.census=Object.fromEntries(['hhCash','onPlot','literacy','disease','births','deaths','migIn','migOut','cityShare','rent','housing','jobless','fed'].map(k=>[k,snapshot[k]?.[s]]));
    extra.top=detail.topGoods.map(x=>x.good);
    extra.short=detail.short;
    const services=listServices(t), sv=w.services;
    extra.services=services.map(({id},k)=>{
      const i=s*services.length+k;
      const name=t.services?.rows[t.services.index.get(id)]?.name??t.goods.rows[t.goods.index.get(id)]?.name??id;
      return {id,name,service:true,price:sv.price[i],base:sv.base[i],supply:sv.supply[i],demand:sv.demand[i],
        band:sv.band[i]>0?'At ceiling':sv.band[i]<0?'Below cost':''};
    });
    extra.staple=(t.goods.rows.find(x=>x.category==='staple')??t.goods.rows[0]).id;
    extra.buildingCount=w.buildings.filter(b=>b.state===s&&b.into==null).length;
    const byId=new Map(sites.map(b=>[b.id,b]));
    for(const {index:i,id,type} of detail.buildings){
      const b=byId.get(id);
      if(!b)continue;
      const group=t.buildings.rows[t.buildings.index.get(type)]?.group??'';
      const emp=snapshot.bEmp?.[i],profit=snapshot.bProfit?.[i];
      Object.assign(b,{staff:emp,need:snapshot.bNeed?.[i],profit,perWorker:emp>0?profit/(emp*1000):null,
        costs:snapshot.bWages[i]+snapshot.bInputs[i],idle:!!snapshot.bMothballed?.[i],strike:!!snapshot.bStrike?.[i],
        town:group.startsWith('Town'),category:isArable(type)?'Agriculture':/^(Land|Mines)/.test(group)?'Resource':
          /^(Transport|Public)/.test(group)?'Development':'Urban Buildings'});
    }
    const p=w.politics;
    extra.mood=stateMood({pHead:w.households.heads,radG:p?.rad,loyG:p?.loy,gainR:p?.gainR,
      gainL:p?.gainL,monthHeads:p?.monthHeads},s,t.professions?.rows?.length??0);
    if(extra.mood?.srcR) delete extra.mood.srcR.hunger;
    extra.land={
      farmed:hasArable(t,s)?arableUsed(w,s):null,
      jobs:snapshot.plotJobs?.[s],worked:snapshot.plotWork?.[s],works:snapshot.works?.[w.states.nation[s]],
      relations:foreign?snapshot.relations?.[n*w.dims.nNations+w.states.nation[s]]:undefined,
      harvest:hv?{year:hv.year,q:hv.q[s],outlook:hv.outlook[s],disaster:hv.disaster[s]}:null,
      projects:detail.sites,waiting:detail.queued
    };
  }
  const m = w.markets, h = w.stocks, count = t.goods.rows.length;
  const details=route==='good'?applications(w,t,n,own):null;
  const amountsByType=route==='good'?throughputs(w,t,own):null;
  const cleared=route==='good' && m.supply.some((q,i)=>q+m.demand[i]>0);
  const commodities = t.goods.rows.flatMap(({id,name,kind},g)=>{
    if (!t.services && (kind==='freight' || kind==='service')) return [];
    const idx = cap*count+g;
    const item = {id,name:name || id,price:m.price[idx],base:m.base[idx],supply:0,demand:0,stock:0};
    if (route==='good' || route==='state') {
      item.local = {};
      item.maker=stapleMaker(t,id);
    }
    for (const s of states) {
      const i = s*count+g, shelf = h.qty[i], inputs = h.inQty?.[i] ?? 0, store = h.store[i];
      item.supply += m.supply[i];
      item.demand += m.demand[i];
      item.stock += shelf+inputs+store;
      if (item.local) item.local[t.states.rows[s].id] = {
        price:m.price[i],base:m.base[i],supply:m.supply[i],demand:m.demand[i],fill:m.fill[i],
        band:m.band[i]>0?'Short':m.band[i]<0?'Glut':band(m.base[i]>0?m.price[i]/m.base[i]:null).word,
        last:m.lastPrice?.[i],made:w.flows.made?.[i]??m.supply[i],used:w.flows.used?.[i]??m.demand[i],
        imp:w.flows.shippedIn?.[i]??0,exp:w.flows.shippedOut?.[i]??0,balance:m.supply[i]-m.demand[i],
        stock:shelf+inputs+store,shelf,inputs,store,spoiled:w.flows.spoiled[i]
      };
    }
    if(route==='state') {
      const samples=trends(sim).series({field:'price',index:(target??cap)*count+g}).values[0];
      const priced=samples.filter(v=>v>0&&Number.isFinite(v));
      if(priced.length>1){item.change=priced.at(-1)/priced[0]-1;item.span=samples.length;}
    }
    if (route==='good') {
      details(id,item);
      item.overseas=answerDetail({sim,me:n},{what:'overseasPrices',args:{good:id}});
      item.history=trends(sim).series({field:'price',index:idx}).values[0];
      const production = new Map(), prices=[];
      const bySide=side=>Array.from(amountsByType.get(id)?.[side]?.values()??[]).sort((a,b)=>b.amount-a.amount);
      const tally=industryOrders(sim);
      const orders=ordersRows(w,t,tally,g,n);
      if(orders.week!=null) {
        for(const row of [...orders.buy,...orders.sell])for(const part of row.parts??[])
          if(part.region)part.regionName=t.overseas_regions?.rows.find(x=>x.id===part.region)?.name??part.region;
        item.orders=orders;
      }
      item.sold=bySide('outputs');
      item.bought=bySide('inputs');
      const law=w.nations.tariffLevel?.[n]??0;
      const tariff=(dir,key)=>({level:levelAt(w,dir,n,g),...levelLock(w,dir,n,g),
        steps:[3,2,1,0,-1,-2,-3].map(level=>{
          const cap=lawCap(law,key+(level<0?'S':'T'));
          return {level,name:LEVEL_NAMES[level],cap,rate:cap*LEVEL_FRACTION[Math.abs(level)]};
        })});
      item.duty=w.fiscal?.duty?.[n*count+g]??0;
      item.net=(w.nations.dutyImp?.[n*count+g]??0)+(w.nations.dutyExp?.[n*count+g]??0);
      item.tariffs=[tariff('import','imp'),tariff('export','exp')];
      let supply=0, demand=0;
      for (let s=0;s<t.states.rows.length;s++) {
        const i=s*count+g, owner=w.states.nation[s];
        if(cleared ? m.supply[i]+m.demand[i]>0 : m.price[i]>0)
          prices.push({state:t.states.rows[s].id,price:m.price[i]*fxRate(w,owner,n),own:owner===n});
        production.set(owner,(production.get(owner) ?? 0)+(w.flows.made ?? m.supply)[i]);
        supply+=m.supply[i];
        demand+=m.demand[i];
      }
      const made = production.get(n) ?? 0, amounts = [...production.values()];
      const cheap=prices.slice().sort((a,b)=>a.price-b.price),dear=prices.sort((a,b)=>b.price-a.price);
      const abroad=list=>list.slice(0,40).filter(x=>!x.own).slice(0,3);
      item.world = {cheap:cheap.slice(0,5),dear:dear.slice(0,5),
        buy:abroad(cheap).filter(x=>x.price<item.price),sell:abroad(dear).filter(x=>x.price>item.price),
        median:cheap.length?median(cheap.map(x=>x.price)):null,
        spread:cleared && cheap[0]?.price>0?dear[0].price/cheap[0].price:null,
        supply,demand,made,total:amounts.reduce((a,b)=>a+b,0),
        rank:1+amounts.filter(q=>q>made).length, producers:amounts.filter(q=>q>0).length};
      item.needs=(t.needs?.rows??[]).filter(row=>row.goods?.some(x=>x.good===id)).map(row=>{
        const on=['subsistence','basic','comfortable','prosperous'].filter(k=>row.basket?.[k]>0);
        return {name:row.name??row.id,from:row.values?row.values.findIndex(v=>v>0)+1:on[0],
          to:row.values?row.values.findLastIndex(v=>v>0)+1:on.at(-1),wealth:!!row.values};
      });
    }
    return [item];
  });
  return {...extra,sites,commodities,capital:t.states.rows[cap].id,books:route==='state' ? stateBooks(sim,states) : undefined};
}
