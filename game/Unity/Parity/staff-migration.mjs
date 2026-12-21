import '../../saves/envelope.js';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { isDeepStrictEqual } from 'node:util';
import { decodeValue } from '../../saves/codec.js';
import { upgradeP10 } from '../../core/labour/init.js';

const cwd=import.meta.dirname, content=resolve(process.argv[2]??resolve(cwd,'../Assets/StreamingAssets/Ledger'));
const read=name=>readFileSync(resolve(content,name));
const base=pathToFileURL(resolve(content,'Runtime/views/staff-migration.mjs'));
const source=readFileSync(new URL('../Tools/views/staff-migration.mjs',import.meta.url),'utf8')
  .replace(/from '([^']+)'/g,(_,path)=>"from '"+new URL(path,base).href+"'");
const {staffMigration}=await import(process.argv[2]?base:'data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
function compare(a,b,path) {
  if(isDeepStrictEqual(a,b))return;
  if(a && b && typeof a==='object' && typeof b==='object') {
    for(const k of new Set([...Object.keys(a),...Object.keys(b)]))compare(a[k],b[k],path+'.'+k);
  }
  assert.fail(path+' differs');
}
function check(id,legacy) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const w=decodeValue(JSON.parse(gunzipSync(read(id+'.opening.gz'))).state);
  delete w.labour.p10;
  w.week=legacy?95:0;
  w.labour.wageMonth.fill(3.25);
  for(const [i,b] of w.buildings.entries())if(!b.plot) {
    if(i%2)delete b.opened; else b.opened=i%4===0?-100:91;
    b.wage=128;b.firedMonth=3;b.quitMonth=4;
  }
  if(legacy) {
    delete w.households.level;delete w.households.incomeLast;delete w.households.lvlNote;
  } else {
    for(let i=0;i<w.households.level.length;i++)w.households.level[i]=i%52/8;
  }
  const ref=structuredClone(w);
  upgradeP10(ref,tables);
  const task=staffMigration(w,tables),ops=[];
  let step=task.next();
  while(!step.done) {
    ops.push(step.value.operation);
    const reply=execFileSync('dotnet',['bin/Release/net8.0/Parity.dll','staffMigration'],{cwd,windowsHide:true,
      input:JSON.stringify(step.value)+'\n',encoding:'utf8',maxBuffer:64*1024*1024});
    step=task.next(JSON.parse(reply));
  }
  assert.deepEqual(ops,['staffMigration','staffing','matching','groups']);
  compare(w,ref,id);
  console.log(id,legacy?'missing optional columns':'existing columns','OK');
}
check('aurelith',true);
for(const {id} of JSON.parse(read('catalog.json')))check(id,false);
