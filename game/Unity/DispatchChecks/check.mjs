import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { decodeValue, encodeValue } from '../../saves/codec.js';
import { dispatch } from '../../core/trade/traders.js';
import { legGraph, goodFreight } from '../../core/trade/legs.js';
import '../../core/stages/politics.js';

const cwd = import.meta.dirname;
const dir = resolve(process.argv[2] ?? resolve(cwd, '../Assets/StreamingAssets/Ledger'));
const read = name => readFileSync(resolve(dir, name));
const native = process.argv.includes('--native');
const { dispatchInputs, applyDispatch } = native ? {} : await import(pathToFileURL(resolve(dir,'Runtime/views/dispatch.mjs')));
execFileSync('dotnet', ['build','-c','Release','--nologo','-p:NuGetAudit=false'], { cwd, stdio: 'inherit' });
for (const { id } of JSON.parse(read('catalog.json'))) {
  const tables = JSON.parse(read(id + '.runtime.json'));
  for (const t of Object.values(tables)) t.index = new Map(t.rows.map((r,i) => [r.id,i]));
  const w = decodeValue(JSON.parse(gunzipSync(read(id + '.opening.gz'))).state);
  if (process.argv.includes('--liquid')) w.banks.gold.fill(1e12);
  const graph = legGraph(tables), { bulk } = goodFreight(tables);
  const goods = Array.from(bulk.keys()).filter(i => bulk[i] > 0);
  const owner = w.states.nation, G = w.dims.nGoods;
  const cases = [], opening = w.trade.routes;
  function compare(routes) {
    const packet = native ? {routes:encodeValue(routes),gold:encodeValue(w.banks.gold)} : dispatchInputs({world:{...w,trade:{...w.trade,routes}},tables});
    cases.push({routes,packet:JSON.stringify(packet)});
  }
  compare(opening);
  const routes = [];
  function add(src,dst,good,path) {
    const i = routes.length;
    routes.push({ key:'fixture'+i, nation:owner[dst<0?src:dst], src, dst, good,
      // Synthetic inputs use the complete saved route shape on both sides of dispatch.
      blocked:null, sea:null, age:0, kept:0, landed:0, margin:0, flow:0, target:0,
      bought:0, unpaid:0, arrived:0, firstOrder:0, anchor:0,
      order:7.3, waiting:3.7, carry:8, freightWait:99, shipped:-1, guaranteed:i%3===1?0:-1,
      border:2.47, srcPrice:1.22, tariff:.07, expTariff:.21, subsidy:.09, impSub:.12,
      costUnit:301.7, seaUnits:.861, ...path });
  }
  for (let i=0;i<graph.n;i++) {
    const src = graph.from[i], dst = graph.to[i], g = goods[i%goods.length];
    for (let j=0;j<4;j++) {
      const path = { legs:[i], modes:[j], dir:[1], fill:[i%3?.89:.66], legMode:Int8Array.of(j),
        fillRoad:[i%3?.67:1], fillRail2:[j===3?.22:1], unpaid:i%9/9 };
      add(src,dst,g,path);
    }
    if (i%13===0) {
      add(src,dst,g,{legs:[i],modes:[1],dir:[1],fill:[0]});
      add(src,dst,g,{legs:[i],modes:[0],dir:[1],fill:[1],unpaid:5});
      add(dst,src,g,{legs:[i],modes:[3],dir:[-1],legMode:Int8Array.of(0),fill:[1],waiting:1e-13});
      add(src,dst,g,{legs:[src,-1,dst],modes:[4,5,4],dir:[0,0,0],fill:[1,.4,.4]});
    }
  }
  const o=w.continent?.overseas;
  if (o) {
    const cell = o.side.findIndex(v=>v===-1);
    const g=cell%G, end=-1-Math.floor(cell/G);
    const path={legs:[],modes:[],dir:[],sea:{port:0,region:-1-end,sailWeeks:5.5,steam:false},fill:[.36]};
    add(end,0,g,path);
    add(end,0,g,{...path,order:1e4,guaranteed:1});
    add(0,end,g,path);
    add(end,0,g,{...path,fill:[0]});
    add(end,0,g,{...path,sea:{...path.sea,steam:true}});
    add(-1,0,o.side.findIndex(x=>x!==-1)%G,path);
  }
  compare(routes);
  const result=execFileSync('dotnet',['bin/Release/net8.0/DispatchChecks.dll',dir,id,...(native ? ['--native'] : [])],
    {cwd,input:cases.map(c=>c.packet).join('\n'),encoding:'utf8',maxBuffer:512*1024*1024});
  const results=result.trim().split('\n').map(x=>JSON.parse(x));
  assert.equal(results.length,cases.length);
  let lots=0, reasons=0;
  for (const [k, test] of cases.entries()) {
    function fixture() {
      const world = {...w,...structuredClone({trade:{routes:test.routes,lots:[],book:w.trade.book,moneyIn:w.trade.moneyIn,moneyOut:w.trade.moneyOut},stocks:w.stocks,
        fin:w.fin,banks:w.banks,flows:w.flows,legs:w.legs,nations:w.nations,continent:w.continent,diplo:w.diplo,fiscal:w.fiscal})};
      const log = [], scratch={tradeSpent:new Float64Array(w.dims.nNations).fill(1.27)};
      return {world,tables,log,scratch,reason:x=>log.push(x)};
    }
    const a=fixture(), b=fixture();
    dispatch(a);
    if (native) {
      const {spent, log, ...state} = decodeValue(results[k]);
      b.scratch.tradeSpent.set(spent);
      b.log = log;
      Object.assign(b.world,state);
    } else applyDispatch(b,results[k]);
    assert.deepEqual(b.scratch,a.scratch);
    assert.deepEqual(b.log,a.log);
    for (const field of ['stocks','flows','fin','banks','legs','nations','continent','diplo','fiscal'])
      assert.deepEqual(b.world[field],a.world[field],field);
    for (const field of ['routes','lots']) {
      const actual=b.world.trade[field], expected=a.world.trade[field];
      assert.equal(actual.length,expected.length);
      // The planner notes goods that found no carrier. Dispatch adds to it.
      if(native && field==='routes') expected.forEach((r,i)=>{const noted=test.routes[i].freightWait;if(noted)r.freightWait+=noted;});
      for (let i=0;i<actual.length;i++) assert.deepEqual(actual[i],expected[i]);
    }
    for (const field of ['book','moneyIn','moneyOut']) assert.deepEqual(b.world.trade[field],a.world.trade[field]);
    lots+=a.world.trade.lots.length;
    reasons+=a.log.length;
  }
  console.log(id,opening.length+routes.length,'routes',lots,'lots',reasons,'reasons');
}
