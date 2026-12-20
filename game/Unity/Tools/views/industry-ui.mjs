import { saleOffer } from '../core/fiscal/statebuild.js';
import { liveRetools } from '../core/finance/investment.js';
import { mixLock, stepOpen } from '../core/research/gates.js';
import { canonical, idOf, reachParts, replacePart } from '../core/pm.js';

function registry(w,t,n,own) {
  const busy=liveRetools(w), sites=[];
  w.buildings.forEach((b,i)=>{
    if(!own.has(b.state) || b.plot) return;
    const {id,type,method,capacity,staffFill,run}=b;
    const options=[];
    if(!busy.has(i) && !b.bankHeld) for(const m of t.methods?.rows ?? []){
      if(m.building!==type) continue;
      const change=replacePart(t,method,m.id);
      if(!change) continue;
      const result=reachParts(t,change,'technique',r=>stepOpen(w,t,n,r.id));
      const target=idOf(t,result.parts);
      if(target===canonical(t,method) || mixLock(w,t,n,target,b.state)) continue;
      options.push({id:m.id,name:m.name,method:target,requires:result.with});
    }
    sites.push({id,type,method,capacity,staffFill,run,state:t.states.rows[b.state].id,
      revenue:b.acct?.revenue,closed:!!b.closed,short:!!b.short,sale:saleOffer(w,t,b,n),options});
  });
  return {sites};
}
// Read-only projection. National prices use the capital while orders and stocks
 // cover the entire country, matching the Market and its outliner.
export function industry({world:w,tables:t}, n, route) {
  const states = t.states.rows.flatMap((_,s)=>w.states.nation[s]===n ? [s] : []);
  const own = new Set(states);
  if (route==='registry') return registry(w,t,n,own);
  const sites = route==='state' ? w.buildings
    .filter(b=>own.has(b.state) && !b.plot)
    .map(({id,type,state,method,capacity,staffFill,run,acct,closed,short})=>({
      id,type,state:t.states.rows[state].id,method,capacity,staffFill,run,
      revenue:acct?.revenue,closed:!!closed,short:!!short
    })) : [];
  if (!states.length) return {sites,commodities:[]};
  const capital = t.states.index.get(t.nations.rows[n].capital);
  const cap = own.has(capital) ? capital : states[0];
  const m = w.markets, h = w.stocks, count = t.goods.rows.length;
  const commodities = t.goods.rows.flatMap(({id,name,kind},g)=>{
    if (!t.services && (kind==='freight' || kind==='service')) return [];
    const idx = cap*count+g;
    const item = {id,name:name || id,price:m.price[idx],base:m.base[idx],supply:0,demand:0,stock:0};
    if (route==='good' || route==='state') item.local = {};
    for (const s of states) {
      const i = s*count+g, shelf = h.qty[i], inputs = h.inQty?.[i] ?? 0, store = h.store[i];
      item.supply += m.supply[i];
      item.demand += m.demand[i];
      item.stock += shelf+inputs+store;
      if (item.local) item.local[t.states.rows[s].id] = {
        price:m.price[i],base:m.base[i],supply:m.supply[i],demand:m.demand[i],fill:m.fill[i],
        stock:shelf+inputs+store,shelf,inputs,store,spoiled:w.flows.spoiled[i]
      };
    }
    if (route==='good') {
      const production = new Map();
      let supply=0, demand=0;
      for (let s=0;s<t.states.rows.length;s++) {
        const i=s*count+g, owner=w.states.nation[s];
        production.set(owner,(production.get(owner) ?? 0)+(w.flows.made ?? m.supply)[i]);
        supply+=m.supply[i];
        demand+=m.demand[i];
      }
      const made = production.get(n) ?? 0, amounts = [...production.values()];
      item.world = {supply,demand,made,total:amounts.reduce((a,b)=>a+b,0),
        rank:1+amounts.filter(q=>q>made).length, producers:amounts.filter(q=>q>0).length};
      item.needs = (t.needs?.rows ?? []).filter(row=>row.goods?.some(x=>x.good===id)).map(row=>row.name ?? row.id);
    }
    return [item];
  });
  return {sites,commodities,capital:t.states.rows[cap].id};
}
