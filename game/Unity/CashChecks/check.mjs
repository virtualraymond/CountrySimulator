import {execFileSync} from 'node:child_process';
import {deepStrictEqual,ok} from 'node:assert';
import {resolve,join} from 'node:path';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {loadTables} from '../../data/load.js';
import {createRng} from '../../core/rng.js';
import {cashInputs,applyCash} from '../Tools/views/cash.mjs';

const dir=resolve(process.argv[2] ?? join(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {tables}=await loadTables(['tables','aurelith'].map(s=>pathToFileURL(resolve(import.meta.dirname,'../../data',s))));
// Exercise the cash allocation loop with quoted routes. No route search,
// capacity computation, stage or simulated week is run.
const base=new URL('../../core/trade/',import.meta.url);
const browser=readFileSync(new URL('traders.js',base),'utf8');
const start=browser.indexOf('  const needed = new Float64Array(nN), need = new Float64Array(routes.length);');
const end=browser.indexOf('  // P10 speed-cold: this loop also builds routeIndex',start);
ok(start>0 && end>start);
const code=browser.replace(/from '([^']+)'/g,(_,file)=>"from '"+new URL(file,base).href+"'")+
  '\nexport function reference(ctx,routes,margins){const {world,tables}=ctx,nN=world.dims.nNations,trade=world.trade,changed=[],rates=new Float64Array(routes.length),priority=(a,b)=>rates[b]-rates[a]||a-b;\n'+
  browser.slice(start,end)+'\nreturn share;}';
const {reference}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const random=createRng('trade sector').stream('cash');
const fixtures=[];
function context(world) {
  const reasons=[];
  return {world,tables,reasons,reason:r=>reasons.push(r)};
}
function fixture(label,ownersCash,routes,margins,par,prior) {
  const nNations=ownersCash.length;
  const world={dims:{nNations},states:{nation:Uint8Array.from([0,1,2,3])},
    nations:{ownersCash,par},trade:{noCash:Uint8Array.from(prior??ownersCash.map(()=>0))}};
  const actual=context(world),expected=context(structuredClone(world));
  const packet=cashInputs(actual,routes,margins);
  const share=reference(expected,routes,margins);
  fixtures.push({label,packet,expected,actual,share});
}
const costs={nation:0,src:0,dst:1,freightUnit:2.5,waiting:0,order:5,costN:2,guaranteed:-1,landed:4,margin:1};
fixture('empty',[0,1],[],[],undefined,[1,0]);
fixture('ties and guarantee',[23,40],[costs,costs,{...costs,guaranteed:0,margin:-4},{...costs,order:0}],[]);
deepStrictEqual([...fixtures.at(-1).share],[1,.3,1,23/30]);
fixture('kept margin',[5,0],[{...costs,kept:true,margin:8},costs],[.1,.3]);
deepStrictEqual([...fixtures.at(-1).share],[0,.5]);
fixture('freight only',[5,0],[{...costs,order:0,waiting:2},{...costs,src:-1,waiting:30}],[],[2,4]);
fixture('zero and restored cash',[0,100],[costs,{...costs,nation:1}],[],null,[0,1]);
for (const count of [1,5,100,5000]) {
  const routes=[],margins=[];
  for(let k=0;k<count;k++) {
    const nation=k%4,order=k%7?random.range(0,20):0;
    routes.push({nation,src:k%5?nation:-1,dst:k%3?(nation+1)%4:-2,freightUnit:random.range(.01,10),
      waiting:k%6?0:random.range(.01,5),order,costN:k%11?random.range(.01,20):0,guaranteed:k%13?-1:0,
      kept:k%2===0,landed:k%3?random.range(.1,4):0,margin:random.range(-4,4)});
    margins.push(random.range(-4,4));
  }
  fixture('random '+count,[0,3*count,1e9,-1],routes,margins,[1,1.25,.81,4],[0,1,1,0]);
}
const opts={cwd:import.meta.dirname,encoding:'utf8'};
execFileSync('dotnet',['build','-c','Release','--nologo'],{...opts,stdio:'inherit'});
const input=fixtures.map(f=>JSON.stringify(f.packet)).join('\n')+'\n';
const lines=execFileSync('dotnet',['bin/Release/net8.0/CashChecks.dll',dir],{...opts,input,maxBuffer:16*1024*1024}).trim().split(/\r?\n/);
for (const [i,{actual,expected,packet,share,label}] of fixtures.entries()){
  const result=JSON.parse(lines[i]);
  deepStrictEqual(applyCash(actual,result),share,label+' shares');
  deepStrictEqual(actual.world,expected.world,label+' cash state');
  deepStrictEqual(actual.reasons,expected.reasons,label+' transitions');
  console.log(label,packet.count,'route shares matched');
}
