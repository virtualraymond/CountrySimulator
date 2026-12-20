import {execFileSync} from 'node:child_process';
import {deepStrictEqual,ok} from 'node:assert';
import {resolve,join} from 'node:path';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {loadTables} from '../../data/load.js';
import {blocksInputs,applyBlocks} from '../Tools/views/blocks.mjs';

const dir=resolve(process.argv[2] ?? join(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {tables}=await loadTables(['tables','aurelith'].map(s=>pathToFileURL(resolve(import.meta.dirname,'../../data',s))));
const base=new URL('../../core/trade/',import.meta.url);
const browser=readFileSync(new URL('traders.js',base),'utf8');
const code=browser.replace(/from '([^']+)'/g,(_,file)=>"from '"+new URL(file,base).href+"'")+
  '\nexport {blockOf,guaranteeAt,isDead,withRates};';
const {blockOf,guaranteeAt,isDead,withRates}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const [a,b,c]=tables.nations.rows.map(r=>r.id), [s,t,u]=tables.states.rows.map(r=>r.id);
const [grain,cloth]=tables.goods.rows.map(r=>r.id);
const fixtures=[], codes=new Set();
function test(label,overrides=[],exceptions=[],active=false) {
  const closed=active?Uint8Array.of(0,1,0,1,0):null;
  const nations=[0,0,1,2,1],routes=[];
  const world={dims:{nNations:tables.nations.rows.length,nGoods:tables.goods.rows.length,nStates:5},
    legs:{closed},states:{nation:nations},trade:{overrides,exceptions}};
  const ctx={world,tables};
  for (const src of [-2,0,1,2,3]) for (const dst of [-1,0,1,2,3]) {
    if(src===dst)continue;
    for(let good=0;good<3;good++)for(let i=0;i<10;i++)
      routes.push({src,dst,good,nation:0,kept:i%4===0,waiting:i%4===1?1:0,flow:i%4===2?1:0,
        blocked:i%2?'old':null,legs:[1,-1,3,i%4===1?1:2],modes:[4,5,4,i%4],
        legMode:[4,5,4,0],guaranteed:99});
  }
  const expected=withRates(world,()=>{
    const kept=structuredClone(routes).filter(r=>!isDead(world,tables,r));
    const may=active||overrides.some(o=>['embargo','export_ban'].includes(o.kind))||exceptions.some(o=>o.kind==='embargo');
    const prevBlocked=may?kept.map(r=>r.blocked):null;
    for (const r of kept){
      r.blocked=blockOf(ctx,r);
      codes.add(r.blocked);
      const owner=r.dst>=0?guaranteeAt(world,tables,r.dst,r.good):-1;
      r.guaranteed=owner>=0 && owner===nations[r.src]?owner:-1;
    }
    return {routes:kept,prevBlocked};
  });
  fixtures.push({label,routes,expected,packet:blocksInputs(ctx,routes)});
}
const guaranteed={kind:'guarantee',nation:b,state:u,good:grain};
const embargo={kind:'embargo',nation:b,target:a};
const ban={kind:'export_ban',nation:a,state:s};
const exception={kind:'embargo',nation:b,good:grain};
test('none');
test('closures',[],[],true);
test('guarantee',[guaranteed]);
test('state ban',[ban]);
test('every destination',[{kind:'export_ban',nation:a}]);
test('specific good',[{...embargo,good:cloth}]);
test('different sources',[{...ban,state:t,good:grain},guaranteed]);
test('embargo exception',[],[exception]);
test('precedence',[ban,embargo,guaranteed],[exception],true);
test('first override',[{...guaranteed,nation:c},guaranteed],[{...exception,kind:'free'},exception],true);
for(const expected of [null,'embargo','embargo_good','closed_leg','export_ban'])ok(codes.has(expected));
const opts={cwd:import.meta.dirname,encoding:'utf8'};
execFileSync('dotnet',['build','-c','Release','--nologo'],{...opts,stdio:'inherit'});
const input=fixtures.map(f=>JSON.stringify(f.packet)).join('\n')+'\n';
const lines=execFileSync('dotnet',['bin/Release/net8.0/BlockChecks.dll',dir],{...opts,input,maxBuffer:16*1024*1024}).trim().split(/\r?\n/);
for(const [i,{packet,routes,expected,label}] of fixtures.entries()){
  const actual=applyBlocks(routes,JSON.parse(lines[i]));
  deepStrictEqual(actual.prevBlocked,expected.prevBlocked,label+' retained statuses');
  deepStrictEqual(actual.routes.length,expected.routes.length,label+' retained count');
  for(const [k,r] of expected.routes.entries())deepStrictEqual(actual.routes[k],r,label+' '+k);
  console.log(label,packet.count,'routes checked',actual.routes.length,'retained');
}
