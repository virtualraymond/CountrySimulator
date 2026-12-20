import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { HOLDER } from '../../core/money.js';
import { N_LINE } from '../../core/fiscal/consts.js';
import { newShare } from '../../core/finance/shares.js';
await import('../../core/stages/politics.js');
const {COMMANDS}=await import('../../core/fiscal/index.js');
const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
await import(pathToFileURL(resolve(content,'Runtime/core/stages/politics.js')));
const {ownershipOrders}=await import(pathToFileURL(resolve(content,'Runtime/views/ownership-orders.mjs')));
function dotnet(args,input) {
  const r=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:32*1024*1024});
  if (r.error) throw r.error;
  if (r.status) throw Error(r.stdout+r.stderr);
  return r.stdout.trim();
}
function table(name,rows) {
  return {table:name,schemaVersion:1,rows,index:new Map(rows.map((r,i)=>[r.id,i]))};
}
const tables={nations:table('nations',[{id:'A'},{id:'B'}]),states:table('states',[{id:'aa'},{id:'bb'}]),
  goods:table('goods',[{id:'iron',basePrice:2.75}]),professions:table('professions',['hands','gentry','proprietors'].map(id=>({id}))),
  buildings:table('buildings',['farm','school','factory','locked','public'].map(id=>({id,retired:id==='locked',
    public:id==='public',build:{crewWeeks:50,materials:[{good:'iron',qty:2.5}]}})))};
const arr=(n=2,x=0)=>new Float64Array(n).fill(x);
function context({mode='single',econ=2,treasury=10000}) {
  const bd={id:17,type:'factory',state:1,ownerType:HOLDER.OWNERS,ownerNation:1,capacity:6,levels:6,
    cash:71.25,book:287.5,loanIds:[1],foundingLevels:2,emp:[4],empP:[0]};
  if (mode==='foreign') bd.state=0;
  if (mode==='closed') bd.closed=true;
  if (mode==='plot') bd.plot=true;
  if (mode==='merged') bd.into=3;
  if (['farm','public','locked','school'].includes(mode)) bd.type=mode;
  if (['held','debt','locked','empty'].includes(mode)) { bd.bankHeld=true; bd.heldBy=1; }
  if (mode==='empty') bd.loanIds=[];
  if (mode==='split') bd.shares=[
    newShare(HOLDER.OWNERS,1,2,{loanIds:[1],cash:35.5,book:100}),
    newShare(HOLDER.OWNERS,0,2,{cash:10,book:20}),
    newShare(HOLDER.TREASURY,1,1,{cash:15,book:67.5}),
    newShare(HOLDER.OWNERS,1,1,{cash:10.75,book:100,heldBy:1})];
  if (mode==='multi') bd.shares=[
    newShare(HOLDER.OWNERS,1,2,{cash:35.5,book:100}),
    newShare(HOLDER.OWNERS,0,2,{cash:10,book:20}),
    newShare(HOLDER.OWNERS,1,2,{loanIds:[1],cash:25.75,book:167.5})];
  if (mode==='mixedBank') bd.shares=[
    newShare(HOLDER.OWNERS,1,2,{loanIds:[1],heldBy:1,cash:35.5,book:100}),
    newShare(HOLDER.OWNERS,0,4,{cash:35.75,book:187.5})];
  if (mode==='foreignOwner') bd.ownerNation=0;
  if (mode==='large') bd.levels=bd.capacity=35;
  if (mode==='state') bd.ownerType=HOLDER.TREASURY;
  const world={week:43,startYear:1836,dims:{nNations:2,nStates:2,nGoods:1},states:{nation:Int32Array.of(0,1)},
    buildings:[bd],labour:{wage:arr(6,1.375)},markets:{pe:arr(2,2.875)},
    nations:{treasury:arr(2,treasury),econ:Int8Array.of(2,econ),par:Float64Array.of(.85,1),ownersCash:arr(),goldNet:arr()},
    flows:{bankOp:arr(100),spendWeek:arr(2*N_LINE),treasuryOut:arr()},
    banks:{loans:arr(2,10000),deposits:arr(2,15000),capital:arr(2,1500),lossRing:arr(24)},
    credit:{loans:[{bank:1,bId:0,bType:HOLDER.BUILDING,id:1,principal:mode==='debt'?1000:49.125,arrears:.875,cur:1}]},
    households:{heads:arr(6,1),cash:arr(6),incomeAcc:arr(6)},diplo:{rel:arr(4,-98)},
    politics:{headsPrev:arr(6,1),unrest:arr(),loyal:arr(),rad:arr(6,.2),loy:arr(6,.1),evAcc:arr(8),
      turmoilTax:arr(),buildMult:arr(),pullMult:arr()}};
  if (mode!=='no_fiscal') world.fiscal={spendTotal:arr(2*N_LINE),spendMonth:arr()};
  const events=[];
  const log=(kind,x)=>events.push([kind,x,structuredClone(world)]);
  return {world,tables,events,alert:x=>log('alert',x),reason:x=>log('reason',x)};
}
const tests=[];
function add(kind,args,settings={},nation='B') {
  const cmd={kind,args,nation};
  const actual=context(settings),expected=context(settings);
  const gen=ownershipOrders(actual,cmd);
  const step=gen.next();
  COMMANDS[kind](expected,cmd);
  tests.push({gen,expected,actual,cmd,settings,step});
}
for (const kind of ['nationalize','buy_held']) {
  for (const nation of ['B',1,null,'missing']) for (const building of [17,18,'17']) add(kind,{building},{},nation);
  for (const mode of ['no_fiscal','foreign','plot','closed','merged','school','public','held','locked','debt','empty','state','split','mixedBank']) {
    for (const treasury of [0,10000]) add(kind,{building:17},{mode,treasury});
  }
}
for (const mode of ['single','multi','split','foreignOwner','large','farm']) {
  for (const econ of [0,1,2,3]) for (const paid of [true,false]) {
    for (const levels of [undefined,0,1,2.75,'4',6,99]) add('nationalize',{building:17,paid,levels},{mode,econ});
  }
  for (const owner of [0,1,2,'0',null]) add('nationalize',{building:17,owner},{mode});
}
dotnet(['build','-c','Release']);
for (let pass=0;pass<2;pass++) {
  const pending=tests.filter(t=>!t.step.done);
  if (!pending.length) break;
  const input=[tables,...pending.map(t=>{
    assert.equal(t.step.value.phase,'ownershipOrders');
    return t.step.value.packet;
  })].map(x=>JSON.stringify(x)).join('\n');
  const answers=dotnet(['bin/Release/net8.0/OwnershipOrderChecks.dll'],input).split(/\r?\n/);
  assert.equal(answers.length,pending.length);
  pending.forEach((t,i)=>{ t.step=t.gen.next(JSON.parse(answers[i])); });
}
let sales=0,purchases=0,events=0;
for (const {actual,expected,cmd,settings,step} of tests) {
  const message=JSON.stringify({cmd,settings});
  assert.deepEqual(step,{done:true,value:undefined});
  assert.deepEqual(actual.events,expected.events,message);
  assert.deepEqual(actual.world,expected.world,message);
  events+=actual.events.length;
  for (const [,x] of actual.events) {
    if (x.act==='sold') sales++;
    if (x.act?.startsWith('nationalized')) purchases++;
  }
}
assert.ok(sales && purchases);
console.log('OwnershipOrderChecks:',tests.length,'cases,',events,'callbacks,',sales,'bank sales and',purchases,'nationalization receipts matched.');
