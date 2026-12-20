import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { CLS, offerGraph, pinPorts } from '../../core/trade/legs.js';
import { decodeValue } from '../../saves/codec.js';

const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const view=name=>import(pathToFileURL(resolve(content,'Runtime/views/'+name+'.mjs')));
import { offerGraphInputs } from './offer-graph.mjs';
const {relayGraph}=await view('relay');
const read=name=>readFileSync(resolve(content,name));
function dotnet(args,input) {
  const result=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:64*1024*1024});
  if (result.error) throw result.error;
  if (result.status) throw Error(result.stdout+result.stderr);
  return result.stdout.trim();
}
dotnet(['build','-c','Release']);
let cases=0, bytes=0, zones=0, hubs=0, ports=0;
for (const {id,hash} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const world=decodeValue(JSON.parse(gunzipSync(read(id+'.opening.gz'))).state);
  assert.equal(world.week,0);
  const tests=[], expected=[];
  function fixture(label) {
    pinPorts(world,tables,true);
    try {
      for (const kind of Object.values(CLS)) {
        const graph=offerGraph(world,tables,kind);
        const snapshot=offerGraphInputs(world,tables,kind);
        tests.push(snapshot);
        expected.push({label:label+' class '+kind,bytes:Buffer.from(relayGraph(world.dims.nStates,graph),'base64')});
        zones+=graph.ports.length;
        hubs+=graph.domestic.length;
        ports+=graph.ports.reduce((sum,group)=>sum+group.length,0);
      }
    } finally { pinPorts(world,tables,false); }
  }
  fixture('opening');
  // Reprice mixed currencies and reduce working links without advancing time.
  for (let i=0;i<world.nations.par.length;i++) world.nations.par[i]=(i+3)/7;
  for (let i=0;i<world.legs.closed.length;i+=3) world.legs.closed[i]=1;
  for (let i=0;i<world.legs.portFull.length;i++) world.legs.portFull[i]=i%3===0 ? 1 : 0;
  fixture('restricted');
  world.legs.portFull.fill(1);
  fixture('no ports');
  const lines=dotnet(['bin/Release/net8.0/OfferGraphChecks.dll',content,id,hash],tests.join('\n')+'\n').split(/\r?\n/);
  assert.equal(lines.length,tests.length);
  for (const [i,line] of lines.entries()) {
    const actual=Buffer.from(line,'base64'), wanted=expected[i].bytes;
    const j=actual.findIndex((x,k)=>x!==wanted[k]);
    assert.equal(j,-1,id+' '+expected[i].label+' first difference at byte '+j);
    assert.equal(actual.length,wanted.length,id+' '+expected[i].label+' packet length');
    bytes+=actual.length;
    cases++;
  }
}
assert.ok(ports>0 && hubs>0 && zones>0);
console.log('Matched '+bytes+' graph bytes across '+cases+' fixtures, '+ports+' port observations, '+zones+' zones and '+hubs+' domestic hubs.');
