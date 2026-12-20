import assert from 'node:assert/strict';
import { execFileSync,spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { recordProfits, updatePipeline } from '../../core/finance/investment.js';
import { recipeOf } from '../../core/production.js';
import { labourParams } from '../../core/labour/params.js';

const cwd=import.meta.dirname;
const dir=resolve(process.argv[2] ?? resolve(cwd,'../Assets/StreamingAssets/Ledger'));
const read=name=>readFileSync(resolve(dir,name));
const native=await import(pathToFileURL(resolve(dir,'Runtime/views/returns.mjs')));
execFileSync('dotnet',['build','-c','Release','--nologo','-p:NuGetAudit=false'],{cwd,stdio:'inherit'});

function stress(w,tables) {
  const {nStates:S,nGoods:G}=w.dims, T=tables.buildings.rows.length;
  const inv=w.invest;
  const pick=w.buildings.filter(b=>!b.closed && !b.plot && b.capacity>0 &&
    recipeOf(tables,b).outputs[0]?.item.kind==='good');
  const active=pick.slice(0,42);
  const one=active.find(b=>w.states.nation.some((n,s)=>n===w.states.nation[b.state] && s!==b.state));
  if (one) {
    const s=w.states.nation.findIndex((n,s)=>n===w.states.nation[one.state] && s!==one.state);
    w.buildings.push({...one,state:s});
    inv.capLast[s*T+tables.buildings.index.get(one.type)]=0;
  }
  const other=active.find(b=>b.type!==one?.type);
  if (other) for (let s=0;s<S;s++) inv.capLast[s*T+tables.buildings.index.get(other.type)]=0;
  const good=tables.goods.rows[0].id;
  w.sites=[];
  for (const [i,b] of active.entries()) {
    b.levels=i+1;
    b.moth=i%3===0?b.capacity/4:0;
    b.acct={profit:(i-5)/7,revenue:3+i*.71,madeVal:i*.73};
    const site={type:b.type,state:b.state,size:i+1.6,owner:w.states.nation[b.state],
      mat:{[good]:i+1},got:{[good]:.73},skip:{[good]:i%3}};
    w.sites.push(site,{...site,retool:true},{...site,done:true},{...site,abandoned:true});
  }
  w.buildings.push({type:'unknown',state:0,acct:{profit:2}},{type:'unknown',state:0,plot:true,closed:true,acct:{eaten:1}});
  inv.weeks=3;
  inv.stRev=new Float64Array(w.dims.nNations*T).fill(4.7);
  inv.stMade=inv.stRev.slice();
  inv.stSeen=Uint8Array.from(inv.stRev,(_,i)=>i%2);
  for (const k of ['profitCell','buyAcc','makeAcc','supplyAcc','fillAcc','natProfit']) inv[k].fill(.13);
  inv.avgCon=new Float64Array(S).fill(.76);
  for (let i=0;i<S*G;i++) {
    w.markets.price[i]*=1.21;
    w.flows.made[i]=i%9;
    w.flows.shippedIn[i]=i%3/4;
    w.flows.shippedOut[i]=i%7;
  }
  w.markets.localWanted=Float64Array.from(w.flows.made,(_,i)=>i%7);
  w.markets.localWait=Float64Array.from(w.flows.made,(_,i)=>i%5);
}

for (const {id} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const w=decodeValue(JSON.parse(gunzipSync(read(id+'.opening.gz'))).state);
  const child=spawn('dotnet',['bin/Release/net8.0/ReturnChecks.dll',dir,id],{cwd,stdio:['pipe','pipe','inherit']});
  const replies=createInterface({input:child.stdout})[Symbol.asyncIterator]();
  const {nStates:S,nGoods:G}=w.dims, P=labourParams(tables).nP;
  const counts={peers:0,margin:0};
  async function run(gen) {
    let step=gen.next();
    while (!step.done) {
      assert.equal(step.value.phase,'returns');
      child.stdin.write(JSON.stringify(step.value.packet)+'\n');
      const line=await replies.next();
      assert.ok(!line.done);
      const result=JSON.parse(line.value);
      for (const row of result.fresh??[]) counts[row.length>1?'peers':'margin']++;
      step=gen.next(result);
    }
  }
  function equal(actual,expected,label) {
    if (ArrayBuffer.isView(expected)) {
      assert.equal(actual?.constructor,expected.constructor,label);
      assert.equal(actual.length,expected.length,label);
      if (!Buffer.from(actual.buffer,actual.byteOffset,actual.byteLength).equals(
        Buffer.from(expected.buffer,expected.byteOffset,expected.byteLength))) {
        for (let i=0;i<expected.length;i++) assert.equal(actual[i],expected[i],id+' '+label+' '+i);
      }
    } else assert.deepEqual(actual,expected,label);
  }
  try {
    for (const mode of ['opening','weekly','monthly','legacy']) {
      if (mode==='weekly') stress(w,tables);
      if (mode==='legacy') {
        for (const key of ['capLast','avgCon','stRev','stMade','stSeen','buyAcc','buyLast','makeAcc','makeLast']) delete w.invest[key];
        delete w.markets.localWanted; delete w.flows.shippedIn;
      }
      const hh={stapleQ:new Float64Array(S*P).fill(1.7),stapleGot:new Float64Array(S*P).fill(.7),qG:new Float64Array(S*P*G)};
      function ctx() {
        const world={...w,invest:structuredClone(w.invest),banks:{...w.banks,profitRing:w.banks.profitRing?.slice()}};
        return {world,tables,date:{monthEnd:mode==='monthly'||mode==='legacy'},scratch:mode==='opening'?{}:{hh}};
      }
      const a=ctx(), b=ctx();
      recordProfits(a);
      await run(native.recordProfits(b));
      updatePipeline(a);
      await run(native.updatePipeline(b));
      assert.deepEqual(Object.keys(b.world.invest).sort(),Object.keys(a.world.invest).sort());
      for (const key of Object.keys(a.world.invest)) equal(b.world.invest[key],a.world.invest[key],mode+' '+key);
      equal(b.world.banks.profitRing,a.world.banks.profitRing,mode+' bank ring');
    }
    console.log(id,4*S*G,'market cells',counts);
  } finally {child.stdin.end();}
}
