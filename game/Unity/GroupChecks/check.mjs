import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { settleGroups, linesOf } from '../../core/labour/market.js';
import { labourParams } from '../../core/labour/params.js';
import { decodeValue } from '../../saves/codec.js';

const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {groupInputs,applyGroups}=await import(pathToFileURL(resolve(content,'Runtime/views/groups.mjs')));
const read=name=>readFileSync(resolve(content,name));

function dotnet(args,input) {
  const result=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:32*1024*1024});
  if (result.error) throw result.error;
  if (result.status) throw Error(result.stdout+result.stderr);
  return result.stdout.trim();
}
dotnet(['build','-c','Release']);

// Synthetic post-match and plot stocks only. Use just the relevant sections
// of each opening save, including both population and pre-population paths.
function fixture(world,tables,mode) {
  const lp=labourParams(tables), n=lp.nP, states=world.dims.nStates;
  const h=world.households, l=world.labour, reasons=[];
  const seq=scale=>Float64Array.from({length:states},(_,s)=>(s+1)/scale);
  const emp={nB:world.buildings.length,J:new Float64Array(h.cash.length),need:[],req:[],got:[],
    crewNeed:seq(4),crewGot:seq(7),svNeed:seq(3),svGot:seq(9)};
  if (mode!=='population') {
    world.pop=null;
    if (mode==='ages') h.startAges=Float64Array.from({length:3*h.heads.length},(_,i)=>
      Math.floor(i/3)%2 ? [.2,.7,.1][i%3] : 0);
    else delete h.startAges;
    delete l.coOwnS;
    l.vacant=new Float64Array(0);
  }
  l.crewPeas=seq(31);
  for (let g=0;g<h.heads.length;g++) {
    h.onPlot[g]=(g%4)/13;
    for (let q=0;q<n;q++) l.from[g*n+q]=(g+q)%3===0 ? (g+q+1)/71 : 0;
  }
  for (const [b,bd] of world.buildings.entries()) {
    if (bd.plot) continue;
    if (b%13===1) bd.closed=true;
    if (b%13===2) bd.mothballed=true;
    if (b%13===3) bd.capacity=0;
    if (b%7===0 && lp.co>=0) bd.ownerGroup=lp.co;
    const lines=linesOf(tables,lp,bd);
    bd.run=.66;
    if (b%3) bd.runPlan=b%2 ? .83 : 1;
    else delete bd.runPlan;
    bd.staffFill=b%2 ? .75 : 1;
    emp.need[b]=lines.map((x,j)=>b%6===1 ? 0 : (j+1)*1.2);
    bd.emp=emp.need[b].map((x,j)=>x*(b%2 ? 1.2 : j%2 ? .4 : .5));
    if (b%3) {
      emp.req[b]=lines.map((_,j)=>j+.11);
      emp.got[b]=lines.map((_,j)=>j%2 ? 1.7 : .03);
    }
  }
  return {world,tables,scratch:{emp},reasons,reason:r=>reasons.push(r)};
}

let cases=0, buildings=0, changes=0;
const acts=new Set();
for (const {id} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const {state:w}=JSON.parse(gunzipSync(read(id+'.opening.gz')));
  assert.equal(w.week,0);
  const original=decodeValue({dims:w.dims,buildings:w.buildings,labour:w.labour,households:w.households,pop:w.pop});
  for (const mode of id==='aurelith' ? ['population','ages','heads'] : ['population']) {
    const reference=fixture(structuredClone(original),tables,mode);
    const native=fixture(structuredClone(original),tables,mode);
    const packet=groupInputs(native);
    assert.deepEqual(native.world,reference.world,'Packet generation mutated input');
    settleGroups(reference);
    const result=JSON.parse(dotnet(['bin/Release/net8.0/GroupChecks.dll'],JSON.stringify(packet)+'\n'));
    applyGroups(native,result);
    assert.deepEqual(native.reasons,reference.reasons,id+' '+mode+' staffing reasons');
    assert.deepEqual(native.scratch,reference.scratch,id+' '+mode+' scratch');
    for (const key of Object.keys(reference.world))
      assert.deepEqual(native.world[key],reference.world[key],id+' '+mode+' '+key);
    for (const reason of native.reasons) acts.add(reason.act);
    changes+=native.reasons.length;
    buildings+=native.world.buildings.length;
    cases++;
  }
}
assert.ok(acts.has('short') && acts.has('staffed'));
console.log('Matched group settlement for '+cases+' fixtures, '+buildings+' buildings and '+changes+' staffing reasons.');
