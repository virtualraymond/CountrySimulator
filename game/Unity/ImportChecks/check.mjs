import {execFileSync} from 'node:child_process';
import {deepStrictEqual,ok} from 'node:assert';
import {resolve,join} from 'node:path';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {loadTables} from '../../data/load.js';
import {createRng} from '../../core/rng.js';
import {importInputs,applyImportNeeds} from '../Tools/views/import-needs.mjs';

const dir=resolve(process.argv[2] ?? join(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {tables}=await loadTables(['tables','aurelith'].map(s=>pathToFileURL(resolve(import.meta.dirname,'../../data',s))));
// Isolate the private function and substitute only the precomputed maker
// flags. The reference still computes the gap from the original market data.
const base=new URL('../../core/trade/',import.meta.url);
const browser=readFileSync(new URL('traders.js',base),'utf8');
ok(browser.includes('maker = makerStates(world, tables);'));
const code=browser.replace(/from '([^']+)'/g,(_,file)=>"from '"+new URL(file,base).href+"'")
  .replace('maker = makerStates(world, tables);','maker = inventory.makers;')+'\nexport {importNeeds,lagOf};';
const {importNeeds,lagOf}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const random=createRng('import tiers').stream('trade'), fixtures=[];
const G=tables.goods.rows.length, size=8*G;
function fixture(label,entries,configure=()=>{}) {
  const vector=f=>Float64Array.from({length:size},(_,i)=>f(i));
  const markets={flowAvg:vector(()=>random.range(.1,50)),localWanted:vector(()=>random.range(1,80)),
    seedWaitAvg:vector(()=>random.range(0,5))};
  const own=vector(()=>random.range(0,20)), shelf=vector(()=>random.range(0,90)),pipe=vector(()=>random.range(0,10));
  const spare=vector(i=>i%2?random.range(.1,35):0), makers=Uint8Array.from({length:size},(_,i)=>i%3?1:0);
  configure({markets,own,shelf,pipe,spare,makers});
  const inventory={own,spare,makers,gap:vector(i=>markets.flowAvg[i]-markets.seedWaitAvg[i]-own[i])};
  const routes=[],plan=[],solo=[],bases=[],margins=[];
  for(const [k,item] of entries.entries()){
    const {src,dst,good=0,landed=2,anchor,lag=2}=item;
    routes.push({src,dst,good,landed,anchor,firstOrder:0,legs:Array(lag).fill(0),modes:Array(lag).fill(0),
      sea:src<0?{sailWeeks:6,steam:k%2===0}:null});
    if(!item.skip)(item.single?solo:plan).push(k);
    bases.push(item.base??0);
    margins.push(item.margin??1);
  }
  const world={dims:{nGoods:G},markets}, order=plan.slice().sort((a,b)=>margins[b]-margins[a]||a-b);
  const expectedRoutes=structuredClone(routes), expectedInventory=structuredClone(inventory);
  const expected=importNeeds(world,tables,expectedRoutes,plan,solo,bases,margins,pipe,{},shelf,expectedInventory,order);
  const packet=importInputs(world,routes,plan,solo,bases,pipe,{},shelf,inventory,order,lagOf);
  fixtures.push({packet,expected,routes,bases,inventory,expectedRoutes,expectedInventory,label});
}
fixture('empty',[]);
fixture('only external',[{src:0,dst:-1,base:2},{src:2,dst:-2,single:true,base:5}]);
const regular=({markets,own,shelf,spare,makers,pipe})=>{
  markets.flowAvg.fill(20);markets.seedWaitAvg.fill(0);markets.localWanted.fill(10);
  own.fill(2);shelf.fill(0);spare.fill(20);makers.fill(1);pipe.fill(0);
};
fixture('seed',[{src:1,dst:0},{src:2,dst:0},{src:3,dst:0,single:true,base:4}],x=>{
  regular(x); x.spare.fill(0);x.markets.buyLocal=x.markets.localWanted;delete x.markets.localWanted;
});
deepStrictEqual(fixtures.at(-1).expectedRoutes.map(r=>r.firstOrder),[4,4,0]);
fixture('three percent',[{src:1,dst:0,landed:100},{src:2,dst:0,landed:103},{src:3,dst:0,landed:103.001}],regular);
deepStrictEqual([...fixtures.at(-1).expected.anchors],[2.25,2.25,0]);
fixture('shared spare',[{src:0,dst:2,margin:1},{src:0,dst:-1,base:2,margin:3},{src:0,dst:3,margin:2},{src:-1,dst:2}],regular);
fixture('glut',[{src:0,dst:4,anchor:9}],x=>{regular(x);x.shelf.fill(5000);});
for(const count of [1,25,250,3000]) {
  const entries=Array.from({length:count},(_,k)=>({
    src:k%17===0?-1:random.int(8), dst:k%13===4?-2:random.int(8), good:random.int(9),
    landed:random.range(1,2), anchor:k%4===0?random.range(0,5):undefined,
    base:k%3===0?random.range(0,2):0,margin:random.range(-5,5),lag:random.int(7),
    single:k%7===2, skip:k%15===0
  }));
  fixture('random '+count,entries);
}
const opts={cwd:import.meta.dirname,encoding:'utf8'};
execFileSync('dotnet',['build','-c','Release','--nologo'],{...opts,stdio:'inherit'});
const input=fixtures.map(f=>JSON.stringify(f.packet)).join('\n')+'\n';
const lines=execFileSync('dotnet',['bin/Release/net8.0/ImportChecks.dll',dir],{...opts,input,maxBuffer:16*1024*1024}).trim().split(/\r?\n/);
for(const [i,f] of fixtures.entries()){
  const actual=applyImportNeeds(f.routes,f.bases,f.inventory,JSON.parse(lines[i]));
  deepStrictEqual(actual,f.expected,f.label+' anchors and extras');
  deepStrictEqual(f.inventory.spare,f.expectedInventory.spare,f.label+' spare');
  deepStrictEqual(f.routes,f.expectedRoutes,f.label+' seeding');
  console.log(f.label,f.routes.length,'routes matched');
}
