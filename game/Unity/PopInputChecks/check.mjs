import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { read as browser } from '../../core/pop/inputs.js';
import { meta } from '../../core/pop/state.js';

const cwd=import.meta.dirname;
const dir=resolve(process.argv[2] ?? resolve(cwd,'../Assets/StreamingAssets/Ledger'));
const read=name=>readFileSync(resolve(dir,name));
const { populationInputs }=await import(pathToFileURL(resolve(dir,'Runtime/views/pop-inputs.mjs')));
const file=new URL('../../core/stages/population.js',import.meta.url);
const source=readFileSync(file,'utf8').replace(/from '([.][^']+)'/g,
  (_,path)=>"from '"+new URL(path,file).href+"'")+'\nexport { freezeRef };';
const { freezeRef }=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
execFileSync('dotnet',['build','-c','Release','--nologo','-p:NuGetAudit=false'],{cwd,stdio:'inherit'});
for (const {id} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const w=decodeValue(JSON.parse(gunzipSync(read(id+'.opening.gz'))).state);
  const m=meta(tables), S=w.dims.nStates, G=S*m.nP, cases=[];
  function check(snapshot,first) {
    const clone=()=>({...snapshot,pop:{...snapshot.pop,lit:snapshot.pop.lit.slice(),
      ref:{set:first?0:1,income:1.91,handWage:4.7,untouched:4}}});
    const world=clone(), reference=clone();
    const expected=browser({world:reference,tables});
    expected.first=!reference.pop.ref.set;
    if (expected.first) freezeRef(reference,tables,expected);
    const gen=populationInputs({world,tables}), stage=gen.next();
    assert.equal(stage.value.phase,'populationInputs');
    cases.push({packet:stage.value.packet,world,reference,expected,gen});
  }
  check(w,true);
  check(w,false);
  const floats=(n,fn)=>Float64Array.from({length:n},(_,i)=>fn(i));
  const pin={};
  for (const field of ['wage','jobless','openings','fed','realSpend','realIncome','level','ls','spendWeek',
    'lit','plotIncome','yeomanShare','plotRoom','rent']) {
    pin[field]={'*':.18,['*:'+m.ids[0]]:.45,[tables.states.rows[0].id]:.52,
      [tables.states.rows[0].id+':'+m.ids[0]]:field==='jobless'?2:.765};
  }
  const pop={...w.pop,n:floats(G*3,i=>Math.floor(i/3)%5?i%7/13:0),weeksAcc:5,
    city:floats(G,i=>i%11),slum:floats(G,i=>i%7),fedSum:floats(G,i=>i%20/4)};
  const households={...w.households,cpi:floats(S,i=>i%3===0?0:i%9/8),incomeLast:floats(G,i=>i%31-4.7),
    level:floats(G,i=>i%4+.17),realSpend:floats(G,i=>i%13/8),onPlot:floats(G,i=>i%7/9),
    budget:floats(G,i=>i%5/7),employed:floats(G,i=>i%9/31)};
  const labour={...w.labour,wage:floats(G,i=>(i%31+1)/7),vacant:null,
    openProd:floats(G,i=>i%3),hired:floats(G,i=>i%5/7),yeomanShare:floats(S,i=>i%3/4),
    plotP0:floats(S,i=>i%12),coOwnS:floats(S,i=>i%3/19),crewPeas:floats(S,i=>i%7/21)};
  const mixed={...w,pop,households,labour};
  check(mixed,true);
  check({...mixed,pop:{...pop,pin}},true);
  check({...mixed,pop:{...pop,weeksAcc:0,n:new Float64Array(G*3)},households:{...households,
    incomeLast:Float32Array.from(households.incomeLast),level:null,employed:null,realSpend:null},
    labour:{...labour,wage:Float32Array.from(labour.wage)}},true);
  check({...mixed,pop:{...pop,on:0},households:{...households,startAges:floats(3*G,i=>i%3/3)}},false);
  const out=execFileSync('dotnet',['bin/Release/net8.0/PopInputChecks.dll',dir,id],{cwd,
    input:cases.map(c=>JSON.stringify(c.packet)).join('\n'),encoding:'utf8',maxBuffer:64*1024*1024});
  const results=out.trim().split('\n').map(row=>JSON.parse(row));
  assert.equal(results.length,cases.length);
  let checked=0;
  for (const [i,{world,reference,expected,gen}] of cases.entries()) {
    const step=gen.next(results[i]);
    assert.ok(step.done);
    const actual=step.value;
    assert.deepEqual(Object.keys(actual),Object.keys(expected));
    assert.equal(actual.first,expected.first);
    assert.deepEqual(world.pop.ref,reference.pop.ref);
    assert.equal(actual.lit,world.pop.lit);
    for (const key in expected) if (ArrayBuffer.isView(expected[key])) {
      assert.equal(actual[key].constructor,Float64Array);
      assert.equal(actual[key].length,expected[key].length);
      for (let j=0;j<expected[key].length;j++)
        assert.equal(actual[key][j],expected[key][j],id+' '+i+' '+key+' '+j);
      checked+=actual[key].length;
    }
    for (let s=0;s<S;s++) for (let p=0;p<m.nP;p++) assert.equal(actual.hhId(s,p),expected.hhId(s,p));
  }
  console.log(id,checked,'monthly inputs and',cases.length,'reference checks');
}
