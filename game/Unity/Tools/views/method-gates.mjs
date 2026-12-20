import { partsOf, stepGroupsOf, stepsOf, hasRiver } from '../core/pm.js';
import { methodOpen, stepOpen, lawForbidding, principleHeld } from '../core/research/gates.js';
import { switchNow } from '../core/finance/firms.js';
import { liveRetools, upgradeOnUnlock } from '../core/finance/investment.js';

// Keep step order for defaults and IDs, and source order for competing unlocks.
const cache=new WeakMap();
function catalogs(tables) {
  let cached=cache.get(tables);
  if (cached) return cached;
  const steps=tables.methodsteps?.rows??[],tech=tables.methods?.rows??[];
  const source=[...tech,...steps.filter(r=>r.group!=='alias' && r.group!=='retired')];
  const byType=new Map();
  for (const row of source) {
    if (!row.principle && !row.forbiddenBy?.length) continue;
    const type=row.building;
    if (byType.has(type)) continue;
    const groups=stepGroupsOf(tables,type);
    const choices=[tech.filter(t=>t.building===type),...groups.map(g=>stepsOf(tables,type,g))];
    const slots=['technique',...groups],rows=choices.flat();
    const index=new Map(rows.map((r,i)=>[r.id,i]));
    const law=steps.filter(r=>r.building===type && r.forbiddenBy?.length).map(r=>index.get(r.id));
    const principle=source.filter(r=>r.building===type && r.principle).map(r=>index.get(r.id));
    const data={law,principle,groups:choices.map(list=>list.map(r=>index.get(r.id))),
      rows:choices.flatMap((list,g)=>list.map(r=>[r.id,g,g?r.step:r.order??0,!!r.river,
        (r.gates??[]).map(gt=>[slots.indexOf(gt.group),gt.min]),index.get(r.replaces)??-1,!!r.principle]))};
    byType.set(type,{slots,rows,index,data});
  }
  cache.set(tables,byType);
  return byType;
}

function inputs(ctx,law) {
  const {world:w,tables}=ctx;
  if (!tables.methods || (law && !tables.methodsteps)) return;
  const types=catalogs(tables),catalog=[],policies=[],buildings=[];
  const byType=new Map(),byNation=new Map();
  const busy=liveRetools(w);
  for(let b=0;b<w.buildings.length;b++) {
    const bd=w.buildings[b],spec=types.get(bd.type);
    if (!spec || !(law?spec.data.law:spec.data.principle).length || bd.closed || bd.plot || busy.has(b)) continue;
    const n=w.states.nation[bd.state];
    if (!(n>=0) || (law && n>=w.dims.nNations)) continue;
    const p=partsOf(tables,bd.method);
    if (!p || p.type!==bd.type) continue;
    if (!byType.has(spec)) byType.set(spec,catalog.push(spec.data)-1);
    const key=n+'|'+bd.type;
    if (!byNation.has(key)) {
      const flags=spec.rows.map((r,i)=>{
        const open=spec.data.rows[i][1]===0?methodOpen(w,tables,n,r.id):stepOpen(w,tables,n,r);
        return +open | (!!lawForbidding(w,tables,n,r)<<1) | (principleHeld(w,n,r.principle)<<2);
      });
      byNation.set(key,policies.push([n,byType.get(spec),flags])-1);
    }
    buildings.push([b,byNation.get(key),hasRiver(tables,bd.state),!!(bd.playerMethod||bd.bankHeld),
      spec.slots.map(g=>spec.index.get(p[g]))]);
  }
  if (buildings.length) return {law,catalog,policies,buildings};
}

function* pass(ctx,law) {
  const packet=inputs(ctx,law);
  if (!packet) return;
  const {world:w,tables}=ctx;
  const {actions}=yield {phase:'methodGates',packet};
  for (const {n,b,id,ids,count} of actions) {
    const nation=tables.nations.rows[n].id;
    if (count) {
      ctx.alert({kind:'methods-law',nation,count});
    } else if (ids) {
      upgradeOnUnlock(ctx,n,b,ids,'law_allows');
    } else {
      const bd=w.buildings[b];
      switchNow(ctx,b,id);
      ctx.reason({kind:'invest',actor:{type:'nation',id:nation},act:'retool',target:{type:'building',id:bd.type},
        where:{state:bd.state},amount:0,because:[{factor:law?'law_forbids':'principle',value:1}]});
    }
  }
}

export function* methodGates(ctx) {
  const P=ctx.world.politics;
  if (!P.lawPM) {
    yield* pass(ctx,true);
    P.lawPM=1;
  }
  yield* pass(ctx,false);
}
