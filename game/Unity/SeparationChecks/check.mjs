import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { separate } from '../../core/labour/market.js';
import { labourParams } from '../../core/labour/params.js';
import { decodeValue } from '../../saves/codec.js';

const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {separationInputs,applySeparation}=await import(pathToFileURL(resolve(content,'Runtime/views/separation.mjs')));
const read=name=>readFileSync(resolve(content,name));

function dotnet(args,input) {
  const result=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:16*1024*1024});
  if (result.error) throw result.error;
  if (result.status) throw Error(result.stdout+result.stderr);
  return result.stdout.trim();
}
dotnet(['build','-c','Release']);

// Synthetic post-decide arrays. No stages, clock advancement or gameplay runs.
function fixture(world,tables,mode) {
  const LP=labourParams(tables), nB=world.buildings.length;
  const emp={nB,J:new Float64Array(world.households.cash.length),full:[],need:[],cut:[]};
  const {labour:l,households:h}=world;
  const reasons=[];
  assert.equal(world.week,0);
  l.pins=[];
  if (mode!=='quiet') {
    h.rural.fill(1);
    l.plotWage.fill(100);
    l.plotP0.fill(1e6);
    if (mode==='mixed') {
      h.onPlot[LP.nP]=1e6;
      h.rural[h.rural.length-1]=0;
      l.plotP0[2]=.001;
    }
    if (mode==='no-politics') delete world.politics;
  }
  for (const [b,bd] of world.buildings.entries()) {
    if (bd.plot || !Array.isArray(bd.emp)) continue;
    bd.excessMonth=.03; bd.firedMonth=.05; bd.quitMonth=.07;
    bd.wage=mode==='quiet' ? 1e8 : .01;
    emp.full[b]=Float64Array.from(bd.emp);
    emp.need[b]=Float64Array.from(bd.emp);
    emp.cut[b]=null;
    if (mode==='quiet') continue;
    // Force every separation path, including both sides of the reserve threshold.
    const action=b%10;
    if (action===0) bd.mothballed=true;
    if (action===1) bd.closed=true;
    if (action===2) bd.capacity=0;
    if (action===3 || action===9) emp.full[b]=Float64Array.from(bd.emp,x=>x*.85);
    if ([3,4,5,6].includes(action)) {
      emp.need[b]=Float64Array.from(bd.emp,x=>x*.5);
      l.pins.push({building:bd.id,reserve:action===5 ? .5 : .499999});
    }
    if ([4,5,7,8,9].includes(action)) emp.cut[b]=Float64Array.from(bd.emp,x=>x*(action===8 ? .012 : .2));
    if (action===8 && LP.co>=0) bd.ownerGroup=LP.co;
  }
  return {world,tables,scratch:{emp},reasons,reason:r=>reasons.push(r)};
}

let cases=0, buildings=0, changes=0;
for (const id of ['test5','mid12','aurelith']) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const original=decodeValue(JSON.parse(gunzipSync(read(id+'.opening.gz'))).state);
  for (const mode of ['quiet','mixed','no-politics']) {
    const reference=fixture(structuredClone(original),tables,mode);
    const native=fixture(structuredClone(original),tables,mode);
    const packet=separationInputs(native);
    assert.deepEqual(native.world,reference.world,'Packet generation changed the opening');
    separate(reference);
    const result=JSON.parse(dotnet(['bin/Release/net8.0/SeparationChecks.dll'],JSON.stringify(packet)+'\n'));
    applySeparation(native,result);
    assert.deepEqual(native.reasons,reference.reasons,id+' '+mode+' fire reasons');
    for (const key of Object.keys(reference.world))
      assert.deepEqual(native.world[key],reference.world[key],id+' '+mode+' '+key);
    if (mode!=='quiet') {
      assert.ok(native.reasons.some(r=>r.act==='mothball'));
      assert.ok(native.world.buildings.some(b=>b.excessMonth>.03));
      assert.ok(native.world.buildings.some(b=>b.firedMonth>.05 && !b.closed && !b.mothballed && b.capacity>0));
      assert.ok(native.world.buildings.some(b=>b.quitMonth>.07));
    }
    cases++;
    buildings+=native.world.buildings.length;
    changes+=native.world.buildings.filter(b=>b.excessMonth>.03 || b.quitMonth>.07 || b.firedMonth>.05).length;
  }
}
console.log('Matched separation worlds and reasons for '+cases+' fixtures, '+buildings+' buildings, '+changes+' changed.');
