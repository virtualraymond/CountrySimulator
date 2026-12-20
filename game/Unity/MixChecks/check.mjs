import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { labourParams } from '../../core/labour/params.js';
import { mixStep, marketSupply, makeable } from '../../core/households.js';

const cwd = import.meta.dirname;
const dir = resolve(process.argv[2] ?? resolve(cwd, '../Assets/StreamingAssets/Ledger'));
const read = name => readFileSync(resolve(dir, name));
const { householdMix } = await import(pathToFileURL(resolve(dir,'Runtime/views/household-mix.mjs')));
execFileSync('dotnet', ['build','-c','Release','--nologo','-p:NuGetAudit=false'], { cwd, stdio: 'inherit' });
const pack = a => Buffer.from(a.buffer,a.byteOffset,a.byteLength).toString('base64');
for (const { id } of JSON.parse(read('catalog.json'))) {
  const tables = JSON.parse(read(id + '.runtime.json'));
  for (const t of Object.values(tables)) t.index = new Map(t.rows.map((r,i) => [r.id,i]));
  const w = decodeValue(JSON.parse(gunzipSync(read(id + '.opening.gz'))).state);
  const lp = labourParams(tables), cases = [];
  function check(source,{monthEnd=false,snap=false,orders=null,cache=true}={}) {
    const expected=source.households.mix.slice(), actual=expected.slice();
    const clone = mix => ({...source,households:{...source.households,mix}});
    const world=clone(actual), reference=clone(expected);
    const scratch=cache ? {hh:{can:makeable(world,tables)}} : {};
    const gen=householdMix({world,tables,date:{monthEnd},scratch},snap,orders);
    const first=gen.next();
    if (!snap && !monthEnd && !lp.needs.packages) {
      assert.ok(first.done);
      assert.deepEqual(actual,expected);
      return;
    }
    assert.equal(first.value.phase,'householdMix');
    const supply = marketSupply(reference);
    const book = orders ?? (lp.needs.packages ? supply : null);
    for (let s=0;s<w.dims.nStates;s++) mixStep(reference,tables,lp,s,snap,book);
    const packet={...first.value.packet,referenceSupply:pack(world.markets.sellOrd??world.markets.supply),
      referenceOwners:Array.from(world.states.nation)};
    cases.push({packet,gen,expected,actual,supply});
  }
  check(w);
  check(w,{monthEnd:true,cache:false});
  const orders = data => Float64Array.from(data,(_,i)=>i%3 ? (i%41-5)*.17 : 0);
  const mixed = {...w,markets:{...w.markets,sellOrd:orders(w.markets.supply)},
    services:{...w.services,sellOrd:orders(w.services.supply)},
    households:{...w.households,mix:Float64Array.from(w.households.mix,(_,i)=>i%17/13)}};
  check(mixed,{monthEnd:true});
  check(mixed,{snap:true});
  check(mixed,{monthEnd:true,orders:orders(marketSupply(w))});
  const legacy = {...mixed,markets:{sellOrd:null,supply:mixed.markets.sellOrd},
    services:{sellOrd:null,supply:mixed.services.sellOrd},buildings:[],
    nations:{...w.nations,tech:new Uint8Array(w.nations.tech?.length??0)}};
  check(legacy,{monthEnd:true});
  check({...legacy,markets:{supply:new Float64Array(w.markets.supply.length)},
    services:{supply:new Float64Array(w.services.supply.length)}},{snap:true});
  const out = execFileSync('dotnet',['bin/Release/net8.0/MixChecks.dll',dir,id],
    {cwd,input:cases.map(c=>JSON.stringify(c.packet)).join('\n'),encoding:'utf8',maxBuffer:64*1024*1024});
  const data=out.trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(data.length,cases.length);
  for (const [i,{gen,expected,actual,supply}] of cases.entries()) {
    assert.ok(gen.next(data[i]).done);
    assert.ok(data[i].marketSupply===pack(supply),id+' supply '+i);
    assert.equal(actual.length,expected.length);
    for (let j=0;j<expected.length;j++) assert.equal(actual[j],expected[j],id+' mix '+i+' offset '+j);
  }
  console.log(id,cases.length*w.dims.nStates,'state baskets',cases.length*w.households.mix.length,'exact slots');
}
