import {execFileSync} from 'node:child_process';
import {deepStrictEqual,ok} from 'node:assert';
import {resolve,join} from 'node:path';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {pathToFileURL} from 'node:url';
import {loadTables} from '../../data/load.js';
import {decodeValue} from '../../saves/codec.js';
import {targetFlow,stepFlow,cashScale} from '../../core/trade/traders.js';
import {createRng} from '../../core/rng.js';
import {flowInputs,applyFlows} from '../Tools/views/flows.mjs';

const dir=resolve(process.argv[2] ?? join(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {tables}=await loadTables(['tables','aurelith'].map(s=>pathToFileURL(resolve(import.meta.dirname,'../../data',s))));
const opening=decodeValue(JSON.parse(gunzipSync(readFileSync(join(dir,'aurelith.opening.gz')))).state);

// Load the private planner and its surrounding route-update loop in isolation.
// No search, stage, simulated week, or source checkout mutation is involved.
const base=new URL('../../core/trade/',import.meta.url);
const browser=readFileSync(new URL('traders.js',base),'utf8');
const first=browser.indexOf("  if (!ctx.date?.monthEnd) yield 'needs';");
const last=browser.indexOf('  const changed = legs.allocateCapacity',first);
ok(first>0 && last>first);
const code=browser.replace(/from '([^']+)'/g,(_,file)=>"from '"+new URL(file,base).href+"'")+
  '\nexport function* reference(ctx,routes,order,solo,margins,bases,anchors,extras,shelf){const {world,tables}=ctx;\n'+
  browser.slice(first,last)+'\n}';
const {reference}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const random=createRng('route planners').stream('test');
const fixtures=[], G=opening.dims.nGoods;
const checks=Array.from({length:90},(_,i)=>[i%5===0?0:i%6===0?.009:random.range(-1,50),
  i%7===0?0:random.range(-1,80),random.range(-1,1),random.range(-1,1),!!(i&1),!!(i&2),!!(i&4)]);
const expectedChecks=checks.map(([a,b,c,d,isNew,losing,blocked])=>
  [targetFlow(a,b,c,d),stepFlow(a,b,{isNew,losing,blocked}),cashScale(a,b)]);
function context(world){
  const reasons=[];
  return {world,tables,reasons,reason:r=>reasons.push(r)};
}
for (const count of [0,1,32,100,1000,2500]) {
  const states=8, n=states*G;
  const o=structuredClone(opening.continent.overseas);
  for(let i=0;i<o.side.length;i++) {
    o.side[i]=i%3===0?1:-1;
    o.normal[i]=i%7?100:0;
    o.ref[i]=8;o.price[i]=9;o.inbound[i]=3;
    o.shipped.fill(.25,i*52,(i+1)*52);
  }
  o.normalPurse.fill(100);
  o.purse.fill(85);o.purse[1]=2;
  const numbers=()=>Float64Array.from({length:n},()=>random.range(.1,20));
  const markets={base:numbers(),flowAvg:numbers(),pe:numbers(),demand:numbers(),fill:numbers().map(x=>x/20)};
  if(count%3===1)markets.localWait=numbers();
  for(let i=0;i<n;i+=11)markets.flowAvg[i]=0;
  const world={dims:{nStates:states,nGoods:G},markets,continent:{overseas:o,bullion:{goldStock:80,goldStock0:65}},
    states:{nation:Int32Array.from({length:states},(_,i)=>i%2)},
    nations:{ownersCash:Float64Array.of(320,40),par:Float64Array.of(1,.8)},
    trade:{held:new Float64Array(n*2),routes:[]}};
  const shelf=numbers(),order=[],solo=[],margins=[],bases=[],anchors=[],extras=[];
  for(let k=0;k<count;k++){
    const src=k%7===0?-1-random.int(o.purse.length):random.int(states);
    let dst=src>=0 && k%6===0?-1-random.int(o.purse.length):random.int(states);
    if(dst===src)dst=(dst+1)%states;
    const good=k%4===0?random.int(G):random.int(4);
    const kept=k%13!==2, blocked=k%11===2?'embargo':null;
    const guaranteed=k%17===1 && dst>=0 && src>=0 ? 0 : -1;
    const margin=random.range(-9,9);
    world.trade.routes.push({src,dst,good,kept,blocked,guaranteed,margin,nation:k%2,flow:k%5?random.range(0,8):0,
      waiting:k%4?0:1.7,firstOrder:k%10===0?.7:0,seedAnchor:k%5?.35:0,unpaid:0,
      costUnit:random.range(3,12),age:k%3,avg52:k%5?undefined:1.2,conv:random.range(.5,2)});
    const r=world.trade.routes[k];
    r.srcPrice=src<0?9:markets.pe[src*G+good];
    r.landed=r.costUnit+.03*r.srcPrice;
    r.freightUnit=1.5;
    r.tariff=.05;
    r.border=2;
    if(kept)(blocked==null && guaranteed<0?order:solo).push(k);
    margins.push(k%11===0?0:margin);
    bases.push(random.range(0,3));
    anchors.push(k%3===0?0:random.range(0,3));
    extras.push(k%2?0:random.range(-1,2));
  }
  order.sort((a,b)=>margins[b]-margins[a] || a-b);
  const actual=context(world),expected=context(structuredClone(world));
  const args=[order,solo,margins,bases,anchors,extras,shelf];
  const packet=flowInputs(actual,world.trade.routes,...args);
  // Resume the browser planner after its non-month-end scheduling boundary.
  const monthEnd=count%3===1;
  expected.date={monthEnd};
  const planner=reference(expected,expected.world.trade.routes,...args);
  if(!monthEnd) {
    const prior=structuredClone(expected.world.trade.routes);
    deepStrictEqual(planner.next(),{value:'needs',done:false});
    deepStrictEqual(expected.world.trade.routes,prior);
  }
  deepStrictEqual(planner.next(),{value:undefined,done:true});
  fixtures.push({actual,expected,packet:{...packet,checks}});
}
const opts={cwd:import.meta.dirname,encoding:'utf8'};
execFileSync('dotnet',['build','-c','Release','--nologo'],{...opts,stdio:'inherit'});
const input=fixtures.map(f=>JSON.stringify(f.packet)).join('\n')+'\n';
const lines=execFileSync('dotnet',['bin/Release/net8.0/FlowChecks.dll',dir],{...opts,input,maxBuffer:32*1024*1024}).trim().split(/\r?\n/);
for(const [i,{actual,expected,packet}] of fixtures.entries()){
  const result=JSON.parse(lines[i]);
  deepStrictEqual(result.checks,expectedChecks);
  applyFlows(actual,actual.world.trade.routes,result);
  for (const [k,route] of expected.world.trade.routes.entries())
    deepStrictEqual(actual.world.trade.routes[k],route,'route '+k+' of '+packet.routes);
  deepStrictEqual(actual.world.trade.held,expected.world.trade.held);
  deepStrictEqual(actual.reasons,expected.reasons);
  console.log(packet.routes,'routes matched',packet.data.length,'bytes in',result.data.length,'out');
}
