import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createWorld} from '../../core/state.js';
import {loadTraders} from './rules.mjs';
import {encodeValue} from '../../saves/codec.js';

const {findRoutes,addTraderHeld,spareGoods,liveGap}=await loadTraders();
const run = args => execFileSync('dotnet', args, {cwd:import.meta.dirname,windowsHide:true});
run(['build','-c','Release','--nologo']);
let checks=0;
function compare(tables,world,inventory){
  const raw={},ids={};
  for(const [table,{rows}] of Object.entries(tables)){
    raw[table]={table,rows,schemaVersion:1};
    ids[table]=rows.map(r=>r.id);
  }
  const save={format:'lon-save',saveVersion:1,gameVersion:'test',tablesHash:null,
    seed:'7',rng:{seed:'7',streams:{}},week:world.week,inbox:[],ids,state:encodeValue({...world,inventory})};
  const reasons=[];
  findRoutes({tables,world,scratch:{},reason:r=>reasons.push(r)});
  const actual=JSON.parse(execFileSync('dotnet',['bin/Release/net8.0/NativeRouteChecks.dll'],{
    cwd:import.meta.dirname,windowsHide:true,input:JSON.stringify({tables:raw,save}),maxBuffer:500000000
  }));
  assert.deepEqual(actual,JSON.parse(JSON.stringify({routes:world.trade.routes,reasons})));
  checks++;
}
const tbl=rows=>({rows,index:new Map(rows.map((r,i)=>[r.id,i]))});
if(!process.argv.includes("--maps-only")) for(const leader of [null,0,1]) for(const count of [7,19,65]){
  const d=count-1;
  const tables={
    goods:tbl([{id:'haulage',kind:'freight',basePrice:2,bulk:null,bulkClass:'local',spoilWeek:1},
      {id:'grain',kind:'good',basePrice:10,bulk:1,bulkClass:'bulk',spoilWeek:.02}]),
    states:tbl(Array.from({length:count},(_,i)=>({id:'a'+i,nation:'na'}))),
    nations:tbl([{id:'na',ownersCash:1000},{id:'nb',ownersCash:500,traderCash:20}]),
    legs:tbl(Array.from({length:d},(_,i)=>({id:'l'+i,from:'a'+i,to:'a'+d,length:1,terrain:1,modes:['road']})))
  };
  const world=createWorld(tables);
  world.trade={routes:[],held:new Float64Array(4*count),lots:[],exceptions:[],overrides:[]};
  if(leader!==null)world.diplo={blocs:[{leader,principles:{external_trade:1}}],union:leader===0?[0,0]:[-1,1]};
  for(let i=0;i<d;i++)world.markets.pe[i*2+1]=i===5?2:1;
  world.markets.pe[d*2+1]=100;
  world.markets.flowAvg[d*2+1]=1;
  addTraderHeld(world,0,5,1,100);
  // The C# search gets the reference's figures. The map runs below make it
  // count its own.
  const search=()=>compare(tables,world,{gap:liveGap(world,tables),spare:spareGoods(world,tables)});
  assert.equal(liveGap(world,tables)[d*2+1],3);
  assert.equal(spareGoods(world,tables)[11],100);
  search();
  assert.deepEqual(world.trade.routes.filter(r=>r.dst===d).map(r=>r.src),[0,1,2,5]);
  world.trade.routes.find(r=>r.dst===d).flow=1;
  const kept=()=>world.trade.routes.filter(r=>r.dst===d&&r.kept).length;
  // A short market keeps suppliers above its expected price.
  world.markets.pe[d*2+1]=1.21;
  for(world.week=1;world.week<=4;world.week++)search();
  assert.equal(kept(),4);
  // Once supplied it drops them, except a flowing route that still pays.
  // Leading a trade bloc makes freight cheap enough for all three nearest.
  world.markets.flowAvg[d*2+1]=0;
  for(;world.week<=8;world.week++)search();
  assert.equal(kept(),leader===0?3:1);
  world.markets.pe[d*2+1]=.9;
  for(;world.week<=12;world.week++)search();
  assert.equal(kept(),0);
}
import {loadTables} from '../../data/load.js';
import {createSim} from '../../core/tick.js';
import {MAPS} from '../../ui/session.js';
for(const map of MAPS.filter(m=>process.argv.includes('--earth') ? (m.id==='earth1836') : (m.id==='aurelith'))){
  const {tables,hash}=await loadTables([map.tables,map.map].map(path=>new URL('../../'+path,import.meta.url)));
  for(const network of [false,true]){
    const {world}=createSim({tables,tablesHash:hash,seed:'7',network});
    console.log(map.id,network);
    compare(tables,world);
  }
}
console.log(checks+' complete supplier books and ordered reasons matched');
