import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { plotsStep, workers } from '../../core/labour/market.js';
import { labourParams } from '../../core/labour/params.js';
import { decodeValue } from '../../saves/codec.js';

const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {plotInputs,applyPlots}=await import(pathToFileURL(resolve(content,'Runtime/views/plots.mjs')));
const read=name=>readFileSync(resolve(content,name));

function dotnet(args,input) {
  const result=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:16*1024*1024});
  if (result.error) throw result.error;
  if (result.status) throw Error(result.stdout+result.stderr);
  return result.stdout.trim();
}
dotnet(['build','-c','Release']);

// Isolate post-match plot decisions without advancing the opening world.
function fixture(world,tables,mode) {
  const lp=labourParams(tables), n=lp.nP, states=world.dims.nStates;
  const h=world.households, l=world.labour, alerts=[];
  const emp={nB:world.buildings.length,J:new Float64Array(h.cash.length)};
  if (mode!=='population') {
    world.pop=null;
    if (mode==='ages') h.startAges=Float64Array.from({length:3*h.heads.length},(_,i)=>
      Math.floor(i/(3*n))%2 ? [.2,.7,.1][i%3] : 0);
    else delete h.startAges;
  }
  l.coOwnS=new Float64Array(states);
  l.crewPeas=new Float64Array(states);
  for (const [i,b] of world.buildings.entries()) {
    if (b.plot || !Array.isArray(b.emp)) continue;
    if (i%3===0) b.ownerGroup=lp.co;
    if (i%17===0) b.mothballed=true;
  }
  for (let s=0;s<states;s++) {
    const offset=s*n, count=workers(world,lp,s,lp.co);
    l.coOwnS[s]=s%3===0 ? 0 : .01*count;
    l.crewPeas[s]=s%5===0 ? 0 : .02*count;
    h.rural[s]=s%9===8 ? 0 : 1;
    h.onPlot[offset+1]=.17;
    h.onPlot[offset+2]=.28;
    const free=count-l.coOwnS[s]-l.crewPeas[s];
    // Complete displacement, partial worker displacement, tolerance,
    // proportional absorption, no vacancies, and previously full plots.
    l.plotP0[s]=[0,free+.19,free+.45-5e-10,free+1,free*.41,free+1000,free+.45,free+.5,0][s%9];
    l.plotFull[s]=s%9===5 ? 1 : 0;
    l.plotIn[s]=.14;
    for (let p=0;p<n;p++) emp.J[offset+p]=s%9===7 ? 0 : (p+1)/12;
  }
  return {world,tables,scratch:{emp},alerts,alert:event=>alerts.push(event)};
}

let cases=0, states=0, full=0, hired=0, displaced=0, reopened=0;
for (const {id} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const {state:w}=JSON.parse(gunzipSync(read(id+'.opening.gz')));
  assert.equal(w.week,0);
  const original=decodeValue({dims:w.dims,buildings:w.buildings,labour:w.labour,households:w.households,
    pop:w.pop,politics:w.politics,states:w.states});
  for (const mode of id==='aurelith' ? ['population','ages','heads'] : ['population']) {
    const reference=fixture(structuredClone(original),tables,mode);
    const native=fixture(structuredClone(original),tables,mode);
    const packet=plotInputs(native);
    assert.deepEqual(native.world,reference.world,'Packet generation mutated input');
    const {co,nP}=labourParams(tables);
    const heads=native.world.households.heads.slice();
    plotsStep(reference);
    const result=JSON.parse(dotnet(['bin/Release/net8.0/PlotChecks.dll'],JSON.stringify(packet)+'\n'));
    applyPlots(native,result);
    assert.deepEqual(native.alerts,reference.alerts,id+' '+mode+' alerts');
    assert.deepEqual(native.scratch,reference.scratch,id+' '+mode+' scratch');
    for (const key of Object.keys(reference.world))
      assert.deepEqual(native.world[key],reference.world[key],id+' '+mode+' '+key);
    for (let s=0;s<w.dims.nStates;s++) {
      if (native.world.labour.plotIn[s]>.14) hired++;
      if (native.world.households.heads[s*nP+co]<heads[s*nP+co]) displaced++;
      if (s%9===5 && !native.world.labour.plotFull[s]) reopened++;
    }
    full+=native.alerts.length;
    states+=w.dims.nStates;
    cases++;
  }
}
assert.ok(full && hired && displaced && reopened);
console.log('Matched '+cases+' plot fixtures and '+states+' state observations. '+
  hired+' hired, '+displaced+' lost Cottager population, '+full+' full alerts, '+reopened+' reopened.');
