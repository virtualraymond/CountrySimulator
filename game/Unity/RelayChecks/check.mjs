import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { relayOffers } from '../../core/trade/legs.js';
import { offerPacket } from '../../core/trade/traders.js';
import { createRng } from '../../core/rng.js';
import { decodeValue } from '../../saves/codec.js';

const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {relayInputs,readOffers}=await import(pathToFileURL(resolve(content,'Runtime/views/relay.mjs')));
const read=name=>readFileSync(resolve(content,name));
function dotnet(args,input) {
  const result=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:64*1024*1024});
  if (result.error) throw result.error;
  if (result.status) throw Error(result.stdout+result.stderr);
  return result.stdout.trim();
}
dotnet(['build','-c','Release']);
const cases=[], expected=[];
function fixture(packet,part=0,parts=1) {
  cases.push(JSON.stringify(relayInputs(packet,part,parts)));
  expected.push(relayOffers(packet,part,parts));
}

// Exact ties and closed links, including the test-model graph without nations.
const graph={start:[0,1,2,2,2],to:[1,2],leg:[7,9],eMode:[0,0],eCost:[1,1],
  ports:[[2,3]],sail:[,,[1],[1]],coastIn:[0,0,1,1]};
const packet={n:4,graphs:[graph],keep:1,maxLand:2,first:0,stride:1,
  goods:[{g:2,graph:0,ask:[1,5,Infinity,Infinity],bulk:1,bid:[0,0,0,1]}]};
fixture(packet);
graph.eMode[0]=-1;
fixture(packet);
graph.sail=[];
fixture(packet);
fixture({...packet,goods:[]});

// Random small graphs have lots of equal costs and repeated destinations.
// Compare the exact order and every edge of the selected physical paths.
const rng=createRng('Unity').stream('relay');
for (let trial=0;trial<80;trial++) {
  const n=4+rng.int(21), stride=1+rng.int(4), keep=1+rng.int(4);
  const a={start:[0],to:[],leg:[],eMode:[],eCost:[],ports:[[],[]],domestic:[[],[],[]],
    nation:[],sail:[],homeSail:[],coastIn:[]};
  for (let s=0;s<n;s++) {
    const nation=rng.int(3);
    a.nation.push(nation);
    for (let j=0;j<5;j++) {
      a.to.push(rng.int(n)); a.leg.push(a.leg.length);
      a.eMode.push(rng.int(5)-1); a.eCost.push(rng.pick([0,1,2,Infinity]));
    }
    a.start.push(a.to.length);
    a.coastIn[s]=Infinity;
    if (rng.chance(.65)) {
      a.ports[s%2].push(s); a.domestic[nation].push(s);
      a.sail[s]=[rng.int(3),rng.pick([1,Infinity])]; a.homeSail[s]=[[nation,1]];
      a.coastIn[s]=rng.int(3);
    }
  }
  const goods=Array.from({length:5},(_,g)=>({g,graph:2,bulk:rng.pick([.25,1,3]),
    ask:Array.from({length:n},()=>rng.pick([1,1,2,3,Infinity,Infinity])),
    bid:Array.from({length:n},()=>rng.pick([0,1,1.03,2,Infinity])),discount:[0,.2,.5]}));
  fixture({n,keep,stride,first:rng.int(stride),maxLand:rng.int(6),margin:trial%3 ? .03 : null,
    graphs:[,,a],goods});
}

// Freeze each map at its opening. No clock, settlement, or gameplay runs.
for (const {id} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const world=decodeValue(JSON.parse(gunzipSync(read(id+'.opening.gz'))).state);
  assert.equal(world.week,0);
  world.trade.network=true;
  const snapshot=offerPacket({world,tables});
  assert.ok(snapshot,id);
  fixture(snapshot);
  if (id==='aurelith') for (const part of [2,1,0]) fixture(snapshot,part,3);
}
const lines=dotnet(['bin/Release/net8.0/RelayChecks.dll'],cases.join('\n')+'\n').split(/\r?\n/);
assert.equal(lines.length,cases.length);
let offers=0,values=0;
for (const [i,line] of lines.entries()) {
  const actual=readOffers(JSON.parse(line));
  assert.ok(actual instanceof Int32Array);
  assert.equal(actual.length,expected[i].length,'case '+i+' length');
  const mismatch=expected[i].findIndex((x,j)=>x!==actual[j]);
  assert.equal(mismatch,-1,'case '+i+' offset '+mismatch+' JS '+expected[i][mismatch]+' C# '+actual[mismatch]);
  for (let j=0;j<actual.length;j+=4+actual[j+3]*3) offers++;
  values+=actual.length;
}
console.log('Matched '+values+' relay integers across '+offers+' offers in '+cases.length+' cases.');
