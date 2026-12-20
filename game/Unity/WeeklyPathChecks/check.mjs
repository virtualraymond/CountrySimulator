import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { weekly, yearEnd } from '../../core/progress/paths.js';

const source=readFileSync(new URL('../Tools/views/weekly-paths.mjs',import.meta.url),'utf8')
  .replaceAll("from '../core/","from '"+new URL('../../core/',import.meta.url).href);
const {weeklyPaths}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const cwd=import.meta.dirname;
const dir=resolve(process.argv[2]??resolve(cwd,'../Assets/StreamingAssets/Ledger'));
const read=name=>readFileSync(resolve(dir,name));
execFileSync('dotnet',['build','-c','Release','--nologo','-p:NuGetAudit=false'],{cwd,stdio:'inherit'});
const cases=[];
let skipped=0;
function check(id,rows,initial,year,weekOfYear,closing) {
  const week=(year-1836)*52+weekOfYear;
  function context() {
    const progress=structuredClone(initial),events=[];
    const note=event=>events.push({event,fork:[...progress.fork],week:[...progress.forkWeek]});
    return {date:{year,weekOfYear},world:{week,dims:{nNations:progress.fork.length},progress},
      tables:{nations:{rows}},events,alert:note,reason:note};
  }
  const ref=context(),got=context();
  (closing?yearEnd:weekly)(ref);
  const driver=weeklyPaths(got,closing),first=driver.next();
  const verify=()=>{
    assert.deepEqual(got.events,ref.events,id);
    assert.deepEqual(got.world.progress,ref.world.progress,id);
  };
  if (first.done) { skipped++; verify(); return; }
  assert.equal(first.value.phase,'weeklyPaths');
  cases.push({packet:first.value.packet,driver,verify});
}
const maps=JSON.parse(read('catalog.json'));
for (const {id} of maps) {
  const rows=JSON.parse(read(id+'.runtime.json')).nations.rows;
  const {archetype,fork,forkWeek}=decodeValue(JSON.parse(gunzipSync(read(id+'.opening.gz'))).state).progress;
  for (const [year,week,closing] of [[1850,51,true],[1851,0,false],[1851,1,false],[1864,51,true],
    [1865,51,false],[1865,51,true],[1866,51,true]]) check(id,rows,{archetype,fork,forkWeek},year,week,closing);
}
for (const closing of [false,true]) {
  const mixed={archetype:Int8Array.of(0,-1,2,1,0),fork:Int8Array.of(-1,-1,0,1,-1),
    forkWeek:Int32Array.of(-1,-1,900,980,-1)};
  check('mixed',[{id:'a'},null,{id:'b'},{id:'c'}],mixed,closing?1865:1851,closing?51:0,closing);
  mixed.fork.fill(1);
  check('complete',[],mixed,closing?1865:1851,closing?51:0,closing);
}
assert.equal(skipped,maps.length*5);
const input=cases.map(c=>JSON.stringify(c.packet)).join('\n')+'\n';
const lines=execFileSync('dotnet',['bin/Release/net8.0/WeeklyPathChecks.dll'],{cwd,input,encoding:'utf8'})
  .trim().split(/\r?\n/);
assert.equal(lines.length,cases.length);
let alerts=0,defaults=0;
for (const [i,c] of cases.entries()) {
  const r=JSON.parse(lines[i]);
  assert.ok(c.driver.next(r).done);
  c.verify();
  if(c.packet.closing) defaults+=r.actions.length;
  else alerts+=r.actions.length;
}
assert.ok(alerts && defaults);
console.log({passes:cases.length+skipped,skippedBridge:skipped,alerts,defaults});
