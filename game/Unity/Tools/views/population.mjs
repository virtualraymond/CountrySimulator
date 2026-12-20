import {buildSnapshot,staticOf} from '../worker/snapshot.js';
import {answerDetail} from '../worker/detail.js';
import {populationModel,foodSecModel,nationLiving,totalsOf,solName,treemapLayout,TM_COLORS} from './population-model.js';

export function populationReport(sim,n,hhBuy,panel='population') {
  const tables=sim.tables, statik=staticOf(sim);
  const snap=buildSnapshot(sim,{me:n,compactRoutes:true});
  const report=populationModel(tables,snap,statik,n);
  report.totals=totalsOf(report.rows);
  report.living=nationLiving(report.strata);
  for(const row of report.strata??[]) row.standard=solName(row.living);
  report.standard=solName(report.living);
  const palette=['#c9a27a','#a8d27a','#8fae5a','#8fb0cc','#6fb6de','#c8735a','#d8b45a','#b994e0','#e08fa6','#b3ab9a','#e2c27c','#d9d2b0','#c7b6e8','#a9524a'];
  const profs=new Map();
  for(const r of report.rows)for(const q of r.profs??[]){
    if(q.heads<=0) continue;
    const x=profs.get(q.id)??{id:q.id,label:q.name,p:q.p,value:0};
    x.value+=q.heads;
    profs.set(q.id,x);
  }
  function composition(items) {
    const sorted=items.filter(i=>i.value>0).sort((a,b)=>b.value-a.value);
    const drawn=sorted.slice(0,5).map((x,i)=>({...x,color:palette[x.p]??TM_COLORS[i]}));
    const rest=sorted.slice(5);
    if(rest.length)drawn.push({label:'+'+rest.length+' more',color:'#7b8087',value:rest.reduce((a,x)=>a+x.value,0)});
    return treemapLayout(drawn,400,170);
  }
  report.palette=palette;
  report.byProfession=composition([...profs.values()]);
  report.byState=composition(report.rows.map(r=>({id:r.id,label:r.name,value:r.people})));
  const [,scope,state]=panel.split('|');
  const country=scope==='all'?'all':scope && scope!=='own'?Number(scope):'own';
  const env={sim,me:n,hhBuy};
  const food=foodSecModel({tables,statik,snap,me:n,filter:{country,state},
    detail:answerDetail(env,{what:'foodsec'}),triage:answerDetail(env,{what:'famine'})});
  delete food.states;
  delete food.sel;
  report.food=food;
  return report;
}
