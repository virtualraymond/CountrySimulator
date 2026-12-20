import { execFileSync } from 'node:child_process';
import { deepStrictEqual } from 'node:assert';
import { TEMPLATES,reasonText,reasonNamer } from '../../ui/kit/reasons.js';
import { FACTOR_WORDS,rivalWhy } from '../../ui/screens/gazette.js';

const tables={};
for(const [table,rows] of Object.entries({
  states:[{id:'north',name:'North Point'}],overseas_regions:[{id:'far',name:'Far East'}],
  nations:[{id:'a',name:'Avalon'}],buildings:[{id:'mill',name:'Brickworks'}],
  professions:[{id:'labour',name:'Labourer'}],events:[{id:'rumour',name:'Rumour',choices:'A) Wait (a while): nothing now. B) Buy forward.'}],
  laws:[{id:'tax',group:'income',groupName:'Income Tax'}]
})) tables[table]={rows,index:Object.fromEntries(rows.map((row,i)=>[row.id,i]))};
const name=reasonNamer(tables),cases=[];
const because=Object.entries({openings:2.25,jobseekers:1.55,wage:0.035,from_wage:.15,tier_from:3,tier_to:5,
  group:'north:labour',good:'tea',from:'labour',choice:'A',method_switch:true,player_order:true,
  relations:17,cohesion:4,kind:'protect',unsold:1.875,rate:.123,no_progress:2,written_off:1.25}).map(([factor,value])=>({factor,value}));
for(const key of [...Object.keys(TEMPLATES),'event.rumour','unknown.arc']) {
  const [kind,act]=key.split('.');
  cases.push({kind,act},{kind,act,where:null,target:null,because:[{factor:"rate",value:null}]});
  for(const [type,id,amount] of [['event','rumour',1234.5],['building','mill',0],['tax','head',.005],['tax','land',-.125],
    ['site','site_no',.1],['lawGroup','income',10.5],['nation',0,1234567],['band','short',.0008],['regime','wet',-1.095]]) {
    cases.push({kind,act,amount,actor:{type:'building',id:'north:mill'},target:{type,id,state:'north'},
      where:{from:'north',to:'far',state:'north'},because});
  }
}
for(const factor of [...Object.keys(FACTOR_WORDS),'score','phase','weeks','cash','kind','choice','debt_output',
  'service_revenue','premium','expected_return','hurdle','deficit','surplus','good_year'])
  for(const value of [1,.00049,0,-1,1.25,2.55,8.995,12120,1e7,'protect',true]) cases.push({because:[{factor,value}]});
cases.push({because:'memo'},{because:{kind:'subsidise',score:0}},{because:{kind:'subsidise',conf:1}});
const result=execFileSync('dotnet',['run','-c','Release','--no-launch-profile'],{
  cwd:import.meta.dirname,windowsHide:true,encoding:'utf8',maxBuffer:16*1024*1024,
  input:[tables,...cases].map(x=>JSON.stringify(x)).join('\n')+'\n'
}).trim().split(/\r?\n/);
for(const [i,r] of cases.entries()) {
  const actual=JSON.parse(result[i]);
  const expected={...reasonText(r,{name}),why:rivalWhy(r.because)};
  deepStrictEqual(actual,expected);
}
console.log(Object.keys(TEMPLATES).length,'templates,',cases.length,'records matched');
