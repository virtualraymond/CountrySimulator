import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeValue, encodeValue } from '../../saves/codec.js';
import { refreshGovernment } from '../../core/politics/elections.js';

const dir=resolve(process.argv[2]);
const tables=JSON.parse(readFileSync(resolve(dir,'aurelith.runtime.json')));
for(const table of Object.values(tables))table.index=new Map(table.rows.map((r,i)=>[r.id,i]));
const base=JSON.parse(gunzipSync(readFileSync(resolve(dir,'aurelith.opening.gz'))));
const input=[],expected=[];
for(const mode of ['fresh','legacy','rebuild','cached']){
  const save=structuredClone(base),w=decodeValue(save.state),p=w.politics;
  if(mode==='legacy')for(const key of ['governance','rulers','ideology','headGroup','confidence','insurrection'])delete p[key];
  if(mode!=='fresh'){
    for(let n=0;n<p.cabinet.length;n++){
      p.cabinet[n]=n+1;p.ruling[n]=n%8;
      p.law[n*21+13]=n%3;
      p.leader.fill(n%2,8*n,8*n+8);
      p.party[n*8]=p.party[n*8+1]=1;
      p.confidenceRelief[n]=.3;p.reliefEnd[n]=1055;
    }
    w.events.cards.push({event:'L11',nation:1,unit:{rebels:[2,3]}});
  }
  if(mode==='cached')for(let n=0;n<p.cabinet.length;n++)refreshGovernment(w,tables,n);
  const rebuild=mode!=='cached';
  save.state=encodeValue(w);input.push(JSON.stringify({save,rebuild}));
  for(let n=0;n<p.cabinet.length;n++)refreshGovernment(w,tables,n,rebuild);
  expected.push(p);
}
const options={cwd:import.meta.dirname,encoding:'utf8',maxBuffer:128*1024*1024};
execFileSync('dotnet',['build','-c','Release'],{...options,stdio:'inherit'});
const rows=execFileSync('dotnet',['bin/Release/net8.0/NativeGovernmentChecks.dll',dir],{...options,input:input.join('\n')+'\n'}).trim().split(/\r?\n/);
assert.equal(rows.length,input.length);
rows.forEach((line,i)=>{
  const actual=decodeValue(JSON.parse(line));
  for(const key of Object.keys(expected[i]))assert.deepEqual(actual[key],expected[i][key],i+' '+key);
});
console.log(rows.length+' native government comparisons passed.');
