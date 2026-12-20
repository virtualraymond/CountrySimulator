import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { spoil, addIn, addHeld, addStore } from '../../core/market/stocks.js';
import { decodeValue } from '../../saves/codec.js';

const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {spoilInputs,applySpoil}=await import(pathToFileURL(resolve(content,'Runtime/views/spoil.mjs')));
const read=name=>readFileSync(resolve(content,name));
function dotnet(args,input) {
  const result=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:32*1024*1024});
  if (result.error) throw result.error;
  if (result.status) throw Error(result.stdout+result.stderr);
  return result.stdout.trim();
}
dotnet(['build','-c','Release']);
let cases=0, cells=0, owners=0, removed=0;
for (const {id,hash} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const {state:w}=JSON.parse(gunzipSync(read(id+'.opening.gz')));
  assert.equal(w.week,0);
  const opening=decodeValue({dims:w.dims,stocks:w.stocks,flows:{used:w.flows.used,spoiled:w.flows.spoiled},
    buildings:w.buildings.map(({id,state,held,inStock})=>({id,state,held,inStock}))});
  const {nStates,nGoods}=w.dims;
  const column=()=>new Float64Array(nStates*nGoods);
  const empty={dims:w.dims,buildings:[],stocks:{qty:column(),inQty:column(),store:column()},
    flows:{used:column(),spoiled:column()}};
  const mixed=structuredClone(empty);
  mixed.flows.used.fill(17/3); mixed.flows.spoiled.fill(.0123);
  for (const [i,x] of [1/3,1e-13,2e-12,1e7,4/13].entries()) {
    const b={id:'owner'+i,state:i%2,held:{unmapped:8,empty:0}};
    mixed.buildings.push(b);
    for (let g=nGoods-1;g>=0;g--) {
      addHeld(mixed,tables,b,g,x);
      if (i!==4) addIn(mixed,tables,b,g,x*1.123);
      addStore(mixed,b.state,g,x*.25);
    }
  }
  const stores=structuredClone(empty);
  stores.stocks.qty.fill(3.7); stores.stocks.store.fill(1.17);
  const fixtures={opening,mixed,stores,empty};
  const tests=Object.values(fixtures).map(world=>JSON.stringify(spoilInputs({world,tables})));
  const lines=dotnet(['bin/Release/net8.0/SpoilChecks.dll',content,id,hash],tests.join('\n')+'\n').split(/\r?\n/);
  assert.equal(lines.length,tests.length);
  for (const [i,key] of Object.keys(fixtures).entries()) {
    const world=fixtures[key], reference=structuredClone(world);
    const keys=()=>world.buildings.reduce((sum,b)=>sum+Object.keys(b.held).length+Object.keys(b.inStock??{}).length,0);
    const before=keys();
    spoil({world:reference,tables});
    applySpoil({world,tables},JSON.parse(lines[i]));
    assert.deepEqual(world,reference,id+' '+key);
    removed+=before-keys();
    cases++; owners+=world.buildings.length; cells+=nStates*nGoods;
  }
}
assert.equal(removed,0);
console.log('Matched '+cases+' spoilage fixtures, '+owners+' building inventories and '+cells+' state-good cells. '+removed+' entries removed.');
