import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { breadFlags, updateUnrest, ensureTurmoil } from '../../core/politics/unrest.js';
import { securityEffects } from '../../core/politics/security.js';
import { NG, UNREST } from '../../core/politics/consts.js';
import { gather, profInfo } from '../../core/politics/inputs.js';

const source=readFileSync(new URL('../Tools/views/bread.mjs',import.meta.url),'utf8')
  .replaceAll("from '../core/","from '"+new URL('../../core/',import.meta.url).href);
const {breadFlagsNative,unrestNative}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const cwd=import.meta.dirname;
const dir=resolve(process.argv[2]??resolve(cwd,'../Assets/StreamingAssets/Ledger'));
const read=name=>readFileSync(resolve(dir,name));
execFileSync('dotnet',['build','-c','Release','--nologo','-p:NuGetAudit=false'],{cwd,stdio:'inherit'});
const col=(n,fn)=>Float64Array.from({length:n},(_,i)=>fn(i));
for (const {id} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const w=decodeValue(JSON.parse(gunzipSync(read(id+'.opening.gz'))).state);
  const S=w.dims.nStates,N=w.dims.nNations,P=profInfo(tables).nP,G=S*P;
  const cases=[];
  function check(world,pin,scratch={},t=tables) {
    const context=()=>{
      const reasons=[];
      return {world:{...world,politics:structuredClone(world.politics)},tables:t,scratch,reasons,reason:r=>reasons.push(r)};
    };
    const a=context(),b=context(), p=b.world.politics;
    const flags=breadFlags(b.world,t,pin);
    const gen=breadFlagsNative(a,pin);
    const step=gen.next();
    assert.equal(step.value.phase,'bread');
    cases.push({request:step.value,verify(result) {assert.deepStrictEqual(gen.next(result),{done:true,value:flags});}});
    for (let s=0;s<S;s++)p.policeRelief[s]=securityEffects(b.world,world.states.nation[s]).turmoil;
    p.stateTaxMult.fill(1);
    for(const m of p.mods)if(m.field==='stateTaxMult'&&m.until>world.week&&m.state>=0)p.stateTaxMult[m.state]*=m.mult;
    updateUnrest(b,pin,4,flags);
    for(let s=0;s<S;s++)p.stateTaxMult[s]*=p.turmoilTax[s];
    const unrest=unrestNative(a,pin);
    const stage=unrest.next();
    assert.equal(stage.value.phase,'unrest');
    cases.push({request:stage.value,reasonCount:b.reasons.length,verify(result) {
      assert(unrest.next(result).done);
      const actual=a.world.politics;
      for (const k of Object.keys(p)) {
        if (ArrayBuffer.isView(p[k])) {
          assert.equal(actual[k].length,p[k].length,k);
          for (let i=0;i<p[k].length;i++)assert.equal(actual[k][i],p[k][i],id+' '+k+' '+i+' got '+actual[k][i]+' expected '+p[k][i]);
        } else assert.deepStrictEqual(actual[k],p[k],k);
      }
      assert.deepStrictEqual(a.reasons,b.reasons);
    }});
  }
  if(w.politics)check(w,gather({world:w,tables}));
  const politics={grainRing:col(S*UNREST.GRAIN_RING,i=>1+(i%60)*.023),
    policeRelief:new Float64Array(S),stateTaxMult:new Float64Array(S),
    governance:col(N,i=>i%5),legitimacy:col(N,i=>[10,90,50,45,100][i%5]),
    mods:[{field:'stateTaxMult',state:0,until:20,mult:.45},{field:'stateTaxMult',state:0,until:10,mult:.95},
      {field:'stateTaxMult',state:1,until:8,mult:.77}]};
  ensureTurmoil(politics,S,P);
  for(const name of ['evAcc','eventsByHead','movementAcc','revAcc','previousMood','fired'])
    politics[name]=col(politics[name].length,i=>i%11*.085);
  Object.assign(politics,{origins:{0:{0:12,1:3},1:{},2:{0:5,2:1,3:6}},historyStart:0,
    rad:col(G,i=>(i%8)*.1),loy:col(G,i=>(i%3)*.1),solPrev:col(G,i=>1.7*(i%19)),
    unrest:col(S,i=>i%3===1?100:0),headsPrev:col(G,i=>i%9===5?0:10+i%3)});
  const world={dims:w.dims,politics,week:8,states:{nation:col(S,i=>i===S-1?-1:i%N)},
    households:{wl:col(G,i=>i%27),fE:col(G,i=>.1*(i%6))},
    nations:{policing:col(N,i=>i%4),poorRelief:col(N,i=>i%4)},
    security:{police:{size:col(N,i=>i%3+.2)}},health:{food:col(N,i=>.01*(i%4)),solAdd:col(G,i=>i%3*.15)},
    markets:{price:col(S*w.dims.nGoods,i=>i%5)}};
  const pin={nP:P,heads:col(G,i=>i%13===11?0:15+i%5),expected:col(G,i=>20-i%7),
    bread:col(S,i=>[-1,0,1,-1][i%4]),unrestFix:col(S,i=>[NaN,0,100,25,NaN,50,75][i%7])};
  check(world,pin,{localSupport:col(G*NG,i=>.017*(i%8))});
  check({...world,politics:{...politics,historyStart:null},health:null,households:{}},
    {...pin,unrestFix:col(S,()=>NaN),heads:col(G,i=>i<P?0:pin.heads[i])},{},
    {...tables,goods:{...tables.goods,index:new Map()}});
  const lines=execFileSync('dotnet',['bin/Release/net8.0/BreadChecks.dll'],
    {cwd,input:cases.map(c=>JSON.stringify(c.request)).join('\n'),encoding:'utf8',maxBuffer:128*1024*1024}).trim().split(/\r?\n/);
  assert.equal(lines.length,cases.length);
  cases.forEach((c,i)=>c.verify(JSON.parse(lines[i])));
  console.log(id,cases.length,'checks',cases.reduce((n,c)=>n+(c.reasonCount??0),0),'ordered alerts');
}
