import assert from 'node:assert/strict';
import {createWorld} from '../../core/state.js';
import {neverStored} from '../../core/market/stocks.js';
import {coverOf} from '../../core/market/curve.js';

const routeId=({from,state,good})=>from+'>'+state+':'+good;
const positive=x=>Number.isFinite(x)&&x>0;
const indexed=rows=>({rows,index:new Map(rows.map((r,i)=>[r.id,i]))});

// Capacity is the route's allocated goods/week after shared leg constraints.
// priorSurplus is the source's net goods/week across ALL destination routes.
// Both are residual budgets after any existing pipeline. No opening supply is spent.
export function seedFreight(table,tables,edits,routes){
  if(!edits.length)return;
  assert(Array.isArray(routes),'Freight requires profile.routes');
  const flows=table('startFlows'),lots=table('startLots'),meta=table('startMeta');
  const markets=table('startMarkets'),buildings=table('startBuildings');
  const allowed=new Map(),used=new Map(),limits=new Map(),planned=new Map();
  const ids=new Set(lots.map(l=>l.id)),add=[];
  const never=neverStored(tables),cover=coverOf(tables);
  for(const r of routes){
    const id=routeId(r);
    assert(!allowed.has(id)&&positive(r.capacity)&&positive(r.priorSurplus)&&
      Number.isSafeInteger(r.lag)&&r.lag>0,'Invalid route budget '+id);
    allowed.set(id,r);
  }
  for(const e of edits){
    const {from,state,good,nation,qty,weeksLeft,unitCost}=e;
    const route=routeId(e),r=allowed.get(route);
    assert(r&&r.from===from&&r.state===state&&r.good===good,'Unlisted route '+route);
    const src=tables.states.index.get(from),dst=tables.states.index.get(state),g=tables.goods.index.get(good);
    assert(src!==undefined&&dst!==undefined&&src!==dst&&g!==undefined&&
      !never[g]&&!tables.goods.rows[g].local,'Invalid shipment '+route);
    assert(tables.nations.index.has(nation)&&nation===tables.states.rows[dst].nation,'Invalid owner '+route);
    // Dispatch strictly before week zero. Week-zero arrivals would bypass opening delay.
    assert(Number.isSafeInteger(weeksLeft)&&weeksLeft>0&&weeksLeft<r.lag&&
      positive(unitCost)&&positive(qty)&&qty<=r.capacity,'Invalid cargo or timing '+route);
    const id=route+'|'+nation+'|'+weeksLeft;
    assert(!ids.has(id)&&!lots.some(l=>l.route===route&&l.weeksLeft===weeksLeft),'Duplicate cargo '+id);
    ids.add(id);
    const source=JSON.stringify([from,good]),week=source+'|'+(weeksLeft-r.lag);
    assert(!limits.has(source)||limits.get(source)===r.priorSurplus,'Conflicting surplus '+source);
    limits.set(source,r.priorSurplus);
    const total=(used.get(week)??0)+qty;
    assert(total<=r.priorSurplus,'Source surplus exceeded '+week);
    used.set(week,total);
    planned.set(route,Math.max(qty,planned.get(route)??0));
    add.push({id,route,nation,qty,weeksLeft,unitCost});
  }
  const extra=[];
  for(const [id,qtyWeek] of planned){
    const old=flows.find(f=>f.id===id);
    if(old)assert(positive(old.qtyWeek)&&qtyWeek<=old.qtyWeek,'Existing flow exceeded '+id);
    else extra.push({id,qtyWeek});
  }
  assert(meta.length||!flows.length&&!lots.length,'Refusing to activate dormant pipeline');
  const startMeta=meta.length?meta:[{id:'seed-balance'}];
  const world=createWorld({...tables,startMeta:indexed(startMeta),startFlows:indexed([...flows,...extra]),
    startLots:indexed([]),startMarkets:indexed(markets),startBuildings:indexed(buildings)});
  const incoming=new Map();
  for(const route of world.trade.routes){
    const {src,dst,good,flow,seedWeeks}=route;
    const state=tables.states.rows[dst]?.id,g=tables.goods.rows[good].id;
    const id=routeId({from:tables.states.rows[src]?.id,state,good:g});
    if(planned.has(id)){
      assert(seedWeeks===allowed.get(id).lag,'Transit lag mismatch '+id);
      planned.delete(id);
    }
    const key=state+':'+g;
    incoming.set(key,(incoming.get(key)??0)+flow*cover[good]);
  }
  assert(!planned.size,'Unreachable routes '+[...planned.keys()].join(', '));
  if(!(startMeta[0].settledWeeks>0))for(const {id} of extra){
    const {state,good}=allowed.get(id),key=state+':'+good;
    const nation=tables.states.rows[tables.states.index.get(state)].nation;
    const held=markets.find(m=>m.id===key)?.traderHeld?.[nation]??0;
    assert(held>=incoming.get(key),'New route would generate extra opening stock '+key);
  }
  if(!meta.length)meta.push(startMeta[0]);
  flows.push(...extra);
  lots.push(...add);
}
