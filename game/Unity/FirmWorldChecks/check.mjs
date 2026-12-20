import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {upgradeShares} from '../../core/finance/firms.js';
import {normShares,reconcileCash,syncOwner} from '../../core/finance/shares.js';
const cases=[];
for(let i=0;i<32;i++){
  const b={type:'mill',state:0,capacity:1,built:1,levels:1,cash:20,book:42,emp:[2,3],wage:7,loanIds:[1],held:{0:3},acct:{input:2}};
  const c={...b,levels:i%3+1,ownerType:i&4?4:3,ownerNation:i&8?1:0,cash:-3,wage:10,emp:[2,0],loanIds:[2],bankHeld:!!(i&16),heldBy:1};
  const start={buildings:[b,c],sites:[{bOpen:1,retool:{b:0}}],credit:{loans:[{id:1,bId:0},{id:2,bId:1}]},fin:{},week:8};
  const w=JSON.parse(JSON.stringify(start));w.states={nation:[0]};
  const count=upgradeShares(w,{});
  for(const bd of w.buildings) if(!bd.closed){normShares(w,bd);reconcileCash(bd);syncOwner(bd,8);}
  delete w.states;
  cases.push({start,count,result:w});
}
const out=JSON.parse(execFileSync('dotnet',['run','--project','Unity/FirmWorldChecks','-c','Release','--no-build'],{input:JSON.stringify(cases)}));
for(const c of out) assert.deepEqual(c.start,c.result);
console.log(out.length,'native share fixtures matched');
