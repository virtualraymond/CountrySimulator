import { lawCap, levelAt, levelLock, LEVEL_FRACTION } from '../core/trade/tariffs.js';
import { stepOpen } from '../core/research/gates.js';
import { listServices } from '../core/state.js';
import { fedState } from '../core/people.js';
import { labourParams, stapleGood } from '../core/labour/params.js';

// The desktop Market asks for this only while open. Keep indices aligned with
// describe('markets') and count only actual shipments that crossed our border.
export function marketUI(sim,n) {
  const {world:w,tables:t}=sim, owners=w.states.nation, m=w.markets;
  const states=t.states.rows.flatMap((_,s)=>owners[s]===n?[s]:[]);
  const width=t.goods.rows.length;
  const local = (a,k=width)=>states.flatMap(s=>Array.from(a.subarray(s*k,(s+1)*k)));
  const stocks={};
  for(const [key,arr] of Object.entries({shelf:w.stocks.qty,inputs:w.stocks.inQty,stores:w.stocks.store,
    spoiled:w.flows.spoiled,made:w.flows.made,pipeline:w.invest?.pipeline})) if(arr) stocks[key]=local(arr);

  const incoming=new Map(), imports=new Map(), exports=new Map();
  for(const r of w.trade?.routes??[]) {
    const from=r.src>=0 && owners[r.src]===n, to=r.dst>=0 && owners[r.dst]===n;
    if(to) {
      const i=r.dst*width+r.good;
      if(!incoming.has(i)) incoming.set(i,[]);
      incoming.get(i).push(r);
    }
    if(r.blocked || !(r.avg>0) || from===to) continue;
    const totals=from?exports:imports, i=(from?r.src:r.dst)*width+r.good;
    totals.set(i,(totals.get(i)??0)+r.avg);
  }
  for(const [key,totals] of Object.entries({imports,exports}))
    stocks[key]=states.flatMap(s=>Array.from({length:width},(_,g)=>totals.get(s*width+g)??0));

  // Match Market's Unfilled tab. A route carrying domestic goods can also
  // supply a local shortage even though it is absent from the border totals.
  const losses=[];
  states.forEach((s,state)=>{
    for(let g=0;g<width;g++){
      const i=s*width+g,d=m.demand[i],lost=d*Math.max(0,1-m.fill[i]);
      if(!(lost>0) || lost<d*.005) continue;
      const routes=incoming.get(i)??[];
      const live=routes.filter(x=>!x.blocked && (x.flow>.01 || x.target>.01 || x.order>.01));
      const sum=k=>live.reduce((a,x)=>a+(x[k]||0),0);
      const flow=sum('flow'),target=sum('target'),order=sum('order'),blocked=routes.find(x=>x.blocked);
      const cause=blocked && flow<.01?'Blocked':!live.length?'No route':order>.01 && sum('bought')<order*.95?
        'Supply short':target>.01 && flow<target*.9?'Growing':'At capacity';
      losses.push({state,g,lost,worth:lost*m.price[i],cause,block:cause==='Blocked'?blocked.blocked:null});
    }
  });
  const output=new Float64Array(owners.length);
  for(const b of w.buildings) if(owners[b.state]===n)
    output[b.state]+=(b.acct?.revenue??0)-(b.acct?.inputs??0);
  const services=listServices(t),service={};
  for(const key of ['price','base','band','supply','demand','fill'])
    if(w.services[key]) service[key]=local(w.services[key],services.length);
  service.rows=services.map(({id})=>({id,name:t.services?.rows[t.services.index.get(id)]?.name??
    t.goods.rows[t.goods.index.get(id)]?.name??id}));
  const food=[];
  if(w.markets.hhFill && w.households?.heads) {
    const staple=stapleGood(t,labourParams(t));
    for(const s of states){
      const professions=w.households.heads.length/owners.length;
      let heads=0;
      for(let p=0;p<professions;p++) heads+=Math.max(0,w.households.heads[s*professions+p]);
      food.push({heads,
        fed:fedState(w,s,staple>=0?w.markets.hhFill[s*width+staple]:1)});
    }
  }
  const rank=t.goods.rows.map((_,g)=>{
    const by=new Map();
    for(let s=0;s<owners.length;s++) by.set(owners[s],(by.get(owners[s])??0)+(w.flows.made??m.supply)[s*width+g]);
    const quantities=[...by.values()],total=quantities.reduce((a,b)=>a+b,0),own=by.get(n)??0;
    return own>0?{rank:1+quantities.filter(x=>x>own).length,share:own/total}:null;
  });
  // Include optional production steps, as in the Market catalogue.
  const sites=new Map(), outputs=new Map();
  for(const b of w.buildings) if(owners[b.state]===n) sites.set(b.type,(sites.get(b.type)??0)+1);
  function add(row,products){
    const type=row.building;
    if(!type)return;
    for(const {good,qty} of products??[]) if(qty>0){
      if(!outputs.has(good)) outputs.set(good,new Map());
      const types=outputs.get(good);
      types.set(type,types.get(type)||!t.techs||stepOpen(w,t,n,row));
    }
  }
  for(const row of t.methods?.rows??[]) add(row,row.outputs);
  for(const row of t.methodsteps?.rows??[]) add(row,row.delta?.outputs);
  const makers=t.goods.rows.map(({id})=>Array.from(outputs.get(id)??[],([type,open])=>({
    type,open,sites:sites.get(type)??0
  })).sort((a,b)=>b.sites-a.sites));
  const terms={};
  if(w.trade){
    const law=w.nations.tariffLevel?.[n]??0;
    for(const dir of ['import','export']){
      const levels=t.goods.rows.map((_,g)=>({level:levelAt(w,dir,n,g),...levelLock(w,dir,n,g)}));
      const rates=[-3,-2,-1,0,1,2,3].map(k=>k===0?0:
        lawCap(law,dir.slice(0,3)+(k>0?'T':'S'))*LEVEL_FRACTION[Math.abs(k)]);
      terms[dir]={levels,rates};
    }
    for(const cmd of sim.inbox??[])if(cmd.nation===t.nations.rows[n].id && cmd.kind==='setTariffLevel'){
      const entry=terms[cmd.args.dir]?.levels[t.goods.index.get(cmd.args.good)];
      if(entry)entry.pending=cmd.args.level;
    }
  }
  return {output:states.map(s=>output[s]),stocks,service,rank,losses,food,terms,makers};
}
