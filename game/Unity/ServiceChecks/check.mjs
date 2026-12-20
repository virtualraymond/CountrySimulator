import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { initBases, listServices } from '../../core/services.js';
import { decodeValue, encodeValue } from '../../saves/codec.js';

const content = resolve(process.argv[2] ?? resolve(import.meta.dirname, '../Assets/StreamingAssets/Ledger'));
const read = name => readFileSync(resolve(content, name));
const fixtures = [];
for (const {id:map, hash} of JSON.parse(read('catalog.json'))) {
  const tables = JSON.parse(read(map+'.runtime.json'));
  for (const t of Object.values(tables)) t.index = new Map(t.rows.map((r,i)=>[r.id,i]));
  const {state:w} = JSON.parse(gunzipSync(read(map+'.opening.gz')));
  assert.equal(w.week,0);
  const opening = {week:w.week, dims:w.dims, services:w.services, labour:{wage:w.labour.wage},
    markets:{base:w.markets.base}, buildings:w.buildings.filter(b=>b.type==='construction')
      .map(({type,method,state,built})=>({type,method,state,built}))};
  const services = listServices(tables);
  function test(label, edit) {
    const world = decodeValue(opening);
    edit?.(world);
    const state = encodeValue(world);
    initBases(world, tables);
    const expected = encodeValue(world.services);
    fixtures.push(JSON.stringify({map,hash,label,state,expected}));
  }
  test('opening');
  if (!services.some(s=>s.id==='construction')) continue;
  // A frozen start still replaces a construction placeholder if both prices are 1.
  for (const frozen of [0,1]) test('frozen-'+frozen, world=>{
    const sv = world.services;
    sv.frozen = frozen;
    sv.base.fill(55);
    sv.band.fill(-1);
    sv.pe.fill(77);
    sv.price.fill(1);
    sv.lastPrice.fill(1);
    for (let s=0;s<w.dims.nStates;s++) {
      const i = s*services.length + services.findIndex(row=>row.id==='construction');
      if (s%3===1) sv.lastPrice[i]=2;
      if (s%3===2) sv.price[i]=3;
    }
    world.labour.wage.forEach((_,i,a)=>a[i]=(i+3)/17);
    world.buildings = ['iron_framing','timber_and_brick','steel_frame','arc_welded'].map((method,i)=>
      ({type:'construction',method:'construction.'+method,state:0,built:(i+1)/3}));
    world.buildings.push({type:'construction',state:1,built:0,method:'construction.iron_framing'});
  });
  test('no-sector-or-local-base', world=>{
    world.buildings=[];
    delete world.markets.base;
    delete world.services.pe;
    world.services.price.fill(1);
    world.services.lastPrice.fill(1);
  });
}
function dotnet(args,input) {
  const result = spawnSync('dotnet',args,{cwd:import.meta.dirname, encoding:'utf8', input});
  if (result.error) throw result.error;
  if (result.status) throw Error(result.stdout+result.stderr);
  return result.stdout.trim();
}
dotnet(['build','-c','Release']);
console.log(dotnet(['bin/Release/net8.0/ServiceChecks.dll',content],fixtures.join('\n')+'\n'));
