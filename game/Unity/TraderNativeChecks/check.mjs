import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {resolve} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {decodeValue,encodeValue} from '../../saves/codec.js';

const source=new URL('../../core/trade/traders.js',import.meta.url);
const hooks=registerHooks({load(url,ctx,next){
  if(url!==source.href+'?native')return next(url,ctx);
  return {format:'module',shortCircuit:true,source:readFileSync(source,'utf8')+
    '\nexport {shelvesOf,ownOutput,idleOutput,spareGoods,importGap};'};
}});
const tr=await import(source.href+'?native');
hooks.deregister();
const dir=resolve(process.argv[2]);
const cwd=import.meta.dirname;
execFileSync('dotnet',['build','-c','Release'],{cwd,stdio:'inherit'});
for(const map of ['aurelith','earth1836']){
  const path=resolve(dir,map+'.runtime.json'),tables=JSON.parse(readFileSync(path));
  for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const save=JSON.parse(gunzipSync(readFileSync(resolve(dir,map+'.opening.gz'))));
  const w=decodeValue(save.state);
  const ctx={world:w,tables,scratch:{}};
  const {trade,stocks,flows}=w;
  const area=w.dims.nGoods*w.dims.nStates;
  for(let i=0;i<trade.held.length;i+=7)trade.held[i]=1.12+i%17;
  trade.inAvg[0]=4; trade.landed[0]=2;
  trade.routes=[]; trade.lots=[];
  w.markets.pe[w.dims.nGoods]=4;
  trade.network=true;
  for(let i=0;i<area;i++){
    stocks.qty[i]=1000+i/13;stocks.store[i]=2+i/37;flows.made[i]=i/11;
  }
  for(const b of w.buildings)b.idleSales=.3;
  delete w.continent.overseas;
  save.state=encodeValue(w);
  const got=JSON.parse(execFileSync('dotnet',['bin/Release/net8.0/TraderNativeChecks.dll',path],
      {cwd,input:JSON.stringify(save)+'\n',encoding:'utf8',maxBuffer:256*1024*1024}));
  const shelf=tr.shelvesOf(w,tables),own=tr.ownOutput(w,tables);
  const inventory={shelf,own,idle:tr.idleOutput(w,tables)};
  for(const [key,col] of Object.entries(inventory))assert.deepEqual(decodeValue(got.inventory[key]),col,key);
  const spare=tr.spareGoods(w,tables,own,shelf);
  assert.deepEqual(got.spare,[...spare],'spare');
  assert.deepEqual(got.gap,Array.from(own,(_,i)=>tr.importGap(w.markets,own,i)),'gap');
  const orders=[],book={addSellAt(type,...args){orders.push(args)}};
  tr.postSells(ctx,book,0,0);
  assert.deepEqual(got.orders,orders);
  tr.takeTraderHeld(w,0,0,0,.23);tr.noteTraderSold(w,0,0,0,.23);
  trade.routes.push({src:0,dst:1,good:0,nation:0,bought:0,waiting:0});
  tr.noteBuy(ctx,0,0,3,2,12,false,0);
  assert.equal(got.bought,trade.routes[0].bought);
  tr.settle(ctx);
  assert.deepEqual(got.spent,[...ctx.scratch.tradeSpent]);
  const actual=decodeValue(got.state);
  // Route rows are gone from the native trade state.
  delete actual.trade.routes; delete w.trade.routes;
  for(const key of ['trade','stocks','flows','buildings','continent'])assert.deepEqual(actual[key],w[key],map+' '+key);
  console.log(map,'native trader columns, orders, purchases and settlement matched');
}
