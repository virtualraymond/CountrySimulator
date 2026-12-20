import assert from 'node:assert/strict';
import { execFileSync,spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { runMovements,ensureMov,movTable } from '../../core/politics/movements.js';
import { gather } from '../../core/politics/inputs.js';
import { NG,NLG,L } from '../../core/politics/consts.js';
import { createRng } from '../../core/rng.js';

const source=readFileSync(new URL('../Tools/views/political-movements.mjs',import.meta.url),'utf8')
  .replaceAll("from '../core/","from '"+new URL('../../core/',import.meta.url).href);
const {politicalMovements}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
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
  const pin=gather({world:w,tables}),S=pin.nS,G=S*pin.nP;
  const proc=spawn('dotnet',['bin/Release/net8.0/PoliticalMovementChecks.dll'],{cwd,stdio:['pipe','pipe','inherit']});
  const closed=once(proc,'close');
  const reader=createInterface({input:proc.stdout})[Symbol.asyncIterator]();
  let count=0;
  async function check(world,inputs,weighted=true,month=2) {
    const context=()=>{
      const events=[];
      const scratch=weighted?{politicsWSPG:col(G*NG,i=>(i%13)*Math.PI)}:{};
      return {world:{...world,politics:structuredClone(world.politics)},tables,scratch,events,
        reason:r=>events.push(r),alert:a=>events.push(a),date:{month},rng:createRng('movement-test')};
    };
    const a=context(),b=context();
    runMovements(b,inputs);
    const gen=politicalMovements(a,inputs);
    let request=gen.next();
    while (!request.done) {
      assert.equal(request.value.phase,'politicalMovements');
      proc.stdin.write(JSON.stringify(request.value.packet)+'\n');
      const line=await reader.next();
      assert(!line.done);
      request=gen.next(JSON.parse(line.value));
    }
    assert.deepStrictEqual(a.rng.getState(),b.rng.getState());
    assert.deepStrictEqual(a.events,b.events);
    for(const k of ['rad','loy','movementAcc']) assert.deepStrictEqual(a.world.politics[k],b.world.politics[k]);
    const ma=a.world.politics.mov,mb=b.world.politics.mov;
    if (!mb) { assert.equal(ma,undefined); count++; return b.world; }
    assert.equal(ma.list.length,mb.list.length);
    for(let i=0;i<ma.list.length;i++) assert.deepStrictEqual(ma.list[i],mb.list[i]);
    assert.deepStrictEqual(ma,mb);
    count++;
    return b.world;
  }
  try {
    await check(w,pin,false);
    const live=await check(w,pin);
    if (live.politics.mov && w.dims.nNations<=12) {
      const P=live.politics,M=ensureMov(live);
      P.months=3000;
      live.week=101;
      P.rad.set(col(G,i=>i%8*.12));P.loy.set(col(G,i=>.85-P.rad[i]));
      for (let n=0;n<w.dims.nNations;n++) {
        P.law[n*NLG+L.FRANCHISE]=2;
        P.law[n*NLG+L.PRESS]=n%2?3:2;
        P.campaign[n]={lg:L.LAND_REFORM,target:2,start:98};
        for(const tech of tables.techs.rows)M.techFix[n+':'+tech.id]=true;
      }
      for(const m of M.list) {
        m.action={kind:m.id%2?'suppress':'bolster',since:5};
        m.activism=(m.id%4)*.3;
        m.share.fill(.27);
      }
      M.failed=[];
      const changed=await check(live,pin,true,0);
      changed.politics.campaign.fill(null);
      changed.politics.months+=3000;
      for(const m of changed.politics.mov.list) { m.share.fill(0); m.activism=.1; }
      await check(changed,{...pin,heads:new Float64Array(G)},false);
      // Activate every script, including types whose creation condition is disabled.
      // Also exercise operations on stale share arrays, transferred states and foreign groups.
      const types=movTable(tables).rows;
      const template=M.list[0];
      const active=template.nation;
      M.list=M.list.filter(m=>m.nation!==active);
      for (const [type,row] of types.entries()) {
        const m=structuredClone(template);
        Object.assign(m,{type,typeId:row.id,id:M.nextId++,activism:type%3*.42,support:.45,action:null});
        m.share=type===1?new Float64Array(0):col(G,i=>i%5*.09);
        M.list.push(m);
      }
      P.law[active*NLG+L.PRESS]=0;
      M.list.at(-1).action={kind:'bolster',since:101};
      M.list.at(-2).action={kind:'suppress',since:101};
      for (const m of M.list.slice(-8,-2)) m.action={kind:'bolster',since:102};
      await check(live,pin,true,1);
      await check(live,pin,false,4);
    }
    console.log(id,count,live.politics.mov?.list.length??0);
  } finally {
    proc.stdin.end();
    await closed;
  }
}
