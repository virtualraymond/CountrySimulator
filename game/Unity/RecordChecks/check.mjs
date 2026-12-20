import {execFileSync} from 'node:child_process';
import {deepStrictEqual,ok} from 'node:assert';
import {resolve,join} from 'node:path';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {loadTables} from '../../data/load.js';
import {labourParams} from '../../core/labour/params.js';
import {recordWeek,monthEnd} from '../../core/labour/market.js';
import {HOLDER} from '../../core/money.js';

const dir=resolve(process.argv[2] ?? join(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {tables}=await loadTables(['tables','aurelith'].map(s=>pathToFileURL(resolve(import.meta.dirname,'../../data',s))));
const code=readFileSync(new URL('../Tools/views/labour-records.mjs',import.meta.url),'utf8')
  .replaceAll("'../core/","'"+new URL('../../core/',import.meta.url).href);
const {labourRecordInputs,applyLabourRecords}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const fixtures=[];
const field=(n,f)=>Float64Array.from({length:n},(_,i)=>f(i));
const T=HOLDER.TREASURY,P=HOLDER.HOUSEHOLDS;
const acct={profit:-2.371,wages:1.73};
const buildings=[
  {id:'weekly',state:0,acct,ownerType:P,emp:[.2,1.34,.01],excessMonth:.01,quitMonth:1.1,poachedMonth:.34,poachFrom:5,wage:7},
  {id:'dual',state:0,acct,ownerType:T,shares:[{type:T,lv:3},{type:P,lv:4},{type:T,heldBy:0,lv:2}],emp:[4],firedMonth:7},
  {id:'closed',state:1,closed:true,emp:[],quitMonth:1e-9,excessMonth:1.01e-9},
  {id:'plot',state:0,plot:true,emp:[1],quitMonth:1},
  {id:'single',state:1,ownerType:T,shares:[{type:P,lv:4}],acct},
  {id:'none',state:2,acct,ownerType:T,shares:[{type:T,lv:0},{type:P,lv:0}]},
  {id:'state',state:3,acct,shares:[{type:T,lv:4},{type:T,lv:2}]},
  {id:'employed',state:2,acct,emp:new Float64Array([.4]),quitMonth:.3}
];

function context(world,table,end) {
  const events=[];
  return {world,tables:table,date:{monthEnd:end},events,reason:r=>events.push(['reason',r]),alert:a=>events.push(['alert',a])};
}
for(const end of [false,true])for(const months of [0,5])for(const mode of ['full','no plots','no servants']){
  const t=mode==='no servants'?{...tables,professions:{...tables.professions,rows:tables.professions.rows.filter(r=>r.id!=='servants')}}:tables;
  const lp=labourParams(t),n=6,count=lp.nP*n;
  const labour={months,vaMonth:field(n,i=>i*.73),wbMonth:field(n,i=>3.92*i),
    va12:field(n,i=>-1.6*i),wb12:field(n,i=>1.82*i),unemp:Float64Array.of(.09,.1,.62,.01)};
  if(lp.sv>=0){
    labour.hired=field(count,()=>0);
    labour.svLast=Float64Array.of(1,1,.04,.05,0,5);
    [.9,.75,0,0,0,4.6].forEach((x,s)=>labour.hired[s*lp.nP+lp.sv]=x);
  }
  const households={heads:field(count,()=>5),cash:field(count,i=>i+.35),incE:field(count,i=>i*.75),
    jobless:Float64Array.of(1,1,2,2,0,0),labour:Float64Array.of(11,9,3,9,0,1)};
  if(mode!=='no plots'){
    Object.assign(labour,{plotIn:field(n,i=>i%2),plotOut:field(n,i=>i*.33),
      plotQuit:field(n,i=>i+.42),plotWage:field(n,i=>i*.78)});
    households.onPlot=field(count,i=>i===lp.ha ? .23 : 0);
  }
  const world={dims:{nStates:n,nNations:4},states:{nation:Int16Array.of(0,0,1,1,2,3)},
    labour,households,buildings:structuredClone(buildings)};
  const actual=context(world,t,end),expected=context(structuredClone(world),t,end);
  recordWeek(expected);
  if(end)monthEnd(expected);
  fixtures.push({actual,expected,packet:labourRecordInputs(actual),mode,end,months});
}
const opts={cwd:import.meta.dirname,encoding:'utf8'};
execFileSync('dotnet',['build','-c','Release','--nologo'],{...opts,stdio:'inherit'});
const input=fixtures.map(x=>JSON.stringify(x.packet)).join('\n')+'\n';
const lines=execFileSync('dotnet',['bin/Release/net8.0/RecordChecks.dll',dir],{...opts,input,maxBuffer:16*1024*1024}).trim().split(/\r?\n/);
for(const [j,{actual,expected,mode,end,months}] of fixtures.entries()){
  applyLabourRecords(actual,JSON.parse(lines[j]));
  const label=[mode,end,months].join('/');
  deepStrictEqual(actual.world,expected.world,label+' world');
  deepStrictEqual(actual.events,expected.events,label+' events');
  deepStrictEqual(JSON.stringify(actual.events),JSON.stringify(expected.events),label+' serialized events');
  if(end&&mode==='full'){
    ok(actual.world.households.cash[0]>.35);
    deepStrictEqual(actual.events.filter(([k])=>k==='alert').map(([,a])=>a.kind),
      ['servants-dismissed','servants-dismissed','unemployment']);
  }
}
console.log(fixtures.length,'isolated weekly and month-end labour records matched including settlement and event order');
