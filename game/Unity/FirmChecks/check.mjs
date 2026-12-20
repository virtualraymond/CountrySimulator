import {execFileSync} from 'node:child_process';
import {deepStrictEqual,ok} from 'node:assert';
import {resolve,join} from 'node:path';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {loadTables} from '../../data/load.js';
import {weekly} from '../../core/finance/firms.js';
import {HOLDER} from '../../core/money.js';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
const dir=resolve(process.argv[2] ?? join(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {tables}=await loadTables(['tables','aurelith'].map(s=>pathToFileURL(resolve(import.meta.dirname,'../../data',s))));
const code=readFileSync(new URL('../Tools/views/firms.mjs',import.meta.url),'utf8')
  .replaceAll("'../core/","'"+new URL('../../core/',import.meta.url).href);
const {firmsWeekly}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const T=HOLDER.TREASURY,O=HOLDER.OWNERS;
const building=(id,extra={})=>({id,type:'mill',state:0,ownerType:O,ownerNation:0,built:2,capacity:2,levels:2,
  run:1,staffFill:1,revE:4.2,costE:5.1,lossWeeks:11,emptyMonths:5,cash:3.75,book:4,loanIds:[],...extra});
const loan=(id,extra={})=>({id,bank:0,cur:0,principal:3.2,arrears:.23,missedMonths:2,lv:1,...extra});
function fixture(end,offset){
  const world={week:17,states:{nation:[0]},dims:{nNations:2},nations:{treasury:Float64Array.of(73,100),ownersCash:Float64Array.of(0,0)},
    buildings:[
      building('plot',{plot:true}),building('closed',{closed:true}),building('public',{type:'school',run:0}),
      building('construction',{type:'construction',run:0}),building('moth',{mothballed:true}),building('zero',{capacity:0}),
      building('normal',{revE:5.1}),building('unknown',{revE:undefined}),building('idle',{run:0}),
      building('close',{levels:1,capacity:1,built:1,staffFill:0}),building('threshold',{levels:10,built:10,capacity:10,run:.9,emptyMonths:4}),
      building('below',{levels:11,built:11,capacity:11,run:.905}),building('partial',{loanIds:[2,999],missedMonths:2}),
      building('held',{bankHeld:true,heldBy:0,missedMonths:2,arrearsWeek:17}),
      building('treasury',{ownerType:T,ownerNation:1,cash:-2,arrearsWeek:17,missedMonths:2,unpaid:3,loanIds:[4]}),
      building('repeated',{loanIds:[4]}),
      building('marked',{loanIds:[3],cash:-1.27}),building('debtless',{missedMonths:3,arrearsWeek:17}),
      building('mixed',{loanIds:[7,8],shares:[
        {type:O,id:0,lv:1,cash:-1.25,book:2,loanIds:[7],missedMonths:1,arrearsWeek:17},
        {type:T,id:1,lv:1,cash:5,book:2,loanIds:[8],missedMonths:2,arrearsWeek:-1}
      ]})
    ],
    banks:{deposits:Float64Array.of(180,100),loans:Float64Array.of(30,0)},flows:{bankOp:new Float64Array(0)},
    credit:{loans:[loan(2),loan(3,{arrears:0,arrWeek:14}),loan(4),loan(7),loan(8,{arrears:0}),loan(9,{arrears:0})]},
    sites:[{id:101,owner:0,loanId:7},{id:102,owner:0,loanId:7},{id:103,owner:0,loanId:999},
      {id:104,owner:0,loanId:9},{id:105,owner:1,loanId:2,done:true}]};
  function context(w) {
    const reasons=[];
    return {world:w,tables,date:{monthEnd:end,weekOfMonth:offset},scratch:{prod:{}},reasons,reason:r=>reasons.push(r)};
  }
  return [context(world),context(structuredClone(world))];
}
execFileSync('dotnet',['build','-c','Release','--nologo'],{cwd:import.meta.dirname,stdio:'inherit'});
const worker=spawn('dotnet',['bin/Release/net8.0/FirmChecks.dll',dir],{cwd:import.meta.dirname,stdio:['pipe','pipe','inherit']});
const closed=once(worker,'close');
const lines=createInterface({input:worker.stdout})[Symbol.asyncIterator]();
try {
  const acts=new Set();
  for(const end of [false,true]) for(const offset of [undefined,2,3,4]){
    const [actual,expected]=fixture(end,offset);
    weekly(expected);
    const g=firmsWeekly(actual);
    for(let step=g.next();!step.done;){
      deepStrictEqual(step.value.phase,'firms');
      worker.stdin.write(JSON.stringify(step.value.packet)+'\n');
      step=g.next(JSON.parse((await lines.next()).value));
    }
    deepStrictEqual(actual.world,expected.world);
    deepStrictEqual(actual.scratch,expected.scratch);
    deepStrictEqual(actual.reasons,expected.reasons);
    for(const reason of actual.reasons) acts.add(reason.act);
  }
  for(const act of ['bankrupt','takeover','downsize','scrap','missed']) ok(acts.has(act),act);
  console.log('8 isolated firm fixtures matched including loss weeks, default, treasury, shared debt, idle levels and sites');
} finally {
  worker.stdin.end();
  await closed;
}
