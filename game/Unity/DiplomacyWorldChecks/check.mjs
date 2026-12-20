import '../../core/tick.js';
import {COMMANDS} from '../../core/commands/index.js';
import {initDiplo,monthEnd} from '../../core/politics/diplomacy.js';
import {monthEnd as blocs} from '../../core/politics/blocs.js';
import {updateRanks} from '../../core/politics/rank.js';
import {encodeValue} from '../../saves/codec.js';
import {spawnSync} from 'node:child_process';
import {deepStrictEqual} from 'node:assert';
import {fileURLToPath} from 'node:url';

const cwd=fileURLToPath(new URL('.',import.meta.url));
const ids={nations:['A','B','C'],states:['X','Y','Z'],goods:['grain','wood'],techs:['S-AD1']};
const data={},tables={};
for(const [table,list] of Object.entries(ids)){
  const rows=list.map(id=>({id})),index=list.map((id,i)=>[id,i]);
  data[table]={table,schemaVersion:1,rows,index:Object.fromEntries(index)};
  tables[table]={rows,index:new Map(index)};
}
const f=(...v)=>Float64Array.from(v),b=(...v)=>Uint8Array.from(v),inputs=[],expected=[];
for(const rel of [-55,0,32,80]) for(const mode of ['send','recall','pact','guarantee','alliance','war','truce','embargo','lapse','poor','transfer']){
  const world={week:55,alerts:[],setup:{player:0},dims:{nNations:3,nStates:3,nGoods:2},
    nations:{par:f(1,1,1),treasury:f(mode==='poor'?0:100,50,70),outputYear:f(500,200,300),tariffLevel:b(1,1,1),
      tariffImp:new Int8Array(6),tariffImpWk:new Int32Array(6).fill(-1000000)},
    states:{nation:b(0,1,2)},households:{pop:f(100,200,100),cash:f(12,21,32),heads:f(10,10,10),incomeAcc:f(0,0,0)},
    labour:{profIds:['professionals']},politics:{weekOutput:f(10,20,30),eventsOff:1},
    fiscal:{spendTotal:new Float64Array(54),spendMonth:f(0,0,0)},flows:{spendWeek:new Float64Array(54),treasuryOut:f(0,0,0)},
    trade:{book:{year:new Float64Array(18)},overrides:[]}};
  initDiplo(world,tables);
  const d=world.diplo,commands=[],reasons=[];
  const issue=(kind,args)=>commands.push({nation:'A',kind,args});
  d.rel.fill(rel);world.trade.book.year[2]=8;world.trade.book.year[3]=9;
  if(mode==='war'||mode==='truce'){
    d.wars.push({a:0,b:1,good:1,since:20,lastA:-999,lastB:-999,rounds:0,lastMove:20});
    issue(mode==='war'?'retaliate':'truce',{with:'B'});
  } else if(mode==='transfer'){
    d.claims=[{claimant:0,state:1}];
  } else if(mode==='lapse'){
    d.ally[5]=d.ally[7]=2;d.agree[1]=d.agree[3]=1;
  } else if(['pact','guarantee','alliance'].includes(mode)){
    issue('proposeAgreement',{to:'B',kind:mode});
    issue('cancelAgreement',{to:'B',kind:mode});
  } else {
    if(mode==='embargo') world.trade.overrides.push({kind:'embargo',nation:'B',target:'A',until:60});
    issue('improveRelations',{to:'B'});
    if(mode==='recall') issue('recallEmbassy',{to:'B'});
  }
  const save={format:'lon-save',saveVersion:1,gameVersion:'test',tablesHash:null,seed:'a',rng:{seed:'a',streams:{}},
    week:55,state:encodeValue(world),ids,inbox:[]};
  inputs.push(JSON.stringify({data,save,commands}));
  const ctx={world,tables,reason:r=>reasons.push({week:55,...r}),alert:a=>world.alerts.push({week:55,...a})};
  for(const cmd of commands) COMMANDS[cmd.kind](ctx,cmd);
  updateRanks(world,tables);monthEnd(ctx,4);blocs(ctx,4);
  expected.push({state:encodeValue(world),reasons});
}
const result=spawnSync('dotnet',['run','-c','Release','--project','DiplomacyWorldChecks.csproj','--no-build'],{cwd,input:inputs.join('\n')+'\n',encoding:'utf8',maxBuffer:8e6});
if(result.status!==0)throw Error(result.stderr);
const actual=result.stdout.trim().split('\n').map(line=>JSON.parse(line));
deepStrictEqual(actual.length,expected.length);
for(let i=0;i<expected.length;i++)deepStrictEqual(actual[i],expected[i]);
console.log(actual.length+' diplomatic worlds matched');
