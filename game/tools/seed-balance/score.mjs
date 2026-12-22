import assert from 'node:assert/strict';
export const defaults={essential:.01,industrial:.03,luxury:.10,local:.05};
export function scoreOpening(rows,states,goods,original=[],profile={}){
  const limits={...defaults,...profile.targets};
  const categories=Object.fromEntries(['essential','industrial','luxury'].map(k=>[k,{wanted:0,missing:0}]));
  const cells=[], seen=new Set(), prices=new Map(goods.map(g=>[g.id,g]));
  const other={trade:0,tradeGot:0,refillGot:0,restock:0,other:0,otherGot:0};
  for(const r of rows){
    if(r.service)continue;
    const g=prices.get(r.good), state=states[r.state].id;
    assert(g?.basePrice>0 && Number.isFinite(r.price));
    for(const k in other)other[k]+=r[k]??0;
    for(const purpose of ['home','inputs']){
      const demand=r[purpose], got=r[purpose==='home'?'homeGot':'inputGot'];
      const posted=r[purpose==='home'?'homePosted':'inputPosted'];
      assert([demand,got,posted].every(n=>Number.isFinite(n)&&n>=0)&&got<=demand+1e-7);
      if(!posted&&!demand)continue;
      const key=JSON.stringify([state,g.id,purpose]);
      assert(!seen.has(key),'Duplicate market '+key);seen.add(key);
      const category=purpose==='inputs'?'industrial':profile.categories?.[g.id]??(g.category==='luxury'?'luxury':'essential');
      const missing=Math.max(0,demand-got), rate=demand?missing/demand:0;
      const total=categories[category];
      total.wanted+=demand*g.basePrice; total.missing+=missing*g.basePrice;
      cells.push({key,state,good:g.id,purpose,category,posted,demand,got,missing,rate,
        price:r.price,offered:r.offered,failed:rate>limits.local+1e-12});
    }
  }
  assert(cells.length,'No demand observed');
  const index=new Map(cells.map(c=>[c.key,c]));
  // A changed buying mix may erase an order. Require actual sellers able to
  // cover the original basket at its original price, including absent buyers.
  const supply=new Map(), basket=new Map();
  for(const r of rows)if(!r.service)supply.set(states[r.state].id+':'+r.good,r.referenceSupply);
  for(const o of original){
    const k=o.state+':'+o.good;
    basket.set(k,(basket.get(k)??0)+o.demand);
  }
  const blocked=original.filter(o=>{
    if(!o.failed)return false;
    const c=index.get(o.key);
    if(c && c.got>=o.demand*(1-limits.local))return false;
    const k=o.state+':'+o.good;
    return (supply.get(k)??0)<basket.get(k)*(1-limits.local-1e-12) ||
      (c && c.price>o.price+1e-8 && c.demand<o.demand && c.got<=o.got);
  }).map(o=>o.key);
  const failures=cells.filter(c=>c.failed);
  let excess=failures.reduce((v,c)=>v+c.rate-limits.local,0);
  const failedCategories=[];
  for(const [name,x] of Object.entries(categories)){
    x.rate=x.wanted?x.missing/x.wanted:null;
    if(x.rate!==null&&x.rate>=limits[name]){
      failedCategories.push(name);
      excess+=1+100*(x.rate-limits[name]);
    }
  }
  const summary={categories,other,checks:cells.filter(c=>c.demand>0).length,
    failures:failures.length,failedCategories,blocked:blocked.length,
    pass:cells.some(c=>c.demand>0)&&!blocked.length&&!failures.length&&!failedCategories.length,excess};
  return {summary,cells,blocked};
}
