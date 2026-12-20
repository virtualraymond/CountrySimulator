import { answerDetail } from '../worker/detail.js';
import { check } from '../core/fiscal/statebuild.js';

// Rolling observations are scoped to the loaded campaign and never enter saves.
const history = new WeakMap();
export function recordOverseas(sim) {
  const w = sim.world, market = w.continent?.overseas;
  if (!market) return;
  const samples = history.get(sim) ?? [];
  if (samples.at(-1)?.week === w.week) samples.pop();
  samples.push({week:w.week,purse:Array.from(market.purse),price:Array.from(market.price),
    par:Array.from(w.nations.par ?? [])});
  if (samples.length > 52) samples.shift();
  history.set(sim,samples);
}

export function transport(sim, n, route) {
  const {world:w, tables:t} = sim;
  const detail = (what,id) => answerDetail({sim,me:n},{what,id});
  const own = s => w.states.nation[s] === n;
  const state = s => t.states.rows[s].name ?? t.states.rows[s].id;
  if (route === 'freight') {
    const {states,legs,freeFreight,eventsOff} = detail('overlay','bottlenecks');
    const ctx = {tables:t,world:{...w,fiscal:{...w.fiscal}}};
    const quote = args => ({args,reason:w.fiscal ? check(ctx,n,args) : 'no_fiscal'});
    const needs = states.flatMap(x => x.needs ?? []).filter(x=>x.mine).sort((a,b)=>b.goods-a.goods);
    for (const x of needs) {
      x.orders = (x.levels > 1 ? [x.levels,1] : x.levels > 0 ? [1] : [])
        .map(size => quote({state:x.state,type:x.build,size}));
    }
    const detours = (legs ?? []).filter(l=>own(l.from)||own(l.to)).sort((a,b)=>b.used-a.used).map(l=>{
      const s = own(l.from) ? l.from : l.to;
      return {from:state(l.from),to:state(l.to),modes:l.modes.join(', '),used:l.used,
        order:quote({state:t.states.rows[s].id,type:'railway',size:1,leg:l.i})};
    });
    const other=states.reduce((sum,x,s)=>sum+(own(s)?0:x.v??0),0);
    return {needs,detours,freeFreight,eventsOff,other};
  }
  const {regions} = detail('overseas');
  const migration = detail('emigration');
  regions.forEach((r,i)=>{
    r.name = t.overseas_regions.rows[i].name ?? r.id;
    const samples = history.get(sim) ?? [];
    r.quarter = samples.slice(-13).map(x=>x.purse[i]/(x.par[n] || 1));
    for (const g of r.goods) {
      const at = i*t.goods.rows.length + t.goods.index.get(g.good);
      g.history = samples.map(x=>x.price[at]/(x.par[n] || 1));
    }
    r.routes = [];
    const prospects = migration.regions?.find(x=>x.region===r.id);
    r.wage = prospects?.there;
    r.sail = prospects?.sail ?? r.ports[0]?.sailWeeks ?? -1;
  });
  for (const r of w.trade?.routes ?? []) {
    const outgoing = r.dst < 0, s = outgoing ? r.src : r.dst;
    const region = regions[-1-(outgoing ? r.dst : r.src)];
    // The Overseas screen counts all routes to each region, including
    // other nations. Mark the player's endpoints separately for filtering.
    if (region && s>=0) region.routes.push({state:state(s),stateId:t.states.rows[s].id,
      mine:own(s),good:t.goods.rows[r.good].name,goodId:t.goods.rows[r.good].id,
      trader:t.nations.rows[r.nation]?.name,
      outgoing,blocked:!!r.blocked,flow:r.flow ?? 0});
  }
  return {regions,migration};
}
