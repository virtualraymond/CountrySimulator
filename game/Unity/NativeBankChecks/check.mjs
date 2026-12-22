import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { encodeValue, decodeValue } from '../../saves/codec.js';
import { dateOf } from '../../core/state.js';
import * as banks from '../../core/finance/banks.js';
import '../../core/stages/politics.js';

const [, , dir, dll = join(import.meta.dirname,'bin/Release/net8.0/NativeBankChecks.dll')] = process.argv;
const map=process.argv[4]??'aurelith';
const fundingOnly=process.argv.includes('--funding-only');
const opening=JSON.parse(gunzipSync(readFileSync(join(dir,map+'.opening.gz'))));
const tables=JSON.parse(readFileSync(join(dir,map+'.runtime.json')));
for (const table of Object.values(tables)) table.index=new Map(table.rows.map((r,i)=>[r.id,i]));
const data=!tables.techs?{}:{techs:{rows:tables.techs.rows,index:Object.fromEntries(tables.techs.index)}};
// The native loader migrates legacy opening fields before servicing loans.
// Compare both engines from that same opening, including every active ledger.
if(opening.state.households?.fE || opening.state.pop?.famState || opening.state.health?.food){
  const migrated=JSON.parse(execFileSync('dotnet',[dll],{encoding:'utf8',maxBuffer:128*1024*1024,
    input:JSON.stringify({save:opening,data,actions:[]})+'\n'}));
  for(const key of ['banks','credit','sites','buildings','nations'])
    assert.deepEqual(decodeValue(migrated.state[key]),decodeValue(opening.state[key]),'opening migration '+key);
  opening.state=migrated.state;
}
function compare(label,setup,actions) {
  const world=decodeValue(opening.state), reasons=[];
  setup(world);
  const save={...opening,week:world.week,state:encodeValue(world)};
  const ctx={world,tables,date:dateOf(world.week),
    reason:r=>reasons.push({week:world.week,...r}),alert:a=>world.alerts.push({week:world.week,...a})};
  for(const {kind,args} of actions) {
    if(kind==='bankOp') banks.bankOp(ctx,...args);
    else banks[kind](ctx,args);
  }
  const actual=JSON.parse(execFileSync('dotnet',[dll],{encoding:'utf8',maxBuffer:128*1024*1024,
    input:JSON.stringify({save,data,actions})+'\n'}));
  assert.deepEqual(actual.reasons,reasons);
  const got=decodeValue(actual.state);
  for (const key of Object.keys(world)) assert.deepEqual(got[key],world[key],label+' '+key);
  assert.deepEqual(Object.keys(got),Object.keys(world));
  console.log(label, reasons.length, 'reasons',world.alerts.length,'alerts');
  return got;
}

const weekly={kind:'weekly'},service={kind:'service'};
if(!fundingOnly){
compare('opening',()=>{},[service]); compare('weekly',()=>{},[weekly]);
compare('panic',w=>{w.week=3;w.banks.lossRing.fill(1e9);w.banks.conf.fill(10);},[weekly]);
if(map==='aurelith') compare('simultaneous panics',w=>{
  w.week=3; w.banks.lossRing.fill(1e9); w.banks.conf.fill(10);
  for(const [cur,bank,principal] of [[2,0,3],[1,2,4],[2,0,1.25],[0,1,2]])
    w.credit.loans.push({id:w.credit.nextId++,bank,bType:1,bId:0,cur,kind:'term',rate:.05,start:0,
      principal,arrears:.25,weekly:0,missedMonths:0,foreign:true});
  w.credit.bonds.push({id:100,issuer:2,holder:0,holderType:'foreign',face:5,rate:.04,start:0,term:0});
},[weekly]);
compare('rescue',w=>{
  w.week=7;
  w.banks.capital[0]=-w.banks.deposits[0];
  w.central.card[0]=2;
},[weekly]);
}
const n=decodeValue(opening.state.states.nation)[opening.state.buildings[0].state];
// Old saves retain contracted lines. Service draws only the interest shortfall.
const legacy=compare('legacy site credit and repayments',w=>{
  for(const cash of [0,10]){
    const id=w.sites.length,loanId=w.credit.nextId++;
    w.sites.push({id,nation:n,owner:n,ownerType:3,purpose:'private',loanId,credit:4,cash});
    w.credit.loans.push({id:loanId,bank:n,bType:6,bId:id,cur:n,kind:'site',rate:.52,start:w.week,
      principal:100,arrears:cash?2:0,weekly:0,missedMonths:0,foreign:false});
    w.banks.loans[n]+=cash?102:100;
  }
},[service]);
const [drawn,paid]=legacy.sites.slice(-2);
assert.equal(drawn.credit,3);
assert.equal(drawn.cash,0);
assert.equal(legacy.credit.loans.find(l=>l.id===drawn.loanId).principal,101);
assert.equal(legacy.credit.loans.find(l=>l.id===paid.loanId).arrears,0);
assert.ok(Math.abs(paid.cash-6.98)<1e-9);
const spec={kind:'term',bank:n,bType:1,bId:0,principal:100};
const operating=compare('operating overdraft',w=>{
  w.nations.banking[n]=2; w.banks.room[n]=1000; w.banks.freezeUntil[n]=0;
},[{kind:'newLoan',args:{...spec,kind:'overdraft',principal:25}}]);
const overdraft=operating.credit.loans.at(-1);
assert.equal(overdraft.kind,'overdraft');
assert.equal(overdraft.principal,25);
assert.ok(operating.buildings[0].loanIds.includes(overdraft.id));
if(!fundingOnly){
compare('term',w=>{w.nations.banking[n]=2;w.banks.room[n]=1000;w.banks.conf[n]=15;},[
  {kind:'newLoan',args:spec}, service,weekly]);
compare('issues',()=>{},[4,5,6,7,8,9,10,11,12,13,14,15].map(op=>({kind:'bankOp',args:[n,op,4,n,op===13?-5:2]})));
compare('interbank',w=>{
  w.credit.loans.push({id:w.credit.nextId++,bank:0,bType:8,bId:1,cur:0,kind:'interbank',rate:.05,start:w.week,
    principal:3,arrears:0,weekly:0,missedMonths:0,foreign:true});
},[1,2].map(principal=>({kind:'newLoan',args:{kind:'interbank',rate:.05,bank:0,bType:8,bId:1,principal}})));
}
