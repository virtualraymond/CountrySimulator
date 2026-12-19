import { args,dataset,report,match,pct } from './diagnostics/io.mjs';
import { totals } from './diagnostics/analysis.mjs';
const usage='explain shortage GOOD | unemployment | investment [TYPE] | profitability | construction-delay | finance | decline GOOD --dataset RUN';
const o=args(usage), [topic,item]=o.p;
if(!['shortage','decline','unemployment','investment','profitability','construction-delay','finance'].includes(topic))throw Error(usage);
const d=dataset(o.dataset), rows=[], buckets=new Map(), flows=new Map();
const bucket=(key,init)=>{
  if(!buckets.has(key))buckets.set(key,init);
  return buckets.get(key);
};
const g=item??o.good;
if(topic==='shortage'||topic==='decline'){
  if(!g)throw Error('Specify one good to avoid adding unlike units');
  for(const f of d.read(o)){
    const agg=totals([f],{...o,good:g});
    const week={week:f.week,made:0,want:0,got:0,imports:0,exports:0,current:0,currentGot:0,refill:0,refillGot:0,traderUnmet:0};
    for(const [key,v] of agg){
      const [kind,state,good,actor]=key.split('/');
      if(kind==='market'){
        for(const k of ['made','want','got','imports','exports'])week[k]+=v[k]??0;
        continue;
      }
      if(kind!=='buyer')continue;
      const r=bucket(key,{state,good,actor});
      for(const [k,n] of Object.entries(v))if(!k.includes('Pct'))r[k]=(r[k]??0)+n;
      if(actor==='trader')week.traderUnmet+=v.unmet;
      else for(const k of ['current','currentGot','refill','refillGot'])week[k]+=v[k];
    }
    flows.set(f.week,week);
  }
  for(const r of buckets.values())rows.push({...r,rejected:r.posted-r.eligible,currentFillPct:pct(r.currentGot,r.current)});
  rows.sort((a,b)=>b.currentUnmet-a.currentUnmet||b.unmet-a.unmet);
  if(topic==='decline'){
    if(!rows.length)throw Error('No matching buyer records');
    const weeks=[...flows.values()];
    rows.splice(0,rows.length,...weeks.map((w,i)=>({...w,changeMade:i?w.made-weeks[i-1].made:null})));
  }
}else for(const f of d.read(o)){
  if(topic==='investment')for(const r of f.decisions??[]) {
    if(o.nation&&r.n!==o.nation)continue;
    for(const x of [...r.decisions,...r.excluded]){
      if((o.state&&o.state!==x.state)||(o.building&&o.building!==x.type))continue;
      if(g&&g!==x.type&&g!==x.good&&!x.goods?.includes(g)&&!x.method?.includes(g))continue;
      const k=[r.n,r.source,x.state,x.type,x.why].join('/');
      bucket(k,{investor:r.n,source:r.source,state:x.state,type:x.type,reason:x.why,count:0}).count++;
    }
  }
  if(topic==='unemployment')for(const x of f.groups??[])if(match(x,o)){
    if(x.labourForce==null)throw Error('Dataset lacks labour-force classification');
    if(!x.labourForce)continue;
    const r=bucket(x.state+'/'+x.profession,{state:x.state,profession:x.profession,workerWeeks:0,joblessWeeks:0});
    r.workerWeeks+=x.workers;r.joblessWeeks+=x.jobless;
  }
  if(topic==='profitability')for(const x of f.buildings??[])if(match(x,o)&&(!o.building||o.building===x.type)){
    const a=x.acct, operating=a.revenue-a.wages-a.inputs-(a.royalty??0);
    rows.push({week:f.week,id:x.id,state:x.state,type:x.type,revenue:a.revenue,wages:a.wages,inputs:a.inputs,royalty:a.royalty??0,
      operating,otherAdjustments:a.profit-operating,profit:a.profit,inputFactor:x.inFactor,run:x.run,method:x.method});
  }
  if(topic==='construction-delay')for(const x of f.sites??[])if(match(x,o)&&(!o.building||o.building===x.type)){
    const r=bucket(x.identity,{state:x.state,type:x.type,id:x.identity,observations:0,unchanged:0});
    if(r.last===x.workDone)r.unchanged++;
    r.observations++;r.last=x.workDone;r.required=x.crewWeeks;
  }
  if(topic==='finance')for(const [i,n] of (f.nations??[]).entries())if(match(n,o))rows.push({week:f.week,...n,
    capital:f.banks?.capital[i],deposits:f.banks?.deposits[i],loans:f.banks?.loans[i],tax:f.flows?.taxWeek[i],spend:f.flows?.spendWeek[i]});
}
if(!flows.size)rows.push(...buckets.values());
if(!rows.length)throw Error('No matching evidence in this profile or filter');
if(topic==='unemployment')for(const r of rows)r.joblessPct=pct(r.joblessWeeks,r.workerWeeks);
if(!flows.size)rows.sort((a,b)=>(b.joblessWeeks??b.unchanged??b.count??-b.profit)-(a.joblessWeeks??a.unchanged??a.count??-a.profit));
const weekly=[...flows.values()];
const sums=weekly.length?Object.fromEntries(Object.keys(weekly[0]).filter(k=>k!=='week').map(k=>[k,weekly.reduce((a,x)=>a+x[k],0)])):undefined;
report(o,{topic,ledger:d.meta.pass,sums,scope:'Recorded contributions, not counterfactual causes. Investor logs cover winners and cap-related decisions. Domestic trade appears on both sides. Trader bids separate from local orders. Joblessness uses wage-seeking groups.'},rows);
