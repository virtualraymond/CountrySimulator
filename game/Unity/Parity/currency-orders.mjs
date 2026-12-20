import '../../core/tick.js';
import {COMMANDS,STANDARD_LAW_IDS} from '../../core/finance/currency.js';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {deepStrictEqual,equal} from 'node:assert/strict';

const root=resolve(process.argv[2]);
const {currencyOrders}=await import(pathToFileURL(resolve(root,'Runtime/views/currency-orders.mjs')));
const opt={cwd:import.meta.dirname,encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024};
execFileSync('dotnet',['build','-c','Release'],opt);

const cases=[];
const tables={nations:{index:new Map([['a',0]])},techs:{index:new Map([['T-29',0]]),rows:[{}]}};
function add(kind,nation,args,current,tech,gold,central) {
  const world={dims:{nNations:1},nations:{standard:Uint8Array.of(current),tech:Uint8Array.of(tech),
    par:Float64Array.of(1.5),metalPar:Float64Array.of(.99)},
    banks:{gold:[gold],silver:[1],deposits:[4],hoard:[2]},
    continent:{bullion:{silverPrice:.125,parNoted:Float64Array.of(1)}}};
  if(central)world.central={gold:[.125],silver:[1]};
  const cmd={kind,nation,args};
  const actual=structuredClone(world),alerts=[],expected=[];
  COMMANDS[kind]({world,tables,alert:a=>expected.push(a)},cmd);
  const it=currencyOrders({world:actual,tables,alert:a=>alerts.push(a)},cmd);
  const {phase,packet}=it.next().value;
  equal(phase,'currencyOrders');
  cases.push({packet,check(reply) {
    equal(it.next(reply).done,true);
    deepStrictEqual(actual,world);
    deepStrictEqual(alerts,expected);
  }});
}
for(const current of [0,1,2,3])for(const tech of [0,1])for(const gold of [0,2.625,2.875,5])for(const central of [false,true]) {
  for(const standard of [...STANDARD_LAW_IDS,'Silver','BiMetallic','gold','PAPER',-1,0,1,2,3,2.5,4,null,'invalid'])
    add('setStandard',central?0:'a',{standard},current,tech,gold,central);
  add('suspendGold','a',{},current,tech,gold,central);
  add('setStandard','missing',{standard:'gold'},current,tech,gold,central);
  add('suspendGold',1,{},current,tech,gold,central);
}
const input=cases.map(c=>JSON.stringify(c.packet)).join('\n')+'\n';
const output=execFileSync('dotnet',['bin/Release/net8.0/Parity.dll','currencyOrders'],{...opt,input}).trim().split(/\r?\n/);
equal(output.length,cases.length);
cases.forEach((c,i)=>c.check(JSON.parse(output[i])));
console.log(cases.length,'currency choices, reserve thresholds, exchange pegs and refusals matched');
