import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { topDemands } from '../../core/politics/groups.js';
import { lawInfo } from '../../core/politics/laws.js';
import { gather } from '../../core/politics/inputs.js';
import { NG,NLG,L,LG } from '../../core/politics/consts.js';
import * as people from '../../core/people.js';

const source=readFileSync(new URL('../Tools/views/demands.mjs',import.meta.url),'utf8')
  .replaceAll("from '../core/","from '"+new URL('../../core/',import.meta.url).href);
const {demandsNative}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const cwd=import.meta.dirname;
const dir=resolve(process.argv[2]??resolve(cwd,'../Assets/StreamingAssets/Ledger'));
const read=name=>readFileSync(resolve(dir,name));
execFileSync('dotnet',['build','-c','Release','--nologo','-p:NuGetAudit=false'],{cwd,stdio:'inherit'});
for (const {id} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const w=decodeValue(JSON.parse(gunzipSync(read(id+'.opening.gz'))).state);
  if(!w.politics)continue;
  const S=w.dims.nStates,N=w.dims.nNations,p=w.politics;
  const pin=gather({world:w,tables}), info=lawInfo(tables), cases=[];
  function check(world,inputs) {
    const context=()=>({tables,world:{...world,politics:{...world.politics,
      demand:p.demand.slice(),demandSince:p.demandSince.slice()}}});
    const a=context(),b=context();
    const gen=demandsNative(a,inputs);
    const stage=gen.next();
    assert.equal(stage.value.phase,'demands');
    cases.push({packet:stage.value.packet,verify(result) {
      const resumed=gen.next(result);
      assert(resumed.done);
      const A=a.world.politics,B=b.world.politics;
      for (let n=0;n<N;n++) {
        // Defiance may open a petition that reads old demands before writes.
        assert.deepStrictEqual(A.demand,B.demand);
        assert.deepStrictEqual(A.demandSince,B.demandSince);
        topDemands(b,people,inputs,n);
        resumed.value(n);
        for(let k=n*NG;k<(n+1)*NG;k++) {
          assert.equal(A.demand[k],B.demand[k],id+' group '+k+' got '+A.demand[k]+' expected '+B.demand[k]);
          assert.equal(A.demandSince[k],B.demandSince[k]);
        }
      }
    }});
  }
  check(w,pin);
  const tech=new Uint8Array(N*(tables.techs?.rows.length??0)).fill(1);
  const law=new Uint8Array(N*NLG);
  const sample={...w,week:36,nations:{...w.nations,tech,press:new Uint8Array(N)},
    politics:{...p,law,leader:Uint8Array.from(p.leader,(_,i)=>[255,1,0][i%3]),
      calc:Int8Array.from(p.calc,(_,i)=>i%7===0?127:i%5-2),stanceMods:[
        {nation:0,group:1,step:0,until:37,add:5},{nation:0,group:1,step:0,until:37,add:-3.5},
        {nation:0,group:2,step:1,until:36,add:5}]},
    banks:{phase:new Uint8Array(N).fill(4)},
    diplo:{union:new Int32Array(N),blocs:[{leader:0,members:Array.from({length:N},(_,i)=>i),
      principles:{advanced_research:1}}]}};
  const heads=new Float64Array(pin.heads.length).fill(1);
  for(const ratio of [.07999999,.08,.0800001,.5]) {
    const values={...pin,heads,jobless:new Float64Array(S).fill(ratio)};
    check(sample,values);
    check({...sample,nations:{...sample.nations,tech:null},banks:null,diplo:null},values);
  }
  const current=new Uint8Array(law);
  for(let n=0;n<N;n++)current[n*NLG+L.POOR_RELIEF]=info.nSteps[L.POOR_RELIEF]-1;
  const calc=new Int8Array(p.calc.length);
  for(let n=0;n<N;n++) {
    calc[(n*NG+LG)*info.nL+info.rowOf[L.WORKING_HOURS][2]]=2;
    calc[(n*NG+LG)*info.nL+info.rowOf[L.PRESS][1]]=1;
  }
  const blocked={...sample,politics:{...sample.politics,law:current,calc,stanceMods:[],
    leader:new Uint8Array(N*NG).fill(255)},banks:null};
  check(blocked,{...pin,heads,jobless:new Float64Array(S).fill(.5)});
  check(blocked,{...pin,heads:new Float64Array(heads.length),jobless:new Float64Array(S).fill(.5)});
  check({...blocked,politics:{...blocked.politics,calc:new Int8Array(calc.length)}},pin);
  const lines=execFileSync('dotnet',['bin/Release/net8.0/DemandChecks.dll',dir,id],
    {cwd,input:cases.map(c=>JSON.stringify(c.packet)).join('\n'),encoding:'utf8',maxBuffer:64*1024*1024}).trim().split(/\r?\n/);
  assert.equal(lines.length,cases.length);
  cases.forEach((c,i)=>c.verify(JSON.parse(lines[i])));
  console.log(id,cases.length,'cases',cases.length*N*NG,'demands and start weeks');
}
