// Transport live market inputs only. Recipe quantities, cost, output and
// shortage adjustments are evaluated by LabourExpectations in the player.
import { linesOf } from '../core/labour/market.js';
import { labourParams } from '../core/labour/params.js';
import { recipeOf } from '../core/production.js';
import { hasEos, eosCap } from '../core/scale.js';

export function expectationInputs({world:w,tables,scratch:{nativeSignals,emp}}) {
  const lp=labourParams(tables), nG=w.dims.nGoods;
  const nK=w.services?.pe ? w.services.pe.length/w.dims.nStates : 0;
  const types=[], recipes=new Map(), caps=new Map(), markets=new Map();
  let bytes=Buffer.allocUnsafe(128*w.buildings.length+128), p=0, count=0;
  function room(n) {
    if (p+n<=bytes.length) return;
    const next=Buffer.allocUnsafe(Math.max(p+n,bytes.length*2));
    bytes.copy(next,0,0,p);
    bytes=next;
  }
  const num=x=>{p=bytes.writeDoubleLE(x,p);};
  const int=x=>{p=bytes.writeInt32LE(x,p);};

  for (let b=0;b<w.buildings.length;b++) {
    const input=nativeSignals[b];
    if (!input) continue;
    const {sig,floor}=input, bd=w.buildings[b], s=bd.state;
    const recipe=recipeOf(tables,bd), lines=linesOf(tables,lp,bd);
    if (!recipes.has(recipe)) {
      recipes.set(recipe,types.length);
      types.push({type:bd.type,method:recipe.id});
    }
    // A negative key is the complement of a service index. Each state
    // transmits only the distinct prices used by its active private firms.
    let cells=markets.get(s);
    if (!cells) markets.set(s,cells=new Set());
    for (const group of [recipe.outputs,recipe.inputs,recipe.runGoods])
      for (const {item} of group) cells.add(item.kind==='good'?item.idx:~item.idx);

    const levels=hasEos(tables,bd.type)?bd.levels??0:0;
    let cap=0;
    if (levels>1) {
      const n=w.states.nation[s];
      if (!caps.has(n)) caps.set(n,eosCap(w,tables,n));
      cap=caps.get(n);
    }
    room(77+24*lines.length+17*recipe.outputs.length);
    int(b); int(s); int(recipes.get(recipe));
    num(bd.capacity); num(bd.wage); num(floor); num(bd.revE??0); num(sig.m);
    num(levels); num(cap);
    bytes[p++]=sig.pm?1:0;
    int(lines.length);
    for (let j=0;j<lines.length;j++) {
      num(lines[j].lad); num(bd.emp[j]); num(emp.need[b][j]);
    }
    int(recipe.outputs.length);
    for (const {item} of recipe.outputs) {
      const id=item.kind==='good'?tables.goods.rows[item.idx].id:null;
      const sold=id==null?null:bd.soldAvg?.[id];
      bytes[p++]=sold==null?0:1;
      if (sold!=null) {num(sold);num(bd.held[id]??0);}
    }
    count++;
  }
  const offset=p;
  for (const [s,cells] of markets) {
    room(16+cells.size*29);
    int(s); int(cells.size);
    const state=tables.states.rows[s];
    num(w.states.fertility?.[s]??state.farmYield??state.fertility??1);
    for (const key of cells) {
      const good=key>=0, i=good?s*nG+key:s*nK+(~key);
      const price=good?w.markets.pe[i]:w.services?.pe?.[i]??0;
      const fill=good?w.invest?.fillLast?.[i]??1:w.services?.fill?.[i]??1;
      const mult=good?w.mods.output[i]:1;
      int(key);
      bytes[p++]=(fill!==1?1:0)|(mult!==1?2:0);
      num(price);
      if (fill!==1) num(fill);
      if (mult!==1) num(mult);
    }
  }
  return {count,offset,types,data:bytes.toString('base64',0,p)};
}

export function applyExpectations({world,scratch},result) {
  const rows=scratch.nativeExpectations=new Array(world.buildings.length);
  const data=Buffer.from(result.data,'base64');
  let p=0;
  const num=()=>{const x=data.readDoubleLE(p);p+=8;return x;};
  while (p<data.length) {
    const b=data.readInt32LE(p); p+=4;
    const x={rev:num(),cost:num()};
    const dm={m:num(),wageShare:num(),under:!!data[p++]};
    if (dm.under) {dm.rev=num();dm.cost=num();}
    rows[b]={dm,x,sold:num()};
  }
}
