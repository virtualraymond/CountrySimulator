import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeValue, encodeValue } from '../../saves/codec.js';
import { labourParams } from '../../core/labour/params.js';
import { blocOfActive, GROUP_IDS } from '../../core/politics/principles.js';

const cwd = import.meta.dirname;
const dir = resolve(process.argv[2] ?? resolve(cwd, '../Assets/StreamingAssets/Ledger'));
const read = name => readFileSync(resolve(dir, name));
const file = new URL('../../core/households.js', import.meta.url);
const source = readFileSync(file, 'utf8').replace(/from '([.][^']+)'/g,
  (_, path) => "from '" + new URL(path, file).href + "'") + '\nexport { lookups };';
const { makeable, statePrices, lookups } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
execFileSync('dotnet', ['build','-c','Release','--nologo','-p:NuGetAudit=false'], { cwd, stdio: 'inherit' });
for (const { id } of JSON.parse(read('catalog.json'))) {
  const tables = JSON.parse(read(id + '.runtime.json'));
  for (const t of Object.values(tables)) t.index = new Map(t.rows.map((r,i) => [r.id,i]));
  const w = decodeValue(JSON.parse(gunzipSync(read(id + '.opening.gz'))).state);
  const lp = labourParams(tables), n = lp.needs, x = lookups(tables, lp);
  const expected = { NP:lp.nP, Co:lp.co, Sv:lp.sv, NN:n.nN, Staple:n.staple, Household:n.household,
    Fine:n.fine, Lodging:n.lodging, NSlots:n.nSlots, KDom:x.kDom, NK:x.nK, StapleGood:x.staple,
    RuGood:lp.RU_GOOD, RuLodging:lp.RU_LODGING, Hps:lp.HPS, Test:lp.test,
    List:n.list.map(row=>({Id:row.id,Lodging:row.lodging,Items:row.items.map(it=>({
      Id:it.id,Index:it.idx,Slot:it.slot,IsService:it.kind==='service',Weight:it.weight,Min:it.min,Max:it.max
    }))})), Bq:[...n.Bq], Packages:n.packages?[...n.packages]:null,
    Uses:x.uses.map(rows=>rows.map(it=>({Need:it.need,Slot:it.slot}))) };
  const cases = [];
  function check(world) {
    const {markets:m, services:s, households:h, labour:l} = world;
    const active = new Map();
    for (const b of world.buildings) if (b.capacity>0) {
      const item={type:b.type,method:b.method};
      active.set(JSON.stringify(item),item);
    }
    const packet = encodeValue({tech:world.nations.tech, active:[...active.values()],
      principles:Array.from({length:w.dims.nNations},(_,n)=>blocOfActive(world,n)?.principles??null),
      mix:h.mix, goods:m.pe??m.price, services:s.pe??s.price, gb:m.base, sb:s.base, wage:l.wage});
    const can = makeable(world,tables);
    const result = new Float64Array(w.dims.nStates*(n.nSlots+2*n.nN+1));
    let pos=0;
    for (let i=0;i<w.dims.nStates;i++) {
      const {share,Pn,Pb,Psv} = statePrices(world,tables,lp,i);
      for (const values of [share,Pn,Pb]) { result.set(values,pos); pos+=values.length; }
      result[pos++]=Psv;
    }
    cases.push({packet:JSON.stringify(packet),can,result});
  }
  check(w);
  // Fixed opening snapshots, not simulated weeks. Exercise zero mixes,
  // legacy price columns, no known techniques, existing mills and bloc gates.
  const locked={...w,nations:{...w.nations,tech:new Uint8Array(w.nations.tech?.length??0)}};
  check({...locked,buildings:[],markets:{...w.markets,pe:null,base:null},services:{...w.services,pe:null},
    households:{...w.households,mix:new Float64Array(w.households.mix.length)}});
  check({...locked,households:{...w.households,mix:Float64Array.from(w.households.mix,(_,i)=>i%7/9)}});
  const principles = Object.fromEntries(GROUP_IDS.map(g=>[g,3]));
  check({...locked, buildings:[], nations:{...w.nations,tech:locked.nations.tech.slice().fill(1)},
    diplo:{union:new Int32Array(w.dims.nNations),blocs:[{leader:0,principles}]}});
  const out = execFileSync('dotnet',['bin/Release/net8.0/HouseholdPriceChecks.dll',dir,id],
    {cwd,input:cases.map(c=>c.packet).join('\n'),encoding:'utf8',maxBuffer:64*1024*1024});
  const data=out.trim().split('\n').map(line=>decodeValue(JSON.parse(line)));
  assert.equal(data.length,cases.length);
  for (const [i,{can,result,...actual}] of data.entries()) {
    for (const key in expected) assert.deepEqual(actual[key],expected[key],id+' '+key);
    assert.deepEqual(can,cases[i].can,id+' makeable '+i);
    assert.equal(result.length,cases[i].result.length);
    for (let j=0;j<result.length;j++) assert.equal(result[j],cases[i].result[j],id+' state prices '+i+' offset '+j);
  }
  console.log(id,cases.length*w.dims.nStates,'state baskets',cases.length*cases[0].result.length,'exact values');
}
