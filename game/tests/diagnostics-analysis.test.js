import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shelfPrice, priceAfter } from '../core/market/curve.js';
import { staffStep } from '../core/labour/market.js';
import { lendingRoom } from '../core/finance/banks.js';
import { args, compatible, pct } from '../tools/diagnostics/io.mjs';
import { violations, totals, differences, stability } from '../tools/diagnostics/analysis.mjs';
import { forecasts,errors } from '../tools/diagnostics/returns.mjs';
import { definitions } from '../tools/diagnostics/references.mjs';

const bid={actor:'mill',posted:25,eligible:20,current:10,got:11,currentGot:10,refill:10,refillGot:1};
const market={i:0,state:'a',good:'iron',want:20,got:11,price:3,stock:6,transit:1,input:3,
  made:11,used:10,imports:2,exports:3,buyers:[bid,{...bid,actor:'trader'}]};
const proposal={selected:true,identity:1,type:'mine',state:'a',method:'m',bal:20,rev:25,exp:1040,cost:520,raw:2,size:1,equity:20,loan:500,T:1/52};
const frame={week:1,money:1,population:1,labour:1,jobless:0,markets:[market],
  groups:[{state:'a',profession:'p',workers:5,employed:3,plot:1,jobless:1,labourForce:true}],
  decisions:[{source:'owners',n:'n',decisions:[proposal]}],buildings:[],opens:[]};

test('orders, stock, workforce and financing reject independent mutations',()=>{
  assert.deepEqual(violations(frame,frame),[]);
  for(const mutate of [
    f=>f.markets[0].transit++,f=>f.markets[0].buyers[0].got+=10,
    f=>f.markets[0].want++,f=>f.groups[0].employed+=2,
    f=>f.decisions[0].decisions.push(proposal),f=>f.decisions[0].decisions[0].equity++,
    f=>f.money=NaN,f=>f.markets[0].buyers[0].current++
  ]){
    const f=structuredClone(frame);mutate(f);
    assert.ok(violations(f,frame).length);
  }
});
test('current use is covered while the refill waits. Trade does not raise local orders',()=>{
  const x=totals([frame]);
  assert.equal(x.get('buyer/a/iron/mill').currentFillPct,100);
  assert.equal(x.get('market/a/iron').fillPct,55);
  assert.equal(x.get('buyer/a/iron/mill').unmet,9);
  assert.equal(pct(0,0),null);
  assert.deepEqual(differences(x,x),[]);
  assert.ok(differences(new Map(),x).every(r=>r.status==='new'&&r.delta===null));
  assert.throws(()=>compatible({runtime:'1'},{runtime:'2'}),/runtime/);
  assert.throws(()=>compatible({start:'a'},{start:'b'}),/start/);
});
test('opening week is excluded and another level cannot retroactively dilute prior profit',()=>{
  const b={id:8,state:'a',type:'mine',levels:1,method:'m',acct:{profit:20,revenue:25,wages:5}};
  const fs=[frame,...Array.from({length:5},(_,i)=>({week:i+2,decisions:[],opens:i?[]:[{site:1,building:8}],buildings:[{...b,levels:i>=3?2:1}]}))];
  const [p]=forecasts(fs,4);
  assert.equal(p.profit,17.5);assert.equal(p.weeks,4);assert.equal(p.shared,true);
  assert.equal(errors([p]).mae,2.5);
  assert.equal(forecasts(fs.slice(0,-1),4)[0].status,'incomplete');
  fs[2].buildings[0].id=9;
  assert.equal(forecasts(fs,4)[0].status,'ambiguous');
});
test('recovery, sustained cycles, expansion and no motion are distinguishable',()=>{
  for(const [xs,expected] of [
    [[1,2],'insufficient evidence'],[[0,0,0,0,0,0],'within tolerance'],
    [[1,1,1,1,1,1],'stationary away from target'],[[1,-1,1,-1,1,-1],'repeating cycle'],
    [[8,-4,2,-1,.5,-.25],'damped oscillation'],[[6,5,4,3,2,1],'declining deviation'],
    [[1,2,4,8,16,32],'growing deviation']
  ])assert.equal(stability(xs,0).classification,expected);
  assert.throws(()=>stability([0,NaN],0));
});
test('shelf shock, restored orders, hiring recovery and credit exhaustion exercise live rules',()=>{
  const price=(F,D)=>priceAfter({base:10,price:10,F,D,eta:4,cover:6});
  assert.equal(price(0,0),10);assert.ok(price(100,0)<10&&price(0,100)>10);
  assert.ok(shelfPrice(10,4,0,100,6)>shelfPrice(10,4,600,100,6));
  let e=0;
  for(let i=0;i<52;i++){const hire=staffStep(e,100,100);assert.ok(hire>=0&&e+hire<=100);e+=hire}
  assert.ok(e>90);
  const room=reserves=>lendingRoom({reserves,deposits:100,capital:100,loans:20,reserveRatio:.1,capitalRatio:.1,conf:100});
  assert.equal(room(10),0);assert.ok(room(20)>0);
});
test('reference reader preserves repeated definitions, ancestry, quoted comments and lines',()=>{
  const rows=[...definitions('group = {\\n rule = 2 # first\\n rule = "a#b" }\\n x = 3'.replaceAll('\\n','\n'))];
  assert.deepEqual(rows.map(r=>r.path),['group','group/rule','group/rule','x']);
  assert.equal([...definitions('outer =\n{ inner = 2 }')][1].path,'outer/inner');
  assert.throws(()=>args('invariants RUN',['--good','iron']),/Unknown option/);
  assert.equal(rows[2].value,'"a#b"');assert.equal(rows[1].line,2);
});
