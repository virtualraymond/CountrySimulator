import { HOOKS } from '../core/hooks.js';
import { recipeOf } from '../core/production.js';
import { partsOf, techniqueRow, hasRiver, needsRiver } from '../core/pm.js';
import { mixLock } from '../core/research/gates.js';
import { ownersRetool, liveRetools, nextSwitchWeek, methodsOf, marginWeek } from '../core/finance/investment.js';

const request=packet=>({phase:'switchCandidates',packet});

// Price-only switches have no cost or waiting period. The old hurdle parameter
// is still evaluated by the caller but, as in investment.js, never filters them.
export function* nativeSwitchCandidates(ctx,n,need,owned=ctx.world.buildings.keys(),hosted=ctx.world.buildings) {
  const {world:w,tables}=ctx;
  if (!tables.methods?.rows?.length || !tables.techs || HOOKS.privateInvest(w,n)===0 || w.nations.econ?.[n]===3) return [];
  const types=new Map(),recipes=new Map(),methods=new Map(),techniques=new Map(),powers=new Map();
  const mixes=[],catalog=[],options=[],rows=[];
  const index=(map,key)=>{
    if (!map.has(key)) map.set(key,map.size);
    return map.get(key);
  };
  function mix(id) {
    if (!methods.has(id)) {
      const p=partsOf(tables,id);
      methods.set(id,p?mixes.push([index(types,p.type),index(techniques,p.technique),index(powers,p.power),
        !!techniqueRow(tables,p.technique)?.fuel,needsRiver(tables,id)])-1:-1);
    }
    return methods.get(id);
  }
  const byType=new Map();
  let busy;
  for (const b of owned) {
    const bd=w.buildings[b];
    if (!ownersRetool(w,tables,n,bd) || w.week<nextSwitchWeek(bd,b)) continue;
    if (!byType.has(bd.type)) {
      const alts=methodsOf(tables,bd.type).filter(a=>!mixLock(w,tables,n,a.id));
      byType.set(bd.type,alts.length<2?-1:catalog.push(alts.map(a=>[
        mix(a.id),index(recipes,a.recipe),options.push(a)-1]))-1);
    }
    const key=byType.get(bd.type);
    if (key<0 || (busy??=liveRetools(w)).has(b)) continue;
    const cur=recipeOf(tables,bd);
    rows.push([b,key,mix(bd.method),index(recipes,cur),hasRiver(tables,bd.state)]);
  }
  if (!rows.length) return [];
  const {available}=yield request({mixes,catalog,rows});
  if (!available.length) return [];

  // Recipe identity (including aliases) matters for the hosted capacity share.
  // Only price the options accepted above, using the same shared weekly margin.
  const levels=[],margins=new Map(),quotes=[];
  for (const bd of hosted) {
    if (bd.closed || bd.plot || !(bd.capacity>0) || w.states.nation[bd.state]!==n || !types.has(bd.type)) continue;
    levels.push(types.get(bd.type),index(recipes,recipeOf(tables,bd)),bd.capacity);
  }
  function margin(s,r) {
    const key=s+'|'+r.id;
    if (!margins.has(key)) margins.set(key,marginWeek(w,tables,s,r));
    return margins.get(key);
  }
  for (const [b,ids] of available) {
    const bd=w.buildings[b],s=bd.state;
    quotes.push(b,types.get(bd.type),margin(s,recipeOf(tables,bd)),ids.length);
    for (const i of ids) {
      const r=options[i].recipe;
      quotes.push(i,recipes.get(r),margin(s,r));
    }
  }
  const pack=a=>Buffer.from(Float64Array.from(a).buffer).toString('base64');
  const result=yield request({levels:pack(levels),quotes:pack(quotes)});
  const bytes=Buffer.from(result.selected,'base64'),out=[];
  for(let i=0;i<bytes.length;i+=24) {
    const b=bytes.readInt32LE(i),alt=options[bytes.readInt32LE(i+4)];
    out.push({sw:true,ret:Infinity,b,alt,gain:bytes.readDoubleLE(i+8),lost:0,k:bytes.readDoubleLE(i+16),
      levels:w.buildings[b].capacity,bill:[],equipVal:0});
  }
  return out;
}
