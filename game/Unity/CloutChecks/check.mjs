import assert from 'node:assert/strict';
import { execFileSync,spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { computeClout } from '../../core/politics/groups.js';
import { gather } from '../../core/politics/inputs.js';
import { NG,NLG,L } from '../../core/politics/consts.js';
import { createRng } from '../../core/rng.js';

const source=readFileSync(new URL('../Tools/views/clout.mjs',import.meta.url),'utf8')
  .replaceAll("from '../core/","from '"+new URL('../../core/',import.meta.url).href);
const {cloutNative}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const cwd=import.meta.dirname;
const dir=resolve(process.argv[2]??resolve(cwd,'../Assets/StreamingAssets/Ledger'));
const read=name=>readFileSync(resolve(dir,name));
execFileSync('dotnet',['build','-c','Release','--nologo','-p:NuGetAudit=false'],{cwd,stdio:'inherit'});
const col=(n,fn)=>Float64Array.from({length:n},(_,i)=>fn(i));
for (const {id} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const w=decodeValue(JSON.parse(gunzipSync(read(id+'.opening.gz'))).state);
  if(!w.politics)continue;
  const S=w.dims.nStates,N=w.dims.nNations;
  const pin=gather({world:w,tables}), P=pin.nP, G=S*P;
  const proc=spawn('dotnet',['bin/Release/net8.0/CloutChecks.dll',dir,id],{cwd,stdio:['pipe','pipe','inherit']});
  const closed=once(proc,'close');
  const reader=createInterface({input:proc.stdout})[Symbol.asyncIterator]();
  async function solve(request) {
    proc.stdin.write(JSON.stringify(request)+'\n');
    const line=await reader.next();
    assert(!line.done);
    return JSON.parse(line.value);
  }
  function compare(key,a,b) {
    if (!ArrayBuffer.isView(b)) return assert.deepStrictEqual(a,b,key);
    assert.equal(a.length,b.length,key);
    for(let i=0;i<b.length;i++)if(!Object.is(a[i],b[i]))assert.equal(a[i],b[i],key+' '+i+' got '+a[i]+' expected '+b[i]);
  }
  let cases=0;
  async function check(world,inputs,live) {
    const context=()=>{
      const reasons=[];
      const scratch={politicsPin:inputs};
      if(live)scratch.localSupport=col(G*NG,i=>i%7*.001);
      return {world:{...world,politics:structuredClone(world.politics)},tables,scratch,reasons,reason:r=>reasons.push(r),
        rng:live?createRng('clout-fixture'):null};
    };
    const a=context(),b=context();
    // The JS reference still increases political participation below the
    // old thresholds. Isolate normal engagement while the candidate receives
    // the fixture's actual food column, including values below both cutoffs.
    b.world.households={...b.world.households,fE:new Float64Array(G).fill(1)};
    computeClout(b,inputs);
    const gen=cloutNative(a,inputs);
    let stage=gen.next();
    for(const phase of ['clout','cloutShares']){
      assert.equal(stage.value.phase,phase);
      stage=gen.next(await solve(stage.value));
    }
    assert(stage.done);
    for(const key of ['localSupport','politicsWPG','politicsWSPG'])compare(key,a.scratch[key],b.scratch[key]);
    const actual=a.world.politics,expected=b.world.politics;
    for (const k of Object.keys(expected)) {
      if(k==='cloutDetail') {
        for(let j=0;j<expected[k].length;j++) {
          assert.deepStrictEqual(actual[k][j],expected[k][j]);
          assert.equal(JSON.stringify(actual[k][j]),JSON.stringify(expected[k][j]));
        }
      } else compare(k,actual[k],expected[k]);
    }
    assert.deepStrictEqual(a.reasons,b.reasons);
    assert.deepStrictEqual(a.rng?.getState(),b.rng?.getState());
    cases++;
  }
  try {
    await check(w,pin,false);
    await check(w,pin,true);
    const p=structuredClone(w.politics);
    const inputs={...pin,heads:col(G,i=>i%19===0?0:100+i*2.1),lit:col(G,i=>(i%9)/8),city:col(S,i=>i%6/5)};
    Object.assign(p,{orgMods:[{nation:0,prof:-1,since:0,until:200,decay:true,add:.17},
        {nation:1,prof:0,since:1,until:110,add:-1},{nation:1,prof:1,since:1,until:111,add:-.3}],
      orgMult:[{nation:0,group:1,until:120,mult:-1},{nation:0,group:1,until:120,mult:.21}],
      rad:col(G,i=>i%3*.18),loy:col(G,i=>i%4*.1),confidence:col(N,i=>i%4*.24),
      reliefNow:col(N,i=>i%4*.12),fix:{sol:col(G,i=>i%7?NaN:22.7),lit:col(G,i=>i%4?NaN:.9),
        city:col(S,i=>i%5?NaN:.7),clout:col(N*NG,i=>i%11?NaN:.145)}});
    const sample={...w,week:110,politics:p,households:{...w.households,wl:col(G,i=>i%100),fE:col(G,i=>i%10*.1)},
      nations:{...w.nations,tech:new Uint8Array(w.nations.tech?.length??0).fill(1),
        policing:col(N,i=>i%4),internalSecurity:col(N,i=>i%4),healthSystem:col(N,i=>i%4)},
      schools:{level:col(N,i=>i%5),size:col(N,i=>i%5+.12)},
      health:{...w.health,food:col(N,i=>.015*(i%5)),solAdd:col(G,i=>i%4*.25)}};
    for(let k=0;k<3;k++) {
      for(let n=0;n<N;n++) {
        for(const l of [L.LAND_REFORM,L.EDUCATION,L.BUREAUCRACY,L.CHURCH_AND_STATE,L.PRESS,L.ECONOMIC_SYSTEM])
          p.law[n*NLG+l]=(n+l+k)%4;
        p.law[n*NLG+L.FRANCHISE]=(n+k)%3;
      }
      p.election.fill(k===0?126:k===1?110:250);
      p.campaigning.fill(0);
      await check(sample,inputs,true);
    }
  } finally {
    proc.stdin.end();
    await closed;
  }
  console.log(id,cases,'cases',N,'nations',G,'state-profession groups');
}
