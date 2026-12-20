import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pay, issueSubsistence } from '../../core/money.js';
import { hhPayIn, hhPayOut } from '../../core/people.js';
import { payToGroup } from '../../core/labour/market.js';
import '../../core/fiscal/index.js';
import { encodeValue } from '../../saves/codec.js';

const f = (...a) => Float64Array.from(a);
const w = {
  week: 3, dims: {nStates:2,nNations:1,nGoods:0},
  buildings:[{cash:45}], sites:[{cash:12},{cash:1e9}], nations:{ownersCash:f(80),treasury:f(100)},
  households:{cash:f(1,2,3,0,0,0),heads:f(4,2,1,0,0,0),incomeAcc:f(0,0,0,0,0,0),
    employed:f(1,2,3,0,0,0),onPlot:f(1,0,1,0,0,0)},
  labour:{wp:Uint8Array.of(1,1,0),profIds:['a','b','c'],wage:f(6,9,7,0,0,0),supply:f(4,7,6,0,0,0)},
  fin:{on:true},banks:{deposits:f(80)},fiscal:{},trade:{moneyIn:f(0),moneyOut:f(0)},
  continent:{overseas:{purse:f(32)}},flows:{wageBase:f(0,0),payoutBase:f(0),treasuryOut:f(0)}
};
const save = {format:'lon-save',saveVersion:1,gameVersion:'test',tablesHash:null,week:3,
  seed:'s',rng:{seed:'s',streams:{}},ids:{states:['a','b'],nations:['one'],goods:[]},inbox:[],state:encodeValue(w)};
const actions = [['pay',1,0,6,1,1e-7,null],['pay',1,0,5,0,2,null],['pay',5,0,6,0,3,null],['pay',4,0,7,0,4,'redeem'],
  ['group',4,0,0,1,7],['issue',0,2,2,5],['issue',0,2,2,1.125],['bad',4,0,0]];
for(const basis of ['heads','adults','cash','wages','jobless','covered',{prof:'b'},{prof:2},{prof:'unknown'}]){
  actions.push(['in',4,0,0,4.22,basis],['out',0,4,0,2.35,basis,2]);
}
actions.push(['in',3,0,1,2.27,'jobless'],['out',0,4,0,999,'cash',1],['out',1,4,0,-1,'heads',2]);
const run = spawnSync('dotnet',['bin/Release/net8.0/NativeMoneyChecks.dll'],{
  cwd:fileURLToPath(new URL('.',import.meta.url)),encoding:'utf8',input:JSON.stringify({save,actions})});
assert.equal(run.status,0,run.stderr || run.stdout);
const payments = [];
for (const [op,b,c,d,e,h,i] of actions) {
  const basis = h === 'covered' ? {jobless:p=>p===1} : h;
  if(op==='pay') pay(w,b,c,d,e,h,i);
  if(op==='issue') issueSubsistence(w,b,c,d,e);
  if(op==='group') payToGroup(w,b,c,d,e,h,true);
  if(op==='bad') assert.throws(()=>pay(w,b,c,d,0,5));
  if(op==='in') payments.push(hhPayIn(w,b,c,d,e,basis));
  if(op==='out') payments.push(hhPayOut(w,b,c,d,e,basis,i));
}
assert.deepEqual(JSON.parse(run.stdout),{state:encodeValue(w),payments});
console.log(actions.length,'payments checked against browser state and returns');
