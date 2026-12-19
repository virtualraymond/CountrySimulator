import { close, match, pct } from './io.mjs';

export const balance=m=>m.stock+(m.transit??0)+(m.input??0);
export function violations(f,prev) {
  const issues=[];
  function check(valid,rule,actor,actual,expected) {
    if(!valid)issues.push({week:f.week,rule,actor,actual,expected});
  }
  const eq=(a,b,k,id)=>check(close(a,b),k,id,a,b);
  for(const k of ['money','population','labour','jobless'])check(Number.isFinite(f[k]),'finite',k,f[k]);
  const prior=new Map(prev?.markets?.map(m=>[m.i,m]));
  for(const m of f.markets??[]) {
    const id=m.state+'/'+m.good, p=prior.get(m.i);
    if(p)eq(balance(m),balance(p)+m.made-m.used+(m.imports??0)-(m.exports??0),'stock flow',id);
    for(const k of ['stock','input','transit','made','price'])if(m[k]!=null)check(m[k]>=-1e-7,'negative '+k,id,m[k]);
    let want=0,got=0;
    for(const a of m.buyers){
      check(a.got>=-1e-7&&a.got<=a.eligible+1e-7&&a.eligible<=a.posted+1e-7,'eligible sales',id,a.got,a.eligible);
      eq(a.eligible,a.current+a.refill,'current + refill',id);
      eq(a.got,a.currentGot+a.refillGot,'deliveries',id);
      if(a.actor!=='trader'){want+=a.eligible;got+=a.got}
    }
    eq(m.want,want,'local orders',id);eq(m.got,got,'local sales',id);
  }
  for(const g of f.groups??[]){
    const id=g.state+'/'+g.profession;
    check(g.employed+g.plot<=g.workers+1e-6&&g.employed>=-1e-7&&g.plot>=-1e-7,'worker reservation',id,g.employed+g.plot,g.workers);
    if(g.labourForce)eq(g.workers,g.employed+g.plot+g.jobless,'labour balance',id);
  }
  const committed=new Set();
  for(const r of f.decisions??[])if(r.source==='owners')for(const d of r.decisions)if(d.selected){
    if(d.identity!=null){
      check(!committed.has(d.identity),'duplicate commitment',d.identity);
      committed.add(d.identity);
    }
    if(d.equity!=null&&d.loan!=null&&d.size!=null)eq(d.equity+d.loan,d.size*d.cost,'financing',d.state+'/'+d.type);
    if(d.raw!=null)eq(d.raw,d.exp/d.cost,'raw return',d.type);
  }
  return issues;
}

export function totals(frames,o={}) {
  const map=new Map();
  function add(key,fields) {
    if(!map.has(key))map.set(key,{});
    const row=map.get(key);
    for(const [k,v] of Object.entries(fields))if(Number.isFinite(v))row[k]=(row[k]??0)+v;
  }
  for(const f of frames){
    if(!o.nation&&!o.state&&!o.good&&!o.building)add('world',{money:f.money,population:f.population,jobless:f.jobless,labour:f.labour});
    for(const x of f.markets??[])if(match(x,o)&&(!o.good||o.good===x.good)){
      const group=x.state+'/'+x.good;
      if(!o.building)add('market/'+group,{made:x.made,want:x.want,got:x.got,imports:x.imports,exports:x.exports,stock:x.stock,price:x.price,weeks:1});
      for(const a of x.buyers)if(!o.building||a.actor===o.building){
        const {posted,eligible,got,current,currentGot,refill,refillGot}=a;
        add('buyer/'+group+'/'+a.actor,{posted,eligible,got,current,currentGot,refill,refillGot,unmet:eligible-got,currentUnmet:current-currentGot});
      }
    }
    if(o.good)continue;
    for(const b of f.buildings??[])if(match(b,o)&&(!o.building||o.building===b.type)){
      const a=b.acct;
      add('industry/'+b.state+'/'+b.type,{levels:b.levels,profit:a.profit,wages:a.wages,inputs:a.inputs,revenue:a.revenue,
        operating:a.revenue-a.wages-a.inputs-(a.royalty??0),weeks:1});
    }
    if(o.building)continue;
    for(const g of f.groups??[])if(match(g,o))add('group/'+g.state+'/'+g.profession,{heads:g.heads,employed:g.employed,jobless:g.jobless,cash:g.cash,wealth:g.wealth,level:g.level,weeks:1});
    for(const n of f.nations??[])if(!o.state&&match(n,o))add('nation/'+n.nation,{treasury:n.treasury,owners:n.owners,room:n.room});
  }
  for(const x of map.values()){
    if('want'in x)x.fillPct=pct(x.got,x.want);
    if('current'in x)x.currentFillPct=pct(x.currentGot,x.current);
    if('price'in x){x.meanPrice=x.price/x.weeks;delete x.price}
  }
  return map;
}

