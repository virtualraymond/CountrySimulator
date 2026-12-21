import {execFileSync} from 'node:child_process';
import {deepStrictEqual,ok} from 'node:assert';
import {resolve,join} from 'node:path';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {pathToFileURL} from 'node:url';
import {loadTables} from '../../data/load.js';
import {decodeValue} from '../../saves/codec.js';
import {createRng} from '../../core/rng.js';
import {shipmentInputs,applyShipments,routeDemandInputs,applyRouteDemand} from '../Tools/views/route-demand.mjs';

const dir=resolve(process.argv[2] ?? join(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {tables}=await loadTables(['tables','aurelith'].map(s=>pathToFileURL(resolve(import.meta.dirname,'../../data',s))));
const opening=decodeValue(JSON.parse(gunzipSync(readFileSync(join(dir,'aurelith.opening.gz')))).state);
// Run the pipe and booking loops alone, supplying prices and block flags.
// These slices omit the actual calls to the freight search and pricing code.
const base=new URL('../../core/trade/',import.meta.url);
const browser=readFileSync(new URL('traders.js',base),'utf8');
const start=browser.indexOf('  const nGd = world.dims.nGoods, shelf = inventory?.shelf');
const pricing=browser.indexOf('    route.bought = 0;',start);
const priced=browser.indexOf('    const srcN = nationOfEnd(world, route.src)',pricing);
const end=browser.indexOf('  const { anchors, extras } = importNeeds(',priced);
ok(start>0 && pricing>start && priced>pricing && end>priced);
const code=browser.replace(/from '([^']+)'/g,(_,file)=>"from '"+new URL(file,base).href+"'")+
  '\nexport function* reference(ctx,world,tables,routes,inventory,mayGuarantee){\n'+
  browser.slice(start,pricing)+browser.slice(priced,end)+'\nreturn {pipe,bases,margins,plan,solo,order};}';
const {reference}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const random=createRng('demand').stream('routes'), fixtures=[];
const G=tables.goods.rows.length, S=8, N=4;
for (const count of [0,1,4,28,173,3000]) {
  const o=structuredClone(opening.continent.overseas), lots=[], overrides=[];
  for(let i=0;i<o.side.length;i++) {
    o.side[i]=i%5===0?-1:1;
    o.normal[i]=i%7?100:0;
    o.ref[i]=8;o.cycle[i]=1.15;o.inbound[i]=i%9-1;
    o.shipped.fill(i%3===0?2.9:.15,i*52,(i+1)*52);
  }
  o.normalPurse.fill(100);o.purse.fill(87);o.purse[0]=10;
  const world={dims:{nNations:N,nGoods:G,nStates:S},states:{nation:Array.from({length:S},(_,i)=>i%N)},
    continent:{overseas:o,bullion:{goldStock:70,goldStock0:40}},nations:{par:count===4?null:[1,1.43,.97,.13]},trade:{lots,overrides}};
  const mayGuarantee=count>=4;
  if(mayGuarantee) overrides.push({kind:'guarantee',nation:tables.nations.rows[0].id,state:tables.states.rows[4].id,good:tables.goods.rows[0].id});
  const routes=[];
  for(let k=0;k<count;k++){
    const src=k%8===6?-1:k%S;
    const dst=k%8===5?-1-random.int(o.purse.length):k%4<2?4:random.int(S);
    const good=k%4<2?0:random.int(G);
    const key='r'+k, kept=k%7!==4, blocked=k%9===3?'embargo':null;
    routes.push({src,dst,key,good,kept,blocked,landed:k%11===0?0:3,margin:k%9<3?1:random.range(-5,9),
      waiting:k%2===0?0:.6,flow:k%5===0?0:random.range(.1,5),tariff:k%5===2?.25:0,
      expTariff:k%8===5?.13:undefined,impSub:k%7===1?.3:0,subsidy:k%3===2?.5:0,
      avg:k%3===2?.7:undefined,seed:k%24===14?.37:undefined,shipped:k%4===2 && k%24!==14?0:undefined,firstOrder:9,avg52:k%3===0?0:undefined,
      arrived:k%3!==0?1.33:undefined});
    if(k%3===0)lots.push({route:key,dst,qty:random.next()},{route:key,dst,qty:random.next()});
  }
  lots.push({route:'inactive',dst:1,qty:15},{route:'external',dst:-1,qty:7});
  const expectedRoutes=structuredClone(routes);
  // At the shipment boundary, pricing and weekly averages are still untouched.
  const monthEnd=count%2===0;
  const planner=reference({date:{monthEnd}},world,tables,expectedRoutes,{shelf:new Float64Array(S*G)},mayGuarantee);
  if(monthEnd) {
    deepStrictEqual(planner.next(),{value:'shipments',done:false});
    deepStrictEqual(expectedRoutes,routes);
  }
  const {done,value:expected}=planner.next();
  ok(done);
  if(mayGuarantee){ok(expectedRoutes[0].guaranteed===0);ok(expectedRoutes[1].guaranteed===-1);}
  const shipments=shipmentInputs({world},routes);
  const packet=routeDemandInputs({world},routes,mayGuarantee);
  fixtures.push({shipments,packet,expected,expectedRoutes,routes});
}
const opts={cwd:import.meta.dirname,encoding:'utf8'};
execFileSync('dotnet',['build','-c','Release','--nologo'],{...opts,stdio:'inherit'});
const input=fixtures.flatMap(f=>[f.shipments,f.packet].map(v=>JSON.stringify(v))).join('\n')+'\n';
const lines=execFileSync('dotnet',['bin/Release/net8.0/RouteDemandChecks.dll',dir],{...opts,input,maxBuffer:16*1024*1024}).trim().split(/\r?\n/);
for(const [i,{packet,routes,expected,expectedRoutes}] of fixtures.entries()){
  const stock=JSON.parse(lines[2*i]),result=JSON.parse(lines[2*i+1]);
  const pipe=applyShipments(stock);
  deepStrictEqual(pipe,expected.pipe,'incoming shipments '+packet.count);
  const actual={pipe,...applyRouteDemand(routes,result)};
  for(const [k,r] of routes.entries())deepStrictEqual(r,expectedRoutes[k],'route '+k+' of '+packet.count);
  deepStrictEqual(actual,expected,'booking arrays '+packet.count);
  console.log(packet.count,'routes matched',packet.data.length+fixtures[i].shipments.data.length,'bytes in',result.data.length+stock.data.length,'out');
}
