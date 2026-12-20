import {buildSnapshot,staticOf} from '../worker/snapshot.js';
import {answerDetail} from '../worker/detail.js';
import {populationModel,foodSecModel,nationLiving,totalsOf,solName} from './population-model.js';

export function populationReport(sim,n,hhBuy,panel='population') {
  const tables=sim.tables, statik=staticOf(sim);
  const snap=buildSnapshot(sim,{me:n,compactRoutes:true});
  const report=populationModel(tables,snap,statik,n);
  report.totals=totalsOf(report.rows);
  report.living=nationLiving(report.strata);
  for(const row of report.strata??[]) row.standard=solName(row.living);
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
