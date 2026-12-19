import {args,cli,print} from './ledger/common.mjs';
import {loadTables} from '../data/load.js';
import {createSim} from '../core/tick.js';
import {recipeOf} from '../core/production.js';
import {eosMult} from '../core/scale.js';

// Reachability in both directions groups mutually dependent goods without
// assuming every alternative method consumes every input simultaneously.
export function network(records,good) {
  const up=new Map(),down=new Map();
  function link(map,x,y) {
    if(!map.has(x)) map.set(x,new Set());
    map.get(x).add(y);
  }
  for(const r of records) for(const x of Object.keys(r.inputs)) for(const y of Object.keys(r.outputs)) {
    link(up,y,x); link(down,x,y);
  }
  function reach(map,start) {
    const seen=new Set([start]);
    for(const x of seen) for(const y of map.get(x)??[]) seen.add(y);
    return seen;
  }
  const upstream=reach(up,good),downstream=reach(down,good);
  const seen=new Set(),cycles=[];
  for(const x of [...upstream,...downstream]) if(!seen.has(x)) {
    const from=reach(down,x),group=[...reach(up,x)].filter(y=>from.has(y)).sort();
    for(const y of group) seen.add(y);
    if(group.length>1||up.get(x)?.has(x)) cycles.push(group);
  }
  upstream.delete(good);downstream.delete(good);
  return {upstream:[...upstream].sort(),downstream:[...downstream].sort(),cycles};
}
export function trace(T,w,o) {
  const good=o.good, records=[];
  for (const [id,table] of [[good,T.goods],[o.nation,T.nations],[o.state,T.states]])
    if(id&&!table.index.has(id)) throw Error('Unknown selection '+id);
  const selected=s=>(!o.state||s.id===o.state)&&(!o.nation||s.nation===o.nation);
  if (!T.states.rows.some(selected)) throw Error('No state in selection');
  for(const b of w.buildings) {
    const state=T.states.rows[b.state];
    if(!selected(state)||b.plot||b.closed||b.into!=null||!(b.capacity>0)) continue;
    const recipe=recipeOf(T,b), scale=b.capacity*eosMult(w,T,b);
    function rates(lines) {
      const r={};
      for(const item of lines) if(item.item.kind==='good' && item.perCap>0) {
        const key=T.goods.rows[item.item.idx].id;
        r[key]=(r[key]??0)+scale*item.perCap;
      }
      return r;
    }
    const inputs=rates([...(recipe.inputs??[]),...(recipe.runGoods??[])]);
    const outputs=rates(recipe.outputs??[]);
    records.push({state:state.id,nation:state.nation,type:b.type,method:b.method,levels:b.capacity,
      inputs,outputs,recent:b.outAvg?.[good]??null});
  }
  const flows={incoming:0,outgoing:0,internal:0};
  for(const f of T.startFlows.rows) {
    const [pair,id]=f.id.split(':');
    if(id!==good) continue;
    const [a,b]=pair.split('>').map(k=>T.states.rows[T.states.index.get(k)]);
    const from=a&&selected(a),to=b&&selected(b);
    if (from||to) flows[from&&to?'internal':from?'outgoing':'incoming']+=f.qtyWeek??0;
  }
  const rows=k=>records.filter(r=>r[k][good]>0).sort((a,b)=>b[k][good]-a[k][good]);
  const makers=rows('outputs'), users=rows('inputs');
  return {good,...network(records,good),makers,users,flows,
    output:makers.reduce((n,r)=>n+r.outputs[good],0),input:users.reduce((n,r)=>n+r.inputs[good],0)};
}
cli(import.meta.url,async()=>{
  const o=args('supply-chain');
  if(o.help) return console.log('supply-chain.mjs --good ID [--nation ID --state ID --limit N --json]');
  if(!o.good) throw Error('Supply --good ID');
  const {tables:T}=await loadTables([new URL('../data/tables/',import.meta.url),new URL('../data/aurelith/',import.meta.url)]);
  const {world}=createSim({tables:T,seed:'1',startYear:1836});
  const r=trace(T,world,o);
  r.scope='Opening recipe capacity/week at full run including scale. Excludes plots, services and household orders. Route quantities are seed flows, not guaranteed deliveries. Cycles show exposure only.';
  const show=(title,rows,k)=>[title+' '+rows.length,...rows.slice(0,o.limit).map(x=>
    x.state+' '+x.type+' '+x[k][r.good].toFixed(1)+' '+x.method)];
  print(o,r,[r.scope,r.good+' output '+r.output.toFixed(1)+' inputs '+r.input.toFixed(1),
    'Seed routes '+JSON.stringify(r.flows),'Upstream '+r.upstream.join(', '),'Downstream '+r.downstream.join(', '),
    'Cycles '+JSON.stringify(r.cycles),...show('Makers',r.makers,'outputs'),...show('Users',r.users,'inputs')]);
});
