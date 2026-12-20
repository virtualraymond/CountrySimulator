import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { updateRanks } from '../../core/politics/rank.js';
import { rankInputs, applyRanks } from '../Tools/views/power-ranks.mjs';

const cwd=import.meta.dirname;
const dir=resolve(process.argv[2]??resolve(cwd,'../Assets/StreamingAssets/Ledger'));
const read=name=>readFileSync(resolve(dir,name));
execFileSync('dotnet',['build','-c','Release','--nologo','-p:NuGetAudit=false'],{cwd,stdio:'inherit'});
for (const {id} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  const w=decodeValue(JSON.parse(gunzipSync(read(id+'.opening.gz'))).state);
  const N=w.dims.nNations, cases=[];
  function add(nations,diplo,week=100) {
    const actual={dims:w.dims,week,nations,diplo:structuredClone(diplo)};
    const reference={...actual,diplo:structuredClone(diplo)};
    const packet=rankInputs({world:actual});
    updateRanks(reference,tables);
    cases.push({actual,packet,expected:reference.diplo});
  }
  add(w.nations,w.diplo,w.week);
  add(w.nations,null);
  add(w.nations,{});
  add(w.nations,{rank:new Int8Array(N+1).fill(6)});
  const rank=(value,start)=>({rank:new Int8Array(N).fill(value),rankLow:new Int32Array(N).fill(start)});
  add({},rank(7,74));
  const column=fn=>Float64Array.from({length:N},(_,i)=>fn(i));
  const thresholds=[1,0.9,0.75,0.675,0.674999999,0.5,0.45,0.44999999,0.15,0.135,0.13499999,0];
  const nations={outputYear:column(i=>thresholds[i%thresholds.length]*1e6)};
  for (const old of [0,2,4,6,7]) for (const since of [-1,75,74,73]) add(nations,rank(old,since));
  // Multiple exchange rates, dominant economies and near-ties for the mean bar.
  for (let k=0;k<9;k++) add({
    par:column(i=>1+(i%5)*.12),
    outputYear:column(i=>i===k?1e10:1.5e8*((i+k)%21))
  },{rank:Int8Array.from({length:N},(_,i)=>[0,2,4,6,7][i%5]),
      rankLow:Int32Array.from({length:N},(_,i)=>i%3===0?-1:73+i%5)});
  const lines=execFileSync('dotnet',['bin/Release/net8.0/RankChecks.dll',dir,id],
    {cwd,input:cases.map(c=>JSON.stringify(c.packet)).join('\n'),encoding:'utf8',maxBuffer:16*1024*1024})
    .trim().split(/\r?\n/);
  assert.equal(lines.length,cases.length);
  for (const [i,{actual,expected}] of cases.entries()) {
    const prior=actual.diplo?.rank, timer=actual.diplo?.rankLow;
    applyRanks({world:actual},JSON.parse(lines[i]));
    if(prior?.length===N) {
      assert.equal(actual.diplo.rank,prior);
      assert.equal(actual.diplo.rankLow,timer);
    }
    assert.deepStrictEqual(actual.diplo,expected,id+' case '+i);
  }
  console.log(id,cases.length,'monthly snapshots',N,'nations');
}
