import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { relayOffers } from '../../core/trade/legs.js';
import { offerPacket } from '../../core/trade/traders.js';
import { decodeValue } from '../../saves/codec.js';

const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const view=name=>import(pathToFileURL(resolve(content,'Runtime/views/'+name+'.mjs')));
const {offerInputs}=await view('offers');
const {relayInputs,readOffers}=await view('relay');
const read=name=>readFileSync(resolve(content,name));
function dotnet(args,input) {
  const result=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:64*1024*1024});
  if (result.error) throw result.error;
  if (result.status) throw Error(result.stdout+result.stderr);
  return result.stdout.trim();
}
dotnet(['build','-c','Release']);

let cases=0, skipped=0, bytes=0, values=0;
for (const {id,hash} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const world=decodeValue(JSON.parse(gunzipSync(read(id+'.opening.gz'))).state);
  assert.equal(world.week,0);
  const tests=[], expected=[];
  function fixture(label) {
    const ctx={world,tables};
    const packet=offerInputs(ctx), reference=offerPacket(ctx);
    assert.equal(packet===null,reference===null,id+' '+label+' eligibility');
    tests.push(JSON.stringify({id,hash,packet}));
    expected.push({label,reference});
  }
  // No time advancement. Alter only observations of a frozen opening.
  world.trade.network=false;
  fixture('disabled');
  world.trade.network=true;
  fixture('opening');
  world.week=1;
  fixture('slice');
  world.week=0;
  world.trade.routes=[];
  const nat=world.nations, m=world.markets;
  for (let j=0;j<world.dims.nNations;j++) {
    nat.tariffLevel[j]=j%3;
    nat.par[j]=(j+3)/7;
  }
  nat.tariffImp=Int8Array.from({length:world.dims.nGoods*world.dims.nNations},(_,i)=>i%7-3);
  nat.tariffExp=Int8Array.from(nat.tariffImp,x=>-x);
  fixture('tariffs and exchange');
  for (const b of world.buildings) { b.held={}; b.outAvg={}; b.idleSales=0; }
  world.trade.held.fill(0);
  m.flowAvg.fill(0);
  m.localWanted=new Float64Array(m.pe.length).fill(1.25);
  fixture('first exporters');
  m.localWanted.fill(0);
  fixture('no buyers');

  const lines=dotnet(['bin/Release/net8.0/OfferChecks.dll',content],tests.join('\n')+'\n').split(/\r?\n/);
  assert.equal(lines.length,tests.length);
  for (const [i,line] of lines.entries()) {
    const {label,reference}=expected[i], result=JSON.parse(line);
    cases++;
    if (!reference) {
      assert.equal(result.packet,null);
      assert.equal(result.offers,null);
      skipped++;
      continue;
    }
    const actual=Buffer.from(result.packet.data,'base64');
    const wanted=Buffer.from(relayInputs(reference).data,'base64');
    const mismatch=actual.findIndex((x,j)=>x!==wanted[j]);
    assert.equal(mismatch,-1,id+' '+label+' packet mismatch at '+mismatch);
    assert.equal(actual.length,wanted.length,id+' '+label+' length');
    bytes+=actual.length;
    const offers=readOffers(result.offers);
    assert.deepEqual(offers,relayOffers(reference),id+' '+label+' relay paths');
    values+=offers.length;
  }
}
console.log('Matched '+bytes+' offer packet bytes and '+values+' relay integers for '+cases+' cases ('+skipped+' skipped by schedule or settings).');
