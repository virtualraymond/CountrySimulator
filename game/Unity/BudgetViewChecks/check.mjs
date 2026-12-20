import {execFileSync} from 'node:child_process';
import {deepStrictEqual} from 'node:assert';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {join,resolve} from 'node:path';
import {loadTables} from '../../data/load.js';
import {createSim} from '../../core/tick.js';
import {makeEnvelope} from '../../saves/envelope.js';
import {capOf} from '../../core/fiscal/budget.js';
import {taxOpen} from '../../core/research/gates.js';
import {MAPS} from '../../ui/session.js';

const root=fileURLToPath(new URL('.',import.meta.url)),content=resolve(process.argv[2]);
const exe=process.argv[3]??root+'bin/Release/net8.0/BudgetViewChecks.dll';
if(!process.argv[3])execFileSync('dotnet',['build','-c','Release'],{cwd:root,stdio:'inherit'});
const reader=name=>import(pathToFileURL(join(content,'Runtime/views/'+name+'.mjs')));
const {budgetUI,recordBudget}=await reader('budget-ui'),{debt,recordBankEvents}=await reader('debt');
for(const id of process.argv.slice(4).length?process.argv.slice(4):['test5','mid12','aurelith']){
  const map=MAPS.find(x=>x.id===id);
  const loaded=await loadTables([map.tables,map.map].map(path=>new URL('../../'+path,import.meta.url)));
  const sim=createSim({...loaded,seed:'budget-test'}),w=sim.world,n=0,weeks=id==='aurelith'?3:26;
  w.banks.panic[n]=1; w.banks.capital[n]=-30;
  const events=Array.from({length:weeks+1},(_,week)=>week===3?['panic','fail'].map(act=>({
    kind:'bank',week,act,actor:{id:n},because:[{factor:'cut_share',value:.15}]
  })):[]);
  const input=JSON.stringify({save:makeEnvelope(sim,{}),n,weeks,events})+'\n';
  const actual=JSON.parse(execFileSync('dotnet',[exe,content,id],{input,maxBuffer:128*1024*1024}));
  const expected=[];
  for(let week=0;week<=weeks;week++){
    w.week=week;
    w.flows.spendWeek[18*n+9]=10000+week;
    w.flows.taxWeek[6*n]=10+week;
    recordBudget(sim); recordBankEvents(sim,events[week]);
    if(![0,3,weeks].includes(week))continue;
    const f=w.fiscal,slice=(a,len)=>a?Array.from(a.subarray(n*len,(n+1)*len)):Array(len).fill(0);
    const fiscal={cap:capOf(w,n),open:[0,1,2,3,4].map(k=>taxOpen(w,sim.tables,n,k)),autoBudget:w.ai?.autoBudget?.[n]??0,
      taxWeek:slice(w.flows.taxWeek,6),spendWeek:slice(w.flows.spendWeek,18)};
    for(const [k,len] of Object.entries({on:5,rate:5,band:3,duty:sim.tables.goods.rows.length,level:18}))
      fiscal[k]=slice(f[k],len);
    for(const k of ['works','worksPaused','worksAutoPause','forced','pace']) fiscal[k]=f[k]?.[n]??0;
    expected.push({fiscal,books:budgetUI(sim,n),debt:debt(sim,n),quote:debt(sim,n,12345)});
  }

  deepStrictEqual(actual,JSON.parse(JSON.stringify(expected)));
  console.log(id,actual.length,'budget, debt and quote reads matched');
}
