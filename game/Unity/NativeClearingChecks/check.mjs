import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {Book,clearUniform,settleBook} from '../../core/market/clearing.js';
import {encodeValue} from '../../saves/codec.js';

const data = {};
for (const [table,id] of Object.entries({states:'port',goods:'grain',nations:'country'}))
  data[table]={table,schemaVersion:1,rows:[{id}]};
for (const committed of [0,8,10]) {
  const book = new Book();
  book.reset(0,0,true);
  book.addSellAt(1,0,10,-1,10);
  book.addBuyAt(1,1,3,2,3,-1,0,-2);
  book.addBuyAt(5,0,committed,1.75,4,-1,-1,0);
  const world = { dims:{nStates:1},states:{nation:[0]},nations:{econ:[1]},
    services:{price:[1],band:[0]} };
  clearUniform({world,tables:data},book,{base:1,cover:.2,eta:4,bookedPrice:1.75});
  assert.equal(book.bGot[0],Math.min(3,10-committed));
  if (committed>0) assert.equal(book.bGot[1],committed);
  assert.equal(book.sGot[0],book.bGot[0]+committed);
}
const inputs=[], expected=[];
const f=x=>Float64Array.of(x);
for(const law of [0,1,2,3]) for(const qty of [0.25,5,12,100]) for(const auto of [0,1]) {
  const world = {
    week:0,dims:{nStates:1,nGoods:1,nNations:1},
    states:{nation:Int32Array.of(0)},nations:{treasury:f(auto?0.5:100),econ:Int8Array.of(law)},
    stocks:{qty:f(10),store:f(10),inQty:f(0)},flows:{used:f(0),treasuryOut:f(0),spendWeek:new Float64Array(18)},
    markets:{price:f(2)},sites:[{nation:0,state:0,ownerType:4,owner:0,purpose:'state',cash:0,got:{grain:0},gotWeek:{grain:0}}],
    fiscal:{queue:[],projects:[],statePaid:f(0),stateStarted:Int32Array.of(0),levee:Uint8Array.of(0),irrigation:Uint8Array.of(0),
      worksPaused:Uint8Array.of(0),worksAutoPause:Uint8Array.of(auto),spendTotal:new Float64Array(18),spendMonth:f(0)}
  };
  const save={format:'lon-save',saveVersion:1,gameVersion:'test',tablesHash:null,seed:'test',rng:{seed:'test',streams:{}},
    ids:{states:['port'],goods:['grain'],nations:['country']},week:0,state:encodeValue(world),inbox:[]};
  inputs.push({data,save,qty});
  const reasons=[],ctx={world,tables:data,reason:r=>reasons.push({week:0,...r})};
  const b=new Book();
  b.reset(0,0,false);
  b.addSellAt(4,0,10,-4,10/13,0,0,10/13);
  b.addBuyAt(6,0,qty,10,5,-1,-1,-1);
  clearUniform(ctx,b,{base:2,cover:13,eta:4});
  settleBook(ctx,b,b.pStar);
  expected.push({state:encodeValue(world),reasons,price:b.pStar});
}
execFileSync('dotnet',['build',import.meta.dirname,'-c','Release'],{stdio:'inherit'});
const args=[fileURLToPath(new URL('./bin/Release/net8.0/NativeClearingChecks.dll',import.meta.url))];
const r=spawnSync('dotnet',args,{input:JSON.stringify(inputs),encoding:'utf8',maxBuffer:8*1024*1024});
if(r.status!==0)throw Error(r.stderr+r.stdout);
const results=JSON.parse(r.stdout);
assert.equal(results.length,expected.length);
for(const [i,actual] of results.entries())assert.deepStrictEqual(actual,expected[i]);
console.log(results.length+' native site and treasury books matched including columns, reasons and price');
