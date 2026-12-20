import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { injectInventory } from '../Tools/inventory-adapter.mjs';

const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {inventoryInputs,readInventory}=await import(pathToFileURL(resolve(content,'Runtime/views/inventory.mjs')));
const read=name=>readFileSync(resolve(content,name));
function dotnet(args,input) {
  const result=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:32*1024*1024});
  if (result.error) throw result.error;
  if (result.status) throw Error(result.stdout+result.stderr);
  return result.stdout.trim();
}
dotnet(['build','-c','Release']);

// Expose private functions in memory only. Run both source variants against
// identical fixtures, with the same imports and no browser-file edits.
const path=new URL('../../core/trade/traders.js',import.meta.url);
const source=readFileSync(path,'utf8');
const injected=injectInventory(source);
assert.throws(()=>injectInventory(injected));
const hooks=registerHooks({
  load(url,ctx,next) {
    if (!url.startsWith(path.href+'?inventory-')) return next(url,ctx);
    const body=url.endsWith('original') ? source : injected;
    return {format:'module',shortCircuit:true,source:body+
      '\nexport {shelvesOf,ownOutput,idleOutput,spareGoods,importGap,makerStates,searchRoutes,stepFlows,withRates};'};
  }
});
const original=await import(path.href+'?inventory-original');
const adapted=await import(path.href+'?inventory-adapted');
hooks.deregister();

function expected(w,t) {
  const shelf=original.shelvesOf(w,t), own=original.ownOutput(w,t);
  return {shelf,own,idle:original.idleOutput(w,t),spare:original.spareGoods(w,t,own,shelf),
    gap:Float64Array.from(own,(_,i)=>original.importGap(w.markets,own,i)),makers:original.makerStates(w,t)};
}

function checkSearch(w,tables,inventory) {
  function run(api,snapshot) {
    const world=structuredClone(w), reasons=[];
    const ctx={world,tables,scratch:{},reason:r=>reasons.push(r),inventory:snapshot};
    api.withRates(world,()=>{
      const selected=api.searchRoutes(ctx);
      if (snapshot && selected) {
        assert.equal(selected.shelf,snapshot.shelf);
        assert.equal(selected.own,snapshot.own);
        assert.equal(selected.spare,snapshot.spare);
      }
      api.stepFlows(ctx,selected);
    });
    return {world,reasons};
  }
  const baseline=run(original);
  assert.deepEqual(run(adapted),baseline,'fallback route search');
  const before=structuredClone(inventory);
  assert.deepEqual(run(adapted,inventory),baseline,'native route inventory');
  assert.deepEqual(inventory,before,'allocation consumed shared inventory');
}

let values=0, cases=0, searches=0;
for (const {id,hash} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const {state:w}=JSON.parse(gunzipSync(read(id+'.opening.gz')));
  assert.equal(w.week,0);
  // Opening, active idle capacity, missing optional market columns and
  // technology extremes. No week, production, trade settlement or clock run.
  const variants=id==='aurelith' ? ['opening','idle','legacy','locked'] : ['opening','idle'];
  const worlds=variants.map(mode=>{
    const world=decodeValue(id==='test5'||id==='aurelith' ? w : {
      week:w.week,dims:w.dims,states:w.states,nations:w.nations,markets:w.markets,
      mods:w.mods,diplo:w.diplo,buildings:w.buildings,trade:{held:w.trade.held}
    });
    if (mode==='opening') return world;
    const m=world.markets;
    for (const [i,b] of world.buildings.entries()) {
      b.idleSales=(i%9+1)/13;
      if (i%4===0) b.moth=b.capacity*.25;
      if (i%11===0) b.closed=true;
      if (i%17===0) b.mothballed=true;
    }
    for (let i=0;i<m.flowAvg.length;i++) {
      world.mods.output[i]=(i%5+2)/7;
      m.flowAvg[i]=(i%27)/3;
      if (m.exportAvg) m.exportAvg[i]=(i%17)/3;
      if (m.seedWaitAvg) m.seedWaitAvg[i]=(i%7)/3;
    }
    if (mode==='legacy') {
      delete m.exportAvg; delete m.seedWaitAvg; delete world.states.fertility;
    }
    if (world.nations.tech) world.nations.tech.fill(mode==='locked'?0:1);
    if (world.diplo?.union && mode==='idle') {
      world.diplo.union.fill(0);
      world.diplo.blocs=[{leader:0,principles:{transport:3}}];
    }
    world.trade.held[1]=1/3;
    world.trade.held[m.flowAvg.length+1]=3/7;
    return world;
  });
  const tests=worlds.map((world,i)=>JSON.stringify({id,hash,packet:inventoryInputs({world,tables},i!==0)}));
  const output=dotnet(['bin/Release/net8.0/InventoryChecks.dll',content],tests.join('\n')+'\n').split(/\r?\n/);
  assert.equal(output.length,worlds.length);
  for (const [i,world] of worlds.entries()) {
    const inventory=readInventory(JSON.parse(output[i])), reference=expected(world,tables);
    if (i===0) {
      assert.equal(inventory.idle,undefined);
      delete reference.idle;
    }
    for (const [key,array] of Object.entries(reference)) {
      const mismatch=array.findIndex((x,j)=>x!==inventory[key][j]);
      assert.equal(mismatch,-1,id+' '+variants[i]+' '+key+' '+mismatch+' JS '+array[mismatch]+' C# '+inventory[key][mismatch]);
      values+=array.length;
    }
    if (i===0 && (id==='test5'||id==='aurelith')) {
      checkSearch(world,tables,inventory);
      searches++;
      if (id==='test5') {
        const skipped={...world,week:1};
        checkSearch(skipped,tables,inventory);
        searches++;
      }
    }
    cases++;
  }
}
console.log('Inventory matched '+values+' values across '+cases+' fixtures and '+searches+' isolated route searches.');