export function differences(a,b,metric) {
  const rows=[];
  for(const key of new Set([...a.keys(),...b.keys()])){
    const x=a.get(key),y=b.get(key);
    for(const k of new Set([...Object.keys(x??{}),...Object.keys(y??{})])){
      if(metric&&metric!==k)continue;
      const before=x?.[k]??null,after=y?.[k]??null;
      if(before===after)continue;
      const delta=before==null||after==null?null:after-before;
      rows.push({key,metric:k,status:!x?'new':!y?'absent':delta==null?'undefined':'matched',before,after,delta,
        relativePct:delta==null||!before||k.endsWith('Pct')?null:100*delta/Math.abs(before)});
    }
  }
  return rows.sort((a,b)=>a.metric.localeCompare(b.metric)||Math.abs(b.delta)-Math.abs(a.delta));
}
export function distribution(values){
  const a=values.filter(Number.isFinite).sort((x,y)=>x-y);
  if(!a.length)return null;
  const at=q=>a[Math.floor((a.length-1)*q)];
  return {count:a.length,negative:a.filter(x=>x<0).length,positive:a.filter(x=>x>0).length,min:a[0],p10:at(.1),median:at(.5),p90:at(.9),max:a.at(-1),mean:a.reduce((x,y)=>x+y,0)/a.length};
}

// Compare only against a stated reference. Distinguish motion away from the
// reference from a proof of instability of an endogenous equilibrium.
export function stability(xs,target,tolerance=1e-6) {
  if(!xs.every(Number.isFinite)||!Number.isFinite(target)||!Number.isFinite(tolerance)||tolerance<0)throw Error('Finite values and nonnegative tolerance required');
  if(xs.length<6)return {classification:'insufficient evidence'};
  const e=xs.map(x=>x-target),mag=e.map(Math.abs),half=Math.floor(xs.length/2);
  const begin=Math.max(...mag.slice(0,half)),end=Math.max(...mag.slice(-half));
  const outside=mag.findLastIndex(x=>x>tolerance);
  const crossings=e.filter((x,i)=>i&&x*e[i-1]<0&&mag[i]>tolerance).length;
  const period=Array.from({length:Math.floor(xs.length/3)},(_,i)=>i+1).find(p=>xs.slice(p).every((x,i)=>Math.abs(x-xs[i])<=tolerance));
  const ratio=begin>0?end/begin:null;
  const classification=outside<0?'within tolerance':period===1?'stationary away from target':period?'repeating cycle':
    end+tolerance<begin?(crossings>=2?'damped oscillation':'declining deviation'):end>begin+tolerance?'growing deviation':'inconclusive';
  return {classification,crossings,period,firstPeak:begin,lastPeak:end,ratio,amplitude:Math.max(...xs)-Math.min(...xs),
    cumulativeAbsoluteGap:mag.reduce((a,b)=>a+b,0),firstSustainedSample:outside<xs.length-2?outside+2:null};
}
