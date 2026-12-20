import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { CLS, pinPorts } from '../../core/trade/legs.js';
import { decodeValue } from '../../saves/codec.js';
import { offerGraphInputs } from '../OfferGraphChecks/offer-graph.mjs';

const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {transportInputs}=await import(pathToFileURL(resolve(content,'Runtime/views/transport.mjs')));
const read=name=>readFileSync(resolve(content,name));
function dotnet(args,input) {
  const result=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:64*1024*1024});
  if (result.error) throw result.error;
  if (result.status) throw Error(result.stdout+result.stderr);
  return result.stdout.trim();
}
dotnet(['build','-c','Release']);
let cases=0, bytes=0, directions=0;
const modes=new Set();
function check(id,tables,world,hash) {
  const source=hash ? undefined : JSON.stringify(tables);
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const tests=[], expected=[], kinds=Object.values(CLS);
  function fixture(label) {
    pinPorts(world,tables,true);
    try {
      const packet=transportInputs(world,tables);
      tests.push(JSON.stringify({packet,hash,source,kinds}));
      for (const kind of kinds)
        expected.push({label:label+' class '+kind,data:Buffer.from(offerGraphInputs(world,tables,kind),'base64')});
    } finally { pinPorts(world,tables,false); }
  }
  fixture('opening');
  if (hash) {
    const l=world.legs;
    world.nations.par.forEach((_,j,a)=>a[j]=(j+1)/7);
    l.canal.fill(1); l.passBuilt=new Uint8Array(l.closed.length).fill(1);
    l.railLevels.fill(3); l.railOwn.fill(0); l.railVer++;
    for (let i=0;i<l.closed.length;i++) l.closed[i]=i%5===3 ? 1 : 0;
    fixture('legacy rail and passes');
    for (let i=0;i<l.railOwn.length;i++) l.railOwn[i]=i%2 ? .35 : .65;
    l.railVer++;
    l.closed.fill(0); l.canal.fill(0);
    for (let i=0;i<l.portFull.length;i++) l.portFull[i]=i%2;
    world.services.price.forEach((_,j,a)=>a[j]=(j%7+1)/3);
    fixture('two railway owners');
    l.railOwn.fill(0); l.railLevels.fill(0); l.railVer++;
    world.services.price.fill(Infinity);
    fixture('unavailable freight');
  }
  const lines=dotnet(['bin/Release/net8.0/TransportChecks.dll',content,id],tests.join('\n')+'\n').split(/\r?\n/);
  assert.equal(lines.length,expected.length);
  for (const [i,line] of lines.entries()) {
    const actual=Buffer.from(line,'base64'), wanted=expected[i].data;
    const j=actual.findIndex((v,k)=>v!==wanted[k]);
    assert.equal(j,-1,id+' '+expected[i].label+' difference at byte '+j);
    assert.equal(actual.length,wanted.length,id+' '+expected[i].label+' length');
    const n=actual.readInt32LE(0), count=actual.readInt32LE(8+4*n);
    for (let e=0;e<count;e++) modes.add(actual.readInt8(12+4*n+17*e+16));
    directions+=count;
    bytes+=actual.length;
    cases++;
  }
}
for (const {id,hash} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  const world=decodeValue(JSON.parse(gunzipSync(read(id+'.opening.gz'))).state);
  assert.equal(world.week,0);
  check(id,tables,world,hash);
}
const table=(table,rows)=>({table,schemaVersion:1,rows});
check('absent-services',{
  goods:table('goods',[]),states:table('states',[{id:'a',seaZone:'bay'},{id:'b',seaZone:'bay'}]),
  legs:table('legs',[{id:'ab',from:'a',to:'b',modes:['road']}])
},{
  dims:{nStates:2},states:{nation:[0,1]},nations:{par:[1,2]},services:{price:[],band:[]},
  buildings:[{type:'port',capacity:1,state:0},{type:'port',capacity:2,state:1,method:'steam'}]
});
assert.deepEqual([...modes].sort(),[-1,0,1,2,3]);
console.log('Matched '+bytes+' edge snapshot bytes for '+cases+' fixtures, '+directions+' directed edges.');
