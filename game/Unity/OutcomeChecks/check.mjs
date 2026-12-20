import {execFileSync} from 'node:child_process';
import {deepStrictEqual,ok} from 'node:assert';
import {resolve,join} from 'node:path';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {loadTables} from '../../data/load.js';
import {labourParams} from '../../core/labour/params.js';
import {afterMarket} from '../../core/households.js';
import {listServices} from '../../core/state.js';

const dir=resolve(process.argv[2] ?? join(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {tables}=await loadTables(['tables','aurelith'].map(s=>pathToFileURL(resolve(import.meta.dirname,'../../data',s))));
function view(name){
  const code=readFileSync(new URL('../Tools/views/'+name+'.mjs',import.meta.url),'utf8')
    .replaceAll("'../core/","'"+new URL('../../core/',import.meta.url).href);
  return import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
}
const {householdOutcomeInputs,applyHouseholdOutcome}=await view('household-outcome');
const {householdMix}=await view('household-mix');
const lp=labourParams(tables),nStates=3,nGoods=tables.goods.rows.length,nK=listServices(tables).length;
const count=lp.nP*nStates;
const field=(n,f)=>Float64Array.from({length:n},(_,i)=>f(i));
const group=f=>field(count,f);
const fixtures=[],inputs=[];
for(let j=0;j<8;j++){
  const h={cash:group(i=>i),heads:group(i=>i%7===1?0:i+1.837),
    cpi:Float64Array.of(1.4,0,-.02),level:group(()=>99),realSpend:group(()=>99),foodFill:group(()=>.317),
    avail:Uint8Array.from({length:nStates*nGoods},(_,i)=>i%6),availK:Uint8Array.from({length:nStates*nK},(_,i)=>i%5),
    mix:field(nStates*lp.needs.nSlots,i=>i%5*.12)};
  if(j%2===0) h.fE=group(i=>i*.012);
  const world={week:5,dims:{nStates,nGoods,nNations:tables.nations.rows.length},households:h,
    markets:{supply:field(h.avail.length,i=>i%3-1)},services:{supply:field(h.availK.length,i=>1-i%4)},
    states:{nation:Int16Array.of(0,1,0)},nations:{}};
  const scratch={};
  if(j!==0) scratch.hh={spent:group(i=>i%6*1.811),homeValue:group(i=>i%4*.031),eatG:group(i=>i%4*.8),
    stapleNeed:group(i=>i%4===3?0:10),stapleGot:group(i=>i%6===0?6:i%8),stapleQ:group(i=>i%6===0?6:i%9),
    C:field(count*4,i=>i%16===0?0:1.234+(i%4)*2.45),
    curves:Array.from({length:count},(_,i)=>j===1||j%2===1&&i%2===1?null:
      {curve:field(100,l=>l%13===0?0:l*(.1+i/12))})};
  if(j>2) scratch.lab={svcPaid:group(i=>i%5*.2),coOwn:new Float64Array(nStates)};
  const actual={world,scratch,date:{monthEnd:j%2===0}};
  const expected=structuredClone(actual);
  afterMarket({...expected,tables});
  const packet=householdOutcomeInputs(actual);
  if(j===4){
    const retained=householdOutcomeInputs(actual,true);
    retained.curves=packet.curves;
    deepStrictEqual(retained,packet);
  }
  inputs.push(packet);
  const mix=householdMix({...actual,tables});
  const call=mix.next();
  deepStrictEqual(call.value.phase,'householdMix');
  inputs.push(call.value.packet);
  fixtures.push({actual,expected,mix});
}
const opts={cwd:import.meta.dirname,encoding:'utf8'};
execFileSync('dotnet',['build','-c','Release','--nologo'],{...opts,stdio:'inherit'});
const input=inputs.map(x=>JSON.stringify(x)).join('\n')+'\n';
const lines=execFileSync('dotnet',['bin/Release/net8.0/OutcomeChecks.dll',dir],{...opts,input,maxBuffer:32*1024*1024}).trim().split(/\r?\n/);
for(const [j,{actual,expected,mix}] of fixtures.entries()){
  applyHouseholdOutcome(actual,JSON.parse(lines[2*j]));
  ok(mix.next(JSON.parse(lines[2*j+1])).done);
  deepStrictEqual(actual,expected,'case '+j);
  if(j)deepStrictEqual(actual.world.households.foodFill[0],.6);
}
console.log(fixtures.length,'isolated full household outcomes matched including mix, hunger, levels and availability');
