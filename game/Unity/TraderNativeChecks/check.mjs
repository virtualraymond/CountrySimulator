import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {resolve} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {decodeValue,encodeValue} from '../../saves/codec.js';
import {spoil} from '../../core/market/stocks.js';

const source=new URL('../../core/trade/traders.js',import.meta.url);
const hooks=registerHooks({load(url,ctx,next){
  if(url!==source.href+'?native')return next(url,ctx);
  return {format:'module',shortCircuit:true,source:readFileSync(source,'utf8')+
    '\nexport {shelvesOf,ownOutput,idleOutput,spareGoods,importGap,makerStates};'};
}});
const tr=await import(source.href+'?native');
hooks.deregister();
const dir=resolve(process.argv[2]);
const cwd=import.meta.dirname;
execFileSync('dotnet',['build','-c','Release'],{cwd,stdio:'inherit'});
for(const map of ['test5','mid12','aurelith','earth','earth1836']){
  const path=resolve(dir,map+'.runtime.json'),tables=JSON.parse(readFileSync(path));
  for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const save=JSON.parse(gunzipSync(readFileSync(resolve(dir,map+'.opening.gz'))));
  const w=decodeValue(save.state);
  const ctx={world:w,tables,scratch:{}};
  const {trade,stocks,flows}=w;
  const area=w.dims.nGoods*w.dims.nStates;
  for(let i=0;i<trade.held.length;i+=7)trade.held[i]=1.12+i%17;
  trade.inAvg[0]=4; trade.landed[0]=2;
  trade.routes=[0,1].map(i=>({src:0,dst:1,good:0,nation:0,avg:3,order:3,waiting:3,unpaid:1,
    key:null,blocked:null,carry:null,sea:null,age:0,guaranteed:-1,kept:0,margin:0,flow:0,
    target:0,arrived:0,firstOrder:0,anchor:0,bought:0,landed:1,srcPrice:1,conv:1.03,legs:[1],modes:[0],dir:[1],fill:[0]}));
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
  const inventory={shelf,own,idle:tr.idleOutput(w,tables),spare:tr.spareGoods(w,tables,own,shelf),
    gap:Float64Array.from(own,(_,i)=>tr.importGap(w.markets,own,i)),makers:tr.makerStates(w,tables)};
  for(const [key,col] of Object.entries(inventory))assert.deepEqual(decodeValue(got.inventory[key]),col,key);
  const orders=[],book={addSellAt(type,...args){orders.push(args)},addBuyAt(type,id,q,bid,c,p,b,tag){orders.push([id,q,bid,tag])}};
  tr.postSells(ctx,book,0,0);tr.postBuys(ctx,book,0,0);
  assert.deepEqual(got.orders,orders);
  tr.takeTraderHeld(w,0,0,0,.23);tr.noteTraderSold(w,0,0,0,.23);
  tr.noteBuy(ctx,0,0,3,2,12,false,0);
  ctx.scratch.freightPools=[[0,64]];
  tr.noteBuy(ctx,0,-2,6,3,1,true,0);
  spoil(ctx);tr.spoilHeld(ctx);tr.settle(ctx);
  assert.deepEqual(got.spent,[...ctx.scratch.tradeSpent]);
  const actual=decodeValue(got.state);
  for(const key of ['trade','stocks','flows','buildings','continent'])assert.deepEqual(actual[key],w[key],map+' '+key);
  console.log(map,'native trader columns, orders, pooled fills, spoilage and settlement matched');
}
