import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { spoilTransit, arrive } from '../../core/trade/traders.js';
import { decodeValue } from '../../saves/codec.js';

const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {transitInputs,applyTransit}=await import(pathToFileURL(resolve(content,'Runtime/views/transit.mjs')));
const read=name=>readFileSync(resolve(content,name));
function dotnet(args,input) {
  const result=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:32*1024*1024});
  if (result.error) throw result.error;
  if (result.status) throw Error(result.stdout+result.stderr);
  return result.stdout.trim();
}
dotnet(['build','-c','Release']);

function fixture(w,tables,mode) {
  const {nGoods,nStates}=w.dims;
  const grid=()=>new Float64Array(nGoods*nStates);
  // Keep the full finance and overseas sections for the ordered sellTo hooks.
  const world=w.continent?.overseas ? decodeValue(w) : {
    dims:w.dims,week:0,trade:{routes:[],lots:[],held:grid(),landed:grid()},
    stocks:{qty:grid(),inTransit:grid()},flows:{used:grid(),spoiled:grid()}
  };
  const t=world.trade, o=world.continent?.overseas;
  if (mode!=='opening') {
    t.routes=[{key:'a',arrived:20,seedWeeks:2,seed:1.7},{key:'b',arrived:99},
      {key:'b',seedWeeks:1,seed:11},{key:'c',seedWeeks:0,seed:12,arrived:33}];
    t.lots=[];
    if (mode==='legacy') delete t.landed;
    world.stocks.inTransit.fill(0);
    if (o) { o.inbound.fill(0); o.shipped.fill(0); }
    function add(dst,good,qty,arrive,route,nation=0) {
      const index=(dst<0?-1-dst:dst)*nGoods+good;
      (dst<0 ? o.inbound : world.stocks.inTransit)[index]+=qty;
      t.lots.push({route,nation,good,dst,qty,arrive,tag:t.lots.length});
    }
    if (mode!=='empty') for (let g=0;g<nGoods;g++) {
      add(0,g,1/3,0,'a');
      add(1,g,1.2,2,'b');
      add(0,g,33.7,-1,'b');
      add(0,g,.125,0,'removed');
      add(1,g,0,0,'c');
      add(0,g,1/7,3,'a');
      if (o) {
        add(-1,g,12.75,0,'b',1);
        add(-1,g,1.125,0,'b',0);
        add(-1,g,3/7,2,'c',1);
        add(0,g,2.75,0,'b',1);
      }
    }
  }
  const reasons=[];
  return {world,tables,reasons,reason:record=>reasons.push(record)};
}

let cases=0,lots=0,sales=0;
for (const {id,hash} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for (const table of Object.values(tables)) table.index=new Map(table.rows.map((r,i)=>[r.id,i]));
  const {state:w}=JSON.parse(gunzipSync(read(id+'.opening.gz')));
  assert.equal(w.week,0);
  const modes=w.continent?.overseas ? ['opening','mixed','legacy','empty'] : ['mixed','legacy','empty'];
  const fixtures=modes.map(mode=>fixture(w,tables,mode));
  const tests=fixtures.map(ctx=>JSON.stringify({id,hash,packet:transitInputs(ctx)}));
  const output=dotnet(['bin/Release/net8.0/TransitChecks.dll',content],tests.join('\n')+'\n').split(/\r?\n/);
  assert.equal(output.length,fixtures.length);
  for (const [i,native] of fixtures.entries()) {
    const reference=fixture(w,tables,modes[i]);
    const original=native.world.trade.lots.slice(), expectedLots=reference.world.trade.lots.slice();
    lots+=original.length;
    const purse=reference.world.continent?.overseas?.purse.slice();
    spoilTransit(reference);
    arrive(reference);
    applyTransit(native,JSON.parse(output[i]));
    const label=id+' '+modes[i];
    assert.deepEqual(original,expectedLots,label+' lot quantities');
    assert.deepEqual(native.reasons,reference.reasons,label+' sale reasons');
    for (const key of Object.keys(reference.world))
      assert.deepEqual(native.world[key],reference.world[key],label+' '+key);
    if (purse && modes[i]==='mixed') assert.ok(purse.some((v,r)=>native.world.continent.overseas.purse[r]<v));
    sales+=native.reasons.filter(r=>r.act==='sell_overseas').length;
    cases++;
  }
}
assert.ok(sales>0);
console.log('Matched '+cases+' transit fixtures, '+lots+' lots and '+sales+' overseas sale reasons.');
