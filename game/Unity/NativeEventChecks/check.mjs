import {createRng} from '../../core/rng.js';
import '../../core/tick.js';
import {run} from '../../core/progress/events.js';
import {encodeValue} from '../../saves/codec.js';
import {spawnSync} from 'node:child_process';
import {deepStrictEqual} from 'node:assert';
import {fileURLToPath} from 'node:url';

const cwd=fileURLToPath(new URL('.',import.meta.url));
const build=spawnSync('dotnet',['build','-c','Release','-v:q'],{cwd,encoding:'utf8'});
if(build.status!==0) throw Error(build.stdout+build.stderr);
const inputs=[],expected=[];
const ids={nations:['A'],states:['S'],goods:['grain'],professions:['cottagers','hands','farmers'],buildings:['farm'],laws:['free','unions'],legs:[]};
const data={},tables={};
for(const [k,list] of Object.entries(ids)){
  const rows=list.map(id=>({id})),index=list.map((id,i)=>[id,i]);
  if(k==='buildings')rows[0].output='grain';
  if(k==='laws')for(const [i,r] of rows.entries())Object.assign(r,{group:'combination',order:i});
  data[k]={table:k,schemaVersion:1,rows,index:Object.fromEntries(index)};
  tables[k]={rows,index:new Map(index)};
}
const f=(...v)=>Float64Array.from(v),b=(...v)=>Uint8Array.from(v),h=(...v)=>Int16Array.from(v);
for(const [event,choice] of [['M01','B'],['M03','C'],['M04','B'],['M06','C'],['M07','A'],['H01','A'],['H02','B'],['H02','C'],['H07','B'],['H08','B'],['H08','C'],['H09','C'],['missing',-1],['L07','A'],['L07','B'],['L11','A'],['L11','B'],...['L01','L02','H05','L06','L03','L10','P5_PETITION'].flatMap(id=>[...(id==='P5_PETITION'?'AB':'ABC')].map(c=>[id,c]))]){
  for(const mode of ['normal','disabled','capped','closing','overdue']){
    const enabled=mode!=='disabled';
    const events={cards:[{id:1,event,nation:0,unit:event==='L07'?{row:1,g:3}:event==='L11'?{rebels:[7]}:0,kind:'event',stage:1,week:48,due:52,choice:mode==='overdue'?-1:choice}],
      nextId:2,capYear:mode==='capped'?1837:1836,cardsYear:h(6),timers:[{week:51,nation:0,kind:'unknown',args:{}},
        {week:52,nation:'A',kind:'setBankRate',args:{auto:true}},{week:53,nation:0,kind:'unknown',args:{}}],
      ids:['M01','M03','M04','M06','M07'],hold:h(7,0,0,12,3),last:new Int32Array(5).fill(-1000),
      stage:new Int8Array(mode==='closing'?[0,0,1,1,0]:5),endHold:h(0,0,12,12,0),goldRing:new Float64Array(13).fill(101)};
    const world={week:52,startYear:1836,events,alerts:[],setup:{player:0},dims:{nNations:1,nStates:1,nGoods:1},
      banks:{phase:b(2),gold:f(89),capital:f(40),conf:f(35),loss12:f(30),panic:b(mode==='closing'?0:1)},
      central:{card:b(0),rateTarget:f(.045)},nations:{publicSpending:b(1),banking:b(3),standard:b(2),treasury:f(193.7)},
      fiscal:{works:b(0),forced:b(0),level:new Float64Array(18),wf:f(.42),spendTotal:new Float64Array(18),spendMonth:f(0)},
      flows:{treasuryOut:f(0),spendWeek:new Float64Array(18)},labour:{profIds:ids.professions,wp:b(0,1,1),wage:f(1,1,1),wageMonth:f(1,1,1)},buildings:[{type:'farm',state:0,wage:.5,acct:{made:2}}],
      progress:{marks:f(0),markLog:[],feed:{unemp:f(mode==='closing'?.02:.09)}},politics:{law:new Uint8Array(21),campaign:[null],promises:[],ruling:b(0),clout:new Float64Array(8),rev:Int8Array.of(1),lean:new Float64Array(24),orgMult:[],eventsOff:0,queue:[],mods:[],memory:[],strikes:[],orgMods:[],priceCap:[],window:new Int32Array(21),demand:h(0,0,0,0,0,-1,0,0),unrest:f(30),loyal:f(0),rad:f(.2,.3,.4),loy:f(.1,.2,.1),headsPrev:f(7,8,9),evAcc:new Float64Array(4),turmoilTax:f(1),buildMult:f(1),pullMult:f(1)},
      households:{cash:f(1,2,3),incomeLast:f(4,5,6),heads:f(7,8,9),incomeAcc:f(0,0,0)},
      states:{nation:new Int32Array(1)},harvest:{dMult:f(.8)},markets:{demand:f(4),price:f(1)},stocks:{store:f(3)}};
    const save={format:'lon-save',saveVersion:1,gameVersion:'test',tablesHash:null,seed:'a',rng:{seed:'a',streams:{}},
      week:52,state:encodeValue(world),ids,inbox:[]};
    inputs.push(JSON.stringify({save,data,enabled}));
    const commands=[],reasons=[],inbox=[],handlers={};
    for(const kind of ['setBankRate','set_spending','set_works','crisisCard','suspendGold','override']) handlers[kind]=(_,cmd)=>commands.push(cmd);
    run({world,tables,handlers,scratch:{},rng:createRng('a'),issue:c=>inbox.push(c),reason:r=>reasons.push({week:52,...r}),alert:a=>world.alerts.push({week:52,...a})},{fire:enabled});
    expected.push({state:encodeValue(world),commands,reasons,inbox});
  }
}
const result=spawnSync('dotnet',['bin/Release/net8.0/NativeEventChecks.dll'],{cwd,input:inputs.join('\n')+'\n',encoding:'utf8',maxBuffer:8e6});
if(result.status!==0) throw Error(result.stderr);
const actual=result.stdout.trim().split(/\r?\n/).map(x=>JSON.parse(x));
deepStrictEqual(actual.length,expected.length);
for(let i=0;i<actual.length;i++) deepStrictEqual(actual[i],expected[i]);
console.log(actual.length+' event fixtures matched complete state, commands, inbox and reasons');
