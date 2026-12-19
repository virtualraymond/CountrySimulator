import { distribution } from './analysis.mjs';
export function forecasts(frames,window=13,o={}) {
  if(![4,13,26,52].includes(window))throw Error('Use 4, 13, 26 or 52 completed operating weeks');
  const projects=[];
  for(const f of frames){
    if(!f.decisions||!f.buildings)throw Error('Economic observations required');
    const buildings=new Map(f.buildings.map(b=>[b.id,b]));
    for(const r of f.decisions)if(r.source==='owners'&&(!o.nation||r.n===o.nation))for(const d of r.decisions){
      if(!d.selected||o.state&&o.state!==d.state||o.building&&o.building!==d.type||o.good&&d.quote?.good!==o.good&&!d.goods?.includes(o.good))continue;
      projects.push({investor:r.n,state:d.state,type:d.type,site:d.identity,start:f.week,forecast:d.bal,quote:d.quote,expectedWeeks:d.T*52,
        method:d.method,forecastRevenue:d.rev,annualReturn:d.raw,status:d.identity==null?'ambiguous':'unopened',
        weeks:0,profit:0,revenue:0,wages:0,inputs:0,royalty:0});
    }
    const opens=new Map(f.opens.map(x=>[x.site,x.building]));
    for(const p of projects){
      if(p.status==='complete'||p.status==='ambiguous')continue;
      if(p.status==='unopened'){
        if(!opens.has(p.site))continue;
        p.building=opens.get(p.site);p.open=f.week;p.delay=f.week-p.start-p.expectedWeeks;
        p.status='incomplete';
      }
      const b=buildings.get(p.building);
      if(!b||b.type!==p.type||b.state!==p.state||!(b.levels>0)){p.status='ambiguous';continue}
      // Openings occur after production. Accts use levels in place at the start of that week.
      if(p.open!==f.week){
        p.shared ||= p.levels!==1;
        p.resized ||= b.levels!==p.levels;
        p.methodChanged ||= b.method!==p.method;
        for(const k of ['profit','revenue','wages','inputs','royalty'])p[k]+=(b.acct[k]??0)/p.levels;
        if(++p.weeks===window){
          p.status='complete';
          for(const k of ['profit','revenue','wages','inputs','royalty'])p[k]/=window;
          p.gap=p.forecast-p.profit;
          p.revenueGap=p.forecastRevenue-p.revenue;
          p.costGap=p.gap-p.revenueGap;
        }
      }
      p.levels=b.levels;
    }
  }
  return projects;
}
export function errors(rows) {
  const complete=rows.filter(x=>x.status==='complete'&&Number.isFinite(x.gap));
  if(!complete.length)return {count:0};
  const mean=fn=>complete.reduce((s,x)=>s+fn(x),0)/complete.length;
  return {count:complete.length,bias:mean(x=>x.gap),mae:mean(x=>Math.abs(x.gap)),rmse:Math.sqrt(mean(x=>x.gap*x.gap)),
    medianAbsolute:distribution(complete.map(x=>Math.abs(x.gap))).median,profitToLoss:complete.filter(x=>x.forecast>0&&x.profit<0).length};
}
