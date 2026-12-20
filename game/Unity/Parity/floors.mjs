import { readFileSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { deepStrictEqual } from 'node:assert';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { monthEnd } from '../../core/trade/legs.js';

const dir=resolve(process.argv[2]);
const {floorInputs,applyFloors}=await import(pathToFileURL(join(dir,'Runtime/views/floors.mjs')));
const read=name=>readFileSync(join(dir,name));
const tests=[];
for (const {id} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const {state}=JSON.parse(gunzipSync(read(id+'.opening.gz')));
  const {dims,labour,markets,services,buildings}=state;
  for (const variant of [0,1]) {
    const world=decodeValue({dims,labour:{wage:labour.wage},markets:{price:markets.price},services,buildings});
    if (variant) {
      world.services.base.forEach((x,i,a)=>a[i]=x*[0,.001,100,1.1][i%4]);
      world.buildings.forEach((b,i)=>{b.closed=true; if (i%5===0) b.capacity=0;});
    }
    const ctx={world,tables},packet=floorInputs(ctx);
    const initial=world.services.floor.slice();
    monthEnd(ctx);
    tests.push({id,packet,expected:world.services.floor,initial});
  }
}
const output=execFileSync('dotnet',['run','--no-launch-profile','-c','Release','--',dir,'floors'],
  {cwd:import.meta.dirname,windowsHide:true,input:tests.map(t=>JSON.stringify(t.packet)).join('\n')+'\n',
    maxBuffer:16*1024*1024,encoding:'utf8'}).trim().split(/\r?\n/).slice(-tests.length);
tests.forEach(({id,initial,expected},i)=>{
  applyFloors({world:{services:{floor:initial}}},output[i]);
  deepStrictEqual(initial,expected,id+' running cost floors');
});
console.log(tests.length,'monthly floor comparisons matched including closed buildings, zero bases and both bounds');
