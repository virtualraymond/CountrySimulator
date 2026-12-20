import assert from 'node:assert/strict';
import { execFileSync,spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { openCap,mothCap } from '../../core/state.js';
import { INVEST } from '../../core/finance/investment.js';
import { hostCapacity } from '../Tools/views/host-capacity.mjs';

// Isolate the exact aggregation block from candidates without running planning,
// hiring, forecast or funding. Fail loudly if its boundaries move.
const source=readFileSync(new URL('../../core/finance/investment.js',import.meta.url),'utf8');
const start=source.indexOf('const offset = new Int32Array(nS);',source.indexOf('export function candidates('));
const end=source.indexOf('const openM = scan?.open',start);
assert.ok(start>=0 && end>start);
const reference=new Function('world','tables','h','nT','R','scan','openCap','mothCap',
  '"use strict";const nS=world.dims.nStates,inv=world.invest;\n'+source.slice(start,end)+
  'return {offset,capST,allST,mothST,liveIdx,local,natRing,natCap};');
const cwd=import.meta.dirname;
const dir=resolve(process.argv[2]??resolve(cwd,'../Assets/StreamingAssets/Ledger'));
const read=name=>readFileSync(resolve(dir,name));
execFileSync('dotnet',['build','-c','Release','--nologo','-p:NuGetAudit=false'],{cwd,stdio:'inherit'});
const proc=spawn('dotnet',['bin/Release/net8.0/HostCapacityChecks.dll'],{cwd,stdio:['pipe','pipe','inherit']});
const closed=once(proc,'close');
const reader=createInterface({input:proc.stdout})[Symbol.asyncIterator]();
let cases=0,records=0;
async function check(world,tables,h,scan=null,R=INVEST.RING) {
  const nT=tables.buildings?.rows.length??0;
  const expected=reference(world,tables,h,nT,R,scan,openCap,mothCap);
  const gen=hostCapacity({world,tables},h,nT,R,scan);
  let request=gen.next();
  if (!request.done) {
    assert.equal(request.value.phase,'hostCapacity');
    proc.stdin.write(JSON.stringify(request.value.packet)+'\n');
    const line=await reader.next();
    assert(!line.done);
    request=gen.next(JSON.parse(line.value));
  }
  assert.ok(request.done);
  const actual=request.value;
  for(const key of ['offset','capST','allST','mothST','liveIdx','natRing','natCap']) {
    const a=actual[key],b=expected[key];
    assert.equal(a.constructor,b.constructor,key);
    assert.deepStrictEqual(a,b,key);
  }
  const local=actual.local;
  assert.strictEqual(local.offset,actual.offset);
  assert.equal(local.cells,expected.local.cells);
  assert.deepStrictEqual(local.indices,expected.local.indices);
  for(const key of ['buildings','sites']) {
    assert.equal(local[key].length,expected.local[key].length);
    for(let i=0;i<local[key].length;i++) assert.strictEqual(local[key][i],expected.local[key][i]);
  }
  assert.equal(typeof local.live,typeof expected.local.live);
  if(scan) {
    for(const b of local.buildings) assert.equal(local.live(b.state,b.type),expected.local.live(b.state,b.type));
    assert.equal(local.live(0,'nonexistent'),undefined);
  }
  records+=local.indices.length;
  cases++;
}
try {
  for (const {id} of JSON.parse(read('catalog.json'))) {
    const tables=JSON.parse(read(id+'.runtime.json'));
    for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
    const w=decodeValue(JSON.parse(gunzipSync(read(id+'.opening.gz'))).state);
    if (!w.invest?.profitRing) continue;
    const indices=Array.from({length:w.dims.nNations},()=>[]);
    w.buildings.forEach((b,i)=>indices[w.states.nation[b.state]]?.push(i));
    for (let h=0;h<indices.length;h++) await check(w,tables,h,{indices});
    await check(w,tables,0);
  }
  const tables={buildings:{rows:[{id:'a'},{id:'b'}],index:new Map([['a',0],['b',1]])}};
  const world={dims:{nStates:5},states:{nation:[0,1,0,-1,0]},sites:[{state:0,done:true},{state:1},{state:2,abandoned:true}],
    invest:{profitRing:Float64Array.from({length:30},(_,i)=>Math.sin(i)*2.7)},
    buildings:[{closed:true},{plot:true,moth:1},{into:0},{hold:true,moth:1},{mothballed:true},{moth:2},
      {state:4,capacity:.3},{state:2,capacity:.1},{state:1},{state:3},{type:'other'},{type:'b',capacity:0},
      {type:'b',state:2,moth:100},{type:'b',state:2,capacity:-2}].map(b=>({type:'a',state:0,capacity:2.1,...b}))};
  const scan={indices:[[...world.buildings.keys()].reverse(),[],[]]};
  await check(world,tables,0,null,3);
  await check(world,tables,0,scan,3);
  world.buildings[6].capacity=7.125;
  world.buildings[7].closed=true;
  world.sites.push({state:4});
  await check(world,tables,0,scan,3);
  await check(world,tables,2,scan,3);
  await check(world,{},0,scan,3);
  console.log({cases,records});
} finally {
  proc.stdin.end();
  await closed;
}
