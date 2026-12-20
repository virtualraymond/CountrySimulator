import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { Book, clearBook, clearUniform } from '../../core/market/clearing.js';
import { createRng } from '../../core/rng.js';

// The view is installed under Runtime/views. Resolve its relative imports
// in memory against the same browser source as the reference solver.
const source=readFileSync(new URL('../Tools/views/book-batch.mjs',import.meta.url),'utf8')
  .replaceAll("from '../core/","from '"+new URL('../../core/',import.meta.url).href);
const {bookInputs,applyBook}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const rng=createRng('posted books').stream('market');
const tables={
  goods:{rows:[{id:'grain'},{id:'wood'},{id:'iron'}]},
  services:{rows:[{id:'lodging'},{id:'rail'},{id:'construction'}]},
  buildings:{index:new Map([['mill',4]])},
  states:{rows:Array.from({length:8},(_,i)=>({id:'s'+i}))},
  nations:{rows:Array.from({length:4},(_,i)=>({id:'n'+i}))},
  needs:{rows:[{id:'staple_food',goods:[{good:'grain'}]}]}
};
const world={
  dims:{nStates:8,nGoods:3}, states:{nation:[0,1,2,3,0,1,-1,3]},
  nations:{econ:[0,1,2,3],planOrder:[null,null,null,['industry','other','hh_staple']],
    decrees:['grain','lodging','iron'].map(good=>({nation:'n0',good,buildingType:'mill'}))},
  markets:{price:Float64Array.from({length:24},(_,i)=>1+i/100)},
  services:{price:Float64Array.from({length:24},(_,i)=>1.5-i/100),band:new Int8Array(24)}
};
function snapshot(b) {
  return [b.state,b.item,b.isService,b.pStar,b.offerAtP,b.normalTotal,b.rationed,b.soldTotal,b.shelfLeft,
    b.buyTotal,b.sellTotal,b.bQty.slice(0,b.nBuy),b.bGot.slice(0,b.nBuy),b.sGot.slice(0,b.nSell)];
}
function context(observe) {
  const events=[];
  return {tables,world,events,reason:r=>events.push(r),observe:observe?{
    offers:(_,b)=>events.push(['offers',snapshot(b)]),
    ration:(_,b,n)=>events.push(['ration',n,snapshot(b)])
  }:undefined};
}
const cases=[];
for (const [count,observe] of [[0,false],[1,true],[484,false],[484,true]]) {
  const actual=context(observe), expected=context(observe);
  const books=[], answers=[];
  for(let k=0;k<count;k++) {
    const b=new Book(1), service=k%7>=4;
    b.reset(k%8,k%3,service);
    b.fixed=service && b.item===2;
    b.basis=1.2; b.cover=service?0.2:k%3===0?13:6; b.eta=service?2:4;
    b.cap=k%5===3?0.8:Infinity; b.floor=k%9===1?0.95:0;
    const buyers=k%11===0?0:k%13===0?1:rng.int(20)+1;
    const sellers=k%11===0||k%13===0?0:rng.int(9);
    for (let i=0;i<buyers;i++) {
      const cls=i%6, type=[4,3,2,1,5,6][cls];
      b.addBuyAt(type,i,rng.range(.01,8),k%13===0?0:k%10===1?Infinity:i%3===2?1:rng.range(.1,6),
        cls,-1,i%2===1?4:1,-1);
    }
    for (let j=0;j<sellers;j++)
      b.addSellAt(1,j,rng.range(.01,6),-1,j%3===1?-1:rng.range(0,4),j%2?1.2:0,.04,j%4?0.1:-1);
    const copy=structuredClone(b);
    if(copy.fixed) clearBook(expected,copy);
    else clearUniform(expected,copy,{base:b.basis,cover:b.cover,eta:b.eta,cap:b.cap,floor:b.floor});
    books.push(b); answers.push(snapshot(copy));
  }
  cases.push({books,answers,expected,actual,packet:bookInputs(actual,books)});
}
const cwd=import.meta.dirname;
execFileSync('dotnet',['build','-c','Release','--nologo','-p:NuGetAudit=false'],{cwd,stdio:'inherit'});
const input=cases.map(c=>JSON.stringify(c.packet)).join('\n');
const results=execFileSync('dotnet',['bin/Release/net8.0/BookBatchChecks.dll'],{cwd,input,encoding:'utf8',maxBuffer:16*1024*1024}).trim().split(/\r?\n/);
assert.equal(results.length,cases.length);
for (const [i,{books,answers,expected,actual}] of cases.entries()) {
  const result=JSON.parse(results[i]);
  for (let j=0;j<books.length;j++) {
    applyBook(actual,books[j],result,j);
    assert.deepStrictEqual(snapshot(books[j]),answers[j]);
  }
  assert.equal(actual.events.length,expected.events.length);
  for (const [k,event] of actual.events.entries()) assert.deepStrictEqual(event,expected.events[k]);
  console.log(books.length,'books',actual.events.length,'ordered events',actual.events.filter(x=>x.kind==='ration').length,'shortages');
}
