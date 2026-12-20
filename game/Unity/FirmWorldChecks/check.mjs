import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {nationalize} from '../../core/fiscal/nationalize.js';
import {upgradeShares,weekly,mothballLevel,reopenLevel} from '../../core/finance/firms.js';
import {normShares,reconcileCash,syncOwner} from '../../core/finance/shares.js';
const cases=[];
for(let i=0;i<32;i++){
  const b={type:'mill',state:0,capacity:1,built:1,levels:1,cash:20,book:42,emp:[2,3],wage:7,loanIds:[1],held:{0:3},acct:{input:2}};
  const c={...b,levels:i%3+1,ownerType:i&4?4:3,ownerNation:i&8?1:0,cash:-3,wage:i===31?7+Number.EPSILON*8:10,emp:[2,0],loanIds:[2],bankHeld:!!(i&16),heldBy:1};
  const start={buildings:[b,c],sites:[{bOpen:1,retool:{b:0}}],credit:{loans:[{id:1,bId:0},{id:2,bId:1}]},fin:{},week:8};
  const w=JSON.parse(JSON.stringify(start));w.states={nation:[0]};
  const count=upgradeShares(w,{});
  for(const bd of w.buildings) if(!bd.closed){normShares(w,bd);reconcileCash(bd);syncOwner(bd,8);}
  delete w.states;
  cases.push({start,count,result:w});
}
const tables={goods:{rows:[],index:new Map()},nations:{rows:[{id:'ONE'}]},buildings:{rows:[{id:'mill',buildLabourWeeks:2}],index:new Map([['mill',0]])}};
for (const action of ['weekly','nationalize','idle']) for (let i=0;i<20;i++) {
  const b={id:'A',type:'mill',state:0,ownerNation:0,ownerType:3,capacity:3,built:3,levels:3,cash:5,book:12,
    loanIds:[1],missedMonths:i%3,emptyMonths:i%6,revE:1,costE:i%4,run:i%2};
  const start={week:3,buildings:[b],sites:[{id:'S',owner:0,loanId:2}],credit:{loans:[
    {id:1,bank:0,principal:2,arrears:i%2,lv:i%3+1},{id:2,bank:0,principal:5,arrears:1}]},
    dims:{nStates:1,nNations:1,nGoods:0},labour:{wage:[2]},nations:{treasury:[100],econ:[i%4]},fiscal:{},alerts:[]};
  const world=structuredClone(start);world.states={nation:[0]};
  const reasons=[],ctx={world,tables,date:{monthEnd:true,weekOfMonth:3},reason:r=>reasons.push({week:3,...r})};
  const cmd={kind:'nationalize',nation:'ONE',args:{building:'A',paid:false,levels:i%5}};
  if(action==='weekly') weekly(ctx);
  else if(action==='nationalize'){
    const code=nationalize(ctx,0,'A',i%5,false);
    if(code) world.alerts.push({week:3,kind:'command-rejected',command:'nationalize',code});
  } else {
    const why=[{factor:'player_order',value:1}];
    mothballLevel(ctx,0,why);reopenLevel(ctx,0,why);
  }
  cases.push({start,action,cmd,result:{buildings:world.buildings,credit:world.credit,reasons,alerts:world.alerts}});
}
const out=JSON.parse(execFileSync('dotnet',['run','--project','Unity/FirmWorldChecks','-c','Release','--no-build'],{input:JSON.stringify(cases)}));
for(const c of out) assert.deepEqual(c.actual??c.start,c.result);
console.log(out.length,'native firm fixtures matched');
