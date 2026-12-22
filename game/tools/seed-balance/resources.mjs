import assert from 'node:assert/strict';
import {neverStored} from '../../core/market/stocks.js';
import {LIMIT,levelLimit} from '../../core/finance/investment.js';
import {startMethodOf,stateTechs} from '../start-methods.js';

const pool=type=>LIMIT[type]?.slice(0,2).join(':');
const pools=new Set(Object.keys(LIMIT).map(pool));
const key=(state,type)=>JSON.stringify([state,type]);
const deposit=(row,name)=>row.deposits?.find(d=>d.good===name);
function capacity(row,type){
  const [kind,name]=type.split(':');
  return (kind==='slot'?row.slots?.[name]:deposit(row,name)?.known)??0;
}
function setCap(row,type,qty){
  assert(pools.has(type)&&Number.isSafeInteger(qty)&&qty>capacity(row,type));
  const [kind,name]=type.split(':');
  if(kind==='slot'){
    assert(row.slots?.[name]>0);
    row.slots[name]=qty;
  }else{
    const d=deposit(row,name);
    assert(d&&qty<=d.total);
    d.known=qty;
  }
}
function groupSites(tables,buildings){
  const groups=tables.states.rows.map(()=>new Map());
  for(const b of buildings){
    const state=tables.states.index.get(b.state);
    groups[state].set(b.type,{...b,state,capacity:b.levels});
  }
  return groups;
}

// Called after level edits. Use the final shared pool, including unchanged neighbours.
export function applyResources(changes,states,tables,buildings){
  const view={...tables,states:{...tables.states,rows:states}};
  const groups=groupSites(view,buildings);
  for(const e of changes)if(e.kind==='resource'){
    const s=tables.states.index.get(e.state);
    assert(states[s]?.id===e.state);
    setCap(states[s],e.type,e.qty);
  }
  for(const e of changes)if(e.kind==='level'){
    const group=groups[tables.states.index.get(e.state)],site=group.get(e.type);
    assert(e.type!=='fishery'||states[site.state].seaZone);
    assert(site?.capacity===e.qty&&site.capacity<=levelLimit(view,site,group.values()),JSON.stringify(e));
  }
}

export function proposeProduction(rows,tables,profile,previous=[]){
  if(!profile.production)return [];
  const {maxAdded=10,maxResourceAdded=2,maxResourceDrift=.1}=profile;
  assert([maxAdded,maxResourceAdded].every(n=>Number.isSafeInteger(n)&&n>=0));
  assert(Number.isFinite(maxResourceDrift)&&maxResourceDrift>=0&&maxResourceDrift<=1);
  const stocks=neverStored(tables);
  const states=tables.states.rows.map(r=>({...r,slots:{...r.slots},deposits:r.deposits?.map(d=>({...d}))}));
  const view={...tables,states:{...tables.states,rows:states}};
  const groups=groupSites(tables,tables.startBuildings.rows);
  const techs=stateTechs(tables.nations.rows,states);
  const prior=new Map(),edits=new Map(),makers=new Map();
  for(const e of previous){
    if(e.kind!=='resource'&&e.kind!=='level')continue;
    const s=tables.states.index.get(e.state);
    prior.set(key(e.state,e.type),e);
    if(e.kind==='resource')setCap(states[s],e.type,e.qty);
    else groups[s].set(e.type,{...groups[s].get(e.type),state:s,type:e.type,method:e.method,capacity:e.qty});
  }
  for(const m of tables.methods.rows){
    const b=tables.buildings.rows[tables.buildings.index.get(m.building)];
    if(!b?.start||m.openTech||m.group!=='technique')continue;
    for(const o of m.outputs??[])if(o.qty>0){
      if(!makers.has(o.good))makers.set(o.good,new Map());
      const types=makers.get(o.good);
      if(!types.has(m.building))types.set(m.building,[]);
      types.get(m.building).push(m.id);
    }
  }
  for(const r of rows){
    const g=tables.goods.index.get(r.good);
    if(r.service||g===undefined||stocks[g]||tables.goods.rows[g].local)continue;
    const gap=r.home-r.homeGot+r.inputs-r.inputGot;
    if(!(gap>1e-7)||!makers.has(r.good))continue;
    const s=r.state,row=states[s],state=row.id,group=groups[s];
    const candidates=[...makers.get(r.good)].sort(([a],[b])=>Number(group.has(b))-Number(group.has(a)));
    for(const [type,refs] of candidates){
      const id=key(state,type),site=group.get(type)??{type,state:s,capacity:0};
      if(prior.get(id)?.locked||(type==='fishery'&&!row.seaZone))continue;
      const method=site.method??(site.levels?startMethodOf(tables.methods.rows,type,techs[s]):
        refs.map(ref=>startMethodOf(tables.methods.rows,type,techs[s],ref))
          .find(id=>tables.methods.rows[tables.methods.index.get(id)]?.outputs?.some(o=>o.good===r.good&&o.qty>0)));
      const m=tables.methods.rows[tables.methods.index.get(method)];
      if(!m||m.building!==type||m.openTech||!(m.start||(m.needs?.length&&m.needs.every(t=>techs[s].has(t)))))continue;
      const q=m.outputs?.find(o=>o.good===r.good)?.qty;
      if(!(q>0)||gap<q*(profile.minLevelUse??.5))continue;
      // Joint outputs from levels already proposed this pass also cover this gap.
      const base=site.levels??0,current=prior.get(id)?.qty??base;
      const target=Math.min(base+maxAdded,current+Math.ceil(gap/q));
      if(target<=site.capacity)break;
      let limit=levelLimit(view,site,group.values());
      const resource=pool(type);
      if(resource&&target>limit){
        const rid=key(state,resource),original=capacity(tables.states.rows[s],resource);
        const [kind,name,crop]=LIMIT[type];
        const potential=kind==='dep'?deposit(row,name)?.total??0:original;
        if(!prior.get(rid)?.locked&&potential>0&&maxResourceDrift>0&&(!crop||row.crops?.includes(crop))){
          const budget=Math.min(maxResourceAdded,Math.max(1,Math.floor(potential*maxResourceDrift)));
          const cap=capacity(row,resource);
          const qty=Math.min(original+budget,cap+target-limit,kind==='dep'?potential:Infinity);
          if(qty>cap){
            setCap(row,resource,qty);
            edits.set(rid,{kind:'resource',state,type:resource,qty});
            limit=levelLimit(view,site,group.values());
          }
        }
      }
      const qty=Math.min(target,Math.floor(limit));
      if(qty<=site.capacity)continue;
      group.set(type,{...site,capacity:qty,method});
      edits.set(id,{kind:'level',state,type,method,qty});
      break;
    }
  }
  return [...edits.values()];
}
