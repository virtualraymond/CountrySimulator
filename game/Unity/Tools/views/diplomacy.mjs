import { PHASE_IDS } from '../core/finance/banks.js';
import { answerDetail } from '../worker/detail.js';

import { countryActions, driftArrow, relBreakdown } from '../ui/screens/country.js';
import { reasonText, reasonNamer } from '../ui/kit/reasons.js';

// Match the two actor forms in the browser's Moves tab. Keep the last 20
// decisions outside the world so looking at recent decisions cannot affect saves.
const history = new WeakMap();
const kinds = new Set(['ai','law','research','diplo','bond','budget','event','central','politics','lend','bank','verdict']);
export function recordMoves(sim, reasons) {
  const moves = history.get(sim) ?? new Map(), nations = sim.tables.nations;
  for (const r of reasons ?? []) {
    if (!kinds.has(r.kind)) continue;
    const actor = r.actor?.id;
    const id = Number.isInteger(actor) ? nations.rows[actor]?.id : actor;
    if (!nations.index.has(id)) continue;
    const list = moves.get(id) ?? [], target = r.target?.id;
    const act = r.act, kind = r.kind, week = r.week;
    const prior = list.findIndex(x => x.target === target && x.type === r.target?.type && week-x.week <= 4 &&
      (x.act === act || (x.kind === 'ai' && x.act === 'event' && kind === 'event' && act === 'choose' && x.amount === r.amount)));
    if (prior >= 0) list.splice(prior,1);
    list.unshift({act, kind, week, target, type:r.target?.type, amount:r.amount, record:r});
    if (list.length > 20) list.pop();
    moves.set(id,list);
  }
  history.set(sim,moves);
}

export function diplomacy(sim,n) {
  const env = {sim, me:n}, w = sim.world, rows = sim.tables.nations.rows, me = rows[n].id;
  const ag = answerDetail(env,{what:'agreements'});
  const claims = answerDetail(env,{what:'claims',args:{}});
  const output=Array.from(w.nations.outputYear ?? []), total=output.reduce((a,b)=>a+b,0);
  const store={static:{ids:{nations:rows.map(t=>t.id)}},
    snap:{week:w.week,arrays:{relations:w.diplo.rel}},lists:{overrides:w.trade?.overrides}};
  const displayName=reasonNamer(sim.tables);
  const recent=id=>(history.get(sim)?.get(id)??[]).map(({week,record})=>{
    const {text,icon}=reasonText(record,{name:displayName});
    return {week,text,icon};
  });
  // The browser prices smoothed cross-border shipments at the domestic end.
  const flows = rows.map(()=>({buy:new Map(),sell:new Map()}));
  for (const r of w.trade?.routes ?? []) {
    if (r.blocked || !(r.avg>0) || r.src<0 || r.dst<0) continue;
    const src=w.states.nation[r.src], dst=w.states.nation[r.dst];
    if (src===dst || (src!==n && dst!==n)) continue;
    const at=src===n?r.src:r.dst, bucket=src===n?flows[dst].sell:flows[src].buy;
    const value=r.avg*w.markets.price[at*w.dims.nGoods+r.good];
    if (value>0) bucket.set(r.good,(bucket.get(r.good) ?? 0)+value);
  }
  const top = bucket => [...bucket].sort((a,b)=>b[1]-a[1]).slice(0,3)
    .map(([g,value])=>({gid:sim.tables.goods.rows[g].id,good:sim.tables.goods.rows[g].name ?? sim.tables.goods.rows[g].id,value}));
  const countries = rows.flatMap(({id,name,playable},i) => {
    if (i === n || playable === false) return [];
    const rel = answerDetail(env,{what:'explain',id:'relations:'+me+':'+id});
    const debts = answerDetail(env,{what:'debtsWith',args:{other:id}});
    const phase=w.banks?.phase?.[i];
    const {target,rows:lines}=relBreakdown(rel);
    const relations=w.diplo.rel[n*rows.length+i];
    const actions=countryActions({store,me:n,agreements:ag},id);
    const intent=ag.intents?.[i];
    const works=(items=[])=>items.map(site=>({type:displayName('building',site.type),
      state:displayName('state',site.state),to:site.to?displayName('state',site.to):null}));
    return [{id, actions, drift:driftArrow(relations,target)?.word,
      building:works(intent?.building), works:works(intent?.works),
      share:total>0?output[i]/total:null,rank:total>0?1+output.filter(v=>v>output[i]).length:null,
      ties:Array.from(w.diplo.rel.slice(i*rows.length,(i+1)*rows.length)), name:name ?? id, i, debts, phase:PHASE_IDS[phase]??null,phaseOrder:phase??-1,confidence:w.banks?.conf?.[i]??null, buy:top(flows[i].buy),sell:top(flows[i].sell),moves:recent(id),
      relations,target,lines}];
  });
  const embargoes = (w.trade?.overrides ?? []).flatMap((o,index) =>
    o.kind==='embargo' && (o.until ?? w.week+1)>w.week && (o.nation===me || o.target===me) ? [{...o,index}] : []);
  const home = {i:n,id:me,name:rows[n].name ?? me,moves:recent(me)};
  const groups=Object.fromEntries((sim.tables.interest_groups?.rows??[]).map(g=>[g.id,g.name??g.id]));
  return {groups,ag,claims,countries,embargoes,home,queued:(sim.inbox ?? []).filter(c=>c.nation===me)};
}
