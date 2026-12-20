import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { explain } from '../../worker/explain/index.js';

const cwd=import.meta.dirname,root=resolve(process.argv[2]);
const read=name=>readFileSync(resolve(root,name));
execFileSync('dotnet',['build','-c','Release','-p:NuGetAudit=false'],{cwd,stdio:'inherit'});
for(const id of process.argv.length>3?process.argv.slice(3):['test5','mid12','aurelith','earth1836','earth']){
  const tables=JSON.parse(read(id+'.runtime.json'));
  for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const save=JSON.parse(gunzipSync(read(id+'.opening.gz')));
  const world=decodeValue(save.state),sim={world,tables},seen=new Set(),indices=[];
  world.buildings.forEach((b,i)=>{
    const key=[b.type,b.method,b.ownerType,b.plot,b.closed,b.mothballed].join('/');
    if(!seen.has(key)||i<150||i%100===0) indices.push(i);
    seen.add(key);
  });
  const data=JSON.parse(execFileSync('dotnet',['bin/Release/net8.0/IndustryStaffChecks.dll',root,id],
    {cwd,input:JSON.stringify({save,indices}),maxBuffer:256*1024*1024}));
  for(const [j,i] of indices.entries()){
    const b=world.buildings[i];
    const expected=['bstaff','buse'].map(k=>explain({sim,me:world.states.nation[b.state]},k+':'+b.id));
    try{assert.deepEqual(data[j],JSON.parse(JSON.stringify(expected)));}
    catch(e){console.error(id,i,b.id,e.message.slice(0,1500));process.exit(1);}
  }
  console.log(id,indices.length,'building staff and use records match, inspection read-only');
}
