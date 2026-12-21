import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { labourParams } from '../../core/labour/params.js';
import { mixStep, makeable } from '../../core/households.js';

const cwd = import.meta.dirname;
const dir = resolve(process.argv[2] ?? resolve(cwd, '../Assets/StreamingAssets/Ledger'));
const read = name => readFileSync(resolve(dir, name));
const { householdMix } = await import(pathToFileURL(resolve(dir,'Runtime/views/household-mix.mjs')));
execFileSync('dotnet', ['build','-c','Release','--nologo','-p:NuGetAudit=false'], { cwd, stdio: 'inherit' });
for (const { id } of JSON.parse(read('catalog.json'))) {
  const tables = JSON.parse(read(id + '.runtime.json'));
  for (const t of Object.values(tables)) t.index = new Map(t.rows.map((r,i) => [r.id,i]));
  const w = decodeValue(JSON.parse(gunzipSync(read(id + '.opening.gz'))).state);
  const lp = labourParams(tables), cases = [];
  function check(source,{monthEnd=false,snap=false,cache=true}={}) {
    const expected=source.households.mix.slice(), actual=expected.slice();
    const clone = mix => ({...source,households:{...source.households,mix}});
    const world=clone(actual), reference=clone(expected);
    const scratch=cache ? {hh:{can:makeable(world,tables)}} : {};
    const gen=householdMix({world,tables,date:{monthEnd},scratch},snap);
    const first=gen.next();
    if (!snap && !monthEnd && !lp.needs.packages) {
      assert.ok(first.done);
      assert.deepEqual(actual,expected);
      return;
    }
    assert.equal(first.value.phase,'householdMix');
    for (let s=0;s<w.dims.nStates;s++) mixStep(reference,tables,lp,s,snap);
    cases.push({packet:first.value.packet,gen,expected,actual});
  }
  check(w);
  check(w,{monthEnd:true,cache:false});
  function varied(m) {
    const base = Float64Array.from(m.supply,(_,i)=>i%19 ? 2+i%13 : 0);
    const pe = Float64Array.from(base,(b,i)=>i%11 ? b*(1+i%7)/4 : 0);
    return {...m,base,pe};
  }
  const mixed = {...w,markets:varied(w.markets),services:varied(w.services),
    households:{...w.households,mix:Float64Array.from(w.households.mix,(_,i)=>i%17/13)}};
  check(mixed,{monthEnd:true});
  check(mixed,{snap:true});
  const empty = m => ({...m,sellOrd:null,supply:new Float64Array(m.supply.length)});
  check({...mixed,markets:empty(mixed.markets),services:empty(mixed.services)},{snap:true});
  assert.deepEqual(cases.at(-1).packet,cases.at(-2).packet,id+' supply independence');
  const legacy = m => ({...m,price:m.pe,pe:null,base:null});
  check({...mixed,markets:legacy(mixed.markets),services:legacy(mixed.services),buildings:[],
    nations:{...w.nations,tech:new Uint8Array(w.nations.tech?.length??0)}},{monthEnd:true});
  const out = execFileSync('dotnet',['bin/Release/net8.0/MixChecks.dll',dir,id],
    {cwd,input:cases.map(c=>JSON.stringify(c.packet)).join('\n'),encoding:'utf8',maxBuffer:64*1024*1024});
  const data=out.trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(data.length,cases.length);
  for (const [i,{gen,expected,actual}] of cases.entries()) {
    assert.ok(gen.next(data[i]).done);
    assert.equal(actual.length,expected.length);
    for (let j=0;j<expected.length;j++) assert.equal(actual[j],expected[j],id+' mix '+i+' offset '+j);
  }
  console.log(id,cases.length*w.dims.nStates,'state baskets',cases.length*w.households.mix.length,'exact slots');
}
