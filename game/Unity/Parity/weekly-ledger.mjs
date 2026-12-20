import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {pathToFileURL} from 'node:url';
import {decodeValue} from '../../saves/codec.js';
import {createLedger} from '../../core/ledger.js';
import {PHASE2_CHECKS} from '../../core/trade/checks.js';
import {PHASE3_CHECKS} from '../../core/finance/checks.js';
import {BORROWER} from '../../core/finance/banks.js';

const root=resolve(process.argv[2]), read=name=>readFileSync(resolve(root,'aurelith.'+name));
const tables=JSON.parse(read('runtime.json'));
for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
const base=decodeValue(JSON.parse(gunzipSync(read('opening.gz'))).state);
const {ledgerOpening,ledgerClosing}=await import(pathToFileURL(resolve(root,'Runtime/views/weekly-ledger.mjs')));
const packets=[], expected=[], labels=[], seen=new Set();
const format=(_,x)=>typeof x==='number'&&!Number.isFinite(x)?String(x):x;
function fixture(label,change,setup=()=>{}) {
  const w=structuredClone(base);
  setup(w);
  const reference=createLedger(w.fin?PHASE3_CHECKS:PHASE2_CHECKS);
  reference.begin(w,tables);
  const opening=ledgerOpening(w);
  change(w);
  const breaks=reference.end(w,tables);
  for(const b of breaks)seen.add(b.check);
  expected.push(JSON.parse(JSON.stringify(breaks,format)));
  packets.push(JSON.stringify({opening,closing:ledgerClosing(w)}));
  labels.push(label);
}
const legacy=w=>{delete w.fin;};
function overseas(w) {
  const f=()=>new Float64Array(w.dims.nGoods*2);
  w.continent??={};
  w.continent.overseas={pool:f(),inbound:f(),wkBought:f(),wkSent:f(),wkSold:f(),wkRefill:f(),wkSpoil:f(),
    purse:new Float64Array([80,90]),normalPurse:new Float64Array([80,90])};
}
fixture('balanced',()=>{});
assert.deepEqual(expected[0],[]);
fixture('goods, input ownership and cash',w=>{
  w.stocks.qty[2]+=120;
  w.stocks.inQty[4]+=2;
  w.stocks.store[7]+=40;
  w.households.cash[5]+=20000;
  w.trade.held[12]=13;
  w.trade.routes.push({src:2,good:4,waiting:300});
  w.buildings[0].inStock={[tables.goods.rows[5].id]:32};
});
fixture('first bad cell per array',w=>{
  const a=new Float64Array(w.dims.nStates*w.dims.nGoods);
  a.set([Number.MAX_VALUE,-Number.MAX_VALUE,NaN,Infinity]);
  w.probes={a,b:new Float32Array([3.4e38,-Infinity,NaN]),c:new Float64Array(w.dims.nStates).fill(Infinity),
    d:new Float64Array(w.dims.nNations).fill(-Infinity)};
});
fixture('corrupt stock and shipment',w=>{
  w.stocks.qty[1]=NaN;
  w.stocks.inTransit[3]=Infinity;
  w.flows.shippedIn[6]=-Infinity;
});
fixture('loans, bonds, bullion, bank operations',w=>{
  w.nations.par[1]=1.5;
  w.banks.gold[0]+=19;
  w.banks.silver[1]+=41;
  w.banks.hoard[1]+=60;
  w.flows.bankCross[2]+=43;
  w.flows.metalMade[1]+=74;
  w.credit.loans.push({bank:0,cur:1,bType:BORROWER.BANK,bId:2,principal:4,arrears:3},
    {bank:1,cur:1,bType:0,bId:2,principal:41,arrears:0.25});
  w.credit.bonds.push({issuer:0,holder:1,face:75},{issuer:1,holder:1,face:81},
    {issuer:1,holder:0,face:300,holderType:'owners'});
});
fixture('legacy money mixed with stock errors',w=>{
  w.nations.treasury[1]+=20000;
  w.stocks.qty[3]+=132;
  w.stocks.inTransit[1]+=53;
  w.flows.shippedOut[2]+=23;
},legacy);
fixture('overseas creation',overseas,w=>{legacy(w);delete w.continent.overseas;});
fixture('banked overseas creation',overseas,w=>{delete w.continent.overseas;});
fixture('pool and inbound movements',w=>{
  const o=w.continent.overseas;
  o.inbound[2]+=16;
  o.pool[1]+=9;
  o.wkBought[2]+=4;
  o.wkRefill[6]+=2;
  o.wkSold[9]+=3;
  o.wkSpoil[9]+=2;
  o.wkSent[1]+=7;
  w.trade.lots.push({dst:-1,good:1,qty:9},{dst:1,good:2,qty:8});
},overseas);
fixture('dense balanced shipping',w=>{
  w.flows.shippedIn.fill(1);
  w.flows.shippedOut.fill(1);
});
fixture('offsetting treasuries and small deposits',w=>{
  w.nations.treasury[0]+=8;
  w.nations.treasury[1]+=2e7;
},w=>{
  legacy(w);
  w.nations.treasury.fill(-1e15);
  w.nations.ownersCash.fill(1e15);
});
fixture('single precision opening',w=>{
  w.stocks.qty[0]+=120;
  w.flows.used[2]=20;
},w=>{
  w.stocks.qty=Float32Array.from(w.stocks.qty);
  w.stocks.inQty[0]=0.123456789;
});
fixture('no input stocks or shipments',w=>{
  w.flows.used[0]=80;
},w=>{
  delete w.stocks.inQty;
  delete w.flows.shippedIn;
  delete w.flows.shippedOut;
});
fixture('tolerance edges',w=>{
  w.flows.made[0]+=1e-7;
  w.flows.made[1]+=1.1e-6;
  w.banks.deposits[0]+=1e-12;
});
const checks=new Set([...PHASE2_CHECKS,...PHASE3_CHECKS].map(c=>c.id));
assert.deepEqual(seen,checks);
const opts={cwd:import.meta.dirname,windowsHide:true,maxBuffer:128*1024*1024};
execFileSync('dotnet',['build','-c','Release'],{...opts,stdio:'inherit'});
const output=execFileSync('dotnet',['bin/Release/net8.0/Parity.dll','ledger',root],
  {...opts,input:packets.join('\n')+'\n'}).toString().trim().split(/\r?\n/);
assert.equal(output.length,expected.length);
for(let i=0;i<output.length;i++)assert.deepEqual(JSON.parse(output[i]),expected[i],labels[i]);
console.log(labels.length,'ledger cases matched',checks.size,'checks and',expected.flat().length,'ordered breaks');
